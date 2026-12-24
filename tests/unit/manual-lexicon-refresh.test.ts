import { describe, expect, it, vi } from 'vitest';
import { ReadOnlyLibraryRefresher } from '@/application/read-only-library-refresh';
import type { LibraryRepository } from '@/domain/repository';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { PhrasebankSessionController } from '@/features/phrasebank/phrasebank-controller';
import { translate } from '@/features/ui-locale/locale-catalog';
import { TurkishSessionController } from '@/features/turkish/turkish-controller';
import { WritingQaSessionController } from '@/features/writing-qa/writing-qa-controller';

function makeSnapshot(revision: number, generation = 'gen-1'): LibrarySnapshot {
  return {
    ...createEmptySnapshot(generation),
    libraryRevision: revision,
  };
}

function createStubRepository(snapshotImpl: () => Promise<LibrarySnapshot>) {
  const applySpy = vi.fn<LibraryRepository['apply']>(() => {
    throw new Error('Read-only refresh must never write to the repository');
  });
  const repo: LibraryRepository = {
    snapshot: snapshotImpl,
    apply: applySpy,
  };
  return { repo, applySpy };
}

describe('Manual read-only lexicon refresh', () => {
  it('reloads listLibrary(repo) and updates the loaded revision cleanly without writing', async () => {
    let current = makeSnapshot(1);
    const { repo, applySpy } = createStubRepository(async () => current);
    const received: LibrarySnapshot[] = [];
    const loadingStates: boolean[] = [];

    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (snap) => received.push(snap),
      onLoadingChange: (loading) => loadingStates.push(loading),
    });

    const initial = await refresher.refresh();
    expect(initial?.libraryRevision).toBe(1);
    expect(received.map((s) => s.libraryRevision)).toEqual([1]);

    // Simulate canonical edit in another tab
    current = makeSnapshot(4);
    const reloaded = await refresher.refresh();

    expect(reloaded?.libraryRevision).toBe(4);
    expect(received.map((s) => s.libraryRevision)).toEqual([1, 4]);
    expect(loadingStates).toEqual([true, false, true, false]);
    expect(applySpy).not.toHaveBeenCalled();
  });

  it('ignores stale out-of-order responses when overlapping refreshes occur', async () => {
    let resolveFirst!: (snap: LibrarySnapshot) => void;
    let resolveSecond!: (snap: LibrarySnapshot) => void;
    let callCount = 0;

    const { repo } = createStubRepository(
      () =>
        new Promise<LibrarySnapshot>((resolve) => {
          callCount += 1;
          if (callCount === 1) resolveFirst = resolve;
          else resolveSecond = resolve;
        }),
    );

    const received: number[] = [];
    const loadingStates: boolean[] = [];
    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (snap) => received.push(snap.libraryRevision),
      onLoadingChange: (loading) => loadingStates.push(loading),
    });

    const p1 = refresher.refresh();
    const p2 = refresher.refresh();

    resolveSecond(makeSnapshot(5));
    await p2;

    resolveFirst(makeSnapshot(2));
    const staleResult = await p1;

    expect(staleResult).toBeNull();
    expect(received).toEqual([5]);
    expect(loadingStates[loadingStates.length - 1]).toBe(false);
  });

  it('ignores in-flight completions and future refreshes after dispose', async () => {
    let resolvePending!: (snap: LibrarySnapshot) => void;
    const { repo } = createStubRepository(
      () =>
        new Promise<LibrarySnapshot>((resolve) => {
          resolvePending = resolve;
        }),
    );

    const onSnapshot = vi.fn();
    const onError = vi.fn();
    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot,
      onError,
    });

    const pending = refresher.refresh();
    refresher.dispose();
    resolvePending(makeSnapshot(7));

    expect(await pending).toBeNull();
    expect(await refresher.refresh()).toBeNull();
    expect(onSnapshot).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports errors without clobbering the existing loaded snapshot', async () => {
    let shouldFail = false;
    const { repo } = createStubRepository(async () => {
      if (shouldFail) throw new Error('IndexedDB unavailable');
      return makeSnapshot(3);
    });

    const holder: { snapshot: LibrarySnapshot | null } = { snapshot: null };
    const errors: unknown[] = [];
    let loading = false;

    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (snap) => {
        holder.snapshot = snap;
      },
      onError: (err) => errors.push(err),
      onLoadingChange: (next) => {
        loading = next;
      },
    });

    await refresher.refresh();
    expect(holder.snapshot?.libraryRevision).toBe(3);

    shouldFail = true;
    const failedResult = await refresher.refresh();
    expect(failedResult).toBeNull();
    expect(holder.snapshot?.libraryRevision).toBe(3);
    expect(errors).toHaveLength(1);
    expect(loading).toBe(false);
  });

  it('updates WritingQaSessionController revision on manual refresh without clearing unsaved drafts', async () => {
    let current = makeSnapshot(1);
    const { repo } = createStubRepository(async () => current);
    const controller = new WritingQaSessionController();
    const browser: { snapshot: LibrarySnapshot | null } = { snapshot: null };

    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (snap) => {
        browser.snapshot = snap;
        controller.setCanonicalSnapshot(snap);
      },
    });

    await refresher.refresh();
    controller.setSingleText('Unsaved manuscript draft about oxidative stress.');
    const firstResult = await controller.runAudit();
    expect(firstResult).not.toBeNull();
    expect(controller.getState().canonicalSnapshot?.libraryRevision).toBe(1);

    // Refresh after another tab commits revision 2
    current = makeSnapshot(2);
    await refresher.refresh();

    expect(browser.snapshot?.libraryRevision).toBe(2);
    expect(controller.getState().canonicalSnapshot?.libraryRevision).toBe(2);
    expect(controller.getState().singleText).toBe('Unsaved manuscript draft about oxidative stress.');
    expect(controller.getState().result).toBeNull();

    // While in demo mode, refresh updates browserSnapshot so switching back gets revision 3
    controller.enableSyntheticDemoTermbase(browser.snapshot);
    current = makeSnapshot(3);
    await refresher.refresh();
    expect(browser.snapshot?.libraryRevision).toBe(3);
    expect(controller.getState().usingSyntheticDemoSnapshot).toBe(true);

    controller.disableSyntheticDemoTermbase(browser.snapshot);
    expect(controller.getState().canonicalSnapshot?.libraryRevision).toBe(3);
    expect(controller.getState().singleText).toBe('Unsaved manuscript draft about oxidative stress.');
  });

  it('updates TurkishSessionController revision on manual refresh without clearing unsaved draft text', async () => {
    let current = makeSnapshot(2);
    const { repo } = createStubRepository(async () => current);
    const controller = new TurkishSessionController();

    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (snap) => {
        controller.setCanonicalSnapshot(snap);
      },
    });

    await refresher.refresh();
    controller.setText('Kaydedilmemiş Türkçe bilimsel taslak metni.');
    const firstResult = await controller.runAnalysis();
    expect(firstResult).not.toBeNull();
    expect(controller.getState().canonicalSnapshot?.libraryRevision).toBe(2);

    current = makeSnapshot(6);
    await refresher.refresh();

    expect(controller.getState().canonicalSnapshot?.libraryRevision).toBe(6);
    expect(controller.getState().text).toBe('Kaydedilmemiş Türkçe bilimsel taslak metni.');
    expect(controller.getState().result).toBeNull();
  });

  it('invalidates stale results on canonical generation change even when revision and count match', async () => {
    let current = makeSnapshot(4, 'gen-1');
    const { repo } = createStubRepository(async () => current);
    const qaController = new WritingQaSessionController();
    const trController = new TurkishSessionController();

    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (snap) => {
        qaController.setCanonicalSnapshot(snap);
        trController.setCanonicalSnapshot(snap);
      },
    });

    await refresher.refresh();
    qaController.setSingleText('Unsaved English draft before canonical restore.');
    const qaFirst = await qaController.runAudit();
    expect(qaFirst?.libraryRevision).toBe(4);

    trController.setText('Geri yükleme öncesi kaydedilmemiş Türkçe taslak.');
    const trFirst = await trController.runAnalysis();
    expect(trFirst?.libraryRevision).toBe(4);

    // Simulate backup restore/import in another tab: same revision & expression count, new generation
    current = makeSnapshot(4, 'gen-2');
    await refresher.refresh();

    expect(qaController.getState().canonicalSnapshot?.libraryGeneration).toBe('gen-2');
    expect(qaController.getState().canonicalSnapshot?.libraryRevision).toBe(4);
    expect(qaController.getState().result).toBeNull();
    expect(qaController.getState().singleText).toBe('Unsaved English draft before canonical restore.');

    expect(trController.getState().canonicalSnapshot?.libraryGeneration).toBe('gen-2');
    expect(trController.getState().canonicalSnapshot?.libraryRevision).toBe(4);
    expect(trController.getState().result).toBeNull();
    expect(trController.getState().text).toBe('Geri yükleme öncesi kaydedilmemiş Türkçe taslak.');
  });

  it('aborts in-flight Writing QA and Turkish analyses on refresh so stale provenance never commits', async () => {
    let current = makeSnapshot(1, 'gen-1');
    const { repo } = createStubRepository(async () => current);
    const qaController = new WritingQaSessionController();
    const trController = new TurkishSessionController();

    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (snap) => {
        qaController.setCanonicalSnapshot(snap);
        trController.setCanonicalSnapshot(snap);
      },
    });

    await refresher.refresh();
    qaController.setSingleText('Draft manuscript undergoing in-flight QA audit.');
    trController.setText('Devam eden Türkçe analiz sırasındaki taslak metin.');

    const inFlightQa = qaController.runAudit();
    const inFlightTr = trController.runAnalysis();

    // Refresh completes while both analyses are still in flight
    current = makeSnapshot(5, 'gen-2');
    await refresher.refresh();

    expect(await inFlightQa).toBeNull();
    expect(qaController.getState().status).toBe('idle');
    expect(qaController.getState().result).toBeNull();
    expect(qaController.getState().singleText).toBe('Draft manuscript undergoing in-flight QA audit.');

    expect(await inFlightTr).toBeNull();
    expect(trController.getState().status).toBe('idle');
    expect(trController.getState().result).toBeNull();
    expect(trController.getState().text).toBe('Devam eden Türkçe analiz sırasındaki taslak metin.');

    // Re-running after refresh records the refreshed revision provenance
    const freshQa = await qaController.runAudit();
    expect(freshQa?.libraryRevision).toBe(5);
    expect(qaController.getState().result?.libraryRevision).toBe(5);

    const freshTr = await trController.runAnalysis();
    expect(freshTr?.libraryRevision).toBe(5);
    expect(trController.getState().result?.libraryRevision).toBe(5);
  });

  it('surfaces Phrasebank refresh failure/staleness status while preserving snapshot and drafts, then clears on recovery', async () => {
    let shouldFail = false;
    let current = makeSnapshot(3, 'gen-1');
    const { repo, applySpy } = createStubRepository(async () => {
      if (shouldFail) throw new Error('IndexedDB read blocked');
      return current;
    });

    const pbController = new PhrasebankSessionController();
    const uiState: {
      canonicalSnapshot: LibrarySnapshot | null;
      refreshError: { readonly detail: string | null } | null;
    } = {
      canonicalSnapshot: null,
      refreshError: null,
    };

    const refresher = new ReadOnlyLibraryRefresher({
      getRepository: () => repo,
      onSnapshot: (loaded) => {
        uiState.canonicalSnapshot = loaded;
        uiState.refreshError = null;
      },
      onError: (err) => {
        const detail =
          err instanceof Error && err.message.trim().length > 0 ? err.message.trim() : null;
        uiState.refreshError = { detail };
      },
    });

    await refresher.refresh();
    expect(uiState.canonicalSnapshot?.libraryRevision).toBe(3);
    expect(uiState.refreshError).toBeNull();

    // Create an unsaved Phrasebank proposal in RAM
    const proposal = await pbController.proposeCreatePhrase({
      kind: 'phrase',
      rhetoricalFunction: 'general-hedging',
      section: 'general',
      register: 'formal-academic',
      grammaticalPattern: '',
      usageRestrictions: '',
      equivalenceKind: 'unpaired',
      firstVariantText: 'These findings suggest that',
      firstVariantLanguage: { kind: 'language', tag: 'en' },
      firstVariantRole: 'preferred',
    });
    expect(proposal).not.toBeNull();
    expect(pbController.getState().pendingProposal).not.toBeNull();

    // Failed manual refresh keeps previous snapshot & Phrasebank draft intact and reports error/staleness
    shouldFail = true;
    await refresher.refresh();
    expect(uiState.canonicalSnapshot?.libraryRevision).toBe(3);
    expect(uiState.refreshError).toEqual({ detail: 'IndexedDB read blocked' });
    expect(pbController.getState().pendingProposal?.digest).toBe(proposal?.digest);

    // Subsequent successful refresh updates snapshot, clears error, and still preserves drafts
    shouldFail = false;
    current = makeSnapshot(6, 'gen-1');
    await refresher.refresh();
    expect(uiState.canonicalSnapshot?.libraryRevision).toBe(6);
    expect(uiState.refreshError).toBeNull();
    expect(pbController.getState().pendingProposal?.digest).toBe(proposal?.digest);
    expect(applySpy).not.toHaveBeenCalled();
  });

  it('provides localized English and Turkish labels for manual lexicon refresh and failure status', () => {
    expect(translate('en', 'lexicon.refresh')).toBe('Refresh Lexicon');
    expect(translate('en', 'lexicon.refreshing')).toBe('Refreshing Lexicon…');
    expect(translate('en', 'lexicon.refreshErrorStale')).toContain('Rev {rev}');
    expect(translate('en', 'lexicon.refreshErrorUnavailable')).toContain('unsaved drafts are preserved');

    expect(translate('tr', 'lexicon.refresh')).toBe('Terim Sözlüğünü Yenile');
    expect(translate('tr', 'lexicon.refreshing')).toBe('Sözlük Yenileniyor…');
    expect(translate('tr', 'lexicon.refreshErrorStale')).toContain('Rev {rev}');
    expect(translate('tr', 'lexicon.refreshErrorUnavailable')).toContain('taslaklarınız korundu');
  });
});
