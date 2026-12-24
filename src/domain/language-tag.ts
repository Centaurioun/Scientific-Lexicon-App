import type { LanguageTag, LanguageUse } from '@/domain/schema';
import type { QaLanguage } from '@/domain/writing-qa';
import type { UiLocale } from '@/features/ui-locale/locale-catalog';

export type ContentLanguageInput =
  | LanguageUse
  | LanguageTag
  | QaLanguage
  | string
  | null
  | undefined;

const CANONICAL_BCP47_TAGS: Readonly<Record<string, LanguageTag>> = {
  en: 'en',
  'en-us': 'en-US',
  'en-gb': 'en-GB',
  tr: 'tr',
};

/**
 * Normalizes a LanguageUse, LanguageTag, QaLanguage, or raw language string
 * into a canonical BCP-47 tag supported by TermForge (`en`, `en-US`, `en-GB`, `tr`).
 * Returns `undefined` for `shared`, `undetermined`, empty, or unrecognized values.
 */
export function normalizeBcp47Tag(input: ContentLanguageInput): LanguageTag | undefined {
  if (input == null) return undefined;

  let raw: string;
  if (typeof input === 'string') {
    raw = input.trim();
  } else if (typeof input === 'object' && 'kind' in input) {
    if (input.kind !== 'language') return undefined;
    raw = input.tag.trim();
  } else {
    return undefined;
  }

  if (!raw) return undefined;
  const asciiLower = raw.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
  return CANONICAL_BCP47_TAGS[asciiLower];
}

function extractPrimarySubtag(tag: string): string {
  const dashIndex = tag.indexOf('-');
  const primary = dashIndex >= 0 ? tag.slice(0, dashIndex) : tag;
  return primary.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

/**
 * Resolves the HTML `lang` attribute value for bilingual content per WCAG 2.2 SC 3.1.2 / H58.
 * Returns a valid BCP-47 tag only when the content language is known and its primary subtag
 * differs from the active UI locale; returns `undefined` otherwise.
 */
export function resolveContentLang(
  input: ContentLanguageInput,
  uiLocale: UiLocale,
): LanguageTag | undefined {
  const tag = normalizeBcp47Tag(input);
  if (!tag) return undefined;

  const contentPrimary = extractPrimarySubtag(tag);
  const activePrimary = extractPrimarySubtag(uiLocale);
  if (contentPrimary === activePrimary) {
    return undefined;
  }

  return tag;
}
