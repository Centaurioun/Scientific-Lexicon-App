import type {
  CanonicalApplicationReceiptStatus,
  ReviewFieldKind,
  ReviewObjective,
  ReviewTargetSourceKind,
  SharedReviewTargetEvaluation,
} from './shared-terminology-review';

/**
 * TF-AI-01 G02 & G03 — Opt-In Minimal Local Review Store Contract
 *
 * Separate from canonical `termforge-library-v1` storage.
 * Default mode is strictly `'ram-only'` (zero durable bytes written).
 *
 * Never stores:
 * - raw Discover manuscripts or unretained passages
 * - full AI prompts or raw provider responses
 * - API keys, OAuth tokens, or session credentials
 * - embedding vectors
 *
 * Never silently truncates scientific values (`originalValue`, `proposedValue`, `editedValue`):
 * values exceeding strict retention bounds are rejected truthfully with `OVERSIZED_VALUE`.
 */

export const REVIEW_INBOX_DB_NAME = 'termforge-review-inbox-v1' as const;
export const REVIEW_INBOX_SYNC_CHANNEL = 'termforge-review-inbox-sync-v1' as const;
export const REVIEW_INBOX_SCHEMA_VERSION = 1 as const;
export const REVIEW_INBOX_MAX_RECEIPT_ROWS = 5_000 as const;
export const REVIEW_INBOX_MAX_PENDING_EVALUATIONS = 2_000 as const;
export const REVIEW_INBOX_DEFAULT_TTL_DAYS = 30 as const;

// Explicit bounded schema limits (enforced without silent scientific truncation)
export const REVIEW_INBOX_MAX_EXPRESSION_LENGTH = 512 as const;
export const REVIEW_INBOX_MAX_DEFINITION_LENGTH = 2_048 as const;
export const REVIEW_INBOX_MAX_CONTEXT_LENGTH = 560 as const;
export const REVIEW_INBOX_MAX_RATIONALE_LENGTH = 512 as const;
export const REVIEW_INBOX_MAX_CONFLICT_REASON_LENGTH = 256 as const;
export const REVIEW_INBOX_MAX_PROPOSALS_PER_EVALUATION = 24 as const;
export const REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET = 100 as const;
export const REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT = 500 as const;

export type ReviewInboxPersistenceMode =
  | 'ram-only'
  | 'receipts-only'
  | 'receipts-and-pending-proposals';

export type ReviewInboxQueueStatus =
  | 'ready'
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'partial'
  | 'unknown'
  | 'cancelled'
  | 'outdated';

export interface ReviewInboxStoreMeta {
  readonly key: 'review-inbox-meta';
  readonly schemaVersion: typeof REVIEW_INBOX_SCHEMA_VERSION;
  readonly persistenceMode: ReviewInboxPersistenceMode;
  readonly storeEpoch: number;
  readonly ttlDays: number;
  readonly updatedAtIso: string;
}

export interface PersistedTargetExpectedOpSpec {
  readonly opId: string;
  readonly kind: string;
  readonly recordIds: readonly string[];
}

/**
 * Per-batch canonical receipt linked to exact canonical proposal digest, operation specs,
 * and proposal IDs for a target. Allows truthful, fail-closed distinction between staged,
 * approved-pending-commit, partial-commit, and fully committed targets across multi-batch
 * canonical writes.
 */
export interface PersistedTargetBatchReceipt {
  readonly batchId: string;
  readonly status: 'pending' | 'committed' | 'failed-or-cancelled' | 'stale-revision';
  readonly canonicalProposalDigest?: string;
  readonly expectedAppliedRevision?: number;
  readonly batchTotalOpCount?: number;
  readonly opIds: readonly string[];
  readonly expectedOps?: readonly PersistedTargetExpectedOpSpec[];
  readonly proposalIds: readonly string[];
  readonly appliedLibraryRevision?: number;
}

/**
 * Minimal per-target coverage & canonical commit receipt.
 * Contains NO raw manuscript text, NO prompt text, NO raw provider payload,
 * and NO pending proposal values.
 */
export interface PersistedReviewCoverageReceipt {
  readonly receiptKey: string; // `${sourceKind}::${libraryGeneration}::${targetId}::${reviewObjective}`
  readonly schemaVersion: typeof REVIEW_INBOX_SCHEMA_VERSION;
  readonly sourceKind: ReviewTargetSourceKind;
  readonly targetId: string;
  readonly libraryGeneration: string;
  readonly conceptRevision?: number;
  readonly contentDigest: string;
  readonly reviewObjective: ReviewObjective;
  readonly deepReview: boolean;
  readonly providerId: string;
  readonly modelId: string;
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly coveredFields: readonly ReviewFieldKind[];
  readonly isFullyFieldCovered: boolean;
  readonly queueStatus: ReviewInboxQueueStatus;
  readonly canonicalApplicationStatus: CanonicalApplicationReceiptStatus;
  readonly committedBatchIds: readonly string[];
  readonly pendingBatchIds?: readonly string[];
  readonly expectedOpIds?: readonly string[];
  readonly appliedOpIds?: readonly string[];
  readonly approvedProposalIds?: readonly string[];
  readonly appliedProposalIds?: readonly string[];
  readonly batchReceipts?: readonly PersistedTargetBatchReceipt[];
  readonly appliedLibraryRevision?: number;
  readonly hasRetainedPendingProposals: boolean;
  readonly updatedAtIso: string;
  readonly expiresAtIso: string;
}

/**
 * Bounded sanitized pending evaluation persisted ONLY when the user explicitly opts in to
 * `'receipts-and-pending-proposals'`, and ONLY for `'saved-lexicon'` targets (never Discover
 * manuscript passages).
 */
export interface PersistedPendingSavedReviewRow {
  readonly evaluationKey: string; // `${libraryGeneration}::${targetId}::${reviewObjective}`
  readonly schemaVersion: typeof REVIEW_INBOX_SCHEMA_VERSION;
  readonly targetId: string;
  readonly libraryGeneration: string;
  readonly conceptRevision: number;
  readonly contentDigest: string;
  readonly reviewObjective: ReviewObjective;
  readonly evaluation: SharedReviewTargetEvaluation;
  readonly updatedAtIso: string;
  readonly expiresAtIso: string;
}

export interface ReviewInboxExportReceiptV1 {
  readonly schemaVersion: typeof REVIEW_INBOX_SCHEMA_VERSION;
  readonly exportedAtIso: string;
  readonly libraryGeneration: string;
  readonly persistenceMode: ReviewInboxPersistenceMode;
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
}

export type ReviewInboxStoreErrorCode =
  | 'STORAGE_UNSUPPORTED'
  | 'QUOTA_EXCEEDED'
  | 'EPOCH_CONFLICT'
  | 'MODE_DISALLOWED'
  | 'OVERSIZED_VALUE'
  | 'VALIDATION_ERROR'
  | 'STORAGE_ERROR';

export interface ReviewInboxStoreSyncEvent {
  readonly kind:
    | 'mode-changed'
    | 'cleared-pending'
    | 'cleared-receipts'
    | 'cleared-all'
    | 'written';
  readonly storeEpoch: number;
  readonly persistenceMode: ReviewInboxPersistenceMode;
  readonly senderId: string;
  readonly occurredAtIso: string;
}

export interface ReviewInboxReadSnapshot {
  readonly meta: ReviewInboxStoreMeta;
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly pendingEvaluations: readonly PersistedPendingSavedReviewRow[];
  readonly discardedExpiredCount: number;
  readonly discardedWrongGenerationCount: number;
  readonly discardedCorruptedCount: number;
}

export function formatReviewReceiptKey(params: {
  readonly sourceKind: ReviewTargetSourceKind;
  readonly libraryGeneration: string;
  readonly targetId: string;
  readonly reviewObjective: ReviewObjective;
}): string {
  return `${params.sourceKind}::${params.libraryGeneration}::${params.targetId}::${params.reviewObjective}`;
}

export function formatPendingSavedEvaluationKey(params: {
  readonly libraryGeneration: string;
  readonly targetId: string;
  readonly reviewObjective: ReviewObjective;
}): string {
  return `${params.libraryGeneration}::${params.targetId}::${params.reviewObjective}`;
}

export function computeExpiryIso(
  nowIso: string,
  ttlDays: number = REVIEW_INBOX_DEFAULT_TTL_DAYS,
): string {
  const baseMs = Date.parse(nowIso);
  const safeBase = Number.isFinite(baseMs) ? baseMs : Date.now();
  const clampedDays = Math.max(1, Math.min(90, Math.floor(ttlDays)));
  return new Date(safeBase + clampedDays * 24 * 60 * 60 * 1000).toISOString();
}
