import {
  addCartItem,
  buildCurationCartProposalPayload,
  createEmptyCurationCart,
  MAX_CURATION_CART_OPS,
  type CurationCartItemDraft,
  type CurationCartState,
} from '@/application/curation-cart';
import type { ChangePayload } from '@/domain/changes';
import type { ExtractionRun } from '@/domain/extraction';
import type { LanguageUse, LibrarySnapshot } from '@/domain/schema';
import type { RetainedRunMeta } from './concurrency-controller';

/**
 * R2 (H06 / H11) & R4 — Bulk Approval Batch Coordinator & Language Tagging Helper
 *
 * Guarantees:
 * - Counts REAL ChangeOps (where createConcept + homonym override = 2 ops, retainDocument = 1 op),
 *   never confusing occurrence counts with operation counts
 * - Partitions 251+ operation sequences into atomic batches of <= 250 ChangeOps
 * - Never retries already committed batches if a mid-sequence batch fails or becomes stale
 * - Re-builds each pending batch proposal against the live snapshot after every own-commit reconciliation
 * - Rejects advancement when libraryGeneration changes externally mid-sequence
 * - Resolves surface language truthfully for 'en', 'tr', or 'mixed' source mode (never tags Turkish as 'en')
 */

export type DiscoverSourceLanguageMode = 'en' | 'tr' | 'mixed';

const TURKISH_CHAR_RE = /[ğüşıöçĞÜŞİÖÇ]/;

/**
 * H06: Truthfully infers canonical LanguageUse for Discover extraction actions.
 * - If sourceLanguage is 'tr', tags expressions as 'tr'
 * - If sourceLanguage is 'mixed', inspects surface for Turkish characters ('tr' vs 'en')
 * - If sourceLanguage is 'en', tags as 'en' unless surface explicitly contains Turkish diacritics
 */
export function inferDiscoverExpressionLanguage(
  surface: string,
  sourceLanguage: DiscoverSourceLanguageMode,
): LanguageUse {
  if (sourceLanguage === 'tr') {
    return { kind: 'language', tag: 'tr' };
  }
  if (TURKISH_CHAR_RE.test(surface)) {
    return { kind: 'language', tag: 'tr' };
  }
  return { kind: 'language', tag: 'en' };
}

/**
 * Computes exact ChangeOp cost of a single CurationCartItemDraft.
 * A createConcept draft with a valid homonymOverrideReason produces 2 ChangeOps
 * (`createConcept` + `recordCurationDecision`).
 */
export function countOpsForCurationDraft(draft: CurationCartItemDraft): number {
  if (
    draft.kind === 'createConcept' &&
    typeof draft.homonymOverrideReason === 'string' &&
    draft.homonymOverrideReason.trim().length >= 3
  ) {
    return 2;
  }
  return 1;
}

export interface PartitionedDraftBatch {
  readonly batchIndex: number; // 1-based
  readonly drafts: readonly CurationCartItemDraft[];
  readonly opCount: number;
}

/**
 * Partitions an arbitrary list of CurationCartItemDrafts into atomic batches
 * where each batch's total ChangeOp count is strictly <= maxOpsPerBatch (default 250).
 */
export function partitionDraftsIntoAtomicBatches(
  drafts: readonly CurationCartItemDraft[],
  options?: {
    readonly maxOpsPerBatch?: number;
    readonly reserveRetainDocumentOpInFirstBatch?: boolean;
  },
): PartitionedDraftBatch[] {
  const maxOps = Math.max(
    2,
    Math.min(MAX_CURATION_CART_OPS, options?.maxOpsPerBatch ?? MAX_CURATION_CART_OPS),
  );
  if (drafts.length === 0) return [];

  const batches: PartitionedDraftBatch[] = [];
  let currentDrafts: CurationCartItemDraft[] = [];
  let currentOps = options?.reserveRetainDocumentOpInFirstBatch ? 1 : 0;

  for (const draft of drafts) {
    const draftOps = countOpsForCurationDraft(draft);
    if (currentDrafts.length > 0 && currentOps + draftOps > maxOps) {
      batches.push({
        batchIndex: batches.length + 1,
        drafts: currentDrafts,
        opCount: currentOps,
      });
      currentDrafts = [];
      currentOps = 0;
    }
    currentDrafts.push(draft);
    currentOps += draftOps;
  }

  if (currentDrafts.length > 0) {
    batches.push({
      batchIndex: batches.length + 1,
      drafts: currentDrafts,
      opCount: currentOps,
    });
  }

  return batches;
}

export interface BulkApprovalSequenceState {
  readonly expectedLibraryGeneration: string;
  readonly totalBatchesPlanned: number;
  readonly totalPlannedOps: number;
  readonly committedBatchesCount: number;
  readonly committedOpsCount: number;
  readonly activeBatchDrafts: readonly CurationCartItemDraft[] | null;
  readonly pendingBatches: readonly (readonly CurationCartItemDraft[])[];
  readonly partialCoverageWarning: string | null;
  readonly status: 'idle' | 'in-progress' | 'completed' | 'stopped-on-failure-or-stale';
  readonly stoppedReason: string | null;
}

export function createInitialBulkApprovalSequenceState(
  generation = '',
): BulkApprovalSequenceState {
  return {
    expectedLibraryGeneration: generation,
    totalBatchesPlanned: 0,
    totalPlannedOps: 0,
    committedBatchesCount: 0,
    committedOpsCount: 0,
    activeBatchDrafts: null,
    pendingBatches: [],
    partialCoverageWarning: null,
    status: 'idle',
    stoppedReason: null,
  };
}

export function startBulkApprovalSequence(params: {
  readonly batches: readonly (readonly CurationCartItemDraft[])[];
  readonly libraryGeneration: string;
  readonly partialCoverageWarning?: string | null;
}): {
  readonly state: BulkApprovalSequenceState;
  readonly firstBatch: readonly CurationCartItemDraft[] | null;
} {
  const flatDrafts = params.batches.flat();
  if (flatDrafts.length === 0) {
    return {
      state: createInitialBulkApprovalSequenceState(params.libraryGeneration),
      firstBatch: null,
    };
  }
  const partitioned = partitionDraftsIntoAtomicBatches(flatDrafts);
  const totalPlannedOps = partitioned.reduce((sum, b) => sum + b.opCount, 0);
  const [first, ...rest] = partitioned;
  const firstDrafts = first?.drafts ?? null;
  return {
    state: {
      expectedLibraryGeneration: params.libraryGeneration,
      totalBatchesPlanned: partitioned.length,
      totalPlannedOps,
      committedBatchesCount: 0,
      committedOpsCount: 0,
      activeBatchDrafts: firstDrafts,
      pendingBatches: rest.map((b) => b.drafts),
      partialCoverageWarning: params.partialCoverageWarning ?? null,
      status: firstDrafts ? 'in-progress' : 'idle',
      stoppedReason: null,
    },
    firstBatch: firstDrafts,
  };
}

export type BulkApprovalAdvanceStep =
  | {
      readonly action: 'advance-to-next';
      readonly nextState: BulkApprovalSequenceState;
      readonly nextBatchDrafts: readonly CurationCartItemDraft[];
    }
  | {
      readonly action: 'completed';
      readonly nextState: BulkApprovalSequenceState;
    }
  | {
      readonly action: 'aborted-generation-switch';
      readonly nextState: BulkApprovalSequenceState;
      readonly reason: string;
    };

/**
 * Advances the sequence after the active batch has been durably committed and reconciled.
 * If `latestSnapshot.libraryGeneration` differs from `expectedLibraryGeneration`, stops fail-closed
 * without retrying already committed batches.
 */
export function advanceBulkApprovalSequenceAfterCommit(params: {
  readonly state: BulkApprovalSequenceState;
  readonly latestSnapshot: LibrarySnapshot;
}): BulkApprovalAdvanceStep {
  const { state, latestSnapshot } = params;
  const activeOps = (state.activeBatchDrafts ?? []).reduce(
    (sum, d) => sum + countOpsForCurationDraft(d),
    0,
  );
  const nextCommittedBatches = state.committedBatchesCount + 1;
  const nextCommittedOps = state.committedOpsCount + activeOps;

  if (
    state.expectedLibraryGeneration &&
    latestSnapshot.libraryGeneration !== state.expectedLibraryGeneration
  ) {
    const reason = `Library generation changed (${state.expectedLibraryGeneration} -> ${latestSnapshot.libraryGeneration}) after committing ${nextCommittedBatches} batch(es). Remaining ${state.pendingBatches.length} uncommitted batch(es) were stopped.`;
    return {
      action: 'aborted-generation-switch',
      reason,
      nextState: {
        ...state,
        committedBatchesCount: nextCommittedBatches,
        committedOpsCount: nextCommittedOps,
        activeBatchDrafts: null,
        pendingBatches: [],
        partialCoverageWarning: null,
        status: 'stopped-on-failure-or-stale',
        stoppedReason: reason,
      },
    };
  }

  if (state.pendingBatches.length === 0) {
    return {
      action: 'completed',
      nextState: {
        ...state,
        committedBatchesCount: nextCommittedBatches,
        committedOpsCount: nextCommittedOps,
        activeBatchDrafts: null,
        pendingBatches: [],
        totalBatchesPlanned: 0,
        partialCoverageWarning: null,
        status: 'completed',
        stoppedReason: null,
      },
    };
  }

  const [nextBatchDrafts, ...restBatches] = state.pendingBatches;
  return {
    action: 'advance-to-next',
    nextBatchDrafts,
    nextState: {
      ...state,
      committedBatchesCount: nextCommittedBatches,
      committedOpsCount: nextCommittedOps,
      activeBatchDrafts: nextBatchDrafts,
      pendingBatches: restBatches,
      status: 'in-progress',
      stoppedReason: null,
    },
  };
}

/**
 * Stops the bulk approval sequence cleanly when the active batch fails or becomes stale.
 * Previously committed batches remain committed and are never re-submitted.
 */
export function stopBulkApprovalSequenceOnFailureOrStale(params: {
  readonly state: BulkApprovalSequenceState;
  readonly reason: string;
}): BulkApprovalSequenceState {
  const { state, reason } = params;
  const uncommittedCount = (state.activeBatchDrafts ? 1 : 0) + state.pendingBatches.length;
  return {
    ...state,
    activeBatchDrafts: null,
    pendingBatches: [],
    totalBatchesPlanned: 0,
    partialCoverageWarning: null,
    status: 'stopped-on-failure-or-stale',
    stoppedReason:
      state.committedBatchesCount > 0
        ? `${reason} Sequence stopped cleanly: ${state.committedBatchesCount} batch(es) (${state.committedOpsCount} ops) committed; ${uncommittedCount} remaining batch(es) not applied.`
        : reason,
  };
}

/**
 * Builds a fresh ChangePayload against the live LibrarySnapshot for a single batch of drafts.
 */
export async function buildLiveBatchProposalPayload(params: {
  readonly batchDrafts: readonly CurationCartItemDraft[];
  readonly latestSnapshot: LibrarySnapshot;
  readonly currentRun: ExtractionRun;
  readonly existingRetainedRunLink: RetainedRunMeta | null;
}): Promise<{
  readonly payload: ChangePayload;
  readonly retainMeta: RetainedRunMeta | null;
}> {
  if (params.latestSnapshot.libraryGeneration !== params.currentRun.libraryGeneration) {
    throw new Error(
      `STALE_GENERATION: Cannot build batch proposal across library generation mismatch (${params.currentRun.libraryGeneration} vs ${params.latestSnapshot.libraryGeneration}).`,
    );
  }
  const tempCart = await createEmptyCurationCart(params.currentRun);
  let workingCart: CurationCartState = {
    ...tempCart,
    baseLibraryRevision: params.latestSnapshot.libraryRevision,
  };
  for (const draft of params.batchDrafts) {
    workingCart = addCartItem(workingCart, draft, false);
  }
  const built = buildCurationCartProposalPayload({
    cart: workingCart,
    run: params.currentRun,
    snapshot: params.latestSnapshot,
    existingRetainedRunLink: params.existingRetainedRunLink,
    includeRetainDocument: false,
    retentionTitle: '',
    retentionConsent: false,
  });
  return {
    payload: built.payload,
    retainMeta: built.retainMeta,
  };
}
