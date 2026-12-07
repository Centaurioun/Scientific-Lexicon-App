import { describe, expect, it } from 'vitest';
import { describeProviderConnectionBadge } from '@/features/ai-session/ai-session-store';
import { presentDiscoverReviewNotice } from '@/features/extraction/ai-review-copy';
import { presentProviderSetup, presentProviderBilling } from '@/features/ui-locale/ai-connection-copy';
import { verifyAuthorizedExternalCaller } from '@/server/ai-provider-transport';
import { GET as getAiProviderStatus } from '@/app/api/ai-review/status/route';

describe('Discover review notice localization', () => {
  it('preserves all distinct coverage counts and omitted versus reviewed status', () => {
    const message = 'Partial review: 17 of 120 candidate groups reviewed (3 failed, 70 pending, 20 cancelled, 10 omitted).';
    expect(presentDiscoverReviewNotice('en', message, 'status')).toBe(message);
    expect(presentDiscoverReviewNotice('tr', message, 'status')).toBe('Kısmi inceleme: 120 aday grubunun 17 tanesi incelendi (3 başarısız, 70 bekleyen, 20 iptal edilen, 10 atlanan).');
    expect(presentDiscoverReviewNotice('tr', '3 group(s) omitted by provider response (not marked reviewed).', 'packet')).toContain('incelenmiş sayılmadı');
  });
  it('keeps packet positions without displaying raw provider errors', () => {
    for (const locale of ['en', 'tr'] as const) {
      const copy = presentDiscoverReviewNotice(locale, 'Packet 2 of 5 failed: /private/path secret-token', 'error');
      expect(copy).toContain('2');
      expect(copy).toContain('5');
      expect(copy).not.toContain('/private/path');
      expect(copy).not.toContain('secret-token');
    }
    expect(
      presentDiscoverReviewNotice(
        'en',
        'Packet 1 of 1 failed: Open Settings > Secrets in Google AI Studio',
        'error',
      ),
    ).toContain('Settings > Secrets');
    expect(
      presentDiscoverReviewNotice(
        'tr',
        'Packet 1 of 1 failed: Open Settings > Secrets in Google AI Studio',
        'error',
      ),
    ).toContain('Settings > Secrets');
    expect(presentDiscoverReviewNotice('tr', 'Invalid JSON syntax in AI review response.', 'error')).toContain('JSON');
    expect(presentDiscoverReviewNotice('tr', 'Stale or mismatched packetDigest: secret', 'error')).not.toContain('secret');
  });
  it('localizes offline setup and unknown billing conservatively', () => {
    expect(presentProviderSetup('tr', 'Always available offline without external credentials. Reviews all candidate groups locally; does not interpret free-text instructions.')).toContain('serbest metin talimatlarını yorumlamaz');
    expect(presentProviderBilling('tr', 'unexpected secret')).not.toContain('secret');

    const geminiUnauthenticatedBadge = describeProviderConnectionBadge({
      meta: {
        providerId: 'gemini',
        displayName: 'Google Gemini Structured Terminology Review',
        configured: true,
        callerAuthOpen: false,
        hasServerCredential: true,
        authorizedEndpointEnabled: false,
        reachabilityStatus: 'unverified',
        lastSuccessfulRequestIso: null,
        authMechanism: 'Google AI Studio Built-In Gemini API (Server / Preview Bridge)',
        defaultModelId: 'gemini-2.5-flash',
        allowedModels: ['gemini-2.5-flash'],
        setupRequirementNote:
          'GEMINI_API_KEY configured. Server caller authorization gate is open (requires matching session caller token). Live reachability remains unverified until an authorized consented call succeeds.',
        fallbackModeLabel: 'Export Packet for Gemini / Import JSON Response',
        costOrBillingDisclosure: 'Uses server-configured Gemini API quota when explicitly invoked by an authorized researcher. Usage/cost is unknown before invocation.',
      },
      callerAccessToken: '',
    });
    expect(geminiUnauthenticatedBadge.readyForDirectInvocation).toBe(false);
    expect(geminiUnauthenticatedBadge.toneClass).not.toBe('tag tag-green');
  });

  it('never treats AI Studio environment configuration as Gemini caller identity', async () => {
    const envKeys = [
      'TERMFORGE_AISTUDIO_BUILTIN_GEMINI',
      'APPLET_ID',
      'GEMINI_API_KEY',
      'TERMFORGE_EXTERNAL_AI_ENABLED',
      'TERMFORGE_AI_ACCESS_TOKEN',
    ] as const;
    const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    try {
      process.env.TERMFORGE_AISTUDIO_BUILTIN_GEMINI = 'true';
      process.env.APPLET_ID = 'synthetic-applet';
      process.env.GEMINI_API_KEY = 'synthetic-managed-key';
      delete process.env.TERMFORGE_EXTERNAL_AI_ENABLED;
      delete process.env.TERMFORGE_AI_ACCESS_TOKEN;
      const auth = verifyAuthorizedExternalCaller(
        new Request('http://localhost/api/ai-review/gemini', { method: 'POST' }),
      );
      expect(auth).toMatchObject({ ok: false, errorCode: 'EXTERNAL_AI_AUTH_UNCONFIGURED' });

      process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
      process.env.TERMFORGE_AI_ACCESS_TOKEN = 'synthetic-caller-token-that-is-long-enough';
      const unauthenticated = verifyAuthorizedExternalCaller(
        new Request('http://localhost/api/ai-review/gemini', { method: 'POST' }),
      );
      expect(unauthenticated).toMatchObject({ ok: false, errorCode: 'UNAUTHORIZED_CALLER' });

      const authenticated = verifyAuthorizedExternalCaller(
        new Request('http://localhost/api/ai-review/gemini', {
          method: 'POST',
          headers: { 'x-termforge-ai-token': 'synthetic-caller-token-that-is-long-enough' },
        }),
      );
      expect(authenticated).toMatchObject({ ok: true });

      const status = await getAiProviderStatus();
      const statusJson = await status.json();
      expect(statusJson.providers.gemini.callerAuthOpen).toBe(true);
      expect(statusJson.providers.gemini.authorizedEndpointEnabled).toBe(true);
    } finally {
      for (const key of envKeys) {
        const value = saved[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('status never advertises managed Gemini as authorized without caller auth configuration', async () => {
    const envKeys = [
      'TERMFORGE_AISTUDIO_BUILTIN_GEMINI',
      'APPLET_ID',
      'GEMINI_API_KEY',
      'TERMFORGE_EXTERNAL_AI_ENABLED',
      'TERMFORGE_AI_ACCESS_TOKEN',
    ] as const;
    const saved = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    try {
      process.env.TERMFORGE_AISTUDIO_BUILTIN_GEMINI = 'true';
      process.env.APPLET_ID = 'synthetic-applet';
      process.env.GEMINI_API_KEY = 'synthetic-managed-key';
      delete process.env.TERMFORGE_EXTERNAL_AI_ENABLED;
      delete process.env.TERMFORGE_AI_ACCESS_TOKEN;

      const status = await getAiProviderStatus();
      const statusJson = await status.json();
      expect(statusJson.providers.gemini.configured).toBe(true);
      expect(statusJson.providers.gemini.callerAuthOpen).toBe(false);
      expect(statusJson.providers.gemini.authorizedEndpointEnabled).toBe(false);
    } finally {
      for (const key of envKeys) {
        const value = saved[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
