import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';
import type { QaRuleConflict } from '@/domain/writing-qa';

const FIXED_KEYS = [
  "qa.engine.noScore",
  "qa.engine.disabled",
  "qa.engine.noLibrarySession",
  "qa.engine.noLibrary",
  "qa.engine.budget",
  "qa.engine.noProfile",
  "qa.engine.noPhrasebank",
  "qa.engine.pairedOnly",
  "qa.engine.pairedOccurrence",
  "qa.engine.pairedConsistency",
  "qa.engine.singleEditorial",
  "qa.engine.singlePhrase",
  "qa.engine.limitSession",
  "qa.engine.limitScore",
  "qa.engine.limitMorph",
  "qa.engine.limitMarkdown",
  "qa.engine.limitFormats",
  "qa.engine.guardUnavailable",
  "qa.engine.guardActive",
  "qa.engine.exportFailed",
] as const;
const NUMERIC_TEMPLATE_KEYS = [
  "qa.engine.scanned",
  "qa.engine.consistency",
  "qa.engine.guard",
  "qa.engine.phraseRefs",
  "qa.engine.bilingual",
  "qa.engine.numeric",
  "qa.engine.scanLimit",
  "qa.engine.archivedLimit",
  "qa.engine.guardBudget",
  "qa.engine.guardSpan",
  "qa.engine.occurrenceLimit",
  "qa.engine.termBudget",
  "qa.engine.editorialBudget",
  "qa.engine.bilingualBudget",
  "qa.engine.beforeEditorial",
  "qa.engine.morphBudget",
  "qa.engine.asciiBudget",
  "qa.engine.literalBudget",
  "qa.engine.repetitionBudget",
  "qa.engine.englishBudget",
  "qa.engine.turkishBudget",
  "qa.engine.exactLimit",
  "qa.engine.hypothesisLimit",
] as const;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compileNumericTemplate(key: UiMessageKey) {
  const template = translate('en', key);
  const names: string[] = [];
  let expression = '^';
  let offset = 0;
  for (const match of template.matchAll(/\{([A-Za-z]+)\}/g)) {
    expression += escapeRegex(template.slice(offset, match.index!)) + '([0-9]+(?:,[0-9]{3})*)';
    names.push(match[1]);
    offset = match.index! + match[0].length;
  }
  expression += escapeRegex(template.slice(offset)) + '$';
  return { key, names, pattern: new RegExp(expression) };
}

const TEMPLATES = NUMERIC_TEMPLATE_KEYS.map(compileNumericTemplate);

/** Only recognize the engine's known exact messages and anchored numeric templates.
 * Do not translate arbitrary evidence, profile names, user text or provider output.
 * Unknown producer messages are preserved for explicit residual review.
 */
export function presentQaEngineCopy(locale: UiLocale, value: string): string {
  if (locale === 'en') return value;
  const fixed = FIXED_KEYS.find(key => translate('en', key) === value);
  if (fixed) return translate(locale, fixed);
  for (const item of TEMPLATES) {
    const match = item.pattern.exec(value);
    if (!match) continue;
    return translate(locale, item.key).replace(/\{([A-Za-z]+)\}/g, (placeholder, name: string) => {
      const index = item.names.indexOf(name);
      return index < 0 ? placeholder : match[index + 1];
    });
  }
  const profile = /^Profile "([\s\S]*)": applied (\d+) scoped literal rule\(s\), skipped (\d+) out-of-scope rule\(s\), (\d+) conflict\(s\) surfaced \(protected guard: (complete|incomplete|unavailable)\)\.$/.exec(value);
  if (profile) {
    const status = profile[5] as 'complete' | 'incomplete' | 'unavailable';
    const params: Readonly<Record<string, string>> = { profile: profile[1], applied: profile[2], skipped: profile[3], conflicts: profile[4], status: translate(locale, `qa.rationaleCoverage.${status}`) };
    return translate(locale, 'qa.engine.profileCoverage').replace(/\{([A-Za-z]+)\}/g, (placeholder, name: string) => Object.prototype.hasOwnProperty.call(params, name) ? params[name] : placeholder);
  }
  const offered = /^Advisory QA report "([\s\S]*)" offered for download \(([0-9]+(?:,[0-9]{3})*) bytes, (with bounded excerpts|matched substrings & findings included — full source omitted)\)\.$/.exec(value);
  if (offered) return translate(locale, offered[3] === 'with bounded excerpts' ? 'qa.engine.exportExcerpt' : 'qa.engine.exportNoSource').replace(/\{(filename|bytes)\}/g, (_, name) => name === 'filename' ? offered[1] : offered[2]);
  return value;
}

const CONFLICT_TEMPLATES: readonly (readonly [UiMessageKey, RegExp])[] = [
  ['qa.conflict.preferred', /^Active preferred-form rules "(?<a>[^"\r\n]+)" \(→ "(?<replacementA>[\s\S]*)"\) and "(?<b>[^"\r\n]+)" \(→ "(?<replacementB>[\s\S]*)"\) specify conflicting replacements for "(?<surface>[\s\S]*)" in overlapping scope \((?<scopeA>[a-z-]+) \/ (?<scopeB>[a-z-]+)\)\.$/],
  ['qa.conflict.duplicate', /^Duplicate active preferred-form target "(?<surface>[\s\S]*)" across rules "(?<a>[^"\r\n]+)" and "(?<b>[^"\r\n]+)" in overlapping scope \((?<scopeA>[a-z-]+) \/ (?<scopeB>[a-z-]+)\)\.$/],
  ['qa.conflict.avoidReplacement', /^Rule "(?<a>[^"\r\n]+)" prefers "(?<replacementA>[\s\S]*)" while rule "(?<b>[^"\r\n]+)" marks "(?<surface>[\s\S]*)" as avoid-form in overlapping scope \((?<scopeA>[a-z-]+) \/ (?<scopeB>[a-z-]+)\)\.$/],
  ['qa.conflict.avoidTarget', /^Rule "(?<a>[^"\r\n]+)" and avoid-form rule "(?<b>[^"\r\n]+)" both target "(?<surface>[\s\S]*)" in overlapping scope \((?<scopeA>[a-z-]+) \/ (?<scopeB>[a-z-]+)\)\.$/],
  ['qa.conflict.sameKind', /^Active (?<kind>(?:preferred-form|avoid-form|case-policy|abbreviation-policy)) rules "(?<a>[^"\r\n]+)" and "(?<b>[^"\r\n]+)" target overlapping literal "(?<surface>[\s\S]*)" \((?<scopeA>[a-z-]+) \/ (?<scopeB>[a-z-]+)\)\.$/],
];

/** Rule ordering in the explanation need not match sorted conflict IDs. */
export function presentQaConflictReason(locale: UiLocale, conflict: QaRuleConflict): string {
  if (locale === 'en') return conflict.reason;
  for (const [key, pattern] of CONFLICT_TEMPLATES) {
    const params = pattern.exec(conflict.reason)?.groups;
    if (!params) continue;
    if (!((params.a === conflict.ruleIdA && params.b === conflict.ruleIdB) ||
          (params.a === conflict.ruleIdB && params.b === conflict.ruleIdA))) continue;
    const kind = params.kind;
    const kindLabel = kind === 'preferred-form' || kind === 'avoid-form' || kind === 'case-policy' || kind === 'abbreviation-policy'
      ? translate(locale, `pb.ruleKind.${kind}`) : kind;
    return translate(locale, key).replace(/\{([A-Za-z]+)\}/g, (placeholder, name: string) =>
      name === 'kind' && kindLabel ? kindLabel : Object.prototype.hasOwnProperty.call(params, name) ? params[name] : placeholder);
  }
  return conflict.reason;
}
