import {
  getWorkspaceDestination,
  translate,
  type UiLocale,
} from './locale-catalog';

export const DEFAULT_DOCUMENT_TITLE = 'TermForge — Scientific Lexicon';
export const ERROR_BOUNDARY_DATASET_KEY = 'termforgeErrorBoundary';

export function formatWorkspaceTitle(
  locale: UiLocale,
  pathname: string | null | undefined,
): string | null {
  const destination = getWorkspaceDestination(pathname ?? '');
  if (!destination) return null;
  return `${translate(locale, destination.labelKey)} — TermForge`;
}

export function formatErrorTitle(locale: UiLocale): string {
  return `${translate(locale, 'error.title')} — TermForge`;
}

export function resolveRecoveryTitle(
  locale: UiLocale,
  pathname: string | null | undefined,
): string {
  return formatWorkspaceTitle(locale, pathname) ?? DEFAULT_DOCUMENT_TITLE;
}

export function observeDocumentTitle(
  doc: Document,
  getExpectedTitle: () => string | null,
  ObserverCtor: typeof MutationObserver | undefined = typeof MutationObserver !== 'undefined'
    ? MutationObserver
    : undefined,
): () => void {
  const applyIfNeeded = () => {
    const expected = getExpectedTitle();
    if (expected !== null && doc.title !== expected) {
      doc.title = expected;
    }
  };

  applyIfNeeded();

  if (!ObserverCtor || !doc.head) {
    return () => {};
  }

  const observer = new ObserverCtor(() => {
    applyIfNeeded();
  });
  observer.observe(doc.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });

  return () => {
    observer.disconnect();
  };
}
