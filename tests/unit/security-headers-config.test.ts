import { describe, expect, it } from 'vitest';
import nextConfig, {
  buildSecurityHeaderRules,
  buildSecurityHeaders,
} from '../../next.config';

function toHeaderMap(
  entries: readonly { readonly key: string; readonly value: string }[],
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const entry of entries) {
    const normalized = entry.key.toLowerCase();
    const list = map.get(normalized) ?? [];
    list.push(entry.value);
    map.set(normalized, list);
  }
  return map;
}

describe('next.config.ts HTTP security headers (SL-STITCH-SEC-01)', () => {
  it('enforces strict baseline and framing headers in production', () => {
    const headers = buildSecurityHeaders('production');
    const map = toHeaderMap(headers);

    expect(map.get('x-content-type-options')).toEqual(['nosniff']);
    expect(map.get('referrer-policy')).toEqual([
      'strict-origin-when-cross-origin',
    ]);
    expect(map.get('x-frame-options')).toEqual(['DENY']);
    expect(map.get('content-security-policy')).toEqual([
      "frame-ancestors 'none'",
    ]);
  });

  it('uses narrow Google AI Studio preview frame-ancestors without conflicting X-Frame-Options in development', () => {
    const headers = buildSecurityHeaders('development');
    const map = toHeaderMap(headers);

    expect(map.get('x-content-type-options')).toEqual(['nosniff']);
    expect(map.get('referrer-policy')).toEqual([
      'strict-origin-when-cross-origin',
    ]);
    expect(map.has('x-frame-options')).toBe(false);
    expect(map.get('content-security-policy')).toEqual([
      "frame-ancestors 'self' https://aistudio.google.com https://*.scf.usercontent.goog https://*.run.app",
    ]);
  });

  it('preserves stricter route-specific policies on /api/ai-auth/chatgpt/* and /auth/callback in both modes', () => {
    for (const env of ['production', 'development'] as const) {
      const rules = buildSecurityHeaderRules(env);
      expect(rules.map((r) => r.source)).toEqual([
        '/:path*',
        '/api/ai-auth/chatgpt/:path*',
        '/auth/callback',
      ]);

      const chatgptRule = toHeaderMap(rules[1].headers);
      expect(chatgptRule.get('referrer-policy')).toEqual(['no-referrer']);

      const callbackRule = toHeaderMap(rules[2].headers);
      expect(callbackRule.get('referrer-policy')).toEqual(['no-referrer']);
      expect(callbackRule.get('x-frame-options')).toEqual(['DENY']);
      expect(callbackRule.get('content-security-policy')).toEqual([
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      ]);
    }
  });

  it('preserves existing allowedDevOrigins and avoids unrelated poweredByHeader hardening', async () => {
    expect(nextConfig.allowedDevOrigins).toEqual([
      '127.0.0.1',
      '*.run.app',
      '**.run.app',
      '*.scf.usercontent.goog',
      '**.scf.usercontent.goog',
    ]);
    expect(nextConfig.poweredByHeader).toBeUndefined();
    expect(typeof nextConfig.headers).toBe('function');

    const configuredRules = await nextConfig.headers!();
    expect(configuredRules.length).toBe(3);
    expect(configuredRules[0]?.source).toBe('/:path*');
  });
});
