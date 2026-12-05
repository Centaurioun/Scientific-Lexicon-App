import type { SemanticConceptSuggestion } from '@/application/semantic-similarity';
import { translate, type UiLocale, type UiMessageKey } from './locale-catalog';

function format(locale: UiLocale, key: UiMessageKey, values: Readonly<Record<string, string | number>>): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : placeholder);
}
const LABEL_KEYS = [
  "retrieval.advisoryLabel.exactRrf",
  "retrieval.advisoryLabel.exact",
  "retrieval.advisoryLabel.caseVariant",
  "retrieval.advisoryLabel.prefix",
  "retrieval.advisoryLabel.substring",
  "retrieval.advisoryLabel.hybrid",
  "retrieval.advisoryLabel.dense",
  "retrieval.advisoryLabel.lexical"
] as const;

export function presentRetrievalAdvisoryLabel(locale: UiLocale, value: string): string {
  const key = LABEL_KEYS.find(key => translate('en', key) === value);
  return key ? translate(locale, key) : value;
}

/** Match the producer's exact message using structured result fields.
 * Preserve unknown evidence, scientific literals, ranks and score precision.
 */
export function presentRetrievalExplanation(locale: UiLocale, hit: SemanticConceptSuggestion): string {
  if (locale === 'en') return hit.explanation;
  const field = (language: UiLocale) => hit.matchedField && hit.matchedField !== 'surface'
    ? format(language, 'retrieval.explanationField', { field: translate(language, `retrieval.fieldLabel.${hit.matchedField}`) })
    : '';
  const common = { surface: hit.matchedSurface, domain: hit.domain };
  if (hit.sourceKind === 'local-embeddinggemma2-hybrid-rrf' && hit.denseCosine !== null) {
    for (const backend of ['webgpu', 'wasm', 'local']) {
      const params = { ...common, backend, rank: hit.fusedRank, cosine: hit.denseCosine.toFixed(3), lexical: hit.lexicalScore === null ? 'n/a' : hit.lexicalScore.toFixed(3), field: field('en') };
      if (format('en', 'retrieval.explanationDense', params) === hit.explanation) {
        return format(locale, 'retrieval.explanationDense', { ...params, field: field(locale), lexical: hit.lexicalScore === null ? translate(locale, 'retrieval.na') : params.lexical });
      }
    }
  } else if (hit.sourceKind === 'lexical-trigram-advisory') {
    const params = { ...common, label: hit.advisoryStatusLabel, score: (hit.lexicalScore ?? 0).toFixed(3), field: field('en') };
    if (format('en', 'retrieval.explanationLexical', params) === hit.explanation) {
      return format(locale, 'retrieval.explanationLexical', { ...params, field: field(locale), label: presentRetrievalAdvisoryLabel(locale, hit.advisoryStatusLabel) });
    }
  }
  return hit.explanation;
}

/** Primary UI must not leak raw exception text, opaque IDs or source paths.
 * Original report remains unchanged; classify known producer messages only.
 */
export function presentRetrievalRejection(locale: UiLocale, reason: string): string {
  let key: UiMessageKey = 'retrieval.rejectionGeneric';
  if (reason === translate('en', 'retrieval.rejectionDocument')) key = 'retrieval.rejectionDocument';
  else if (reason === translate('en', 'retrieval.rejectionQuery')) key = 'retrieval.rejectionQuery';
  else if (/^Document scope libraryGeneration "[^"]*" does not match active snapshot generation "[^"]*"\.$/.test(reason)) key = 'retrieval.rejectionGeneration';
  else if (/^(?:Document retrieval scope requires taskProfile "retrieval-document"|Query embedding requires taskProfile "retrieval-query"), received "[^"]*"\.$/.test(reason)) key = 'retrieval.rejectionPurpose';
  else if (/^Query embedding backend\/space "[^"]*" does not match document scope "[^"]*"\.$/.test(reason)) key = 'retrieval.rejectionSpace';
  return translate(locale, key);
}
