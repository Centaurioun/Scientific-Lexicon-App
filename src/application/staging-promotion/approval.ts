import {
  computeCanonicalProposalDigestSync,
  isSha256HexDigest,
} from '@/domain/canonical-audit-ownership';
import { canonicalJson } from '@/domain/changes';
import {
  createValidatedPreCommitBackupOffer,
  verifyPreCommitCommitAuthorization,
  type CommitAuthorizationResult,
  type PreCommitBackupProof,
  type ValidatedPreCommitBackupOffer,
} from '@/domain/review-guard';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  computeStagedRowWorkingDigestSync,
  createStagingId,
  sha256Utf8Sync,
  type StagingCollectionRecord,
  type StagingPersistenceMode,
} from '@/domain/staging-collections';
import type {
  StagingApprovedRowSpec,
  StagingPromotionBatchPlan,
  StagingPromotionPlan,
  StagingPromotionPlanApproval,
} from './contracts';

export function isStagingBackupProofValidForPlan(params: {
  readonly backupProof: PreCommitBackupProof | null | undefined;
  readonly snapshot: Pick<LibrarySnapshot, 'libraryGeneration' | 'libraryRevision'>;
  readonly expectedPlanDigest?: string;
  readonly expectedBatchId?: string;
}): boolean {
  const proof = params.backupProof;
  if (!proof) return false;
  if (
    !isSha256HexDigest(proof.backupDigest) ||
    typeof proof.byteLength !== 'number' ||
    !Number.isFinite(proof.byteLength) ||
    proof.byteLength <= 0 ||
    typeof proof.filename !== 'string' ||
    proof.filename.trim().length === 0 ||
    typeof proof.offeredAt !== 'string' ||
    !Number.isFinite(Date.parse(proof.offeredAt))
  ) {
    return false;
  }
  if (
    proof.snapshotGeneration !== params.snapshot.libraryGeneration ||
    proof.snapshotRevision !== params.snapshot.libraryRevision
  ) {
    return false;
  }
  // Strict AND match on BOTH proposalDigest and reviewIntentDigest (no permissive OR bypass).
  if (
    params.expectedPlanDigest &&
    (proof.proposalDigest !== params.expectedPlanDigest ||
      proof.reviewIntentDigest !== params.expectedPlanDigest)
  ) {
    return false;
  }
  if (params.expectedBatchId && proof.batchId !== params.expectedBatchId) {
    return false;
  }
  return true;
}

export async function createStagingPromotionBackupOffer(params: {
  readonly snapshot: LibrarySnapshot;
  readonly plan: StagingPromotionPlan;
  readonly nowIso?: string;
}): Promise<ValidatedPreCommitBackupOffer> {
  return createValidatedPreCommitBackupOffer({
    snapshot: params.snapshot,
    proposalDigest: params.plan.planDigest,
    batchId: params.plan.batches[0]?.batchId ?? params.plan.promotionRunId,
    reviewIntentDigest: params.plan.planDigest,
    filenamePrefix: 'termforge-pre-promotion-backup',
    now: params.nowIso,
  });
}

/**
 * Verifies staging pre-commit backup authorization directly through the canonical
 * `verifyPreCommitCommitAuthorization` guard in `src/domain/review-guard.ts` (Task B).
 */
export function verifyStagingPreCommitBackupAuthorization(params: {
  readonly plan: StagingPromotionPlan;
  readonly snapshot: LibrarySnapshot;
  readonly backupProof: PreCommitBackupProof | null | undefined;
  readonly acknowledged: boolean;
}): CommitAuthorizationResult {
  const expectedBatchId =
    params.plan.batches[0]?.batchId ?? params.plan.promotionRunId;
  if (
    !isStagingBackupProofValidForPlan({
      backupProof: params.backupProof,
      snapshot: params.snapshot,
      expectedPlanDigest: params.plan.planDigest,
      expectedBatchId,
    })
  ) {
    return {
      ok: false,
      reason:
        'A fresh, validated pre-commit backup offer matching this exact promotion plan, batch, library generation, and revision is required.',
    };
  }
  return verifyPreCommitCommitAuthorization({
    plannedProposal: {
      digest: params.plan.planDigest,
      batchId: expectedBatchId,
      baseLibraryRevision: params.plan.baseLibraryRevision,
      libraryGeneration: params.plan.libraryGeneration,
    },
    expectedReviewIntentDigest: params.plan.planDigest,
    actualReviewIntentDigest: params.plan.planDigest,
    authoritativeSnapshot: params.snapshot,
    backupProof: params.backupProof ?? null,
    preCommitAckChecked: params.acknowledged,
    freshnessConfirmed: true,
  });
}


export function buildSourceMappingDigestsMap(
  collection: StagingCollectionRecord,
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const s of collection.sources) {
    out[s.sourceId] = `${s.rawByteSha256}:${s.mappingDigest}`;
  }
  return out;
}

export function computePlanApprovalSignatureDigest(params: {
  readonly approvalId: string;
  readonly promotionRunId: string;
  readonly planDigest: string;
  readonly collectionId: string;
  readonly collectionName?: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly retentionMode?: StagingPersistenceMode;
  readonly storeEpoch?: number;
  readonly mutationEpoch?: number;
  readonly executionEpoch?: number;
  readonly sourceMappingDigests?: Readonly<Record<string, string>>;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly batchPayloadDigests: readonly {
    readonly batchIndex: number;
    readonly batchId: string;
    readonly batchPayloadDigest: string;
  }[];
  readonly rowWorkingDigests: Readonly<Record<string, string>>;
  readonly selectedRowSpecs?: Readonly<Record<string, StagingApprovedRowSpec>>;
  readonly backupDigest: string | null;
  readonly backupProof?: PreCommitBackupProof | null;
  readonly preCommitBackupAcknowledged: boolean;
  readonly approvedAtIso: string;
}): string {
  return sha256Utf8Sync(
    canonicalJson({
      kind: 'staging-promotion-plan-approval-v1',
      ...params,
    }),
  );
}

/**
 * Creates an explicit immutable `StagingPromotionPlanApproval` captured at human
 * confirmation time and bound to exact `planDigest`, batch payload digests, selected row
 * specs & working digests, collection state/name/sources, retention mode & epochs,
 * canonical library snapshot, and verified backup proof + explicit acknowledgment
 * (TF-HARDEN-01 Tasks B & C).
 */
export function approveStagingPromotionPlan(params: {
  readonly plan: StagingPromotionPlan;
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly retentionMode?: StagingPersistenceMode;
  readonly storeEpoch?: number;
  readonly mutationEpoch?: number;
  readonly executionEpoch?: number;
  readonly backupProof?: PreCommitBackupProof | null;
  readonly preCommitBackupAcknowledged?: boolean;
  readonly nowIso?: string;
}): StagingPromotionPlanApproval {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const rowById = new Map(params.collection.rows.map((r) => [r.rowId, r]));
  const rowWorkingDigests: Record<string, string> = {};
  const selectedRowSpecs: Record<string, StagingApprovedRowSpec> = {};
  for (const b of params.plan.batches) {
    for (const rowId of b.rowIds) {
      const row = rowById.get(rowId);
      const outcome = b.rowOutcomes[rowId];
      if (row) {
        const workingDigest = computeStagedRowWorkingDigestSync(row);
        rowWorkingDigests[rowId] = workingDigest;
        if (outcome) {
          selectedRowSpecs[rowId] = Object.freeze({
            rowWorkingDigest: workingDigest,
            decisionKind: row.reconciliationDecision.kind,
            targetConceptId: outcome.conceptId,
            promotionStatus: outcome.status,
          });
        }
      }
    }
  }
  const batchPayloadDigests = params.plan.batches.map((b) =>
    Object.freeze({
      batchIndex: b.batchIndex,
      batchId: b.batchId,
      batchPayloadDigest:
        b.batchPayloadDigest ?? computeCanonicalProposalDigestSync(b.batchPayload),
    }),
  );
  const resolvedProof = params.backupProof ?? params.plan.backupProof ?? null;
  const expectedBatchId =
    params.plan.batches[0]?.batchId ?? params.plan.promotionRunId;
  const verifiedBackup = isStagingBackupProofValidForPlan({
    backupProof: resolvedProof,
    snapshot: params.snapshot,
    expectedPlanDigest: params.plan.planDigest,
    expectedBatchId,
  })
    ? Object.freeze({ ...resolvedProof! })
    : null;
  const sourceMappingDigests = Object.freeze(
    buildSourceMappingDigestsMap(params.collection),
  );
  const approvalId = createStagingId('stgapp');
  const core = {
    approvalId,
    promotionRunId: params.plan.promotionRunId,
    planDigest: params.plan.planDigest,
    collectionId: params.plan.collectionId,
    collectionName: params.collection.name,
    collectionGeneration: params.plan.collectionGeneration,
    collectionRevision: params.plan.collectionRevision,
    collectionContentDigest: params.plan.collectionContentDigest,
    ...(params.retentionMode !== undefined
      ? { retentionMode: params.retentionMode }
      : {}),
    ...(params.storeEpoch !== undefined ? { storeEpoch: params.storeEpoch } : {}),
    ...(params.mutationEpoch !== undefined
      ? { mutationEpoch: params.mutationEpoch }
      : {}),
    ...(params.executionEpoch !== undefined
      ? { executionEpoch: params.executionEpoch }
      : {}),
    sourceMappingDigests,
    libraryGeneration: params.plan.libraryGeneration,
    baseLibraryRevision: params.plan.baseLibraryRevision,
    batchPayloadDigests: Object.freeze(batchPayloadDigests),
    rowWorkingDigests: Object.freeze(rowWorkingDigests),
    selectedRowSpecs: Object.freeze(selectedRowSpecs),
    backupDigest: verifiedBackup?.backupDigest ?? null,
    backupProof: verifiedBackup,
    preCommitBackupAcknowledged: Boolean(params.preCommitBackupAcknowledged),
    approvedAtIso: nowIso,
  };
  const approvalSignatureDigest = computePlanApprovalSignatureDigest(core);
  return Object.freeze({
    kind: 'staging-promotion-plan-approval-v1',
    ...core,
    approvalSignatureDigest,
  });
}

export function verifyStagingPromotionPlanApproval(params: {
  readonly approval: StagingPromotionPlanApproval | null | undefined;
  readonly plan: StagingPromotionPlan;
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly pendingBatches: readonly StagingPromotionBatchPlan[];
  readonly retentionMode?: StagingPersistenceMode;
  readonly executionEpoch?: number;
  readonly requireVerifiedBackupProof?: boolean;
  readonly allowAdvancedSnapshotRevision?: boolean;
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const { approval, plan, collection, snapshot, pendingBatches } = params;
  if (!approval || approval.kind !== 'staging-promotion-plan-approval-v1') {
    return {
      ok: false,
      reason: 'Missing or invalid StagingPromotionPlanApproval token.',
    };
  }
  const coreForSig = {
    approvalId: approval.approvalId,
    promotionRunId: approval.promotionRunId,
    planDigest: approval.planDigest,
    collectionId: approval.collectionId,
    ...(approval.collectionName !== undefined
      ? { collectionName: approval.collectionName }
      : {}),
    collectionGeneration: approval.collectionGeneration,
    collectionRevision: approval.collectionRevision,
    collectionContentDigest: approval.collectionContentDigest,
    ...(approval.retentionMode !== undefined
      ? { retentionMode: approval.retentionMode }
      : {}),
    ...(approval.storeEpoch !== undefined ? { storeEpoch: approval.storeEpoch } : {}),
    ...(approval.mutationEpoch !== undefined
      ? { mutationEpoch: approval.mutationEpoch }
      : {}),
    ...(approval.executionEpoch !== undefined
      ? { executionEpoch: approval.executionEpoch }
      : {}),
    ...(approval.sourceMappingDigests !== undefined
      ? { sourceMappingDigests: approval.sourceMappingDigests }
      : {}),
    libraryGeneration: approval.libraryGeneration,
    baseLibraryRevision: approval.baseLibraryRevision,
    batchPayloadDigests: approval.batchPayloadDigests,
    rowWorkingDigests: approval.rowWorkingDigests,
    ...(approval.selectedRowSpecs !== undefined
      ? { selectedRowSpecs: approval.selectedRowSpecs }
      : {}),
    backupDigest: approval.backupDigest,
    ...(approval.backupProof !== undefined ? { backupProof: approval.backupProof } : {}),
    preCommitBackupAcknowledged: approval.preCommitBackupAcknowledged,
    approvedAtIso: approval.approvedAtIso,
  };
  const expectedSig = computePlanApprovalSignatureDigest(coreForSig);
  if (approval.approvalSignatureDigest !== expectedSig) {
    return {
      ok: false,
      reason: 'StagingPromotionPlanApproval signature digest mismatch (tampered approval).',
    };
  }
  if (
    approval.planDigest !== plan.planDigest ||
    approval.promotionRunId !== plan.promotionRunId ||
    approval.collectionId !== plan.collectionId ||
    approval.collectionGeneration !== plan.collectionGeneration ||
    approval.libraryGeneration !== plan.libraryGeneration ||
    approval.baseLibraryRevision !== plan.baseLibraryRevision
  ) {
    return {
      ok: false,
      reason:
        'StagingPromotionPlanApproval does not match the active promotion plan digest, collection generation, or base library revision.',
    };
  }
  if (
    collection.collectionId !== approval.collectionId ||
    collection.collectionGeneration !== approval.collectionGeneration
  ) {
    return {
      ok: false,
      reason: 'Active staging collection identity or generation differs from the approved plan.',
    };
  }
  if (
    approval.collectionName !== undefined &&
    collection.name !== approval.collectionName
  ) {
    return {
      ok: false,
      reason: 'Staging collection was renamed after human approval; re-review and re-approve.',
    };
  }
  if (
    params.retentionMode !== undefined &&
    approval.retentionMode !== undefined &&
    params.retentionMode !== approval.retentionMode
  ) {
    return {
      ok: false,
      reason: `Staging retention mode changed from "${approval.retentionMode}" to "${params.retentionMode}" after approval; re-review and re-approve.`,
    };
  }
  if (
    params.executionEpoch !== undefined &&
    approval.executionEpoch !== undefined &&
    params.executionEpoch !== approval.executionEpoch
  ) {
    return {
      ok: false,
      reason: 'Staging workspace execution epoch changed after approval; re-review and re-approve.',
    };
  }
  if (approval.sourceMappingDigests !== undefined) {
    const liveSources = buildSourceMappingDigestsMap(collection);
    if (canonicalJson(liveSources) !== canonicalJson(approval.sourceMappingDigests)) {
      return {
        ok: false,
        reason: 'Staging collection sources or column mappings changed after human approval.',
      };
    }
  }
  if (snapshot.libraryGeneration !== approval.libraryGeneration) {
    return {
      ok: false,
      reason: 'Canonical libraryGeneration changed after plan approval.',
    };
  }
  if (approval.batchPayloadDigests.length !== plan.batches.length) {
    return {
      ok: false,
      reason: 'Approved batch count does not match promotion plan batches.',
    };
  }
  for (let i = 0; i < plan.batches.length; i += 1) {
    const b = plan.batches[i]!;
    const a = approval.batchPayloadDigests[i]!;
    const actualPayloadDigest = computeCanonicalProposalDigestSync(b.batchPayload);
    if (
      a.batchIndex !== b.batchIndex ||
      a.batchId !== b.batchId ||
      a.batchPayloadDigest !== actualPayloadDigest ||
      (b.batchPayloadDigest !== undefined && b.batchPayloadDigest !== actualPayloadDigest)
    ) {
      return {
        ok: false,
        reason: `Batch #${b.batchIndex} (${b.batchId}) canonical payload was modified after approval.`,
      };
    }
  }
  const rowById = new Map(collection.rows.map((r) => [r.rowId, r]));
  for (const pb of pendingBatches) {
    for (const rowId of pb.rowIds) {
      const row = rowById.get(rowId);
      const expectedDigest = approval.rowWorkingDigests[rowId];
      if (!row || !expectedDigest) {
        return {
          ok: false,
          reason: `Staged row "${rowId}" is missing from the collection or approval manifest.`,
        };
      }
      const actualDigest = computeStagedRowWorkingDigestSync(row);
      if (actualDigest !== expectedDigest) {
        return {
          ok: false,
          reason: `Staged row "${rowId}" working values changed after the promotion plan was approved.`,
        };
      }
      const approvedRowSpec = approval.selectedRowSpecs?.[rowId];
      if (approvedRowSpec) {
        if (row.reconciliationDecision.kind !== approvedRowSpec.decisionKind) {
          return {
            ok: false,
            reason: `Staged row "${rowId}" reconciliation decision changed after plan approval.`,
          };
        }
        if (
          approvedRowSpec.promotionStatus === 'promoted-enriched' &&
          row.reconciliationDecision.selectedTargetConceptId !==
            approvedRowSpec.targetConceptId
        ) {
          return {
            ok: false,
            reason: `Staged row "${rowId}" target concept changed after plan approval.`,
          };
        }
      }
      if (
        row.reconciliationDecision.decidedAgainstRowDigest &&
        row.reconciliationDecision.decidedAgainstRowDigest !== actualDigest
      ) {
        return {
          ok: false,
          reason: `Staged row "${rowId}" reconciliation decision is stale relative to its working values.`,
        };
      }
    }
  }
  if (params.requireVerifiedBackupProof) {
    if (!approval.backupDigest || !approval.preCommitBackupAcknowledged) {
      return {
        ok: false,
        reason:
          'A verified pre-commit portable backup offer and explicit user acknowledgment are required before executing promotion.',
      };
    }
    const proofToVerify = approval.backupProof ?? plan.backupProof ?? null;
    const backupSnapshotForCheck: LibrarySnapshot = params.allowAdvancedSnapshotRevision
      ? { ...snapshot, libraryRevision: plan.baseLibraryRevision }
      : snapshot;
    const authRes = verifyStagingPreCommitBackupAuthorization({
      plan,
      snapshot: backupSnapshotForCheck,
      backupProof: proofToVerify,
      acknowledged: approval.preCommitBackupAcknowledged,
    });
    if (!authRes.ok) {
      return {
        ok: false,
        reason: authRes.reason,
      };
    }
    if (proofToVerify && proofToVerify.backupDigest !== approval.backupDigest) {
      return {
        ok: false,
        reason: 'Approved backup digest does not match verified pre-commit backup proof.',
      };
    }
  }
  return { ok: true };
}

