import { describe, expect, it } from 'vitest';
import { presentProviderBadge, presentProviderSetup, studioErrorKey, presentStudioDenseBlocked } from '@/features/ui-locale/ai-connection-copy';
import { translate } from '@/features/ui-locale/locale-catalog';

describe('B06B provider and advisory presentation', () => {
  it('distinguishes configured, unverified, blocked and observed states', () => {
    expect(presentProviderBadge('tr', 'Configured · Reachability unverified')).toContain('doğrulanmadı');
    expect(presentProviderBadge('tr', 'Configured · Reachable')).toContain('gözlemlendi');
    expect(presentProviderBadge('tr', 'Configured · Caller auth closed')).toContain('kapalı');
    expect(presentProviderBadge('tr', 'OAuth client only · Session token needed')).toContain('belirteci gerekli');
  });
  it('preserves credential and gate prerequisites without exposing unknown raw text', () => {
    const gate = 'Caller authorization gate closed until TERMFORGE_EXTERNAL_AI_ENABLED=true and TERMFORGE_AI_ACCESS_TOKEN are configured.';
    const note = 'OPENAI_SIWC_CLIENT_ID registered (client ID is NOT a credential). Requires a session OAuth access token (or server OPENAI_API_KEY). ' + gate;
    const localized = presentProviderSetup('tr', note);
    expect(localized).toContain('DEĞİLDİR');
    expect(localized).toContain('TERMFORGE_AI_ACCESS_TOKEN');
    expect(localized).toContain('kapalı');
    expect(presentProviderSetup('en', note)).toBe(note);
    expect(presentProviderSetup('tr', 'Unknown /private/path')).not.toContain('/private/path');
  });
  it('stores locale-neutral error keys and never displays unrecognized provider content', () => {
    const key = studioErrorKey('provider-error', 'Private provider response /private/path');
    expect(key).toBe('studio.error.provider-error');
    expect(translate('tr', key)).not.toContain('/private/path');
    expect(studioErrorKey('blocked', 'Explicit per-request consent is required for this exact bounded excerpt and digest before transmission.')).toBe('studio.error.consent');
    expect(studioErrorKey('timeout', 'arbitrary')).toBe('studio.error.timeout');
    expect(presentStudioDenseBlocked('tr', 'No active canonical library snapshot is loaded.')).toContain('yüklenmedi');
  });
});
