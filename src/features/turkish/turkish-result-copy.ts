import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';
import { TURKISH_LIMITS, type TurkishAnalysisResult, type TurkishCombinedSpanItem, type TurkishExactMatch, type TurkishMorphologyHypothesis, type TurkishUnknownCandidate, type TurkishCheckCoverage, type TurkishUnsupportedNotice } from '@/domain/turkish-analysis';

/** Presentation only: never alter analysis identity, generated evidence or report serialization. */
export function formatTurkishResultCopy(locale: UiLocale, key: UiMessageKey, values: Readonly<Record<string, string | number>> = {}): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
  );
}

export function createTurkishResultPresenter(locale: UiLocale, result: TurkishAnalysisResult) {
  const copy = (key: UiMessageKey, values?: Readonly<Record<string, string | number>>) => formatTurkishResultCopy(locale, key, values);
  const exact = (m: TurkishExactMatch) => locale === 'en' ? m.rationale : m.ambiguous
    ? copy('trResult.homonym', { surface: m.surface, count: m.conceptIds.length })
    : copy('trResult.exact', { surface: m.surface, languages: m.languageLabels.join(', ') || 'shared' });
  const morphology = (m: TurkishMorphologyHypothesis) => {
    if (locale === 'en') return m.rationale;
    const bases = m.analyses.map(a => `"${a.baseText}" + -${a.suffixChain.join('-')}`).join('; ');
    return copy(m.exactRegisteredOverlap ? 'trResult.morphOverlap' : m.protectedByAssertion ? 'trResult.morphProtected' : 'trResult.morph', { surface: m.surface, bases });
  };
  const unknown = (u: TurkishUnknownCandidate) => locale === 'en' ? u.rationale
    : copy(u.containsSymbolOrCodeToken ? 'trResult.unknownSymbol' : 'trResult.unknown', { tokens: u.tokenCount, count: u.occurrenceCountInDoc });
  const exactById = new Map(result.exactMatches.map(m => [m.id, m] as const));
  const morphById = new Map(result.morphologyHypotheses.map(m => [m.id, m] as const));
  const unknownById = new Map(result.unknownCandidates.map(m => [m.id, m] as const));
  const combined = (item: TurkishCombinedSpanItem) => {
    if (locale === 'en') return item.rationale;
    const e = item.exactMatchId ? exactById.get(item.exactMatchId) : undefined;
    const m = item.morphologyHypothesisId ? morphById.get(item.morphologyHypothesisId) : undefined;
    const u = item.unknownCandidateId ? unknownById.get(item.unknownCandidateId) : undefined;
    if ((item.exactMatchId && !e) || (item.morphologyHypothesisId && !m) || (item.unknownCandidateId && !u)) return item.rationale;
    return [e && exact(e), m && morphology(m), !e && !m && u && unknown(u)].filter(Boolean).join(' ') || item.rationale;
  };
  const coverage = (c: TurkishCheckCoverage): string => {
    if (locale === 'tr') return c.summary;
    const fixed: readonly UiMessageKey[] = ['trResult.coverage.disabled', 'trResult.coverage.noLibrary', 'trResult.coverage.tokenLimit', 'trResult.coverage.noMorph', 'trResult.coverage.userOrLimit', 'trResult.coverage.priorLimit'];
    for (const key of fixed) if (c.summary === translate('tr', key)) return copy(key);
    const key = ({
      tokenizer: 'trResult.coverage.tokenizer', 'exact-matcher': 'trResult.coverage.exact',
      'morphology-heuristic': 'trResult.coverage.morph', 'unknown-discovery': 'trResult.coverage.unknown',
    } as const)[c.stage];
    const values = { count: c.itemCount, selected: result.selectedExpressionCount, excluded: result.excludedExpressionCount };
    // Only recognize known engine-generated summaries, not arbitrary strings.
    return c.summary === formatTurkishResultCopy('tr', key, values) ? copy(key, values) : c.summary;
  };
  const notice = (n: TurkishUnsupportedNotice) => {
    if (locale === 'en') return n.message;
    if (n.reason === 'symbol-or-numeric-apostrophe' && n.surface !== null) return copy('trResult.notice.symbol', { surface: n.surface });
    if (n.reason === 'empty-or-no-tr-expressions') return copy('trResult.notice.noExpressions');
    if (n.reason === 'excluded-by-expression-cap') return copy('trResult.notice.excluded', { count: result.excludedExpressionCount, limit: TURKISH_LIMITS.maxSelectedExpressions });
    return n.message;
  };
  const reason = (value: string | null): string => {
    if (!value) return '';
    if (locale === 'en') return value;
    const match = value.match(/\(([0-9,]+)\)/);
    if (!match) return value;
    const values = { limit: match[1] };
    const candidates: readonly UiMessageKey[] = ['trResult.reason.token', 'trResult.reason.exact', 'trResult.reason.morphOps', 'trResult.reason.morphCount', 'trResult.reason.unknownOps', 'trResult.reason.unknownCount'];
    const key = candidates.find(key => value === formatTurkishResultCopy('en', key, values));
    return key ? copy(key, values) : value;
  };
  const limitation = (value: string) => {
    const fixed: readonly UiMessageKey[] = ['trResult.limit.heuristic', 'trResult.limit.irregular', 'trResult.limit.symbol', 'trResult.limit.readOnly'];
    const key = fixed.find(k => translate('tr', k) === value);
    if (key) return copy(key);
    const values = { count: result.excludedExpressionCount, limit: TURKISH_LIMITS.maxSelectedExpressions };
    if (value === formatTurkishResultCopy('tr', 'trResult.limit.excluded', values)) return copy('trResult.limit.excluded', values);
    if (result.incompleteReason && value === formatTurkishResultCopy('tr', 'trResult.limit.incomplete', { reason: result.incompleteReason })) return copy('trResult.limit.incomplete', { reason: reason(result.incompleteReason) });
    return value;
  };
  return { exact, morphology, unknown, combined, coverage, notice, reason, limitation };
}
