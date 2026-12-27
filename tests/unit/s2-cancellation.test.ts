import { describe, expect, it } from 'vitest';
import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
  AhoCorasickRegisteredMatcher,
  assertCompatibleAutomatonShape,
  AutomatonShapeError,
  SimpleOracleRegisteredMatcher,
} from '@/adapters/matching/registered-matcher';
import {
  BrowserLocalNlpEngine,
  LARGE_INPUT_WORKER_REQUIRED_CHARS,
  WinkNlpEngine,
  WorkerUnavailableForLargeInputError,
} from '@/adapters/nlp/wink-engine';
import { analyzeText, type ExtractionStageTimings } from '@/application/extraction';
import {
  DEFAULT_PROCESSING_LIMITS,
  MAX_CANDIDATE_OCCURRENCES,
  OccurrenceLimitExceededError,
} from '@/domain/processing-limits';
import { createEmptySnapshot, type Expression, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

function makeExpression(id: string, conceptId: string, text: string): Expression {
  const now = '2026-11-27T00:00:00Z';
  return expressionFixture(id, conceptId, text, { revision: 1, createdAt: now, updatedAt: now, language: { kind: 'shared' } });
}

describe('D7: Performance, automaton guard, worker fallback guard, and cancellation hardening', () => {
  it('validates pinned Aho-Corasick internal table shape and fails closed on incompatible shapes', () => {
    expect(AHOCORASICK_TABLE_ADAPTER_VERSION).toBe('ahocorasick-1.0.2-tables-v1');
    expect(() => assertCompatibleAutomatonShape(null)).toThrow(AutomatonShapeError);
    expect(() => assertCompatibleAutomatonShape({})).toThrow(AutomatonShapeError);
    expect(() =>
      assertCompatibleAutomatonShape({ gotoFn: {}, failure: {}, output: {} }),
    ).toThrow(AutomatonShapeError);
    expect(() =>
      assertCompatibleAutomatonShape({ gotoFn: { 0: {} }, failure: {}, output: {} }),
    ).not.toThrow();
  });

  it('maintains exact parity between AhoCorasickRegisteredMatcher and SimpleOracleRegisteredMatcher', async () => {
    const expressions = [
      makeExpression('e-1', 'c-1', 'TNF-α'),
      makeExpression('e-2', 'c-2', 'HLA-B'),
      makeExpression('e-3', 'c-3', 'HLA-B27'),
      makeExpression('e-4', 'c-4', 'PD'),
      makeExpression('e-5', 'c-5', 'PD'),
      makeExpression('e-6', 'c-6', 'İstanbul'),
    ];
    const text =
      'TNF-α, x-TNF-α, HLA-B, HLA-B27, PD, and İstanbul appeared alongside non-matching TNF-α2.';

    const ac = new AhoCorasickRegisteredMatcher();
    const oracle = new SimpleOracleRegisteredMatcher();
    const [acResult, oracleResult] = await Promise.all([
      ac.match(text, expressions),
      oracle.match(text, expressions),
    ]);
    expect(acResult).toEqual(oracleResult);
  });

  it('bounds 5,000 and 10,000 occurrence workloads cleanly and rejects limit + 1 with zero partial results', async () => {
    const matcher = new AhoCorasickRegisteredMatcher();
    const expr = makeExpression('e-tok', 'c-tok', 'IL-11');
    // 5,000 distinct occurrences
    const text5k = Array.from({ length: 5_000 }, () => 'IL-11').join(' ');
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [conceptFixture('c-tok', { revision: 1, createdAt: '2026-11-27T00:00:00Z' })],
      expressions: [expr],
    };

    const timings: ExtractionStageTimings[] = [];
    const fastNlp = { async analyze() { return []; } };
    const run5k = await analyzeText(text5k, snapshot, fastNlp, matcher, {
      grammarMode: 's2-grammar-2',
      limits: { ...DEFAULT_PROCESSING_LIMITS, maxCandidateOccurrences: 5_000 },
      onStageTimings: (t) => timings.push(t),
    });

    expect(run5k.occurrences).toHaveLength(5_000);
    expect(timings).toHaveLength(1);
    expect(timings[0].totalMs).toBeGreaterThanOrEqual(0);

    // 5,001 exceeds 5,000 limit cleanly
    const text5001 = `${text5k} IL-11`;
    await expect(
      analyzeText(text5001, snapshot, fastNlp, matcher, {
        grammarMode: 's2-grammar-2',
        limits: { ...DEFAULT_PROCESSING_LIMITS, maxCandidateOccurrences: 5_000 },
      }),
    ).rejects.toThrow(OccurrenceLimitExceededError);

    // 10,000 passes at hard ceiling
    const text10k = Array.from({ length: MAX_CANDIDATE_OCCURRENCES }, () => 'IL-11').join(' ');
    const run10k = await analyzeText(text10k, snapshot, fastNlp, matcher, {
      grammarMode: 's2-grammar-2',
      limits: { ...DEFAULT_PROCESSING_LIMITS, maxCandidateOccurrences: MAX_CANDIDATE_OCCURRENCES },
    });
    expect(run10k.occurrences).toHaveLength(MAX_CANDIDATE_OCCURRENCES);
  });

  it('aborts cleanly mid-pipeline when AbortSignal triggers without returning partial results', async () => {
    const matcher = new AhoCorasickRegisteredMatcher();
    const nlp = new WinkNlpEngine();
    const text = Array.from({ length: 400 }, () => 'Periodontal ligament-derived stem cells express TNF-α.').join(' ');
    const controller = new AbortController();

    const promise = analyzeText(text, createEmptySnapshot(), nlp, matcher, {
      grammarMode: 's2-grammar-2',
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).rejects.toThrow(/aborted/i);
  });

  it('refuses silent synchronous main-thread fallback on large browser inputs when Worker is unavailable', async () => {
    const engine = new BrowserLocalNlpEngine({
      requireWorkerAboveChars: LARGE_INPUT_WORKER_REQUIRED_CHARS,
      simulateBrowserWithoutWorker: true,
    });

    const largeText = 'Periodontal ligament '.repeat(
      Math.ceil((LARGE_INPUT_WORKER_REQUIRED_CHARS + 500) / 'Periodontal ligament '.length),
    );
    await expect(engine.analyze(largeText)).rejects.toThrow(WorkerUnavailableForLargeInputError);

    // Small inputs still work cleanly when fallback is allowed
    const smallTokens = await engine.analyze('TNF-α regulates inflammation.');
    expect(smallTokens.length).toBeGreaterThan(0);
  });

  it('propagates AbortSignal into NlpEngine.analyze during analyzeText', async () => {
    const matcher = new AhoCorasickRegisteredMatcher();
    const receivedSignals: Array<AbortSignal | undefined> = [];
    const spyingNlp = {
      async analyze(_text: string, signal?: AbortSignal) {
        receivedSignals.push(signal);
        return [];
      },
    };
    const controller = new AbortController();
    await analyzeText('TNF-α expression.', createEmptySnapshot(), spyingNlp, matcher, {
      signal: controller.signal,
    });
    expect(receivedSignals).toHaveLength(1);
    expect(receivedSignals[0]).toBe(controller.signal);
  });

  it('handles concurrent worker requests, single-request abort re-dispatch, stale IDs, and zero listener leaks', async () => {
    class MockWorker {
      readonly posted: Array<{ id: number; text: string }> = [];
      readonly listeners = new Map<string, Set<(event: unknown) => void>>();
      terminated = false;
      throwOnPostMessage = false;

      addEventListener(type: string, listener: (event: unknown) => void) {
        let set = this.listeners.get(type);
        if (!set) {
          set = new Set();
          this.listeners.set(type, set);
        }
        set.add(listener);
      }

      removeEventListener(type: string, listener: (event: unknown) => void) {
        this.listeners.get(type)?.delete(listener);
      }

      postMessage(msg: { id: number; text: string }) {
        if (this.throwOnPostMessage) {
          throw new Error('postMessage clone failure');
        }
        this.posted.push(msg);
      }

      terminate() {
        this.terminated = true;
      }

      emit(type: string, event: unknown) {
        for (const fn of [...(this.listeners.get(type) ?? [])]) {
          fn(event);
        }
      }

      listenerCount(): number {
        let total = 0;
        for (const set of this.listeners.values()) total += set.size;
        return total;
      }
    }

    const createdWorkers: MockWorker[] = [];
    const engine = new BrowserLocalNlpEngine({
      requireWorkerAboveChars: 50,
      workerFactory: () => {
        const w = new MockWorker();
        createdWorkers.push(w);
        return w as unknown as Worker;
      },
    });

    // 1. Concurrent requests: aborting req1 terminates worker1 and re-dispatches req2 to worker2
    const c1 = new AbortController();
    const c2 = new AbortController();
    const p1 = engine.analyze('First alpha sentence.', c1.signal);
    const p2 = engine.analyze('Second beta sentence.', c2.signal);

    expect(createdWorkers).toHaveLength(1);
    expect(createdWorkers[0].posted).toHaveLength(2);
    const req2Id = createdWorkers[0].posted[1].id;

    c1.abort();
    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });
    expect(createdWorkers[0].terminated).toBe(true);
    expect(createdWorkers[0].listenerCount()).toBe(0);

    // req2 must be re-dispatched onto a fresh worker and settle cleanly
    expect(createdWorkers).toHaveLength(2);
    expect(createdWorkers[1].posted).toHaveLength(1);
    expect(createdWorkers[1].posted[0].id).toBe(req2Id);

    // Stale message ID is ignored without crashing or settling req2
    createdWorkers[1].emit('message', {
      data: { id: 999_999, ok: true, tokens: [] },
    });

    const expectedToken = {
      start: 0,
      end: 6,
      surface: 'Second',
      pos: 'ADJ' as const,
      sentenceId: 0,
    };
    createdWorkers[1].emit('message', {
      data: { id: req2Id, ok: true, tokens: [expectedToken] },
    });
    await expect(p2).resolves.toEqual([expectedToken]);

    // 2. terminate() settles all pending requests and cleans up listeners
    const p3 = engine.analyze('Third gamma sentence.');
    engine.terminate();
    await expect(p3).rejects.toMatchObject({ name: 'AbortError' });
    expect(createdWorkers[1].terminated).toBe(true);
    expect(createdWorkers[1].listenerCount()).toBe(0);

    // 3. Large input fails closed on worker runtime error & messageerror without main-thread fallback
    const largeInput = 'Periodontal ligament cells '.repeat(5); // > 50 chars
    const p4 = engine.analyze(largeInput);
    const worker3 = createdWorkers[2];
    worker3.emit('error', new Event('error'));
    await expect(p4).rejects.toThrow(WorkerUnavailableForLargeInputError);
    expect(worker3.terminated).toBe(true);
    expect(worker3.listenerCount()).toBe(0);

    const p5 = engine.analyze(largeInput);
    const worker4 = createdWorkers[3];
    worker4.emit('messageerror', new Event('messageerror'));
    await expect(p5).rejects.toThrow(/Worker|deserialization|unavailable/i);
    expect(worker4.terminated).toBe(true);
    expect(worker4.listenerCount()).toBe(0);

    // 4. Synchronous postMessage throw cleans up and fails closed on large input
    const p6 = engine.analyze('Warm worker.');
    const worker5 = createdWorkers[4];
    worker5.emit('message', {
      data: { id: worker5.posted[0].id, ok: true, tokens: [] },
    });
    await expect(p6).resolves.toEqual([]);
    worker5.throwOnPostMessage = true;
    await expect(engine.analyze(largeInput)).rejects.toThrow(WorkerUnavailableForLargeInputError);
    expect(worker5.listenerCount()).toBe(0);
  });

  it('measures stage breakdown (match/nlp/gen/lookup/rank) across bounded library sizes, concept multiplicity, homonyms, long forms, and dense pack hints', async () => {
    const { rankCandidates } = await import('@/application/ranking');
    const { SYNTHETIC_DICTIONARY_FIXTURE_PAYLOADS } = await import('@/domain/synthetic-dictionary-manifest');
    const matcher = new AhoCorasickRegisteredMatcher();
    const nlp = new WinkNlpEngine();
    const now = '2026-11-27T00:00:00Z';

    const buildLibrary = (conceptCount: number): LibrarySnapshot => {
      const concepts = [];
      const expressions: Expression[] = [];
      for (let i = 0; i < conceptCount; i += 1) {
        const cid = `c-lib-${i}`;
        concepts.push(conceptFixture(cid, { revision: 1, createdAt: now }));
        expressions.push(makeExpression(`e-lib-${i}-a`, cid, `SynthMarker-${i}`));
        expressions.push(makeExpression(`e-lib-${i}-b`, cid, `synthetic periodontal marker complex ${i}`));
      }
      // Concept multiplicity + homonym PD + long valid form
      concepts.push(conceptFixture('c-hom-1', { revision: 1, createdAt: now }));
      concepts.push(conceptFixture('c-hom-2', { revision: 1, createdAt: now }));
      expressions.push(makeExpression('e-hom-1', 'c-hom-1', 'PD'));
      expressions.push(makeExpression('e-hom-2', 'c-hom-2', 'PD'));
      expressions.push(
        makeExpression(
          'e-long-1',
          'c-hom-1',
          'human periodontal ligament-derived mesenchymal stem cell population',
        ),
      );
      return {
        ...createEmptySnapshot(),
        libraryRevision: conceptCount,
        concepts,
        expressions,
      };
    };

    const unit =
      'SynthMarker-1 and human periodontal ligament-derived mesenchymal stem cell population interacted with Na+/K+-ATPase, periodontal ligament, and PD in chronic inflammation. ';
    const corpus = unit.repeat(25); // ~4,200 UTF-16 chars
    const pack = SYNTHETIC_DICTIONARY_FIXTURE_PAYLOADS['pack-synth-bio-v1'];

    const measurements: Record<string, unknown> = {};
    for (const size of [50, 250]) {
      const snap = buildLibrary(size);
      const timings: ExtractionStageTimings[] = [];
      const run = await analyzeText(corpus, snap, nlp, matcher, {
        grammarMode: 's2-grammar-2',
        dictionaryPack: pack,
        useDictionaryPackAsDiscoveryHints: true,
        onStageTimings: (t) => timings.push(t),
      });
      const rankStart = performance.now();
      const ranked = rankCandidates(run.occurrences, 'c-value', run.tokens);
      const rankMs = performance.now() - rankStart;

      expect(run.occurrences.some((o) => o.surface === 'PD' && o.state === 'ambiguous')).toBe(true);
      expect(
        run.occurrences.some(
          (o) =>
            o.surface === 'human periodontal ligament-derived mesenchymal stem cell population' &&
            o.state === 'known-form',
        ),
      ).toBe(true);
      expect(ranked.length).toBeGreaterThan(0);

      measurements[`concepts_${size}_exprs_${snap.expressions.length}`] = {
        occurrences: run.occurrences.length,
        rankedGroups: ranked.length,
        matchMs: Number(timings[0].matchMs.toFixed(2)),
        nlpMs: Number(timings[0].nlpMs.toFixed(2)),
        candidateGenMs: Number(timings[0].candidateGenMs.toFixed(2)),
        packLookupMs: Number(timings[0].packLookupMs.toFixed(2)),
        rankMs: Number(rankMs.toFixed(2)),
        totalMs: Number((timings[0].totalMs + rankMs).toFixed(2)),
      };
    }

    console.log(`QC06_STAGE_BREAKDOWN=${JSON.stringify(measurements)}`);
  });

  it('lazy-loads the main-thread fallback only on demand and skips loading when worker succeeds or guard rejects', async () => {
    let loaderCalls = 0;
    let analyzeCalls = 0;
    const stubTokens = [
      { start: 0, end: 5, surface: 'TNF-α', pos: 'NOUN' as const, sentenceId: 0 },
    ];
    const engineWithoutWorker = new BrowserLocalNlpEngine({
      requireWorkerAboveChars: 20,
      simulateBrowserWithoutWorker: true,
      fallbackLoader: async () => {
        loaderCalls += 1;
        return {
          async analyze() {
            analyzeCalls += 1;
            return stubTokens;
          },
        };
      },
    });

    // Construction, empty input, pre-aborted signal, and oversized browser input must not load fallback.
    expect(loaderCalls).toBe(0);
    await expect(engineWithoutWorker.analyze('   ')).resolves.toEqual([]);
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(engineWithoutWorker.analyze('TNF-α', preAborted.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    await expect(engineWithoutWorker.analyze('A'.repeat(25))).rejects.toThrow(
      WorkerUnavailableForLargeInputError,
    );
    expect(loaderCalls).toBe(0);

    // Small fallback call loads once and caches across subsequent calls.
    await expect(engineWithoutWorker.analyze('TNF-α')).resolves.toEqual(stubTokens);
    await expect(engineWithoutWorker.analyze('TNF-α')).resolves.toEqual(stubTokens);
    expect(loaderCalls).toBe(1);
    expect(analyzeCalls).toBe(2);

    // Worker-capable path never loads fallback when worker succeeds.
    let workerLoaderCalls = 0;
    const listeners = new Map<string, Set<(event: unknown) => void>>();
    const workerEngine = new BrowserLocalNlpEngine({
      workerFactory: () =>
        ({
          addEventListener(type: string, listener: (event: unknown) => void) {
            let set = listeners.get(type);
            if (!set) {
              set = new Set();
              listeners.set(type, set);
            }
            set.add(listener);
          },
          removeEventListener(type: string, listener: (event: unknown) => void) {
            listeners.get(type)?.delete(listener);
          },
          postMessage(msg: { id: number }) {
            queueMicrotask(() => {
              for (const fn of [...(listeners.get('message') ?? [])]) {
                fn({ data: { id: msg.id, ok: true, tokens: stubTokens } });
              }
            });
          },
          terminate() {},
        }) as unknown as Worker,
      fallbackLoader: async () => {
        workerLoaderCalls += 1;
        return { async analyze() { return []; } };
      },
    });

    await expect(workerEngine.analyze('TNF-α')).resolves.toEqual(stubTokens);
    expect(workerLoaderCalls).toBe(0);
  });

  it('shares a single in-flight fallback loader promise across concurrent fallback requests', async () => {
    let loaderCalls = 0;
    let resolveLoader!: (engine: { analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>> }) => void;
    const loaderPromise = new Promise<{
      analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>>;
    }>((resolve) => {
      resolveLoader = resolve;
    });

    const analyzedTexts: string[] = [];
    const engine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: () => {
        loaderCalls += 1;
        return loaderPromise;
      },
    });

    const p1 = engine.analyze('Alpha');
    const p2 = engine.analyze('Beta');
    expect(loaderCalls).toBe(1);

    resolveLoader({
      async analyze(text: string) {
        analyzedTexts.push(text);
        return [{ start: 0, end: text.length, surface: text, pos: 'NOUN', sentenceId: 0 }];
      },
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(loaderCalls).toBe(1);
    expect(analyzedTexts).toEqual(['Alpha', 'Beta']);
    expect(r1[0].surface).toBe('Alpha');
    expect(r2[0].surface).toBe('Beta');
  });

  it('rejects with AbortError without running NLP when aborted before fallback loader resolves', async () => {
    let resolveLoader!: (engine: { analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>> }) => void;
    const loaderPromise = new Promise<{
      analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>>;
    }>((resolve) => {
      resolveLoader = resolve;
    });

    const analyzedTexts: string[] = [];
    const engine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: () => loaderPromise,
    });

    const abortedController = new AbortController();
    const activeController = new AbortController();

    const pAborted = engine.analyze('Aborted input', abortedController.signal);
    const pActive = engine.analyze('Active input', activeController.signal);

    abortedController.abort();
    await expect(pAborted).rejects.toMatchObject({ name: 'AbortError' });

    resolveLoader({
      async analyze(text: string) {
        analyzedTexts.push(text);
        return [{ start: 0, end: text.length, surface: text, pos: 'NOUN', sentenceId: 0 }];
      },
    });

    const activeResult = await pActive;
    expect(activeResult[0].surface).toBe('Active input');
    expect(analyzedTexts).toEqual(['Active input']);
  });

  it('clears the cached fallback promise after import failure so subsequent calls retry cleanly', async () => {
    let attempts = 0;
    const engine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('Simulated dynamic import chunk load failure');
        }
        return {
          async analyze(text: string) {
            return [{ start: 0, end: text.length, surface: text, pos: 'NOUN' as const, sentenceId: 0 }];
          },
        };
      },
    });

    await expect(engine.analyze('First try')).rejects.toThrow(
      'Simulated dynamic import chunk load failure',
    );
    expect(attempts).toBe(1);

    const retryResult = await engine.analyze('Second try');
    expect(attempts).toBe(2);
    expect(retryResult).toEqual([
      { start: 0, end: 10, surface: 'Second try', pos: 'NOUN', sentenceId: 0 },
    ]);

    // Subsequent call reuses the successfully cached fallback engine without re-importing.
    const thirdResult = await engine.analyze('Third try');
    expect(attempts).toBe(2);
    expect(thirdResult[0].surface).toBe('Third try');
  });

  it('rejects in-flight fallback loads on terminate() (direct and post-worker-error) without invoking fallback.analyze', async () => {
    let resolveLoader!: (engine: {
      analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>>;
    }) => void;
    const loaderPromise = new Promise<{
      analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>>;
    }>((resolve) => {
      resolveLoader = resolve;
    });

    const analyzedTexts: string[] = [];
    const engine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: () => loaderPromise,
    });

    const pDirect = engine.analyze('Direct fallback before terminate');
    engine.terminate();
    await expect(pDirect).rejects.toMatchObject({ name: 'AbortError' });

    resolveLoader({
      async analyze(text: string) {
        analyzedTexts.push(text);
        return [{ start: 0, end: text.length, surface: text, pos: 'NOUN', sentenceId: 0 }];
      },
    });
    // Flush microtasks to prove terminated request never calls fallback.analyze
    await Promise.resolve();
    await Promise.resolve();
    expect(analyzedTexts).toEqual([]);

    // Engine remains usable after terminate()
    const afterTerminate = await engine.analyze('Post terminate');
    expect(afterTerminate[0].surface).toBe('Post terminate');
    expect(analyzedTexts).toEqual(['Post terminate']);

    // Worker-error -> fallback transition cancelled by terminate() while loader is pending
    let resolveCrashLoader!: (engine: {
      analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>>;
    }) => void;
    const crashLoaderPromise = new Promise<{
      analyze: (text: string) => Promise<Array<{ start: number; end: number; surface: string; pos: 'NOUN'; sentenceId: number }>>;
    }>((resolve) => {
      resolveCrashLoader = resolve;
    });
    const crashAnalyzed: string[] = [];
    const workerListeners = new Map<string, Set<(event: unknown) => void>>();
    const workerEngine = new BrowserLocalNlpEngine({
      workerFactory: () =>
        ({
          addEventListener(type: string, listener: (event: unknown) => void) {
            let set = workerListeners.get(type);
            if (!set) {
              set = new Set();
              workerListeners.set(type, set);
            }
            set.add(listener);
          },
          removeEventListener(type: string, listener: (event: unknown) => void) {
            workerListeners.get(type)?.delete(listener);
          },
          postMessage() {},
          terminate() {},
        }) as unknown as Worker,
      fallbackLoader: () => crashLoaderPromise,
    });

    const pCrash = workerEngine.analyze('Crash fallback');
    for (const fn of [...(workerListeners.get('error') ?? [])]) {
      fn(new Event('error'));
    }
    workerEngine.terminate();
    await expect(pCrash).rejects.toMatchObject({ name: 'AbortError' });

    resolveCrashLoader({
      async analyze(text: string) {
        crashAnalyzed.push(text);
        return [{ start: 0, end: text.length, surface: text, pos: 'NOUN', sentenceId: 0 }];
      },
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(crashAnalyzed).toEqual([]);
  });

  it('handles synchronous loader throws, concurrent import failures, and abort during failing import', async () => {
    // 1. Synchronous throw clears state and allows retry
    let syncAttempts = 0;
    const syncEngine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: () => {
        syncAttempts += 1;
        if (syncAttempts === 1) {
          throw new Error('Sync loader error');
        }
        return Promise.resolve({
          async analyze(text: string) {
            return [{ start: 0, end: text.length, surface: text, pos: 'NOUN' as const, sentenceId: 0 }];
          },
        });
      },
    });
    await expect(syncEngine.analyze('Sync fail')).rejects.toThrow('Sync loader error');
    const syncRecovered = await syncEngine.analyze('Sync ok');
    expect(syncRecovered[0].surface).toBe('Sync ok');
    expect(syncAttempts).toBe(2);

    // 2. Concurrent callers on a failing async import both reject and next caller retries
    let concurrentAttempts = 0;
    let rejectFirst!: (reason: Error) => void;
    const concurrentEngine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: () => {
        concurrentAttempts += 1;
        if (concurrentAttempts === 1) {
          return new Promise((_, reject) => {
            rejectFirst = reject;
          });
        }
        return Promise.resolve({
          async analyze(text: string) {
            return [{ start: 0, end: text.length, surface: text, pos: 'NOUN' as const, sentenceId: 0 }];
          },
        });
      },
    });
    const c1 = concurrentEngine.analyze('Req 1');
    const c2 = concurrentEngine.analyze('Req 2');
    expect(concurrentAttempts).toBe(1);
    rejectFirst(new Error('Chunk fetch 503'));
    await expect(c1).rejects.toThrow('Chunk fetch 503');
    await expect(c2).rejects.toThrow('Chunk fetch 503');
    const c3 = await concurrentEngine.analyze('Req 3');
    expect(concurrentAttempts).toBe(2);
    expect(c3[0].surface).toBe('Req 3');

    // 3. Abort during failing import rejects with AbortError and still clears cache for retry
    let abortAttempts = 0;
    let rejectAbortedImport!: (reason: Error) => void;
    const abortEngine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: () => {
        abortAttempts += 1;
        if (abortAttempts === 1) {
          return new Promise((_, reject) => {
            rejectAbortedImport = reject;
          });
        }
        return Promise.resolve({
          async analyze(text: string) {
            return [{ start: 0, end: text.length, surface: text, pos: 'NOUN' as const, sentenceId: 0 }];
          },
        });
      },
    });
    const controller = new AbortController();
    const pAborted = abortEngine.analyze('Will abort', controller.signal);
    controller.abort();
    await expect(pAborted).rejects.toMatchObject({ name: 'AbortError' });
    rejectAbortedImport(new Error('Late chunk failure'));
    await Promise.resolve();
    await Promise.resolve();
    const retryAfterAbort = await abortEngine.analyze('After abort');
    expect(abortAttempts).toBe(2);
    expect(retryAfterAbort[0].surface).toBe('After abort');
  });

  it('preserves exact UTF-16 token parity between real lazy fallback import and direct WinkNlpEngine', async () => {
    const sample =
      'TNF-α and IL-1β regulate periodontal ligament cells in İstanbul (I/İ/ı/i). ' +
      'Na+/K+-ATPase\u200B activity showed 12.5% recovery with café\u0301 and 🧬 markers.';
    const directEngine = new WinkNlpEngine();
    const lazyFallbackEngine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
    });

    const [directTokens, fallbackTokens] = await Promise.all([
      directEngine.analyze(sample),
      lazyFallbackEngine.analyze(sample),
    ]);

    expect(fallbackTokens.length).toBeGreaterThan(0);
    expect(fallbackTokens).toEqual(directTokens);
    for (const token of fallbackTokens) {
      expect(sample.slice(token.start, token.end)).toBe(token.surface);
      expect(token.end).toBeGreaterThan(token.start);
    }
  });

  it('enforces exact 20,000-character browser fallback cap boundary without loading fallback on overflow', async () => {
    expect(LARGE_INPUT_WORKER_REQUIRED_CHARS).toBe(20_000);
    let loaderCalls = 0;
    const stubEngine = {
      async analyze(text: string) {
        return [{ start: 0, end: Math.min(4, text.length), surface: text.slice(0, 4), pos: 'NOUN' as const, sentenceId: 0 }];
      },
    };
    const engine = new BrowserLocalNlpEngine({
      simulateBrowserWithoutWorker: true,
      fallbackLoader: async () => {
        loaderCalls += 1;
        return stubEngine;
      },
    });

    const overCap = 'a'.repeat(LARGE_INPUT_WORKER_REQUIRED_CHARS + 1);
    await expect(engine.analyze(overCap)).rejects.toThrow(WorkerUnavailableForLargeInputError);
    expect(loaderCalls).toBe(0);

    const exactCap = 'a'.repeat(LARGE_INPUT_WORKER_REQUIRED_CHARS);
    const exactCapResult = await engine.analyze(exactCap);
    expect(exactCapResult).toHaveLength(1);
    expect(loaderCalls).toBe(1);
  });
});


