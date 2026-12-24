import { describe, expect, it, vi } from 'vitest';
import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import { buildWp06EditorialQaPolicy } from '@/application/editorial-profiles';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';
import {
  CanonicalSnapshotSyncController,
  type CanonicalRevisionMeta,
  type CanonicalSnapshotLoadEvent,
  type CanonicalSnapshotSyncSource,
  type VisibilityFocusTargets,
} from '@/features/library/useCanonicalSnapshotSync';
import { PhrasebankSessionController } from '@/features/phrasebank/phrasebank-controller';
import { TurkishSessionController } from '@/features/turkish/turkish-controller';
import { WritingQaSessionController } from '@/features/writing-qa/writing-qa-controller';

const FIXED_NOW = '2026-06-01T12:00:00.000Z';

function makeSnapshot(
  revision: number,
  generation = 'gen-alpha',
): LibrarySnapshot {
  return {
    ...createEmptySnapshot(generation),
    libraryRevision: revision,
  };
}

function makeSnapshotWithTerm(revision: number, generation: string, term: string): LibrarySnapshot {
  return {
    ...snapshotFixture(
      {
        concepts: [conceptFixture(`concept-${revision}`, { createdAt: FIXED_NOW })],
        expressions: [
          expressionFixture(`expr-${revision}`, `concept-${revision}`, term, {
            createdAt: FIXED_NOW,
            language: { kind: 'language', tag: 'en' },
          }),
        ],
      },
      generation,
    ),
    libraryRevision: revision,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeEventTargets() {
  const docListeners = new Set<() => void>();
  const winListeners = new Set<() => void>();
  let visibilityState = 'visible';

  const targets: VisibilityFocusTargets = {
    document: {
      get visibilityState() {
        return visibilityState;
      },
      addEventListener: (_type, listener) => {
        docListeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        docListeners.delete(listener);
      },
    },
    window: {
      addEventListener: (_type, listener) => {
        winListeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        winListeners.delete(listener);
      },
    },
  };

  return {
    targets,
    setVisibilityState(next: 'visible' | 'hidden') {
      visibilityState = next;
    },
    dispatchVisibilityChange() {
      for (const listener of [...docListeners]) listener();
    },
    dispatchFocus() {
      for (const listener of [...winListeners]) listener();
    },
    listenerCounts() {
      return { doc: docListeners.size, win: winListeners.size };
    },
  };
}

function createMockSyncSource(initial: LibrarySnapshot, withReadRevisionMeta = true) {
  let current = initial;
  const revisionListeners = new Set<(revision: number, generation: string) => void>();
  const applySpy = vi.fn();
  const snapshotSpy = vi.fn(async () => current);
  const readRevisionMetaSpy = vi.fn(
    async (): Promise<CanonicalRevisionMeta | null> => ({
      libraryRevision: current.libraryRevision,
      libraryGeneration: current.libraryGeneration,
    }),
  );

  const source: CanonicalSnapshotSyncSource & { apply: typeof applySpy } = {
    snapshot: snapshotSpy,
    apply: applySpy,
    subscribeRevision(listener) {
      revisionListeners.add(listener);
      return () => {
        revisionListeners.delete(listener);
      };
    },
    ...(withReadRevisionMeta ? { readRevisionMeta: readRevisionMetaSpy } : {}),
  };

  return {
    source,
    snapshotSpy,
    readRevisionMetaSpy,
    applySpy,
    setCurrent(next: LibrarySnapshot) {
      current = next;
    },
    emitRevision(revision: number, generation: string) {
      for (const listener of [...revisionListeners]) {
        listener(revision, generation);
      }
    },
    subscriberCount() {
      return revisionListeners.size;
    },
  };
}

async function flushMicrotasks(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe('CanonicalSnapshotSyncController (read-only workspace lexicon sync)', () => {
  it('loads on mount, syncs on subscribeRevision, deduplicates unchanged revisions, and never writes', async () => {
    const mock = createMockSyncSource(makeSnapshot(1, 'gen-1'));
    const events: CanonicalSnapshotLoadEvent[] = [];
    const sync = new CanonicalSnapshotSyncController({
      source: mock.source,
      onSnapshot: (event) => events.push(event),
    });

    sync.start({ document: null, window: null });
    await flushMicrotasks();

    expect(sync.getState().snapshot?.libraryRevision).toBe(1);
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(1);
    expect(events).toHaveLength(1);
    expect(events[0].trigger).toBe('initial');
    expect(events[0].changed).toBe(false);

    // Same revision + generation notification is ignored
    mock.emitRevision(1, 'gen-1');
    await flushMicrotasks();
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(1);

    // Revision bump triggers reload
    mock.setCurrent(makeSnapshot(2, 'gen-1'));
    mock.emitRevision(2, 'gen-1');
    await flushMicrotasks();

    expect(sync.getState().snapshot?.libraryRevision).toBe(2);
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(2);
    expect(events).toHaveLength(2);
    expect(events[1].trigger).toBe('revision-event');
    expect(events[1].previousRevision).toBe(1);
    expect(events[1].changed).toBe(true);

    // Generation change at same revision also triggers reload
    mock.setCurrent(makeSnapshot(2, 'gen-2'));
    mock.emitRevision(2, 'gen-2');
    await flushMicrotasks();

    expect(sync.getState().snapshot?.libraryGeneration).toBe('gen-2');
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(3);
    expect(events[2].changed).toBe(true);
    expect(mock.applySpy).not.toHaveBeenCalled();

    sync.stop();
    expect(mock.subscriberCount()).toBe(0);
  });

  it('detects cross-tab IndexedDB updates on visibilitychange(visible) and focus via readRevisionMeta', async () => {
    const mock = createMockSyncSource(makeSnapshot(3, 'gen-x'), true);
    const fakeEnv = createFakeEventTargets();
    const events: CanonicalSnapshotLoadEvent[] = [];
    const sync = new CanonicalSnapshotSyncController({
      source: mock.source,
      onSnapshot: (event) => events.push(event),
    });

    sync.start(fakeEnv.targets);
    await flushMicrotasks();
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(1);
    expect(fakeEnv.listenerCounts()).toEqual({ doc: 1, win: 1 });

    // Hidden visibilitychange must NOT query or reload
    fakeEnv.setVisibilityState('hidden');
    fakeEnv.dispatchVisibilityChange();
    await flushMicrotasks();
    expect(mock.readRevisionMetaSpy).not.toHaveBeenCalled();
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(1);

    // Visible visibilitychange with unchanged revision checks meta only, skips full snapshot load
    fakeEnv.setVisibilityState('visible');
    fakeEnv.dispatchVisibilityChange();
    await flushMicrotasks();
    expect(mock.readRevisionMetaSpy).toHaveBeenCalledTimes(1);
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(1);

    // Simulated cross-tab edit updates IndexedDB without emitting in-tab subscribeRevision
    mock.setCurrent(makeSnapshot(4, 'gen-x'));
    fakeEnv.dispatchVisibilityChange();
    await flushMicrotasks();

    expect(mock.readRevisionMetaSpy).toHaveBeenCalledTimes(2);
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(2);
    expect(sync.getState().snapshot?.libraryRevision).toBe(4);
    expect(events.at(-1)?.trigger).toBe('visibility-focus');
    expect(events.at(-1)?.changed).toBe(true);

    // Focus event also detects cross-tab edit
    mock.setCurrent(makeSnapshot(5, 'gen-x'));
    fakeEnv.dispatchFocus();
    await flushMicrotasks();

    expect(sync.getState().snapshot?.libraryRevision).toBe(5);
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(3);
    expect(mock.applySpy).not.toHaveBeenCalled();

    sync.stop();
    expect(fakeEnv.listenerCounts()).toEqual({ doc: 0, win: 0 });
  });

  it('guards against out-of-order and post-unmount snapshot responses using shouldApplySnapshotLoad', async () => {
    const d1 = createDeferred<LibrarySnapshot>();
    const d2 = createDeferred<LibrarySnapshot>();
    let call = 0;

    const source: CanonicalSnapshotSyncSource = {
      snapshot: async () => {
        call += 1;
        return call === 1 ? d1.promise : d2.promise;
      },
      subscribeRevision: () => () => {},
    };

    const appliedRevisions: number[] = [];
    const sync = new CanonicalSnapshotSyncController({
      source,
      onSnapshot: ({ snapshot }) => appliedRevisions.push(snapshot.libraryRevision),
    });

    sync.start({ document: null, window: null });
    // Trigger a newer manual refresh before the initial load resolves
    const refreshPromise = sync.refresh();

    // Newer load resolves first
    d2.resolve(makeSnapshot(9, 'gen-race'));
    await refreshPromise;
    expect(sync.getState().snapshot?.libraryRevision).toBe(9);
    expect(appliedRevisions).toEqual([9]);

    // Older load resolves later and MUST be ignored
    d1.resolve(makeSnapshot(1, 'gen-race'));
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(9);
    expect(appliedRevisions).toEqual([9]);

    // Unmount discards any in-flight load
    const d3 = createDeferred<LibrarySnapshot>();
    source.snapshot = async () => d3.promise;
    const postStopPromise = sync.refresh();
    sync.stop();
    d3.resolve(makeSnapshot(10, 'gen-race'));
    await postStopPromise;
    expect(sync.getState().snapshot?.libraryRevision).toBe(9);
  });

  it('updates WritingQaSessionController on revision bump without clearing manuscript text or paired segments', async () => {
    const mock = createMockSyncSource(makeSnapshotWithTerm(1, 'gen-qa', 'periodontal ligament'));
    const qaController = new WritingQaSessionController();
    qaController.activate();

    let staleNoticeRevision: number | null = null;
    const sync = new CanonicalSnapshotSyncController({
      source: mock.source,
      onSnapshot: ({ snapshot, changed }) => {
        const hadSavedResult =
          qaController.getState().result !== null &&
          !qaController.getState().usingSyntheticDemoSnapshot;
        qaController.setCanonicalSnapshot(snapshot);
        if (changed && hadSavedResult) {
          staleNoticeRevision = snapshot.libraryRevision;
        }
      },
    });

    sync.start({ document: null, window: null });
    await flushMicrotasks();

    qaController.setSingleText('The periodontal ligament was evaluated in this manuscript.');
    const firstResult = await qaController.runAudit();
    expect(firstResult).not.toBeNull();
    expect(qaController.getState().canonicalSnapshot?.libraryRevision).toBe(1);

    // Revision bump in another workspace updates snapshot while preserving draft text
    mock.setCurrent(makeSnapshotWithTerm(2, 'gen-qa', 'alveolar bone'));
    mock.emitRevision(2, 'gen-qa');
    await flushMicrotasks();

    expect(qaController.getState().canonicalSnapshot?.libraryRevision).toBe(2);
    expect(qaController.getState().singleText).toBe(
      'The periodontal ligament was evaluated in this manuscript.',
    );
    expect(staleNoticeRevision).toBe(2);
    expect(mock.applySpy).not.toHaveBeenCalled();

    sync.stop();
    qaController.dispose();
  });

  it('updates TurkishSessionController on revision bump without clearing Turkish draft text', async () => {
    const mock = createMockSyncSource(makeSnapshotWithTerm(1, 'gen-tr', 'periodontal bağ'));
    const trController = new TurkishSessionController();
    trController.activate();

    let staleNoticeRevision: number | null = null;
    const sync = new CanonicalSnapshotSyncController({
      source: mock.source,
      onSnapshot: ({ snapshot, changed }) => {
        const hadSavedResult =
          trController.getState().result !== null &&
          !trController.getState().usingSyntheticDemoSnapshot;
        trController.setCanonicalSnapshot(snapshot);
        if (changed && hadSavedResult) {
          staleNoticeRevision = snapshot.libraryRevision;
        }
      },
    });

    sync.start({ document: null, window: null });
    await flushMicrotasks();

    trController.setText('periodontal bağ dokusu incelendi.');
    const firstResult = await trController.runAnalysis();
    expect(firstResult).not.toBeNull();

    // Explicit manual refresh picks up new revision while preserving Turkish text
    mock.setCurrent(makeSnapshotWithTerm(3, 'gen-tr', 'alveolar kemik'));
    await sync.refresh();

    expect(trController.getState().canonicalSnapshot?.libraryRevision).toBe(3);
    expect(trController.getState().text).toBe('periodontal bağ dokusu incelendi.');
    expect(staleNoticeRevision).toBe(3);
    expect(mock.applySpy).not.toHaveBeenCalled();

    sync.stop();
    trController.dispose();
  });

  it('updates Phrasebank canonical snapshot on revision bump without clearing unsaved Phrasebank edits', async () => {
    const mock = createMockSyncSource(makeSnapshotWithTerm(1, 'gen-pb', 'cytokine storm'));
    const pbController = new PhrasebankSessionController();
    pbController.loadSyntheticSample({ confirmDiscardNonEmpty: true });

    // Stage an unsaved proposal in Phrasebank
    const proposal = await pbController.proposeCreatePhrase({
      kind: 'phrase',
      rhetoricalFunction: 'general-hedging',
      section: 'discussion',
      register: 'formal-academic',
      grammaticalPattern: 'may indicate',
      usageRestrictions: '',
      equivalenceKind: 'unpaired',
      firstVariantText: 'these findings may indicate',
      firstVariantLanguage: { kind: 'language', tag: 'en' },
      firstVariantRole: 'preferred',
    });
    expect(proposal).not.toBeNull();
    const beforePhraseCount = pbController.getState().workspace.phrases.length;

    const sync = new CanonicalSnapshotSyncController({
      source: mock.source,
    });

    sync.start({ document: null, window: null });
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(1);

    // Revision bump updates canonical snapshot & WP06 protected surfaces while preserving unsaved Phrasebank session
    mock.setCurrent(makeSnapshotWithTerm(2, 'gen-pb', 'interleukin-6'));
    mock.emitRevision(2, 'gen-pb');
    await flushMicrotasks();

    const updatedCanonical = sync.getState().snapshot;
    expect(updatedCanonical?.libraryRevision).toBe(2);
    expect(pbController.getState().workspace.phrases.length).toBe(beforePhraseCount);
    expect(pbController.getState().pendingProposal).not.toBeNull();

    const activeProfile = pbController.getState().workspace.profiles[0];
    expect(activeProfile).toBeDefined();
    const policy = buildWp06EditorialQaPolicy(
      pbController.getState().workspace,
      activeProfile.id,
      updatedCanonical!.expressions.map((e) => e.text),
    );
    expect(policy.protectedCanonicalSurfaces).toContain('interleukin-6');
    expect(mock.applySpy).not.toHaveBeenCalled();

    sync.stop();
    pbController.unmount();
  });

  it('coalesces focus/visibility triggers arriving during an in-flight load into a follow-up check', async () => {
    const firstLoad = createDeferred<LibrarySnapshot>();
    const secondLoad = createDeferred<LibrarySnapshot>();
    let currentMeta: CanonicalRevisionMeta = { libraryRevision: 1, libraryGeneration: 'gen-c' };
    let snapshotCall = 0;

    const snapshotSpy = vi.fn(async () => {
      snapshotCall += 1;
      return snapshotCall === 1 ? firstLoad.promise : secondLoad.promise;
    });
    const readRevisionMetaSpy = vi.fn(async () => currentMeta);
    const applySpy = vi.fn();

    const fakeEnv = createFakeEventTargets();
    const sync = new CanonicalSnapshotSyncController({
      source: {
        snapshot: snapshotSpy,
        subscribeRevision: () => () => {},
        readRevisionMeta: readRevisionMetaSpy,
      },
    });

    sync.start(fakeEnv.targets);
    expect(sync.getState().loading).toBe(true);
    expect(sync.getState().status).toBe('loading');

    // Cross-tab update occurs and focus/visibility triggers arrive BEFORE initial load resolves
    currentMeta = { libraryRevision: 2, libraryGeneration: 'gen-c' };
    fakeEnv.dispatchFocus();
    fakeEnv.dispatchVisibilityChange();
    expect(readRevisionMetaSpy).not.toHaveBeenCalled();

    // Initial load settles with stale Rev 1 -> coalesced follow-up check must run automatically
    firstLoad.resolve(makeSnapshot(1, 'gen-c'));
    await flushMicrotasks();

    expect(readRevisionMetaSpy).toHaveBeenCalledTimes(1);
    expect(snapshotSpy).toHaveBeenCalledTimes(2);

    secondLoad.resolve(makeSnapshot(2, 'gen-c'));
    await flushMicrotasks();

    expect(sync.getState().snapshot?.libraryRevision).toBe(2);
    expect(sync.getState().status).toBe('synced');
    expect(sync.getState().stale).toBe(false);
    expect(applySpy).not.toHaveBeenCalled();

    sync.stop();
  });

  it('coalesces multiple focus/visibility triggers arriving during an in-flight readRevisionMeta probe into one follow-up check', async () => {
    const firstProbe = createDeferred<CanonicalRevisionMeta | null>();
    const secondProbe = createDeferred<CanonicalRevisionMeta | null>();
    let currentSnapshot = makeSnapshot(1, 'gen-p');
    let probeCall = 0;

    const snapshotSpy = vi.fn(async () => currentSnapshot);
    const readRevisionMetaSpy = vi.fn(async () => {
      probeCall += 1;
      return probeCall === 1 ? firstProbe.promise : secondProbe.promise;
    });

    const fakeEnv = createFakeEventTargets();
    const sync = new CanonicalSnapshotSyncController({
      source: {
        snapshot: snapshotSpy,
        subscribeRevision: () => () => {},
        readRevisionMeta: readRevisionMetaSpy,
      },
    });

    sync.start(fakeEnv.targets);
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(1);

    // Start first external check (probe 1 stays pending)
    fakeEnv.dispatchFocus();
    expect(readRevisionMetaSpy).toHaveBeenCalledTimes(1);

    // Cross-tab write advances to Rev 2 while probe 1 is in flight; multiple triggers arrive
    currentSnapshot = makeSnapshot(2, 'gen-p');
    fakeEnv.dispatchVisibilityChange();
    fakeEnv.dispatchFocus();
    fakeEnv.dispatchFocus();
    // Still only 1 probe in flight
    expect(readRevisionMetaSpy).toHaveBeenCalledTimes(1);

    // Probe 1 resolves with old Rev 1 -> exactly ONE coalesced follow-up probe runs
    firstProbe.resolve({ libraryRevision: 1, libraryGeneration: 'gen-p' });
    await flushMicrotasks();
    expect(readRevisionMetaSpy).toHaveBeenCalledTimes(2);
    expect(snapshotSpy).toHaveBeenCalledTimes(1);

    // Probe 2 resolves with Rev 2 -> triggers snapshot reload
    secondProbe.resolve({ libraryRevision: 2, libraryGeneration: 'gen-p' });
    await flushMicrotasks();

    expect(readRevisionMetaSpy).toHaveBeenCalledTimes(2);
    expect(snapshotSpy).toHaveBeenCalledTimes(2);
    expect(sync.getState().snapshot?.libraryRevision).toBe(2);
    expect(sync.getState().status).toBe('synced');
    expect(sync.getState().stale).toBe(false);

    sync.stop();
  });

  it('surfaces explicit stale/unavailable state when readRevisionMeta returns null or throws, and clears it upon recovery', async () => {
    let currentSnapshot = makeSnapshot(3, 'gen-avail');
    let metaBehavior: 'match' | 'null' | 'throw' = 'match';
    let snapshotShouldThrow = false;

    const snapshotSpy = vi.fn(async () => {
      if (snapshotShouldThrow) {
        throw new Error('IndexedDB open failed');
      }
      return currentSnapshot;
    });
    const readRevisionMetaSpy = vi.fn(async (): Promise<CanonicalRevisionMeta | null> => {
      if (metaBehavior === 'null') return null;
      if (metaBehavior === 'throw') throw new Error('Storage denied');
      return {
        libraryRevision: currentSnapshot.libraryRevision,
        libraryGeneration: currentSnapshot.libraryGeneration,
      };
    });

    const fakeEnv = createFakeEventTargets();
    const sync = new CanonicalSnapshotSyncController({
      source: {
        snapshot: snapshotSpy,
        subscribeRevision: () => () => {},
        readRevisionMeta: readRevisionMetaSpy,
      },
      defaultErrorMessage: 'Canonical storage unavailable.',
    });

    sync.start(fakeEnv.targets);
    await flushMicrotasks();
    expect(sync.getState().status).toBe('synced');
    expect(sync.getState().stale).toBe(false);
    expect(sync.getState().error).toBeNull();

    // Metadata returns null after a loaded snapshot -> must mark stale-unavailable (not appear current)
    metaBehavior = 'null';
    fakeEnv.dispatchFocus();
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(3);
    expect(sync.getState().status).toBe('stale-unavailable');
    expect(sync.getState().stale).toBe(true);
    expect(sync.getState().error).toBe('Canonical storage unavailable.');

    // Storage recovers with matching metadata -> clears stale/error without full snapshot reload
    metaBehavior = 'match';
    fakeEnv.dispatchFocus();
    await flushMicrotasks();
    expect(sync.getState().status).toBe('synced');
    expect(sync.getState().stale).toBe(false);
    expect(sync.getState().error).toBeNull();
    expect(snapshotSpy).toHaveBeenCalledTimes(1);

    // Metadata throws -> must mark stale-unavailable with thrown error message
    metaBehavior = 'throw';
    fakeEnv.dispatchVisibilityChange();
    await flushMicrotasks();
    expect(sync.getState().status).toBe('stale-unavailable');
    expect(sync.getState().stale).toBe(true);
    expect(sync.getState().error).toBe('Storage denied');

    // Manual refresh failure preserves last snapshot while remaining stale-unavailable
    snapshotShouldThrow = true;
    await sync.refresh();
    expect(sync.getState().snapshot?.libraryRevision).toBe(3);
    expect(sync.getState().status).toBe('stale-unavailable');
    expect(sync.getState().stale).toBe(true);
    expect(sync.getState().error).toBe('IndexedDB open failed');

    // Manual refresh recovery loads Rev 4 and returns to synced
    snapshotShouldThrow = false;
    metaBehavior = 'match';
    currentSnapshot = makeSnapshot(4, 'gen-avail');
    await sync.refresh();
    expect(sync.getState().snapshot?.libraryRevision).toBe(4);
    expect(sync.getState().status).toBe('synced');
    expect(sync.getState().stale).toBe(false);
    expect(sync.getState().error).toBeNull();

    sync.stop();
  });

  it('verifies stop/start lifecycle idempotency, listener cleanup, and isolation of pre-stop in-flight probes', async () => {
    const preStopProbe = createDeferred<CanonicalRevisionMeta | null>();
    let currentSnapshot = makeSnapshot(1, 'gen-life');
    let probeCount = 0;

    const mock = createMockSyncSource(currentSnapshot, true);
    mock.source.readRevisionMeta = vi.fn(async () => {
      probeCount += 1;
      if (probeCount === 1) return preStopProbe.promise;
      return {
        libraryRevision: currentSnapshot.libraryRevision,
        libraryGeneration: currentSnapshot.libraryGeneration,
      };
    });

    const fakeEnv = createFakeEventTargets();
    const sync = new CanonicalSnapshotSyncController({ source: mock.source });

    // Double start is idempotent
    sync.start(fakeEnv.targets);
    sync.start(fakeEnv.targets);
    await flushMicrotasks();
    expect(mock.snapshotSpy).toHaveBeenCalledTimes(1);
    expect(mock.subscriberCount()).toBe(1);
    expect(fakeEnv.listenerCounts()).toEqual({ doc: 1, win: 1 });

    // Begin an external probe, then stop() before it resolves
    fakeEnv.dispatchFocus();
    sync.stop();
    expect(mock.subscriberCount()).toBe(0);
    expect(fakeEnv.listenerCounts()).toEqual({ doc: 0, win: 0 });

    // Restart with a newer revision in storage
    currentSnapshot = makeSnapshot(2, 'gen-life');
    mock.setCurrent(currentSnapshot);
    sync.start(fakeEnv.targets);
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(2);
    expect(mock.subscriberCount()).toBe(1);
    expect(fakeEnv.listenerCounts()).toEqual({ doc: 1, win: 1 });

    // Late resolution of pre-stop probe (with stale error/null) must NOT corrupt restarted state
    preStopProbe.resolve(null);
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(2);
    expect(sync.getState().status).toBe('synced');
    expect(sync.getState().stale).toBe(false);
    expect(sync.getState().error).toBeNull();

    sync.stop();
    expect(mock.subscriberCount()).toBe(0);
    expect(fakeEnv.listenerCounts()).toEqual({ doc: 0, win: 0 });
  });

  it('detects generation replacement with equal and lower revision across both cross-tab and same-tab triggers', async () => {
    const mock = createMockSyncSource(makeSnapshot(5, 'gen-a'), true);
    const fakeEnv = createFakeEventTargets();
    const events: CanonicalSnapshotLoadEvent[] = [];
    const sync = new CanonicalSnapshotSyncController({
      source: mock.source,
      onSnapshot: (event) => events.push(event),
    });

    sync.start(fakeEnv.targets);
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(5);
    expect(sync.getState().snapshot?.libraryGeneration).toBe('gen-a');

    // Cross-tab generation replacement with EQUAL revision (5 -> 5, gen-a -> gen-b)
    mock.setCurrent(makeSnapshot(5, 'gen-b'));
    fakeEnv.dispatchFocus();
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(5);
    expect(sync.getState().snapshot?.libraryGeneration).toBe('gen-b');
    expect(events.at(-1)?.changed).toBe(true);
    expect(events.at(-1)?.previousGeneration).toBe('gen-a');

    // Cross-tab generation replacement with LOWER revision (5 -> 0, gen-b -> gen-c, e.g. restore/replace)
    mock.setCurrent(makeSnapshot(0, 'gen-c'));
    fakeEnv.dispatchVisibilityChange();
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(0);
    expect(sync.getState().snapshot?.libraryGeneration).toBe('gen-c');
    expect(events.at(-1)?.changed).toBe(true);
    expect(events.at(-1)?.previousRevision).toBe(5);
    expect(events.at(-1)?.previousGeneration).toBe('gen-b');

    // Same-tab subscribeRevision generation replacement with equal/lower revision (0 -> 0, gen-c -> gen-d)
    mock.setCurrent(makeSnapshot(0, 'gen-d'));
    mock.emitRevision(0, 'gen-d');
    await flushMicrotasks();
    expect(sync.getState().snapshot?.libraryRevision).toBe(0);
    expect(sync.getState().snapshot?.libraryGeneration).toBe('gen-d');
    expect(events.at(-1)?.changed).toBe(true);

    sync.stop();
  });

  it('aborts in-flight Writing QA and Turkish analyses on revision/generation change, preserving drafts and provenance', async () => {
    // 1. Writing QA in-flight audit provenance + bilingual & single draft preservation
    const qaMock = createMockSyncSource(makeSnapshotWithTerm(4, 'gen-qa-1', 'periodontal ligament'));
    const qaController = new WritingQaSessionController();
    qaController.activate();
    let qaStaleNotice: number | null = null;

    const qaSync = new CanonicalSnapshotSyncController({
      source: qaMock.source,
      onSnapshot: ({ snapshot, changed }) => {
        const prev = qaController.getState();
        const hadSavedOrInFlight =
          (prev.result !== null || prev.status === 'running') &&
          !prev.usingSyntheticDemoSnapshot;
        qaController.setCanonicalSnapshot(snapshot);
        if (changed && hadSavedOrInFlight) {
          qaStaleNotice = snapshot.libraryRevision;
        }
      },
    });

    qaSync.start({ document: null, window: null });
    await flushMicrotasks();

    qaController.setSingleText('The periodontal ligament was evaluated in this manuscript.');
    const inFlightQa = qaController.runAudit();
    expect(qaController.getState().status).toBe('running');

    // Generation replacement with lower revision arrives mid-run (Rev 4 gen-qa-1 -> Rev 1 gen-qa-2)
    qaMock.setCurrent(makeSnapshotWithTerm(1, 'gen-qa-2', 'alveolar bone'));
    qaMock.emitRevision(1, 'gen-qa-2');
    await flushMicrotasks();
    const qaRunResult = await inFlightQa;

    expect(qaRunResult).toBeNull();
    expect(qaController.getState().result).toBeNull();
    expect(qaController.getState().canonicalSnapshot?.libraryRevision).toBe(1);
    expect(qaController.getState().canonicalSnapshot?.libraryGeneration).toBe('gen-qa-2');
    expect(qaController.getState().singleText).toBe(
      'The periodontal ligament was evaluated in this manuscript.',
    );
    expect(qaStaleNotice).toBe(1);

    // Re-running now produces result stamped with the new revision provenance
    const freshQaResult = await qaController.runAudit();
    expect(freshQaResult).not.toBeNull();
    expect(freshQaResult?.libraryRevision).toBe(1);

    qaSync.stop();
    qaController.dispose();

    // 2. Turkish in-flight analysis provenance + draft preservation
    const trMock = createMockSyncSource(makeSnapshotWithTerm(4, 'gen-tr-1', 'periodontal bağ'));
    const trController = new TurkishSessionController();
    trController.activate();
    let trStaleNotice: number | null = null;

    const trSync = new CanonicalSnapshotSyncController({
      source: trMock.source,
      onSnapshot: ({ snapshot, changed }) => {
        const prev = trController.getState();
        const hadSavedOrInFlight =
          (prev.result !== null || prev.status === 'running') &&
          !prev.usingSyntheticDemoSnapshot;
        trController.setCanonicalSnapshot(snapshot);
        if (changed && hadSavedOrInFlight) {
          trStaleNotice = snapshot.libraryRevision;
        }
      },
    });

    trSync.start({ document: null, window: null });
    await flushMicrotasks();

    trController.setText('periodontal bağ dokusu incelendi.');
    const inFlightTr = trController.runAnalysis();
    expect(trController.getState().status).toBe('running');

    // Generation replacement with lower revision arrives mid-run (Rev 4 gen-tr-1 -> Rev 0 gen-tr-2)
    trMock.setCurrent(makeSnapshotWithTerm(0, 'gen-tr-2', 'alveolar kemik'));
    trMock.emitRevision(0, 'gen-tr-2');
    await flushMicrotasks();
    const trRunResult = await inFlightTr;

    expect(trRunResult).toBeNull();
    expect(trController.getState().result).toBeNull();
    expect(trController.getState().canonicalSnapshot?.libraryRevision).toBe(0);
    expect(trController.getState().canonicalSnapshot?.libraryGeneration).toBe('gen-tr-2');
    expect(trController.getState().text).toBe('periodontal bağ dokusu incelendi.');
    expect(trStaleNotice).toBe(0);

    // Re-running produces result stamped with the new revision provenance
    const freshTrResult = await trController.runAnalysis();
    expect(freshTrResult).not.toBeNull();
    expect(freshTrResult?.libraryRevision).toBe(0);

    trSync.stop();
    trController.dispose();
  });

  it('DexieLibraryRepository.readRevisionMeta reads only the meta store in readonly mode without invoking inspectStorageState', async () => {
    const originalIndexedDb = globalThis.indexedDB;
    const openedTransactions: Array<{ stores: string[]; mode: string }> = [];
    let closedCount = 0;

    const fakeMetaRecord = {
      key: 'library',
      schemaVersion: 2,
      libraryGeneration: 'gen-meta-only',
      libraryRevision: 7,
    };

    const fakeDb = {
      version: 20,
      objectStoreNames: {
        contains: (name: string) => name === 'meta',
      },
      transaction(stores: string | string[], mode: string) {
        const list = Array.isArray(stores) ? stores : [stores];
        openedTransactions.push({ stores: list, mode });
        const tx: Record<string, unknown> = {
          onabort: null,
          onerror: null,
          objectStore(storeName: string) {
            expect(storeName).toBe('meta');
            return {
              get(key: string) {
                expect(key).toBe('library');
                const req: { result?: unknown; onsuccess?: (() => void) | null } = {};
                queueMicrotask(() => {
                  req.result = fakeMetaRecord;
                  req.onsuccess?.();
                });
                return req;
              },
            };
          },
        };
        return tx;
      },
      close() {
        closedCount += 1;
      },
    };

    try {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: {
          open() {
            const req: {
              result?: unknown;
              onsuccess?: (() => void) | null;
              onerror?: (() => void) | null;
              onupgradeneeded?: (() => void) | null;
            } = {};
            queueMicrotask(() => {
              req.result = fakeDb;
              req.onsuccess?.();
            });
            return req;
          },
        },
      });

      const repo = new DexieLibraryRepository('test-meta-only-db');
      const inspectSpy = vi.spyOn(repo, 'inspectStorageState');

      const meta = await repo.readRevisionMeta();

      expect(meta).toEqual({
        libraryRevision: 7,
        libraryGeneration: 'gen-meta-only',
      });
      expect(inspectSpy).not.toHaveBeenCalled();
      expect(openedTransactions).toEqual([{ stores: ['meta'], mode: 'readonly' }]);
      expect(closedCount).toBe(1);
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        writable: true,
        value: originalIndexedDb,
      });
    }
  });
});
