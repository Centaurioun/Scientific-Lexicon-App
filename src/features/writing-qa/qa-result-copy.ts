import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';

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
  "qa.engine.limitFormats"
] as const;
const NUMERIC_TEMPLATE_KEYS = [
  "qa.engine.scanned",
  "qa.engine.consistency",
  "qa.engine.guard",
  "qa.engine.phraseRefs",
  "qa.engine.bilingual",
  "qa.engine.numeric",
  "qa.engine.scanLimit",
  "qa.engine.archivedLimit"
] as const;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compileNumericTemplate(key: UiMessageKey) {
  const template = translate('en', key);
  const names: string[] = [];
  let expression = '^';
  let offset = 0;
  for (const match of template.matchAll(/\{([A-Za-z]+)\}/g)) {
    expression += escapeRegex(template.slice(offset, match.index!)) + '([0-9]+)';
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
  return value;
}
