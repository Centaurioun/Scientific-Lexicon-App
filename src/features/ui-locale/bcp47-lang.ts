import type { LanguageTag, LanguageUse } from '@/domain/schema';
import type { QaLanguage } from '@/domain/writing-qa';
import type { UiLocale } from './locale-catalog';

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

function toAsciiLower(value: string): string {
  return value.replace(/[A-Z]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 32));
}

/**
 * Presentation-only normalizer that maps TermForge language representations to
 * canonical BCP-47 HTML `lang` attribute values (`en`, `en-US`, `en-GB`, `tr`)
 * per WCAG 2.2 SC 3.1.2 (Language of Parts).
 *
 * Returns `undefined` for `shared`, `undetermined`, `mixed`, unknown/empty/nullish
 * inputs, or when the primary language subtag matches `activeLocale`.
 */
export function toBcp47Lang(
  language: ContentLanguageInput,
  activeLocale?: UiLocale | string | null,
): LanguageTag | undefined {
  if (!language) return undefined;
  const raw =
    typeof language === 'string'
      ? language
      : language.kind === 'language'
        ? language.tag
        : null;
  if (!raw) return undefined;
  const canonical = CANONICAL_BCP47_TAGS[toAsciiLower(raw.trim())];
  if (!canonical) return undefined;
  if (activeLocale) {
    const activePrimary = toAsciiLower(activeLocale.trim()).split('-')[0];
    const tagPrimary = toAsciiLower(canonical).split('-')[0];
    if (activePrimary && tagPrimary === activePrimary) {
      return undefined;
    }
  }
  return canonical;
}
