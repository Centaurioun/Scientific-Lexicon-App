import {
  DEFAULT_MAX_CLUSTER_CONCEPTS_SCANNED,
} from '@/application/semantic-similarity';
import {
  buildRetrievalCandidatesFromLibrarySnapshot,
  buildRetrievalCandidatesFromPhrasebankRecord,
  buildRetrievalCandidatesFromReviewGroups,
  buildStructuredEmbeddingInputsFromCandidates,
  ScopedSemanticEmbeddingIndex,
  type RetrievalCandidateRecord,
} from '@/application/hybrid-retrieval';
import type { ReviewGroup } from '@/application/review-groups';
import type { PhrasebankWorkspaceRecord } from '@/domain/phrasebank-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  areEmbeddingSpacesCompatible,
  computeEmbeddingContentDigest,
  convertLocalBatchResultToValidatedRecords,
  createLocalEmbeddingScopeKey,
  createLocalEmbeddingSpaceIdentity,
  formatEmbeddingRecordKey,
  formatEmbeddingSpaceKey,
  LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
  SemanticEmbeddingContractError,
  type EmbeddingIndexScopeKey,
  type EmbeddingTaskProfile,
  type LocalEmbeddingSpaceIdentity,
  type StructuredEmbeddingInputItem,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';
import {
  formatDerivedStorageKey,
  isDurableSemanticRecordKind,
  resolveCollectionKindForRecord,
  type DecodedDerivedVectorRow,
  type DerivedSemanticIndexStore,
  type DurableSemanticRecordKind,
} from '@/adapters/storage/derived-semantic-index';
import type { CanonicalRevisions } from '@/adapters/storage/dexie-library';
import type {
  LocalEmbeddingBatchResult,
  LocalEmbeddingInput,
  LocalEmbeddingTaskProfile,
  LocalModelInstallState,
  LocalModelRuntimeState,
} from '@/features/local-model/local-model-types';
import { LOCAL_EMBEDDING_MAX_CALL_ITEMS } from '@/features/local-model/transformers-embeddinggemma2';
import {
  createEmptyCollectionCounts,
  describeSemanticIndexStatusLabel,
  sumCollectionCounts,
  type DiscoverSessionIndexContext,
  type SemanticCollectionCounts,
  type SemanticIndexState,
  type SemanticIndexStatus,
  type SemanticStsScopeSummary,
} from './semantic-index-types';

/**
 * FC-B06B (FC06 Part B) — Shared Incremental Semantic Index Coordinator
 *
 * - Single shared coordinator reusing FC05 `embedTextBatch`, FC06A
 *   `ScopedSemanticEmbeddingIndex` / `convertLocalBatchResultToValidatedRecords`,
 *   canonical Lexicon/Phrasebank repositories, and versioned derived IndexedDB store.
 * - Zero automatic model download, load, or inference at startup.
 * - Authoritative canonical reconciliation with content-digest reuse on same
 *   generation, full physical deletion on delete/merge/archive/reset/restore,
 *   and strict Phrasebank `workspaceGeneration` + `snapshotDigest` checks.
 * - Bounded responsive batches (default 16 items, <= 64 hard runtime cap),
 *   single queue with cancellation, stale-epoch/sourceGeneration checks after
 *   every await, and strictly RAM-only Discover candidates & ephemeral queries.
 */

export const DEFAULT_INDEX_BATCH_SIZE = 16 as const;
export const DEFAULT_MAX_BATCH_RENDERED_CHARS = 7_200 as const;
export const DEFAULT_MAX_TOTAL_VECTORS_BUDGET = 50_000 as const;
export const SEMANTIC_INDEX_BROADCAST_CHANNEL =
  'termforge-semantic-index-sync-v1' as const;

type ItemBucketState =
  | { readonly state: 'reused' }
  | { readonly state: 'newly-indexed' }
  | { readonly state: 'pending' }
  | { readonly state: 'running' }
  | { readonly state: 'skipped'; readonly reason: string }
  | { readonly state: 'failed'; readonly reason: string }
  | { readonly state: 'cancelled' };

type TrackedCollectionKey =
  | 'lexiconConcepts'
  | 'lexiconExpressions'
  | 'phrasebankEntries'
  | 'phrasebankRules'
  | 'discoverGroups';

function mapKindToCollectionKey(
  kind: DurableSemanticRecordKind | 'candidate-group',
): TrackedCollectionKey {
  switch (kind) {
    case 'lexicon-concept':
      return 'lexiconConcepts';
    case 'lexicon-expression':
      return 'lexiconExpressions';
    case 'phrasebank-entry':
      return 'phrasebankEntries';
    case 'phrasebank-rule':
      return 'phrasebankRules';
    case 'candidate-group':
      return 'discoverGroups';
  }
}

export interface SemanticIndexCoordinatorDeps {
  readonly readCanonicalLexicon: () => Promise<LibrarySnapshot>;
  readonly readCanonicalPhrasebank: () => Promise<PhrasebankWorkspaceRecord | null>;
  readonly readCanonicalRevisions?: () => Promise<CanonicalRevisions>;
  readonly getRuntimeState: () => LocalModelRuntimeState;
  readonly getInstallState: () => LocalModelInstallState;
  readonly embedTextBatch: (
    inputs: readonly LocalEmbeddingInput[],
    taskProfile: LocalEmbeddingTaskProfile,
    signal?: AbortSignal,
  ) => Promise<LocalEmbeddingBatchResult>;
  readonly derivedStore: DerivedSemanticIndexStore;
  readonly batchSize?: number;
  readonly maxBatchRenderedChars?: number;
  readonly maxTotalVectorsBudget?: number;
  readonly yieldBetweenBatches?: () => Promise<void>;
  readonly nowIso?: () => string;
  readonly createBroadcastChannel?: () => BroadcastChannel | null;
}

interface CanonicalInventorySnapshot {
  readonly lexicon: LibrarySnapshot;
  readonly phrasebank: PhrasebankWorkspaceRecord | null;
  readonly candidates: readonly RetrievalCandidateRecord[];
  readonly inputs: readonly StructuredEmbeddingInputItem[];
  readonly inputByRecordKey: ReadonlyMap<string, StructuredEmbeddingInputItem>;
  readonly candidateByRecordKey: ReadonlyMap<string, RetrievalCandidateRecord>;
}

function defaultYield(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function createBroadcastChannelSafe(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(SEMANTIC_INDEX_BROADCAST_CHANNEL);
  } catch {
    return null;
  }
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; errorCode?: string };
  return (
    e.name === 'AbortError' ||
    e.errorCode === 'INFERENCE_CANCELLED' ||
    e.errorCode === 'LOAD_CANCELLED'
  );
}

function buildCollectionCountsFromMap(
  states: ReadonlyMap<string, ItemBucketState>,
): SemanticCollectionCounts {
  let validReused = 0;
  let newlyIndexed = 0;
  let pending = 0;
  let running = 0;
  let skipped = 0;
  let failed = 0;
  let cancelled = 0;
  const skippedReasons: Record<string, number> = {};

  for (const entry of states.values()) {
    switch (entry.state) {
      case 'reused':
        validReused++;
        break;
      case 'newly-indexed':
        newlyIndexed++;
        break;
      case 'pending':
        pending++;
        break;
      case 'running':
        running++;
        break;
      case 'skipped':
        skipped++;
        skippedReasons[entry.reason] = (skippedReasons[entry.reason] ?? 0) + 1;
        break;
      case 'failed':
        failed++;
        break;
      case 'cancelled':
        cancelled++;
        break;
    }
  }

  const indexed = validReused + newlyIndexed;
  return {
    eligible: states.size,
    validReused,
    newlyIndexed,
    indexed,
    pending,
    running,
    skipped,
    failed,
    cancelled,
    skippedReasons,
  };
}

function sameDiscoverSessionContext(
  a: DiscoverSessionIndexContext | null,
  b: DiscoverSessionIndexContext | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.sessionRunId === b.sessionRunId &&
    a.sessionEpoch === b.sessionEpoch &&
    a.sessionDocumentId === b.sessionDocumentId &&
    a.sessionPolicyIdentity === b.sessionPolicyIdentity &&
    a.language === b.language
  );
}

function resolveInstallSourceKindForFreshness(
  installState: LocalModelInstallState,
): 'local-directory' | 'browser-cache' {
  if (installState.installSourceKind === 'browser-cache') {
    return 'browser-cache';
  }
  return 'local-directory';
}

export class SemanticIndexCoordinator {
  private readonly deps: SemanticIndexCoordinatorDeps;
  private readonly index = new ScopedSemanticEmbeddingIndex();
  private readonly listeners = new Set<(state: SemanticIndexState) => void>();
  private readonly batchSize: number;
  private readonly maxBatchRenderedChars: number;
  private readonly maxTotalVectorsBudget: number;
  private readonly yieldFn: () => Promise<void>;
  private readonly nowIso: () => string;

  private readonly collectionItemStates: Record<
    TrackedCollectionKey,
    Map<string, ItemBucketState>
  > = {
    lexiconConcepts: new Map(),
    lexiconExpressions: new Map(),
    phrasebankEntries: new Map(),
    phrasebankRules: new Map(),
    discoverGroups: new Map(),
  };

  private readonly durableInputCache = new Map<
    string,
    StructuredEmbeddingInputItem
  >();
  private readonly durableCandidateCache = new Map<
    string,
    RetrievalCandidateRecord
  >();
  private readonly discoverGroupInputs = new Map<
    string,
    StructuredEmbeddingInputItem
  >();

  private activeAbortController: AbortController | null = null;
  private activeJobPromise: Promise<void> | null = null;
  private jobEpoch = 0;
  private lastPhrasebankSnapshotDigest: string | null = null;
  private sessionAbortController: AbortController | null = null;
  private sessionEpochCounter = 0;
  private broadcastChannel: BroadcastChannel | null = null;
  private disposed = false;

  private state: SemanticIndexState;

  constructor(deps: SemanticIndexCoordinatorDeps) {
    this.deps = deps;
    this.batchSize = Math.max(
      1,
      Math.min(
        LOCAL_EMBEDDING_MAX_CALL_ITEMS,
        deps.batchSize ?? DEFAULT_INDEX_BATCH_SIZE,
      ),
    );
    this.maxBatchRenderedChars = Math.max(
      512,
      deps.maxBatchRenderedChars ?? DEFAULT_MAX_BATCH_RENDERED_CHARS,
    );
    this.maxTotalVectorsBudget = Math.max(
      1,
      deps.maxTotalVectorsBudget ?? DEFAULT_MAX_TOTAL_VECTORS_BUDGET,
    );
    this.yieldFn = deps.yieldBetweenBatches ?? defaultYield;
    this.nowIso = deps.nowIso ?? (() => new Date().toISOString());

    const empty = createEmptyCollectionCounts();
    this.state = {
      status: 'disabled',
      statusLabel: describeSemanticIndexStatusLabel('disabled', empty),
      persistenceEnabled: false,
      storageSupported: deps.derivedStore.isSupported(),
      storageError: null,
      cacheEpoch: 1,
      indexVersion: 0,
      activeSpace: null,
      activeDocumentScope: null,
      activeStsScope: null,
      activeJobTaskProfile: null,
      collections: {
        lexiconConcepts: empty,
        lexiconExpressions: empty,
        phrasebankEntries: empty,
        phrasebankRules: empty,
        discoverGroups: empty,
      },
      durableTotals: empty,
      stsSummary: {
        scopedConceptCount: 0,
        indexedCount: 0,
        reusedCount: 0,
        pendingCount: 0,
        runningCount: 0,
        skippedCount: 0,
        failedCount: 0,
        scope: null,
      },
      lastReconciledIso: null,
      lastLibraryGeneration: null,
      lastLibraryRevision: null,
      lastPhrasebankGeneration: null,
      lastPhrasebankRevision: null,
      discoverSessionContext: null,
      corruptedRowsQuarantined: 0,
      incompatibleRowsCleared: 0,
      orphanedRowsDeleted: 0,
      errorCode: null,
      errorMessage: null,
    };

    const channelFactory = deps.createBroadcastChannel ?? createBroadcastChannelSafe;
    this.broadcastChannel = channelFactory();
    if (this.broadcastChannel) {
      this.broadcastChannel.onmessage = (event) => {
        if (this.disposed) return;
        const msg = event.data as { type?: string } | null;
        if (msg && (msg.type === 'cache-invalidated' || msg.type === 'canonical-changed')) {
          void this.handleExternalInvalidation();
        }
      };
    }
  }

  public getState(): SemanticIndexState {
    return this.state;
  }

  public getIndex(): ScopedSemanticEmbeddingIndex {
    return this.index;
  }

  public subscribe(listener: (state: SemanticIndexState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelActiveJobInternal();
    this.clearDiscoverSessionVectorsInternal(null);
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.close();
      } catch {
        // Ignore channel close errors
      }
      this.broadcastChannel = null;
    }
    this.listeners.clear();
  }

  private broadcast(type: 'cache-invalidated' | 'canonical-changed'): void {
    if (!this.broadcastChannel) return;
    try {
      this.broadcastChannel.postMessage({ type });
    } catch {
      // Ignore cross-tab broadcast errors
    }
  }

  private recomputeStateAndEmit(
    patch: Partial<SemanticIndexState> = {},
    bumpIndexVersion = false,
  ): SemanticIndexState {
    const lexiconConcepts = buildCollectionCountsFromMap(
      this.collectionItemStates.lexiconConcepts,
    );
    const lexiconExpressions = buildCollectionCountsFromMap(
      this.collectionItemStates.lexiconExpressions,
    );
    const phrasebankEntries = buildCollectionCountsFromMap(
      this.collectionItemStates.phrasebankEntries,
    );
    const phrasebankRules = buildCollectionCountsFromMap(
      this.collectionItemStates.phrasebankRules,
    );
    const discoverGroups = buildCollectionCountsFromMap(
      this.collectionItemStates.discoverGroups,
    );
    const durableTotals = sumCollectionCounts([
      lexiconConcepts,
      lexiconExpressions,
      phrasebankEntries,
      phrasebankRules,
    ]);

    const nextStatus: SemanticIndexStatus = patch.status ?? this.state.status;
    const nextState: SemanticIndexState = {
      ...this.state,
      ...patch,
      status: nextStatus,
      statusLabel: describeSemanticIndexStatusLabel(nextStatus, durableTotals),
      indexVersion: bumpIndexVersion
        ? this.state.indexVersion + 1
        : this.state.indexVersion,
      collections: {
        lexiconConcepts,
        lexiconExpressions,
        phrasebankEntries,
        phrasebankRules,
        discoverGroups,
      },
      durableTotals,
    };

    this.state = nextState;
    for (const listener of this.listeners) {
      try {
        listener(nextState);
      } catch {
        // UI subscribers must never break coordinator transitions
      }
    }
    return nextState;
  }

  private cancelActiveJobInternal(): void {
    this.jobEpoch++;
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  private clearDurableCollectionMaps(): void {
    this.collectionItemStates.lexiconConcepts.clear();
    this.collectionItemStates.lexiconExpressions.clear();
    this.collectionItemStates.phrasebankEntries.clear();
    this.collectionItemStates.phrasebankRules.clear();
    this.durableInputCache.clear();
    this.durableCandidateCache.clear();
  }

  private removeDurableRecordsFromRamIndex(): void {
    for (const scope of this.index.getPartitionScopes()) {
      const records = this.index.getRecordsByScope(scope);
      for (const rec of records) {
        if (isDurableSemanticRecordKind(rec.kind)) {
          this.index.removeRecord(scope, rec.kind, rec.itemId);
        }
      }
    }
  }

  private clearDiscoverSessionVectorsInternal(
    nextContext: DiscoverSessionIndexContext | null,
  ): void {
    this.sessionEpochCounter++;
    if (this.sessionAbortController) {
      this.sessionAbortController.abort();
      this.sessionAbortController = null;
    }
    this.collectionItemStates.discoverGroups.clear();
    this.discoverGroupInputs.clear();
    for (const scope of this.index.getPartitionScopes()) {
      const records = this.index.getRecordsByScope(scope);
      for (const rec of records) {
        if (rec.kind === 'candidate-group') {
          this.index.removeRecord(scope, 'candidate-group', rec.itemId);
        }
      }
    }
    this.recomputeStateAndEmit({ discoverSessionContext: nextContext }, true);
  }

  /**
   * Startup check: NEVER loads or downloads the model and NEVER runs inference.
   * Reads non-sensitive persistence preference and reconciles already-cached
   * rows against authoritative canonical stores only when persistence is opted in.
   */
  public async initialize(): Promise<SemanticIndexState> {
    if (!this.deps.derivedStore.isSupported()) {
      return this.recomputeStateAndEmit({
        status: 'disabled',
        persistenceEnabled: false,
        storageSupported: false,
        storageError:
          'Browser IndexedDB unavailable; derived persistence disabled (lexical retrieval active).',
      });
    }

    this.recomputeStateAndEmit({ status: 'checking', errorCode: null, errorMessage: null });
    const metaRes = await this.deps.derivedStore.readMeta();
    if (!metaRes.ok) {
      return this.recomputeStateAndEmit({
        status: 'disabled',
        persistenceEnabled: false,
        storageSupported: metaRes.errorCode !== 'STORAGE_UNSUPPORTED',
        storageError: metaRes.errorMessage,
      });
    }

    this.recomputeStateAndEmit({
      persistenceEnabled: metaRes.meta.persistenceEnabled,
      cacheEpoch: metaRes.meta.cacheEpoch,
      storageSupported: true,
      storageError: null,
    });

    if (metaRes.meta.persistenceEnabled) {
      return this.reconcileWithCanonical();
    }

    return this.recomputeStateAndEmit({ status: 'disabled' });
  }

  /**
   * Explicit user toggle for noncanonical derived IndexedDB persistence.
   * Disabling removes ONLY derived vectors (never model files or canonical records).
   */
  public async setPersistenceEnabled(enabled: boolean): Promise<SemanticIndexState> {
    this.cancelActiveJobInternal();
    const res = await this.deps.derivedStore.setPersistenceEnabled(
      enabled,
      this.nowIso(),
    );
    if (!res.ok) {
      return this.recomputeStateAndEmit({
        storageSupported: res.errorCode !== 'STORAGE_UNSUPPORTED',
        storageError: res.errorMessage,
        errorCode: res.errorCode,
        errorMessage: res.errorMessage,
      });
    }

    if (!enabled) {
      this.removeDurableRecordsFromRamIndex();
      this.clearDurableCollectionMaps();
      this.lastPhrasebankSnapshotDigest = null;
      this.broadcast('cache-invalidated');
      return this.recomputeStateAndEmit(
        {
          status: 'disabled',
          persistenceEnabled: false,
          cacheEpoch: res.meta.cacheEpoch,
          lastReconciledIso: null,
          lastLibraryGeneration: null,
          lastLibraryRevision: null,
          lastPhrasebankGeneration: null,
          lastPhrasebankRevision: null,
          activeDocumentScope: null,
          activeStsScope: null,
          stsSummary: {
            scopedConceptCount: 0,
            indexedCount: 0,
            reusedCount: 0,
            pendingCount: 0,
            runningCount: 0,
            skippedCount: 0,
            failedCount: 0,
            scope: null,
          },
          errorCode: null,
          errorMessage: null,
          storageError: null,
        },
        true,
      );
    }

    this.recomputeStateAndEmit({
      persistenceEnabled: true,
      cacheEpoch: res.meta.cacheEpoch,
      storageError: null,
      errorCode: null,
      errorMessage: null,
    });
    return this.reconcileWithCanonical();
  }

  /**
   * Explicit clear of derived index vectors (RAM + IndexedDB).
   * Never touches canonical Lexicon/Phrasebank or installed local model files.
   */
  public async clearDerivedIndex(
    confirmClear: boolean,
  ): Promise<SemanticIndexState> {
    if (!confirmClear) {
      return this.state;
    }
    this.cancelActiveJobInternal();
    this.clearDiscoverSessionVectorsInternal(this.state.discoverSessionContext);
    this.removeDurableRecordsFromRamIndex();
    this.clearDurableCollectionMaps();
    this.lastPhrasebankSnapshotDigest = null;

    let nextEpoch = this.state.cacheEpoch + 1;
    let storageError: string | null = null;
    if (this.deps.derivedStore.isSupported()) {
      const cleared = await this.deps.derivedStore.clearAllVectors(this.nowIso());
      if (cleared.ok) {
        nextEpoch = cleared.meta.cacheEpoch;
      } else {
        storageError = cleared.errorMessage;
      }
    }

    this.broadcast('cache-invalidated');
    return this.recomputeStateAndEmit(
      {
        status: 'disabled',
        cacheEpoch: nextEpoch,
        activeSpace: null,
        lastReconciledIso: null,
        lastLibraryGeneration: null,
        lastLibraryRevision: null,
        lastPhrasebankGeneration: null,
        lastPhrasebankRevision: null,
        activeDocumentScope: null,
        activeStsScope: null,
        activeJobTaskProfile: null,
        stsSummary: {
          scopedConceptCount: 0,
          indexedCount: 0,
          reusedCount: 0,
          pendingCount: 0,
          runningCount: 0,
          skippedCount: 0,
          failedCount: 0,
          scope: null,
        },
        storageError,
        errorCode: null,
        errorMessage: null,
      },
      true,
    );
  }

  public cancelActiveJob(): SemanticIndexState {
    this.cancelActiveJobInternal();
    if (this.sessionAbortController) {
      this.sessionEpochCounter++;
      this.sessionAbortController.abort();
      this.sessionAbortController = null;
    }
    for (const key of [
      'lexiconConcepts',
      'lexiconExpressions',
      'phrasebankEntries',
      'phrasebankRules',
      'discoverGroups',
    ] as const) {
      const map = this.collectionItemStates[key];
      for (const [recKey, entry] of map.entries()) {
        if (entry.state === 'running' || entry.state === 'pending') {
          map.set(recKey, { state: 'cancelled' });
        }
      }
    }
    return this.recomputeStateAndEmit({
      status: 'cancelled',
      activeJobTaskProfile: null,
    });
  }

  public async handleCanonicalSourceChanged(): Promise<SemanticIndexState> {
    this.cancelActiveJobInternal();
    this.broadcast('canonical-changed');
    return this.reconcileWithCanonical();
  }

  public async handleRuntimeOrSourceChanged(): Promise<SemanticIndexState> {
    const runtime = this.deps.getRuntimeState();
    const currentSpace = this.state.activeSpace;
    if (
      runtime.status === 'ready' &&
      (runtime.backend === 'webgpu' || runtime.backend === 'wasm')
    ) {
      const runtimeSpace = createLocalEmbeddingSpaceIdentity({
        backend: runtime.backend,
      });
      if (currentSpace && !areEmbeddingSpacesCompatible(currentSpace, runtimeSpace)) {
        // Backend changed (e.g. WebGPU <-> WASM): never mix spaces
        this.cancelActiveJobInternal();
        this.clearDiscoverSessionVectorsInternal(this.state.discoverSessionContext);
        return this.reconcileWithCanonical();
      }
    }
    if (runtime.status === 'unloaded' || runtime.status === 'disposed') {
      if (this.activeAbortController) {
        this.cancelActiveJob();
      }
    }
    return this.state;
  }

  private async handleExternalInvalidation(): Promise<void> {
    this.cancelActiveJobInternal();
    await this.reconcileWithCanonical();
  }

  /**
   * Subscribes to Discover document/run/policy/language lifecycle.
   * Any change or clear immediately cancels active session jobs and discards
   * ALL temporary `candidate-group` vectors from RAM.
   */
  public syncDiscoverSessionContext(
    context: DiscoverSessionIndexContext | null,
  ): SemanticIndexState {
    if (sameDiscoverSessionContext(this.state.discoverSessionContext, context)) {
      return this.state;
    }
    this.clearDiscoverSessionVectorsInternal(context);
    return this.state;
  }

  private async readAuthoritativeCanonicalInventory(
    signal?: AbortSignal,
  ): Promise<
    | { readonly ok: true; readonly inventory: CanonicalInventorySnapshot }
    | { readonly ok: false; readonly errorMessage: string }
  > {
    let lexicon: LibrarySnapshot;
    let phrasebank: PhrasebankWorkspaceRecord | null;
    try {
      [lexicon, phrasebank] = await Promise.all([
        this.deps.readCanonicalLexicon(),
        this.deps.readCanonicalPhrasebank(),
      ]);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Canonical storage read failed.';
      return {
        ok: false,
        errorMessage: `Canonical read failed closed (refusing stale derived cache): ${msg}`,
      };
    }

    const conceptCandidates = buildRetrievalCandidatesFromLibrarySnapshot(lexicon, {
      includeArchived: false,
      mode: 'concept',
    });
    const expressionCandidates = buildRetrievalCandidatesFromLibrarySnapshot(
      lexicon,
      {
        includeArchived: false,
        mode: 'expression',
      },
    );
    const phrasebankCandidates = phrasebank
      ? buildRetrievalCandidatesFromPhrasebankRecord(phrasebank, {
          includeArchived: false,
          includeRules: true,
        })
      : [];

    const candidates: RetrievalCandidateRecord[] = [
      ...conceptCandidates,
      ...expressionCandidates,
      ...phrasebankCandidates,
    ];

    const install = this.deps.getInstallState();
    const inputs = await buildStructuredEmbeddingInputsFromCandidates(
      candidates,
      {
        sourceKind: resolveInstallSourceKindForFreshness(install),
        sourceGeneration: install.sourceGeneration,
      },
      {
        taskProfile: 'retrieval-document',
        chunkSize: 64,
        signal,
        yieldBetweenChunks: this.yieldFn,
      },
    );

    const inputByRecordKey = new Map<string, StructuredEmbeddingInputItem>();
    const candidateByRecordKey = new Map<string, RetrievalCandidateRecord>();
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i]!;
      const inp = inputs[i]!;
      inputByRecordKey.set(c.recordKey, inp);
      candidateByRecordKey.set(c.recordKey, c);
    }

    return {
      ok: true,
      inventory: {
        lexicon,
        phrasebank,
        candidates,
        inputs,
        inputByRecordKey,
        candidateByRecordKey,
      },
    };
  }

  private resolveTargetSpace(
    persistedRows: readonly DecodedDerivedVectorRow[],
  ): {
    readonly space: LocalEmbeddingSpaceIdentity | null;
    readonly conflictingSpaceCount: number;
  } {
    const runtime = this.deps.getRuntimeState();
    if (
      runtime.status === 'ready' &&
      (runtime.backend === 'webgpu' || runtime.backend === 'wasm')
    ) {
      return {
        space: createLocalEmbeddingSpaceIdentity({ backend: runtime.backend }),
        conflictingSpaceCount: 0,
      };
    }

    // Runtime unloaded: reuse persisted rows ONLY if they belong to one unambiguous space.
    const uniqueSpaces = new Map<string, LocalEmbeddingSpaceIdentity>();
    for (const decoded of persistedRows) {
      uniqueSpaces.set(decoded.row.spaceKey, decoded.row.scope.space);
    }
    if (uniqueSpaces.size === 1) {
      return {
        space: Array.from(uniqueSpaces.values())[0]!,
        conflictingSpaceCount: 0,
      };
    }
    if (uniqueSpaces.size > 1) {
      return {
        space: null,
        conflictingSpaceCount: persistedRows.length,
      };
    }
    return { space: null, conflictingSpaceCount: 0 };
  }

  /**
   * Authoritatively reconciles RAM index and optional persistent derived cache
   * against live canonical Lexicon and Phrasebank records.
   * - Never invokes model inference.
   * - Fails closed on canonical read error (never treats read error as empty).
   * - Physically deletes orphaned/deleted/merged/archived/cross-generation rows.
   * - Reuses unchanged content-digest rows across same-generation revision bumps
   *   and page reloads with zero recomputation.
   */
  public async reconcileWithCanonical(): Promise<SemanticIndexState> {
    const myEpoch = ++this.jobEpoch;
    this.recomputeStateAndEmit({
      status: 'reconciling',
      errorCode: null,
      errorMessage: null,
    });

    const canonicalRes = await this.readAuthoritativeCanonicalInventory();
    if (myEpoch !== this.jobEpoch) {
      return this.state;
    }
    if (!canonicalRes.ok) {
      this.removeDurableRecordsFromRamIndex();
      this.clearDurableCollectionMaps();
      this.lastPhrasebankSnapshotDigest = null;
      return this.recomputeStateAndEmit(
        {
          status: 'error',
          errorCode: 'CANONICAL_READ_FAILED',
          errorMessage: canonicalRes.errorMessage,
          lastReconciledIso: null,
          lastLibraryGeneration: null,
          lastLibraryRevision: null,
          lastPhrasebankGeneration: null,
          lastPhrasebankRevision: null,
        },
        true,
      );
    }

    const { inventory } = canonicalRes;
    let persistedRows: readonly DecodedDerivedVectorRow[] = [];
    let corruptedStorageKeys: readonly string[] = [];
    let corruptedRowCount = 0;
    let cacheEpoch = this.state.cacheEpoch;
    let persistenceEnabled = this.state.persistenceEnabled;
    let storageSupported = this.deps.derivedStore.isSupported();
    let storageError: string | null = null;

    if (storageSupported) {
      const storeRead = await this.deps.derivedStore.readAllValidatedRows();
      if (myEpoch !== this.jobEpoch) {
        return this.state;
      }
      if (!storeRead.ok) {
        storageSupported = storeRead.errorCode !== 'STORAGE_UNSUPPORTED';
        storageError = storeRead.errorMessage;
      } else {
        persistenceEnabled = storeRead.meta.persistenceEnabled;
        cacheEpoch = storeRead.meta.cacheEpoch;
        if (persistenceEnabled) {
          persistedRows = storeRead.validRows;
          corruptedStorageKeys = storeRead.corruptedStorageKeys;
          corruptedRowCount = storeRead.corruptedRowCount;
        }
      }
    }

    // Collect currently valid RAM records if persistence is disabled so in-session
    // RAM vectors are also reconciled on canonical mutation!
    const ramRecordsSnapshot: ValidatedEmbeddingRecord[] = [];
    if (!persistenceEnabled) {
      for (const scope of this.index.getPartitionScopes()) {
        for (const rec of this.index.getRecordsByScope(scope)) {
          if (isDurableSemanticRecordKind(rec.kind)) {
            ramRecordsSnapshot.push(rec);
          }
        }
      }
    }

    const targetSpaceRes = this.resolveTargetSpace(persistedRows);
    let activeSpace = targetSpaceRes.space;
    if (!activeSpace && !persistenceEnabled && ramRecordsSnapshot.length > 0) {
      const ramSpaces = new Map<string, LocalEmbeddingSpaceIdentity>();
      for (const r of ramRecordsSnapshot) {
        ramSpaces.set(formatEmbeddingSpaceKey(r.scope.space), r.scope.space);
      }
      if (ramSpaces.size === 1) {
        activeSpace = Array.from(ramSpaces.values())[0]!;
      }
    }

    const activeDocumentScope = activeSpace
      ? createLocalEmbeddingScopeKey({
          space: activeSpace,
          taskProfile: 'retrieval-document',
        })
      : null;
    const activeStsScope = activeSpace
      ? createLocalEmbeddingScopeKey({
          space: activeSpace,
          taskProfile: 'sts-similarity',
        })
      : null;

    // Build STS content digests for active concepts only when STS rows exist
    const hasStsRows =
      persistedRows.some((r) => r.row.taskProfile === 'sts-similarity') ||
      ramRecordsSnapshot.some((r) => r.scope.taskProfile === 'sts-similarity');
    const stsDigestByConceptId = new Map<string, string>();
    if (hasStsRows) {
      const conceptCandidates = inventory.candidates.filter(
        (c) => c.kind === 'lexicon-concept',
      );
      const install = this.deps.getInstallState();
      const stsInputs = await buildStructuredEmbeddingInputsFromCandidates(
        conceptCandidates,
        {
          sourceKind: resolveInstallSourceKindForFreshness(install),
          sourceGeneration: install.sourceGeneration,
        },
        {
          taskProfile: 'sts-similarity',
          chunkSize: 64,
          yieldBetweenChunks: this.yieldFn,
        },
      );
      for (const inp of stsInputs) {
        stsDigestByConceptId.set(inp.itemId, inp.contentDigest);
      }
      if (myEpoch !== this.jobEpoch) {
        return this.state;
      }
    }

    // Reset RAM durable partitions cleanly before rehydrating ONLY verified valid rows
    this.removeDurableRecordsFromRamIndex();
    this.clearDurableCollectionMaps();

    for (const inp of inventory.inputs) {
      const recKey = formatEmbeddingRecordKey(inp.kind, inp.itemId);
      const cand = inventory.candidateByRecordKey.get(recKey)!;
      this.durableInputCache.set(recKey, inp);
      this.durableCandidateCache.set(recKey, cand);
      const colKey = mapKindToCollectionKey(inp.kind as DurableSemanticRecordKind);
      if (inp.oversizedReason) {
        this.collectionItemStates[colKey].set(recKey, {
          state: 'skipped',
          reason: inp.oversizedReason,
        });
      } else {
        this.collectionItemStates[colKey].set(recKey, { state: 'pending' });
      }
    }

    const keysToDelete = new Set<string>(corruptedStorageKeys);
    const recordsToHydrateInRam: ValidatedEmbeddingRecord[] = [];
    let incompatibleRowsCleared = targetSpaceRes.conflictingSpaceCount;
    let orphanedRowsDeleted = 0;
    let stsReusedCount = 0;

    const validateAndRehydrateRow = (params: {
      readonly storageKey: string | null;
      readonly recordKey: string;
      readonly kind: DurableSemanticRecordKind;
      readonly itemId: string;
      readonly scope: EmbeddingIndexScopeKey;
      readonly contentDigest: string;
      readonly inputSerializationVersion: string;
      readonly collectionGeneration: string;
      readonly collectionWorkspaceId?: string;
      readonly vector: Float32Array;
      readonly sourceKind: 'local-directory' | 'browser-cache';
      readonly sourceGeneration: number;
      readonly computedAtIso: string;
    }) => {
      if (
        !activeSpace ||
        !areEmbeddingSpacesCompatible(params.scope.space, activeSpace) ||
        params.inputSerializationVersion !==
          LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION
      ) {
        incompatibleRowsCleared++;
        if (params.storageKey) keysToDelete.add(params.storageKey);
        return;
      }

      const liveCandidate = inventory.candidateByRecordKey.get(params.recordKey);
      const liveDocInput = inventory.inputByRecordKey.get(params.recordKey);
      if (!liveCandidate || !liveDocInput) {
        orphanedRowsDeleted++;
        if (params.storageKey) keysToDelete.add(params.storageKey);
        return;
      }

      // Check authoritative generation identity!
      const collection = resolveCollectionKindForRecord(params.kind);
      if (collection === 'lexicon') {
        if (params.collectionGeneration !== inventory.lexicon.libraryGeneration) {
          orphanedRowsDeleted++;
          if (params.storageKey) keysToDelete.add(params.storageKey);
          return;
        }
      } else {
        const pb = inventory.phrasebank;
        if (
          !pb ||
          params.collectionGeneration !== pb.workspaceGeneration ||
          params.collectionWorkspaceId !== pb.workspaceId
        ) {
          orphanedRowsDeleted++;
          if (params.storageKey) keysToDelete.add(params.storageKey);
          return;
        }
      }

      if (params.scope.taskProfile === 'retrieval-document') {
        if (params.contentDigest !== liveDocInput.contentDigest) {
          orphanedRowsDeleted++;
          if (params.storageKey) keysToDelete.add(params.storageKey);
          return;
        }
        const hydrated: ValidatedEmbeddingRecord = {
          recordKey: params.recordKey,
          itemId: params.itemId,
          kind: params.kind,
          surface: liveCandidate.primarySurface,
          language: liveCandidate.language,
          conceptId: liveCandidate.conceptId,
          title: liveDocInput.renderedTitle ?? liveDocInput.title ?? null,
          contentDigest: liveDocInput.contentDigest,
          inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          vector: params.vector,
          scope: params.scope,
          freshness: {
            sourceKind: params.sourceKind,
            sourceGeneration: params.sourceGeneration,
            libraryGeneration:
              collection === 'lexicon'
                ? inventory.lexicon.libraryGeneration
                : undefined,
            libraryRevision:
              collection === 'lexicon'
                ? inventory.lexicon.libraryRevision
                : undefined,
            phrasebankWorkspaceId:
              collection === 'phrasebank'
                ? inventory.phrasebank?.workspaceId
                : undefined,
            phrasebankWorkspaceGeneration:
              collection === 'phrasebank'
                ? inventory.phrasebank?.workspaceGeneration
                : undefined,
            phrasebankRevision:
              collection === 'phrasebank'
                ? inventory.phrasebank?.workspaceRevision
                : undefined,
            phrasebankSnapshotDigest:
              collection === 'phrasebank'
                ? inventory.phrasebank?.snapshotDigest
                : undefined,
          },
          computedAtIso: params.computedAtIso,
        };
        recordsToHydrateInRam.push(hydrated);
        const colKey = mapKindToCollectionKey(params.kind);
        this.collectionItemStates[colKey].set(params.recordKey, {
          state: 'reused',
        });
      } else if (
        params.scope.taskProfile === 'sts-similarity' &&
        params.kind === 'lexicon-concept'
      ) {
        const expectedStsDigest = stsDigestByConceptId.get(params.itemId);
        if (!expectedStsDigest || params.contentDigest !== expectedStsDigest) {
          orphanedRowsDeleted++;
          if (params.storageKey) keysToDelete.add(params.storageKey);
          return;
        }
        const hydratedSts: ValidatedEmbeddingRecord = {
          recordKey: params.recordKey,
          itemId: params.itemId,
          kind: params.kind,
          surface: liveCandidate.primarySurface,
          language: liveCandidate.language,
          conceptId: liveCandidate.conceptId,
          title: null,
          contentDigest: expectedStsDigest,
          inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          vector: params.vector,
          scope: params.scope,
          freshness: {
            sourceKind: params.sourceKind,
            sourceGeneration: params.sourceGeneration,
            libraryGeneration: inventory.lexicon.libraryGeneration,
            libraryRevision: inventory.lexicon.libraryRevision,
          },
          computedAtIso: params.computedAtIso,
        };
        recordsToHydrateInRam.push(hydratedSts);
        stsReusedCount++;
      } else {
        if (params.storageKey) keysToDelete.add(params.storageKey);
      }
    };

    if (persistenceEnabled) {
      for (const decoded of persistedRows) {
        validateAndRehydrateRow({
          storageKey: decoded.row.storageKey,
          recordKey: decoded.row.recordKey,
          kind: decoded.row.kind,
          itemId: decoded.row.itemId,
          scope: decoded.row.scope,
          contentDigest: decoded.row.contentDigest,
          inputSerializationVersion: decoded.row.inputSerializationVersion,
          collectionGeneration: decoded.row.collectionGeneration,
          collectionWorkspaceId: decoded.row.collectionWorkspaceId,
          vector: decoded.vector,
          sourceKind: decoded.row.sourceKind,
          sourceGeneration: decoded.row.sourceGeneration,
          computedAtIso: decoded.row.computedAtIso,
        });
      }
    } else {
      for (const ramRec of ramRecordsSnapshot) {
        if (!isDurableSemanticRecordKind(ramRec.kind)) continue;
        const col = resolveCollectionKindForRecord(ramRec.kind);
        validateAndRehydrateRow({
          storageKey: null,
          recordKey: ramRec.recordKey,
          kind: ramRec.kind,
          itemId: ramRec.itemId,
          scope: ramRec.scope,
          contentDigest: ramRec.contentDigest,
          inputSerializationVersion:
            ramRec.inputSerializationVersion ??
            LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
          collectionGeneration:
            col === 'lexicon'
              ? (ramRec.freshness.libraryGeneration ?? '')
              : (ramRec.freshness.phrasebankWorkspaceGeneration ?? ''),
          collectionWorkspaceId: ramRec.freshness.phrasebankWorkspaceId,
          vector: ramRec.vector,
          sourceKind: ramRec.freshness.sourceKind,
          sourceGeneration: ramRec.freshness.sourceGeneration,
          computedAtIso: ramRec.computedAtIso,
        });
      }
    }

    if (recordsToHydrateInRam.length > 0) {
      this.index.ingestValidatedRecords(recordsToHydrateInRam);
    }

    // Atomically delete orphaned/corrupted/incompatible rows & update collection watermarks in meta,
    // fenced by pre-commit canonical revision verification and store-level epoch + monotonic revision checks.
    if (persistenceEnabled && storageSupported && !storageError) {
      let canonicalDriftedBeforeCommit = false;
      if (this.deps.readCanonicalRevisions) {
        try {
          const liveRevs = await this.deps.readCanonicalRevisions();
          if (myEpoch !== this.jobEpoch) {
            return this.state;
          }
          const expectedPbDigest = inventory.phrasebank?.snapshotDigest ?? null;
          const pbDigestDrifted =
            liveRevs.workspaceSnapshotDigest !== undefined &&
            liveRevs.workspaceSnapshotDigest !== expectedPbDigest;
          canonicalDriftedBeforeCommit =
            liveRevs.libraryGeneration !== inventory.lexicon.libraryGeneration ||
            liveRevs.libraryRevision !== inventory.lexicon.libraryRevision ||
            liveRevs.workspaceGeneration !== (inventory.phrasebank?.workspaceGeneration ?? null) ||
            liveRevs.workspaceRevision !== (inventory.phrasebank?.workspaceRevision ?? null) ||
            pbDigestDrifted;
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Canonical header verification failed.';
          this.removeDurableRecordsFromRamIndex();
          this.clearDurableCollectionMaps();
          this.lastPhrasebankSnapshotDigest = null;
          return this.recomputeStateAndEmit(
            {
              status: 'error',
              errorCode: 'CANONICAL_READ_FAILED',
              errorMessage: `Canonical verification failed before derived commit: ${msg}`,
              lastReconciledIso: null,
              lastLibraryGeneration: null,
              lastLibraryRevision: null,
              lastPhrasebankGeneration: null,
              lastPhrasebankRevision: null,
            },
            true,
          );
        }
      }

      if (!canonicalDriftedBeforeCommit) {
        const metaRes = await this.deps.derivedStore.updateCollectionMeta(
          {
            lexiconGeneration: inventory.lexicon.libraryGeneration,
            lexiconRevision: inventory.lexicon.libraryRevision,
            phrasebankWorkspaceId: inventory.phrasebank?.workspaceId ?? null,
            phrasebankGeneration: inventory.phrasebank?.workspaceGeneration ?? null,
            phrasebankRevision: inventory.phrasebank?.workspaceRevision ?? null,
            phrasebankSnapshotDigest: inventory.phrasebank?.snapshotDigest ?? null,
          },
          cacheEpoch,
          this.nowIso(),
          keysToDelete.size > 0
            ? { deleteStorageKeys: Array.from(keysToDelete) }
            : undefined,
        );
        if (myEpoch !== this.jobEpoch) {
          return this.state;
        }
        if (
          !metaRes.ok &&
          metaRes.errorCode !== 'EPOCH_CONFLICT' &&
          metaRes.errorCode !== 'STALE_REVISION'
        ) {
          storageError = metaRes.errorMessage;
        }
      }
    }

    this.lastPhrasebankSnapshotDigest = inventory.phrasebank?.snapshotDigest ?? null;

    const totals = sumCollectionCounts([
      buildCollectionCountsFromMap(this.collectionItemStates.lexiconConcepts),
      buildCollectionCountsFromMap(this.collectionItemStates.lexiconExpressions),
      buildCollectionCountsFromMap(this.collectionItemStates.phrasebankEntries),
      buildCollectionCountsFromMap(this.collectionItemStates.phrasebankRules),
    ]);

    let nextStatus: SemanticIndexStatus = 'disabled';
    if (totals.eligible === 0) {
      nextStatus = persistenceEnabled || activeSpace ? 'ready' : 'disabled';
    } else if (totals.indexed === totals.eligible) {
      nextStatus = 'ready';
    } else if (totals.indexed > 0) {
      nextStatus = 'partial';
    } else {
      nextStatus = persistenceEnabled ? 'partial' : 'disabled';
    }

    return this.recomputeStateAndEmit(
      {
        status: nextStatus,
        persistenceEnabled,
        storageSupported,
        storageError,
        cacheEpoch,
        activeSpace,
        activeDocumentScope,
        activeStsScope: stsReusedCount > 0 ? activeStsScope : null,
        activeJobTaskProfile: null,
        stsSummary: {
          scopedConceptCount: stsReusedCount,
          indexedCount: stsReusedCount,
          reusedCount: stsReusedCount,
          pendingCount: 0,
          runningCount: 0,
          skippedCount: 0,
          failedCount: 0,
          scope: stsReusedCount > 0 ? activeStsScope : null,
        },
        lastReconciledIso: this.nowIso(),
        lastLibraryGeneration: inventory.lexicon.libraryGeneration,
        lastLibraryRevision: inventory.lexicon.libraryRevision,
        lastPhrasebankGeneration:
          inventory.phrasebank?.workspaceGeneration ?? null,
        lastPhrasebankRevision:
          inventory.phrasebank?.workspaceRevision ?? null,
        corruptedRowsQuarantined: corruptedRowCount,
        incompatibleRowsCleared,
        orphanedRowsDeleted,
        errorCode: null,
        errorMessage: null,
      },
      true,
    );
  }

  /**
   * Explicitly builds or incrementally updates the full durable inventory
   * (`lexicon-concept`, `lexicon-expression`, `phrasebank-entry`, `phrasebank-rule`)
   * across bounded token-safe batches using the already-ready local runtime.
   * Reuses all valid unchanged vectors without recomputation.
   */
  public async buildOrUpdateDurableIndex(options?: {
    readonly retryFailedOnly?: boolean;
  }): Promise<SemanticIndexState> {
    if (this.activeJobPromise) {
      return this.state;
    }

    const runtime = this.deps.getRuntimeState();
    if (
      runtime.status !== 'ready' ||
      (runtime.backend !== 'webgpu' && runtime.backend !== 'wasm')
    ) {
      return this.recomputeStateAndEmit({
        status:
          this.state.durableTotals.indexed > 0 ? 'partial' : 'disabled',
        errorCode: 'RUNTIME_NOT_READY',
        errorMessage:
          'Load the local EmbeddingGemma 2 runtime before building or updating the semantic index. Lexical retrieval remains active.',
      });
    }

    const jobPromise = this.runDurableIndexJob(
      runtime.backend,
      options?.retryFailedOnly ?? false,
    );
    this.activeJobPromise = jobPromise;
    try {
      await jobPromise;
    } finally {
      if (this.activeJobPromise === jobPromise) {
        this.activeJobPromise = null;
      }
    }
    return this.state;
  }

  private async runDurableIndexJob(
    backend: 'webgpu' | 'wasm',
    retryFailedOnly: boolean,
  ): Promise<void> {
    // Reconcile first so we only compute genuinely missing/changed items
    const reconciled = await this.reconcileWithCanonical();
    if (reconciled.status === 'error') {
      return;
    }

    const myJobEpoch = ++this.jobEpoch;
    const abortController = new AbortController();
    this.activeAbortController = abortController;

    const startInstall = this.deps.getInstallState();
    const startSourceGeneration = startInstall.sourceGeneration;
    const startSourceKind = resolveInstallSourceKindForFreshness(startInstall);
    const startCacheEpoch = this.state.cacheEpoch;
    const startLibGen = this.state.lastLibraryGeneration;
    const startLibRev = this.state.lastLibraryRevision;
    const startPbGen = this.state.lastPhrasebankGeneration;
    const startPbRev = this.state.lastPhrasebankRevision;
    const startPbDigest = this.lastPhrasebankSnapshotDigest;

    const targetSpace = createLocalEmbeddingSpaceIdentity({ backend });
    const docScope = createLocalEmbeddingScopeKey({
      space: targetSpace,
      taskProfile: 'retrieval-document',
    });

    // Collect ordered pending/failed/cancelled items across ALL collections (no first-N cap)
    const queue: StructuredEmbeddingInputItem[] = [];
    for (const [recKey, inp] of this.durableInputCache.entries()) {
      const colKey = mapKindToCollectionKey(inp.kind as DurableSemanticRecordKind);
      const st = this.collectionItemStates[colKey].get(recKey);
      if (!st) continue;
      if (st.state === 'reused' || st.state === 'newly-indexed' || st.state === 'skipped') {
        continue;
      }
      if (
        retryFailedOnly &&
        st.state !== 'failed' &&
        st.state !== 'cancelled' &&
        st.state !== 'pending'
      ) {
        continue;
      }
      queue.push(inp);
    }

    if (queue.length === 0) {
      this.recomputeStateAndEmit({
        status: 'ready',
        activeSpace: targetSpace,
        activeDocumentScope: docScope,
        activeJobTaskProfile: null,
      });
      return;
    }

    this.recomputeStateAndEmit({
      status: 'building',
      activeSpace: targetSpace,
      activeDocumentScope: docScope,
      activeJobTaskProfile: 'retrieval-document',
      errorCode: null,
      errorMessage: null,
    });

    let cursor = 0;
    let totalVectorsSoFar = this.index.getRecordCount(docScope);
    let storageError: string | null = this.state.storageError;
    let storageErrorCode: string | null = null;
    let hitQuotaOrBudget = false;
    let abortedOrStale = false;

    while (cursor < queue.length) {
      if (
        abortController.signal.aborted ||
        myJobEpoch !== this.jobEpoch ||
        this.disposed
      ) {
        abortedOrStale = true;
        break;
      }

      // Enforce explicit total vector resource budget (never silently truncate)
      const remainingBudget = this.maxTotalVectorsBudget - totalVectorsSoFar;
      if (remainingBudget <= 0) {
        hitQuotaOrBudget = true;
        for (let k = cursor; k < queue.length; k++) {
          const item = queue[k]!;
          const recKey = formatEmbeddingRecordKey(item.kind, item.itemId);
          const colKey = mapKindToCollectionKey(item.kind as DurableSemanticRecordKind);
          this.collectionItemStates[colKey].set(recKey, {
            state: 'skipped',
            reason: 'resource-budget-exhausted',
          });
        }
        break;
      }

      // Build bounded token/char-safe batch <= batchSize <= 64
      const batchItems: StructuredEmbeddingInputItem[] = [];
      let batchChars = 0;
      while (
        cursor < queue.length &&
        batchItems.length < Math.min(this.batchSize, remainingBudget)
      ) {
        const nextItem = queue[cursor]!;
        const textLen = (nextItem.renderedText ?? nextItem.surface).length;
        if (batchItems.length > 0 && batchChars + textLen > this.maxBatchRenderedChars) {
          break;
        }
        batchItems.push({
          ...nextItem,
          freshness: {
            ...nextItem.freshness,
            sourceKind: startSourceKind,
            sourceGeneration: startSourceGeneration,
          },
        });
        batchChars += textLen;
        cursor++;
      }

      for (const item of batchItems) {
        const recKey = formatEmbeddingRecordKey(item.kind, item.itemId);
        const colKey = mapKindToCollectionKey(item.kind as DurableSemanticRecordKind);
        this.collectionItemStates[colKey].set(recKey, { state: 'running' });
      }
      this.recomputeStateAndEmit({ status: 'building' });

      const runtimeInputs: LocalEmbeddingInput[] = batchItems.map((item) => ({
        text: item.renderedText ?? item.surface,
        title: item.renderedTitle ?? item.title ?? null,
      }));

      let batchResult: LocalEmbeddingBatchResult;
      try {
        batchResult = await this.deps.embedTextBatch(
          runtimeInputs,
          'retrieval-document',
          abortController.signal,
        );
      } catch (err) {
        if (isAbortError(err) || abortController.signal.aborted || myJobEpoch !== this.jobEpoch) {
          abortedOrStale = true;
          for (const item of batchItems) {
            const recKey = formatEmbeddingRecordKey(item.kind, item.itemId);
            const colKey = mapKindToCollectionKey(item.kind as DurableSemanticRecordKind);
            this.collectionItemStates[colKey].set(recKey, { state: 'cancelled' });
          }
          break;
        }
        const reason =
          err instanceof Error ? err.message : 'Local embedding batch failed.';
        for (const item of batchItems) {
          const recKey = formatEmbeddingRecordKey(item.kind, item.itemId);
          const colKey = mapKindToCollectionKey(item.kind as DurableSemanticRecordKind);
          this.collectionItemStates[colKey].set(recKey, { state: 'failed', reason });
        }
        this.recomputeStateAndEmit({
          errorCode: 'EMBEDDING_BATCH_FAILED',
          errorMessage: reason,
        });
        await this.yieldFn();
        continue;
      }

      // Stale epoch / sourceGeneration / canonical-change check AFTER await!
      if (
        abortController.signal.aborted ||
        myJobEpoch !== this.jobEpoch ||
        this.disposed
      ) {
        abortedOrStale = true;
        break;
      }

      const liveInstall = this.deps.getInstallState();
      const liveRuntime = this.deps.getRuntimeState();
      if (
        liveInstall.sourceGeneration !== startSourceGeneration ||
        liveRuntime.status !== 'ready' ||
        liveRuntime.backend !== backend
      ) {
        abortedOrStale = true;
        for (const item of batchItems) {
          const recKey = formatEmbeddingRecordKey(item.kind, item.itemId);
          const colKey = mapKindToCollectionKey(item.kind as DurableSemanticRecordKind);
          this.collectionItemStates[colKey].set(recKey, { state: 'cancelled' });
        }
        this.recomputeStateAndEmit({
          status: 'cancelled',
          activeJobTaskProfile: null,
          errorCode: 'STALE_SOURCE_GENERATION',
          errorMessage:
            'Local model source or backend changed mid-job; stale batch discarded safely.',
        });
        return;
      }

      // Re-verify canonical generation/revision before committing batch!
      try {
        let canonicalDrifted: boolean;
        if (this.deps.readCanonicalRevisions) {
          const liveRevs = await this.deps.readCanonicalRevisions();
          const pbDigestDrifted =
            liveRevs.workspaceSnapshotDigest !== undefined &&
            liveRevs.workspaceSnapshotDigest !== startPbDigest;
          canonicalDrifted =
            liveRevs.libraryGeneration !== startLibGen ||
            liveRevs.libraryRevision !== startLibRev ||
            liveRevs.workspaceGeneration !== startPbGen ||
            liveRevs.workspaceRevision !== startPbRev ||
            pbDigestDrifted;
        } else {
          const [liveLex, livePb] = await Promise.all([
            this.deps.readCanonicalLexicon(),
            this.deps.readCanonicalPhrasebank(),
          ]);
          canonicalDrifted =
            liveLex.libraryGeneration !== startLibGen ||
            liveLex.libraryRevision !== startLibRev ||
            (livePb?.workspaceGeneration ?? null) !== startPbGen ||
            (livePb?.workspaceRevision ?? null) !== startPbRev ||
            (livePb?.snapshotDigest ?? null) !== startPbDigest;
        }
        if (canonicalDrifted) {
          abortedOrStale = true;
          this.activeAbortController = null;
          await this.reconcileWithCanonical();
          return;
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Canonical verification failed.';
        this.activeAbortController = null;
        this.recomputeStateAndEmit({
          status: 'error',
          activeJobTaskProfile: null,
          errorCode: 'CANONICAL_READ_FAILED',
          errorMessage: `Canonical verification failed before batch commit: ${msg}`,
        });
        return;
      }

      let converted: {
        readonly scope: EmbeddingIndexScopeKey;
        readonly records: readonly ValidatedEmbeddingRecord[];
      };
      try {
        converted = convertLocalBatchResultToValidatedRecords({
          items: batchItems,
          batchResult,
          expectedTaskProfile: 'retrieval-document',
          expectedSourceGeneration: startSourceGeneration,
          computedAtIso: this.nowIso(),
        });
      } catch (err) {
        const reason =
          err instanceof Error ? err.message : 'Batch validation rejected.';
        for (const item of batchItems) {
          const recKey = formatEmbeddingRecordKey(item.kind, item.itemId);
          const colKey = mapKindToCollectionKey(item.kind as DurableSemanticRecordKind);
          this.collectionItemStates[colKey].set(recKey, { state: 'failed', reason });
        }
        this.recomputeStateAndEmit({
          errorCode:
            err instanceof SemanticEmbeddingContractError
              ? err.errorCode
              : 'BATCH_VALIDATION_FAILED',
          errorMessage: reason,
        });
        await this.yieldFn();
        continue;
      }

      // Persist bounded batch ONLY when opt-in persistence is enabled and epoch matches
      if (this.state.persistenceEnabled && this.deps.derivedStore.isSupported()) {
        const writeRes = await this.deps.derivedStore.putValidatedRecords(
          converted.records,
          startCacheEpoch,
        );
        if (!writeRes.ok) {
          if (writeRes.errorCode === 'EPOCH_CONFLICT') {
            // Concurrent clear/disable won — discard stale batch completely!
            abortedOrStale = true;
            this.activeAbortController = null;
            return;
          }
          // Quota or storage error: keep RAM vectors usable for current session,
          // mark honest storage error without touching canonical stores!
          storageError = writeRes.errorMessage;
          storageErrorCode = writeRes.errorCode;
          hitQuotaOrBudget = true;
        }
      }

      // Re-check epoch one final time after persistence await before mutating RAM
      if (
        abortController.signal.aborted ||
        myJobEpoch !== this.jobEpoch ||
        this.disposed
      ) {
        abortedOrStale = true;
        break;
      }

      this.index.ingestValidatedRecords(converted.records, {
        expectedScope: docScope,
      });
      totalVectorsSoFar = this.index.getRecordCount(docScope);

      for (const rec of converted.records) {
        const colKey = mapKindToCollectionKey(rec.kind as DurableSemanticRecordKind);
        this.collectionItemStates[colKey].set(rec.recordKey, {
          state: 'newly-indexed',
        });
      }

      this.recomputeStateAndEmit(
        {
          status: 'building',
          storageError,
        },
        true,
      );

      if (cursor < queue.length) {
        await this.yieldFn();
      }
    }

    if (this.activeAbortController === abortController) {
      this.activeAbortController = null;
    }

    if (abortedOrStale) {
      for (let k = cursor; k < queue.length; k++) {
        const item = queue[k]!;
        const recKey = formatEmbeddingRecordKey(item.kind, item.itemId);
        const colKey = mapKindToCollectionKey(item.kind as DurableSemanticRecordKind);
        const cur = this.collectionItemStates[colKey].get(recKey);
        if (cur && (cur.state === 'pending' || cur.state === 'running')) {
          this.collectionItemStates[colKey].set(recKey, { state: 'cancelled' });
        }
      }
      this.recomputeStateAndEmit({
        status: 'cancelled',
        activeJobTaskProfile: null,
        storageError,
      });
      return;
    }

    const totals = sumCollectionCounts([
      buildCollectionCountsFromMap(this.collectionItemStates.lexiconConcepts),
      buildCollectionCountsFromMap(this.collectionItemStates.lexiconExpressions),
      buildCollectionCountsFromMap(this.collectionItemStates.phrasebankEntries),
      buildCollectionCountsFromMap(this.collectionItemStates.phrasebankRules),
    ]);

    const finalStatus: SemanticIndexStatus =
      totals.failed === 0 &&
      totals.pending === 0 &&
      totals.cancelled === 0 &&
      totals.skipped === 0 &&
      !hitQuotaOrBudget
        ? 'ready'
        : 'partial';

    this.recomputeStateAndEmit({
      status: finalStatus,
      activeJobTaskProfile: null,
      storageError,
      ...(storageErrorCode
        ? { errorCode: storageErrorCode, errorMessage: storageError }
        : {}),
    });
  }

  /**
   * Explicitly indexes ALL eligible current Discover review groups strictly in RAM
   * (`candidate-group` in `retrieval-document` partition).
   * NEVER writes a single candidate-group row to IndexedDB.
   */
  public async indexDiscoverSessionGroups(
    groups: readonly ReviewGroup[],
    context: DiscoverSessionIndexContext,
  ): Promise<SemanticIndexState> {
    const runtime = this.deps.getRuntimeState();
    if (
      runtime.status !== 'ready' ||
      (runtime.backend !== 'webgpu' && runtime.backend !== 'wasm')
    ) {
      return this.recomputeStateAndEmit({
        errorCode: 'RUNTIME_NOT_READY',
        errorMessage:
          'Load the local EmbeddingGemma 2 runtime before indexing active Discover groups locally.',
      });
    }

    // Cancel prior session job and clear stale groups if context changed
    if (!sameDiscoverSessionContext(this.state.discoverSessionContext, context)) {
      this.clearDiscoverSessionVectorsInternal(context);
    } else if (this.sessionAbortController) {
      this.sessionAbortController.abort();
      this.sessionAbortController = null;
    }

    const mySessionEpoch = ++this.sessionEpochCounter;
    const abortController = new AbortController();
    this.sessionAbortController = abortController;

    const install = this.deps.getInstallState();
    const startSourceGeneration = install.sourceGeneration;
    const startSourceKind = resolveInstallSourceKindForFreshness(install);
    const space = createLocalEmbeddingSpaceIdentity({ backend: runtime.backend });
    const docScope = createLocalEmbeddingScopeKey({
      space,
      taskProfile: 'retrieval-document',
    });

    const candidates = buildRetrievalCandidatesFromReviewGroups(groups, {
      language: context.language,
      sessionRunId: context.sessionRunId ?? undefined,
      sessionEpoch: context.sessionEpoch,
      sessionDocumentId: context.sessionDocumentId ?? undefined,
      sessionPolicyIdentity: context.sessionPolicyIdentity ?? undefined,
    });

    let inputs: StructuredEmbeddingInputItem[];
    try {
      inputs = await buildStructuredEmbeddingInputsFromCandidates(
        candidates,
        {
          sourceKind: startSourceKind,
          sourceGeneration: startSourceGeneration,
        },
        {
          taskProfile: 'retrieval-document',
          chunkSize: 64,
          signal: abortController.signal,
          yieldBetweenChunks: this.yieldFn,
        },
      );
    } catch (err) {
      if (isAbortError(err)) return this.state;
      throw err;
    }

    if (
      mySessionEpoch !== this.sessionEpochCounter ||
      abortController.signal.aborted
    ) {
      return this.state;
    }

    this.collectionItemStates.discoverGroups.clear();
    this.discoverGroupInputs.clear();
    const queue: StructuredEmbeddingInputItem[] = [];

    for (const inp of inputs) {
      const recKey = formatEmbeddingRecordKey('candidate-group', inp.itemId);
      this.discoverGroupInputs.set(recKey, inp);
      if (inp.oversizedReason) {
        this.collectionItemStates.discoverGroups.set(recKey, {
          state: 'skipped',
          reason: inp.oversizedReason,
        });
        continue;
      }
      const existing = this.index.getRecordByKey(docScope, recKey);
      if (existing && existing.contentDigest === inp.contentDigest) {
        this.collectionItemStates.discoverGroups.set(recKey, { state: 'reused' });
      } else {
        this.collectionItemStates.discoverGroups.set(recKey, { state: 'pending' });
        queue.push(inp);
      }
    }

    // Remove any stale candidate-group keys not in current run
    const liveKeys = new Set(this.discoverGroupInputs.keys());
    for (const existing of this.index.getRecordsByScope(docScope)) {
      if (existing.kind === 'candidate-group' && !liveKeys.has(existing.recordKey)) {
        this.index.removeRecord(docScope, 'candidate-group', existing.itemId);
      }
    }

    this.recomputeStateAndEmit(
      {
        discoverSessionContext: context,
        activeSpace: this.state.activeSpace ?? space,
        activeDocumentScope: this.state.activeDocumentScope ?? docScope,
      },
      true,
    );

    let cursor = 0;
    while (cursor < queue.length) {
      if (
        mySessionEpoch !== this.sessionEpochCounter ||
        abortController.signal.aborted
      ) {
        break;
      }

      const batchItems: StructuredEmbeddingInputItem[] = [];
      let batchChars = 0;
      while (cursor < queue.length && batchItems.length < this.batchSize) {
        const nextItem = queue[cursor]!;
        const len = (nextItem.renderedText ?? nextItem.surface).length;
        if (batchItems.length > 0 && batchChars + len > this.maxBatchRenderedChars) {
          break;
        }
        batchItems.push(nextItem);
        batchChars += len;
        cursor++;
      }

      for (const item of batchItems) {
        const recKey = formatEmbeddingRecordKey('candidate-group', item.itemId);
        this.collectionItemStates.discoverGroups.set(recKey, { state: 'running' });
      }
      this.recomputeStateAndEmit();

      try {
        const batchResult = await this.deps.embedTextBatch(
          batchItems.map((i) => ({
            text: i.renderedText ?? i.surface,
            title: i.renderedTitle ?? i.title ?? null,
          })),
          'retrieval-document',
          abortController.signal,
        );

        if (
          mySessionEpoch !== this.sessionEpochCounter ||
          abortController.signal.aborted ||
          this.deps.getInstallState().sourceGeneration !== startSourceGeneration
        ) {
          break;
        }

        const converted = convertLocalBatchResultToValidatedRecords({
          items: batchItems,
          batchResult,
          expectedTaskProfile: 'retrieval-document',
          expectedSourceGeneration: startSourceGeneration,
          computedAtIso: this.nowIso(),
        });

        // RAM ONLY — NEVER persisted to derivedStore!
        this.index.ingestValidatedRecords(converted.records, {
          expectedScope: docScope,
        });
        for (const rec of converted.records) {
          this.collectionItemStates.discoverGroups.set(rec.recordKey, {
            state: 'newly-indexed',
          });
        }
        this.recomputeStateAndEmit({}, true);
      } catch (err) {
        if (isAbortError(err) || mySessionEpoch !== this.sessionEpochCounter) {
          for (const item of batchItems) {
            const recKey = formatEmbeddingRecordKey('candidate-group', item.itemId);
            this.collectionItemStates.discoverGroups.set(recKey, {
              state: 'cancelled',
            });
          }
          break;
        }
        const reason = err instanceof Error ? err.message : 'Session batch failed.';
        for (const item of batchItems) {
          const recKey = formatEmbeddingRecordKey('candidate-group', item.itemId);
          this.collectionItemStates.discoverGroups.set(recKey, {
            state: 'failed',
            reason,
          });
        }
        this.recomputeStateAndEmit({ errorMessage: reason });
      }

      if (cursor < queue.length) {
        await this.yieldFn();
      }
    }

    if (this.sessionAbortController === abortController) {
      this.sessionAbortController = null;
    }
    return this.recomputeStateAndEmit({}, true);
  }

  /**
   * Explicitly generates bounded symmetric `sts-similarity` vectors for the
   * requested concept IDs (default capped at 80 for Concept Graph advisory).
   * Stored ONLY in the separate `sts-similarity` partition — never mixed with
   * `retrieval-document` vectors and never forcing a full-inventory second index.
   */
  public async buildBoundedStsVectorsForConcepts(options?: {
    readonly conceptIds?: readonly string[];
    readonly maxConcepts?: number;
  }): Promise<SemanticIndexState> {
    const runtime = this.deps.getRuntimeState();
    if (
      runtime.status !== 'ready' ||
      (runtime.backend !== 'webgpu' && runtime.backend !== 'wasm')
    ) {
      return this.recomputeStateAndEmit({
        errorCode: 'RUNTIME_NOT_READY',
        errorMessage:
          'Load the local EmbeddingGemma 2 runtime before generating bounded STS similarity vectors.',
      });
    }

    const canonicalRes = await this.readAuthoritativeCanonicalInventory();
    if (!canonicalRes.ok) {
      return this.recomputeStateAndEmit({
        status: 'error',
        errorCode: 'CANONICAL_READ_FAILED',
        errorMessage: canonicalRes.errorMessage,
      });
    }

    const maxConcepts = Math.max(
      1,
      Math.min(
        DEFAULT_MAX_CLUSTER_CONCEPTS_SCANNED,
        options?.maxConcepts ?? DEFAULT_MAX_CLUSTER_CONCEPTS_SCANNED,
      ),
    );
    const requestedSet =
      options?.conceptIds && options.conceptIds.length > 0
        ? new Set(options.conceptIds)
        : null;

    const conceptCandidates = canonicalRes.inventory.candidates
      .filter(
        (c) =>
          c.kind === 'lexicon-concept' &&
          (!requestedSet || requestedSet.has(c.itemId)),
      )
      .slice(0, maxConcepts);

    const install = this.deps.getInstallState();
    const startSourceGeneration = install.sourceGeneration;
    const startSourceKind = resolveInstallSourceKindForFreshness(install);
    const space = createLocalEmbeddingSpaceIdentity({ backend: runtime.backend });
    const stsScope = createLocalEmbeddingScopeKey({
      space,
      taskProfile: 'sts-similarity',
    });

    const stsInputs = await buildStructuredEmbeddingInputsFromCandidates(
      conceptCandidates,
      {
        sourceKind: startSourceKind,
        sourceGeneration: startSourceGeneration,
      },
      {
        taskProfile: 'sts-similarity',
        chunkSize: 64,
        yieldBetweenChunks: this.yieldFn,
      },
    );

    const pending: StructuredEmbeddingInputItem[] = [];
    let reusedCount = 0;
    let skippedCount = 0;
    for (const inp of stsInputs) {
      if (inp.oversizedReason) {
        skippedCount++;
        continue;
      }
      const recKey = formatEmbeddingRecordKey('lexicon-concept', inp.itemId);
      const existing = this.index.getRecordByKey(stsScope, recKey);
      if (existing && existing.contentDigest === inp.contentDigest) {
        reusedCount++;
      } else {
        pending.push(inp);
      }
    }

    let indexedCount = reusedCount;
    let failedCount = 0;
    const startCacheEpoch = this.state.cacheEpoch;

    const emitSts = (runningCount: number, pendingCount: number) => {
      const summary: SemanticStsScopeSummary = {
        scopedConceptCount: stsInputs.length,
        indexedCount,
        reusedCount,
        pendingCount,
        runningCount,
        skippedCount,
        failedCount,
        scope: stsScope,
      };
      this.recomputeStateAndEmit(
        {
          activeSpace: this.state.activeSpace ?? space,
          activeStsScope: stsScope,
          stsSummary: summary,
        },
        true,
      );
    };

    emitSts(0, pending.length);

    for (let cursor = 0; cursor < pending.length; ) {
      const batch = pending.slice(cursor, cursor + this.batchSize);
      cursor += batch.length;
      emitSts(batch.length, Math.max(0, pending.length - cursor));

      try {
        const res = await this.deps.embedTextBatch(
          batch.map((i) => ({ text: i.renderedText ?? i.surface, title: null })),
          'sts-similarity',
        );
        if (this.deps.getInstallState().sourceGeneration !== startSourceGeneration) {
          break;
        }
        const converted = convertLocalBatchResultToValidatedRecords({
          items: batch,
          batchResult: res,
          expectedTaskProfile: 'sts-similarity',
          expectedSourceGeneration: startSourceGeneration,
          computedAtIso: this.nowIso(),
        });

        if (this.state.persistenceEnabled && this.deps.derivedStore.isSupported()) {
          const wr = await this.deps.derivedStore.putValidatedRecords(
            converted.records,
            startCacheEpoch,
          );
          if (!wr.ok && wr.errorCode === 'EPOCH_CONFLICT') {
            return this.state;
          }
        }

        this.index.ingestValidatedRecords(converted.records, {
          expectedScope: stsScope,
        });
        indexedCount += converted.records.length;
      } catch {
        failedCount += batch.length;
      }

      emitSts(0, Math.max(0, pending.length - cursor));
      if (cursor < pending.length) {
        await this.yieldFn();
      }
    }

    return this.state;
  }

  /**
   * Generates a strictly ephemeral `retrieval-query` vector in RAM for focused
   * candidate lookup or search. NEVER persisted and NEVER inserted into the
   * document index.
   */
  public async embedEphemeralQuery(
    queryText: string,
    language: string = 'undetermined',
    signal?: AbortSignal,
  ): Promise<ValidatedEmbeddingRecord> {
    const trimmed = queryText.trim();
    if (!trimmed) {
      throw new SemanticEmbeddingContractError(
        'INVALID_EMBEDDING_RECORD',
        'Query text must be non-empty.',
      );
    }
    const runtime = this.deps.getRuntimeState();
    if (
      runtime.status !== 'ready' ||
      (runtime.backend !== 'webgpu' && runtime.backend !== 'wasm')
    ) {
      throw new SemanticEmbeddingContractError(
        'INVALID_EMBEDDING_SPACE',
        'Local EmbeddingGemma 2 runtime must be ready before embedding a retrieval query.',
      );
    }

    const install = this.deps.getInstallState();
    const sourceKind = resolveInstallSourceKindForFreshness(install);
    const sourceGeneration = install.sourceGeneration;
    const itemId = `ephemeral-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const contentDigest = await computeEmbeddingContentDigest({
      kind: 'ephemeral-query',
      itemId,
      surface: trimmed,
      language,
      taskProfile: 'retrieval-query',
      renderedText: trimmed,
      renderedTitle: null,
    });

    const item: StructuredEmbeddingInputItem = {
      itemId,
      kind: 'ephemeral-query',
      surface: trimmed,
      language,
      taskProfile: 'retrieval-query',
      inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
      renderedText: trimmed,
      renderedTitle: null,
      contentDigest,
      freshness: {
        sourceKind,
        sourceGeneration,
      },
    };

    const res = await this.deps.embedTextBatch(
      [{ text: trimmed, title: null }],
      'retrieval-query',
      signal,
    );
    const converted = convertLocalBatchResultToValidatedRecords({
      items: [item],
      batchResult: res,
      expectedTaskProfile: 'retrieval-query',
      expectedSourceGeneration: sourceGeneration,
      computedAtIso: this.nowIso(),
    });
    return converted.records[0]!;
  }
}
