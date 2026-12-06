// Slice 29 browser-only fixture. Real providers, consumers, coordinator, retrieval
// and digest validation; synthetic runtime metadata/vectors and in-memory stores.
// This is not a production route, installed model, real navigation or scientific benchmark.
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { usePathname } from 'next/navigation';
import { AppHeader } from '@/components/AppHeader';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { GlobalSearchProvider, useGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import type { GlobalSearchInventorySources } from '@/features/global-search/global-search-types';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelInferenceController } from '@/features/local-model/transformers-embeddinggemma2';
import type { LocalEmbeddingBatchResult, LocalEmbeddingInput, LocalEmbeddingTaskProfile, LocalModelRuntimeState } from '@/features/local-model/local-model-types';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { SemanticIndexCoordinator } from '@/features/semantic-index/semantic-index-coordinator';
import { SettingsInformationPanel } from '@/features/settings/SettingsInformationPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { InMemoryDerivedSemanticIndexStore } from '@/adapters/storage/derived-semantic-index';
import { PINNED_EMBEDDING_DIMENSION, PINNED_EMBEDDING_MODEL_ID, PINNED_EMBEDDING_REPO_ID, PINNED_EMBEDDING_REVISION } from '@/domain/local-model-manifest';
import type { LibrarySnapshot } from '@/domain/schema';
import { createPhrasebankWorkspaceRecord, type PhrasebankWorkspaceRecord } from '@/domain/phrasebank-persistence';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';

type Outcome = 'ok' | 'fail' | 'wrong-backend' | 'wrong-task';
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const terms = ['p53', 'P53', 'osmotic stress'];
function fixture(): LibrarySnapshot {
  return snapshotFixture({
    libraryRevision: 7,
    concepts: terms.map((text, i) => conceptFixture('slice29-c' + i, {
      labels: [{ text, language: { kind: 'shared' } }],
    })),
    expressions: terms.map((text, i) => expressionFixture('slice29-e' + i, 'slice29-c' + i, text, {
      language: { kind: 'shared' },
    })),
  });
}
function vector(text: string, query: boolean): number[] {
  const v = new Array<number>(PINNED_EMBEDDING_DIMENSION).fill(0);
  // Intentionally prefer uppercase P53 by dense rank for an exact lowercase p53 query.
  // The real retrieval engine must still prioritize exact scientific notation.
  v[/osmotic|saline/i.test(text) ? 0 : text.includes('P53') || (query && text === 'p53') ? 1 : 2] = 1;
  return v;
}
function Workspace({ revision }: { revision: number }) {
  const search = useGlobalSearch();
  const route = usePathname();
  const [draft, setDraft] = useState('');
  return <>
    <AppHeader revision={revision} />
    <textarea data-testid="slice29-draft" value={draft} onChange={e => setDraft(e.target.value)} />
    <output data-testid="slice29-route">{route}</output>
    {route === '/settings' && <SettingsInformationPanel section="search-preferences" />}
    <pre data-testid="slice29-probe" hidden>{JSON.stringify({
      query: search.query, mode: search.response.mode, status: search.semanticStatus,
      total: search.response.totalMatchedCount, coverage: search.response.retrievalCoverage,
      items: search.response.items.map(item => ({
        title: item.title, surface: item.matchedSurface, kind: item.recordKind, denseRank: item.denseRank,
        intent: item.intent,
      })),
    })}</pre>
  </>;
}

export async function mount() {
  let snapshot = fixture();
  const initialSnapshot = JSON.stringify(snapshot);
  const installer = new LocalModelInstallationController({ localHostBridge: null });
  const inference = new LocalModelInferenceController(installer);
  let install = {
    ...installer.getInstallState(), status: 'files-installed' as const,
    manifestAdmitted: true, installSourceKind: 'configured-local-dir' as const, sourceGeneration: 1,
  };
  let runtime: LocalModelRuntimeState = {
    ...inference.getRuntimeState(), status: 'ready', backend: 'webgpu',
    loadedSourceKind: 'configured-local-dir', loadedSourceGeneration: 1,
  };
  const installListeners = new Set<(state: typeof install) => void>();
  const runtimeListeners = new Set<(state: LocalModelRuntimeState) => void>();
  installer.getInstallState = () => install;
  installer.subscribe = fn => { installListeners.add(fn); return () => { installListeners.delete(fn); }; };
  // Synthetic controller seam: deliberately retain the stale loaded runtime until
  // the test explicitly reloads it, so the actual readiness guard is exercised.
  inference.handleSourceChanged = async () => runtime;
  inference.getRuntimeState = () => runtime;
  inference.subscribe = fn => { runtimeListeners.add(fn); return () => { runtimeListeners.delete(fn); }; };
  let unexpectedModelActions = 0;
  const forbidden = async (): Promise<never> => {
    unexpectedModelActions++;
    throw new Error('Unexpected actual model action in Slice 29 fixture');
  };
  installer.initializeCheck = forbidden;
  installer.installOrRepair = forbidden;
  installer.installOrRepairManagedDisk = forbidden;
  inference.runSyntheticDiagnostic = forbidden;
  inference.embedTextBatch = forbidden;

  const store = new InMemoryDerivedSemanticIndexStore();
  let derivedWrites = 0;
  const put = store.putValidatedRecords.bind(store);
  store.putValidatedRecords = (...args) => { derivedWrites++; return put(...args); };
  let queryInvocations = 0;
  let docCalls = 0;
  let failFirstDocument = true;
  let failRead = false;
  let libraryUnavailable = false;
  let phrasebankOnly = false;
  let phrasebank: PhrasebankWorkspaceRecord | null = null;
  let heldRead: ReturnType<typeof deferred<void>> | null = null;
  const requests: Array<{
    text: string; signal?: AbortSignal; gate: ReturnType<typeof deferred<Outcome>>;
    completed: ReturnType<typeof deferred<void>>; settled: boolean;
  }> = [];
  const embed = async (
    inputs: readonly LocalEmbeddingInput[], taskProfile: LocalEmbeddingTaskProfile, signal?: AbortSignal,
  ): Promise<LocalEmbeddingBatchResult> => {
    const texts = inputs.map(input => typeof input === 'string' ? input : input.text);
    let outcome: Outcome = 'ok';
    const backend = runtime.backend === 'wasm' ? 'wasm' : 'webgpu';
    const sourceGeneration = install.sourceGeneration;
    if (taskProfile === 'retrieval-query') {
      const entry = { text: texts[0]!, signal, gate: deferred<Outcome>(), completed: deferred<void>(), settled: false };
      requests.push(entry);
      // Deliberately ignore abort at the fake runtime boundary, to exercise
      // cancellation/late-completion rejection in the real provider.
      outcome = await entry.gate.promise;
    } else {
      docCalls++;
      if (phrasebankOnly && texts.some(text => /p53|osmotic/i.test(text))) {
        throw new Error('Synthetic Lexicon document failure');
      }
      if (failFirstDocument) {
        failFirstDocument = false;
        throw new Error('Synthetic first document batch failure');
      }
    }
    if (outcome === 'fail') throw new Error('Synthetic query failure');
    const taskType = taskProfile === 'retrieval-query' ? 'RETRIEVAL_QUERY'
      : taskProfile === 'retrieval-document' ? 'RETRIEVAL_DOCUMENT'
      : taskProfile === 'sts-similarity' ? 'SEMANTIC_SIMILARITY' : 'CLUSTERING';
    return {
      vectors: texts.map(text => vector(text, taskProfile === 'retrieval-query')),
      metadata: {
        modelId: PINNED_EMBEDDING_MODEL_ID, repoId: PINNED_EMBEDDING_REPO_ID,
        revision: PINNED_EMBEDDING_REVISION, quantization: 'q4', modality: 'text-only',
        backend: outcome === 'wrong-backend' ? (backend === 'webgpu' ? 'wasm' : 'webgpu') : backend,
        taskProfile: outcome === 'wrong-task' ? 'sts-similarity' : taskProfile,
        taskType: outcome === 'wrong-task' ? 'SEMANTIC_SIMILARITY' : taskType, taskProfileVersion: 'embeddinggemma2-prompts-v1',
        dimension: PINNED_EMBEDDING_DIMENSION, normalization: 'l2-unit-v1',
        executionIsolation: 'main-thread-bounded-async', sourceKind: 'local-directory',
        sourceGeneration, durationMs: 1, tokenCounts: texts.map(() => 12),
        totalPaddedTokensProcessed: texts.length * 12,
      },
    };
  };
  const coordinator = new SemanticIndexCoordinator({
    readCanonicalLexicon: async () => {
      if (heldRead) await heldRead.promise;
      if (failRead) throw new Error('Synthetic read failure');
      return snapshot;
    },
    readCanonicalPhrasebank: async () => phrasebank,
    getRuntimeState: () => runtime, getInstallState: () => install,
    embedTextBatch: embed, derivedStore: store, batchSize: 1,
    yieldBetweenBatches: async () => undefined, createBroadcastChannel: () => null,
  });
  const originalQuery = coordinator.embedEphemeralQuery.bind(coordinator);
  coordinator.embedEphemeralQuery = async (text, language, signal) => {
    queryInvocations++;
    try { return await originalQuery(text, language, signal); }
    finally {
      const entry = requests.find(r => r.text === text && r.signal === signal && !r.settled);
      if (entry) { entry.settled = true; entry.completed.resolve(); }
    }
  };
  // Explicit test setup, not an effect of mounting or enabling search.
  await coordinator.initialize();
  await coordinator.setPersistenceEnabled(true);
  await coordinator.buildOrUpdateDurableIndex();
  const root = createRoot(document.getElementById('fixture-root')!);
  function render() {
    const sources: GlobalSearchInventorySources = {
      librarySnapshot: libraryUnavailable ? null : snapshot,
      libraryError: libraryUnavailable ? 'Synthetic canonical access failure' : null,
      phrasebankRecord: phrasebank, activeRun: null,
      discoverGroups: [], discoverEpoch: 0, sharedSource: null, sharedTarget: null,
    };
    root.render(<UiLocaleProvider>
      <LocalModelProvider controller={installer} inferenceController={inference}>
        <DocumentContextProvider>
          <SemanticIndexProvider coordinator={coordinator}>
            <GlobalSearchProvider sourcesOverride={sources}>
              <Workspace revision={snapshot.libraryRevision} />
            </GlobalSearchProvider>
          </SemanticIndexProvider>
        </DocumentContextProvider>
      </LocalModelProvider>
    </UiLocaleProvider>);
  }
  render();
  return {
    inspect: () => ({
      docCalls, queryInvocations, derivedWrites, unexpectedModelActions, indexStatus: coordinator.getState().status,
      revision: snapshot.libraryRevision, generation: snapshot.libraryGeneration,
      orphanedRowsDeleted: coordinator.getState().orphanedRowsDeleted,
      lexiconIndexed: coordinator.getState().collections.lexiconConcepts.indexed + coordinator.getState().collections.lexiconExpressions.indexed,
      phrasebankIndexed: coordinator.getState().collections.phrasebankEntries.indexed + coordinator.getState().collections.phrasebankRules.indexed,
      snapshotUnchanged: JSON.stringify(snapshot) === initialSnapshot,
      storedKeys: [...store.inspectRawRowsForTest().keys()].sort(),
      queries: requests.map(r => ({ text: r.text, aborted: r.signal?.aborted === true, settled: r.settled })),
    }),
    async release(text: string, outcome: Outcome = 'ok') {
      const entry = requests.find(r => r.text === text && !r.settled);
      if (!entry) throw new Error('No pending query: ' + text);
      entry.gate.resolve(outcome);
      await entry.completed.promise;
      // Explicit completion plus browser paint barrier, not an arbitrary sleep.
      await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    },
    async retry() { await coordinator.buildOrUpdateDurableIndex({ retryFailedOnly: true }); },
    async clear() { await coordinator.clearDerivedIndex(true); },
    async reconcile() { await coordinator.reconcileWithCanonical(); },
    beginBusy() {
      heldRead = deferred<void>();
      void coordinator.reconcileWithCanonical();
    },
    finishBusy() { const gate = heldRead; heldRead = null; gate?.resolve(); },
    async rejectRead() {
      failRead = true;
      await coordinator.reconcileWithCanonical();
      failRead = false;
    },
    changeModelSource() {
      install = { ...install, sourceGeneration: install.sourceGeneration + 1 };
      installListeners.forEach(fn => fn(install));
    },
    reloadModelSource() {
      runtime = { ...runtime, loadedSourceGeneration: install.sourceGeneration };
      runtimeListeners.forEach(fn => fn(runtime));
    },
    async tamperDigest() {
      const entry = [...store.inspectRawRowsForTest().entries()].find(([,row]) =>
        typeof row === 'object' && row !== null && 'kind' in row && row.kind === 'lexicon-concept');
      if (!entry) throw new Error('Expected a stored concept vector');
      const [key, raw] = entry;
      const row = raw as { contentDigest: string };
      const changed = (row.contentDigest[0] === 'a' ? 'b' : 'a') + row.contentDigest.slice(1);
      store.injectRawRowForTest(key, { ...row, contentDigest: changed });
      await coordinator.reconcileWithCanonical();
      return key;
    },
    removeRamMember() {
      const scope = coordinator.getState().activeDocumentScope;
      if (!scope) throw new Error('Expected document scope');
      const member = coordinator.getIndex().getRecordsByScope(scope).find(r => r.kind === 'lexicon-expression');
      if (!member || !coordinator.getIndex().removeRecord(scope, member.kind, member.itemId)) throw new Error('Expected a removable indexed expression');
      // Re-evaluate real provider membership checks against unchanged coordinator counts.
      render();
    },
    async buildPhrasebankOnly() {
      await coordinator.clearDerivedIndex(true);
      const ts = '2026-12-03T14:00:00.000Z';
      phrasebank = await createPhrasebankWorkspaceRecord({
        schemaVersion: 1, workspaceRevision: 3, appliedBatchIds: [],
        phrases: [{ id: 'slice29-phrase', revision: 1, kind: 'phrase', section: 'methods',
          rhetoricalFunction: 'methods-procedure', register: 'formal-academic', equivalenceKind: 'unpaired',
          grammaticalPattern: 'Samples were equilibrated prior to spectral quantification',
          relatedCanonicalConceptIds: [], sourceMarker: 'synthetic-sample', archived: false,
          createdAt: ts, updatedAt: ts }],
        variants: [{ id: 'slice29-variant', phraseId: 'slice29-phrase', revision: 1,
          text: 'Samples were equilibrated prior to spectral quantification',
          language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: ts, updatedAt: ts }],
        rules: [], profiles: [],
      }, ts, 'slice29-phrase-generation');
      phrasebankOnly = true;
      await coordinator.buildOrUpdateDurableIndex();
      render();
    },
    makeLibraryUnavailable() { libraryUnavailable = true; render(); },
    switchBackend() {
      runtime = { ...runtime, backend: 'wasm' };
      runtimeListeners.forEach(fn => fn(runtime));
    },
    advanceGeneration() {
      snapshot = { ...snapshot, libraryGeneration: '00000000-0000-4000-8000-000000000002' };
      render();
    },
    unload() {
      runtime = { ...runtime, status: 'unloaded', backend: 'none', loadedSourceKind: 'none', loadedSourceGeneration: null };
      runtimeListeners.forEach(fn => fn(runtime));
    },
    advanceRevision() {
      snapshot = { ...snapshot, libraryRevision: snapshot.libraryRevision + 1 };
      render();
    },
    empty() {
      snapshot = { ...snapshot, libraryRevision: snapshot.libraryRevision + 1, concepts: [], expressions: [] };
      render();
    },
    dispose() { root.unmount(); coordinator.dispose(); },
  };
}

declare global {
  interface Window {
    TermForgeSemanticHarness: { mount: typeof mount };
    slice29: Awaited<ReturnType<typeof mount>>;
  }
}
