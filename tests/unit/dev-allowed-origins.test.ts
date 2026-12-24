import { describe, expect, it } from 'vitest';
import nextConfig, {
  AI_STUDIO_PREVIEW_DEV_ORIGINS,
  DEFAULT_ALLOWED_DEV_ORIGINS,
  resolveAllowedDevOrigins,
} from '../../next.config';
import {
  buildLocalModelLaunchEnv,
  normalizeLocalModelDevArgs,
} from '../../scripts/local-model-dev.mjs';

describe('next.config allowedDevOrigins opt-in gating', () => {
  it('exposes only 127.0.0.1 by default in next.config.ts', () => {
    expect(DEFAULT_ALLOWED_DEV_ORIGINS).toEqual(['127.0.0.1']);
    expect(nextConfig.allowedDevOrigins).toEqual(['127.0.0.1']);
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

  it('parses explicit TERMFORGE_ALLOWED_DEV_ORIGINS and rejects empty, whitespace, and bare wildcard tokens', () => {
    expect(
      resolveAllowedDevOrigins({
        TERMFORGE_ALLOWED_DEV_ORIGINS:
          ' ,  , *, **, ***, *.*, *., ., bad host.run.app, preview-123.run.app, 127.0.0.1, preview-123.run.app, custom.local ',
      }),
    ).toEqual(['127.0.0.1', 'preview-123.run.app', 'custom.local']);
  });

  it('prevents scripts/local-model-dev.mjs from inheriting hosted AI Studio preview wildcards', () => {
    const config = normalizeLocalModelDevArgs(['--port', '3105'], {});
    const launchEnv = buildLocalModelLaunchEnv(
      {
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'true',
      },
      config,
    );

    expect(launchEnv.TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS).toBe('false');
    expect(resolveAllowedDevOrigins(launchEnv)).toEqual(['127.0.0.1']);
  });

  it('allows explicit operator TERMFORGE_ALLOWED_DEV_ORIGINS override in loopback launch env while keeping preview wildcards off', () => {
    const config = normalizeLocalModelDevArgs(['--port', '3105'], {});
    const launchEnv = buildLocalModelLaunchEnv(
      {
        TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS: 'true',
        TERMFORGE_ALLOWED_DEV_ORIGINS: 'my-local-alias.test, *, **',
      },
      config,
    );

    expect(launchEnv.TERMFORGE_ALLOW_AI_STUDIO_PREVIEW_ORIGINS).toBe('false');
    expect(resolveAllowedDevOrigins(launchEnv)).toEqual([
      '127.0.0.1',
      'my-local-alias.test',
    ]);
  });
});
