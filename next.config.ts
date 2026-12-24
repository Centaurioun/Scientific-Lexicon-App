import type { NextConfig } from 'next';

export const DEFAULT_ALLOWED_DEV_ORIGINS = ['127.0.0.1'] as const;

export const AI_STUDIO_PREVIEW_DEV_ORIGINS = [
  '*.run.app',
  '**.run.app',
  '*.scf.usercontent.goog',
  '**.scf.usercontent.goog',
] as const;

const MAX_HOSTNAME_LENGTH = 253;
const DNS_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_OCTET_REGEX = /^(?:0|[1-9]\d{0,2})$/;

function normalizeAllowedDevOriginToken(rawToken: string): string {
  // DNS names are case-insensitive per RFC 1035; use ASCII-only lowercasing to match Next.js.
  return rawToken.trim().replace(/[A-Z]/g, (ch) => ch.toLowerCase());
}

function isValidIpv4Address(host: string): boolean {
  const octets = host.split('.');
  if (octets.length !== 4) {
    return false;
  }
  return octets.every((octet) => {
    if (!IPV4_OCTET_REGEX.test(octet)) {
      return false;
    }
    const numeric = Number(octet);
    return numeric >= 0 && numeric <= 255;
  });
}

function isValidDnsHostname(host: string, minLabels: number): boolean {
  if (!host || host.length > MAX_HOSTNAME_LENGTH) {
    return false;
  }
  const labels = host.split('.');
  if (labels.length < minLabels) {
    return false;
  }
  if (!labels.every((label) => DNS_LABEL_REGEX.test(label))) {
    return false;
  }
  // Reject all-numeric final labels (e.g. malformed IPv4 like "999.999.999.999" or "12345").
  const finalLabel = labels[labels.length - 1];
  return !/^\d+$/.test(finalLabel);
}

/**
 * Validates a single Next.js `allowedDevOrigins` host/pattern token against an explicit grammar:
 * - Exact IPv4 address (e.g. `127.0.0.1`, `192.168.1.10`)
 * - Exact RFC 1123 DNS hostname (e.g. `localhost`, `preview-123.run.app`, `custom.local`)
 * - Leading wildcard pattern (`*.` or `**.`) followed by a valid multi-label DNS hostname with
 *   at least two concrete labels (e.g. `*.run.app`, `**.scf.usercontent.goog`).
 *
 * Rejects schemes, ports, paths, userinfo, whitespace, bare wildcards, single-label TLD
 * wildcards (e.g. `*.com`), non-leading or partial-label wildcards, and malformed DNS labels.
 */
export function isValidAllowedDevOriginToken(rawToken: string): boolean {
  const token = normalizeAllowedDevOriginToken(rawToken);
  if (!token || /\s/.test(token) || token.length > MAX_HOSTNAME_LENGTH) {
    return false;
  }

  if (token.startsWith('*.') || token.startsWith('**.')) {
    const suffix = token.startsWith('**.') ? token.slice(3) : token.slice(2);
    return isValidDnsHostname(suffix, 2);
  }

  if (token.includes('*')) {
    return false;
  }

  return isValidIpv4Address(token) || isValidDnsHostname(token, 1);
}

export function resolveAllowedDevOrigins(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string[] {
  // Enforce loopback-only contract fail-closed when launched via scripts/local-model-dev.mjs.
  if (env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE?.trim().toLowerCase() === 'true') {
    return Array.from(DEFAULT_ALLOWED_DEV_ORIGINS);
  }

  const origins = new Set<string>(DEFAULT_ALLOWED_DEV_ORIGINS);

  if (env.TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS?.trim().toLowerCase() === 'true') {
    for (const origin of AI_STUDIO_PREVIEW_DEV_ORIGINS) {
      origins.add(origin);
    }
  }

  const rawCustomOrigins = env.TERMFORGE_ALLOWED_DEV_ORIGINS;
  if (rawCustomOrigins) {
    for (const part of rawCustomOrigins.split(',')) {
      const token = normalizeAllowedDevOriginToken(part);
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
