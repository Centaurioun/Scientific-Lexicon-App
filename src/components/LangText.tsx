'use client';

import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';
import {
  normalizeBcp47Tag,
  resolveContentLang,
  type ContentLanguageInput,
} from '@/domain/language-tag';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import type { UiLocale } from '@/features/ui-locale/locale-catalog';

export { normalizeBcp47Tag, resolveContentLang, type ContentLanguageInput };

export type LangTextElement = 'span' | 'strong' | 'div' | 'p' | 'button';

export type LangTextProps<T extends LangTextElement = 'span'> = {
  readonly as?: T;
  readonly language: ContentLanguageInput;
  readonly uiLocale?: UiLocale;
  readonly 'data-testid'?: string;
  readonly children?: ReactNode;
} & Omit<ComponentPropsWithoutRef<T>, 'as' | 'lang' | 'language' | 'children'>;

/**
 * Polymorphic wrapper that emits a WCAG 2.2 SC 3.1.2 / H58 BCP-47 `lang` attribute
 * only when the content language is known and its primary subtag differs from the active UI locale.
 */
export function LangText<T extends LangTextElement = 'span'>({
  as,
  language,
  uiLocale,
  children,
  ...rest
}: LangTextProps<T>) {
  const { locale } = useUiLocale();
  const resolvedLang = resolveContentLang(language, uiLocale ?? locale);
  const Component = (as ?? 'span') as ElementType;

  return (
    <Component {...rest} lang={resolvedLang}>
      {children}
    </Component>
  );
}
