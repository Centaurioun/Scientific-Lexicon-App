'use client';

import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DEFAULT_UI_LOCALE,
  UI_LOCALE_STORAGE_KEY,
  normalizeUiLocale,
  translate,
  type UiLocale,
  type UiMessageKey,
} from './locale-catalog';
import {
  ERROR_BOUNDARY_DATASET_KEY,
  formatWorkspaceTitle,
  observeDocumentTitle,
} from './document-title';

interface UiLocaleContextValue {
  readonly locale: UiLocale;
  readonly setLocale: (locale: UiLocale) => void;
  readonly t: (key: UiMessageKey) => string;
}

const UiLocaleContext = createContext<UiLocaleContextValue | null>(null);

/** Only the allowlisted UI preference is persisted. No document/controller identity depends on locale. */
export function UiLocaleProvider({ children }: { readonly children: ReactNode }) {
  const pathname = usePathname();
  const [locale, setLocaleState] = useState<UiLocale>(DEFAULT_UI_LOCALE);
  const explicitlyChanged = useRef(false);

  useEffect(() => {
    if (explicitlyChanged.current) return;
    try {
      setLocaleState(normalizeUiLocale(window.localStorage.getItem(UI_LOCALE_STORAGE_KEY)));
    } catch {
      // Blocked storage must not prevent an in-memory UI preference.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    return observeDocumentTitle(document, () => {
      if (document.documentElement.dataset[ERROR_BOUNDARY_DATASET_KEY] === 'true') {
        return null;
      }
      return formatWorkspaceTitle(locale, pathname);
    });
  }, [locale, pathname]);

  const setLocale = useCallback((next: UiLocale) => {
    const safe = normalizeUiLocale(next);
    explicitlyChanged.current = true;
    setLocaleState(safe);
    try {
      window.localStorage.setItem(UI_LOCALE_STORAGE_KEY, safe);
    } catch {
      // Preference remains usable in this session even if browser storage is unavailable.
    }
  }, []);

  const t = useCallback((key: UiMessageKey) => translate(locale, key), [locale]);
  const value = useMemo(() => ({ locale, setLocale, t }), [locale, setLocale, t]);
  return <UiLocaleContext.Provider value={value}>{children}</UiLocaleContext.Provider>;
}

export function useUiLocale(): UiLocaleContextValue {
  const value = useContext(UiLocaleContext);
  if (!value) throw new Error('UiLocaleProvider is missing in the component tree.');
  return value;
}
