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

function isLegacyAsciiLowercaseKey(
  decision: Pick<CurationDecision, 'observedSurface' | 'normalizedKey'>,
  decSurfaceNormalized: string,
  decKeyNormalized: string,
): boolean {
  const trimmedSurface = decision.observedSurface.trim();
  const trimmedKey = decision.normalizedKey.trim();
  if (!trimmedSurface || !trimmedKey) return false;
  if (decKeyNormalized === decSurfaceNormalized) return false;
  return (
    trimmedKey === trimmedSurface.toLowerCase() ||
    trimmedKey.normalize('NFC') === trimmedSurface.normalize('NFC').toLowerCase()
  );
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
    return turkishComparisonKey(trimmed.normalize('NFC').replace(/i\u0307/g, 'i'));
  }
  return trimmed.normalize('NFC').toLowerCase();
}

/**
 * Checks whether a decision's language matches an explicit language filter.
 * When `filterLanguage` is omitted or `'all'`, all decision languages are accepted.
 */
export function matchesDecisionLanguage(
  decisionLanguage: LanguageUse,
  filterLanguage?: LanguageTag | LanguageUse | 'all' | null,
): boolean {
  if (!filterLanguage || filterLanguage === 'all') return true;
  if (typeof filterLanguage === 'string') {
    if (decisionLanguage.kind !== 'language') return false;
    const decTag = decisionLanguage.tag.toLowerCase();
    const reqTag = filterLanguage.toLowerCase();
    return reqTag.includes('-')
      ? decTag === reqTag
      : decTag === reqTag || decTag.startsWith(`${reqTag}-`);
  }
  if (filterLanguage.kind !== 'language') {
    return decisionLanguage.kind === filterLanguage.kind;
  }
  return matchesDecisionLanguage(decisionLanguage, filterLanguage.tag);
}

/**
 * Checks whether a persisted CurationDecision matches a candidate surface under
 * exact language-aware normalization, guarding against legacy records whose
 * `normalizedKey` was corrupted by ASCII `.toLowerCase()` (e.g. `IŞIK` -> `işik`).
 * Never mutates the stored decision record.
 */
export function matchesDecisionMemorySurface(
  decision: Pick<CurationDecision, 'observedSurface' | 'normalizedKey' | 'language'>,
  surface: string,
  language?: LanguageTag | LanguageUse | null,
): boolean {
  const effectiveLanguage =
    decision.language.kind === 'language' ? decision.language : language;
  const queryNormalized = normalizeDecisionKey(surface, effectiveLanguage);
  if (!queryNormalized) return false;

  const decSurfaceNormalized = normalizeDecisionKey(
    decision.observedSurface,
    effectiveLanguage,
  );
  if (decSurfaceNormalized === queryNormalized) return true;

  const decKeyNormalized = normalizeDecisionKey(
    decision.normalizedKey,
    effectiveLanguage,
  );
  if (isLegacyAsciiLowercaseKey(decision, decSurfaceNormalized, decKeyNormalized)) {
    return false;
  }
  return decKeyNormalized === queryNormalized;
}

/**
 * Exact scoped advisory matching for CurationPanel.
 * Requires non-empty surface and domain scope, enforces explicit language filtering,
 * exact domain scope equality, exact surface matching (with legacy-key guard),
 * and active + concept/global scope.
 */
export function matchScopedAdvisoryDecisions(params: {
  readonly decisions: readonly CurationDecision[];
  readonly conceptId: string | null | undefined;
  readonly surface: string;
  readonly domainScope: string;
  readonly language: LanguageTag | LanguageUse;
}): readonly CurationDecision[] {
  const trimmedSurface = params.surface.trim();
  const trimmedScope = params.domainScope.trim();
  if (!trimmedSurface || !trimmedScope) return [];

  return params.decisions
    .filter((decision) => {
      if (decision.status !== 'active') return false;
      const inConceptScope =
        decision.conceptId === null ||
        (params.conceptId != null && decision.conceptId === params.conceptId);
      if (!inConceptScope) return false;
      if (!matchesDecisionLanguage(decision.language, params.language)) return false;

      const effectiveLanguage =
        decision.language.kind === 'language' ? decision.language : params.language;
      if (!matchesDecisionMemorySurface(decision, trimmedSurface, effectiveLanguage)) {
        return false;
      }

      const expectedScope = normalizeDecisionKey(trimmedScope, effectiveLanguage);
      const decisionScope = normalizeDecisionKey(decision.domainScope, effectiveLanguage);
      return decisionScope === expectedScope;
    })
    .sort((a, b) => compareCodeUnits(a.id, b.id));
}

/**
 * Broad browsing helper for inspecting and archiving active CurationDecision records
 * in the current concept/global scope. Separate from exact advisory matching.
 * Supports optional explicit language filtering and substring narrowing on surface
 * (guarded against corrupted legacy ASCII keys) and domain scope.
 */
export function browseScopedCurationDecisions(params: {
  readonly decisions: readonly CurationDecision[];
  readonly conceptId: string | null | undefined;
  readonly query?: string;
  readonly domainScope?: string;
  readonly language?: LanguageTag | LanguageUse | 'all' | null;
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
      if (!matchesDecisionLanguage(decision.language, params.language)) return false;

      const effectiveLanguage =
        decision.language.kind === 'language'
          ? decision.language
          : params.language && params.language !== 'all'
            ? params.language
            : undefined;

      if (trimmedQuery) {
        const queryKey = normalizeDecisionKey(trimmedQuery, effectiveLanguage);
        const observedKey = normalizeDecisionKey(decision.observedSurface, effectiveLanguage);
        const decisionKey = normalizeDecisionKey(decision.normalizedKey, effectiveLanguage);
        const allowKeyMatch = !isLegacyAsciiLowercaseKey(
          decision,
          observedKey,
          decisionKey,
        );
        if (!observedKey.includes(queryKey) && !(allowKeyMatch && decisionKey.includes(queryKey))) {
          return false;
        }
      }

      if (trimmedScope) {
        const scopeQuery = normalizeDecisionKey(trimmedScope, effectiveLanguage);
        const decisionScope = normalizeDecisionKey(decision.domainScope, effectiveLanguage);
        if (!decisionScope.includes(scopeQuery)) {
          return false;
        }
      }

      return true;
    })
    .sort((a, b) => compareCodeUnits(a.id, b.id));
}
