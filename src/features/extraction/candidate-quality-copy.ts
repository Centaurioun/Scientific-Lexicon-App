import type { ScientificCandidateAssessment, ScientificQualitySignal } from '@/application/candidate-quality';
import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';

/** Display-only projection: do not modify candidate identity, signals, ranking or source evidence. */
export function presentCandidateSignal(locale: UiLocale, signal: ScientificQualitySignal, assessment: ScientificCandidateAssessment): { label: string; explanation: string } {
  if (locale === 'en') return signal;
  const values: Record<string, string> = {};
  if (signal.code === 'multi-word-nominal-compound' || signal.code === 'long-scientific-term' || signal.code === 'repeated-document-salience') {
    const match = signal.label.match(/\(([0-9]+) (?:tokens|occurrences)\)$/);
    if (!match) return signal;
    values.count = match[1];
  }
  if (signal.code === 'nested-inside-longer-term') {
    if (!assessment.isNestedSubtermOf) return signal;
    values.surface = assessment.isNestedSubtermOf;
  }
  const format = (language: UiLocale, key: UiMessageKey) => translate(language, key).replace(/\{([A-Za-z]+)\}/g, (placeholder, name: string) => Object.prototype.hasOwnProperty.call(values, name) ? values[name]! : placeholder);
  const labelKey = signal.code === 'known-lexicon-link' && signal.label === 'Ambiguous Lexicon Match' ? 'candidateSignal.ambiguousMatch' : `candidateSignal.${signal.code}.label` as const;
  const bodyKey = `candidateSignal.${signal.code}.body` as const;
  if (format('en', labelKey) !== signal.label || format('en', bodyKey) !== signal.explanation) return signal;
  return { label: format(locale, labelKey), explanation: format(locale, bodyKey) };
}
