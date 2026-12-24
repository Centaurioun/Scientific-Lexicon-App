import {
  compareCodeUnits,
  type CurationDecision,
  type LanguageTag,
  type LanguageUse,
} from '@/domain/schema';
import { turkishComparisonKey } from './turkish-tokenizer';

function isTurkishLanguage(language?: LanguageTag | LanguageUse | null): boolean {
  if (!language) return false;
  if (typeof language === 'string') {
    const base = language.split('-')[0]?.toLowerCase();
    return base === 'tr';
  }
  return language.kind === 'language' && language.tag === 'tr';
}

/**
 * Deterministic, locale-independent Decision Memory key normalization.
 * - For Turkish (`tr`), applies Unicode NFC + Turkish case folding (`I` -> `ı`, `İ` -> `i`)
 *   and collapses legacy `i` + U+0307 sequences produced by non-Turkish `.toLowerCase()`.
 * - For English and non-Turkish languages (`en`, `en-US`, `en-GB`, `shared`, `undetermined`),
 *   applies Unicode NFC + ECMAScript locale-independent `.toLowerCase()`.
 */
export function normalizeDecisionKey(
  surface: string,
  language?: LanguageTag | LanguageUse | null,
): string {
  const trimmed = surface.trim();
  if (!trimmed) return '';
  if (isTurkishLanguage(language)) {
    return turkishComparisonKey(trimmed.replace(/i\u0307/g, 'i'));
  }
  return trimmed.normalize('NFC').toLowerCase();
}

export function filterScopedCurationDecisions(params: {
  readonly decisions: readonly CurationDecision[];
  readonly conceptId: string | null | undefined;
  readonly query?: string;
  readonly domainScope?: string;
}): readonly CurationDecision[] {
  const trimmedQuery = (params.query ?? '').trim();
  const trimmedScope = (params.domainScope ?? '').trim();

  return params.decisions
    .filter((decision) => {
      if (decision.status !== 'active') return false;
      const inConceptScope =
        decision.conceptId === null ||
        (params.conceptId != null && decision.conceptId === params.conceptId);
      if (!inConceptScope) return false;

      if (trimmedQuery) {
        const queryKey = normalizeDecisionKey(trimmedQuery, decision.language);
        const decisionKey = normalizeDecisionKey(
          decision.normalizedKey || decision.observedSurface,
          decision.language,
        );
        const observedKey = normalizeDecisionKey(decision.observedSurface, decision.language);
        if (!decisionKey.includes(queryKey) && !observedKey.includes(queryKey)) {
          return false;
        }
      }

      if (trimmedScope) {
        const scopeQuery = normalizeDecisionKey(trimmedScope, decision.language);
        const decisionScope = normalizeDecisionKey(decision.domainScope, decision.language);
        if (!decisionScope.includes(scopeQuery)) {
          return false;
        }
      }

      return true;
    })
    .sort((a, b) => compareCodeUnits(a.id, b.id));
}
