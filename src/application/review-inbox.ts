import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
  verifyCanonicalBatchOwnership,
  type ExpectedCanonicalOpSpec,
} from '@/domain/canonical-audit-ownership';
import {
  computeExpiryIso,
  formatReviewReceiptKey,
  REVIEW_INBOX_SCHEMA_VERSION,
  type PersistedPendingSavedReviewRow,
  type PersistedReviewCoverageReceipt,
  type PersistedTargetBatchReceipt,
  type PersistedTargetExpectedOpSpec,
  type ReviewInboxQueueStatus,
} from '@/domain/review-inbox-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import type {
  CanonicalApplicationReceiptStatus,
  ReviewFieldKind,
  ReviewObjective,
  ReviewTargetSourceKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import type { SharedReviewBatchGroup } from './shared-terminology-review';
import {
  computeSavedLexiconCoverageKey,
  type SavedLexiconReviewTarget,
} from './saved-lexicon-review';

/**
 * TF-AI-01 G02 & G03 — Shared AI Review Inbox Engine
 *
 * Unifies Discover and Saved Lexicon review state while preserving strictly orthogonal dimensions:
 * - Queue / AI execution state (`ready`, `queued`, `running`, `completed`, `failed`, `partial`, `unknown`, `cancelled`, `outdated`)
 * - Human decision state (`awaiting-human`, `partially-decided`, `fully-decided`, `deferred`, `result-not-retained`)
 * - Canonical application state (`not-applied`, `staged`, `approved-pending-commit`, `partial-commit`, `committed`, `failed-or-cancelled`, `stale-revision`)
 *
 * G02-F03 guarantees:
 * - Never marks a target `committed` from a single batch ID unless ALL relevant approved
 *   operations (`expectedOpIds` / multi-batch plan) are confirmed in canonical `snapshot.batches` + `snapshot.audit`.
 * - Never treats a staged or pending batch ID as proof of commit.
 * - Reconciles crash-after-canonical-commit against `snapshot.batches` and `snapshot.audit`
 *   matching `libraryGeneration`, revision, and operation identity without duplicate writes.
 */

export type InboxHumanDecisionBucket =
  | 'not-evaluated'
  | 'awaiting-human'
  | 'partially-decided'
  | 'fully-decided'
  | 'deferred'
  | 'result-not-retained';

export interface SharedReviewInboxItem {
  readonly itemKey: string; // `${sourceKind}::${targetId}`
  readonly sourceKind: ReviewTargetSourceKind;
  readonly targetId: string;
  readonly displaySurface: string;
  readonly reviewObjective: ReviewObjective;
  readonly queueStatus: ReviewInboxQueueStatus;
  readonly humanDecisionBucket: InboxHumanDecisionBucket;
  readonly canonicalApplicationStatus: CanonicalApplicationReceiptStatus;
  readonly appliedLibraryRevision?: number;
  readonly isOutdated: boolean;
  readonly outdatedReason?: string;
  readonly resultNotRetainedOnReload: boolean;
  readonly hasSuitabilityFlag: boolean;
  readonly hasUnresolvedFlag: boolean;
  readonly hasConflictOrProtectedWarning: boolean;
  readonly hasPartialCoverage: boolean;
  readonly missingFields: readonly ReviewFieldKind[];
  readonly pendingProposalCount: number;
  readonly acceptedUnappliedProposalCount: number;
  readonly evaluation?: SharedReviewTargetEvaluation;
  readonly receipt?: PersistedReviewCoverageReceipt;
}

export interface SharedReviewInboxCounts {
  readonly total: number;
  readonly ready: number;
  readonly queuedOrRunning: number;
  readonly awaitingHuman: number;
  readonly completed: number;
  readonly failedOrPartial: number;
  readonly unknownOrCancelled: number;
  readonly outdated: number;
  readonly resultNotRetained: number;
  readonly flagged: number;
  readonly unresolvedFlags: number;
  readonly conflicts: number;
  readonly partialCoverage: number;
  readonly unappliedApproved: number;
  readonly partialCommit: number;
  readonly committed: number;
}

export interface SharedReviewInboxFilter {
  readonly sourceKind?: 'all' | ReviewTargetSourceKind;
  readonly queueBucket?:
    | 'all'
    | 'ready'
    | 'queued-running'
    | 'awaiting-human'
    | 'completed'
    | 'failed-partial'
    | 'unknown-cancelled'
    | 'outdated'
    | 'result-not-retained';
  readonly missingField?: 'all' | 'any-missing' | ReviewFieldKind;
  readonly flagFilter?: 'all' | 'flagged-only' | 'unresolved-flags';
  readonly onlyConflicts?: boolean;
  readonly onlyPartialCoverage?: boolean;
  readonly onlyPendingDecisions?: boolean;
  readonly onlyUnappliedApproved?: boolean;
  readonly query?: string;
}

function uniqueStrings(values: readonly string[] | undefined): readonly string[] {
  if (!values || values.length === 0) return [];
  return Array.from(new Set(values.filter((v) => typeof v === 'string' && v.length > 0)));
}

/**
 * Converts a live `SharedReviewTargetEvaluation` into a minimal `PersistedReviewCoverageReceipt`
 * (strictly omitting raw manuscripts, prompts, and pending proposal text).
 */
export function buildCoverageReceiptFromEvaluation(params: {
  readonly evaluation: SharedReviewTargetEvaluation;
  readonly queueStatus: ReviewInboxQueueStatus;
  readonly committedBatchIds?: readonly string[];
  readonly pendingBatchIds?: readonly string[];
  readonly expectedOpIds?: readonly string[];
  readonly appliedOpIds?: readonly string[];
  readonly approvedProposalIds?: readonly string[];
  readonly appliedProposalIds?: readonly string[];
  readonly batchReceipts?: readonly PersistedTargetBatchReceipt[];
  readonly hasRetainedPendingProposals?: boolean;
  readonly nowIso?: string;
  readonly ttlDays?: number;
}): PersistedReviewCoverageReceipt {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const ev = params.evaluation;
  const receiptKey = formatReviewReceiptKey({
    sourceKind: ev.identity.sourceKind,
    libraryGeneration: ev.identity.libraryGeneration,
    targetId: ev.identity.targetId,
    reviewObjective: ev.objective,
  });
  return {
    receiptKey,
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    sourceKind: ev.identity.sourceKind,
    targetId: ev.identity.targetId,
    libraryGeneration: ev.identity.libraryGeneration,
    ...(ev.identity.conceptRevision !== undefined
      ? { conceptRevision: ev.identity.conceptRevision }
      : {}),
    contentDigest: ev.identity.contentDigest,
    reviewObjective: ev.objective,
    deepReview: ev.deepReview,
    providerId: ev.providerId,
    modelId: ev.modelId ?? 'local-rules-v1',
    requestedFields: [...(ev.requestedFields ?? [])],
    coveredFields: [...(ev.coveredFields ?? [])],
    isFullyFieldCovered: Boolean(ev.isFullyFieldCovered),
    queueStatus: params.queueStatus,
    canonicalApplicationStatus: ev.canonicalApplicationStatus ?? 'not-applied',
    committedBatchIds: [...uniqueStrings(params.committedBatchIds)],
    ...(params.pendingBatchIds && params.pendingBatchIds.length > 0
      ? { pendingBatchIds: [...uniqueStrings(params.pendingBatchIds)] }
      : {}),
    ...(params.expectedOpIds && params.expectedOpIds.length > 0
      ? { expectedOpIds: [...uniqueStrings(params.expectedOpIds)] }
      : {}),
    ...(params.appliedOpIds && params.appliedOpIds.length > 0
      ? { appliedOpIds: [...uniqueStrings(params.appliedOpIds)] }
      : {}),
    ...(params.approvedProposalIds && params.approvedProposalIds.length > 0
      ? { approvedProposalIds: [...uniqueStrings(params.approvedProposalIds)] }
      : {}),
    ...(params.appliedProposalIds && params.appliedProposalIds.length > 0
      ? { appliedProposalIds: [...uniqueStrings(params.appliedProposalIds)] }
      : {}),
    ...(params.batchReceipts && params.batchReceipts.length > 0
      ? { batchReceipts: params.batchReceipts.map((br) => ({ ...br, opIds: [...br.opIds], proposalIds: [...br.proposalIds] })) }
      : {}),
    ...(ev.appliedLibraryRevision !== undefined
      ? { appliedLibraryRevision: ev.appliedLibraryRevision }
      : {}),
    hasRetainedPendingProposals: Boolean(params.hasRetainedPendingProposals),
    updatedAtIso: nowIso,
    expiresAtIso: computeExpiryIso(nowIso, params.ttlDays),
  };
}

/**
 * Registers a planned multi-batch canonical approval on an existing receipt before commit.
 * Strictly marks pending batches as `pending` (`approved-pending-commit` or `partial-commit`
 * if earlier batches for this target already committed) and NEVER puts pending batchIds in
 * `committedBatchIds`.
 */
export function attachPlannedCanonicalBatchesToReceipt(params: {
  readonly receipt: PersistedReviewCoverageReceipt;
  readonly targetBatchSpecs: readonly {
    readonly batchId: string;
    readonly canonicalProposalDigest?: string;
    readonly expectedAppliedRevision?: number;
    readonly batchTotalOpCount?: number;
    readonly opIds: readonly string[];
    readonly expectedOps?: readonly PersistedTargetExpectedOpSpec[];
    readonly proposalIds: readonly string[];
  }[];
  readonly nowIso?: string;
}): PersistedReviewCoverageReceipt {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const existingCommittedSet = new Set(params.receipt.committedBatchIds);
  const existingBatchMap = new Map<string, PersistedTargetBatchReceipt>(
    (params.receipt.batchReceipts ?? []).map((b) => [b.batchId, b]),
  );

  const expectedOpSet = new Set(params.receipt.expectedOpIds ?? []);
  const approvedPropSet = new Set(params.receipt.approvedProposalIds ?? []);
  const pendingBatchSet = new Set(params.receipt.pendingBatchIds ?? []);

  for (const spec of params.targetBatchSpecs) {
    for (const opId of spec.opIds) expectedOpSet.add(opId);
    for (const pid of spec.proposalIds) approvedPropSet.add(pid);
    if (!existingCommittedSet.has(spec.batchId)) {
      pendingBatchSet.add(spec.batchId);
      existingBatchMap.set(spec.batchId, {
        batchId: spec.batchId,
        status: 'pending',
        ...(spec.canonicalProposalDigest !== undefined
          ? { canonicalProposalDigest: spec.canonicalProposalDigest }
          : {}),
        ...(spec.expectedAppliedRevision !== undefined
          ? { expectedAppliedRevision: spec.expectedAppliedRevision }
          : {}),
        ...(spec.batchTotalOpCount !== undefined
          ? { batchTotalOpCount: spec.batchTotalOpCount }
          : {}),
        opIds: [...uniqueStrings(spec.opIds)],
        ...(spec.expectedOps && spec.expectedOps.length > 0
          ? {
              expectedOps: spec.expectedOps.map((op) => ({
                opId: op.opId,
                kind: op.kind,
                recordIds: [...op.recordIds],
              })),
            }
          : {}),
        proposalIds: [...uniqueStrings(spec.proposalIds)],
      });
    }
  }

  const appliedOpSet = new Set(params.receipt.appliedOpIds ?? []);
  const expectedOpIds = Array.from(expectedOpSet);
  const committedSome = expectedOpIds.some((id) => appliedOpSet.has(id));
  const committedAll =
    expectedOpIds.length > 0 && expectedOpIds.every((id) => appliedOpSet.has(id));

  const nextStatus: CanonicalApplicationReceiptStatus = committedAll
    ? 'committed'
    : committedSome
      ? 'partial-commit'
      : 'approved-pending-commit';

  return {
    ...params.receipt,
    canonicalApplicationStatus: nextStatus,
    pendingBatchIds: Array.from(pendingBatchSet),
    expectedOpIds,
    approvedProposalIds: Array.from(approvedPropSet),
    batchReceipts: Array.from(existingBatchMap.values()),
    updatedAtIso: nowIso,
  };
}

/**
 * Applies a confirmed canonical batch commit to a target's receipt.
 * Transitions to `'committed'` ONLY when ALL expected approved operations are confirmed;
 * otherwise records `'partial-commit'` until remaining batches succeed.
 */
export function applyCommittedBatchToReceipt(params: {
  readonly receipt: PersistedReviewCoverageReceipt;
  readonly batchId: string;
  readonly canonicalProposalDigest?: string;
  readonly expectedAppliedRevision?: number;
  readonly batchTotalOpCount?: number;
  readonly committedOpIds?: readonly string[];
  readonly committedExpectedOps?: readonly PersistedTargetExpectedOpSpec[];
  readonly committedProposalIds?: readonly string[];
  readonly committedRevision: number;
  readonly nowIso?: string;
}): PersistedReviewCoverageReceipt {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const committedBatchSet = new Set(params.receipt.committedBatchIds);
  committedBatchSet.add(params.batchId);

  const pendingBatchSet = new Set(params.receipt.pendingBatchIds ?? []);
  pendingBatchSet.delete(params.batchId);

  const existingBatchMap = new Map<string, PersistedTargetBatchReceipt>(
    (params.receipt.batchReceipts ?? []).map((b) => [b.batchId, b]),
  );
  const existingBatch = existingBatchMap.get(params.batchId);
  const batchOpIds = uniqueStrings([
    ...(existingBatch?.opIds ?? []),
    ...(params.committedOpIds ?? []),
  ]);
  const batchPropIds = uniqueStrings([
    ...(existingBatch?.proposalIds ?? []),
    ...(params.committedProposalIds ?? []),
  ]);
  const mergedDigest =
    params.canonicalProposalDigest ?? existingBatch?.canonicalProposalDigest;
  const mergedExpectedRevision =
    params.expectedAppliedRevision ??
    existingBatch?.expectedAppliedRevision ??
    params.committedRevision;
  const mergedTotalOpCount =
    params.batchTotalOpCount ?? existingBatch?.batchTotalOpCount;
  const mergedExpectedOps =
    params.committedExpectedOps && params.committedExpectedOps.length > 0
      ? params.committedExpectedOps.map((op) => ({
          opId: op.opId,
          kind: op.kind,
          recordIds: [...op.recordIds],
        }))
      : existingBatch?.expectedOps;

  existingBatchMap.set(params.batchId, {
    batchId: params.batchId,
    status: 'committed',
    ...(mergedDigest !== undefined ? { canonicalProposalDigest: mergedDigest } : {}),
    ...(mergedExpectedRevision !== undefined
      ? { expectedAppliedRevision: mergedExpectedRevision }
      : {}),
    ...(mergedTotalOpCount !== undefined
      ? { batchTotalOpCount: mergedTotalOpCount }
      : {}),
    opIds: [...batchOpIds],
    ...(mergedExpectedOps && mergedExpectedOps.length > 0
      ? { expectedOps: mergedExpectedOps }
      : {}),
    proposalIds: [...batchPropIds],
    appliedLibraryRevision: params.committedRevision,
  });

  const appliedOpSet = new Set(params.receipt.appliedOpIds ?? []);
  for (const opId of batchOpIds) appliedOpSet.add(opId);

  const appliedPropSet = new Set(params.receipt.appliedProposalIds ?? []);
  for (const pid of batchPropIds) appliedPropSet.add(pid);

  const expectedOpIds = uniqueStrings([
    ...(params.receipt.expectedOpIds ?? []),
    ...batchOpIds,
  ]);
  const approvedProposalIds = uniqueStrings([
    ...(params.receipt.approvedProposalIds ?? []),
    ...batchPropIds,
  ]);

  const hasRemainingPendingBatch = pendingBatchSet.size > 0;
  const allExpectedOpsApplied =
    expectedOpIds.length > 0
      ? expectedOpIds.every((id) => appliedOpSet.has(id))
      : !hasRemainingPendingBatch;

  const nextStatus: CanonicalApplicationReceiptStatus =
    allExpectedOpsApplied && !hasRemainingPendingBatch
      ? 'committed'
      : 'partial-commit';

  const maxRev = Math.max(
    params.receipt.appliedLibraryRevision ?? 0,
    params.committedRevision,
  );

  return {
    ...params.receipt,
    canonicalApplicationStatus: nextStatus,
    committedBatchIds: Array.from(committedBatchSet),
    pendingBatchIds: Array.from(pendingBatchSet),
    expectedOpIds: expectedOpIds.length > 0 ? [...expectedOpIds] : undefined,
    appliedOpIds: appliedOpSet.size > 0 ? Array.from(appliedOpSet) : undefined,
    approvedProposalIds:
      approvedProposalIds.length > 0 ? [...approvedProposalIds] : undefined,
    appliedProposalIds:
      appliedPropSet.size > 0 ? Array.from(appliedPropSet) : undefined,
    batchReceipts: Array.from(existingBatchMap.values()),
    appliedLibraryRevision: maxRev,
    updatedAtIso: nowIso,
  };
}

/**
 * Reconciles persisted review receipts against the authoritative canonical `LibrarySnapshot`
 * after reload, multi-batch partial commit, stale-revision abort, or crash between stores.
 *
 * TF-HARDEN-01 Task A / G02-F03 fail-closed rules:
 * 1. Receipts from another `libraryGeneration` are strictly marked `'outdated'` and never committed.
 * 2. Every tracked `PersistedTargetBatchReceipt` MUST verify via `verifyCanonicalBatchOwnership`:
 *    - exact `canonicalProposalDigest` matching `snapshot.batches[].digest`
 *    - matching `generation === snapshot.libraryGeneration`
 *    - matching `appliedRevision` (when expected/recorded)
 *    - exact total batch audit count (when recorded)
 *    - exact `opId`, `kind`, `recordIds`, and `appliedRevision` for EVERY expected op of the target
 * 3. Legacy or missing-metadata receipts (missing `canonicalProposalDigest`, missing `expectedOps`,
 *    or bare batch-ID-only references without digest/audit specs) strictly FAIL CLOSED and never
 *    auto-reconcile to `'committed'`.
 * 4. A target is marked `'committed'` ONLY when ALL expected operations and ALL referenced batches
 *    pass full cryptographic + audit ownership verification; partial verification produces
 *    `'partial-commit'` with exact verified operations/revisions only.
 */
export function reconcileInboxReceiptsWithSnapshot(params: {
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly snapshot: LibrarySnapshot;
}): readonly PersistedReviewCoverageReceipt[] {
  return params.receipts.map((receipt) => {
    if (receipt.libraryGeneration !== params.snapshot.libraryGeneration) {
      return {
        ...receipt,
        queueStatus: 'outdated' as const,
      };
    }

    const expectedOpSet = new Set<string>(receipt.expectedOpIds ?? []);
    const batchReceiptsInput = receipt.batchReceipts ?? [];
    for (const br of batchReceiptsInput) {
      for (const opId of br.opIds) expectedOpSet.add(opId);
      for (const spec of br.expectedOps ?? []) expectedOpSet.add(spec.opId);
    }

    const allReferencedBatchIds = new Set<string>([
      ...receipt.committedBatchIds,
      ...(receipt.pendingBatchIds ?? []),
      ...batchReceiptsInput.map((b) => b.batchId),
    ]);

    const verifiedCommittedBatchIds: string[] = [];
    const remainingPendingBatchIds: string[] = [];
    const verifiedAppliedOpSet = new Set<string>();
    const verifiedAppliedPropSet = new Set<string>();
    let maxVerifiedRevision: number | undefined;

    const reconciledBatchReceipts: PersistedTargetBatchReceipt[] = [];
    const seenBatchReceipts = new Set<string>();

    // 1. Verify each per-batch receipt with strict fail-closed canonical digest + audit ownership.
    for (const br of batchReceiptsInput) {
      seenBatchReceipts.add(br.batchId);
      const expectedOps = br.expectedOps as readonly ExpectedCanonicalOpSpec[] | undefined;
      const expectedOpIdsFromSpecs = new Set((expectedOps ?? []).map((o) => o.opId));
      const allDeclaredOpsHaveSpecs =
        Boolean(expectedOps && expectedOps.length > 0) &&
        br.opIds.every((id) => expectedOpIdsFromSpecs.has(id));

      const ownership = allDeclaredOpsHaveSpecs
        ? verifyCanonicalBatchOwnership({
            snapshot: params.snapshot,
            batchId: br.batchId,
            expectedCanonicalProposalDigest: br.canonicalProposalDigest,
            expectedLibraryGeneration: params.snapshot.libraryGeneration,
            expectedAppliedRevision: br.expectedAppliedRevision ?? br.appliedLibraryRevision,
            expectedOps,
            mode: 'target-subset',
            expectedBatchTotalOpCount: br.batchTotalOpCount,
          })
        : {
            verified: false,
            reason: `Batch receipt ${br.batchId} lacks complete expectedOps metadata; failing closed.`,
            batchFound: false,
            digestMatches: false,
            generationMatches: false,
            revisionMatches: false,
            auditComplete: false,
            appliedRevision: undefined,
            matchedOpIds: [] as readonly string[],
          };

      if (ownership.verified && ownership.appliedRevision !== undefined) {
        verifiedCommittedBatchIds.push(br.batchId);
        for (const opId of ownership.matchedOpIds) verifiedAppliedOpSet.add(opId);
        for (const pid of br.proposalIds) verifiedAppliedPropSet.add(pid);
        if (
          maxVerifiedRevision === undefined ||
          ownership.appliedRevision > maxVerifiedRevision
        ) {
          maxVerifiedRevision = ownership.appliedRevision;
        }
        reconciledBatchReceipts.push({
          ...br,
          status: 'committed',
          appliedLibraryRevision: ownership.appliedRevision,
        });
      } else {
        remainingPendingBatchIds.push(br.batchId);
        reconciledBatchReceipts.push({
          ...br,
          status: br.status === 'committed' ? 'pending' : br.status,
          appliedLibraryRevision: undefined,
        });
      }
    }

    // 2. Any referenced batchId not backed by a verified batchReceipt with digest + expectedOps
    //    strictly fails closed (legacy batch-ID-only receipts cannot auto-reconcile).
    for (const batchId of allReferencedBatchIds) {
      if (seenBatchReceipts.has(batchId)) continue;
      remainingPendingBatchIds.push(batchId);
    }

    const expectedOpIds = Array.from(expectedOpSet);
    const hasExpectedOps = expectedOpIds.length > 0;
    const hasTrackedBatches = allReferencedBatchIds.size > 0;

    if (!hasExpectedOps && !hasTrackedBatches) {
      if (receipt.canonicalApplicationStatus === 'committed') {
        return {
          ...receipt,
          canonicalApplicationStatus: 'approved-pending-commit' as const,
          appliedLibraryRevision: undefined,
        };
      }
      return receipt;
    }

    let nextCanonicalStatus: CanonicalApplicationReceiptStatus;
    if (hasExpectedOps) {
      const confirmedCount = expectedOpIds.filter((id) =>
        verifiedAppliedOpSet.has(id),
      ).length;
      if (
        confirmedCount === expectedOpIds.length &&
        remainingPendingBatchIds.length === 0 &&
        verifiedCommittedBatchIds.length > 0
      ) {
        nextCanonicalStatus = 'committed';
      } else if (confirmedCount > 0) {
        nextCanonicalStatus = 'partial-commit';
      } else if (
        receipt.canonicalApplicationStatus === 'staged' ||
        receipt.canonicalApplicationStatus === 'failed-or-cancelled' ||
        receipt.canonicalApplicationStatus === 'stale-revision'
      ) {
        nextCanonicalStatus = receipt.canonicalApplicationStatus;
      } else {
        nextCanonicalStatus = 'approved-pending-commit';
      }
    } else if (
      verifiedCommittedBatchIds.length > 0 &&
      remainingPendingBatchIds.length === 0
    ) {
      nextCanonicalStatus = 'committed';
    } else if (verifiedCommittedBatchIds.length > 0) {
      nextCanonicalStatus = 'partial-commit';
    } else if (
      receipt.canonicalApplicationStatus === 'staged' ||
      receipt.canonicalApplicationStatus === 'failed-or-cancelled' ||
      receipt.canonicalApplicationStatus === 'stale-revision'
    ) {
      nextCanonicalStatus = receipt.canonicalApplicationStatus;
    } else {
      nextCanonicalStatus = 'approved-pending-commit';
    }

    return {
      ...receipt,
      canonicalApplicationStatus: nextCanonicalStatus,
      committedBatchIds: [...uniqueStrings(verifiedCommittedBatchIds)],
      ...(remainingPendingBatchIds.length > 0
        ? { pendingBatchIds: [...uniqueStrings(remainingPendingBatchIds)] }
        : { pendingBatchIds: undefined }),
      ...(expectedOpIds.length > 0 ? { expectedOpIds } : {}),
      ...(verifiedAppliedOpSet.size > 0
        ? { appliedOpIds: Array.from(verifiedAppliedOpSet) }
        : { appliedOpIds: undefined }),
      ...(verifiedAppliedPropSet.size > 0
        ? { appliedProposalIds: Array.from(verifiedAppliedPropSet) }
        : { appliedProposalIds: undefined }),
      ...(reconciledBatchReceipts.length > 0
        ? { batchReceipts: reconciledBatchReceipts }
        : {}),
      ...(maxVerifiedRevision !== undefined
        ? { appliedLibraryRevision: maxVerifiedRevision }
        : { appliedLibraryRevision: undefined }),
    };
  });
}

/**
 * Filters out any planned canonical batches that have ALREADY been committed in `snapshot`
 * by verifying exact `libraryGeneration`, exact `canonicalProposalDigest`, exact total audit
 * membership, and exact `opId` + `kind` + `recordIds` + `appliedRevision` (TF-HARDEN-01 Task A).
 */
export function filterUncommittedSharedReviewBatches(params: {
  readonly batchGroups: readonly SharedReviewBatchGroup[];
  readonly snapshot: LibrarySnapshot;
}): {
  readonly uncommittedBatches: readonly SharedReviewBatchGroup[];
  readonly alreadyCommittedBatches: readonly SharedReviewBatchGroup[];
} {
  const uncommittedBatches: SharedReviewBatchGroup[] = [];
  const alreadyCommittedBatches: SharedReviewBatchGroup[] = [];

  for (const bg of params.batchGroups) {
    const expectedCanonicalProposalDigest = computeCanonicalProposalDigestSync(
      bg.batchPayload,
    );
    const expectedOps = buildExpectedCanonicalOpSpecs(bg.batchPayload, params.snapshot);
    const ownership = verifyCanonicalBatchOwnership({
      snapshot: params.snapshot,
      batchId: bg.batchPayload.batchId,
      expectedCanonicalProposalDigest,
      expectedLibraryGeneration: bg.batchPayload.libraryGeneration,
      expectedOps,
      mode: 'full-batch',
    });

    if (ownership.verified) {
      alreadyCommittedBatches.push(bg);
    } else {
      uncommittedBatches.push(bg);
    }
  }

  return { uncommittedBatches, alreadyCommittedBatches };
}

/**
 * Reconciles retained pending Saved Lexicon evaluations against the current `LibrarySnapshot`
 * and current `SavedLexiconReviewTarget` digests.
 * Marks any evaluation whose target concept is missing/inactive, whose `libraryGeneration`
 * differs, or whose `contentDigest` / `conceptRevision` changed as outdated (stale) so stale
 * proposals can never be silently applied.
 */
export function reconcilePendingSavedEvaluationsWithTargets(params: {
  readonly pendingRows: readonly PersistedPendingSavedReviewRow[];
  readonly currentTargets: readonly SavedLexiconReviewTarget[];
  readonly activeLibraryGeneration: string;
}): {
  readonly freshEvaluations: readonly SharedReviewTargetEvaluation[];
  readonly outdatedEvaluations: readonly SharedReviewTargetEvaluation[];
} {
  const targetById = new Map(params.currentTargets.map((t) => [t.conceptId, t]));
  const freshEvaluations: SharedReviewTargetEvaluation[] = [];
  const outdatedEvaluations: SharedReviewTargetEvaluation[] = [];

  for (const row of params.pendingRows) {
    const liveTarget = targetById.get(row.targetId);
    const isFresh =
      row.libraryGeneration === params.activeLibraryGeneration &&
      Boolean(liveTarget) &&
      liveTarget!.conceptRevision === row.conceptRevision &&
      liveTarget!.relevantContentDigest === row.contentDigest;

    if (isFresh) {
      freshEvaluations.push(row.evaluation);
    } else {
      outdatedEvaluations.push(row.evaluation);
    }
  }

  return { freshEvaluations, outdatedEvaluations };
}

/**
 * Builds the exact set of covered target signatures from both in-memory evaluations and
 * persisted coverage receipts (strictly requiring `isFullyFieldCovered === true`,
 * `queueStatus === 'completed'`, matching `libraryGeneration`, and non-outdated digest).
 * Used to exclude already-reviewed items when selecting the next batch (e.g., 300 today -> 200 new tomorrow).
 */
export function buildCoverageIndexFromInbox(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly currentSavedTargets: readonly SavedLexiconReviewTarget[];
  readonly activeLibraryGeneration: string;
}): ReadonlySet<string> {
  const covered = new Set<string>();
  const savedTargetById = new Map(params.currentSavedTargets.map((t) => [t.conceptId, t]));

  for (const ev of params.evaluations) {
    if (ev.identity.libraryGeneration !== params.activeLibraryGeneration) continue;
    if (!ev.isFullyFieldCovered) continue;
    if (ev.identity.sourceKind === 'saved-lexicon') {
      const live = savedTargetById.get(ev.identity.targetId);
      if (!live || live.relevantContentDigest !== ev.identity.contentDigest) continue;
      covered.add(
        computeSavedLexiconCoverageKey({
          conceptId: ev.identity.targetId,
          contentDigest: ev.identity.contentDigest,
          reviewObjective: ev.objective,
          requestedFields: ev.requestedFields ?? [],
        }),
      );
    }
  }

  for (const r of params.receipts) {
    if (r.libraryGeneration !== params.activeLibraryGeneration) continue;
    if (r.queueStatus !== 'completed' || !r.isFullyFieldCovered) continue;
    if (r.sourceKind === 'saved-lexicon') {
      const live = savedTargetById.get(r.targetId);
      if (!live || live.relevantContentDigest !== r.contentDigest) continue;
      covered.add(
        computeSavedLexiconCoverageKey({
          conceptId: r.targetId,
          contentDigest: r.contentDigest,
          reviewObjective: r.reviewObjective,
          requestedFields: r.requestedFields,
        }),
      );
    }
  }

  return covered;
}

function classifyHumanDecisionBucket(
  ev: SharedReviewTargetEvaluation | undefined,
  resultNotRetained: boolean,
): InboxHumanDecisionBucket {
  if (resultNotRetained) return 'result-not-retained';
  if (!ev) return 'not-evaluated';

  const actionable = ev.fieldProposals.filter(
    (fp) => fp.status === 'proposed' || fp.status === 'conflict-flagged',
  );
  if (actionable.length === 0) {
    return ev.suitability.classification !== 'suitable' &&
      ev.suitability.humanDecision === 'pending'
      ? 'awaiting-human'
      : 'fully-decided';
  }

  const pendingCount = actionable.filter((fp) => fp.humanDecision === 'pending').length;
  const deferredCount = actionable.filter((fp) => fp.humanDecision === 'defer').length;

  if (pendingCount === actionable.length) return 'awaiting-human';
  if (pendingCount === 0 && deferredCount === actionable.length) return 'deferred';
  if (pendingCount === 0 && deferredCount === 0) return 'fully-decided';
  return 'partially-decided';
}

/**
 * Projects a unified Shared AI Review Inbox over:
 * - Current Saved Lexicon targets
 * - Live in-memory evaluations (Saved Lexicon + Discover)
 * - Active queue packet statuses (queued / running / failed / unknown / cancelled)
 * - Persisted coverage receipts (including truthful `"result-not-retained"` after reload)
 *
 * Uses a single O(N) pass for counts to remain responsive on large inventories (2,000+ targets).
 */
export function projectSharedReviewInbox(params: {
  readonly savedTargets: readonly SavedLexiconReviewTarget[];
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly activeQueueStatusByTargetId?: ReadonlyMap<string, ReviewInboxQueueStatus>;
  readonly activeLibraryGeneration: string;
  readonly activeObjective: ReviewObjective;
}): {
  readonly items: readonly SharedReviewInboxItem[];
  readonly counts: SharedReviewInboxCounts;
} {
  const evalByKey = new Map<string, SharedReviewTargetEvaluation>();
  for (const ev of params.evaluations) {
    evalByKey.set(`${ev.identity.sourceKind}::${ev.identity.targetId}`, ev);
  }

  const receiptByKey = new Map<string, PersistedReviewCoverageReceipt>();
  for (const r of params.receipts) {
    const key = `${r.sourceKind}::${r.targetId}`;
    const existing = receiptByKey.get(key);
    if (
      !existing ||
      (r.reviewObjective === params.activeObjective &&
        existing.reviewObjective !== params.activeObjective) ||
      r.updatedAtIso > existing.updatedAtIso
    ) {
      receiptByKey.set(key, r);
    }
  }

  const savedTargetById = new Map(params.savedTargets.map((t) => [t.conceptId, t]));
  const items: SharedReviewInboxItem[] = [];
  const seenKeys = new Set<string>();

  // 1. Saved Lexicon targets
  for (const target of params.savedTargets) {
    const key = `saved-lexicon::${target.conceptId}`;
    seenKeys.add(key);
    const ev = evalByKey.get(key);
    const receipt = receiptByKey.get(key);
    const liveQueue = params.activeQueueStatusByTargetId?.get(target.conceptId);

    let isOutdated = false;
    let outdatedReason: string | undefined;
    if (ev) {
      if (ev.identity.libraryGeneration !== params.activeLibraryGeneration) {
        isOutdated = true;
        outdatedReason = 'Library generation changed since review.';
      } else if (
        ev.identity.contentDigest !== target.relevantContentDigest ||
        (ev.identity.conceptRevision !== undefined &&
          ev.identity.conceptRevision !== target.conceptRevision)
      ) {
        isOutdated = true;
        outdatedReason = 'Concept fields changed after this review was produced.';
      }
    } else if (receipt) {
      if (receipt.libraryGeneration !== params.activeLibraryGeneration) {
        isOutdated = true;
        outdatedReason = 'Receipt belongs to a different library generation.';
      } else if (receipt.contentDigest !== target.relevantContentDigest) {
        isOutdated = true;
        outdatedReason = 'Concept fields changed since the last covered review receipt.';
      }
    }

    const resultNotRetainedOnReload = Boolean(
      !ev &&
        receipt &&
        receipt.queueStatus === 'completed' &&
        !receipt.hasRetainedPendingProposals &&
        receipt.canonicalApplicationStatus !== 'committed',
    );

    let queueStatus: ReviewInboxQueueStatus = 'ready';
    if (liveQueue) {
      queueStatus = liveQueue;
    } else if (isOutdated) {
      queueStatus = 'outdated';
    } else if (ev) {
      queueStatus = ev.isFullyFieldCovered ? 'completed' : 'partial';
    } else if (receipt) {
      queueStatus = receipt.queueStatus;
    }

    const canonicalApplicationStatus: CanonicalApplicationReceiptStatus =
      receipt?.canonicalApplicationStatus ?? ev?.canonicalApplicationStatus ?? 'not-applied';
    const appliedLibraryRevision =
      receipt?.appliedLibraryRevision ?? ev?.appliedLibraryRevision;

    const hasSuitabilityFlag = Boolean(
      (ev && ev.suitability.classification !== 'suitable') ||
        target.inDuplicateCluster ||
        target.homonymSiblingCount > 0,
    );
    const hasUnresolvedFlag = Boolean(
      ev &&
        ev.suitability.classification !== 'suitable' &&
        ev.suitability.humanDecision === 'pending',
    );
    const hasConflictOrProtectedWarning = Boolean(
      ev?.fieldProposals.some((fp) => fp.hasConflict || fp.isProtectedNotation) ||
        target.hasProtectedExpression,
    );
    const hasPartialCoverage = Boolean(
      (ev && !ev.isFullyFieldCovered) || (receipt && !receipt.isFullyFieldCovered),
    );
    const pendingProposalCount = ev
      ? ev.fieldProposals.filter(
          (fp) =>
            (fp.status === 'proposed' || fp.status === 'conflict-flagged') &&
            fp.humanDecision === 'pending',
        ).length
      : 0;
    const acceptedUnappliedProposalCount =
      ev && canonicalApplicationStatus !== 'committed'
        ? ev.fieldProposals.filter(
            (fp) => fp.humanDecision === 'accept' || fp.humanDecision === 'edit',
          ).length
        : 0;

    items.push({
      itemKey: key,
      sourceKind: 'saved-lexicon',
      targetId: target.conceptId,
      displaySurface: target.displaySurface,
      reviewObjective: ev?.objective ?? receipt?.reviewObjective ?? params.activeObjective,
      queueStatus,
      humanDecisionBucket: classifyHumanDecisionBucket(ev, resultNotRetainedOnReload),
      canonicalApplicationStatus,
      appliedLibraryRevision,
      isOutdated,
      outdatedReason,
      resultNotRetainedOnReload,
      hasSuitabilityFlag,
      hasUnresolvedFlag,
      hasConflictOrProtectedWarning,
      hasPartialCoverage,
      missingFields: target.missingFields,
      pendingProposalCount,
      acceptedUnappliedProposalCount,
      evaluation: ev,
      receipt,
    });
  }

  // 2. Discover (or any other) evaluations / receipts in the unified Inbox
  for (const [key, ev] of evalByKey.entries()) {
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const receipt = receiptByKey.get(key);
    const isOutdated = ev.identity.libraryGeneration !== params.activeLibraryGeneration;
    const queueStatus: ReviewInboxQueueStatus = isOutdated
      ? 'outdated'
      : ev.isFullyFieldCovered
        ? 'completed'
        : 'partial';
    const canonicalStatus =
      receipt?.canonicalApplicationStatus ?? ev.canonicalApplicationStatus ?? 'not-applied';

    items.push({
      itemKey: key,
      sourceKind: ev.identity.sourceKind,
      targetId: ev.identity.targetId,
      displaySurface: ev.displaySurface,
      reviewObjective: ev.objective,
      queueStatus,
      humanDecisionBucket: classifyHumanDecisionBucket(ev, false),
      canonicalApplicationStatus: canonicalStatus,
      appliedLibraryRevision: receipt?.appliedLibraryRevision ?? ev.appliedLibraryRevision,
      isOutdated,
      outdatedReason: isOutdated ? 'Library generation changed.' : undefined,
      resultNotRetainedOnReload: false,
      hasSuitabilityFlag: ev.suitability.classification !== 'suitable',
      hasUnresolvedFlag:
        ev.suitability.classification !== 'suitable' &&
        ev.suitability.humanDecision === 'pending',
      hasConflictOrProtectedWarning: ev.fieldProposals.some(
        (fp) => fp.hasConflict || fp.isProtectedNotation,
      ),
      hasPartialCoverage: !ev.isFullyFieldCovered,
      missingFields: ev.fieldProposals
        .filter((fp) => fp.originalValue === null)
        .map((fp) => fp.fieldKind),
      pendingProposalCount: ev.fieldProposals.filter(
        (fp) =>
          (fp.status === 'proposed' || fp.status === 'conflict-flagged') &&
          fp.humanDecision === 'pending',
      ).length,
      acceptedUnappliedProposalCount:
        canonicalStatus !== 'committed'
          ? ev.fieldProposals.filter(
              (fp) => fp.humanDecision === 'accept' || fp.humanDecision === 'edit',
            ).length
          : 0,
      evaluation: ev,
      receipt,
    });
  }

  // 3. Orphan receipts (e.g. Discover receipts after reload where pending values were NOT retained)
  for (const [key, receipt] of receiptByKey.entries()) {
    if (seenKeys.has(key)) continue;
    if (receipt.sourceKind === 'saved-lexicon' && !savedTargetById.has(receipt.targetId)) {
      continue;
    }
    seenKeys.add(key);
    const isOutdated = receipt.libraryGeneration !== params.activeLibraryGeneration;
    const resultNotRetained =
      receipt.queueStatus === 'completed' &&
      !receipt.hasRetainedPendingProposals &&
      receipt.canonicalApplicationStatus !== 'committed';

    items.push({
      itemKey: key,
      sourceKind: receipt.sourceKind,
      targetId: receipt.targetId,
      displaySurface: `${receipt.sourceKind === 'discover-run' ? 'Discover' : 'Concept'} ${receipt.targetId}`,
      reviewObjective: receipt.reviewObjective,
      queueStatus: isOutdated ? 'outdated' : receipt.queueStatus,
      humanDecisionBucket: resultNotRetained ? 'result-not-retained' : 'not-evaluated',
      canonicalApplicationStatus: receipt.canonicalApplicationStatus,
      appliedLibraryRevision: receipt.appliedLibraryRevision,
      isOutdated,
      outdatedReason: isOutdated ? 'Library generation changed.' : undefined,
      resultNotRetainedOnReload: resultNotRetained,
      hasSuitabilityFlag: false,
      hasUnresolvedFlag: false,
      hasConflictOrProtectedWarning: false,
      hasPartialCoverage: !receipt.isFullyFieldCovered,
      missingFields: [],
      pendingProposalCount: 0,
      acceptedUnappliedProposalCount: 0,
      receipt,
    });
  }

  let ready = 0;
  let queuedOrRunning = 0;
  let awaitingHuman = 0;
  let completed = 0;
  let failedOrPartial = 0;
  let unknownOrCancelled = 0;
  let outdated = 0;
  let resultNotRetained = 0;
  let flagged = 0;
  let unresolvedFlags = 0;
  let conflicts = 0;
  let partialCoverage = 0;
  let unappliedApproved = 0;
  let partialCommit = 0;
  let committed = 0;

  for (const item of items) {
    if (item.queueStatus === 'ready') ready += 1;
    else if (item.queueStatus === 'queued' || item.queueStatus === 'running') queuedOrRunning += 1;
    else if (item.queueStatus === 'completed') completed += 1;
    else if (item.queueStatus === 'failed' || item.queueStatus === 'partial') failedOrPartial += 1;
    else if (item.queueStatus === 'unknown' || item.queueStatus === 'cancelled') unknownOrCancelled += 1;

    if (
      item.humanDecisionBucket === 'awaiting-human' ||
      item.humanDecisionBucket === 'partially-decided'
    ) {
      awaitingHuman += 1;
    }
    if (item.isOutdated || item.queueStatus === 'outdated') outdated += 1;
    if (item.resultNotRetainedOnReload) resultNotRetained += 1;
    if (item.hasSuitabilityFlag) flagged += 1;
    if (item.hasUnresolvedFlag) unresolvedFlags += 1;
    if (item.hasConflictOrProtectedWarning) conflicts += 1;
    if (item.hasPartialCoverage) partialCoverage += 1;
    if (item.acceptedUnappliedProposalCount > 0) unappliedApproved += 1;
    if (item.canonicalApplicationStatus === 'partial-commit') partialCommit += 1;
    if (item.canonicalApplicationStatus === 'committed') committed += 1;
  }

  const counts: SharedReviewInboxCounts = {
    total: items.length,
    ready,
    queuedOrRunning,
    awaitingHuman,
    completed,
    failedOrPartial,
    unknownOrCancelled,
    outdated,
    resultNotRetained,
    flagged,
    unresolvedFlags,
    conflicts,
    partialCoverage,
    unappliedApproved,
    partialCommit,
    committed,
  };

  return { items, counts };
}

/**
 * Applies strictly orthogonal Shared Review Inbox filters without mutating the underlying items.
 */
export function filterSharedReviewInboxItems(
  items: readonly SharedReviewInboxItem[],
  filter: SharedReviewInboxFilter,
): readonly SharedReviewInboxItem[] {
  const q = filter.query?.trim().toLowerCase() ?? '';
  return items.filter((item) => {
    if (filter.sourceKind && filter.sourceKind !== 'all' && item.sourceKind !== filter.sourceKind) {
      return false;
    }
    if (filter.queueBucket && filter.queueBucket !== 'all') {
      switch (filter.queueBucket) {
        case 'ready':
          if (item.queueStatus !== 'ready') return false;
          break;
        case 'queued-running':
          if (item.queueStatus !== 'queued' && item.queueStatus !== 'running') return false;
          break;
        case 'awaiting-human':
          if (
            item.humanDecisionBucket !== 'awaiting-human' &&
            item.humanDecisionBucket !== 'partially-decided'
          ) {
            return false;
          }
          break;
        case 'completed':
          if (item.queueStatus !== 'completed') return false;
          break;
        case 'failed-partial':
          if (item.queueStatus !== 'failed' && item.queueStatus !== 'partial') return false;
          break;
        case 'unknown-cancelled':
          if (item.queueStatus !== 'unknown' && item.queueStatus !== 'cancelled') return false;
          break;
        case 'outdated':
          if (!item.isOutdated && item.queueStatus !== 'outdated') return false;
          break;
        case 'result-not-retained':
          if (!item.resultNotRetainedOnReload) return false;
          break;
      }
    }
    if (filter.missingField && filter.missingField !== 'all') {
      if (filter.missingField === 'any-missing') {
        if (item.missingFields.length === 0) return false;
      } else if (!item.missingFields.includes(filter.missingField)) {
        return false;
      }
    }
    if (filter.flagFilter === 'flagged-only' && !item.hasSuitabilityFlag) return false;
    if (filter.flagFilter === 'unresolved-flags' && !item.hasUnresolvedFlag) return false;
    if (filter.onlyConflicts && !item.hasConflictOrProtectedWarning) return false;
    if (filter.onlyPartialCoverage && !item.hasPartialCoverage) return false;
    if (filter.onlyPendingDecisions && item.pendingProposalCount === 0) return false;
    if (filter.onlyUnappliedApproved && item.acceptedUnappliedProposalCount === 0) return false;
    if (q && !item.displaySurface.toLowerCase().includes(q) && !item.targetId.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });
}
