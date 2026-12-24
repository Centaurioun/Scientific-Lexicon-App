import type { CurationDecision, LanguageTag, LanguageUse } from './schema';

function isTurkishLanguage(language?: LanguageTag | LanguageUse | null): boolean {
  if (!language) return false;
  if (typeof language === 'string') {
    return language === 'tr';
  }
  return language.kind === 'language' && language.tag === 'tr';
}

/**
 * Deterministic, host-locale-independent normalization for Decision Memory lookup keys.
 *
 * - Trims surrounding whitespace and normalizes Unicode to NFC so decomposed
 *   `I\u0307` becomes `\u0130` (`İ`) before case folding.
 * - For Turkish (`tr`), applies explicit `'tr'` locale lowercasing (`İ` -> `i`, `I` -> `ı`)
 *   and collapses legacy `i\u0307` (produced by non-Turkish `.toLowerCase()` on `İ`) to `i`.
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
      .toLocaleLowerCase('tr')
      .replace(/\u0307/g, '');
  }
  return nfc.toLowerCase();
}

/**
 * Checks whether a persisted CurationDecision matches a candidate surface under
 * language-aware normalization, preserving backward compatibility with legacy
 * records whose `normalizedKey` was previously computed via ASCII `.toLowerCase()`.
 */
export function matchesDecisionMemorySurface(
  decision: Pick<CurationDecision, 'observedSurface' | 'normalizedKey' | 'language'>,
  surface: string,
  language?: LanguageTag | LanguageUse | null,
): boolean {
  const comparisonLanguage = language ?? decision.language;
  const queryNormalized = normalizeDecisionMemoryKey(surface, comparisonLanguage);
  if (!queryNormalized) return false;

  const decSurfaceNormalized = normalizeDecisionMemoryKey(
    decision.observedSurface,
    decision.language,
  );
  if (decSurfaceNormalized === queryNormalized) return true;

  const decKeyNormalized = normalizeDecisionMemoryKey(
    decision.normalizedKey,
    decision.language,
  );
  const isLegacyAsciiLowercaseKey =
    decision.observedSurface.trim().length > 0 &&
    decision.normalizedKey.trim() === decision.observedSurface.trim().toLowerCase() &&
    decKeyNormalized !== decSurfaceNormalized;

  return !isLegacyAsciiLowercaseKey && decKeyNormalized === queryNormalized;
}
