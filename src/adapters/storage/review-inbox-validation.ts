import {
  formatPendingSavedEvaluationKey,
  formatReviewReceiptKey,
  REVIEW_INBOX_MAX_BATCH_RECEIPTS_PER_TARGET,
  REVIEW_INBOX_MAX_CONFLICT_REASON_LENGTH,
  REVIEW_INBOX_MAX_CONTEXT_LENGTH,
  REVIEW_INBOX_MAX_DEFINITION_LENGTH,
  REVIEW_INBOX_MAX_EXPRESSION_LENGTH,
  REVIEW_INBOX_MAX_OP_IDS_PER_RECEIPT,
  REVIEW_INBOX_MAX_PROPOSALS_PER_EVALUATION,
  REVIEW_INBOX_MAX_RATIONALE_LENGTH,
  REVIEW_INBOX_SCHEMA_VERSION,
  type PersistedPendingSavedReviewRow,
  type PersistedReviewCoverageReceipt,
  type PersistedTargetBatchReceipt,
  type PersistedTargetExpectedOpSpec,
  type ReviewInboxPersistenceMode,
  type ReviewInboxQueueStatus,
  type ReviewInboxStoreMeta,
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
import type { ReviewInboxStoreResult } from './review-inbox-store-result';

// ---------------------------------------------------------------------------
// Shared validation constants and primitive guards
// ---------------------------------------------------------------------------

export const VALID_PERSISTENCE_MODES = new Set<ReviewInboxPersistenceMode>([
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


// ---------------------------------------------------------------------------
// Write-side allowlist builders (strictly separate from read-side validators)
// ---------------------------------------------------------------------------

export function isIsoDateString(val: unknown): val is string {
  return typeof val === 'string' && val.length >= 10 && val.length <= 64 && Number.isFinite(Date.parse(val));
}

export function isBoundedString(val: unknown, maxLen: number, allowEmpty = false): val is string {
  if (typeof val !== 'string') return false;
  if (!allowEmpty && val.length === 0) return false;
  return val.length <= maxLen;
}

export function containsForbiddenKeyRecursive(value: unknown, depth = 0): boolean {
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

export function buildAllowlistedReceipt(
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


// ---------------------------------------------------------------------------
// Read-side strict persisted row validators
// ---------------------------------------------------------------------------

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

