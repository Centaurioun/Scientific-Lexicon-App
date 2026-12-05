import { translate, type UiLocale, type UiMessageKey } from './locale-catalog';
import { presentRetrievalAdvisoryLabel, presentRetrievalRejection } from './retrieval-copy';
import type { StudioAdvisoryErrorCategory } from '@/features/writing-qa/studio-advisory-controller';

const BADGE_KEYS = [
  "ai.badge.unverified",
  "ai.badge.local",
  "ai.badge.authClosed",
  "ai.badge.oauth",
  "ai.badge.credential",
  "ai.badge.caller",
  "ai.badge.reachable",
  "ai.badge.gateway",
  "ai.badge.configured"
] as const;
export function presentProviderBadge(locale: UiLocale, label: string): string {
  const key = BADGE_KEYS.find(key => translate('en', key) === label);
  return key ? translate(locale, key) : translate(locale, 'ai.badge.unverified');
}
const FIXED_SETUP = ['ai.setup.manual', 'ai.setup.geminiMissing', 'ai.setup.openaiMissing', 'ai.setup.claudeMissing'] as const;
const GATE_SETUP = ['ai.setup.geminiConfigured', 'ai.setup.openaiConfigured', 'ai.setup.siwcConfigured', 'ai.setup.claudeConfigured'] as const;
export function presentProviderSetup(locale: UiLocale, note: string): string {
  const fixed = FIXED_SETUP.find(key => translate('en', key) === note);
  if (fixed) return translate(locale, fixed);
  for (const gate of ['ai.setup.gateOpen', 'ai.setup.gateClosed'] as const) {
    for (const key of GATE_SETUP) {
      if (translate('en', key).replace('{gate}', translate('en', gate)) === note) {
        return translate(locale, key).replace('{gate}', translate(locale, gate));
      }
    }
  }
  return translate(locale, 'ai.setup.unknown');
}

/** Keep a stable UI key, not raw network/provider error text or frozen locale copy. */
export function studioErrorKey(category: StudioAdvisoryErrorCategory, message: string): UiMessageKey {
  if (category === 'blocked') {
    for (const key of ['studio.error.consent', 'studio.error.digest', 'studio.error.caller'] as const) {
      if (translate('en', key) === message) return key;
    }
  }
  return `studio.error.${category}`;
}
export function presentStudioDenseBlocked(locale: UiLocale, reason: string): string {
  for (const key of ['studio.demoIsolation', 'studio.noCanonical'] as const) {
    if (translate('en', key) === reason) return translate(locale, key);
  }
  return presentRetrievalRejection(locale, reason);
}
export function presentStudioLocalMatch(locale: UiLocale, label: string): string {
  for (const key of ['studio.localMatch.direct', 'studio.localMatch.exact', 'studio.localMatch.observed', 'studio.localMatch.local'] as const) {
    if (translate('en', key) === label) return translate(locale, key);
  }
  return presentRetrievalAdvisoryLabel(locale, label);
}

export function presentProviderBilling(locale: UiLocale, disclosure: string): string {
  const keys = ['ai.billing.local', 'ai.billing.gemini', 'ai.billing.openai', 'ai.billing.claude'] as const;
  const key = keys.find(key => translate('en', key) === disclosure);
  return translate(locale, key ?? 'ai.billing.unknown');
}
