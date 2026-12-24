import {
  compareCodeUnits,
  type CurationDecision,
  type LanguageTag,
  type LanguageUse,
} from './schema';

function isTurkishLanguage(language?: LanguageTag | LanguageUse | null): boolean {
  if (!language) return false;
  if (typeof language === 'string') {
    const base = language.split('-')[0]?.toLowerCase();
    return base === 'tr';
  }
  return (
    language.kind === 'language' &&
    language.tag.split('-')[0]?.toLowerCase() === 'tr'
  );
}

/**
 * Resolves a single symmetric normalization language for comparing a persisted
 * CurationDecision against a query or domain scope:
 * - Explicit decision languages (`kind === 'language'`) govern both sides.
 * - Language-neutral decisions (`shared`, `undetermined`, `mixed`) use the
 *   caller's comparison language when provided, or fall back to `decision.language`.
 */
export function resolveDecisionMemoryComparisonLanguage(
  decisionLanguage: LanguageUse,
  queryLanguage?: LanguageTag | LanguageUse | null,
): LanguageTag | LanguageUse {
  if (decisionLanguage.kind === 'language') {
    return decisionLanguage;
  }
  return queryLanguage ?? decisionLanguage;
}

/**
 * Deterministic, host-locale-independent normalization for Decision Memory lookup keys.
 *
 * - Trims surrounding whitespace and normalizes Unicode to NFC so decomposed
 *   `I\u0307` becomes `\u0130` (`İ`) before case folding.
 * - For Turkish (`tr`), collapses documented legacy `i\u0307` (produced by non-Turkish
 *   `.toLowerCase()` on `İ`) to `i` and applies explicit `'tr'` locale lowercasing
 *   (`İ` -> `i`, `I` -> `ı`) without stripping unrelated combining U+0307 marks.
 * - For English (`en`, `en-US`, `en-GB`) and non-Turkish/unspecified languages, uses
 *   standard Unicode `.toLowerCase()` (never host-locale `.toLocaleLowerCase()`).
 */
export function normalizeDecisionMemoryKey(
  surface: string,
  language?: LanguageTag | LanguageUse | null,
): string {
  const nfc = surface.trim().normalize('NFC');
  if (!nfc) return '';
  if (isTurkishLanguage(language)) {
    return nfc
      .replace(/i\u0307/g, 'i')
      .toLocaleLowerCase('tr');
  }
  return nfc.toLowerCase();
}

function isLegacyTurkishAsciiLowercaseKey(
  decision: Pick<CurationDecision, 'observedSurface' | 'normalizedKey' | 'language'>,
  decSurfaceNormalized: string,
  decKeyNormalized: string,
): boolean {
  return (
    isTurkishLanguage(decision.language) &&
    decision.observedSurface.trim().length > 0 &&
    decision.normalizedKey.trim() === decision.observedSurface.trim().toLowerCase() &&
    decKeyNormalized !== decSurfaceNormalized
  );
}

/**
 * Checks whether a persisted CurationDecision matches a candidate surface under
 * symmetric language-aware normalization, preserving backward compatibility with
 * legacy Turkish records whose `normalizedKey` was computed via ASCII `.toLowerCase()`.
 */
export function matchesDecisionMemorySurface(
  decision: Pick<CurationDecision, 'observedSurface' | 'normalizedKey' | 'language'>,
  surface: string,
  language?: LanguageTag | LanguageUse | null,
): boolean {
  const effectiveLanguage = resolveDecisionMemoryComparisonLanguage(
    decision.language,
    language,
  );
  const queryNormalized = normalizeDecisionMemoryKey(surface, effectiveLanguage);
  if (!queryNormalized) return false;

  const decSurfaceNormalized = normalizeDecisionMemoryKey(
    decision.observedSurface,
    effectiveLanguage,
  );
  if (decSurfaceNormalized === queryNormalized) return true;

  const decKeyNormalized = normalizeDecisionMemoryKey(
    decision.normalizedKey,
    effectiveLanguage,
  );
  const ignoreLegacyKey = isLegacyTurkishAsciiLowercaseKey(
    decision,
    decSurfaceNormalized,
    decKeyNormalized,
  );

  return !ignoreLegacyKey && decKeyNormalized === queryNormalized;
}

/**
 * Filters active CurationDecisions scoped to a concept (plus global `conceptId === null`
 * decisions) for interactive browsing in CurationPanel, with optional language-aware
 * surface and domain-scope narrowing and deterministic code-unit ordering.
 */
export function filterScopedCurationDecisions(params: {
  readonly decisions: readonly CurationDecision[];
  readonly conceptId: string | null | undefined;
  readonly query?: string;
  readonly domainScope?: string;
  readonly language?: LanguageTag | LanguageUse | null;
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

      const effectiveLanguage = resolveDecisionMemoryComparisonLanguage(
        decision.language,
        params.language,
      );

      if (trimmedQuery) {
        const queryKey = normalizeDecisionMemoryKey(trimmedQuery, effectiveLanguage);
        const observedKey = normalizeDecisionMemoryKey(
          decision.observedSurface,
          effectiveLanguage,
        );
        const decisionKey = normalizeDecisionMemoryKey(
          decision.normalizedKey || decision.observedSurface,
          effectiveLanguage,
        );
        const ignoreLegacyKey = isLegacyTurkishAsciiLowercaseKey(
          decision,
          observedKey,
          decisionKey,
        );
        const matchesObserved = observedKey.includes(queryKey);
        const matchesKey = !ignoreLegacyKey && decisionKey.includes(queryKey);
        if (!matchesObserved && !matchesKey) {
          return false;
        }
      }

      if (trimmedScope) {
        const scopeQuery = normalizeDecisionMemoryKey(trimmedScope, effectiveLanguage);
        const decisionScope = normalizeDecisionMemoryKey(
          decision.domainScope,
          effectiveLanguage,
        );
        if (!decisionScope.includes(scopeQuery)) {
          return false;
        }
      }

      return true;
    })
    .sort((a, b) => compareCodeUnits(a.id, b.id));
}
