import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DOCUMENT_TITLE,
  ERROR_BOUNDARY_DATASET_KEY,
  formatErrorTitle,
  formatWorkspaceTitle,
  observeDocumentTitle,
  resolveRecoveryTitle,
} from '@/features/ui-locale/document-title';
import { WORKSPACE_DESTINATIONS, translate } from '@/features/ui-locale/locale-catalog';

class FakeMutationObserver {
  static instances: FakeMutationObserver[] = [];
  readonly callback: MutationCallback;
  observedTarget: Node | null = null;
  observedOptions: MutationObserverInit | undefined;
  disconnected = false;

  constructor(callback: MutationCallback) {
    this.callback = callback;
    FakeMutationObserver.instances.push(this);
  }

  observe(target: Node, options?: MutationObserverInit) {
    this.observedTarget = target;
    this.observedOptions = options;
  }

  disconnect() {
    this.disconnected = true;
  }

  trigger() {
    if (!this.disconnected) {
      this.callback([], this as unknown as MutationObserver);
    }
  }
}

function createFakeDocument(initialTitle: string) {
  const head = {} as HTMLHeadElement;
  const dataset: Record<string, string> = {};
  return {
    title: initialTitle,
    head,
    documentElement: {
      lang: 'en',
      dataset,
    },
  } as unknown as Document;
}

describe('A11Y-03 locale-aware document title sync and error recovery', () => {
  it('formats unique EN and TR titles for all nine workspace routes', () => {
    const enTitles = WORKSPACE_DESTINATIONS.map((d) => formatWorkspaceTitle('en', d.href));
    const trTitles = WORKSPACE_DESTINATIONS.map((d) => formatWorkspaceTitle('tr', d.href));

    expect(enTitles.every((t) => typeof t === 'string' && t.endsWith(' — TermForge'))).toBe(true);
    expect(trTitles.every((t) => typeof t === 'string' && t.endsWith(' — TermForge'))).toBe(true);
    expect(new Set(enTitles).size).toBe(9);
    expect(new Set(trTitles).size).toBe(9);
    expect(formatWorkspaceTitle('en', '/unknown')).toBeNull();
    expect(formatWorkspaceTitle('tr', null)).toBeNull();
  });

  it('re-applies localized Turkish title when Next.js metadata mutates <head> after navigation or reload', () => {
    FakeMutationObserver.instances = [];
    const doc = createFakeDocument('Settings — TermForge');

    const disconnect = observeDocumentTitle(
      doc,
      () => formatWorkspaceTitle('tr', '/settings'),
      FakeMutationObserver as unknown as typeof MutationObserver,
    );

    expect(doc.title).toBe(`${translate('tr', 'nav.settings')} — TermForge`);
    expect(FakeMutationObserver.instances).toHaveLength(1);
    expect(FakeMutationObserver.instances[0]!.observedOptions).toEqual({
      childList: true,
      subtree: true,
      characterData: true,
    });

    // Simulate Next.js committing static English route metadata into <head> asynchronously
    doc.title = 'Settings — TermForge';
    FakeMutationObserver.instances[0]!.trigger();
    expect(doc.title).toBe(`${translate('tr', 'nav.settings')} — TermForge`);

    disconnect();
    expect(FakeMutationObserver.instances[0]!.disconnected).toBe(true);
  });

  it('defers to an active error boundary and restores route title on error recovery', () => {
    FakeMutationObserver.instances = [];
    const doc = createFakeDocument('Settings — TermForge');

    const disconnectProvider = observeDocumentTitle(
      doc,
      () =>
        doc.documentElement.dataset[ERROR_BOUNDARY_DATASET_KEY] === 'true'
          ? null
          : formatWorkspaceTitle('tr', '/settings'),
      FakeMutationObserver as unknown as typeof MutationObserver,
    );
    const providerObserver = FakeMutationObserver.instances[0]!;
    expect(doc.title).toBe('Ayarlar — TermForge');

    // Error boundary mounts in Turkish
    doc.documentElement.dataset[ERROR_BOUNDARY_DATASET_KEY] = 'true';
    const disconnectError = observeDocumentTitle(
      doc,
      () => formatErrorTitle('tr'),
      FakeMutationObserver as unknown as typeof MutationObserver,
    );
    const errorObserver = FakeMutationObserver.instances[1]!;

    expect(doc.title).toBe(`${translate('tr', 'error.title')} — TermForge`);

    // Provider observer must NOT overwrite error title while error boundary is active
    providerObserver.trigger();
    expect(doc.title).toBe(`${translate('tr', 'error.title')} — TermForge`);

    // Next.js metadata race during error state must NOT overwrite error title
    doc.title = 'Settings — TermForge';
    errorObserver.trigger();
    expect(doc.title).toBe(`${translate('tr', 'error.title')} — TermForge`);

    // Error boundary unmounts (user clicks Retry / reset)
    disconnectError();
    delete doc.documentElement.dataset[ERROR_BOUNDARY_DATASET_KEY];
    doc.title = resolveRecoveryTitle('tr', '/settings');
    expect(doc.title).toBe('Ayarlar — TermForge');

    // Recovery on an unknown route falls back to DEFAULT_DOCUMENT_TITLE
    expect(resolveRecoveryTitle('en', '/nonexistent')).toBe(DEFAULT_DOCUMENT_TITLE);

    // Provider observer resumes protecting route title after recovery
    doc.title = 'Settings — TermForge';
    providerObserver.trigger();
    expect(doc.title).toBe('Ayarlar — TermForge');

    disconnectProvider();
  });
});
