import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_STUDIO_PREVIEW_DEV_ORIGINS,
  DEFAULT_ALLOWED_DEV_ORIGINS,
  isValidAllowedDevOriginToken,
  resolveAllowedDevOrigins,
} from '../../next.config';
import {
  buildLocalModelLaunchEnv,
  normalizeLocalModelDevArgs,
} from '../../scripts/local-model-dev.mjs';

const DEV_ORIGIN_ENV_KEYS = [
  'TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS',
  'TERMFORGE_ALLOWED_DEV_ORIGINS',
  'TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE',
] as const;

async function importNextConfigWithIsolatedEnv(
  overrides: Readonly<Record<string, string | undefined>> = {},
) {
  const saved = new Map<string, string | undefined>();
  for (const key of DEV_ORIGIN_ENV_KEYS) {
    saved.set(key, process.env[key]);
    delete process.env[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    vi.resetModules();
    const mod = await import('../../next.config');
    return mod.default;
  } finally {
    for (const key of DEV_ORIGIN_ENV_KEYS) {
      const prior = saved.get(key);
      if (prior === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prior;
      }
    }
    vi.resetModules();
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('next.config allowedDevOrigins opt-in gating', () => {
  it('exposes only 127.0.0.1 by default in next.config.ts under an isolated environment', async () => {
    expect(DEFAULT_ALLOWED_DEV_ORIGINS).toEqual(['127.0.0.1']);

    const isolatedDefaultConfig = await importNextConfigWithIsolatedEnv();
    expect(isolatedDefaultConfig.allowedDevOrigins).toEqual(['127.0.0.1']);
  });

  it('falls back cleanly to 127.0.0.1 when opt-in env vars are unset, false, or blank', () => {
    expect(resolveAllowedDevOrigins({})).toEqual(['127.0.0.1']);
    expect(
      resolveAllowedDevOrigins({
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'false',
        TERMFORGE_ALLOWED_DEV_ORIGINS: '   , ,  ',
      }),
    ).toEqual(['127.0.0.1']);
    expect(
      resolveAllowedDevOrigins({
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: '1',
        TERMFORGE_ALLOWED_DEV_ORIGINS: '',
      }),
    ).toEqual(['127.0.0.1']);
  });

  it('restores Google AI Studio preview origins only when TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS=true', () => {
    expect(
      resolveAllowedDevOrigins({
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'true',
      }),
    ).toEqual(['127.0.0.1', ...AI_STUDIO_PREVIEW_DEV_ORIGINS]);

    expect(
      resolveAllowedDevOrigins({
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: '  TRUE ',
      }),
    ).toEqual([
      '127.0.0.1',
      '*.run.app',
      '**.run.app',
      '*.scf.usercontent.goog',
      '**.scf.usercontent.goog',
    ]);
  });

  it('enforces the explicit accepted hostname/wildcard grammar in isValidAllowedDevOriginToken', () => {
    const validTokens = [
      '127.0.0.1',
      '192.168.1.10',
      '0.0.0.0',
      'localhost',
      'preview-123.run.app',
      'Preview-123.Run.App',
      'custom.local',
      'a.b.c.example.test',
      '*.run.app',
      '**.run.app',
      '*.scf.usercontent.goog',
      '**.scf.usercontent.goog',
      '*.dev.example.com',
      '**.dev.example.com',
      '  custom.local  ',
    ];
    for (const token of validTokens) {
      expect(isValidAllowedDevOriginToken(token), `expected valid: ${token}`).toBe(true);
    }

    const invalidTokens = [
      '',
      '   ',
      '*',
      '**',
      '***',
      '*.*',
      '*.',
      '.',
      '*.com',
      '**.app',
      '*.local',
      '*.*.example.com',
      '**.**.example.com',
      'sub.*.example.com',
      'sub.**.example.com',
      'foo*.example.com',
      '*foo.example.com',
      'f*o.example.com',
      'https://preview-123.run.app',
      'http://127.0.0.1:3000',
      'preview-123.run.app:3000',
      '127.0.0.1:3000',
      'preview-123.run.app/path',
      'preview-123.run.app?x=1',
      'user@preview-123.run.app',
      '.example.com',
      'example.com.',
      'a..example.com',
      '-bad.example.com',
      'bad-.example.com',
      'bad_host.example.com',
      'bad host.run.app',
      '999.999.999.999',
      '127.0.0.256',
      '01.2.3.4',
      '12345',
      '*.127.0.0.1',
      `${'a'.repeat(64)}.example.com`,
      `${'a'.repeat(50)}.${'b'.repeat(50)}.${'c'.repeat(50)}.${'d'.repeat(50)}.${'e'.repeat(50)}.com`,
    ];
    for (const token of invalidTokens) {
      expect(isValidAllowedDevOriginToken(token), `expected invalid: ${token}`).toBe(false);
    }
  });

  it('parses, lowercases, deduplicates, and filters TERMFORGE_ALLOWED_DEV_ORIGINS against the explicit grammar', () => {
    expect(
      resolveAllowedDevOrigins({
        TERMFORGE_ALLOWED_DEV_ORIGINS: [
          ' ',
          '*',
          '**',
          '*.com',
          'https://preview-123.run.app',
          'preview-123.run.app:3000',
          'sub.*.example.com',
          'bad host.run.app',
          'Preview-123.Run.App',
          '127.0.0.1',
          'preview-123.run.app',
          '*.dev.example.test',
          'custom.local',
        ].join(', '),
      }),
    ).toEqual([
      '127.0.0.1',
      'preview-123.run.app',
      '*.dev.example.test',
      'custom.local',
    ]);
  });

  it('prevents scripts/local-model-dev.mjs and loopback mode from inheriting preview wildcards or custom dev origins', async () => {
    const config = normalizeLocalModelDevArgs(['--port', '3105'], {});
    const launchEnv = buildLocalModelLaunchEnv(
      {
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'true',
        TERMFORGE_ALLOWED_DEV_ORIGINS: 'my-local-alias.test, preview-123.run.app, *.run.app',
      },
      config,
    );

    expect(launchEnv.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE).toBe('true');
    expect(launchEnv.TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS).toBe('false');
    expect(launchEnv.TERMFORGE_ALLOWED_DEV_ORIGINS).toBe('');
    expect(resolveAllowedDevOrigins(launchEnv)).toEqual(['127.0.0.1']);

    // Even if TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE=true is combined directly with opt-in env vars,
    // resolveAllowedDevOrigins fails closed to 127.0.0.1 only.
    expect(
      resolveAllowedDevOrigins({
        TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE: 'true',
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'true',
        TERMFORGE_ALLOWED_DEV_ORIGINS: 'preview-123.run.app, custom.local',
      }),
    ).toEqual(['127.0.0.1']);

    const loopbackNextConfig = await importNextConfigWithIsolatedEnv({
      TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE: 'true',
      TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'true',
      TERMFORGE_ALLOWED_DEV_ORIGINS: 'preview-123.run.app',
    });
    expect(loopbackNextConfig.allowedDevOrigins).toEqual(['127.0.0.1']);
  });
});
