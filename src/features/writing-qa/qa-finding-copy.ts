import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';
import type { QaFinding } from '@/domain/writing-qa';
import { EXPRESSION_ROLES } from '@/domain/schema';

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
  // Some engine-owned parameters are not separate finding fields. Extract only bounded,
  // strictly delimited values, then verify the complete producer sentence below.
  if (finding.kind === 'nonpreferred-variant-use') {
    const match = /^Canonical ([a-z/]+) variant "/.exec(finding.rationale);
    const roles = match?.[1]?.split('/');
    if (roles?.length && roles.every(role => EXPRESSION_ROLES.some(known => known === role))) {
      const roleText = roles.join('/');
      if (finding.protectedOverlap && finding.suggestedForm === null) add('qa.rationale.variantProtected', { roles: roleText });
      if (!finding.protectedOverlap && finding.suggestedForm === null) {
        for (const status of ['incomplete', 'unavailable'] as const) add('qa.rationale.variantIncomplete', { roles: roleText, status });
        add('qa.rationale.variantNoPreferred', { roles: roleText });
      }
      if (!finding.protectedOverlap && finding.suggestedForm !== null) add('qa.rationale.variantPreferred', { roles: roleText });
    }
  }
  if (finding.kind === 'advisory-case-mismatch' && finding.suggestedForm !== null && !finding.protectedOverlap) add('qa.rationale.caseMismatch');
  if (finding.ruleIds.length === 1 && finding.suggestedForm === null) {
    for (const kind of ['preferred-form', 'avoid-form', 'case-policy', 'abbreviation-policy'] as const) {
      if (finding.kind !== `editorial-${kind}`) continue;
      if (finding.protectedOverlap) add('qa.rationale.editorialProtected', { rule: finding.ruleIds[0]!, kind });
      else for (const status of ['incomplete', 'unavailable'] as const) add('qa.rationale.editorialIncomplete', { rule: finding.ruleIds[0]!, kind, status });
    }
  }
  if (finding.kind === 'phrase-repetition-advisory') {
    const prefix = `Exact phrasebank variant "${finding.observedSurface}" repeats `;
    if (finding.rationale.startsWith(prefix)) {
      const count = /^([0-9]+) times in the analyzed text;/.exec(finding.rationale.slice(prefix.length))?.[1];
      if (count && Number.isSafeInteger(Number(count)) && Number(count) >= 2) add('qa.rationale.phraseRepeat', { count });
    }
  }
  if (finding.kind === 'bilingual-possible-mismatch' && finding.side === 'pair' && finding.segmentId !== null &&
      finding.sourceSpan && finding.targetSpan && finding.conceptIds.length === 2) {
    for (const [sourceId, targetId] of [[finding.conceptIds[0]!, finding.conceptIds[1]!], [finding.conceptIds[1]!, finding.conceptIds[0]!]]) {
      add('qa.rationale.possibleMismatch', { sourceId, targetId, sourceSurface: finding.sourceSpan.surface, targetSurface: finding.targetSpan.surface });
    }
  }
  for (const [key, params] of candidates) {
    if (format('en', key, params) !== finding.rationale) continue;
    const localized = { ...params };
    if (typeof params.roles === 'string') localized.roles = params.roles.split('/').map(role => {
      const known = EXPRESSION_ROLES.find(value => value === role);
      return known ? translate(locale, `termRole.${known}`) : role;
    }).join('/');
    if (params.status === 'incomplete' || params.status === 'unavailable' || params.status === 'complete') localized.status = translate(locale, `qa.rationaleCoverage.${params.status}`);
    if (params.kind === 'preferred-form' || params.kind === 'avoid-form' || params.kind === 'case-policy' || params.kind === 'abbreviation-policy') localized.kind = translate(locale, `pb.ruleKind.${params.kind}`);
    return format(locale, key, localized);
  }
  return finding.rationale;
}
