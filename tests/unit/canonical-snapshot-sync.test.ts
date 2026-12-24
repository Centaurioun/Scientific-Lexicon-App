import { describe, expect, it, vi } from 'vitest';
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
});
