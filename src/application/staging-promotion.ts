import {
  approveChange,
  applyChange,
  listLibrary,
  proposeChange,
} from './library';
import { reconcileSharedReviewBatchAgainstSnapshot } from './shared-terminology-review';
import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
  isSha256HexDigest,
  verifyCanonicalBatchOwnership,
  type ExpectedCanonicalOpSpec,
} from '@/domain/canonical-audit-ownership';
import {
  MAX_CHANGE_OPS_PER_BATCH,
  type Approval,
  type ChangePayload,
  type ProposedChange,
} from '@/domain/changes';
import type { LibraryRepository } from '@/domain/repository';
import type { PreCommitBackupProof } from '@/domain/review-guard';
import type { LibrarySnapshot } from '@/domain/schema';
import type {
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import {
  attachPendingPromotionManifestToCollection,
  computeStagedRowWorkingDigestSync,
  recordStagingPromotionBatchReceiptOnCollection,
  type StagingCollectionRecord,
  type StagingExpectedCanonicalOpSpec,
  type StagingPendingPromotionBatchSpec,
  type StagingPendingPromotionManifest,
  type StagingPersistenceMode,
  type StagingPromotionBatchReceipt,
  type StagingRowPromotionStatus,
} from '@/domain/staging-collections';
import {
  approveStagingPromotionPlan,
  createStagingPromotionBackupOffer,
  isStagingBackupProofValidForPlan,
  verifyStagingPreCommitBackupAuthorization,
  verifyStagingPromotionPlanApproval,
} from './staging-promotion/approval';
import {
  verifyAndDeriveCanonicalStagingBatchAttribution,
  type CanonicalStagingBatchAttributionResult,
} from './staging-promotion/attribution';
import type {
  AuthoritativeStagingCollectionState,
  FiveLayerRowInspectorView,
  StagingApprovedRowSpec,
  StagingPromotionBatchPlan,
  StagingPromotionExcludedRow,
  StagingPromotionExecutionResult,
  StagingPromotionPlan,
  StagingPromotionPlanApproval,
  StagingPromotionPreviewRow,
  StagingPromotionReconciliationCheck,
} from './staging-promotion/contracts';
import { buildStagingPromotionPlan } from './staging-promotion/planning';
import {
  computeStagingEvaluationCompositeKey,
  hasValidStagingSourceProvenance,
  isStagingRowEvaluationFresh,
  projectRowToFiveLayerInspector,
} from './staging-promotion/row-selection';

/**
 * TF-AI-01 G05 — 5-Layer Inspector, Selective Canonical Promotion Planner,
 * and Crash-Safe Canonical Receipt Reconciliation.
 *
 * Enforces:
 * - Zero direct IndexedDB / canonical writes outside `applyChange(repo, proposal, approval)`.
 * - Exact preservation of unselected canonical arrays & protected scientific notation.
 * - No silent auto-promotion, duplicate overwrites, or unapproved concept fabrication.
 * - <= 250 operations per `ChangePayload` batch without splitting dependent concept ops.
 * - Deterministic reconciliation against `snapshot.batches` and `snapshot.audit` before
 *   retrying after an interrupted receipt save so duplicate canonical writes never happen.
 */

export type {
  AuthoritativeStagingCollectionState,
  FiveLayerRowInspectorView,
  StagingApprovedRowSpec,
  StagingPromotionBatchPlan,
  StagingPromotionExcludedRow,
  StagingPromotionExecutionResult,
  StagingPromotionPlan,
  StagingPromotionPlanApproval,
  StagingPromotionPreviewRow,
  StagingPromotionReconciliationCheck,
};

export {
  approveStagingPromotionPlan,
  buildStagingPromotionPlan,
  computeStagingEvaluationCompositeKey,
  createStagingPromotionBackupOffer,
  hasValidStagingSourceProvenance,
  isStagingBackupProofValidForPlan,
  isStagingRowEvaluationFresh,
  projectRowToFiveLayerInspector,
  verifyStagingPreCommitBackupAuthorization,
  verifyStagingPromotionPlanApproval,
};

function verifyBatchInCanonicalSnapshot(params: {
  readonly batchId: string;
  readonly expectedOps: readonly ExpectedCanonicalOpSpec[];
  readonly expectedPayloadDigest: string | undefined;
  readonly expectedAppliedRevision?: number;
  readonly snapshot: LibrarySnapshot;
}):
  | {
      readonly verified: true;
      readonly committedRevision: number;
      readonly committedAtIso: string;
    }
  | { readonly verified: false; readonly reason: string } {
  const ownership = verifyCanonicalBatchOwnership({
    snapshot: params.snapshot,
    batchId: params.batchId,
    expectedCanonicalProposalDigest: params.expectedPayloadDigest,
    expectedLibraryGeneration: params.snapshot.libraryGeneration,
    expectedAppliedRevision: params.expectedAppliedRevision,
    expectedOps: params.expectedOps,
    mode: 'full-batch',
  });
  if (!ownership.verified || ownership.appliedRevision === undefined) {
    return { verified: false, reason: ownership.reason };
  }
  const firstOpId = params.expectedOps[0]?.opId;
  const firstAuditEntry = params.snapshot.audit.find(
    (entry) => entry.batchId === params.batchId && entry.opId === firstOpId,
  );
  return {
    verified: true,
    committedRevision: ownership.appliedRevision,
    committedAtIso: firstAuditEntry?.approvedAt || new Date().toISOString(),
  };
}

function getExpectedOpsForBatchPlan(
  batchPlan: StagingPromotionBatchPlan,
  snapshot: LibrarySnapshot,
): readonly ExpectedCanonicalOpSpec[] {
  if (batchPlan.expectedOps && batchPlan.expectedOps.length === batchPlan.batchPayload.ops.length) {
    return batchPlan.expectedOps as readonly ExpectedCanonicalOpSpec[];
  }
  return buildExpectedCanonicalOpSpecs(batchPlan.batchPayload, snapshot);
}


function isExistingStagingReceiptFullyVerified(params: {
  readonly receipt: StagingPromotionBatchReceipt;
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly expectedPayloadDigest: string;
  readonly expectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly canonicalCommittedRevision: number;
  readonly verifiedBatchPayload?: ChangePayload;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
}): boolean {
  const {
    receipt,
    collection,
    snapshot,
    expectedPayloadDigest,
    expectedOps,
    canonicalCommittedRevision,
  } = params;
  if (
    receipt.committedLibraryGeneration !== snapshot.libraryGeneration ||
    !isSha256HexDigest(receipt.batchPayloadDigest) ||
    receipt.batchPayloadDigest !== expectedPayloadDigest ||
    receipt.committedLibraryRevision !== canonicalCommittedRevision
  ) {
    return false;
  }
  if (
    !receipt.expectedOps ||
    receipt.expectedOps.length !== expectedOps.length ||
    receipt.opIds.length !== expectedOps.length
  ) {
    return false;
  }
  for (let i = 0; i < expectedOps.length; i += 1) {
    const rOp = receipt.expectedOps[i]!;
    const eOp = expectedOps[i]!;
    if (
      receipt.opIds[i] !== eOp.opId ||
      rOp.opId !== eOp.opId ||
      rOp.kind !== eOp.kind ||
      rOp.recordIds.length !== eOp.recordIds.length ||
      rOp.recordIds.some((id, idx) => id !== eOp.recordIds[idx])
    ) {
      return false;
    }
  }

  const rowById = new Map(collection.rows.map((r) => [r.rowId, r]));
  const claimedRowOutcomes: Array<{
    readonly rowId: string;
    readonly status: StagingRowPromotionStatus;
    readonly conceptId: string | null;
  }> = [];
  for (const rid of receipt.promotedRowIds) {
    const row = rowById.get(rid);
    if (!row) return false;
    const dec = row.reconciliationDecision;
    if (
      (dec.promotionStatus !== 'promoted-new' && dec.promotionStatus !== 'promoted-enriched') ||
      !dec.promotedConceptId ||
      dec.promotedBatchId !== receipt.batchId
    ) {
      return false;
    }
    claimedRowOutcomes.push({
      rowId: rid,
      status: dec.promotionStatus,
      conceptId: dec.promotedConceptId,
    });
  }

  const attribution = verifyAndDeriveCanonicalStagingBatchAttribution({
    collection,
    snapshot,
    batchId: receipt.batchId,
    expectedOps: receipt.expectedOps,
    claimedPromotedRowIds: receipt.promotedRowIds,
    claimedRowOutcomes,
    verifiedBatchPayload: params.verifiedBatchPayload,
    evaluationsByRowIdRAM: params.evaluationsByRowIdRAM,
  });

  if (!attribution.allBatchRowsVerified) return false;

  const expectedCreated = [...attribution.verifiedCreatedConceptIds].sort();
  const actualCreated = [...receipt.createdConceptIds].sort();
  const expectedUpdated = [...attribution.verifiedUpdatedConceptIds].sort();
  const actualUpdated = [...receipt.updatedConceptIds].sort();
  if (
    expectedCreated.length !== actualCreated.length ||
    expectedCreated.some((id, idx) => id !== actualCreated[idx]) ||
    expectedUpdated.length !== actualUpdated.length ||
    expectedUpdated.some((id, idx) => id !== actualUpdated[idx])
  ) {
    return false;
  }

  return true;
}

export interface StagingRecordedPromotionStatusVerification {
  readonly verifiedBatchIds: ReadonlySet<string>;
  readonly unverifiedBatchIds: ReadonlySet<string>;
  readonly verifiedPromotedRowIds: ReadonlySet<string>;
  readonly unverifiedPromotedRowIds: ReadonlySet<string>;
  readonly unverifiedReasonByBatchId: Readonly<Record<string, 'no-canonical-batch' | 'unverified-attribution'>>;
}

/**
 * Q01-A: Audits persisted or imported `collection.promotionReceipts` and per-row
 * `promotionStatus` claims against canonical `LibrarySnapshot` history (without rewriting
 * or deleting canonical history or silently clearing row statuses).
 * Imported/unverified receipts or rows with altered workingValues / missing canonical
 * backing are explicitly separated so UI status badges never display false promotion success.
 */
export function verifyRecordedStagingPromotionStatusAgainstSnapshot(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
  readonly verifiedPayloadsByBatchId?: ReadonlyMap<string, ChangePayload>;
}): StagingRecordedPromotionStatusVerification {
  const verifiedBatchIds = new Set<string>();
  const unverifiedBatchIds = new Set<string>();
  const verifiedPromotedRowIds = new Set<string>();
  const unverifiedPromotedRowIds = new Set<string>();
  const unverifiedReasonByBatchId: Record<string, 'no-canonical-batch' | 'unverified-attribution'> =
    {};

  const receipts = params.collection.promotionReceipts ?? [];
  for (const receipt of receipts) {
    const receiptDigest = receipt.batchPayloadDigest;
    const canonicalBatch = isSha256HexDigest(receiptDigest)
      ? params.snapshot.batches.find(
          (b) =>
            b.batchId === receipt.batchId &&
            b.generation === params.snapshot.libraryGeneration &&
            b.digest === receiptDigest,
        )
      : undefined;
    const expectedOps = (receipt.expectedOps ?? []) as readonly ExpectedCanonicalOpSpec[];
    const canonicalVerification =
      canonicalBatch && receiptDigest && expectedOps.length > 0
        ? verifyBatchInCanonicalSnapshot({
            batchId: receipt.batchId,
            expectedOps,
            expectedPayloadDigest: receiptDigest,
            expectedAppliedRevision: receipt.committedLibraryRevision,
            snapshot: params.snapshot,
          })
        : { verified: false as const, reason: 'No matching canonical batch digest or expectedOps.' };

    if (!canonicalBatch || !receiptDigest || !canonicalVerification.verified) {
      unverifiedBatchIds.add(receipt.batchId);
      unverifiedReasonByBatchId[receipt.batchId] = canonicalBatch
        ? 'unverified-attribution'
        : 'no-canonical-batch';
      for (const rid of receipt.promotedRowIds) {
        unverifiedPromotedRowIds.add(rid);
      }
      continue;
    }

    const ok = isExistingStagingReceiptFullyVerified({
      receipt,
      collection: params.collection,
      snapshot: params.snapshot,
      expectedPayloadDigest: receiptDigest,
      expectedOps: receipt.expectedOps ?? [],
      canonicalCommittedRevision: canonicalVerification.committedRevision,
      verifiedBatchPayload: params.verifiedPayloadsByBatchId?.get(receipt.batchId),
      evaluationsByRowIdRAM: params.evaluationsByRowIdRAM,
    });
    if (ok) {
      verifiedBatchIds.add(receipt.batchId);
      for (const rid of receipt.promotedRowIds) {
        verifiedPromotedRowIds.add(rid);
      }
    } else {
      unverifiedBatchIds.add(receipt.batchId);
      unverifiedReasonByBatchId[receipt.batchId] = 'unverified-attribution';
      for (const rid of receipt.promotedRowIds) {
        unverifiedPromotedRowIds.add(rid);
      }
    }
  }

  for (const row of params.collection.rows) {
    const st = row.reconciliationDecision.promotionStatus;
    if (st === 'promoted-new' || st === 'promoted-enriched') {
      const bid = row.reconciliationDecision.promotedBatchId;
      if (!bid || !verifiedBatchIds.has(bid) || !verifiedPromotedRowIds.has(row.rowId)) {
        verifiedPromotedRowIds.delete(row.rowId);
        unverifiedPromotedRowIds.add(row.rowId);
      }
    }
  }

  return {
    verifiedBatchIds,
    unverifiedBatchIds,
    verifiedPromotedRowIds,
    unverifiedPromotedRowIds,
    unverifiedReasonByBatchId,
  };
}

/**
 * Deterministic fail-closed cross-store reconciliation (TF-HARDEN-01 Task A / SYN-F01 / IC-01):
 * Verifies canonical batch ownership by exact `canonicalBatch.digest === batchPayloadDigest`,
 * matching `libraryGeneration`, exact `appliedRevision`, exact full audit batch membership
 * (count + zero duplicates), exact `opId`/`kind`/`recordIds`, AND independent canonical
 * `row -> operation -> target/field` attribution.
 * Never auto-replays a batch already present in `snapshot.batches` when attribution is ambiguous.
 */
export function reconcileStagingPromotionWithCanonicalSnapshot(params: {
  readonly collection: StagingCollectionRecord;
  readonly plan: StagingPromotionPlan;
  readonly snapshot: LibrarySnapshot;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
}): StagingPromotionReconciliationCheck {
  const existingReceiptsByBatchId = new Map(
    (params.collection.promotionReceipts ?? []).map((r) => [r.batchId, r]),
  );

  const alreadyReceiptedBatchIds: string[] = [];
  const recoveredReceipts: Array<{
    readonly batchPlan: StagingPromotionBatchPlan;
    readonly receipt: StagingPromotionBatchReceipt;
    readonly verifiedRowOutcomes: Readonly<
      Record<
        string,
        {
          readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
          readonly conceptId: string;
        }
      >
    >;
  }> = [];
  const pendingBatches: StagingPromotionBatchPlan[] = [];
  const ambiguousCommittedBatchIds: string[] = [];

  for (const b of params.plan.batches) {
    if (b.batchPayload.libraryGeneration !== params.snapshot.libraryGeneration) {
      pendingBatches.push(b);
      continue;
    }

    const expectedPayloadDigest =
      b.batchPayloadDigest ?? computeCanonicalProposalDigestSync(b.batchPayload);
    const expectedOps = getExpectedOpsForBatchPlan(b, params.snapshot);
    const batchExistsInCanonicalHistory = params.snapshot.batches.some(
      (cb) => cb.batchId === b.batchId && cb.generation === params.snapshot.libraryGeneration,
    );
    const canonicalVerification = verifyBatchInCanonicalSnapshot({
      batchId: b.batchId,
      expectedOps,
      expectedPayloadDigest,
      snapshot: params.snapshot,
    });

    const existingReceipt = existingReceiptsByBatchId.get(b.batchId);
    if (existingReceipt) {
      const existingVerified =
        canonicalVerification.verified &&
        isExistingStagingReceiptFullyVerified({
          receipt: existingReceipt,
          collection: params.collection,
          snapshot: params.snapshot,
          expectedPayloadDigest,
          expectedOps,
          canonicalCommittedRevision: canonicalVerification.committedRevision,
          verifiedBatchPayload: b.batchPayload,
          evaluationsByRowIdRAM: params.evaluationsByRowIdRAM,
        });
      if (existingVerified) {
        alreadyReceiptedBatchIds.push(b.batchId);
        continue;
      }
      if (batchExistsInCanonicalHistory) {
        ambiguousCommittedBatchIds.push(b.batchId);
        continue;
      }
      // Forged receipt with zero canonical backing: ignore forged receipt, treat batch as pending.
    }

    if (canonicalVerification.verified) {
      const attribution = verifyAndDeriveCanonicalStagingBatchAttribution({
        collection: params.collection,
        snapshot: params.snapshot,
        batchId: b.batchId,
        expectedOps,
        claimedPromotedRowIds: b.rowIds,
        claimedRowOutcomes: Object.entries(b.rowOutcomes).map(([rowId, ro]) => ({
          rowId,
          status: ro.status,
          conceptId: ro.conceptId,
        })),
        verifiedBatchPayload: b.batchPayload,
        evaluationsByRowIdRAM: params.evaluationsByRowIdRAM,
      });

      if (attribution.verifiedPromotedRowIds.length > 0) {
        recoveredReceipts.push({
          batchPlan: b,
          verifiedRowOutcomes: attribution.verifiedRowOutcomes,
          receipt: {
            promotionRunId: params.plan.promotionRunId,
            batchId: b.batchId,
            batchIndex: b.batchIndex,
            batchPayloadDigest: expectedPayloadDigest,
            opIds: b.batchPayload.ops.map((o) => o.opId),
            expectedOps: attribution.sanitizedExpectedOps,
            promotedRowIds: attribution.verifiedPromotedRowIds,
            createdConceptIds: attribution.verifiedCreatedConceptIds,
            updatedConceptIds: attribution.verifiedUpdatedConceptIds,
            committedLibraryGeneration: params.snapshot.libraryGeneration,
            committedLibraryRevision: canonicalVerification.committedRevision,
            committedAtIso: canonicalVerification.committedAtIso,
            recoveredFromCanonicalAudit: true,
            nonCanonicalReceipt: true,
            receiptPersistenceScope: 'persisted-staging-noncanonical',
            fieldAttributionStatus: 'unavailable-after-recovery',
          },
        });
      }
      if (!attribution.allBatchRowsVerified) {
        ambiguousCommittedBatchIds.push(b.batchId);
      }
    } else if (batchExistsInCanonicalHistory) {
      // Never auto-replay a batch that already exists in canonical snapshot history.
      ambiguousCommittedBatchIds.push(b.batchId);
    } else {
      pendingBatches.push(b);
    }
  }

  return {
    alreadyReceiptedBatchIds,
    recoveredReceipts,
    pendingBatches,
    ...(ambiguousCommittedBatchIds.length > 0 ? { ambiguousCommittedBatchIds } : {}),
  };
}

/**
 * Reconstructs any missing `StagingPromotionBatchReceipt` and per-row `promotionStatus`
 * (`promoted-new` / `promoted-enriched`) and `promotedConceptId` after reload from a
 * pre-commit versioned `pendingPromotionManifest` (schemaVersion 2) persisted on
 * `StagingCollectionRecord` (TF-HARDEN-01 Task A / SYN-F01 / IC-01).
 *
 * Independently proves exact `row -> operation -> target/field` attribution from canonical
 * snapshot evidence, rejects tampered/foreign/duplicate/stale row attributions, supports
 * partial recovery of independently provable rows, and fails closed on legacy or forged
 * receipts/manifests without emitting fake receipts.
 */
export async function recoverPendingPromotionManifestFromSnapshot(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
}): Promise<{
  readonly collection: StagingCollectionRecord;
  readonly recoveredReceipts: readonly StagingPromotionBatchReceipt[];
  readonly unresolvedBatchIds: readonly string[];
}> {
  const manifest = params.collection.pendingPromotionManifest;
  if (
    !manifest ||
    manifest.schemaVersion !== 2 ||
    manifest.collectionGeneration !== params.collection.collectionGeneration ||
    manifest.libraryGeneration !== params.snapshot.libraryGeneration
  ) {
    return { collection: params.collection, recoveredReceipts: [], unresolvedBatchIds: [] };
  }

  let workingCollection = params.collection;
  const recoveredReceipts: StagingPromotionBatchReceipt[] = [];
  const unresolvedBatchIds: string[] = [];
  const existingReceiptsByBatchId = new Map(
    (workingCollection.promotionReceipts ?? []).map((r) => [r.batchId, r]),
  );

  for (const batchSpec of manifest.batches) {
    if (
      !isSha256HexDigest(batchSpec.batchPayloadDigest) ||
      !batchSpec.expectedOps ||
      batchSpec.expectedOps.length === 0 ||
      batchSpec.expectedOps.length !== batchSpec.opIds.length
    ) {
      unresolvedBatchIds.push(batchSpec.batchId);
      continue;
    }
    const specOpIdsMatch = batchSpec.expectedOps.every(
      (spec, idx) => spec.opId === batchSpec.opIds[idx],
    );
    if (!specOpIdsMatch) {
      unresolvedBatchIds.push(batchSpec.batchId);
      continue;
    }

    const verification = verifyBatchInCanonicalSnapshot({
      batchId: batchSpec.batchId,
      expectedOps: batchSpec.expectedOps as readonly ExpectedCanonicalOpSpec[],
      expectedPayloadDigest: batchSpec.batchPayloadDigest,
      expectedAppliedRevision: batchSpec.expectedAppliedRevision,
      snapshot: params.snapshot,
    });
    if (!verification.verified) {
      const existsInCanonical = params.snapshot.batches.some(
        (cb) =>
          cb.batchId === batchSpec.batchId &&
          cb.generation === params.snapshot.libraryGeneration,
      );
      if (existsInCanonical) {
        unresolvedBatchIds.push(batchSpec.batchId);
      }
      continue;
    }

    const existingReceipt = existingReceiptsByBatchId.get(batchSpec.batchId);
    if (existingReceipt) {
      const existingValid = isExistingStagingReceiptFullyVerified({
        receipt: existingReceipt,
        collection: workingCollection,
        snapshot: params.snapshot,
        expectedPayloadDigest: batchSpec.batchPayloadDigest,
        expectedOps: batchSpec.expectedOps,
        canonicalCommittedRevision: verification.committedRevision,
      });
      if (!existingValid) {
        unresolvedBatchIds.push(batchSpec.batchId);
      }
      continue;
    }

    const attribution = verifyAndDeriveCanonicalStagingBatchAttribution({
      collection: workingCollection,
      snapshot: params.snapshot,
      batchId: batchSpec.batchId,
      expectedOps: batchSpec.expectedOps,
      claimedPromotedRowIds: batchSpec.promotedRowIds,
      claimedRowOutcomes: batchSpec.rowOutcomes,
    });

    if (attribution.verifiedPromotedRowIds.length === 0) {
      unresolvedBatchIds.push(batchSpec.batchId);
      continue;
    }

    const receipt: StagingPromotionBatchReceipt = {
      promotionRunId: manifest.promotionRunId,
      batchId: batchSpec.batchId,
      batchIndex: batchSpec.batchIndex,
      batchPayloadDigest: batchSpec.batchPayloadDigest,
      opIds: batchSpec.opIds,
      expectedOps: attribution.sanitizedExpectedOps,
      promotedRowIds: attribution.verifiedPromotedRowIds,
      createdConceptIds: attribution.verifiedCreatedConceptIds,
      updatedConceptIds: attribution.verifiedUpdatedConceptIds,
      committedLibraryGeneration: params.snapshot.libraryGeneration,
      committedLibraryRevision: verification.committedRevision,
      committedAtIso: verification.committedAtIso,
      recoveredFromCanonicalAudit: true,
      nonCanonicalReceipt: true,
      receiptPersistenceScope: 'persisted-staging-noncanonical',
      fieldAttributionStatus: 'unavailable-after-recovery',
    };

    const rowOutcomesMap = new Map(Object.entries(attribution.verifiedRowOutcomes));
    workingCollection = await recordStagingPromotionBatchReceiptOnCollection({
      collection: workingCollection,
      receipt,
      rowOutcomes: rowOutcomesMap,
      nowIso: verification.committedAtIso,
    });
    recoveredReceipts.push(receipt);

    if (!attribution.allBatchRowsVerified) {
      unresolvedBatchIds.push(batchSpec.batchId);
    }
  }

  return {
    collection: workingCollection,
    recoveredReceipts,
    unresolvedBatchIds,
  };
}

/**
 * Executes a `StagingPromotionPlan` through the authoritative canonical gateway
 * (`proposeChange` -> `approveChange` -> `applyChange`), requiring an explicit
 * verified `planApproval` or `confirmBatchApproval`, verifying BOTH live authoritative
 * staging collection freshness AND canonical library freshness before every batch inside
 * an optional short cooperative lock (`withCoordinationLock`), and updating staging batch
 * receipts sequentially via `persistCollectionUpdate` so partial failures preserve earlier
 * batches and crash recovery can resume deterministically without duplicate canonical writes.
 */
export async function executeStagingPromotionPlan(params: {
  readonly repo: LibraryRepository;
  readonly plan: StagingPromotionPlan;
  readonly collection: StagingCollectionRecord;
  readonly persistCollectionUpdate: (
    nextCollection: StagingCollectionRecord,
    expectedRevision: number,
  ) => Promise<
    | {
        readonly ok: true;
        readonly collection: StagingCollectionRecord;
        readonly storeEpoch?: number;
      }
    | { readonly ok: false; readonly errorMessage: string }
  >;
  readonly persistPendingManifest?: (
    nextCollection: StagingCollectionRecord,
    expectedRevision: number,
  ) => Promise<
    | {
        readonly ok: true;
        readonly collection: StagingCollectionRecord;
        readonly storeEpoch?: number;
      }
    | { readonly ok: false; readonly errorMessage: string }
  >;
  readonly readAuthoritativeCollectionState?: () => Promise<AuthoritativeStagingCollectionState>;
  readonly withCoordinationLock?: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly getLatestSnapshot?: () => Promise<LibrarySnapshot>;
  readonly planApproval?: StagingPromotionPlanApproval | null;
  readonly requireVerifiedBackupProof?: boolean;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
  readonly confirmBatchApproval?: (args: {
    readonly batchPlan: StagingPromotionBatchPlan;
    readonly proposal: ProposedChange;
  }) => Promise<Approval | null>;
  readonly onBatchProgress?: (info: {
    readonly completedBatches: number;
    readonly totalBatches: number;
    readonly lastCommittedRevision: number;
  }) => void;
}): Promise<StagingPromotionExecutionResult> {
  const fetchSnapshot = params.getLatestSnapshot ?? (() => listLibrary(params.repo));
  const runStepLocked = async <T>(fn: () => Promise<T>): Promise<T> => {
    if (params.withCoordinationLock) {
      return await params.withCoordinationLock(fn);
    }
    return await fn();
  };

  let latestSnapshot = await fetchSnapshot();
  let workingCollection = params.collection;
  let expectedStoreEpoch: number | undefined = params.planApproval?.storeEpoch;

  const validateLiveAuthoritativeCollection = async (args: {
    readonly expectedCollection: StagingCollectionRecord;
    readonly pendingBatches: readonly StagingPromotionBatchPlan[];
    readonly allowAdvancedSnapshotRevision: boolean;
  }): Promise<
    | { readonly ok: true; readonly collection: StagingCollectionRecord }
    | { readonly ok: false; readonly reason: string }
  > => {
    let liveCollection = args.expectedCollection;
    let liveRetentionMode: StagingPersistenceMode | undefined =
      params.planApproval?.retentionMode;
    let liveExecutionEpoch: number | undefined = params.planApproval?.executionEpoch;

    if (params.readAuthoritativeCollectionState) {
      const liveState = await params.readAuthoritativeCollectionState();
      if (!liveState.exists || !liveState.collection) {
        return {
          ok: false,
          reason:
            'Staging collection was deleted or cleared before canonical promotion could continue.',
        };
      }
      liveCollection = liveState.collection;
      liveRetentionMode = liveState.retentionMode;
      liveExecutionEpoch = liveState.executionEpoch;

      if (
        expectedStoreEpoch !== undefined &&
        liveState.storeEpoch !== undefined &&
        liveState.storeEpoch !== expectedStoreEpoch
      ) {
        return {
          ok: false,
          reason: `Authoritative staging storeEpoch changed concurrently (expected ${expectedStoreEpoch}, observed ${liveState.storeEpoch}). Re-review and re-approve before retrying.`,
        };
      }
      if (
        liveCollection.collectionId !== args.expectedCollection.collectionId ||
        liveCollection.collectionGeneration !== args.expectedCollection.collectionGeneration
      ) {
        return {
          ok: false,
          reason: 'Authoritative staging collection identity or generation changed concurrently.',
        };
      }
      if (
        liveCollection.collectionRevision !== args.expectedCollection.collectionRevision ||
        liveCollection.contentDigest !== args.expectedCollection.contentDigest
      ) {
        return {
          ok: false,
          reason:
            'Authoritative staging collection was modified concurrently after approval or between batches. Re-review and re-approve before retrying.',
        };
      }
      if (liveCollection.name !== args.expectedCollection.name) {
        return {
          ok: false,
          reason: 'Authoritative staging collection was renamed concurrently.',
        };
      }
      if (
        params.planApproval?.mutationEpoch !== undefined &&
        liveState.mutationEpoch !== undefined &&
        liveState.mutationEpoch !== params.planApproval.mutationEpoch
      ) {
        return {
          ok: false,
          reason:
            'Authoritative staging mutation epoch changed concurrently after approval. Re-review and re-approve before retrying.',
        };
      }
    }

    if (params.planApproval) {
      const approvalCheck = verifyStagingPromotionPlanApproval({
        approval: params.planApproval,
        plan: params.plan,
        collection: liveCollection,
        snapshot: latestSnapshot,
        pendingBatches: args.pendingBatches,
        retentionMode: liveRetentionMode,
        executionEpoch: liveExecutionEpoch,
        requireVerifiedBackupProof: params.requireVerifiedBackupProof,
        allowAdvancedSnapshotRevision: args.allowAdvancedSnapshotRevision,
      });
      if (!approvalCheck.ok) {
        return approvalCheck;
      }
    } else if (params.requireVerifiedBackupProof) {
      const authRes = verifyStagingPreCommitBackupAuthorization({
        plan: params.plan,
        snapshot: args.allowAdvancedSnapshotRevision
          ? { ...latestSnapshot, libraryRevision: params.plan.baseLibraryRevision }
          : latestSnapshot,
        backupProof: params.plan.backupProof,
        acknowledged: Boolean(params.plan.backupProofAvailable),
      });
      if (!authRes.ok) {
        return { ok: false, reason: authRes.reason };
      }
    }

    return { ok: true, collection: liveCollection };
  };

  if (!params.planApproval && !params.confirmBatchApproval) {
    return {
      status: 'stale-blocked',
      committedReceipts: [],
      recoveredReceipts: [],
      updatedCollection: workingCollection,
      latestSnapshot,
      errorMessage:
        'Canonical promotion execution requires an explicit verified StagingPromotionPlanApproval or per-batch confirmBatchApproval callback.',
    };
  }

  if (latestSnapshot.libraryGeneration !== params.plan.libraryGeneration) {
    return {
      status: 'stale-blocked',
      committedReceipts: [],
      recoveredReceipts: [],
      updatedCollection: workingCollection,
      latestSnapshot,
      errorMessage: `Stale libraryGeneration: plan targeted ${params.plan.libraryGeneration}, active library is ${latestSnapshot.libraryGeneration}.`,
    };
  }

  const reconciliation = reconcileStagingPromotionWithCanonicalSnapshot({
    collection: workingCollection,
    plan: params.plan,
    snapshot: latestSnapshot,
    evaluationsByRowIdRAM: params.evaluationsByRowIdRAM,
  });

  if (
    reconciliation.ambiguousCommittedBatchIds &&
    reconciliation.ambiguousCommittedBatchIds.length > 0
  ) {
    return {
      status: 'stale-blocked',
      committedReceipts: [],
      recoveredReceipts: [],
      updatedCollection: workingCollection,
      latestSnapshot,
      failedBatchId: reconciliation.ambiguousCommittedBatchIds[0],
      errorMessage: `Canonical history contains ambiguous or unverified committed batch attribution (${reconciliation.ambiguousCommittedBatchIds.join(', ')}). Execution halted without auto-replaying.`,
    };
  }

  const hasPriorPlanProgress =
    reconciliation.alreadyReceiptedBatchIds.length > 0 ||
    reconciliation.recoveredReceipts.length > 0;

  if (
    workingCollection.collectionGeneration !== params.plan.collectionGeneration ||
    (!hasPriorPlanProgress &&
      (workingCollection.collectionRevision !== params.plan.collectionRevision ||
        workingCollection.contentDigest !== params.plan.collectionContentDigest))
  ) {
    return {
      status: 'stale-blocked',
      committedReceipts: [],
      recoveredReceipts: [],
      updatedCollection: workingCollection,
      latestSnapshot,
      errorMessage:
        'Staging collection changed since the promotion plan was prepared. Re-build and re-approve the updated plan.',
    };
  }

  const initialLiveCheck = await validateLiveAuthoritativeCollection({
    expectedCollection: workingCollection,
    pendingBatches: reconciliation.pendingBatches,
    allowAdvancedSnapshotRevision: hasPriorPlanProgress,
  });
  if (!initialLiveCheck.ok) {
    return {
      status: 'stale-blocked',
      committedReceipts: [],
      recoveredReceipts: [],
      updatedCollection: workingCollection,
      latestSnapshot,
      errorMessage: initialLiveCheck.reason,
    };
  }
  workingCollection = initialLiveCheck.collection;

  const recoveredReceipts: StagingPromotionBatchReceipt[] = [];
  for (const rec of reconciliation.recoveredReceipts) {
    const outcomesMap = new Map(Object.entries(rec.verifiedRowOutcomes));
    const nextCol = await recordStagingPromotionBatchReceiptOnCollection({
      collection: workingCollection,
      receipt: rec.receipt,
      rowOutcomes: outcomesMap,
      nowIso: rec.receipt.committedAtIso,
    });
    const saved = await runStepLocked(() =>
      params.persistCollectionUpdate(nextCol, workingCollection.collectionRevision),
    );
    if (!saved.ok) {
      return {
        status: 'partial-failed',
        committedReceipts: [],
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        failedBatchId: rec.batchPlan.batchId,
        errorMessage: `Failed persisting recovered staging receipt: ${saved.errorMessage}`,
      };
    }
    workingCollection = saved.collection;
    if (saved.storeEpoch !== undefined) {
      expectedStoreEpoch = saved.storeEpoch;
    }
    recoveredReceipts.push(rec.receipt);
  }

  if (reconciliation.pendingBatches.length === 0) {
    return {
      status: recoveredReceipts.length > 0 ? 'completed' : 'nothing-to-commit',
      committedReceipts: [],
      recoveredReceipts,
      updatedCollection: workingCollection,
      latestSnapshot,
    };
  }

  // Track exact verified canonical specs for predecessor batches so every subsequent batch
  // verifies actual canonical audit evidence rather than trusting receipt lists or counts alone.
  const committedBatchSpecsById = new Map<
    string,
    {
      readonly batchPayloadDigest: string;
      readonly expectedOps: readonly ExpectedCanonicalOpSpec[];
    }
  >();
  const existingReceiptById = new Map(
    (workingCollection.promotionReceipts ?? []).map((r) => [r.batchId, r]),
  );
  for (const batchId of reconciliation.alreadyReceiptedBatchIds) {
    const receipt = existingReceiptById.get(batchId);
    const planBatch = params.plan.batches.find((b) => b.batchId === batchId);
    if (receipt && receipt.batchPayloadDigest && receipt.expectedOps) {
      committedBatchSpecsById.set(batchId, {
        batchPayloadDigest: receipt.batchPayloadDigest,
        expectedOps: receipt.expectedOps as readonly ExpectedCanonicalOpSpec[],
      });
    } else if (planBatch) {
      committedBatchSpecsById.set(batchId, {
        batchPayloadDigest:
          planBatch.batchPayloadDigest ?? computeCanonicalProposalDigestSync(planBatch.batchPayload),
        expectedOps: getExpectedOpsForBatchPlan(planBatch, latestSnapshot),
      });
    }
  }
  for (const rec of recoveredReceipts) {
    if (rec.batchPayloadDigest && rec.expectedOps) {
      committedBatchSpecsById.set(rec.batchId, {
        batchPayloadDigest: rec.batchPayloadDigest,
        expectedOps: rec.expectedOps as readonly ExpectedCanonicalOpSpec[],
      });
    }
  }

  const verifyPredecessorsInCanonicalAudit = (
    targetBatchIndex: number,
    snap: LibrarySnapshot,
  ): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
    for (const prev of params.plan.batches) {
      if (prev.batchIndex >= targetBatchIndex) continue;
      const spec = committedBatchSpecsById.get(prev.batchId);
      const expectedPayloadDigest =
        spec?.batchPayloadDigest ??
        prev.batchPayloadDigest ??
        computeCanonicalProposalDigestSync(prev.batchPayload);
      const expectedOps = spec?.expectedOps ?? getExpectedOpsForBatchPlan(prev, snap);
      const check = verifyBatchInCanonicalSnapshot({
        batchId: prev.batchId,
        expectedOps,
        expectedPayloadDigest,
        snapshot: snap,
      });
      if (!check.verified) {
        return {
          ok: false,
          reason: `Predecessor batch #${prev.batchIndex} (${prev.batchId}) failed canonical audit verification (${check.reason}). Halting before batch #${targetBatchIndex}.`,
        };
      }
    }
    return { ok: true };
  };

  const buildPendingManifestSpec = (
    b: StagingPromotionBatchPlan,
    payload: ChangePayload,
    payloadDigest: string,
    expectedAppliedRevision: number,
    snapForOps: LibrarySnapshot,
  ): StagingPendingPromotionBatchSpec => {
    const rowIdByOpId = new Map<string, { readonly rowId: string; readonly fieldKind?: ReviewFieldKind }>();
    if (b.expectedOps) {
      for (const spec of b.expectedOps) {
        if (spec.rowId) {
          rowIdByOpId.set(spec.opId, {
            rowId: spec.rowId,
            ...(spec.fieldKind ? { fieldKind: spec.fieldKind } : {}),
          });
        }
      }
    }
    const derivedOps = buildExpectedCanonicalOpSpecs(payload, snapForOps, rowIdByOpId);
    return {
      batchId: b.batchId,
      batchIndex: b.batchIndex,
      batchPayloadDigest: payloadDigest,
      expectedAppliedRevision,
      opIds: payload.ops.map((o) => o.opId),
      expectedOps: derivedOps.map((spec) => ({
        opId: spec.opId,
        kind: spec.kind,
        recordIds: [...spec.recordIds],
        ...(spec.rowId ? { rowId: spec.rowId } : {}),
        ...(spec.fieldKind ? { fieldKind: spec.fieldKind } : {}),
      })),
      promotedRowIds: b.rowIds,
      createdConceptIds: b.createdConceptIds,
      updatedConceptIds: b.updatedConceptIds,
      rowOutcomes: Object.entries(b.rowOutcomes).map(([rowId, ro]) => ({
        rowId,
        status: ro.status,
        conceptId: ro.conceptId,
      })),
    };
  };

  // IC-02: Persist pre-commit pendingPromotionManifest ONLY for already-authorized canonical
  // proposal identities. When using planApproval (without per-batch confirmBatchApproval),
  // every pending batch digest is already bound by planApproval.batchPayloadDigests.
  // When using confirmBatchApproval, defer persisting each batch's manifest until AFTER the
  // human explicitly approves that exact final ProposedChange digest!
  const usePerBatchHumanConfirm = Boolean(params.confirmBatchApproval);
  if (!usePerBatchHumanConfirm && params.planApproval) {
    const manifestSpecs: StagingPendingPromotionBatchSpec[] = [];
    for (const b of reconciliation.pendingBatches) {
      const payloadDigest =
        b.batchPayloadDigest ?? computeCanonicalProposalDigestSync(b.batchPayload);
      const approvedEntry = params.planApproval.batchPayloadDigests.find(
        (entry) => entry.batchIndex === b.batchIndex && entry.batchId === b.batchId,
      );
      if (
        !approvedEntry ||
        approvedEntry.batchPayloadDigest !== payloadDigest ||
        b.batchPayload.ops.length === 0 ||
        b.batchPayload.ops.length > MAX_CHANGE_OPS_PER_BATCH
      ) {
        return {
          status: recoveredReceipts.length > 0 ? 'partial-failed' : 'stale-blocked',
          committedReceipts: [],
          recoveredReceipts,
          updatedCollection: workingCollection,
          latestSnapshot,
          failedBatchId: b.batchId,
          errorMessage: `Batch #${b.batchIndex} (${b.batchId}) is not covered by an exact human-authorized canonical payload digest or exceeds the ${MAX_CHANGE_OPS_PER_BATCH}-op batch bound.`,
        };
      }
      manifestSpecs.push(
        buildPendingManifestSpec(
          b,
          b.batchPayload,
          approvedEntry.batchPayloadDigest,
          params.plan.baseLibraryRevision + b.batchIndex,
          latestSnapshot,
        ),
      );
    }

    const pendingManifest: StagingPendingPromotionManifest = {
      schemaVersion: 2,
      promotionRunId: params.plan.promotionRunId,
      planDigest: params.plan.planDigest,
      collectionGeneration: workingCollection.collectionGeneration,
      libraryGeneration: params.plan.libraryGeneration,
      createdAtIso: new Date().toISOString(),
      batches: manifestSpecs,
    };

    if (params.persistPendingManifest) {
      const manifestStep = await runStepLocked(async () => {
        const preManifestCheck = await validateLiveAuthoritativeCollection({
          expectedCollection: workingCollection,
          pendingBatches: reconciliation.pendingBatches,
          allowAdvancedSnapshotRevision: hasPriorPlanProgress,
        });
        if (!preManifestCheck.ok) {
          return { ok: false as const, errorMessage: preManifestCheck.reason };
        }
        const manifestCol = await attachPendingPromotionManifestToCollection({
          collection: preManifestCheck.collection,
          manifest: pendingManifest,
        });
        return await params.persistPendingManifest!(
          manifestCol,
          preManifestCheck.collection.collectionRevision,
        );
      });
      if (!manifestStep.ok) {
        return {
          status: 'stale-blocked',
          committedReceipts: [],
          recoveredReceipts,
          updatedCollection: workingCollection,
          latestSnapshot,
          errorMessage: `Failed persisting pre-commit promotion manifest: ${manifestStep.errorMessage}`,
        };
      }
      workingCollection = manifestStep.collection;
      if (manifestStep.storeEpoch !== undefined) {
        expectedStoreEpoch = manifestStep.storeEpoch;
      }
    } else {
      workingCollection = {
        ...workingCollection,
        pendingPromotionManifest: pendingManifest,
      };
    }
  }

  // Compute expected libraryRevision and expectedConceptRevisions after any prior self-committed batches
  // so unexpected external canonical writes fail closed instead of silently rebasing (SYN-F04).
  const priorCommittedCount =
    reconciliation.alreadyReceiptedBatchIds.length + recoveredReceipts.length;
  let expectedLibraryRevision =
    params.plan.baseLibraryRevision + priorCommittedCount;

  const planBatchIdSet = new Set(params.plan.batches.map((b) => b.batchId));
  const foreignCommittedBatch = latestSnapshot.batches.find(
    (b) =>
      b.generation === latestSnapshot.libraryGeneration &&
      b.appliedRevision > params.plan.baseLibraryRevision &&
      !planBatchIdSet.has(b.batchId),
  );
  if (
    foreignCommittedBatch ||
    latestSnapshot.libraryRevision !== expectedLibraryRevision
  ) {
    return {
      status: priorCommittedCount > 0 ? 'partial-failed' : 'stale-blocked',
      committedReceipts: [],
      recoveredReceipts,
      updatedCollection: workingCollection,
      latestSnapshot,
      errorMessage: `Canonical library revision changed externally since plan creation (expected revision ${expectedLibraryRevision}, active revision ${latestSnapshot.libraryRevision}). Re-reconcile and rebuild the promotion plan.`,
    };
  }

  const expectedConceptRevisions = new Map<string, number>();
  const committedPlanBatchIds = new Set<string>([
    ...reconciliation.alreadyReceiptedBatchIds,
    ...recoveredReceipts.map((r) => r.batchId),
  ]);
  for (const b of params.plan.batches) {
    for (const op of b.batchPayload.ops) {
      if (op.kind === 'createConcept') {
        if (committedPlanBatchIds.has(b.batchId)) {
          expectedConceptRevisions.set(op.concept.id, 0);
        }
      } else if (op.kind === 'addExpression') {
        const cid = op.expression.conceptId;
        if (!expectedConceptRevisions.has(cid)) {
          expectedConceptRevisions.set(cid, op.expectedConceptRevision);
        }
        if (committedPlanBatchIds.has(b.batchId)) {
          expectedConceptRevisions.set(
            cid,
            (expectedConceptRevisions.get(cid) ?? op.expectedConceptRevision) + 1,
          );
        }
      } else if (op.kind === 'updateConceptMetadata') {
        const cid = op.conceptId;
        if (!expectedConceptRevisions.has(cid)) {
          expectedConceptRevisions.set(cid, op.expectedRevision);
        }
        if (committedPlanBatchIds.has(b.batchId)) {
          expectedConceptRevisions.set(
            cid,
            (expectedConceptRevisions.get(cid) ?? op.expectedRevision) + 1,
          );
        }
      }
    }
  }

  const committedReceipts: StagingPromotionBatchReceipt[] = [];
  const totalBatches = params.plan.batches.length;

  const failStatus = (): 'partial-failed' | 'stale-blocked' =>
    committedReceipts.length > 0 || recoveredReceipts.length > 0
      ? 'partial-failed'
      : 'stale-blocked';

  for (let batchIdx = 0; batchIdx < reconciliation.pendingBatches.length; batchIdx += 1) {
    const batchPlan = reconciliation.pendingBatches[batchIdx]!;
    const remainingPending = reconciliation.pendingBatches.slice(batchIdx);

    const prepareBatchProposalUnderLock = async (): Promise<
      | {
          readonly ok: true;
          readonly proposal: ProposedChange;
          readonly reconciledPayload: ChangePayload;
          readonly snapshotBeforeCommit: LibrarySnapshot;
        }
      | { readonly ok: false; readonly result: StagingPromotionExecutionResult }
    > => {
      latestSnapshot = await fetchSnapshot();

      const liveCheck = await validateLiveAuthoritativeCollection({
        expectedCollection: workingCollection,
        pendingBatches: remainingPending,
        allowAdvancedSnapshotRevision:
          hasPriorPlanProgress || committedReceipts.length > 0,
      });
      if (!liveCheck.ok) {
        return {
          ok: false,
          result: {
            status: failStatus(),
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage: liveCheck.reason,
          },
        };
      }
      workingCollection = liveCheck.collection;

      // IC-02: Verify all predecessor batches using actual canonical audit evidence.
      const predCheck = verifyPredecessorsInCanonicalAudit(
        batchPlan.batchIndex,
        latestSnapshot,
      );
      if (!predCheck.ok) {
        return {
          ok: false,
          result: {
            status: failStatus(),
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage: predCheck.reason,
          },
        };
      }

      // Reject unexpected external canonical writes between batches.
      const foreignBatchNow = latestSnapshot.batches.find(
        (b) =>
          b.generation === latestSnapshot.libraryGeneration &&
          b.appliedRevision > params.plan.baseLibraryRevision &&
          !planBatchIdSet.has(b.batchId),
      );
      if (
        latestSnapshot.libraryGeneration !== params.plan.libraryGeneration ||
        foreignBatchNow ||
        latestSnapshot.libraryRevision !== expectedLibraryRevision
      ) {
        return {
          ok: false,
          result: {
            status: failStatus(),
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage: `Canonical library revision changed externally before batch #${batchPlan.batchIndex} (expected revision ${expectedLibraryRevision}, active revision ${latestSnapshot.libraryRevision}).`,
          },
        };
      }

      const reconciledBatch = reconcileSharedReviewBatchAgainstSnapshot(
        batchPlan.batchPayload,
        latestSnapshot,
        {
          expectedLibraryRevision,
          expectedConceptRevisions,
          disallowExternalConceptDrift: true,
        },
      );
      if (!reconciledBatch.ok) {
        return {
          ok: false,
          result: {
            status: failStatus(),
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage: reconciledBatch.reason,
          },
        };
      }

      if (
        reconciledBatch.payload.ops.length === 0 ||
        reconciledBatch.payload.ops.length > MAX_CHANGE_OPS_PER_BATCH
      ) {
        return {
          ok: false,
          result: {
            status: failStatus(),
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage: `Reconciled batch #${batchPlan.batchIndex} has ${reconciledBatch.payload.ops.length} operations, outside the [1, ${MAX_CHANGE_OPS_PER_BATCH}] atomic batch bound.`,
          },
        };
      }

      let proposal: ProposedChange;
      try {
        proposal = await proposeChange(latestSnapshot, reconciledBatch.payload, {
          enforceCrossConceptCreateCollision: true,
        });
      } catch (err) {
        return {
          ok: false,
          result: {
            status: failStatus(),
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage:
              err instanceof Error ? err.message : 'Unable to prepare canonical proposal.',
          },
        };
      }

      return {
        ok: true,
        proposal,
        reconciledPayload: reconciledBatch.payload,
        snapshotBeforeCommit: latestSnapshot,
      };
    };

    const commitAuthorizedProposalUnderLock = async (args: {
      readonly proposal: ProposedChange;
      readonly approval: Approval;
      readonly reconciledPayload: ChangePayload;
      readonly snapshotBeforeCommit: LibrarySnapshot;
      readonly persistSingleBatchManifestFirst: boolean;
    }): Promise<
      | { readonly ok: true; readonly receipt: StagingPromotionBatchReceipt }
      | { readonly ok: false; readonly result: StagingPromotionExecutionResult }
    > => {
      const { proposal, approval, reconciledPayload, snapshotBeforeCommit } = args;

      if (args.persistSingleBatchManifestFirst) {
        const singleBatchManifest: StagingPendingPromotionManifest = {
          schemaVersion: 2,
          promotionRunId: params.plan.promotionRunId,
          planDigest: params.plan.planDigest,
          collectionGeneration: workingCollection.collectionGeneration,
          libraryGeneration: params.plan.libraryGeneration,
          createdAtIso: new Date().toISOString(),
          batches: [
            buildPendingManifestSpec(
              batchPlan,
              reconciledPayload,
              proposal.digest,
              expectedLibraryRevision + 1,
              snapshotBeforeCommit,
            ),
          ],
        };
        if (params.persistPendingManifest) {
          const manifestCol = await attachPendingPromotionManifestToCollection({
            collection: workingCollection,
            manifest: singleBatchManifest,
          });
          const manifestSaved = await params.persistPendingManifest(
            manifestCol,
            workingCollection.collectionRevision,
          );
          if (!manifestSaved.ok) {
            return {
              ok: false,
              result: {
                status: failStatus(),
                committedReceipts,
                recoveredReceipts,
                updatedCollection: workingCollection,
                latestSnapshot,
                failedBatchId: batchPlan.batchId,
                errorMessage: `Failed persisting authorized pre-commit manifest for batch #${batchPlan.batchIndex}: ${manifestSaved.errorMessage}`,
              },
            };
          }
          workingCollection = manifestSaved.collection;
          if (manifestSaved.storeEpoch !== undefined) {
            expectedStoreEpoch = manifestSaved.storeEpoch;
          }
        } else {
          workingCollection = {
            ...workingCollection,
            pendingPromotionManifest: singleBatchManifest,
          };
        }
      }

      const applyResult = await applyChange(params.repo, proposal, approval);
      if (applyResult.status !== 'applied') {
        return {
          ok: false,
          result: {
            status: failStatus(),
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage:
              applyResult.status === 'replay'
                ? `Canonical batch ${batchPlan.batchId} was already replayed at revision ${applyResult.revision}.`
                : applyResult.reason ||
                  `Canonical commit returned status "${applyResult.status}".`,
          },
        };
      }

      expectedLibraryRevision = applyResult.revision;
      for (const op of reconciledPayload.ops) {
        if (op.kind === 'createConcept') {
          expectedConceptRevisions.set(op.concept.id, 0);
        } else if (op.kind === 'addExpression') {
          const cid = op.expression.conceptId;
          expectedConceptRevisions.set(
            cid,
            (expectedConceptRevisions.get(cid) ?? op.expectedConceptRevision) + 1,
          );
        } else if (op.kind === 'updateConceptMetadata') {
          const cid = op.conceptId;
          expectedConceptRevisions.set(
            cid,
            (expectedConceptRevisions.get(cid) ?? op.expectedRevision) + 1,
          );
        }
      }

      latestSnapshot = await fetchSnapshot();
      const nowIso = new Date().toISOString();
      const rowIdByOpId = new Map<string, { readonly rowId: string; readonly fieldKind?: ReviewFieldKind }>();
      if (batchPlan.expectedOps) {
        for (const spec of batchPlan.expectedOps) {
          if (spec.rowId) {
            rowIdByOpId.set(spec.opId, {
              rowId: spec.rowId,
              ...(spec.fieldKind ? { fieldKind: spec.fieldKind } : {}),
            });
          }
        }
      }
      const expectedOps = buildExpectedCanonicalOpSpecs(
        reconciledPayload,
        snapshotBeforeCommit,
        rowIdByOpId,
      );
      const committedOpIds = reconciledPayload.ops.map((o) => o.opId);
      const committedOpIdSet = new Set(committedOpIds);
      const promotedRowIdSet = new Set(batchPlan.rowIds);
      const boundFieldAttributions = (batchPlan.fieldAttributions ?? []).filter(
        (entry) =>
          promotedRowIdSet.has(entry.rowId) &&
          entry.opId !== undefined &&
          committedOpIdSet.has(entry.opId),
      );
      const receipt: StagingPromotionBatchReceipt = {
        promotionRunId: params.plan.promotionRunId,
        batchId: batchPlan.batchId,
        batchIndex: batchPlan.batchIndex,
        batchPayloadDigest: proposal.digest,
        opIds: committedOpIds,
        expectedOps: expectedOps.map((spec) => ({
          opId: spec.opId,
          kind: spec.kind,
          recordIds: [...spec.recordIds],
          ...(spec.rowId ? { rowId: spec.rowId } : {}),
          ...(spec.fieldKind ? { fieldKind: spec.fieldKind } : {}),
        })),
        promotedRowIds: batchPlan.rowIds,
        createdConceptIds: batchPlan.createdConceptIds,
        updatedConceptIds: batchPlan.updatedConceptIds,
        committedLibraryGeneration: reconciledPayload.libraryGeneration,
        committedLibraryRevision: applyResult.revision,
        committedAtIso: nowIso,
        nonCanonicalReceipt: true,
        receiptPersistenceScope: 'persisted-staging-noncanonical',
        ...(boundFieldAttributions.length > 0
          ? {
              fieldAttributionStatus: 'recorded' as const,
              fieldAttributions: boundFieldAttributions,
            }
          : {}),
      };

      committedBatchSpecsById.set(batchPlan.batchId, {
        batchPayloadDigest: proposal.digest,
        expectedOps,
      });

      committedReceipts.push(receipt);
      const outcomesMap = new Map(Object.entries(batchPlan.rowOutcomes));
      const nextCol = await recordStagingPromotionBatchReceiptOnCollection({
        collection: workingCollection,
        receipt,
        rowOutcomes: outcomesMap,
        nowIso,
      });
      const saved = await params.persistCollectionUpdate(
        nextCol,
        workingCollection.collectionRevision,
      );
      if (!saved.ok) {
        return {
          ok: false,
          result: {
            status: 'partial-failed',
            committedReceipts,
            recoveredReceipts,
            updatedCollection: workingCollection,
            latestSnapshot,
            failedBatchId: batchPlan.batchId,
            errorMessage: `Canonical batch ${batchPlan.batchId} committed at revision ${applyResult.revision}, but saving the staging receipt failed (${saved.errorMessage}). Re-run reconciliation to attach the recovered receipt without duplicating canonical writes.`,
          },
        };
      }
      workingCollection = saved.collection;
      if (saved.storeEpoch !== undefined) {
        expectedStoreEpoch = saved.storeEpoch;
      }
      return { ok: true, receipt };
    };

    let stepResult:
      | { readonly ok: true; readonly receipt: StagingPromotionBatchReceipt }
      | { readonly ok: false; readonly result: StagingPromotionExecutionResult };

    if (usePerBatchHumanConfirm) {
      // Phase 1 (short lock): prepare reconciled final ProposedChange, then RELEASE lock.
      const prepared = await runStepLocked(() => prepareBatchProposalUnderLock());
      if (!prepared.ok) {
        return prepared.result;
      }

      // Phase 2 (OUTSIDE any lock): await explicit human confirmation of exact final ProposedChange.
      const humanApproval = await params.confirmBatchApproval!({
        batchPlan,
        proposal: prepared.proposal,
      });
      if (!humanApproval || humanApproval.digest !== prepared.proposal.digest) {
        return {
          status: failStatus(),
          committedReceipts,
          recoveredReceipts,
          updatedCollection: workingCollection,
          latestSnapshot,
          failedBatchId: batchPlan.batchId,
          errorMessage:
            'Canonical batch approval was declined, cancelled, or did not match proposal digest.',
        };
      }

      // Phase 3 (reacquire short lock): re-read authoritative state & snapshot, re-validate exact
      // final proposal digest & CAS, persist authorized single-batch manifest, then apply.
      stepResult = await runStepLocked(async () => {
        const rechecked = await prepareBatchProposalUnderLock();
        if (!rechecked.ok) {
          return rechecked;
        }
        if (
          rechecked.proposal.digest !== prepared.proposal.digest ||
          rechecked.proposal.digest !== humanApproval.digest
        ) {
          return {
            ok: false,
            result: {
              status: failStatus(),
              committedReceipts,
              recoveredReceipts,
              updatedCollection: workingCollection,
              latestSnapshot,
              failedBatchId: batchPlan.batchId,
              errorMessage: `Canonical proposal digest changed while awaiting confirmation for batch #${batchPlan.batchIndex} (approved ${humanApproval.digest.slice(0, 12)}, current ${rechecked.proposal.digest.slice(0, 12)}). Re-preview and re-approve before retrying.`,
            },
          };
        }
        return await commitAuthorizedProposalUnderLock({
          proposal: rechecked.proposal,
          approval: humanApproval,
          reconciledPayload: rechecked.reconciledPayload,
          snapshotBeforeCommit: rechecked.snapshotBeforeCommit,
          persistSingleBatchManifestFirst: true,
        });
      });
    } else {
      // Plan-approved execution: verify exact final reconciled ProposedChange.digest matches
      // the human-approved planApproval.batchPayloadDigests entry before approving & applying.
      stepResult = await runStepLocked(async () => {
        const prepared = await prepareBatchProposalUnderLock();
        if (!prepared.ok) {
          return prepared;
        }
        const approvedBatchEntry = params.planApproval!.batchPayloadDigests.find(
          (entry) =>
            entry.batchIndex === batchPlan.batchIndex &&
            entry.batchId === batchPlan.batchId,
        );
        if (
          !approvedBatchEntry ||
          prepared.reconciledPayload.batchId !== approvedBatchEntry.batchId ||
          prepared.proposal.digest !== approvedBatchEntry.batchPayloadDigest
        ) {
          return {
            ok: false,
            result: {
              status: failStatus(),
              committedReceipts,
              recoveredReceipts,
              updatedCollection: workingCollection,
              latestSnapshot,
              failedBatchId: batchPlan.batchId,
              errorMessage: `Reconciled canonical payload digest for batch #${batchPlan.batchIndex} (${batchPlan.batchId}) diverged from the human-approved batch payload digest (approved ${approvedBatchEntry?.batchPayloadDigest.slice(0, 12) ?? 'missing'}, reconciled ${prepared.proposal.digest.slice(0, 12)}). Zero unapproved operations were written; rebuild preview and explicitly re-approve.`,
            },
          };
        }
        const approval = approveChange(prepared.proposal);
        return await commitAuthorizedProposalUnderLock({
          proposal: prepared.proposal,
          approval,
          reconciledPayload: prepared.reconciledPayload,
          snapshotBeforeCommit: prepared.snapshotBeforeCommit,
          persistSingleBatchManifestFirst: false,
        });
      });
    }

    if (!stepResult.ok) {
      return stepResult.result;
    }

    params.onBatchProgress?.({
      completedBatches:
        reconciliation.alreadyReceiptedBatchIds.length +
        recoveredReceipts.length +
        committedReceipts.length,
      totalBatches,
      lastCommittedRevision: stepResult.receipt.committedLibraryRevision,
    });
  }

  return {
    status: 'completed',
    committedReceipts,
    recoveredReceipts,
    updatedCollection: workingCollection,
    latestSnapshot,
  };
}
