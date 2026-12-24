import type { NextConfig } from 'next';

export interface SecurityHeaderEntry {
  readonly key: string;
  readonly value: string;
}

const DEV_PREVIEW_FRAME_ANCESTORS = [
  "'self'",
  'https://aistudio.google.com',
  'https://*.scf.usercontent.goog',
  'https://*.run.app',
].join(' ');

export function buildSecurityHeaders(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): SecurityHeaderEntry[] {
  const isProduction = nodeEnv === 'production';

  const headers: SecurityHeaderEntry[] = [
    {
      key: 'X-Content-Type-Options',
      value: 'nosniff',
    },
    {
      key: 'Referrer-Policy',
      value: 'strict-origin-when-cross-origin',
    },
  ];

  if (isProduction) {
    headers.push(
      {
        key: 'X-Frame-Options',
        value: 'DENY',
      },
      {
        key: 'Content-Security-Policy',
        value: "frame-ancestors 'none'",
      },
    );
  } else {
    headers.push({
      key: 'Content-Security-Policy',
      value: `frame-ancestors ${DEV_PREVIEW_FRAME_ANCESTORS}`,
    });
  }

  return headers;
}

export interface SecurityHeaderRule {
  readonly source: string;
  readonly headers: SecurityHeaderEntry[];
}

export function buildSecurityHeaderRules(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): SecurityHeaderRule[] {
  return [
    {
      source: '/:path*',
      headers: buildSecurityHeaders(nodeEnv),
    },
    {
      // Preserve stricter route-specific Referrer-Policy on ChatGPT auth API routes.
      source: '/api/ai-auth/chatgpt/:path*',
      headers: [
        {
          key: 'Referrer-Policy',
          value: 'no-referrer',
        },
      ],
    },
    {
      // Preserve stricter route-specific OAuth callback policy in all environments.
      source: '/auth/callback',
      headers: [
        {
          key: 'Referrer-Policy',
          value: 'no-referrer',
        },
        {
          key: 'X-Frame-Options',
          value: 'DENY',
        },
        {
          key: 'Content-Security-Policy',
          value: "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        },
      ],
    },
  ];
}

const config: NextConfig = {
  reactStrictMode: true,
  turbopack: { root: process.cwd() },
  // Development server only. Preserve the working Google AI Studio preview origins.
  allowedDevOrigins: [
    '127.0.0.1',
    '*.run.app',
    '**.run.app',
    '*.scf.usercontent.goog',
    '**.scf.usercontent.goog',
  ],
  async headers() {
    return buildSecurityHeaderRules();
  },
};

export default config;
