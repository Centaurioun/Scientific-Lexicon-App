import {
  approveChange,
  applyChange,
  listLibrary,
  proposeChange,
} from './library';
import { reconcileSharedReviewBatchAgainstSnapshot } from './shared-terminology-review';
import {
  reconcileStagingCollection,
  type CanonicalCandidateMatchEvidence,
  type StagedRowReconciliationResult,
  type StagingCollectionReconciliationReport,
} from './staging-reconciliation';
import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
  isSha256HexDigest,
  verifyCanonicalBatchOwnership,
  type ExpectedCanonicalOpSpec,
} from '@/domain/canonical-audit-ownership';
import {
  canonicalJson,
  MAX_CHANGE_OPS_PER_BATCH,
  type Approval,
  type ChangeOp,
  type ChangePayload,
  type ProposedChange,
} from '@/domain/changes';
import {
  computeConservativeDuplicateKey,
  createHomonymOverrideDecisionOp,
  evaluateCandidateDuplicatePreflight,
} from '@/domain/duplicate-policy';
import type { LibraryRepository } from '@/domain/repository';
import {
  createValidatedPreCommitBackupOffer,
  verifyPreCommitCommitAuthorization,
  type CommitAuthorizationResult,
  type PreCommitBackupProof,
  type ValidatedPreCommitBackupOffer,
} from '@/domain/review-guard';
import {
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
  formatLanguageUse,
  isExpressionProtected,
  type ConceptDefinition,
  type ConceptLabel,
  type ExpressionRole,
  type LanguageTag,
  type LanguageUse,
  type LibrarySnapshot,
  type StructuredProvenanceRef,
} from '@/domain/schema';
import type {
  FieldProposal,
  HumanSuitabilityDecision,
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import {
  attachPendingPromotionManifestToCollection,
  computeStagedRowWorkingDigestSync,
  createStagingId,
  getPrimaryDisplaySurface,
  recordStagingPromotionBatchReceiptOnCollection,
  sha256Utf8Sync,
  type StagedCollectionRow,
  type StagedReconciliationDecisionKind,
  type StagingCollectionRecord,
  type StagingExpectedCanonicalOpSpec,
  type StagingFieldValues,
  type StagingPendingPromotionBatchSpec,
  type StagingPendingPromotionManifest,
  type StagingPersistenceMode,
  type StagingPromotionBatchReceipt,
  type StagingRowPromotionStatus,
  type StagingSourceReceipt,
} from '@/domain/staging-collections';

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

export interface FiveLayerRowInspectorView {
  readonly rowId: string;
  readonly rowNumber: number;
  readonly sourceName: string;
  readonly layer1Original: StagingFieldValues;
  readonly layer2Working: StagingFieldValues;
  readonly layer3CanonicalMatch: {
    readonly classification: StagedRowReconciliationResult['classification'];
    readonly primaryTargetConceptId: string | null;
    readonly primaryTargetLabel: string | null;
    readonly primaryTargetRevision: number | null;
    readonly primaryMatch: CanonicalCandidateMatchEvidence | null;
    readonly isDecisionStale: boolean;
    readonly staleReason: string | null;
    readonly intraCollectionOverlapCount: number;
    readonly crossCollectionOverlapCount: number;
  };
  readonly layer4AiProposals: {
    readonly present: boolean;
    readonly ramOnly: true;
    readonly providerId: string | null;
    readonly modelId: string | null;
    readonly objective: string | null;
    readonly evaluation: SharedReviewTargetEvaluation | null;
    readonly proposalsByField: Readonly<Record<string, FieldProposal>>;
  };
  readonly layer5FinalSelected: {
    readonly enExpression: string | null;
    readonly trExpression: string | null;
    readonly abbreviation: string | null;
    readonly subjectField: string | null;
    readonly definition: string | null;
    readonly decisionKind: StagedReconciliationDecisionKind;
    readonly suitabilityDecision: HumanSuitabilityDecision;
    readonly readiness:
      | 'ready-create'
      | 'ready-enrich'
      | 'skip-duplicate'
      | 'already-promoted'
      | 'excluded';
    readonly readinessReason: string;
  };
}

export interface StagingPromotionPreviewRow {
  readonly rowId: string;
  readonly rowNumber: number;
  readonly displaySurface: string;
  readonly actionKind: 'create-new-concept' | 'enrich-existing-concept' | 'skip-duplicate';
  readonly targetConceptId: string;
  readonly targetConceptLabel: string;
  readonly fieldKind: ReviewFieldKind | 'concept-creation' | 'duplicate-skip';
  readonly beforeValue: string | null;
  readonly afterValue: string | null;
  readonly summary: string;
}

export interface StagingPromotionExcludedRow {
  readonly rowId: string;
  readonly rowNumber: number;
  readonly displaySurface: string;
  readonly reason: string;
}

export interface StagingPromotionBatchPlan {
  readonly batchIndex: number;
  readonly batchId: string;
  readonly batchPayloadDigest?: string;
  readonly expectedOps?: readonly StagingExpectedCanonicalOpSpec[];
  readonly batchPayload: ChangePayload;
  readonly rowIds: readonly string[];
  readonly rowOutcomes: Readonly<
    Record<
      string,
      {
        readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
        readonly conceptId: string;
      }
    >
  >;
  readonly createdConceptIds: readonly string[];
  readonly updatedConceptIds: readonly string[];
}

export interface StagingPromotionPlan {
  readonly promotionRunId: string;
  readonly planDigest: string;
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly backupProofAvailable: boolean;
  readonly existingBackupCount: number;
  readonly backupProof?: PreCommitBackupProof | null;
  readonly batches: readonly StagingPromotionBatchPlan[];
  readonly previewRows: readonly StagingPromotionPreviewRow[];
  readonly skippedDuplicates: readonly {
    readonly rowId: string;
    readonly displaySurface: string;
    readonly reason: string;
  }[];
  readonly alreadyPromotedRowIds: readonly string[];
  readonly excludedRows: readonly StagingPromotionExcludedRow[];
  readonly counts: {
    readonly createConceptRowCount: number;
    readonly enrichConceptRowCount: number;
    readonly skippedDuplicateCount: number;
    readonly alreadyPromotedCount: number;
    readonly excludedCount: number;
    readonly totalOps: number;
    readonly batchCount: number;
  };
}

export interface StagingApprovedRowSpec {
  readonly rowWorkingDigest: string;
  readonly decisionKind: StagedReconciliationDecisionKind;
  readonly targetConceptId: string | null;
  readonly promotionStatus: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
}

export interface AuthoritativeStagingCollectionState {
  readonly exists: boolean;
  readonly collection: StagingCollectionRecord | null;
  readonly retentionMode?: StagingPersistenceMode;
  readonly storeEpoch?: number;
  readonly mutationEpoch?: number;
  readonly executionEpoch?: number;
}

export interface StagingPromotionPlanApproval {
  readonly kind: 'staging-promotion-plan-approval-v1';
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
  readonly approvalSignatureDigest: string;
}

export interface StagingPromotionReconciliationCheck {
  readonly alreadyReceiptedBatchIds: readonly string[];
  readonly recoveredReceipts: readonly {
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
  }[];
  readonly pendingBatches: readonly StagingPromotionBatchPlan[];
  readonly ambiguousCommittedBatchIds?: readonly string[];
}

export interface StagingPromotionExecutionResult {
  readonly status: 'completed' | 'partial-failed' | 'nothing-to-commit' | 'stale-blocked';
  readonly committedReceipts: readonly StagingPromotionBatchReceipt[];
  readonly recoveredReceipts: readonly StagingPromotionBatchReceipt[];
  readonly updatedCollection: StagingCollectionRecord;
  readonly latestSnapshot: LibrarySnapshot;
  readonly failedBatchId?: string;
  readonly errorMessage?: string;
}

const PROMOTION_CREATE_DECISIONS = new Set<StagedReconciliationDecisionKind>([
  'prepare-new-concept',
  'retain-distinct-concept',
]);

const PROMOTION_ENRICH_DECISIONS = new Set<StagedReconciliationDecisionKind>([
  'prepare-complementary-fields',
  'resolve-conflict-prefer-staged',
]);

const PROMOTION_SKIP_DUPLICATE_DECISIONS = new Set<StagedReconciliationDecisionKind>([
  'keep-existing',
  'skip-duplicate',
  'resolve-conflict-keep-existing',
]);

function toLangUse(tag: LanguageTag): LanguageUse {
  return { kind: 'language', tag };
}

function inferRowLang(values: StagingFieldValues): LanguageTag {
  if (values.languageTag === 'tr') return 'tr';
  if (values.languageTag === 'en') return 'en';
  if (values.trExpression && !values.enExpression) return 'tr';
  const probe = values.enExpression || values.trExpression || values.abbreviation || '';
  return /[ğüşıöçĞÜŞİÖÇ]/.test(probe) ? 'tr' : 'en';
}

export function computeStagingEvaluationCompositeKey(params: {
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly row: Pick<StagedCollectionRow, 'rowId' | 'groupKey' | 'originalValues' | 'workingValues'>;
}): string {
  const rowWorkingDigest = computeStagedRowWorkingDigestSync(params.row);
  return `${params.collectionId}::${params.collectionGeneration}::${params.row.rowId}::${rowWorkingDigest}`;
}

export function isStagingRowEvaluationFresh(params: {
  readonly evaluation: SharedReviewTargetEvaluation | null | undefined;
  readonly row: StagedCollectionRow;
  readonly collectionGeneration?: string;
  readonly snapshot: LibrarySnapshot;
}): boolean {
  const ev = params.evaluation;
  if (!ev) return false;
  if (ev.identity.targetId !== params.row.rowId) return false;
  if (
    ev.identity.libraryGeneration &&
    ev.identity.libraryGeneration !== params.snapshot.libraryGeneration
  ) {
    return false;
  }
  if (
    ev.identity.sourceRunId &&
    params.row.collectionId &&
    ev.identity.sourceRunId !== params.row.collectionId
  ) {
    return false;
  }
  if (
    params.collectionGeneration &&
    ev.identity.sourceTextDigest &&
    ev.identity.sourceTextDigest !== params.collectionGeneration
  ) {
    return false;
  }
  if (ev.identity.contentDigest) {
    const currentRowDigest = computeStagedRowWorkingDigestSync(params.row);
    if (ev.identity.contentDigest !== currentRowDigest) {
      return false;
    }
  }
  return true;
}

export function hasValidStagingSourceProvenance(
  sourceReceipt: StagingSourceReceipt | undefined,
): sourceReceipt is StagingSourceReceipt {
  return Boolean(
    sourceReceipt &&
      typeof sourceReceipt.rawByteSha256 === 'string' &&
      /^[0-9a-f]{64}$/i.test(sourceReceipt.rawByteSha256) &&
      typeof sourceReceipt.mappingDigest === 'string' &&
      /^[0-9a-f]{64}$/i.test(sourceReceipt.mappingDigest),
  );
}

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

function resolveHumanSelectedFieldValue(params: {
  readonly fieldKind: ReviewFieldKind;
  readonly workingValue: string | null;
  readonly evaluation: SharedReviewTargetEvaluation | null;
  readonly selectedComplementaryFields: readonly ReviewFieldKind[];
  readonly restrictByComplementarySelection: boolean;
}): string | null {
  const workingClean = params.workingValue?.trim() || null;

  if (params.evaluation) {
    const fp = params.evaluation.fieldProposals.find(
      (p) => p.fieldKind === params.fieldKind,
    );
    if (fp) {
      // N03: Reject, Exclude, and Defer cleanly omit the field from Layer 5 / promotion
      // while leaving immutable Layer 1 originalValues untouched.
      if (
        fp.humanDecision === 'reject' ||
        fp.humanDecision === 'exclude' ||
        fp.humanDecision === 'defer'
      ) {
        return null;
      }
      // Explicit human "Keep Original / Working Value" selection preserves Layer 2 working value.
      if (fp.humanDecision === 'keep-original') {
        if (
          params.restrictByComplementarySelection &&
          !params.selectedComplementaryFields.includes(params.fieldKind)
        ) {
          return null;
        }
        return workingClean;
      }
      if (fp.humanDecision === 'edit') {
        return fp.editedValue?.trim() || null;
      }
      if (fp.humanDecision === 'accept') {
        const accepted = fp.proposedValue?.trim() || fp.editedValue?.trim() || workingClean;
        return accepted;
      }
      // Pending AI decision: NEVER auto-apply any unapproved AI `proposedValue`,
      // and NEVER erase an existing Layer 2 working value when AI abstained/omitted/flagged.
      if (
        params.restrictByComplementarySelection &&
        !params.selectedComplementaryFields.includes(params.fieldKind)
      ) {
        return null;
      }
      return workingClean;
    }
  }

  if (
    params.restrictByComplementarySelection &&
    !params.selectedComplementaryFields.includes(params.fieldKind)
  ) {
    return null;
  }
  return workingClean;
}

/**
 * Projects a staged row into its exact 5-layer inspection structure:
 * 1. Original immutable values
 * 2. Editable working values
 * 3. Canonical Lexicon match & field diffs
 * 4. RAM-only AI review proposals (never stored in Inbox/canonical)
 * 5. Final human-selected values & promotion readiness
 */
export function projectRowToFiveLayerInspector(params: {
  readonly row: StagedCollectionRow;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly evaluation?: SharedReviewTargetEvaluation | null;
  readonly collectionGeneration?: string;
  readonly sourceReceipt?: StagingSourceReceipt;
  readonly snapshot: LibrarySnapshot;
}): FiveLayerRowInspectorView {
  const { row, reconciliation, snapshot } = params;
  const evaluation = isStagingRowEvaluationFresh({
    evaluation: params.evaluation,
    row,
    collectionGeneration: params.collectionGeneration,
    snapshot,
  })
    ? (params.evaluation ?? null)
    : null;
  const dec = row.reconciliationDecision;

  const primaryMatch =
    reconciliation.canonicalMatches.find(
      (m) => m.conceptId === (dec.selectedTargetConceptId ?? reconciliation.primaryTargetConceptId),
    ) ??
    reconciliation.canonicalMatches[0] ??
    null;

  const proposalsByField: Record<string, FieldProposal> = {};
  if (evaluation) {
    for (const fp of evaluation.fieldProposals) {
      proposalsByField[fp.fieldKind] = fp;
    }
  }

  const suitabilityDecision: HumanSuitabilityDecision =
    evaluation?.suitability.humanDecision ?? 'pending';

  const restrictComplementary =
    dec.kind === 'prepare-complementary-fields' && dec.selectedComplementaryFields.length > 0;

  const finalEn = resolveHumanSelectedFieldValue({
    fieldKind: 'en-expression',
    workingValue: row.workingValues.enExpression,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalTr = resolveHumanSelectedFieldValue({
    fieldKind: 'tr-expression',
    workingValue: row.workingValues.trExpression,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalAbbr = resolveHumanSelectedFieldValue({
    fieldKind: 'abbreviation',
    workingValue: row.workingValues.abbreviation,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalSubj = resolveHumanSelectedFieldValue({
    fieldKind: 'subject-field',
    workingValue: row.workingValues.subjectField,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalDef = resolveHumanSelectedFieldValue({
    fieldKind: 'definition',
    workingValue: row.workingValues.definition,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });

  // Determine readiness
  let readiness: FiveLayerRowInspectorView['layer5FinalSelected']['readiness'] = 'excluded';
  let readinessReason = '';

  const targetId = dec.selectedTargetConceptId ?? reconciliation.primaryTargetConceptId;
  const targetConcept = targetId
    ? snapshot.concepts.find((c) => c.id === targetId) ?? null
    : null;

  if (
    dec.promotionStatus === 'promoted-new' ||
    dec.promotionStatus === 'promoted-enriched'
  ) {
    readiness = 'already-promoted';
    readinessReason = `Already promoted to canonical Lexicon in batch ${dec.promotedBatchId ?? 'recorded'}.`;
  } else if (!row.isValid) {
    readiness = 'excluded';
    readinessReason = 'Row is invalid or blank.';
  } else if (reconciliation.isDecisionStale) {
    readiness = 'excluded';
    readinessReason =
      reconciliation.staleDecisionReason ||
      'Decision is stale against current Lexicon or row edits; re-confirm required.';
  } else if (
    suitabilityDecision === 'reject-session' ||
    suitabilityDecision === 'route-phrasebank' ||
    suitabilityDecision === 'defer'
  ) {
    readiness = 'excluded';
    readinessReason = `Excluded by suitability decision (${suitabilityDecision}).`;
  } else if (PROMOTION_SKIP_DUPLICATE_DECISIONS.has(dec.kind)) {
    readiness = 'skip-duplicate';
    readinessReason = 'Confirmed duplicate / keep-existing: will not overwrite canonical Lexicon.';
  } else if (dec.kind === 'unresolved' || dec.kind === 'defer' || dec.kind === 'defer-conflict') {
    readiness = 'excluded';
    readinessReason = 'Unresolved or deferred: remains in staging until explicitly decided.';
  } else if (PROMOTION_ENRICH_DECISIONS.has(dec.kind)) {
    if (!targetId || !targetConcept || targetConcept.lifecycleStatus !== 'active') {
      readiness = 'excluded';
      readinessReason = 'Selected canonical target concept is missing or inactive (archived/merged).';
    } else if (!finalEn && !finalTr && !finalAbbr && !finalSubj && !finalDef) {
      readiness = 'excluded';
      readinessReason = 'No human-approved complementary or replacement fields selected.';
    } else {
      readiness = 'ready-enrich';
      readinessReason = `Ready to enrich existing active concept "${primaryMatch?.preferredLabel ?? targetId}".`;
    }
  } else if (PROMOTION_CREATE_DECISIONS.has(dec.kind)) {
    const hasPrimaryExpr = Boolean(finalEn || finalTr || finalAbbr);
    if (!hasPrimaryExpr) {
      readiness = 'excluded';
      readinessReason =
        'Cannot create a new concept without at least one explicitly approved expression (EN, TR, or Abbreviation).';
    } else {
      readiness = 'ready-create';
      readinessReason =
        dec.kind === 'retain-distinct-concept'
          ? 'Ready to create distinct homonym/protected concept with explicit rationale.'
          : 'Ready to create new canonical concept with staged-import provenance.';
    }
  }

  return {
    rowId: row.rowId,
    rowNumber: row.rowNumber,
    sourceName: row.sourceName,
    layer1Original: row.originalValues,
    layer2Working: row.workingValues,
    layer3CanonicalMatch: {
      classification: reconciliation.classification,
      primaryTargetConceptId: targetId,
      primaryTargetLabel: primaryMatch?.preferredLabel ?? null,
      primaryTargetRevision:
        targetConcept?.revision ?? primaryMatch?.conceptRevision ?? null,
      primaryMatch,
      isDecisionStale: reconciliation.isDecisionStale,
      staleReason: reconciliation.staleDecisionReason,
      intraCollectionOverlapCount: reconciliation.intraCollectionMatches.length,
      crossCollectionOverlapCount: reconciliation.crossCollectionMatches.length,
    },
    layer4AiProposals: {
      present: evaluation !== null,
      ramOnly: true,
      providerId: evaluation?.providerId ?? null,
      modelId: evaluation?.modelId ?? null,
      objective: evaluation?.objective ?? null,
      evaluation,
      proposalsByField,
    },
    layer5FinalSelected: {
      enExpression: finalEn,
      trExpression: finalTr,
      abbreviation: finalAbbr,
      subjectField: finalSubj,
      definition: finalDef,
      decisionKind: dec.kind,
      suitabilityDecision,
      readiness,
      readinessReason,
    },
  };
}

function buildStagedImportProvenanceRef(params: {
  readonly sourceReceipt: StagingSourceReceipt;
  readonly row: StagedCollectionRow;
  readonly reviewedAction: 'create-new-concept' | 'link-existing-concept';
  readonly targetConceptId?: string;
}): StructuredProvenanceRef {
  if (!hasValidStagingSourceProvenance(params.sourceReceipt)) {
    throw new Error(
      `Cannot build canonical staged-import provenance for row "${params.row.rowId}" without a verified source receipt (rawByteSha256 and mappingDigest required).`,
    );
  }
  return {
    origin: 'staged-import',
    importFormat: params.sourceReceipt.delimiter === '\t' ? 'tsv' : 'csv',
    fileDigest: params.sourceReceipt.rawByteSha256,
    mappingDigest: params.sourceReceipt.mappingDigest,
    rowIndex: params.row.rowNumber,
    rowId: params.row.rowId,
    reviewedAction: params.reviewedAction,
    ...(params.targetConceptId ? { targetConceptId: params.targetConceptId } : {}),
    sourceLabel: (params.sourceReceipt.sourceName || params.row.sourceName).slice(0, 512),
  };
}

interface PlannedRowOpBundle {
  readonly rowId: string;
  readonly ops: readonly ChangeOp[];
  readonly promotionStatus: Extract<
    StagingRowPromotionStatus,
    'promoted-new' | 'promoted-enriched'
  >;
  readonly targetConceptId: string;
  readonly isCreate: boolean;
  readonly touchedExistingConceptId: string | null;
}

interface WorkingConceptTracker {
  readonly conceptId: string;
  revision: number;
  labels: ConceptLabel[];
  subjectFields: string[];
  definitions: ConceptDefinition[];
  notes: string;
  domainProfileIds: string[];
  activeExpressions: Array<{
    readonly id: string;
    readonly text: string;
    readonly language: LanguageUse;
  }>;
  hasProtectedExpression: boolean;
}

/**
 * Builds an inspectable, deterministic selective canonical promotion plan
 * bounded into <= 250-op atomic `ChangePayload` batches without ever splitting
 * dependent concept operations across batch boundaries.
 */
export function buildStagingPromotionPlan(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly reconciliationReport?: StagingCollectionReconciliationReport;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
  readonly selectedRowIds?: ReadonlySet<string>;
  readonly otherCollections?: readonly StagingCollectionRecord[];
  readonly backupProof?: PreCommitBackupProof | null;
  readonly verifiedBackupCount?: number;
  readonly nowIso?: string;
}): StagingPromotionPlan {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const report =
    params.reconciliationReport &&
    params.reconciliationReport.collectionId === params.collection.collectionId &&
    params.reconciliationReport.collectionRevision === params.collection.collectionRevision &&
    params.reconciliationReport.libraryGeneration === params.snapshot.libraryGeneration &&
    params.reconciliationReport.libraryRevision === params.snapshot.libraryRevision
      ? params.reconciliationReport
      : reconcileStagingCollection({
          collection: params.collection,
          snapshot: params.snapshot,
          compareCollections: params.otherCollections,
        });

  const recByRowId = report.rowsById;
  const sourcesById = new Map(params.collection.sources.map((s) => [s.sourceId, s]));

  const workingConcepts = new Map<string, WorkingConceptTracker>();
  const exprsByConcept = new Map<
    string,
    Array<{ id: string; text: string; language: LanguageUse; protectedFlag: boolean }>
  >();
  for (const e of params.snapshot.expressions) {
    if (e.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(e.conceptId) ?? [];
    list.push({
      id: e.id,
      text: e.text,
      language: e.language,
      protectedFlag: isExpressionProtected(e, params.snapshot.assertions),
    });
    exprsByConcept.set(e.conceptId, list);
  }
  for (const c of params.snapshot.concepts) {
    const exprs = exprsByConcept.get(c.id) ?? [];
    workingConcepts.set(c.id, {
      conceptId: c.id,
      revision: c.revision,
      labels: [...c.labels],
      subjectFields: [...c.subjectFields],
      definitions: [...c.definitions],
      notes: c.notes,
      domainProfileIds: [...c.domainProfileIds],
      activeExpressions: exprs.map((x) => ({
        id: x.id,
        text: x.text,
        language: x.language,
      })),
      hasProtectedExpression: exprs.some((x) => x.protectedFlag),
    });
  }

  // Track created surfaces inside this plan to guard against unapproved intra-plan collisions
  const createdSurfaceKeysInPlan = new Set<string>();

  const promotionRunId = createStagingId('stgprom');
  const previewRows: StagingPromotionPreviewRow[] = [];
  const skippedDuplicates: Array<{
    readonly rowId: string;
    readonly displaySurface: string;
    readonly reason: string;
  }> = [];
  const alreadyPromotedRowIds: string[] = [];
  const excludedRows: StagingPromotionExcludedRow[] = [];
  const rowBundles: PlannedRowOpBundle[] = [];

  let createConceptRowCount = 0;
  let enrichConceptRowCount = 0;

  for (const row of params.collection.rows) {
    if (params.selectedRowIds && !params.selectedRowIds.has(row.rowId)) {
      continue;
    }

    const rec = recByRowId[row.rowId];
    if (!rec) continue;
    const rowDisplaySurface = getPrimaryDisplaySurface(row.workingValues);

    const compositeKey = computeStagingEvaluationCompositeKey({
      collectionId: params.collection.collectionId,
      collectionGeneration: params.collection.collectionGeneration,
      row,
    });
    const candidateEval =
      params.evaluationsByRowIdRAM?.get(compositeKey) ??
      params.evaluationsByRowIdRAM?.get(row.rowId) ??
      null;
    const evaluation = isStagingRowEvaluationFresh({
      evaluation: candidateEval,
      row,
      collectionGeneration: params.collection.collectionGeneration,
      snapshot: params.snapshot,
    })
      ? candidateEval
      : null;

    const inspector = projectRowToFiveLayerInspector({
      row,
      reconciliation: rec,
      evaluation,
      collectionGeneration: params.collection.collectionGeneration,
      snapshot: params.snapshot,
    });
    const { layer5FinalSelected: finalSel } = inspector;

    if (finalSel.readiness === 'already-promoted') {
      alreadyPromotedRowIds.push(row.rowId);
      continue;
    }

    if (finalSel.readiness === 'skip-duplicate') {
      skippedDuplicates.push({
        rowId: row.rowId,
        displaySurface: rowDisplaySurface,
        reason: finalSel.readinessReason,
      });
      previewRows.push({
        rowId: row.rowId,
        rowNumber: row.rowNumber,
        displaySurface: rowDisplaySurface,
        actionKind: 'skip-duplicate',
        targetConceptId:
          inspector.layer3CanonicalMatch.primaryTargetConceptId ?? 'skipped-duplicate',
        targetConceptLabel:
          inspector.layer3CanonicalMatch.primaryTargetLabel ?? rowDisplaySurface,
        fieldKind: 'duplicate-skip',
        beforeValue: rowDisplaySurface,
        afterValue: null,
        summary: `Skip confirmed duplicate (${row.reconciliationDecision.kind})`,
      });
      continue;
    }

    if (finalSel.readiness === 'excluded') {
      excludedRows.push({
        rowId: row.rowId,
        rowNumber: row.rowNumber,
        displaySurface: rowDisplaySurface,
        reason: finalSel.readinessReason,
      });
      continue;
    }

    const src = sourcesById.get(row.sourceId);
    if (!hasValidStagingSourceProvenance(src)) {
      excludedRows.push({
        rowId: row.rowId,
        rowNumber: row.rowNumber,
        displaySurface: rowDisplaySurface,
        reason:
          'Missing or unverified source receipt provenance (rawByteSha256 and mappingDigest are required for canonical staged-import provenance).',
      });
      continue;
    }

    if (finalSel.readiness === 'ready-create') {
      // Ambiguity & unresolved conflict guard before creating a brand new concept
      if (
        rec.classification === 'exact-potential-overlap' ||
        rec.classification === 'imported-less-complete' ||
        rec.classification === 'imported-more-complete'
      ) {
        if (row.reconciliationDecision.kind !== 'retain-distinct-concept') {
          excludedRows.push({
            rowId: row.rowId,
            rowNumber: row.rowNumber,
            displaySurface: rowDisplaySurface,
            reason:
              'Matches an existing canonical concept; either link/enrich existing concept, skip duplicate, or confirm distinct homonym with rationale.',
          });
          continue;
        }
      }

      const rowDefaultLang = inferRowLang(row.workingValues);
      const exprSpecs: Array<{
        readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
        readonly text: string;
        readonly lang: LanguageTag;
        readonly role: ExpressionRole;
      }> = [];

      const candidates: Array<{
        readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
        readonly text: string | null;
        readonly lang: LanguageTag;
        readonly role: ExpressionRole;
      }> =
        rowDefaultLang === 'tr'
          ? [
              {
                fieldKind: 'tr-expression',
                text: finalSel.trExpression,
                lang: 'tr',
                role: 'preferred',
              },
              {
                fieldKind: 'en-expression',
                text: finalSel.enExpression,
                lang: 'en',
                role: 'preferred',
              },
              {
                fieldKind: 'abbreviation',
                text: finalSel.abbreviation,
                lang: 'tr',
                role: 'abbreviation',
              },
            ]
          : [
              {
                fieldKind: 'en-expression',
                text: finalSel.enExpression,
                lang: 'en',
                role: 'preferred',
              },
              {
                fieldKind: 'tr-expression',
                text: finalSel.trExpression,
                lang: 'tr',
                role: 'preferred',
              },
              {
                fieldKind: 'abbreviation',
                text: finalSel.abbreviation,
                lang: 'en',
                role: 'abbreviation',
              },
            ];

      for (const item of candidates) {
        const clean = item.text?.trim();
        if (!clean) continue;
        const langUse = toLangUse(item.lang);
        const dupWithinConcept = exprSpecs.some(
          (prev) =>
            prev.text === clean &&
            formatLanguageUse(toLangUse(prev.lang)) === formatLanguageUse(langUse),
        );
        if (!dupWithinConcept) {
          exprSpecs.push({
            fieldKind: item.fieldKind,
            text: clean,
            lang: item.lang,
            role: item.role,
          });
        }
      }

      const primarySpec = exprSpecs[0];
      if (!primarySpec) {
        excludedRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          reason: 'No approved primary expression (EN, TR, or Abbreviation) to create concept.',
        });
        continue;
      }

      const primaryLangUse = toLangUse(primarySpec.lang);
      const createPreflight = evaluateCandidateDuplicatePreflight({
        snapshot: params.snapshot,
        mode: { kind: 'create-concept' },
        text: primarySpec.text,
        language: primaryLangUse,
        homonymOverride:
          row.reconciliationDecision.kind === 'retain-distinct-concept' &&
          row.reconciliationDecision.decisionNote.trim().length > 0
            ? {
                confirmed: true,
                reason: row.reconciliationDecision.decisionNote.trim(),
                libraryGeneration: params.snapshot.libraryGeneration,
                baseLibraryRevision: params.snapshot.libraryRevision,
                observedSurface: primarySpec.text,
                language: primaryLangUse,
              }
            : null,
      });

      const dupKey = computeConservativeDuplicateKey(primarySpec.text, primaryLangUse);
      const intraKey = `${dupKey.kind}:${dupKey.canonicalKey}:${formatLanguageUse(primaryLangUse)}`;

      const isExplicitHomonymOverride =
        row.reconciliationDecision.kind === 'retain-distinct-concept' &&
        row.reconciliationDecision.decisionNote.trim().length > 0;

      if (
        (createPreflight.blocking || createdSurfaceKeysInPlan.has(intraKey)) &&
        !isExplicitHomonymOverride
      ) {
        excludedRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          reason:
            createPreflight.message ||
            `Surface "${primarySpec.text}" collides with another concept in this batch; requires explicit distinct-homonym rationale or duplicate skip.`,
        });
        continue;
      }

      const conceptId = `stg-c-${sha256Utf8Sync(`${params.collection.collectionId}:${row.rowId}`).slice(0, 16)}`;
      const firstExprId = `stg-e0-${sha256Utf8Sync(`${conceptId}:0`).slice(0, 14)}`;
      const subjClean = finalSel.subjectField?.trim() || null;
      const defClean = finalSel.definition?.trim() || null;
      const initialDefs: ConceptDefinition[] = defClean
        ? [
            {
              id: `stg-def-${sha256Utf8Sync(`${conceptId}:def`).slice(0, 14)}`,
              language: toLangUse(primarySpec.lang),
              text: defClean,
              evidenceIds: [],
            },
          ]
        : [];

      const ops: ChangeOp[] = [
        {
          kind: 'createConcept',
          opId: `op-cc-${sha256Utf8Sync(conceptId).slice(0, 14)}`,
          concept: createConceptRecord({
            id: conceptId,
            subjectFields: subjClean ? [subjClean] : [],
            definitions: initialDefs,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          firstExpression: createExpressionRecord({
            id: firstExprId,
            conceptId,
            text: primarySpec.text,
            language: primaryLangUse,
            role: primarySpec.role,
            lexicalMetadata: {
              classKind: row.isProtectedNotation ? 'scientific-symbol' : 'unknown',
              allowlistedAlternates: [],
              blockedForms: [],
              note: '',
              policyRevision: 0,
            },
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `stg-pv0-${sha256Utf8Sync(firstExprId).slice(0, 14)}`,
            expressionId: firstExprId,
            kind: 'staged-import',
            createdAt: nowIso,
            source: null,
            externalRef: buildStagedImportProvenanceRef({
              sourceReceipt: src,
              row,
              reviewedAction: 'create-new-concept',
            }),
          }),
        },
      ];
      if (isExplicitHomonymOverride) {
        ops.push(
          createHomonymOverrideDecisionOp({
            opId: `op-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}`,
            decisionId: `dec-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}`,
            conceptId,
            observedSurface: primarySpec.text,
            language: primaryLangUse,
            reason: row.reconciliationDecision.decisionNote.trim(),
            nowIso,
          }),
        );
      }

      previewRows.push({
        rowId: row.rowId,
        rowNumber: row.rowNumber,
        displaySurface: rowDisplaySurface,
        actionKind: 'create-new-concept',
        targetConceptId: conceptId,
        targetConceptLabel: primarySpec.text,
        fieldKind: primarySpec.fieldKind,
        beforeValue: null,
        afterValue: primarySpec.text,
        summary: `Create concept with ${primarySpec.fieldKind}: "${primarySpec.text}"`,
      });
      if (subjClean) {
        previewRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          actionKind: 'create-new-concept',
          targetConceptId: conceptId,
          targetConceptLabel: primarySpec.text,
          fieldKind: 'subject-field',
          beforeValue: null,
          afterValue: subjClean,
          summary: `Subject field: "${subjClean}"`,
        });
      }
      if (defClean) {
        previewRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          actionKind: 'create-new-concept',
          targetConceptId: conceptId,
          targetConceptLabel: primarySpec.text,
          fieldKind: 'definition',
          beforeValue: null,
          afterValue: defClean,
          summary: `Definition: "${defClean}"`,
        });
      }

      // Secondary expressions start at expectedConceptRevision: 0 on a newly created concept
      let nextConceptRev = 0;
      for (let i = 1; i < exprSpecs.length; i += 1) {
        const sec = exprSpecs[i]!;
        const secExprId = `stg-e${i}-${sha256Utf8Sync(`${conceptId}:${i}:${sec.fieldKind}`).slice(0, 14)}`;
        ops.push({
          kind: 'addExpression',
          opId: `op-ae-${sha256Utf8Sync(secExprId).slice(0, 14)}`,
          expectedConceptRevision: nextConceptRev,
          expression: createExpressionRecord({
            id: secExprId,
            conceptId,
            text: sec.text,
            language: toLangUse(sec.lang),
            role: sec.role,
            lexicalMetadata: {
              classKind: row.isProtectedNotation ? 'scientific-symbol' : 'unknown',
              allowlistedAlternates: [],
              blockedForms: [],
              note: '',
              policyRevision: 0,
            },
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `stg-pv-${sha256Utf8Sync(secExprId).slice(0, 14)}`,
            expressionId: secExprId,
            kind: 'staged-import',
            createdAt: nowIso,
            source: null,
            externalRef: buildStagedImportProvenanceRef({
              sourceReceipt: src,
              row,
              reviewedAction: 'create-new-concept',
            }),
          }),
        });
        nextConceptRev += 1;
        previewRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          actionKind: 'create-new-concept',
          targetConceptId: conceptId,
          targetConceptLabel: primarySpec.text,
          fieldKind: sec.fieldKind,
          beforeValue: null,
          afterValue: sec.text,
          summary: `Add ${sec.fieldKind}: "${sec.text}"`,
        });
      }

      createdSurfaceKeysInPlan.add(intraKey);
      createConceptRowCount += 1;
      rowBundles.push({
        rowId: row.rowId,
        ops,
        promotionStatus: 'promoted-new',
        targetConceptId: conceptId,
        isCreate: true,
        touchedExistingConceptId: null,
      });
      continue;
    }

    // ready-enrich: enrich an existing active canonical concept preserving unselected fields & assertions
    if (finalSel.readiness === 'ready-enrich') {
      const targetId = inspector.layer3CanonicalMatch.primaryTargetConceptId!;
      const tracker = workingConcepts.get(targetId);
      if (!tracker) {
        excludedRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          reason: `Target concept "${targetId}" no longer exists in active snapshot.`,
        });
        continue;
      }

      const ops: ChangeOp[] = [];
      const rowPreviewBeforeAdd = previewRows.length;

      const exprAdds: Array<{
        readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
        readonly text: string;
        readonly lang: LanguageTag;
        readonly role: ExpressionRole;
      }> = [];

      const tryQueueExpr = (
        fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation',
        val: string | null,
        lang: LanguageTag,
        role: ExpressionRole,
      ) => {
        const clean = val?.trim();
        if (!clean) return;
        const langUse = toLangUse(lang);
        const alreadyActive = tracker.activeExpressions.some(
          (e) =>
            e.text.trim() === clean &&
            formatLanguageUse(e.language) === formatLanguageUse(langUse),
        );
        if (alreadyActive) return;
        exprAdds.push({ fieldKind, text: clean, lang, role });
      };

      const defaultLang = inferRowLang(row.workingValues);
      tryQueueExpr(
        'en-expression',
        finalSel.enExpression,
        'en',
        tracker.activeExpressions.some((e) => formatLanguageUse(e.language) === 'en')
          ? 'alternative'
          : 'preferred',
      );
      tryQueueExpr(
        'tr-expression',
        finalSel.trExpression,
        'tr',
        tracker.activeExpressions.some((e) => formatLanguageUse(e.language) === 'tr')
          ? 'alternative'
          : 'preferred',
      );
      tryQueueExpr('abbreviation', finalSel.abbreviation, defaultLang, 'abbreviation');

      for (let idx = 0; idx < exprAdds.length; idx += 1) {
        const item = exprAdds[idx]!;
        const exprId = `stg-add-${sha256Utf8Sync(`${targetId}:${row.rowId}:${item.fieldKind}`).slice(0, 14)}`;
        const langUse = toLangUse(item.lang);
        ops.push({
          kind: 'addExpression',
          opId: `op-ae-${sha256Utf8Sync(exprId).slice(0, 14)}`,
          expectedConceptRevision: tracker.revision,
          expression: createExpressionRecord({
            id: exprId,
            conceptId: targetId,
            text: item.text,
            language: langUse,
            role: item.role,
            lexicalMetadata: {
              classKind: row.isProtectedNotation ? 'scientific-symbol' : 'unknown',
              allowlistedAlternates: [],
              blockedForms: [],
              note: '',
              policyRevision: 0,
            },
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `stg-pv-${sha256Utf8Sync(exprId).slice(0, 14)}`,
            expressionId: exprId,
            kind: 'staged-import',
            createdAt: nowIso,
            source: null,
            externalRef: buildStagedImportProvenanceRef({
              sourceReceipt: src,
              row,
              reviewedAction: 'link-existing-concept',
              targetConceptId: targetId,
            }),
          }),
        });
        tracker.revision += 1;
        tracker.activeExpressions.push({
          id: exprId,
          text: item.text,
          language: langUse,
        });
        previewRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          actionKind: 'enrich-existing-concept',
          targetConceptId: targetId,
          targetConceptLabel:
            inspector.layer3CanonicalMatch.primaryTargetLabel ?? targetId,
          fieldKind: item.fieldKind,
          beforeValue:
            item.fieldKind === 'en-expression'
              ? inspector.layer3CanonicalMatch.primaryMatch?.canonicalEnExpressions.join(' / ') ?? null
              : item.fieldKind === 'tr-expression'
                ? inspector.layer3CanonicalMatch.primaryMatch?.canonicalTrExpressions.join(' / ') ?? null
                : inspector.layer3CanonicalMatch.primaryMatch?.canonicalAbbreviations.join(' / ') ?? null,
          afterValue: item.text,
          summary: `Add ${item.fieldKind}: "${item.text}"`,
        });
      }

      const nextSubj = finalSel.subjectField?.trim() || null;
      const nextDef = finalSel.definition?.trim() || null;
      const needsSubj = Boolean(nextSubj && !tracker.subjectFields.includes(nextSubj));
      const needsDef = Boolean(nextDef && !tracker.definitions.some((d) => d.text === nextDef));

      if (needsSubj || needsDef) {
        if (needsSubj && nextSubj) {
          previewRows.push({
            rowId: row.rowId,
            rowNumber: row.rowNumber,
            displaySurface: rowDisplaySurface,
            actionKind: 'enrich-existing-concept',
            targetConceptId: targetId,
            targetConceptLabel:
              inspector.layer3CanonicalMatch.primaryTargetLabel ?? targetId,
            fieldKind: 'subject-field',
            beforeValue: tracker.subjectFields.join('; ') || null,
            afterValue: nextSubj,
            summary: `Add subject field: "${nextSubj}"`,
          });
          tracker.subjectFields = [...tracker.subjectFields, nextSubj];
        }
        if (needsDef && nextDef) {
          previewRows.push({
            rowId: row.rowId,
            rowNumber: row.rowNumber,
            displaySurface: rowDisplaySurface,
            actionKind: 'enrich-existing-concept',
            targetConceptId: targetId,
            targetConceptLabel:
              inspector.layer3CanonicalMatch.primaryTargetLabel ?? targetId,
            fieldKind: 'definition',
            beforeValue: tracker.definitions[0]?.text ?? null,
            afterValue: nextDef,
            summary: `Add definition: "${nextDef}"`,
          });
          tracker.definitions = [
            ...tracker.definitions,
            {
              id: `stg-def-${sha256Utf8Sync(`${targetId}:${row.rowId}`).slice(0, 14)}`,
              language: toLangUse(defaultLang),
              text: nextDef,
              evidenceIds: [],
            },
          ];
        }

        // Preserve ALL unselected existing labels, subjectFields, definitions, notes, domainProfileIds!
        ops.push({
          kind: 'updateConceptMetadata',
          opId: `op-um-${sha256Utf8Sync(`${targetId}:${row.rowId}`).slice(0, 14)}`,
          conceptId: targetId,
          expectedRevision: tracker.revision,
          labels: [...tracker.labels],
          subjectFields: [...tracker.subjectFields],
          definitions: [...tracker.definitions],
          notes: tracker.notes,
          domainProfileIds: [...tracker.domainProfileIds],
        });
        tracker.revision += 1;
      }

      if (ops.length === 0) {
        previewRows.splice(rowPreviewBeforeAdd);
        excludedRows.push({
          rowId: row.rowId,
          rowNumber: row.rowNumber,
          displaySurface: rowDisplaySurface,
          reason: 'All approved fields are already present on the active target concept.',
        });
        continue;
      }

      enrichConceptRowCount += 1;
      rowBundles.push({
        rowId: row.rowId,
        ops,
        promotionStatus: 'promoted-enriched',
        targetConceptId: targetId,
        isCreate: false,
        touchedExistingConceptId: targetId,
      });
    }
  }

  // Partition rowBundles into bounded atomic batches of <= 250 operations
  // NEVER splitting a concept/row bundle across batches!
  const batches: StagingPromotionBatchPlan[] = [];
  let currentOps: ChangeOp[] = [];
  let currentOpAttribution = new Map<string, { readonly rowId: string }>();
  let currentRowIds: string[] = [];
  let currentRowOutcomes: Record<
    string,
    {
      readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
      readonly conceptId: string;
    }
  > = {};
  let currentCreatedIds = new Set<string>();
  let currentUpdatedIds = new Set<string>();

  const flushBatch = () => {
    if (currentOps.length === 0) return;
    const batchIndex = batches.length + 1;
    const opsCanonicalDigest = sha256Utf8Sync(canonicalJson(currentOps)).slice(0, 14);
    const colGenHash = sha256Utf8Sync(
      `${params.collection.collectionId}:${params.collection.collectionGeneration}`,
    ).slice(0, 10);
    const batchId = `stg-batch-${colGenHash}-r${params.collection.collectionRevision}-b${batchIndex}-${opsCanonicalDigest}`;
    const batchPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: params.snapshot.libraryGeneration,
      batchId,
      baseLibraryRevision: params.snapshot.libraryRevision + (batchIndex - 1),
      ops: currentOps,
    };
    const batchPayloadDigest = computeCanonicalProposalDigestSync(batchPayload);
    const expectedOps: StagingExpectedCanonicalOpSpec[] = buildExpectedCanonicalOpSpecs(
      batchPayload,
      params.snapshot,
      currentOpAttribution,
    ).map((spec) => ({
      opId: spec.opId,
      kind: spec.kind,
      recordIds: [...spec.recordIds],
      ...(spec.rowId ? { rowId: spec.rowId } : {}),
      ...(spec.fieldKind ? { fieldKind: spec.fieldKind } : {}),
    }));
    batches.push({
      batchIndex,
      batchId,
      batchPayloadDigest,
      expectedOps,
      batchPayload,
      rowIds: currentRowIds,
      rowOutcomes: currentRowOutcomes,
      createdConceptIds: Array.from(currentCreatedIds),
      updatedConceptIds: Array.from(currentUpdatedIds),
    });
    currentOps = [];
    currentOpAttribution = new Map();
    currentRowIds = [];
    currentRowOutcomes = {};
    currentCreatedIds = new Set<string>();
    currentUpdatedIds = new Set<string>();
  };

  for (const bundle of rowBundles) {
    if (bundle.ops.length > MAX_CHANGE_OPS_PER_BATCH) {
      excludedRows.push({
        rowId: bundle.rowId,
        rowNumber:
          params.collection.rows.find((r) => r.rowId === bundle.rowId)?.rowNumber ?? 0,
        displaySurface: bundle.rowId,
        reason: `Single concept promotion requires ${bundle.ops.length} operations, exceeding max batch limit of ${MAX_CHANGE_OPS_PER_BATCH}.`,
      });
      continue;
    }

    if (
      currentOps.length > 0 &&
      currentOps.length + bundle.ops.length > MAX_CHANGE_OPS_PER_BATCH
    ) {
      flushBatch();
    }

    for (const op of bundle.ops) {
      currentOps.push(op);
      currentOpAttribution.set(op.opId, { rowId: bundle.rowId });
    }
    currentRowIds.push(bundle.rowId);
    currentRowOutcomes[bundle.rowId] = {
      status: bundle.promotionStatus,
      conceptId: bundle.targetConceptId,
    };
    if (bundle.isCreate) {
      currentCreatedIds.add(bundle.targetConceptId);
    } else if (bundle.touchedExistingConceptId) {
      currentUpdatedIds.add(bundle.touchedExistingConceptId);
    }
  }
  flushBatch();

  const totalOps = batches.reduce((acc, b) => acc + b.batchPayload.ops.length, 0);
  const planDigest = sha256Utf8Sync(
    canonicalJson({
      collectionId: params.collection.collectionId,
      collectionGeneration: params.collection.collectionGeneration,
      collectionRevision: params.collection.collectionRevision,
      collectionContentDigest: params.collection.contentDigest,
      libraryGeneration: params.snapshot.libraryGeneration,
      baseLibraryRevision: params.snapshot.libraryRevision,
      batches: batches.map((b) => ({
        batchIndex: b.batchIndex,
        batchId: b.batchId,
        batchPayloadDigest:
          b.batchPayloadDigest ?? computeCanonicalProposalDigestSync(b.batchPayload),
        batchPayload: b.batchPayload,
        rowIds: b.rowIds,
        rowOutcomes: b.rowOutcomes,
        createdConceptIds: b.createdConceptIds,
        updatedConceptIds: b.updatedConceptIds,
      })),
      skippedDuplicates,
      alreadyPromotedRowIds,
      excludedRows,
    }),
  );

  const expectedBatchIdForBackup = batches[0]?.batchId ?? promotionRunId;
  const verifiedBackupProof = isStagingBackupProofValidForPlan({
    backupProof: params.backupProof,
    snapshot: params.snapshot,
    expectedPlanDigest: planDigest,
    expectedBatchId: expectedBatchIdForBackup,
  })
    ? params.backupProof!
    : null;

  return {
    promotionRunId,
    planDigest,
    collectionId: params.collection.collectionId,
    collectionGeneration: params.collection.collectionGeneration,
    collectionRevision: params.collection.collectionRevision,
    collectionContentDigest: params.collection.contentDigest,
    libraryGeneration: params.snapshot.libraryGeneration,
    baseLibraryRevision: params.snapshot.libraryRevision,
    backupProofAvailable: verifiedBackupProof !== null,
    existingBackupCount:
      verifiedBackupProof !== null ? Math.max(1, params.verifiedBackupCount ?? 1) : 0,
    backupProof: verifiedBackupProof,
    batches,
    previewRows,
    skippedDuplicates,
    alreadyPromotedRowIds,
    excludedRows,
    counts: {
      createConceptRowCount,
      enrichConceptRowCount,
      skippedDuplicateCount: skippedDuplicates.length,
      alreadyPromotedCount: alreadyPromotedRowIds.length,
      excludedCount: excludedRows.length,
      totalOps,
      batchCount: batches.length,
    },
  };
}

function buildSourceMappingDigestsMap(
  collection: StagingCollectionRecord,
): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const s of collection.sources) {
    out[s.sourceId] = `${s.rawByteSha256}:${s.mappingDigest}`;
  }
  return out;
}

function computePlanApprovalSignatureDigest(params: {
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

interface CanonicalStagingBatchAttributionResult {
  readonly verifiedRowOutcomes: Readonly<
    Record<
      string,
      {
        readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
        readonly conceptId: string;
      }
    >
  >;
  readonly verifiedPromotedRowIds: readonly string[];
  readonly verifiedCreatedConceptIds: readonly string[];
  readonly verifiedUpdatedConceptIds: readonly string[];
  readonly sanitizedExpectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly allBatchRowsVerified: boolean;
  readonly ambiguousRowIds: readonly string[];
  readonly reason?: string;
}

const VALID_EXPRESSION_FIELD_KINDS: readonly ('en-expression' | 'tr-expression' | 'abbreviation')[] = [
  'en-expression',
  'tr-expression',
  'abbreviation',
];

function isStagedImportExternalRef(
  ref: unknown,
): ref is StructuredProvenanceRef & {
  readonly origin: 'staged-import';
  readonly fileDigest: string;
  readonly mappingDigest: string;
  readonly rowIndex: number;
  readonly rowId: string;
  readonly reviewedAction: 'create-new-concept' | 'link-existing-concept';
  readonly targetConceptId?: string;
} {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return false;
  const r = ref as Record<string, unknown>;
  return (
    r.origin === 'staged-import' &&
    typeof r.fileDigest === 'string' &&
    isSha256HexDigest(r.fileDigest) &&
    typeof r.mappingDigest === 'string' &&
    isSha256HexDigest(r.mappingDigest) &&
    typeof r.rowIndex === 'number' &&
    Number.isInteger(r.rowIndex) &&
    r.rowIndex >= 1 &&
    typeof r.rowId === 'string' &&
    r.rowId.length > 0 &&
    (r.reviewedAction === 'create-new-concept' || r.reviewedAction === 'link-existing-concept')
  );
}

function deriveExpectedCreateExprSpecs(params: {
  readonly rowWorkingValues: StagingFieldValues;
  readonly enExpression: string | null;
  readonly trExpression: string | null;
  readonly abbreviation: string | null;
}): readonly {
  readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
  readonly text: string;
  readonly lang: LanguageTag;
  readonly role: ExpressionRole;
}[] {
  const rowDefaultLang = inferRowLang(params.rowWorkingValues);
  const candidates: Array<{
    readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
    readonly text: string | null;
    readonly lang: LanguageTag;
    readonly role: ExpressionRole;
  }> =
    rowDefaultLang === 'tr'
      ? [
          {
            fieldKind: 'tr-expression',
            text: params.trExpression,
            lang: 'tr',
            role: 'preferred',
          },
          {
            fieldKind: 'en-expression',
            text: params.enExpression,
            lang: 'en',
            role: 'preferred',
          },
          {
            fieldKind: 'abbreviation',
            text: params.abbreviation,
            lang: 'tr',
            role: 'abbreviation',
          },
        ]
      : [
          {
            fieldKind: 'en-expression',
            text: params.enExpression,
            lang: 'en',
            role: 'preferred',
          },
          {
            fieldKind: 'tr-expression',
            text: params.trExpression,
            lang: 'tr',
            role: 'preferred',
          },
          {
            fieldKind: 'abbreviation',
            text: params.abbreviation,
            lang: 'en',
            role: 'abbreviation',
          },
        ];

  const exprSpecs: Array<{
    readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation';
    readonly text: string;
    readonly lang: LanguageTag;
    readonly role: ExpressionRole;
  }> = [];
  for (const item of candidates) {
    const clean = item.text?.trim();
    if (!clean) continue;
    const langUse = toLangUse(item.lang);
    const dupWithinConcept = exprSpecs.some(
      (prev) =>
        prev.text === clean &&
        formatLanguageUse(toLangUse(prev.lang)) === formatLanguageUse(langUse),
    );
    if (!dupWithinConcept) {
      exprSpecs.push({
        fieldKind: item.fieldKind,
        text: clean,
        lang: item.lang,
        role: item.role,
      });
    }
  }
  return exprSpecs;
}

interface CanonicalStagingBatchAttributionInput {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly batchId: string;
  readonly expectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly claimedPromotedRowIds: readonly string[];
  readonly claimedRowOutcomes: readonly {
    readonly rowId: string;
    readonly status: StagingRowPromotionStatus;
    readonly conceptId: string | null;
  }[];
  readonly verifiedBatchPayload?: ChangePayload;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
}

interface PreparedCanonicalStagingAttributionEvidence {
  readonly auditByOpId: ReadonlyMap<string, LibrarySnapshot['audit'][number]>;
  readonly provById: ReadonlyMap<string, LibrarySnapshot['provenance'][number]>;
  readonly conceptById: ReadonlyMap<string, LibrarySnapshot['concepts'][number]>;
  readonly expressionById: ReadonlyMap<string, LibrarySnapshot['expressions'][number]>;
  readonly rowById: ReadonlyMap<string, StagedCollectionRow>;
  readonly sourceById: ReadonlyMap<string, StagingSourceReceipt>;
  readonly trustedBatchPayload: ChangePayload | null;
  readonly trustedPayloadOpsByOpId: ReadonlyMap<string, ChangeOp>;
}

type CanonicalStagingAttributionEvidencePreparationResult =
  | {
      readonly ok: true;
      readonly evidence: PreparedCanonicalStagingAttributionEvidence;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

function buildEmptyCanonicalStagingBatchAttributionFailure(
  expectedOps: readonly StagingExpectedCanonicalOpSpec[],
  reason: string,
): CanonicalStagingBatchAttributionResult {
  return {
    verifiedRowOutcomes: {},
    verifiedPromotedRowIds: [],
    verifiedCreatedConceptIds: [],
    verifiedUpdatedConceptIds: [],
    sanitizedExpectedOps: expectedOps.map((spec) => ({
      opId: spec.opId,
      kind: spec.kind,
      recordIds: [...spec.recordIds],
    })),
    allBatchRowsVerified: false,
    ambiguousRowIds: [],
    reason,
  };
}

function prepareCanonicalStagingAttributionEvidence(
  input: CanonicalStagingBatchAttributionInput,
): CanonicalStagingAttributionEvidencePreparationResult {
  const { collection, snapshot, batchId, expectedOps } = input;

  // 1. Cryptographically bind batchId to this exact (collectionId, collectionGeneration).
  const expectedColGenHash = sha256Utf8Sync(
    `${collection.collectionId}:${collection.collectionGeneration}`,
  ).slice(0, 10);
  if (!batchId.startsWith(`stg-batch-${expectedColGenHash}-`)) {
    return {
      ok: false,
      reason:
        'Canonical batchId prefix does not match this staging collectionId and collectionGeneration.',
    };
  }

  const auditEntries = snapshot.audit.filter((a) => a.batchId === batchId);
  if (auditEntries.length === 0 || auditEntries.length !== expectedOps.length) {
    return {
      ok: false,
      reason: 'Canonical audit entry count does not match expected batch operations.',
    };
  }
  const auditByOpId = new Map<string, LibrarySnapshot['audit'][number]>();
  for (const a of auditEntries) {
    if (auditByOpId.has(a.opId)) {
      return {
        ok: false,
        reason: `Duplicate canonical audit opId "${a.opId}" in batch "${batchId}".`,
      };
    }
    auditByOpId.set(a.opId, a);
  }

  const provById = new Map(snapshot.provenance.map((p) => [p.id, p]));
  const conceptById = new Map(snapshot.concepts.map((c) => [c.id, c]));
  const expressionById = new Map(snapshot.expressions.map((e) => [e.id, e]));
  const rowById = new Map(collection.rows.map((r) => [r.rowId, r]));
  const sourceById = new Map(collection.sources.map((s) => [s.sourceId, s]));

  const canonicalBatchRecord = snapshot.batches.find(
    (cb) => cb.batchId === batchId && cb.generation === snapshot.libraryGeneration,
  );
  const trustedBatchPayload: ChangePayload | null =
    input.verifiedBatchPayload &&
    canonicalBatchRecord &&
    input.verifiedBatchPayload.batchId === batchId &&
    input.verifiedBatchPayload.libraryGeneration === snapshot.libraryGeneration &&
    computeCanonicalProposalDigestSync(input.verifiedBatchPayload) === canonicalBatchRecord.digest
      ? input.verifiedBatchPayload
      : null;
  const trustedPayloadOpsByOpId = new Map(
    (trustedBatchPayload?.ops ?? []).map((op) => [op.opId, op]),
  );

  return {
    ok: true,
    evidence: {
      auditByOpId,
      provById,
      conceptById,
      expressionById,
      rowById,
      sourceById,
      trustedBatchPayload,
      trustedPayloadOpsByOpId,
    },
  };
}

interface DerivedOpAttribution {
  readonly opId: string;
  readonly rowId: string;
  readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
  readonly conceptId: string;
  readonly kind: string;
  readonly fieldKind?: ReviewFieldKind;
}

interface DerivedRowAttributionAggregate {
  readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
  readonly conceptId: string;
  hasCreateOp: boolean;
  readonly ops: DerivedOpAttribution[];
}

type SingleOpDerivationResult =
  | {
      readonly ok: true;
      readonly derived: DerivedOpAttribution;
      readonly createdConceptRowBinding?: {
        readonly conceptId: string;
        readonly rowId: string;
      };
    }
  | {
      readonly ok: false;
      readonly ambiguousDerivedRowId?: string;
    };

function verifyStagedRowAndSourceProvenance(params: {
  readonly rowId: string;
  readonly ext: {
    readonly fileDigest: string;
    readonly mappingDigest: string;
    readonly rowIndex: number;
  };
  readonly rowById: ReadonlyMap<string, StagedCollectionRow>;
  readonly sourceById: ReadonlyMap<string, StagingSourceReceipt>;
}): boolean {
  const row = params.rowById.get(params.rowId);
  if (!row || row.rowNumber !== params.ext.rowIndex) return false;
  const src = params.sourceById.get(row.sourceId);
  if (!hasValidStagingSourceProvenance(src)) return false;
  return src.rawByteSha256 === params.ext.fileDigest && src.mappingDigest === params.ext.mappingDigest;
}

function deriveCreateConceptOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly collectionId: string;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): SingleOpDerivationResult {
  const { spec, audit, collectionId, evidence } = params;
  if (audit.recordIds.length !== 3) {
    return { ok: false };
  }
  const [conceptId, firstExprId, firstProvId] = audit.recordIds as [string, string, string];
  const prov = evidence.provById.get(firstProvId);
  if (
    !prov ||
    prov.kind !== 'staged-import' ||
    prov.expressionId !== firstExprId ||
    !isStagedImportExternalRef(prov.externalRef) ||
    prov.externalRef.reviewedAction !== 'create-new-concept'
  ) {
    return { ok: false };
  }
  const derivedRowId = prov.externalRef.rowId;
  const expectedConceptId = `stg-c-${sha256Utf8Sync(`${collectionId}:${derivedRowId}`).slice(0, 16)}`;
  const expectedFirstExprId = `stg-e0-${sha256Utf8Sync(`${conceptId}:0`).slice(0, 14)}`;
  const expectedFirstProvId = `stg-pv0-${sha256Utf8Sync(firstExprId).slice(0, 14)}`;
  const expectedOpId = `op-cc-${sha256Utf8Sync(conceptId).slice(0, 14)}`;

  if (
    conceptId !== expectedConceptId ||
    firstExprId !== expectedFirstExprId ||
    firstProvId !== expectedFirstProvId ||
    audit.opId !== expectedOpId ||
    !verifyStagedRowAndSourceProvenance({
      rowId: derivedRowId,
      ext: prov.externalRef,
      rowById: evidence.rowById,
      sourceById: evidence.sourceById,
    })
  ) {
    return { ok: false, ambiguousDerivedRowId: derivedRowId };
  }

  return {
    ok: true,
    createdConceptRowBinding: { conceptId, rowId: derivedRowId },
    derived: {
      opId: spec.opId,
      rowId: derivedRowId,
      status: 'promoted-new',
      conceptId,
      kind: audit.kind,
    },
  };
}

function deriveAddExpressionOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly collectionId: string;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): SingleOpDerivationResult {
  const { spec, audit, collectionId, evidence } = params;
  if (audit.recordIds.length !== 3) {
    return { ok: false };
  }
  const [conceptId, exprId, provId] = audit.recordIds as [string, string, string];
  const prov = evidence.provById.get(provId);
  if (
    !prov ||
    prov.kind !== 'staged-import' ||
    prov.expressionId !== exprId ||
    !isStagedImportExternalRef(prov.externalRef)
  ) {
    return { ok: false };
  }
  const derivedRowId = prov.externalRef.rowId;
  const expectedProvId = `stg-pv-${sha256Utf8Sync(exprId).slice(0, 14)}`;
  const expectedOpId = `op-ae-${sha256Utf8Sync(exprId).slice(0, 14)}`;
  if (
    provId !== expectedProvId ||
    audit.opId !== expectedOpId ||
    !verifyStagedRowAndSourceProvenance({
      rowId: derivedRowId,
      ext: prov.externalRef,
      rowById: evidence.rowById,
      sourceById: evidence.sourceById,
    })
  ) {
    return { ok: false, ambiguousDerivedRowId: derivedRowId };
  }

  if (prov.externalRef.reviewedAction === 'create-new-concept') {
    const expectedConceptId = `stg-c-${sha256Utf8Sync(`${collectionId}:${derivedRowId}`).slice(0, 16)}`;
    let matchedFieldKind: ReviewFieldKind | undefined;
    for (const idx of [1, 2]) {
      for (const fk of VALID_EXPRESSION_FIELD_KINDS) {
        if (exprId === `stg-e${idx}-${sha256Utf8Sync(`${conceptId}:${idx}:${fk}`).slice(0, 14)}`) {
          matchedFieldKind = fk;
          break;
        }
      }
      if (matchedFieldKind) break;
    }
    if (conceptId !== expectedConceptId || !matchedFieldKind) {
      return { ok: false, ambiguousDerivedRowId: derivedRowId };
    }
    return {
      ok: true,
      derived: {
        opId: spec.opId,
        rowId: derivedRowId,
        status: 'promoted-new',
        conceptId,
        kind: audit.kind,
        fieldKind: matchedFieldKind,
      },
    };
  }

  if (prov.externalRef.reviewedAction === 'link-existing-concept') {
    let matchedFieldKind: ReviewFieldKind | undefined;
    for (const fk of VALID_EXPRESSION_FIELD_KINDS) {
      if (exprId === `stg-add-${sha256Utf8Sync(`${conceptId}:${derivedRowId}:${fk}`).slice(0, 14)}`) {
        matchedFieldKind = fk;
        break;
      }
    }
    if (prov.externalRef.targetConceptId !== conceptId || !matchedFieldKind) {
      return { ok: false, ambiguousDerivedRowId: derivedRowId };
    }
    return {
      ok: true,
      derived: {
        opId: spec.opId,
        rowId: derivedRowId,
        status: 'promoted-enriched',
        conceptId,
        kind: audit.kind,
        fieldKind: matchedFieldKind,
      },
    };
  }

  return { ok: false, ambiguousDerivedRowId: derivedRowId };
}

function deriveUpdateConceptMetadataOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly collectionRows: readonly StagedCollectionRow[];
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): SingleOpDerivationResult {
  const { spec, audit, collectionRows, evidence } = params;
  if (audit.recordIds.length !== 1) {
    return { ok: false };
  }
  const [conceptId] = audit.recordIds as [string];
  const matchingRows = collectionRows.filter(
    (r) => audit.opId === `op-um-${sha256Utf8Sync(`${conceptId}:${r.rowId}`).slice(0, 14)}`,
  );
  if (matchingRows.length !== 1) {
    return { ok: false };
  }
  const matchedRow = matchingRows[0]!;
  const src = evidence.sourceById.get(matchedRow.sourceId);
  if (!hasValidStagingSourceProvenance(src)) {
    return { ok: false, ambiguousDerivedRowId: matchedRow.rowId };
  }
  // Q01-A: Canonical storage records neither staged-import provenance nor pre/post
  // per-row field diffs for mutable Concept metadata updates. Without an authentic
  // ChangePayload verified against immutable snapshot.batches[].digest, safely refuse
  // automatic attribution rather than relying on opId hash + mutable Concept state.
  const payloadOp = evidence.trustedPayloadOpsByOpId.get(audit.opId);
  if (
    !evidence.trustedBatchPayload ||
    !payloadOp ||
    payloadOp.kind !== 'updateConceptMetadata' ||
    payloadOp.conceptId !== conceptId
  ) {
    return { ok: false, ambiguousDerivedRowId: matchedRow.rowId };
  }
  return {
    ok: true,
    derived: {
      opId: spec.opId,
      rowId: matchedRow.rowId,
      status: 'promoted-enriched',
      conceptId,
      kind: audit.kind,
    },
  };
}

function deriveHomonymCurationDecisionOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly decisions: LibrarySnapshot['decisions'];
  readonly createdConceptToRow: ReadonlyMap<string, string>;
}): SingleOpDerivationResult {
  const { spec, audit, decisions, createdConceptToRow } = params;
  if (audit.recordIds.length !== 1) {
    return { ok: false };
  }
  const [decisionId] = audit.recordIds as [string];
  const decision = decisions.find((d) => d.id === decisionId);
  const conceptId = decision?.conceptId ?? '';
  const derivedRowId = conceptId ? createdConceptToRow.get(conceptId) : undefined;
  const expectedOpId = conceptId ? `op-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}` : '';
  const expectedDecisionId = conceptId
    ? `dec-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}`
    : '';
  if (
    !decision ||
    !conceptId ||
    !derivedRowId ||
    decision.policyVersion !== 'duplicate-homonym-override-v1' ||
    audit.opId !== expectedOpId ||
    decisionId !== expectedDecisionId
  ) {
    return {
      ok: false,
      ...(derivedRowId ? { ambiguousDerivedRowId: derivedRowId } : {}),
    };
  }
  return {
    ok: true,
    derived: {
      opId: spec.opId,
      rowId: derivedRowId,
      status: 'promoted-new',
      conceptId,
      kind: audit.kind,
    },
  };
}

function deriveCanonicalStagingOperationAttributions(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly expectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): {
  readonly derivedByOpId: ReadonlyMap<string, DerivedOpAttribution>;
  readonly unresolvedOpIds: readonly string[];
  readonly ambiguousRowIds: Set<string>;
} {
  const { collection, snapshot, expectedOps, evidence } = params;
  const derivedByOpId = new Map<string, DerivedOpAttribution>();
  const createdConceptToRow = new Map<string, string>();
  const unresolvedOpIds: string[] = [];
  const ambiguousRowIds = new Set<string>();

  const recordOpFailure = (
    spec: StagingExpectedCanonicalOpSpec,
    ambiguousDerivedRowId?: string,
  ): void => {
    unresolvedOpIds.push(spec.opId);
    if (ambiguousDerivedRowId) ambiguousRowIds.add(ambiguousDerivedRowId);
    if (spec.rowId) ambiguousRowIds.add(spec.rowId);
  };

  // Pass 1: derive createConcept, addExpression, updateConceptMetadata independently from canonical data.
  for (const spec of expectedOps) {
    const audit = evidence.auditByOpId.get(spec.opId);
    if (!audit || audit.kind !== spec.kind) {
      recordOpFailure(spec);
      continue;
    }

    if (audit.kind === 'createConcept') {
      const res = deriveCreateConceptOpAttribution({
        spec,
        audit,
        collectionId: collection.collectionId,
        evidence,
      });
      if (!res.ok) {
        recordOpFailure(spec, res.ambiguousDerivedRowId);
        continue;
      }
      if (res.createdConceptRowBinding) {
        createdConceptToRow.set(
          res.createdConceptRowBinding.conceptId,
          res.createdConceptRowBinding.rowId,
        );
      }
      derivedByOpId.set(spec.opId, res.derived);
    } else if (audit.kind === 'addExpression') {
      const res = deriveAddExpressionOpAttribution({
        spec,
        audit,
        collectionId: collection.collectionId,
        evidence,
      });
      if (!res.ok) {
        recordOpFailure(spec, res.ambiguousDerivedRowId);
        continue;
      }
      derivedByOpId.set(spec.opId, res.derived);
    } else if (audit.kind === 'updateConceptMetadata') {
      const res = deriveUpdateConceptMetadataOpAttribution({
        spec,
        audit,
        collectionRows: collection.rows,
        evidence,
      });
      if (!res.ok) {
        recordOpFailure(spec, res.ambiguousDerivedRowId);
        continue;
      }
      derivedByOpId.set(spec.opId, res.derived);
    } else if (audit.kind === 'recordCurationDecision') {
      // Resolved in Pass 2 after all createConcept ops are derived.
      continue;
    } else {
      recordOpFailure(spec);
    }
  }

  // Pass 2: resolve homonym override recordCurationDecision ops against proven createConcept ops.
  for (const spec of expectedOps) {
    const audit = evidence.auditByOpId.get(spec.opId);
    if (!audit || audit.kind !== 'recordCurationDecision') continue;
    const res = deriveHomonymCurationDecisionOpAttribution({
      spec,
      audit,
      decisions: snapshot.decisions,
      createdConceptToRow,
    });
    if (!res.ok) {
      recordOpFailure(spec, res.ambiguousDerivedRowId);
      continue;
    }
    derivedByOpId.set(spec.opId, res.derived);
  }

  // Cross-check staging expectedOps metadata for contradictions (tampered expectedOps[].rowId / fieldKind).
  for (const spec of expectedOps) {
    const derived = derivedByOpId.get(spec.opId);
    if (!derived) continue;
    if (spec.rowId !== undefined && spec.rowId !== derived.rowId) {
      ambiguousRowIds.add(derived.rowId);
      ambiguousRowIds.add(spec.rowId);
    }
    if (spec.fieldKind !== undefined) {
      if (derived.kind === 'addExpression') {
        if (spec.fieldKind !== derived.fieldKind) {
          ambiguousRowIds.add(derived.rowId);
        }
      } else if (derived.kind === 'updateConceptMetadata') {
        if (spec.fieldKind !== 'subject-field' && spec.fieldKind !== 'definition') {
          ambiguousRowIds.add(derived.rowId);
        }
      } else {
        ambiguousRowIds.add(derived.rowId);
      }
    }
  }

  return { derivedByOpId, unresolvedOpIds, ambiguousRowIds };
}

function aggregateDerivedAttributionsByRow(
  derivedByOpId: ReadonlyMap<string, DerivedOpAttribution>,
  ambiguousRowIds: Set<string>,
): Map<string, DerivedRowAttributionAggregate> {
  const derivedByRowId = new Map<string, DerivedRowAttributionAggregate>();

  for (const d of derivedByOpId.values()) {
    const existing = derivedByRowId.get(d.rowId);
    if (!existing) {
      derivedByRowId.set(d.rowId, {
        status: d.status,
        conceptId: d.conceptId,
        hasCreateOp: d.kind === 'createConcept',
        ops: [d],
      });
    } else {
      if (existing.status !== d.status || existing.conceptId !== d.conceptId) {
        ambiguousRowIds.add(d.rowId);
      }
      if (d.kind === 'createConcept') {
        existing.hasCreateOp = true;
      }
      existing.ops.push(d);
    }
  }

  return derivedByRowId;
}

interface ResolvedRowSelectedFields {
  readonly selEn: string | null;
  readonly selTr: string | null;
  readonly selAbbr: string | null;
  readonly selSubj: string | null;
  readonly selDef: string | null;
}

function resolveStagedRowSelectedFieldValues(params: {
  readonly row: StagedCollectionRow;
  readonly derivedStatus: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
  readonly evaluation: SharedReviewTargetEvaluation | null;
}): ResolvedRowSelectedFields {
  const { row, derivedStatus, evaluation } = params;
  const dec = row.reconciliationDecision;
  const restrictComplementary =
    derivedStatus === 'promoted-enriched' && dec.kind === 'prepare-complementary-fields';
  return {
    selEn: resolveHumanSelectedFieldValue({
      fieldKind: 'en-expression',
      workingValue: row.workingValues.enExpression,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selTr: resolveHumanSelectedFieldValue({
      fieldKind: 'tr-expression',
      workingValue: row.workingValues.trExpression,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selAbbr: resolveHumanSelectedFieldValue({
      fieldKind: 'abbreviation',
      workingValue: row.workingValues.abbreviation,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selSubj: resolveHumanSelectedFieldValue({
      fieldKind: 'subject-field',
      workingValue: row.workingValues.subjectField,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selDef: resolveHumanSelectedFieldValue({
      fieldKind: 'definition',
      workingValue: row.workingValues.definition,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
  };
}

function verifyCreatedStagedRowAgainstTrustedPayload(params: {
  readonly dec: StagedCollectionRow['reconciliationDecision'];
  readonly derived: DerivedRowAttributionAggregate;
  readonly expectedExprSpecs: ReturnType<typeof deriveExpectedCreateExprSpecs>;
  readonly createOpAttr: DerivedOpAttribution;
  readonly secAddAttrs: readonly DerivedOpAttribution[];
  readonly homAttrs: readonly DerivedOpAttribution[];
  readonly expectedSubj: string | null;
  readonly expectedDef: string | null;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const {
    dec,
    derived,
    expectedExprSpecs,
    createOpAttr,
    secAddAttrs,
    homAttrs,
    expectedSubj,
    expectedDef,
    evidence,
  } = params;
  const pCreate = evidence.trustedPayloadOpsByOpId.get(createOpAttr.opId);
  if (!pCreate || pCreate.kind !== 'createConcept' || pCreate.concept.id !== derived.conceptId) {
    return false;
  }
  const primaryExp = expectedExprSpecs[0]!;
  if (
    pCreate.firstExpression.text.trim() !== primaryExp.text ||
    formatLanguageUse(pCreate.firstExpression.language) !==
      formatLanguageUse(toLangUse(primaryExp.lang)) ||
    pCreate.firstExpression.role !== primaryExp.role
  ) {
    return false;
  }
  const actualSubj = pCreate.concept.subjectFields.map((s) => s.trim()).filter(Boolean);
  if (
    (expectedSubj === null && actualSubj.length !== 0) ||
    (expectedSubj !== null && (actualSubj.length !== 1 || actualSubj[0] !== expectedSubj))
  ) {
    return false;
  }
  const actualDefs = pCreate.concept.definitions.map((d) => d.text.trim()).filter(Boolean);
  if (
    (expectedDef === null && actualDefs.length !== 0) ||
    (expectedDef !== null && (actualDefs.length !== 1 || actualDefs[0] !== expectedDef))
  ) {
    return false;
  }

  const secAddByExprId = new Map<string, (typeof secAddAttrs)[number]>();
  for (const sa of secAddAttrs) {
    const auditEntry = evidence.auditByOpId.get(sa.opId);
    const eid = auditEntry?.recordIds[1];
    if (eid) secAddByExprId.set(eid, sa);
  }
  for (let i = 1; i < expectedExprSpecs.length; i += 1) {
    const secSpec = expectedExprSpecs[i]!;
    const expectedSecExprId = `stg-e${i}-${sha256Utf8Sync(`${derived.conceptId}:${i}:${secSpec.fieldKind}`).slice(0, 14)}`;
    const attr = secAddByExprId.get(expectedSecExprId);
    const pAdd = attr ? evidence.trustedPayloadOpsByOpId.get(attr.opId) : undefined;
    if (
      !attr ||
      !pAdd ||
      pAdd.kind !== 'addExpression' ||
      pAdd.expression.id !== expectedSecExprId ||
      pAdd.expression.text.trim() !== secSpec.text ||
      formatLanguageUse(pAdd.expression.language) !==
        formatLanguageUse(toLangUse(secSpec.lang)) ||
      pAdd.expression.role !== secSpec.role
    ) {
      return false;
    }
  }
  if (homAttrs.length > 0 || dec.kind === 'retain-distinct-concept') {
    if (homAttrs.length !== 1 || dec.kind !== 'retain-distinct-concept') {
      return false;
    }
    const pHom = evidence.trustedPayloadOpsByOpId.get(homAttrs[0]!.opId);
    if (
      !pHom ||
      pHom.kind !== 'recordCurationDecision' ||
      pHom.decision.reason.trim() !== dec.decisionNote.trim()
    ) {
      return false;
    }
  }
  return true;
}

function verifyCreatedStagedRowAgainstImmutableSnapshot(params: {
  readonly derived: DerivedRowAttributionAggregate;
  readonly expectedExprSpecs: ReturnType<typeof deriveExpectedCreateExprSpecs>;
  readonly createOpAttr: DerivedOpAttribution;
  readonly secAddAttrs: readonly DerivedOpAttribution[];
  readonly expectedSubj: string | null;
  readonly expectedDef: string | null;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const {
    derived,
    expectedExprSpecs,
    createOpAttr,
    secAddAttrs,
    expectedSubj,
    expectedDef,
    evidence,
  } = params;
  // Without trustedBatchPayload: require immutable unedited creation evidence (revision === 0
  // on created expressions, concept.revision === secAddAttrs.length). Never trust mutable
  // canonical equality after subsequent edits!
  const conceptRec = evidence.conceptById.get(derived.conceptId);
  const createAudit = evidence.auditByOpId.get(createOpAttr.opId);
  const firstExprRec = createAudit
    ? evidence.expressionById.get(createAudit.recordIds[1] ?? '')
    : undefined;
  if (
    !conceptRec ||
    conceptRec.revision !== secAddAttrs.length ||
    !firstExprRec ||
    firstExprRec.revision !== 0
  ) {
    return false;
  }
  const primaryExp = expectedExprSpecs[0]!;
  if (
    firstExprRec.text.trim() !== primaryExp.text ||
    formatLanguageUse(firstExprRec.language) !==
      formatLanguageUse(toLangUse(primaryExp.lang)) ||
    firstExprRec.role !== primaryExp.role
  ) {
    return false;
  }
  const actualSubj = conceptRec.subjectFields.map((s) => s.trim()).filter(Boolean);
  if (
    (expectedSubj === null && actualSubj.length !== 0) ||
    (expectedSubj !== null && (actualSubj.length !== 1 || actualSubj[0] !== expectedSubj))
  ) {
    return false;
  }
  const actualDefs = conceptRec.definitions.map((d) => d.text.trim()).filter(Boolean);
  if (
    (expectedDef === null && actualDefs.length !== 0) ||
    (expectedDef !== null && (actualDefs.length !== 1 || actualDefs[0] !== expectedDef))
  ) {
    return false;
  }
  const secAddByExprId = new Map<string, (typeof secAddAttrs)[number]>();
  for (const sa of secAddAttrs) {
    const auditEntry = evidence.auditByOpId.get(sa.opId);
    const eid = auditEntry?.recordIds[1];
    if (eid) secAddByExprId.set(eid, sa);
  }
  for (let i = 1; i < expectedExprSpecs.length; i += 1) {
    const secSpec = expectedExprSpecs[i]!;
    const expectedSecExprId = `stg-e${i}-${sha256Utf8Sync(`${derived.conceptId}:${i}:${secSpec.fieldKind}`).slice(0, 14)}`;
    const attr = secAddByExprId.get(expectedSecExprId);
    const secExpr = evidence.expressionById.get(expectedSecExprId);
    if (
      !attr ||
      !secExpr ||
      secExpr.revision !== 0 ||
      secExpr.text.trim() !== secSpec.text ||
      formatLanguageUse(secExpr.language) !==
        formatLanguageUse(toLangUse(secSpec.lang)) ||
      secExpr.role !== secSpec.role
    ) {
      return false;
    }
  }
  return true;
}

function verifyCreatedStagedRowHistoricalContent(params: {
  readonly row: StagedCollectionRow;
  readonly derived: DerivedRowAttributionAggregate;
  readonly selectedFields: ResolvedRowSelectedFields;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { row, derived, selectedFields, evidence } = params;
  const dec = row.reconciliationDecision;
  if (!PROMOTION_CREATE_DECISIONS.has(dec.kind)) {
    return false;
  }

  const expectedExprSpecs = deriveExpectedCreateExprSpecs({
    rowWorkingValues: row.workingValues,
    enExpression: selectedFields.selEn,
    trExpression: selectedFields.selTr,
    abbreviation: selectedFields.selAbbr,
  });
  if (expectedExprSpecs.length === 0) {
    return false;
  }
  const createOpAttr = derived.ops.find((o) => o.kind === 'createConcept');
  const secAddAttrs = derived.ops.filter((o) => o.kind === 'addExpression');
  const homAttrs = derived.ops.filter((o) => o.kind === 'recordCurationDecision');
  if (!createOpAttr || secAddAttrs.length !== expectedExprSpecs.length - 1) {
    return false;
  }
  const expectedSubj = selectedFields.selSubj?.trim() || null;
  const expectedDef = selectedFields.selDef?.trim() || null;

  if (evidence.trustedBatchPayload) {
    return verifyCreatedStagedRowAgainstTrustedPayload({
      dec,
      derived,
      expectedExprSpecs,
      createOpAttr,
      secAddAttrs,
      homAttrs,
      expectedSubj,
      expectedDef,
      evidence,
    });
  }

  return verifyCreatedStagedRowAgainstImmutableSnapshot({
    derived,
    expectedExprSpecs,
    createOpAttr,
    secAddAttrs,
    expectedSubj,
    expectedDef,
    evidence,
  });
}

function verifyEnrichedStagedRowAgainstTrustedPayload(params: {
  readonly rowId: string;
  readonly derived: DerivedRowAttributionAggregate;
  readonly selectedFields: ResolvedRowSelectedFields;
  readonly addOps: readonly DerivedOpAttribution[];
  readonly metaOps: readonly DerivedOpAttribution[];
  readonly expectedByExprField: Record<'en-expression' | 'tr-expression' | 'abbreviation', string | null>;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { rowId, derived, selectedFields, addOps, metaOps, expectedByExprField, evidence } = params;
  for (const ao of addOps) {
    const fk = ao.fieldKind;
    const expectedText =
      fk === 'en-expression' || fk === 'tr-expression' || fk === 'abbreviation'
        ? expectedByExprField[fk]
        : null;
    const pAdd = evidence.trustedPayloadOpsByOpId.get(ao.opId);
    if (
      !expectedText ||
      !pAdd ||
      pAdd.kind !== 'addExpression' ||
      pAdd.expression.text.trim() !== expectedText
    ) {
      return false;
    }
  }
  for (const mo of metaOps) {
    const pMeta = evidence.trustedPayloadOpsByOpId.get(mo.opId);
    if (!pMeta || pMeta.kind !== 'updateConceptMetadata' || pMeta.conceptId !== derived.conceptId) {
      return false;
    }
    const expectedSubj = selectedFields.selSubj?.trim() || null;
    const expectedDef = selectedFields.selDef?.trim() || null;
    if (!expectedSubj && !expectedDef) {
      return false;
    }
    if (expectedSubj && !pMeta.subjectFields.some((s) => s.trim() === expectedSubj)) {
      return false;
    }
    const expectedDefId = `stg-def-${sha256Utf8Sync(`${derived.conceptId}:${rowId}`).slice(0, 14)}`;
    const rowDefEntry = pMeta.definitions.find((d) => d.id === expectedDefId);
    if (rowDefEntry) {
      if (!expectedDef || rowDefEntry.text.trim() !== expectedDef) {
        return false;
      }
    } else if (expectedDef && !pMeta.definitions.some((d) => d.text.trim() === expectedDef)) {
      return false;
    }
  }
  return true;
}

function verifyEnrichedStagedRowAgainstImmutableSnapshot(params: {
  readonly addOps: readonly DerivedOpAttribution[];
  readonly metaOps: readonly DerivedOpAttribution[];
  readonly expectedByExprField: Record<'en-expression' | 'tr-expression' | 'abbreviation', string | null>;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { addOps, metaOps, expectedByExprField, evidence } = params;
  if (metaOps.length > 0) {
    return false;
  }
  for (const ao of addOps) {
    const fk = ao.fieldKind;
    const expectedText =
      fk === 'en-expression' || fk === 'tr-expression' || fk === 'abbreviation'
        ? expectedByExprField[fk]
        : null;
    const auditEntry = evidence.auditByOpId.get(ao.opId);
    const exprRec = auditEntry ? evidence.expressionById.get(auditEntry.recordIds[1] ?? '') : undefined;
    if (
      !expectedText ||
      !exprRec ||
      exprRec.revision !== 0 ||
      exprRec.text.trim() !== expectedText
    ) {
      return false;
    }
  }
  return true;
}

function verifyEnrichedStagedRowHistoricalContent(params: {
  readonly rowId: string;
  readonly row: StagedCollectionRow;
  readonly derived: DerivedRowAttributionAggregate;
  readonly selectedFields: ResolvedRowSelectedFields;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { rowId, row, derived, selectedFields, evidence } = params;
  const dec = row.reconciliationDecision;
  if (
    !PROMOTION_ENRICH_DECISIONS.has(dec.kind) ||
    !dec.selectedTargetConceptId ||
    dec.selectedTargetConceptId !== derived.conceptId ||
    (dec.decidedAgainstTargetConceptId !== undefined &&
      dec.decidedAgainstTargetConceptId !== null &&
      dec.decidedAgainstTargetConceptId !== derived.conceptId)
  ) {
    return false;
  }

  if (dec.kind === 'prepare-complementary-fields') {
    const selectedSet = new Set(dec.selectedComplementaryFields);
    const addOps = derived.ops.filter((o) => o.kind === 'addExpression');
    const hasMetaOp = derived.ops.some((o) => o.kind === 'updateConceptMetadata');
    if (addOps.some((o) => !o.fieldKind || !selectedSet.has(o.fieldKind))) {
      return false;
    }
    if (hasMetaOp && !selectedSet.has('subject-field') && !selectedSet.has('definition')) {
      return false;
    }
  }

  const addOps = derived.ops.filter((o) => o.kind === 'addExpression');
  const metaOps = derived.ops.filter((o) => o.kind === 'updateConceptMetadata');
  const expectedByExprField: Record<'en-expression' | 'tr-expression' | 'abbreviation', string | null> = {
    'en-expression': selectedFields.selEn?.trim() || null,
    'tr-expression': selectedFields.selTr?.trim() || null,
    abbreviation: selectedFields.selAbbr?.trim() || null,
  };

  if (evidence.trustedBatchPayload) {
    return verifyEnrichedStagedRowAgainstTrustedPayload({
      rowId,
      derived,
      selectedFields,
      addOps,
      metaOps,
      expectedByExprField,
      evidence,
    });
  }

  return verifyEnrichedStagedRowAgainstImmutableSnapshot({
    addOps,
    metaOps,
    expectedByExprField,
    evidence,
  });
}

function verifyDerivedStagingRowsHistoricalProof(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
  readonly derivedByRowId: ReadonlyMap<string, DerivedRowAttributionAggregate>;
  readonly ambiguousRowIds: Set<string>;
}): void {
  const {
    collection,
    snapshot,
    evaluationsByRowIdRAM,
    evidence,
    derivedByRowId,
    ambiguousRowIds,
  } = params;

  for (const [rowId, derived] of derivedByRowId.entries()) {
    if (derived.status === 'promoted-new' && !derived.hasCreateOp) {
      ambiguousRowIds.add(rowId);
      continue;
    }
    const row = evidence.rowById.get(rowId);
    const src = row ? evidence.sourceById.get(row.sourceId) : undefined;
    if (!row || !hasValidStagingSourceProvenance(src)) {
      ambiguousRowIds.add(rowId);
      continue;
    }
    const dec = row.reconciliationDecision;
    // Q01-A: All freshness binding fields are mandatory (null/omitted fields must NOT bypass checks).
    if (
      !dec.decidedAgainstCollectionGeneration ||
      dec.decidedAgainstCollectionGeneration !== collection.collectionGeneration ||
      !dec.decidedAgainstSourceId ||
      dec.decidedAgainstSourceId !== row.sourceId ||
      !dec.decidedAgainstMappingDigest ||
      dec.decidedAgainstMappingDigest !== src.mappingDigest ||
      !dec.decidedAgainstLibraryGeneration ||
      dec.decidedAgainstLibraryGeneration !== snapshot.libraryGeneration ||
      !dec.decidedAgainstRowDigest ||
      dec.decidedAgainstRowDigest !== computeStagedRowWorkingDigestSync(row)
    ) {
      ambiguousRowIds.add(rowId);
      continue;
    }

    const evaluation = evaluationsByRowIdRAM?.get(rowId) ?? null;
    const selectedFields = resolveStagedRowSelectedFieldValues({
      row,
      derivedStatus: derived.status,
      evaluation,
    });

    const rowVerified =
      derived.status === 'promoted-new'
        ? verifyCreatedStagedRowHistoricalContent({
            row,
            derived,
            selectedFields,
            evidence,
          })
        : verifyEnrichedStagedRowHistoricalContent({
            rowId,
            row,
            derived,
            selectedFields,
            evidence,
          });

    if (!rowVerified) {
      ambiguousRowIds.add(rowId);
    }
  }
}

function finalizeCanonicalStagingAttribution(params: {
  readonly expectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly claimedPromotedRowIds: readonly string[];
  readonly claimedRowOutcomes: CanonicalStagingBatchAttributionInput['claimedRowOutcomes'];
  readonly rowById: ReadonlyMap<string, StagedCollectionRow>;
  readonly derivedByOpId: ReadonlyMap<string, DerivedOpAttribution>;
  readonly derivedByRowId: ReadonlyMap<string, DerivedRowAttributionAggregate>;
  readonly unresolvedOpIds: readonly string[];
  readonly ambiguousRowIds: Set<string>;
}): CanonicalStagingBatchAttributionResult {
  const {
    expectedOps,
    claimedPromotedRowIds,
    claimedRowOutcomes,
    rowById,
    derivedByOpId,
    derivedByRowId,
    unresolvedOpIds,
    ambiguousRowIds,
  } = params;

  // Validate claimedPromotedRowIds and claimedRowOutcomes against canonically derived per-row attribution.
  let hasClaimedInconsistency = false;
  const seenClaimedPromoted = new Set<string>();
  const duplicateClaimedPromoted = new Set<string>();
  for (const rid of claimedPromotedRowIds) {
    if (seenClaimedPromoted.has(rid)) {
      duplicateClaimedPromoted.add(rid);
      ambiguousRowIds.add(rid);
      hasClaimedInconsistency = true;
    }
    seenClaimedPromoted.add(rid);
    if (!rowById.has(rid)) {
      hasClaimedInconsistency = true;
    }
  }

  const claimedOutcomeByRowId = new Map<
    string,
    { readonly status: StagingRowPromotionStatus; readonly conceptId: string | null }
  >();
  const duplicateClaimedOutcomes = new Set<string>();
  for (const ro of claimedRowOutcomes) {
    if (claimedOutcomeByRowId.has(ro.rowId)) {
      duplicateClaimedOutcomes.add(ro.rowId);
      ambiguousRowIds.add(ro.rowId);
      hasClaimedInconsistency = true;
    }
    claimedOutcomeByRowId.set(ro.rowId, { status: ro.status, conceptId: ro.conceptId });
    if (!rowById.has(ro.rowId) || !seenClaimedPromoted.has(ro.rowId)) {
      ambiguousRowIds.add(ro.rowId);
      hasClaimedInconsistency = true;
    }
    const derived = derivedByRowId.get(ro.rowId);
    if (
      !derived ||
      ro.status !== derived.status ||
      ro.conceptId !== derived.conceptId
    ) {
      ambiguousRowIds.add(ro.rowId);
      hasClaimedInconsistency = true;
    }
  }

  for (const rid of seenClaimedPromoted) {
    if (!claimedOutcomeByRowId.has(rid) || !derivedByRowId.has(rid)) {
      ambiguousRowIds.add(rid);
      hasClaimedInconsistency = true;
    }
  }

  // Partial recovery: retain ONLY rows that are independently canonically proven AND free of any ambiguity/tampering.
  const verifiedRowOutcomes: Record<
    string,
    {
      readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
      readonly conceptId: string;
    }
  > = {};
  const verifiedPromotedRowIds: string[] = [];
  const verifiedCreatedSet = new Set<string>();
  const verifiedUpdatedSet = new Set<string>();

  for (const rid of claimedPromotedRowIds) {
    if (
      duplicateClaimedPromoted.has(rid) ||
      duplicateClaimedOutcomes.has(rid) ||
      ambiguousRowIds.has(rid) ||
      verifiedRowOutcomes[rid]
    ) {
      continue;
    }
    const derived = derivedByRowId.get(rid);
    const claimed = claimedOutcomeByRowId.get(rid);
    if (!derived || !claimed) continue;
    if (claimed.status !== derived.status || claimed.conceptId !== derived.conceptId) {
      continue;
    }
    verifiedRowOutcomes[rid] = {
      status: derived.status,
      conceptId: derived.conceptId,
    };
    verifiedPromotedRowIds.push(rid);
    if (derived.status === 'promoted-new') {
      verifiedCreatedSet.add(derived.conceptId);
    } else {
      verifiedUpdatedSet.add(derived.conceptId);
    }
  }

  const sanitizedExpectedOps: StagingExpectedCanonicalOpSpec[] = expectedOps.map((spec) => {
    const derived = derivedByOpId.get(spec.opId);
    const verifiedRowId =
      derived && verifiedRowOutcomes[derived.rowId] ? derived.rowId : undefined;
    return {
      opId: spec.opId,
      kind: spec.kind,
      recordIds: [...spec.recordIds],
      ...(verifiedRowId ? { rowId: verifiedRowId } : {}),
      ...(verifiedRowId && derived?.fieldKind ? { fieldKind: derived.fieldKind } : {}),
    };
  });

  const allBatchRowsVerified =
    unresolvedOpIds.length === 0 &&
    ambiguousRowIds.size === 0 &&
    !hasClaimedInconsistency &&
    derivedByRowId.size > 0 &&
    verifiedPromotedRowIds.length === derivedByRowId.size;

  return {
    verifiedRowOutcomes,
    verifiedPromotedRowIds,
    verifiedCreatedConceptIds: Array.from(verifiedCreatedSet),
    verifiedUpdatedConceptIds: Array.from(verifiedUpdatedSet),
    sanitizedExpectedOps,
    allBatchRowsVerified,
    ambiguousRowIds: Array.from(ambiguousRowIds),
    ...(allBatchRowsVerified
      ? {}
      : {
          reason:
            verifiedPromotedRowIds.length === 0
              ? 'Canonical attribution verification failed for all claimed rows in this batch.'
              : 'Canonical attribution verification succeeded only partially; ambiguous/tampered rows were excluded.',
        }),
  };
}

/**
 * IC-01 / FC-R01 / Q01-A: Independently derives and verifies exact
 * `row -> operation -> target/field -> authorized content` attribution from canonical
 * snapshot evidence (`snapshot.batches`, `snapshot.audit`, `snapshot.provenance`, immutable
 * creation revision-0 state, and optional cryptographically verified `batchPayload`), rather
 * than trusting mutable staging `rowOutcomes`, `expectedOps[].rowId`, or locally recomputed
 * decision/collection digests.
 */
function verifyAndDeriveCanonicalStagingBatchAttribution(
  params: CanonicalStagingBatchAttributionInput,
): CanonicalStagingBatchAttributionResult {
  const { collection, snapshot, expectedOps, claimedPromotedRowIds, claimedRowOutcomes } = params;

  const prepared = prepareCanonicalStagingAttributionEvidence(params);
  if (!prepared.ok) {
    return buildEmptyCanonicalStagingBatchAttributionFailure(expectedOps, prepared.reason);
  }

  const { derivedByOpId, unresolvedOpIds, ambiguousRowIds } =
    deriveCanonicalStagingOperationAttributions({
      collection,
      snapshot,
      expectedOps,
      evidence: prepared.evidence,
    });

  const derivedByRowId = aggregateDerivedAttributionsByRow(derivedByOpId, ambiguousRowIds);

  verifyDerivedStagingRowsHistoricalProof({
    collection,
    snapshot,
    evaluationsByRowIdRAM: params.evaluationsByRowIdRAM,
    evidence: prepared.evidence,
    derivedByRowId,
    ambiguousRowIds,
  });

  return finalizeCanonicalStagingAttribution({
    expectedOps,
    claimedPromotedRowIds,
    claimedRowOutcomes,
    rowById: prepared.evidence.rowById,
    derivedByOpId,
    derivedByRowId,
    unresolvedOpIds,
    ambiguousRowIds,
  });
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
      const receipt: StagingPromotionBatchReceipt = {
        promotionRunId: params.plan.promotionRunId,
        batchId: batchPlan.batchId,
        batchIndex: batchPlan.batchIndex,
        batchPayloadDigest: proposal.digest,
        opIds: reconciledPayload.ops.map((o) => o.opId),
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
        committedLibraryGeneration: latestSnapshot.libraryGeneration,
        committedLibraryRevision: applyResult.revision,
        committedAtIso: nowIso,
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
