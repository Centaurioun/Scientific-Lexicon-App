'use client';
import { useEffect, useRef, useState } from 'react';
import {
  normalizeUiLocale,
  UI_LOCALE_STORAGE_KEY,
  translate,
  type UiLocale,
} from '@/features/ui-locale/locale-catalog';
import {
  ERROR_BOUNDARY_DATASET_KEY,
  formatErrorTitle,
  observeDocumentTitle,
  resolveRecoveryTitle,
} from '@/features/ui-locale/document-title';

interface ErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function AppErrorBoundary({ reset }: ErrorBoundaryProps) {
  // The boundary may render outside the locale provider. Read only the allowlisted UI preference.
  const [locale, setLocale] = useState<UiLocale>('en');
  const localeRef = useRef<UiLocale>('en');

  useEffect(() => {
    try {
      const saved = normalizeUiLocale(window.localStorage.getItem(UI_LOCALE_STORAGE_KEY));
      localeRef.current = saved;
      setLocale(saved);
    } catch {}
  }, []);

  useEffect(() => {
    document.documentElement.dataset[ERROR_BOUNDARY_DATASET_KEY] = 'true';
    return () => {
      delete document.documentElement.dataset[ERROR_BOUNDARY_DATASET_KEY];
      document.documentElement.lang = localeRef.current;
      document.title = resolveRecoveryTitle(localeRef.current, window.location.pathname);
    };
  }, []);

  useEffect(() => {
    localeRef.current = locale;
    document.documentElement.lang = locale;
    return observeDocumentTitle(document, () => formatErrorTitle(locale));
  }, [locale]);

  return (
    <main className="shell" role="alert">
      <section className="setup-card">
        <p className="status-label">{translate(locale, 'error.label')}</p>
        <h1>{translate(locale, 'error.title')}</h1>
        <p>{translate(locale, 'error.body')}</p>
        <button type="button" className="btn btn-primary" onClick={reset}>
          {translate(locale, 'error.retry')}
        </button>
      </section>
    </main>
  );
}
