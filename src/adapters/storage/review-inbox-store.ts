import Dexie, { type Table } from 'dexie';
import {
  computeExpiryIso,
  formatPendingSavedEvaluationKey,
  formatReviewReceiptKey,
  REVIEW_INBOX_DB_NAME,
  REVIEW_INBOX_DEFAULT_TTL_DAYS,
  REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET,
  REVIEW_INBOX_MAX_CONFLICT_REASON_LENGTH,
  REVIEW_INBOX_MAX_CONTEXT_LENGTH,
  REVIEW_INBOX_MAX_DEFINITION_LENGTH,
  REVIEW_INBOX_MAX_EXPRESSION_LENGTH,
  REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT,
  REVIEW_INBOX_MAX_PENDING_EVALUATIONS,
  REVIEW_INBOX_MAX_PROPOSALS_PER_EVALUATION,
  REVIEW_INBOX_MAX_RATIONALE_LENGTH,
  REVIEW_INBOX_MAX_RECEIPT_ROWS,
  REVIEW_INBOX_SCHEMA_VERSION,
  REVIEW_INBOX_SYNC_CHANNEL,
  type PersistedPendingSavedReviewRow,
  type PersistedReviewCoverageReceipt,
  type PersistedTargetBatchReceipt,
  type PersistedTargetExpectedOpSpec,
  type ReviewInboxExportReceiptV1,
  type ReviewInboxPersistenceMode,
  type ReviewInboxQueueStatus,
  type ReviewInboxReadSnapshot,
  type ReviewInboxStoreErrorCode,
  type ReviewInboxStoreMeta,
  type ReviewInboxStoreSyncEvent,
} from '@/domain/review-inbox-persistence';
import type {
  CanonicalApplicationReceiptStatus,
  FieldProposal,
  ReviewFieldKind,
  ReviewObjective,
  ReviewTargetSourceKind,
  SharedReviewTargetEvaluation,
  SuitabilityClassification,
} from '@/domain/shared-terminology-review';

/**
 * TF-AI-01 G02 & G03 — Dedicated Opt-In Local Review Inbox Store (`termforge-review-inbox-v1`)
 *
 * Strictly separate from canonical `termforge-library-v1`.
 * - Default mode is `'ram-only'`: zero durable writes until user explicitly opts in.
 * - `'receipts-only'` writes ONLY minimal coverage/commit receipts (never pending proposal text).
 * - `'receipts-and-pending-proposals'` writes allowlisted pending proposals ONLY for
 *   `'saved-lexicon'` targets (never Discover manuscript passages/spans).
 * - NEVER silently truncates scientific values (`originalValue`, `proposedValue`, `editedValue`):
 *   oversized values are rejected truthfully with `OVERSIZED_VALUE`.
 * - Enforces strict bounded schema validation & explicit field allowlists on BOTH write and read,
 *   forbids credentials/prompts/raw responses/manuscripts/vectors, purges expired/corrupted rows,
 *   enforces monotonic `storeEpoch` CAS, and synchronizes deletion & mode transitions across tabs.
 */

export type ReviewInboxStoreResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly errorCode: ReviewInboxStoreErrorCode;
      readonly errorMessage: string;
    };

export type ReviewInboxStoreSyncListener = (event: ReviewInboxStoreSyncEvent) => void;

export interface ReviewInboxStorePort {
  read(params: {
    readonly activeLibraryGeneration: string;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxReadSnapshot>>;
  setPersistenceMode(params: {
    readonly mode: ReviewInboxPersistenceMode;
    readonly ttlDays?: number;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  writeReceiptsAndProposals(params: {
    readonly expectedEpoch: number;
    readonly receipts: readonly PersistedReviewCoverageReceipt[];
    readonly pendingSavedEvaluations?: readonly SharedReviewTargetEvaluation[];
    readonly nowIso?: string;
  }): Promise<
    ReviewInboxStoreResult<{
      readonly writtenReceipts: number;
      readonly writtenPendingEvaluations: number;
      readonly storeEpoch: number;
    }>
  >;
  clearPendingProposals(nowIso?: string): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  clearCoverageReceipts(nowIso?: string): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  clearAll(nowIso?: string): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  purgeWrongGeneration(
    activeLibraryGeneration: string,
    nowIso?: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>>;
  subscribe?(listener: ReviewInboxStoreSyncListener): () => void;
}

const VALID_PERSISTENCE_MODES = new Set<ReviewInboxPersistenceMode>([
  'ram-only',
  'receipts-only',
  'receipts-and-pending-proposals',
]);

const VALID_SOURCE_KINDS = new Set<ReviewTargetSourceKind>([
  'discover-run',
  'saved-lexicon',
  'staging-collection',
]);

const VALID_OBJECTIVES = new Set<ReviewObjective>([
  'fill-missing',
  'audit-existing',
  'comprehensive',
  'assessment-only',
]);

const VALID_FIELD_KINDS = new Set<ReviewFieldKind>([
  'en-expression',
  'tr-expression',
  'abbreviation',
  'subject-field',
  'definition',
  'relation',
  'concept-link',
]);

const VALID_QUEUE_STATUSES = new Set<ReviewInboxQueueStatus>([
  'ready',
  'queued',
  'running',
  'completed',
  'failed',
  'partial',
  'unknown',
  'cancelled',
  'outdated',
]);

const VALID_CANONICAL_STATUSES = new Set<CanonicalApplicationReceiptStatus>([
  'not-applied',
  'staged',
  'approved-pending-commit',
  'committed',
  'partial-commit',
  'failed-or-cancelled',
  'stale-revision',
]);

const VALID_SUITABILITY = new Set<SuitabilityClassification>([
  'suitable',
  'academic-phrasebank',
  'possibly-non-term',
  'context-dependent',
  'possible-duplicate',
  'uncertain',
]);

const VALID_HUMAN_SUITABILITY = new Set([
  'pending',
  'keep-for-lexicon',
  'route-phrasebank',
  'reject-session',
  'resolve-warning',
  'retain-warning',
  'defer',
]);

const VALID_PROPOSAL_STATUS = new Set([
  'proposed',
  'kept-existing',
  'abstained',
  'conflict-flagged',
  'unreviewed',
]);

const VALID_HUMAN_FIELD_DECISION = new Set([
  'pending',
  'accept',
  'edit',
  'reject',
  'exclude',
  'defer',
  'keep-original',
]);

const VALID_BATCH_RECEIPT_STATUS = new Set([
  'pending',
  'committed',
  'failed-or-cancelled',
  'stale-revision',
]);

const FORBIDDEN_PERSISTED_KEYS = new Set([
  'sourceRecommendation',
  'rawResponse',
  'rawPayload',
  'rawText',
  'manuscript',
  'manuscriptText',
  'sourceText',
  'prompt',
  'systemPrompt',
  'userPrompt',
  'apiKey',
  'accessToken',
  'refreshToken',
  'token',
  'credential',
  'credentials',
  'authorization',
  'authHeader',
  'embedding',
  'embeddings',
  'vector',
  'vectors',
]);

function createDefaultMeta(nowIso: string): ReviewInboxStoreMeta {
  return {
    key: 'review-inbox-meta',
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    persistenceMode: 'ram-only',
    storeEpoch: 0,
    ttlDays: REVIEW_INBOX_DEFAULT_TTL_DAYS,
    updatedAtIso: nowIso,
  };
}

function isIsoDateString(val: unknown): val is string {
  return typeof val === 'string' && val.length >= 10 && val.length <= 64 && Number.isFinite(Date.parse(val));
}

function isBoundedString(val: unknown, maxLen: number, allowEmpty = false): val is string {
  if (typeof val !== 'string') return false;
  if (!allowEmpty && val.length === 0) return false;
  return val.length <= maxLen;
}

function containsForbiddenKeyRecursive(value: unknown, depth = 0): boolean {
  if (depth > 8 || value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (containsForbiddenKeyRecursive(item, depth + 1)) return true;
    }
    return false;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_PERSISTED_KEYS.has(k) && v !== undefined) {
      return true;
    }
    if (containsForbiddenKeyRecursive(v, depth + 1)) {
      return true;
    }
  }
  return false;
}

function maxScientificValueLengthForField(fieldKind: ReviewFieldKind): number {
  return fieldKind === 'definition'
    ? REVIEW_INBOX_MAX_DEFINITION_LENGTH
    : REVIEW_INBOX_MAX_EXPRESSION_LENGTH;
}

/**
 * Validates and builds an explicit-allowlist persisted Saved Lexicon evaluation.
 *
 * G02-F04 guarantees:
 * - Rejects non-`saved-lexicon` evaluations (`MODE_DISALLOWED`).
 * - NEVER silently truncates `originalValue`, `proposedValue`, or `editedValue`:
 *   if any scientific value exceeds its field bound, returns `{ ok: false, errorCode: 'OVERSIZED_VALUE' }`.
 * - Constructs an explicit allowlist object (no unrestricted object spreading), omitting
 *   `sourceRecommendation` and rejecting any forbidden keys.
 */
export function validateAndBuildPersistedSavedEvaluation(
  evaluation: SharedReviewTargetEvaluation,
): ReviewInboxStoreResult<SharedReviewTargetEvaluation> {
  if (!evaluation || typeof evaluation !== 'object' || !evaluation.identity) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Saved review evaluation is missing required identity metadata.',
    };
  }
  const inputWithoutStrippableRec = { ...(evaluation as unknown as Record<string, unknown>) };
  delete inputWithoutStrippableRec.sourceRecommendation;
  if (containsForbiddenKeyRecursive(inputWithoutStrippableRec)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Refused to persist forbidden secret, prompt, manuscript, or embedding field in local review storage.',
    };
  }
  if (evaluation.identity.sourceKind !== 'saved-lexicon') {
    return {
      ok: false,
      errorCode: 'MODE_DISALLOWED',
      errorMessage: 'Only saved-lexicon evaluations may be persisted in opt-in pending retention.',
    };
  }
  if (!VALID_OBJECTIVES.has(evaluation.objective)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Invalid review objective for persisted evaluation.',
    };
  }
  if (
    !isBoundedString(evaluation.identity.targetId, 160) ||
    !isBoundedString(evaluation.identity.libraryGeneration, 160) ||
    !isBoundedString(evaluation.identity.contentDigest, 160) ||
    !isBoundedString(evaluation.displaySurface, REVIEW_INBOX_MAX_EXPRESSION_LENGTH)
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Saved review evaluation contains invalid or oversized identifier/surface fields.',
    };
  }
  if (evaluation.fieldProposals.length > REVIEW_INBOX_MAX_PROPOSALS_PER_EVALUATION) {
    return {
      ok: false,
      errorCode: 'OVERSIZED_VALUE',
      errorMessage: `Evaluation exceeds maximum retained field proposals (${REVIEW_INBOX_MAX_PROPOSALS_PER_EVALUATION}).`,
    };
  }

  const allowlistedProposals: FieldProposal[] = [];
  for (const fp of evaluation.fieldProposals) {
    if (!VALID_FIELD_KINDS.has(fp.fieldKind)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported fieldKind "${String(fp.fieldKind)}" in persisted evaluation.`,
      };
    }
    const maxValLen = maxScientificValueLengthForField(fp.fieldKind);
    if (fp.originalValue !== null && fp.originalValue.length > maxValLen) {
      return {
        ok: false,
        errorCode: 'OVERSIZED_VALUE',
        errorMessage: `Original scientific value for "${fp.fieldLabel}" exceeds ${maxValLen} characters and was not truncated.`,
      };
    }
    if (fp.proposedValue !== null && fp.proposedValue.length > maxValLen) {
      return {
        ok: false,
        errorCode: 'OVERSIZED_VALUE',
        errorMessage: `Proposed scientific value for "${fp.fieldLabel}" exceeds ${maxValLen} characters and was not truncated.`,
      };
    }
    if (fp.editedValue !== undefined && fp.editedValue.length > maxValLen) {
      return {
        ok: false,
        errorCode: 'OVERSIZED_VALUE',
        errorMessage: `Edited scientific value for "${fp.fieldLabel}" exceeds ${maxValLen} characters and was not truncated.`,
      };
    }

    const builtProposal: FieldProposal = {
      proposalId: fp.proposalId,
      targetId: fp.targetId,
      fieldKind: fp.fieldKind,
      fieldLabel: fp.fieldLabel.slice(0, 80),
      status: fp.status,
      ...(fp.abstentionReason !== undefined
        ? { abstentionReason: fp.abstentionReason }
        : {}),
      originalValue: fp.originalValue,
      proposedValue: fp.proposedValue,
      ...(fp.languageTag !== undefined ? { languageTag: fp.languageTag } : {}),
      ...(fp.expressionRole !== undefined
        ? { expressionRole: fp.expressionRole }
        : {}),
      rationale: fp.rationale.slice(0, REVIEW_INBOX_MAX_RATIONALE_LENGTH),
      hasConflict: Boolean(fp.hasConflict),
      isProtectedNotation: Boolean(fp.isProtectedNotation),
      ...(fp.conflictReason !== undefined
        ? {
            conflictReason: fp.conflictReason.slice(
              0,
              REVIEW_INBOX_MAX_CONFLICT_REASON_LENGTH,
            ),
          }
        : {}),
      ...(fp.targetConceptId !== undefined
        ? { targetConceptId: fp.targetConceptId }
        : {}),
      ...(fp.targetExpressionId !== undefined
        ? { targetExpressionId: fp.targetExpressionId }
        : {}),
      ...(fp.relationKind !== undefined ? { relationKind: fp.relationKind } : {}),
      ...(fp.decisionMemoryAdvisory !== undefined
        ? {
            decisionMemoryAdvisory: {
              decisionId: fp.decisionMemoryAdvisory.decisionId,
              decisionKind: fp.decisionMemoryAdvisory.decisionKind,
              normalizedSurface: fp.decisionMemoryAdvisory.normalizedSurface.slice(0, 256),
              rationale: fp.decisionMemoryAdvisory.rationale.slice(0, 256),
              scopeSummary: fp.decisionMemoryAdvisory.scopeSummary.slice(0, 160),
              advisoryNote: fp.decisionMemoryAdvisory.advisoryNote.slice(0, 256),
            },
          }
        : {}),
      humanDecision: fp.humanDecision,
      ...(fp.editedValue !== undefined ? { editedValue: fp.editedValue } : {}),
    };
    allowlistedProposals.push(builtProposal);
  }

  const allowlistedEvaluation: SharedReviewTargetEvaluation = {
    identity: {
      sourceKind: 'saved-lexicon',
      targetId: evaluation.identity.targetId,
      libraryGeneration: evaluation.identity.libraryGeneration,
      baseLibraryRevision: evaluation.identity.baseLibraryRevision,
      ...(evaluation.identity.conceptRevision !== undefined
        ? { conceptRevision: evaluation.identity.conceptRevision }
        : {}),
      contentDigest: evaluation.identity.contentDigest,
    },
    displaySurface: evaluation.displaySurface,
    normalizedSurface: evaluation.normalizedSurface.slice(
      0,
      REVIEW_INBOX_MAX_EXPRESSION_LENGTH,
    ),
    languageTag: evaluation.languageTag,
    occurrenceCount: evaluation.occurrenceCount,
    representativeOccurrenceId: evaluation.representativeOccurrenceId.slice(0, 160),
    contextSnippet: evaluation.contextSnippet.slice(0, REVIEW_INBOX_MAX_CONTEXT_LENGTH),
    recommendedAction: evaluation.recommendedAction,
    objective: evaluation.objective,
    deepReview: Boolean(evaluation.deepReview),
    providerId: evaluation.providerId,
    modelId: evaluation.modelId.slice(0, 160),
    suitability: {
      targetId: evaluation.suitability.targetId,
      classification: evaluation.suitability.classification,
      rationale: evaluation.suitability.rationale.slice(
        0,
        REVIEW_INBOX_MAX_RATIONALE_LENGTH,
      ),
      independentOfEnrichment: true,
      humanDecision: evaluation.suitability.humanDecision,
      ...(evaluation.suitability.duplicateTargetConceptId !== undefined
        ? {
            duplicateTargetConceptId:
              evaluation.suitability.duplicateTargetConceptId,
          }
        : {}),
    },
    fieldProposals: allowlistedProposals,
    ...(evaluation.requestedFields
      ? { requestedFields: [...evaluation.requestedFields] }
      : {}),
    ...(evaluation.coveredFields
      ? { coveredFields: [...evaluation.coveredFields] }
      : {}),
    ...(evaluation.uncoveredFields
      ? { uncoveredFields: [...evaluation.uncoveredFields] }
      : {}),
    ...(evaluation.isFullyFieldCovered !== undefined
      ? { isFullyFieldCovered: Boolean(evaluation.isFullyFieldCovered) }
      : {}),
    hasAnyConflict: Boolean(evaluation.hasAnyConflict),
    isProtected: Boolean(evaluation.isProtected),
    humanTargetStatus: evaluation.humanTargetStatus,
    ...(evaluation.canonicalApplicationStatus !== undefined
      ? { canonicalApplicationStatus: evaluation.canonicalApplicationStatus }
      : {}),
    ...(evaluation.appliedLibraryRevision !== undefined
      ? { appliedLibraryRevision: evaluation.appliedLibraryRevision }
      : {}),
  };

  return { ok: true, data: allowlistedEvaluation };
}

/**
 * Backward-compatible helper returning the validated allowlisted evaluation or `null`
 * if disallowed or oversized (never silently truncating scientific values).
 */
export function sanitizeSavedEvaluationForOptInStorage(
  evaluation: SharedReviewTargetEvaluation,
): SharedReviewTargetEvaluation | null {
  const res = validateAndBuildPersistedSavedEvaluation(evaluation);
  return res.ok ? res.data : null;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function buildAllowlistedExpectedOps(
  expectedOps: readonly PersistedTargetExpectedOpSpec[] | undefined,
): readonly PersistedTargetExpectedOpSpec[] | undefined {
  if (!expectedOps || expectedOps.length === 0) return undefined;
  return expectedOps.slice(0, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT).map((op) => ({
    opId: op.opId,
    kind: op.kind,
    recordIds: op.recordIds.slice(0, 64),
  }));
}

function buildAllowlistedBatchReceipts(
  batchReceipts: readonly PersistedTargetBatchReceipt[] | undefined,
): readonly PersistedTargetBatchReceipt[] | undefined {
  if (!batchReceipts || batchReceipts.length === 0) return undefined;
  return batchReceipts.slice(0, REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET).map((br) => {
    const expectedOps = buildAllowlistedExpectedOps(br.expectedOps);
    return {
      batchId: br.batchId,
      status: br.status,
      ...(br.canonicalProposalDigest !== undefined
        ? { canonicalProposalDigest: br.canonicalProposalDigest }
        : {}),
      ...(br.expectedAppliedRevision !== undefined
        ? { expectedAppliedRevision: br.expectedAppliedRevision }
        : {}),
      ...(br.batchTotalOpCount !== undefined
        ? { batchTotalOpCount: br.batchTotalOpCount }
        : {}),
      opIds: br.opIds.slice(0, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT),
      ...(expectedOps ? { expectedOps } : {}),
      proposalIds: br.proposalIds.slice(0, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT),
      ...(br.appliedLibraryRevision !== undefined
        ? { appliedLibraryRevision: br.appliedLibraryRevision }
        : {}),
    };
  });
}

function buildAllowlistedReceipt(
  r: PersistedReviewCoverageReceipt,
  opts: {
    readonly allowProposals: boolean;
    readonly hasRetainedPendingProposals: boolean;
    readonly nowIso: string;
    readonly expiresAtIso: string;
  },
): PersistedReviewCoverageReceipt {
  const batchReceipts = buildAllowlistedBatchReceipts(r.batchReceipts);
  return {
    receiptKey: r.receiptKey,
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    sourceKind: r.sourceKind,
    targetId: r.targetId,
    libraryGeneration: r.libraryGeneration,
    ...(r.conceptRevision !== undefined ? { conceptRevision: r.conceptRevision } : {}),
    contentDigest: r.contentDigest,
    reviewObjective: r.reviewObjective,
    deepReview: Boolean(r.deepReview),
    providerId: r.providerId.slice(0, 80),
    modelId: r.modelId.slice(0, 160),
    requestedFields: r.requestedFields.filter((f) => VALID_FIELD_KINDS.has(f)),
    coveredFields: r.coveredFields.filter((f) => VALID_FIELD_KINDS.has(f)),
    isFullyFieldCovered: Boolean(r.isFullyFieldCovered),
    queueStatus: r.queueStatus,
    canonicalApplicationStatus: r.canonicalApplicationStatus,
    committedBatchIds: r.committedBatchIds.slice(0, REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET),
    ...(r.pendingBatchIds && r.pendingBatchIds.length > 0
      ? {
          pendingBatchIds: r.pendingBatchIds.slice(
            0,
            REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET,
          ),
        }
      : {}),
    ...(r.expectedOpIds && r.expectedOpIds.length > 0
      ? { expectedOpIds: r.expectedOpIds.slice(0, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT) }
      : {}),
    ...(r.appliedOpIds && r.appliedOpIds.length > 0
      ? { appliedOpIds: r.appliedOpIds.slice(0, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT) }
      : {}),
    ...(r.approvedProposalIds && r.approvedProposalIds.length > 0
      ? {
          approvedProposalIds: r.approvedProposalIds.slice(
            0,
            REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT,
          ),
        }
      : {}),
    ...(r.appliedProposalIds && r.appliedProposalIds.length > 0
      ? {
          appliedProposalIds: r.appliedProposalIds.slice(
            0,
            REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT,
          ),
        }
      : {}),
    ...(batchReceipts ? { batchReceipts } : {}),
    ...(r.appliedLibraryRevision !== undefined
      ? { appliedLibraryRevision: r.appliedLibraryRevision }
      : {}),
    hasRetainedPendingProposals: opts.allowProposals && opts.hasRetainedPendingProposals,
    updatedAtIso: opts.nowIso,
    expiresAtIso: opts.expiresAtIso,
  };
}

function isStringArrayBounded(
  arr: unknown,
  maxItems: number,
  maxItemLen: number,
): arr is readonly string[] {
  if (!Array.isArray(arr) || arr.length > maxItems) return false;
  return arr.every((v) => isBoundedString(v, maxItemLen));
}

function isExpectedOpSpecValid(op: unknown): op is PersistedTargetExpectedOpSpec {
  if (!op || typeof op !== 'object' || Array.isArray(op)) return false;
  const o = op as Record<string, unknown>;
  return (
    isBoundedString(o.opId, 200) &&
    isBoundedString(o.kind, 80) &&
    Array.isArray(o.recordIds) &&
    o.recordIds.length > 0 &&
    o.recordIds.length <= 64 &&
    o.recordIds.every((id) => isBoundedString(id, 200))
  );
}

function isBatchReceiptValid(br: unknown): br is PersistedTargetBatchReceipt {
  if (!br || typeof br !== 'object' || Array.isArray(br)) return false;
  const b = br as Record<string, unknown>;
  return (
    isBoundedString(b.batchId, 160) &&
    typeof b.status === 'string' &&
    VALID_BATCH_RECEIPT_STATUS.has(b.status) &&
    (b.canonicalProposalDigest === undefined ||
      (typeof b.canonicalProposalDigest === 'string' &&
        SHA256_HEX_RE.test(b.canonicalProposalDigest))) &&
    (b.expectedAppliedRevision === undefined ||
      (typeof b.expectedAppliedRevision === 'number' &&
        Number.isInteger(b.expectedAppliedRevision) &&
        b.expectedAppliedRevision >= 0)) &&
    (b.batchTotalOpCount === undefined ||
      (typeof b.batchTotalOpCount === 'number' &&
        Number.isInteger(b.batchTotalOpCount) &&
        b.batchTotalOpCount >= 1 &&
        b.batchTotalOpCount <= 250)) &&
    isStringArrayBounded(b.opIds, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT, 200) &&
    (b.expectedOps === undefined ||
      (Array.isArray(b.expectedOps) &&
        b.expectedOps.length <= REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT &&
        b.expectedOps.every(isExpectedOpSpecValid))) &&
    isStringArrayBounded(b.proposalIds, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT, 200) &&
    (b.appliedLibraryRevision === undefined ||
      (typeof b.appliedLibraryRevision === 'number' &&
        Number.isInteger(b.appliedLibraryRevision) &&
        b.appliedLibraryRevision >= 0))
  );
}

export function isMetaValid(row: unknown): row is ReviewInboxStoreMeta {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (containsForbiddenKeyRecursive(row)) return false;
  const m = row as Record<string, unknown>;
  return (
    m.key === 'review-inbox-meta' &&
    m.schemaVersion === REVIEW_INBOX_SCHEMA_VERSION &&
    typeof m.persistenceMode === 'string' &&
    VALID_PERSISTENCE_MODES.has(m.persistenceMode as ReviewInboxPersistenceMode) &&
    typeof m.storeEpoch === 'number' &&
    Number.isInteger(m.storeEpoch) &&
    m.storeEpoch >= 0 &&
    typeof m.ttlDays === 'number' &&
    Number.isInteger(m.ttlDays) &&
    m.ttlDays >= 1 &&
    m.ttlDays <= 90 &&
    isIsoDateString(m.updatedAtIso)
  );
}

export function isReceiptValid(row: unknown): row is PersistedReviewCoverageReceipt {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (containsForbiddenKeyRecursive(row)) return false;
  const r = row as Record<string, unknown>;
  if (
    r.schemaVersion !== REVIEW_INBOX_SCHEMA_VERSION ||
    !isBoundedString(r.receiptKey, 400) ||
    typeof r.sourceKind !== 'string' ||
    !VALID_SOURCE_KINDS.has(r.sourceKind as ReviewTargetSourceKind) ||
    !isBoundedString(r.targetId, 160) ||
    !isBoundedString(r.libraryGeneration, 160) ||
    !isBoundedString(r.contentDigest, 160) ||
    typeof r.reviewObjective !== 'string' ||
    !VALID_OBJECTIVES.has(r.reviewObjective as ReviewObjective) ||
    typeof r.deepReview !== 'boolean' ||
    !isBoundedString(r.providerId, 80) ||
    !isBoundedString(r.modelId, 160) ||
    !Array.isArray(r.requestedFields) ||
    !r.requestedFields.every((f) => typeof f === 'string' && VALID_FIELD_KINDS.has(f as ReviewFieldKind)) ||
    !Array.isArray(r.coveredFields) ||
    !r.coveredFields.every((f) => typeof f === 'string' && VALID_FIELD_KINDS.has(f as ReviewFieldKind)) ||
    typeof r.isFullyFieldCovered !== 'boolean' ||
    typeof r.queueStatus !== 'string' ||
    !VALID_QUEUE_STATUSES.has(r.queueStatus as ReviewInboxQueueStatus) ||
    typeof r.canonicalApplicationStatus !== 'string' ||
    !VALID_CANONICAL_STATUSES.has(r.canonicalApplicationStatus as CanonicalApplicationReceiptStatus) ||
    !isStringArrayBounded(r.committedBatchIds, REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET, 160) ||
    typeof r.hasRetainedPendingProposals !== 'boolean' ||
    !isIsoDateString(r.updatedAtIso) ||
    !isIsoDateString(r.expiresAtIso)
  ) {
    return false;
  }
  if (
    r.pendingBatchIds !== undefined &&
    !isStringArrayBounded(r.pendingBatchIds, REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET, 160)
  ) {
    return false;
  }
  if (
    r.expectedOpIds !== undefined &&
    !isStringArrayBounded(r.expectedOpIds, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT, 200)
  ) {
    return false;
  }
  if (
    r.appliedOpIds !== undefined &&
    !isStringArrayBounded(r.appliedOpIds, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT, 200)
  ) {
    return false;
  }
  if (
    r.approvedProposalIds !== undefined &&
    !isStringArrayBounded(r.approvedProposalIds, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT, 200)
  ) {
    return false;
  }
  if (
    r.appliedProposalIds !== undefined &&
    !isStringArrayBounded(r.appliedProposalIds, REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT, 200)
  ) {
    return false;
  }
  if (
    r.batchReceipts !== undefined &&
    (!Array.isArray(r.batchReceipts) ||
      r.batchReceipts.length > REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET ||
      !r.batchReceipts.every(isBatchReceiptValid))
  ) {
    return false;
  }
  return true;
}

export function isPendingRowValid(row: unknown): row is PersistedPendingSavedReviewRow {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
  if (containsForbiddenKeyRecursive(row)) return false;
  const r = row as Record<string, unknown>;
  if (
    r.schemaVersion !== REVIEW_INBOX_SCHEMA_VERSION ||
    !isBoundedString(r.evaluationKey, 400) ||
    !isBoundedString(r.targetId, 160) ||
    !isBoundedString(r.libraryGeneration, 160) ||
    typeof r.conceptRevision !== 'number' ||
    !Number.isInteger(r.conceptRevision) ||
    r.conceptRevision < 0 ||
    !isBoundedString(r.contentDigest, 160) ||
    typeof r.reviewObjective !== 'string' ||
    !VALID_OBJECTIVES.has(r.reviewObjective as ReviewObjective) ||
    !isIsoDateString(r.updatedAtIso) ||
    !isIsoDateString(r.expiresAtIso)
  ) {
    return false;
  }
  const ev = r.evaluation as Record<string, unknown> | undefined;
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return false;
  const identity = ev.identity as Record<string, unknown> | undefined;
  const suitability = ev.suitability as Record<string, unknown> | undefined;
  if (
    !identity ||
    identity.sourceKind !== 'saved-lexicon' ||
    identity.targetId !== r.targetId ||
    identity.libraryGeneration !== r.libraryGeneration ||
    !isBoundedString(ev.displaySurface, REVIEW_INBOX_MAX_EXPRESSION_LENGTH) ||
    !isBoundedString(ev.contextSnippet, REVIEW_INBOX_MAX_CONTEXT_LENGTH, true) ||
    !suitability ||
    typeof suitability.classification !== 'string' ||
    !VALID_SUITABILITY.has(suitability.classification as SuitabilityClassification) ||
    typeof suitability.humanDecision !== 'string' ||
    !VALID_HUMAN_SUITABILITY.has(suitability.humanDecision) ||
    !Array.isArray(ev.fieldProposals) ||
    ev.fieldProposals.length > REVIEW_INBOX_MAX_PROPOSALS_PER_EVALUATION
  ) {
    return false;
  }

  for (const fp of ev.fieldProposals) {
    if (!fp || typeof fp !== 'object' || Array.isArray(fp)) return false;
    const p = fp as Record<string, unknown>;
    if (
      !isBoundedString(p.proposalId, 200) ||
      typeof p.fieldKind !== 'string' ||
      !VALID_FIELD_KINDS.has(p.fieldKind as ReviewFieldKind) ||
      typeof p.status !== 'string' ||
      !VALID_PROPOSAL_STATUS.has(p.status) ||
      typeof p.humanDecision !== 'string' ||
      !VALID_HUMAN_FIELD_DECISION.has(p.humanDecision)
    ) {
      return false;
    }
    const maxLen = maxScientificValueLengthForField(p.fieldKind as ReviewFieldKind);
    if (p.originalValue !== null && !isBoundedString(p.originalValue, maxLen, true)) return false;
    if (p.proposedValue !== null && !isBoundedString(p.proposedValue, maxLen, true)) return false;
    if (p.editedValue !== undefined && !isBoundedString(p.editedValue, maxLen, true)) return false;
  }

  return true;
}

function isExpired(expiresAtIso: string, nowMs: number): boolean {
  const expMs = Date.parse(expiresAtIso);
  return !Number.isFinite(expMs) || expMs <= nowMs;
}

/**
 * Pure in-memory implementation of `ReviewInboxStorePort` (ideal for deterministic tests
 * including reload & multi-tab simulation by sharing one store instance across tabs).
 */
export class InMemoryReviewInboxStore implements ReviewInboxStorePort {
  private meta: ReviewInboxStoreMeta;
  private receipts = new Map<string, PersistedReviewCoverageReceipt>();
  private pending = new Map<string, PersistedPendingSavedReviewRow>();
  private listeners = new Set<ReviewInboxStoreSyncListener>();
  private readonly senderId = `mem-${Math.random().toString(36).slice(2, 10)}`;

  constructor(initialNowIso = new Date().toISOString()) {
    this.meta = createDefaultMeta(initialNowIso);
  }

  public getRawRowCounts(): { readonly receipts: number; readonly pending: number } {
    return {
      receipts: this.receipts.size,
      pending: this.pending.size,
    };
  }

  /** Test helper to inject a raw corrupted row directly into the store for read-validation tests. */
  public injectCorruptedRowForTest(
    table: 'receipts' | 'pending',
    key: string,
    rawRow: unknown,
  ): void {
    if (table === 'receipts') {
      this.receipts.set(key, rawRow as PersistedReviewCoverageReceipt);
    } else {
      this.pending.set(key, rawRow as PersistedPendingSavedReviewRow);
    }
  }

  public subscribe(listener: ReviewInboxStoreSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitSync(kind: ReviewInboxStoreSyncEvent['kind'], nowIso: string): void {
    const evt: ReviewInboxStoreSyncEvent = {
      kind,
      storeEpoch: this.meta.storeEpoch,
      persistenceMode: this.meta.persistenceMode,
      senderId: this.senderId,
      occurredAtIso: nowIso,
    };
    for (const l of this.listeners) {
      l(evt);
    }
  }

  public async read(params: {
    readonly activeLibraryGeneration: string;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxReadSnapshot>> {
    const nowMs = Date.parse(params.nowIso ?? new Date().toISOString());
    let discardedExpiredCount = 0;
    let discardedWrongGenerationCount = 0;
    let discardedCorruptedCount = 0;

    const validReceipts: PersistedReviewCoverageReceipt[] = [];
    for (const [key, row] of this.receipts.entries()) {
      if (!isReceiptValid(row)) {
        discardedCorruptedCount += 1;
        this.receipts.delete(key);
        continue;
      }
      if (isExpired(row.expiresAtIso, nowMs)) {
        discardedExpiredCount += 1;
        this.receipts.delete(key);
        continue;
      }
      if (row.libraryGeneration !== params.activeLibraryGeneration) {
        discardedWrongGenerationCount += 1;
        continue;
      }
      validReceipts.push(row);
    }

    const validPending: PersistedPendingSavedReviewRow[] = [];
    if (this.meta.persistenceMode === 'receipts-and-pending-proposals') {
      for (const [key, row] of this.pending.entries()) {
        if (!isPendingRowValid(row)) {
          discardedCorruptedCount += 1;
          this.pending.delete(key);
          continue;
        }
        if (isExpired(row.expiresAtIso, nowMs)) {
          discardedExpiredCount += 1;
          this.pending.delete(key);
          continue;
        }
        if (row.libraryGeneration !== params.activeLibraryGeneration) {
          discardedWrongGenerationCount += 1;
          continue;
        }
        validPending.push(row);
      }
    }

    return {
      ok: true,
      data: {
        meta: this.meta,
        receipts: validReceipts,
        pendingEvaluations: validPending,
        discardedExpiredCount,
        discardedWrongGenerationCount,
        discardedCorruptedCount,
      },
    };
  }

  public async setPersistenceMode(params: {
    readonly mode: ReviewInboxPersistenceMode;
    readonly ttlDays?: number;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (params.mode === 'ram-only') {
      this.receipts.clear();
      this.pending.clear();
    } else if (params.mode === 'receipts-only') {
      this.pending.clear();
      for (const [key, r] of this.receipts.entries()) {
        if (r.hasRetainedPendingProposals) {
          this.receipts.set(key, { ...r, hasRetainedPendingProposals: false });
        }
      }
    }
    this.meta = {
      ...this.meta,
      persistenceMode: params.mode,
      storeEpoch: this.meta.storeEpoch + 1,
      ttlDays: params.ttlDays ?? this.meta.ttlDays,
      updatedAtIso: nowIso,
    };
    this.emitSync('mode-changed', nowIso);
    return { ok: true, data: this.meta };
  }

  public async writeReceiptsAndProposals(params: {
    readonly expectedEpoch: number;
    readonly receipts: readonly PersistedReviewCoverageReceipt[];
    readonly pendingSavedEvaluations?: readonly SharedReviewTargetEvaluation[];
    readonly nowIso?: string;
  }): Promise<
    ReviewInboxStoreResult<{
      readonly writtenReceipts: number;
      readonly writtenPendingEvaluations: number;
      readonly storeEpoch: number;
    }>
  > {
    if (this.meta.persistenceMode === 'ram-only') {
      return {
        ok: false,
        errorCode: 'MODE_DISALLOWED',
        errorMessage: 'Local review persistence is disabled (RAM-only mode).',
      };
    }
    if (params.expectedEpoch !== this.meta.storeEpoch) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage: `Review store epoch mismatch: expected ${params.expectedEpoch}, current ${this.meta.storeEpoch}.`,
      };
    }

    const nowIso = params.nowIso ?? new Date().toISOString();
    const expiresAtIso = computeExpiryIso(nowIso, this.meta.ttlDays);
    const allowProposals =
      this.meta.persistenceMode === 'receipts-and-pending-proposals';

    // Validate ALL pending proposals before mutating store (atomic validation; never silently truncate!)
    const validatedPendingRows: PersistedPendingSavedReviewRow[] = [];
    const retainedKeys = new Set<string>();
    if (allowProposals && params.pendingSavedEvaluations) {
      let netNewPending = 0;
      const seenBatchKeys = new Set<string>();
      for (const ev of params.pendingSavedEvaluations) {
        if (ev.identity.sourceKind !== 'saved-lexicon') continue;
        const validated = validateAndBuildPersistedSavedEvaluation(ev);
        if (!validated.ok) {
          return validated;
        }
        const sanitized = validated.data;
        const evalKey = formatPendingSavedEvaluationKey({
          libraryGeneration: sanitized.identity.libraryGeneration,
          targetId: sanitized.identity.targetId,
          reviewObjective: sanitized.objective,
        });
        if (!this.pending.has(evalKey) && !seenBatchKeys.has(evalKey)) {
          netNewPending += 1;
        }
        seenBatchKeys.add(evalKey);
        const row: PersistedPendingSavedReviewRow = {
          evaluationKey: evalKey,
          schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
          targetId: sanitized.identity.targetId,
          libraryGeneration: sanitized.identity.libraryGeneration,
          conceptRevision: sanitized.identity.conceptRevision ?? 0,
          contentDigest: sanitized.identity.contentDigest,
          reviewObjective: sanitized.objective,
          evaluation: sanitized,
          updatedAtIso: nowIso,
          expiresAtIso,
        };
        if (!isPendingRowValid(row)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: 'Pending evaluation row failed strict persistence schema validation.',
          };
        }
        validatedPendingRows.push(row);
        retainedKeys.add(
          formatReviewReceiptKey({
            sourceKind: 'saved-lexicon',
            libraryGeneration: sanitized.identity.libraryGeneration,
            targetId: sanitized.identity.targetId,
            reviewObjective: sanitized.objective,
          }),
        );
      }
      if (this.pending.size + netNewPending > REVIEW_INBOX_MAX_PENDING_EVALUATIONS) {
        return {
          ok: false,
          errorCode: 'QUOTA_EXCEEDED',
          errorMessage: `Retained pending evaluation quota (${REVIEW_INBOX_MAX_PENDING_EVALUATIONS}) reached.`,
        };
      }
    }

    // Validate ALL receipts before mutating store
    const validatedReceipts: PersistedReviewCoverageReceipt[] = [];
    let netNewReceipts = 0;
    const seenReceiptKeys = new Set<string>();
    for (const receipt of params.receipts) {
      const normalized = buildAllowlistedReceipt(receipt, {
        allowProposals,
        hasRetainedPendingProposals:
          receipt.hasRetainedPendingProposals || retainedKeys.has(receipt.receiptKey),
        nowIso,
        expiresAtIso,
      });
      if (!isReceiptValid(normalized)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Review coverage receipt "${receipt.receiptKey}" failed strict schema validation.`,
        };
      }
      if (!this.receipts.has(normalized.receiptKey) && !seenReceiptKeys.has(normalized.receiptKey)) {
        netNewReceipts += 1;
      }
      seenReceiptKeys.add(normalized.receiptKey);
      validatedReceipts.push(normalized);
    }

    if (this.receipts.size + netNewReceipts > REVIEW_INBOX_MAX_RECEIPT_ROWS) {
      return {
        ok: false,
        errorCode: 'QUOTA_EXCEEDED',
        errorMessage: `Review coverage receipt quota (${REVIEW_INBOX_MAX_RECEIPT_ROWS}) reached.`,
      };
    }

    for (const row of validatedPendingRows) {
      this.pending.set(row.evaluationKey, row);
    }
    for (const receipt of validatedReceipts) {
      this.receipts.set(receipt.receiptKey, receipt);
    }

    this.emitSync('written', nowIso);
    return {
      ok: true,
      data: {
        writtenReceipts: validatedReceipts.length,
        writtenPendingEvaluations: validatedPendingRows.length,
        storeEpoch: this.meta.storeEpoch,
      },
    };
  }

  public async clearPendingProposals(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    this.pending.clear();
    for (const [key, r] of this.receipts.entries()) {
      if (r.hasRetainedPendingProposals) {
        this.receipts.set(key, { ...r, hasRetainedPendingProposals: false });
      }
    }
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: nowIso,
    };
    this.emitSync('cleared-pending', nowIso);
    return { ok: true, data: this.meta };
  }

  public async clearCoverageReceipts(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    this.receipts.clear();
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: nowIso,
    };
    this.emitSync('cleared-receipts', nowIso);
    return { ok: true, data: this.meta };
  }

  public async clearAll(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    this.receipts.clear();
    this.pending.clear();
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: nowIso,
    };
    this.emitSync('cleared-all', nowIso);
    return { ok: true, data: this.meta };
  }

  public async purgeWrongGeneration(
    activeLibraryGeneration: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>> {
    let removedCount = 0;
    for (const [key, row] of this.receipts.entries()) {
      if (row.libraryGeneration !== activeLibraryGeneration) {
        this.receipts.delete(key);
        removedCount += 1;
      }
    }
    for (const [key, row] of this.pending.entries()) {
      if (row.libraryGeneration !== activeLibraryGeneration) {
        this.pending.delete(key);
        removedCount += 1;
      }
    }
    return { ok: true, data: { removedCount } };
  }
}

class ReviewInboxDexieDatabase extends Dexie {
  public meta!: Table<ReviewInboxStoreMeta, string>;
  public receipts!: Table<PersistedReviewCoverageReceipt, string>;
  public pendingEvaluations!: Table<PersistedPendingSavedReviewRow, string>;

  constructor(dbName: string = REVIEW_INBOX_DB_NAME) {
    super(dbName);
    this.version(1).stores({
      meta: 'key',
      receipts: 'receiptKey, libraryGeneration, sourceKind, targetId, expiresAtIso',
      pendingEvaluations: 'evaluationKey, libraryGeneration, targetId, expiresAtIso',
    });
  }
}

/**
 * Browser IndexedDB implementation (`termforge-review-inbox-v1`) with BroadcastChannel
 * cross-tab deletion & mode-change synchronization.
 * Never opens or writes to `termforge-library-v1`.
 */
export class DexieReviewInboxStore implements ReviewInboxStorePort {
  private db: ReviewInboxDexieDatabase | null = null;
  private readonly dbName: string;
  private readonly senderId: string;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<ReviewInboxStoreSyncListener>();

  constructor(dbName: string = REVIEW_INBOX_DB_NAME) {
    this.dbName = dbName;
    this.senderId = `tab-${Math.random().toString(36).slice(2, 10)}`;
  }

  private getDb(): ReviewInboxDexieDatabase | null {
    if (typeof indexedDB === 'undefined') return null;
    if (!this.db) {
      this.db = new ReviewInboxDexieDatabase(this.dbName);
    }
    return this.db;
  }

  private ensureChannel(): BroadcastChannel | null {
    if (typeof BroadcastChannel === 'undefined') return null;
    if (!this.channel) {
      this.channel = new BroadcastChannel(`${REVIEW_INBOX_SYNC_CHANNEL}:${this.dbName}`);
      this.channel.onmessage = (msg: MessageEvent<unknown>) => {
        const data = msg.data as Partial<ReviewInboxStoreSyncEvent> | null;
        if (
          !data ||
          typeof data !== 'object' ||
          data.senderId === this.senderId ||
          typeof data.storeEpoch !== 'number' ||
          typeof data.persistenceMode !== 'string' ||
          !VALID_PERSISTENCE_MODES.has(data.persistenceMode as ReviewInboxPersistenceMode)
        ) {
          return;
        }
        const event = data as ReviewInboxStoreSyncEvent;
        for (const listener of this.listeners) {
          listener(event);
        }
      };
    }
    return this.channel;
  }

  public subscribe(listener: ReviewInboxStoreSyncListener): () => void {
    this.ensureChannel();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcastSync(
    kind: ReviewInboxStoreSyncEvent['kind'],
    meta: ReviewInboxStoreMeta,
    nowIso: string,
  ): void {
    const ch = this.ensureChannel();
    if (!ch) return;
    const event: ReviewInboxStoreSyncEvent = {
      kind,
      storeEpoch: meta.storeEpoch,
      persistenceMode: meta.persistenceMode,
      senderId: this.senderId,
      occurredAtIso: nowIso,
    };
    try {
      ch.postMessage(event);
    } catch {
      // Ignore closed channel errors
    }
  }

  public async read(params: {
    readonly activeLibraryGeneration: string;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxReadSnapshot>> {
    const db = this.getDb();
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (!db) {
      return {
        ok: true,
        data: {
          meta: createDefaultMeta(nowIso),
          receipts: [],
          pendingEvaluations: [],
          discardedExpiredCount: 0,
          discardedWrongGenerationCount: 0,
          discardedCorruptedCount: 0,
        },
      };
    }

    try {
      const nowMs = Date.parse(nowIso);
      const rawMeta = await db.meta.get('review-inbox-meta');
      const meta: ReviewInboxStoreMeta = isMetaValid(rawMeta)
        ? rawMeta
        : createDefaultMeta(nowIso);

      if (meta.persistenceMode === 'ram-only') {
        return {
          ok: true,
          data: {
            meta,
            receipts: [],
            pendingEvaluations: [],
            discardedExpiredCount: 0,
            discardedWrongGenerationCount: 0,
            discardedCorruptedCount: 0,
          },
        };
      }

      const allReceipts = await db.receipts.toArray();
      const validReceipts: PersistedReviewCoverageReceipt[] = [];
      const deleteReceiptKeys: string[] = [];
      let discardedExpiredCount = 0;
      let discardedWrongGenerationCount = 0;
      let discardedCorruptedCount = 0;

      for (const row of allReceipts) {
        if (!isReceiptValid(row)) {
          discardedCorruptedCount += 1;
          const maybeKey = (row as Partial<PersistedReviewCoverageReceipt>)?.receiptKey;
          if (typeof maybeKey === 'string') deleteReceiptKeys.push(maybeKey);
          continue;
        }
        if (isExpired(row.expiresAtIso, nowMs)) {
          discardedExpiredCount += 1;
          deleteReceiptKeys.push(row.receiptKey);
          continue;
        }
        if (row.libraryGeneration !== params.activeLibraryGeneration) {
          discardedWrongGenerationCount += 1;
          continue;
        }
        validReceipts.push(row);
      }

      if (deleteReceiptKeys.length > 0) {
        await db.receipts.bulkDelete(deleteReceiptKeys);
      }

      const validPending: PersistedPendingSavedReviewRow[] = [];
      if (meta.persistenceMode === 'receipts-and-pending-proposals') {
        const allPending = await db.pendingEvaluations.toArray();
        const deletePendingKeys: string[] = [];
        for (const row of allPending) {
          if (!isPendingRowValid(row)) {
            discardedCorruptedCount += 1;
            const maybeKey = (row as Partial<PersistedPendingSavedReviewRow>)?.evaluationKey;
            if (typeof maybeKey === 'string') deletePendingKeys.push(maybeKey);
            continue;
          }
          if (isExpired(row.expiresAtIso, nowMs)) {
            discardedExpiredCount += 1;
            deletePendingKeys.push(row.evaluationKey);
            continue;
          }
          if (row.libraryGeneration !== params.activeLibraryGeneration) {
            discardedWrongGenerationCount += 1;
            continue;
          }
          validPending.push(row);
        }
        if (deletePendingKeys.length > 0) {
          await db.pendingEvaluations.bulkDelete(deletePendingKeys);
        }
      }

      return {
        ok: true,
        data: {
          meta,
          receipts: validReceipts,
          pendingEvaluations: validPending,
          discardedExpiredCount,
          discardedWrongGenerationCount,
          discardedCorruptedCount,
        },
      };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Unable to read local review inbox store.',
      };
    }
  }

  public async setPersistenceMode(params: {
    readonly mode: ReviewInboxPersistenceMode;
    readonly ttlDays?: number;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (!db) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'IndexedDB is unavailable in this environment; staying in RAM-only mode.',
      };
    }
    try {
      const nextMeta = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          if (params.mode === 'ram-only') {
            await db.receipts.clear();
            await db.pendingEvaluations.clear();
          } else if (params.mode === 'receipts-only') {
            await db.pendingEvaluations.clear();
            await db.receipts.toCollection().modify({ hasRetainedPendingProposals: false });
          }
          const updated: ReviewInboxStoreMeta = {
            key: 'review-inbox-meta',
            schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
            persistenceMode: params.mode,
            storeEpoch: current.storeEpoch + 1,
            ttlDays: params.ttlDays ?? current.ttlDays,
            updatedAtIso: nowIso,
          };
          await db.meta.put(updated);
          return updated;
        },
      );
      this.broadcastSync('mode-changed', nextMeta, nowIso);
      return { ok: true, data: nextMeta };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to update review persistence mode.',
      };
    }
  }

  public async writeReceiptsAndProposals(params: {
    readonly expectedEpoch: number;
    readonly receipts: readonly PersistedReviewCoverageReceipt[];
    readonly pendingSavedEvaluations?: readonly SharedReviewTargetEvaluation[];
    readonly nowIso?: string;
  }): Promise<
    ReviewInboxStoreResult<{
      readonly writtenReceipts: number;
      readonly writtenPendingEvaluations: number;
      readonly storeEpoch: number;
    }>
  > {
    const db = this.getDb();
    if (!db) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'IndexedDB is unavailable in this environment.',
      };
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      let latestMeta: ReviewInboxStoreMeta | null = null;
      const result = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          latestMeta = current;
          if (current.persistenceMode === 'ram-only') {
            return {
              ok: false as const,
              errorCode: 'MODE_DISALLOWED' as const,
              errorMessage: 'Local review persistence is disabled (RAM-only mode).',
            };
          }
          if (current.storeEpoch !== params.expectedEpoch) {
            return {
              ok: false as const,
              errorCode: 'EPOCH_CONFLICT' as const,
              errorMessage: `Review store epoch mismatch: expected ${params.expectedEpoch}, current ${current.storeEpoch}.`,
            };
          }

          const expiresAtIso = computeExpiryIso(nowIso, current.ttlDays);
          const allowProposals =
            current.persistenceMode === 'receipts-and-pending-proposals';

          const pendingRows: PersistedPendingSavedReviewRow[] = [];
          const retainedReceiptKeys = new Set<string>();
          if (allowProposals && params.pendingSavedEvaluations) {
            for (const ev of params.pendingSavedEvaluations) {
              if (ev.identity.sourceKind !== 'saved-lexicon') continue;
              const validated = validateAndBuildPersistedSavedEvaluation(ev);
              if (!validated.ok) {
                return validated;
              }
              const sanitized = validated.data;
              const evaluationKey = formatPendingSavedEvaluationKey({
                libraryGeneration: sanitized.identity.libraryGeneration,
                targetId: sanitized.identity.targetId,
                reviewObjective: sanitized.objective,
              });
              const row: PersistedPendingSavedReviewRow = {
                evaluationKey,
                schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
                targetId: sanitized.identity.targetId,
                libraryGeneration: sanitized.identity.libraryGeneration,
                conceptRevision: sanitized.identity.conceptRevision ?? 0,
                contentDigest: sanitized.identity.contentDigest,
                reviewObjective: sanitized.objective,
                evaluation: sanitized,
                updatedAtIso: nowIso,
                expiresAtIso,
              };
              if (!isPendingRowValid(row)) {
                return {
                  ok: false as const,
                  errorCode: 'VALIDATION_ERROR' as const,
                  errorMessage: 'Pending saved review row failed strict schema validation.',
                };
              }
              pendingRows.push(row);
              retainedReceiptKeys.add(
                formatReviewReceiptKey({
                  sourceKind: 'saved-lexicon',
                  libraryGeneration: sanitized.identity.libraryGeneration,
                  targetId: sanitized.identity.targetId,
                  reviewObjective: sanitized.objective,
                }),
              );
            }
            if (pendingRows.length > 0) {
              const existingPendingKeys = new Set(
                (await db.pendingEvaluations.toCollection().primaryKeys()) as string[],
              );
              const netNewPending = new Set(
                pendingRows
                  .map((r) => r.evaluationKey)
                  .filter((k) => !existingPendingKeys.has(k)),
              ).size;
              if (
                existingPendingKeys.size + netNewPending >
                REVIEW_INBOX_MAX_PENDING_EVALUATIONS
              ) {
                return {
                  ok: false as const,
                  errorCode: 'QUOTA_EXCEEDED' as const,
                  errorMessage: `Retained pending evaluation quota (${REVIEW_INBOX_MAX_PENDING_EVALUATIONS}) exceeded.`,
                };
              }
            }
          }

          const normalizedReceipts: PersistedReviewCoverageReceipt[] = [];
          for (const r of params.receipts) {
            const built = buildAllowlistedReceipt(r, {
              allowProposals,
              hasRetainedPendingProposals:
                r.hasRetainedPendingProposals || retainedReceiptKeys.has(r.receiptKey),
              nowIso,
              expiresAtIso,
            });
            if (!isReceiptValid(built)) {
              return {
                ok: false as const,
                errorCode: 'VALIDATION_ERROR' as const,
                errorMessage: `Review coverage receipt "${r.receiptKey}" failed strict schema validation.`,
              };
            }
            normalizedReceipts.push(built);
          }

          if (normalizedReceipts.length > 0) {
            const existingReceiptKeys = new Set(
              (await db.receipts.toCollection().primaryKeys()) as string[],
            );
            const netNewReceipts = new Set(
              normalizedReceipts
                .map((r) => r.receiptKey)
                .filter((k) => !existingReceiptKeys.has(k)),
            ).size;
            if (existingReceiptKeys.size + netNewReceipts > REVIEW_INBOX_MAX_RECEIPT_ROWS) {
              return {
                ok: false as const,
                errorCode: 'QUOTA_EXCEEDED' as const,
                errorMessage: `Review receipt quota (${REVIEW_INBOX_MAX_RECEIPT_ROWS}) exceeded.`,
              };
            }
          }

          if (pendingRows.length > 0) {
            await db.pendingEvaluations.bulkPut(pendingRows);
          }
          if (normalizedReceipts.length > 0) {
            await db.receipts.bulkPut(normalizedReceipts);
          }

          return {
            ok: true as const,
            data: {
              writtenReceipts: normalizedReceipts.length,
              writtenPendingEvaluations: pendingRows.length,
              storeEpoch: current.storeEpoch,
            },
          };
        },
      );
      if (result.ok && latestMeta) {
        this.broadcastSync('written', latestMeta, nowIso);
      }
      return result;
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      return {
        ok: false,
        errorCode: name === 'QuotaExceededError' ? 'QUOTA_EXCEEDED' : 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to write local review inbox store.',
      };
    }
  }

  public async clearPendingProposals(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    if (!db) {
      return { ok: true, data: createDefaultMeta(nowIso) };
    }
    try {
      const updated = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          await db.pendingEvaluations.clear();
          await db.receipts.toCollection().modify({ hasRetainedPendingProposals: false });
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          const next: ReviewInboxStoreMeta = {
            ...current,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await db.meta.put(next);
          return next;
        },
      );
      this.broadcastSync('cleared-pending', updated, nowIso);
      return { ok: true, data: updated };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to clear retained pending proposals.',
      };
    }
  }

  public async clearCoverageReceipts(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    if (!db) {
      return { ok: true, data: createDefaultMeta(nowIso) };
    }
    try {
      const updated = await db.transaction('rw', db.meta, db.receipts, async () => {
        await db.receipts.clear();
        const rawCurrent = await db.meta.get('review-inbox-meta');
        const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
        const next: ReviewInboxStoreMeta = {
          ...current,
          storeEpoch: current.storeEpoch + 1,
          updatedAtIso: nowIso,
        };
        await db.meta.put(next);
        return next;
      });
      this.broadcastSync('cleared-receipts', updated, nowIso);
      return { ok: true, data: updated };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to clear review coverage receipts.',
      };
    }
  }

  public async clearAll(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    if (!db) {
      return { ok: true, data: createDefaultMeta(nowIso) };
    }
    try {
      const updated = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          await db.receipts.clear();
          await db.pendingEvaluations.clear();
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          const next: ReviewInboxStoreMeta = {
            ...current,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await db.meta.put(next);
          return next;
        },
      );
      this.broadcastSync('cleared-all', updated, nowIso);
      return { ok: true, data: updated };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to clear local review store.',
      };
    }
  }

  public async purgeWrongGeneration(
    activeLibraryGeneration: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>> {
    const db = this.getDb();
    if (!db) return { ok: true, data: { removedCount: 0 } };
    try {
      const removedCount = await db.transaction(
        'rw',
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const staleReceipts = await db.receipts
            .filter((r) => r.libraryGeneration !== activeLibraryGeneration)
            .primaryKeys();
          const stalePending = await db.pendingEvaluations
            .filter((p) => p.libraryGeneration !== activeLibraryGeneration)
            .primaryKeys();
          if (staleReceipts.length > 0) await db.receipts.bulkDelete(staleReceipts);
          if (stalePending.length > 0) await db.pendingEvaluations.bulkDelete(stalePending);
          return staleReceipts.length + stalePending.length;
        },
      );
      return { ok: true, data: { removedCount } };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to purge wrong-generation rows.',
      };
    }
  }
}

let sharedBrowserStore: DexieReviewInboxStore | null = null;

export function getBrowserReviewInboxStore(): DexieReviewInboxStore {
  if (!sharedBrowserStore) {
    sharedBrowserStore = new DexieReviewInboxStore();
  }
  return sharedBrowserStore;
}

export function buildReviewInboxExportReceipt(params: {
  readonly libraryGeneration: string;
  readonly persistenceMode: ReviewInboxPersistenceMode;
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly exportedAtIso?: string;
}): ReviewInboxExportReceiptV1 {
  return {
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    exportedAtIso: params.exportedAtIso ?? new Date().toISOString(),
    libraryGeneration: params.libraryGeneration,
    persistenceMode: params.persistenceMode,
    receipts: params.receipts.map((r) => ({ ...r })),
  };
}
