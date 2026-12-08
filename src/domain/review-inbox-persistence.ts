import type {
  CanonicalApplicationReceiptStatus,
  ReviewFieldKind,
  ReviewObjective,
  ReviewTargetSourceKind,
  SharedReviewTargetEvaluation,
} from './shared-terminology-review';

/**
 * TF-AI-01 G02 — Opt-In Minimal Local Review Store Contract
 *
 * Separate from canonical `termforge-library-v1` storage.
 * Default mode is strictly `'ram-only'` (zero durable bytes written).
 *
 * Never stores:
 * - raw Discover manuscripts or unretained passages
 * - full AI prompts or raw provider responses
 * - API keys, OAuth tokens, or session credentials
 * - embedding vectors
 */

export const REVIEW_INBOX_DB_NAME = 'termforge-review-inbox-v1' as const;
export const REVIEW_INBOX_SCHEMA_VERSION = 1 as const;
export const REVIEW_INBOX_MAX_RECEIPT_ROWS = 5_000 as const;
export const REVIEW_INBOX_MAX_PENDING_EVALUATIONS = 2_000 as const;
export const REVIEW_INBOX_DEFAULT_TTL_DAYS = 30 as const;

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
  | 'STORAGE_ERROR';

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
