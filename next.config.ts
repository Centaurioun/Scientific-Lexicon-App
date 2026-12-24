import type { NextConfig } from 'next';

export const DEFAULT_ALLOWED_DEV_ORIGINS = ['127.0.0.1'] as const;

export const AI_STUDIO_PREVIEW_DEV_ORIGINS = [
  '*.run.app',
  '**.run.app',
  '*.scf.usercontent.goog',
  '**.scf.usercontent.goog',
] as const;

function isValidAllowedDevOriginToken(token: string): boolean {
  if (!token || /\s/.test(token)) {
    return false;
  }
  // Reject bare wildcards such as "*", "**", "*.*", "*.", or ".".
  if (/^[*.]+$/.test(token)) {
    return false;
  }
  return true;
}

export function resolveAllowedDevOrigins(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  const origins = new Set<string>(DEFAULT_ALLOWED_DEV_ORIGINS);

  if (env.TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS?.trim().toLowerCase() === 'true') {
    for (const origin of AI_STUDIO_PREVIEW_DEV_ORIGINS) {
      origins.add(origin);
    }
  }

  const rawCustomOrigins = env.TERMFORGE_ALLOWED_DEV_ORIGINS;
  if (rawCustomOrigins) {
    for (const part of rawCustomOrigins.split(',')) {
      const token = part.trim();
      if (isValidAllowedDevOriginToken(token)) {
        origins.add(token);
      }
    }
  }

  return Array.from(origins);
}

const config: NextConfig = {
  reactStrictMode: true,
  turbopack: { root: process.cwd() },
  // Development server only. Restrict to 127.0.0.1 by default; opt in via env for preview hosts.
  allowedDevOrigins: resolveAllowedDevOrigins(),
};

export default config;
