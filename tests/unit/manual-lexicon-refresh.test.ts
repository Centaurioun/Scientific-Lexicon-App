import { describe, expect, it, vi } from 'vitest';
import { ReadOnlyLibraryRefresher } from '@/application/read-only-library-refresh';
import type { LibraryRepository } from '@/domain/repository';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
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

  it('provides localized English and Turkish labels for manual lexicon refresh', () => {
    expect(translate('en', 'lexicon.refresh')).toBe('Refresh Lexicon');
    expect(translate('en', 'lexicon.refreshing')).toBe('Refreshing Lexicon…');
    expect(translate('tr', 'lexicon.refresh')).toBe('Terim Sözlüğünü Yenile');
    expect(translate('tr', 'lexicon.refreshing')).toBe('Sözlük Yenileniyor…');
  });
});
