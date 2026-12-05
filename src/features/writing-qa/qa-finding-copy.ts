import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';
import type { QaFinding } from '@/domain/writing-qa';

type Values = Readonly<Record<string, string | number>>;
function format(locale: UiLocale, key: UiMessageKey, values: Values): string {
  return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (placeholder, name: string) =>
    Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : placeholder);
}

/** Translate only known producer messages reconstructed from structured evidence.
 * Never change scientific surface text, IDs, suggested forms, raw rationale or report output.
 * Unknown or contradictory variants are explicitly preserved rather than guessed.
 */
export function presentQaFindingRationale(locale: UiLocale, finding: QaFinding): string {
  if (locale === 'en') return finding.rationale;
  const values: Values = {
    surface: finding.observedSurface, count: finding.conceptIds.length,
    ids: finding.conceptIds.join(', '), id: finding.conceptIds[0] ?? '',
    rules: finding.ruleIds.join(', '), segment: finding.segmentId ?? '',
    suggestion: finding.suggestedForm ?? '',
  };
  const candidates: [UiMessageKey, Values][] = [];
  const add = (key: UiMessageKey, extra: Values = {}) => candidates.push([key, { ...values, ...extra }]);
  switch (finding.kind) {
    case 'protected-expression-review':
      add('qa.rationale.protected'); break;
    case 'ambiguous-homonym':
      add('qa.rationale.homonym'); break;
    case 'editorial-conflict-suppressed':
      add('qa.rationale.conflict'); break;
    case 'bilingual-cannot-assess':
      add('qa.rationale.undetermined');
      add('qa.rationale.sourceHomonym');
      add('qa.rationale.sharedMissing');
      for (const language of ['en', 'tr', 'undetermined']) {
        add('qa.rationale.noRegistered', { language });
        add('qa.rationale.excluded', { language });
      }
      break;
    case 'bilingual-missing-target-term':
      for (const language of ['en', 'tr', 'undetermined']) {
        if (finding.suggestedForm !== null) add('qa.rationale.missingPreferred', { language });
        else add('qa.rationale.missingManual', { language });
      }
      break;
    case 'bilingual-target-only-term':
      for (const language of ['en', 'tr', 'undetermined']) add('qa.rationale.targetOnly', { language });
      break;
    case 'bilingual-placeholder-diff':
      if (finding.segmentId !== null) add(finding.side === 'source' ? 'qa.rationale.sourcePlaceholder' : 'qa.rationale.targetPlaceholder');
      break;
    case 'bilingual-numeric-surface-diff':
      if (finding.segmentId !== null) add(finding.side === 'source' ? 'qa.rationale.sourceNumber' : 'qa.rationale.targetNumber');
      break;
  }
  for (const [key, params] of candidates) {
    if (format('en', key, params) === finding.rationale) return format(locale, key, params);
  }
  return finding.rationale;
}
