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
  type StagingFieldValues,
  type StagingPendingPromotionBatchSpec,
  type StagingPendingPromotionManifest,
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

export interface StagingPromotionPlanApproval {
  readonly kind: 'staging-promotion-plan-approval-v1';
  readonly approvalId: string;
  readonly promotionRunId: string;
  readonly planDigest: string;
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly batchPayloadDigests: readonly {
    readonly batchIndex: number;
    readonly batchId: string;
    readonly batchPayloadDigest: string;
  }[];
  readonly rowWorkingDigests: Readonly<Record<string, string>>;
  readonly backupDigest: string | null;
  readonly preCommitBackupAcknowledged: boolean;
  readonly approvedAtIso: string;
  readonly approvalSignatureDigest: string;
}

export interface StagingPromotionReconciliationCheck {
  readonly alreadyReceiptedBatchIds: readonly string[];
  readonly recoveredReceipts: readonly {
    readonly batchPlan: StagingPromotionBatchPlan;
    readonly receipt: StagingPromotionBatchReceipt;
  }[];
  readonly pendingBatches: readonly StagingPromotionBatchPlan[];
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
}): boolean {
  const proof = params.backupProof;
  if (!proof) return false;
  if (
    typeof proof.backupDigest !== 'string' ||
    !/^[0-9a-f]{64}$/i.test(proof.backupDigest) ||
    typeof proof.byteLength !== 'number' ||
    proof.byteLength <= 0
  ) {
    return false;
  }
  if (
    proof.snapshotGeneration !== params.snapshot.libraryGeneration ||
    proof.snapshotRevision !== params.snapshot.libraryRevision
  ) {
    return false;
  }
  if (
    params.expectedPlanDigest &&
    proof.reviewIntentDigest !== params.expectedPlanDigest &&
    proof.proposalDigest !== params.expectedPlanDigest
  ) {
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
      if (fp.humanDecision === 'exclude' || fp.humanDecision === 'defer') {
        return null;
      }
      if (fp.humanDecision === 'reject') {
        const proposedClean = fp.proposedValue?.trim() || null;
        if (proposedClean !== null && workingClean !== null && proposedClean !== workingClean) {
          if (
            params.restrictByComplementarySelection &&
            !params.selectedComplementaryFields.includes(params.fieldKind)
          ) {
            return null;
          }
          return workingClean;
        }
        return null;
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
    const batchPayloadDigest = sha256Utf8Sync(canonicalJson(batchPayload));
    batches.push({
      batchIndex,
      batchId,
      batchPayloadDigest,
      batchPayload,
      rowIds: currentRowIds,
      rowOutcomes: currentRowOutcomes,
      createdConceptIds: Array.from(currentCreatedIds),
      updatedConceptIds: Array.from(currentUpdatedIds),
    });
    currentOps = [];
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

    currentOps.push(...bundle.ops);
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
          b.batchPayloadDigest ?? sha256Utf8Sync(canonicalJson(b.batchPayload)),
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

  const verifiedBackupProof = isStagingBackupProofValidForPlan({
    backupProof: params.backupProof,
    snapshot: params.snapshot,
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

function computePlanApprovalSignatureDigest(params: {
  readonly approvalId: string;
  readonly promotionRunId: string;
  readonly planDigest: string;
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly batchPayloadDigests: readonly {
    readonly batchIndex: number;
    readonly batchId: string;
    readonly batchPayloadDigest: string;
  }[];
  readonly rowWorkingDigests: Readonly<Record<string, string>>;
  readonly backupDigest: string | null;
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
 * Creates an explicit immutable `StagingPromotionPlanApproval` bound to the exact
 * `planDigest`, batch payload digests, row working digests, collection state,
 * canonical library snapshot, and optional verified backup proof (SYN-F02 / SYN-F03).
 */
export function approveStagingPromotionPlan(params: {
  readonly plan: StagingPromotionPlan;
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly backupProof?: PreCommitBackupProof | null;
  readonly preCommitBackupAcknowledged?: boolean;
  readonly nowIso?: string;
}): StagingPromotionPlanApproval {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const rowById = new Map(params.collection.rows.map((r) => [r.rowId, r]));
  const rowWorkingDigests: Record<string, string> = {};
  for (const b of params.plan.batches) {
    for (const rowId of b.rowIds) {
      const row = rowById.get(rowId);
      if (row) {
        rowWorkingDigests[rowId] = computeStagedRowWorkingDigestSync(row);
      }
    }
  }
  const batchPayloadDigests = params.plan.batches.map((b) => ({
    batchIndex: b.batchIndex,
    batchId: b.batchId,
    batchPayloadDigest:
      b.batchPayloadDigest ?? sha256Utf8Sync(canonicalJson(b.batchPayload)),
  }));
  const resolvedProof = params.backupProof ?? params.plan.backupProof ?? null;
  const verifiedBackup = isStagingBackupProofValidForPlan({
    backupProof: resolvedProof,
    snapshot: params.snapshot,
  })
    ? resolvedProof
    : null;
  const approvalId = createStagingId('stgapp');
  const core = {
    approvalId,
    promotionRunId: params.plan.promotionRunId,
    planDigest: params.plan.planDigest,
    collectionId: params.plan.collectionId,
    collectionGeneration: params.plan.collectionGeneration,
    collectionRevision: params.plan.collectionRevision,
    collectionContentDigest: params.plan.collectionContentDigest,
    libraryGeneration: params.plan.libraryGeneration,
    baseLibraryRevision: params.plan.baseLibraryRevision,
    batchPayloadDigests,
    rowWorkingDigests,
    backupDigest: verifiedBackup?.backupDigest ?? null,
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
  readonly requireVerifiedBackupProof?: boolean;
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const { approval, plan, collection, snapshot, pendingBatches } = params;
  if (!approval || approval.kind !== 'staging-promotion-plan-approval-v1') {
    return {
      ok: false,
      reason: 'Missing or invalid StagingPromotionPlanApproval token.',
    };
  }
  const expectedSig = computePlanApprovalSignatureDigest({
    approvalId: approval.approvalId,
    promotionRunId: approval.promotionRunId,
    planDigest: approval.planDigest,
    collectionId: approval.collectionId,
    collectionGeneration: approval.collectionGeneration,
    collectionRevision: approval.collectionRevision,
    collectionContentDigest: approval.collectionContentDigest,
    libraryGeneration: approval.libraryGeneration,
    baseLibraryRevision: approval.baseLibraryRevision,
    batchPayloadDigests: approval.batchPayloadDigests,
    rowWorkingDigests: approval.rowWorkingDigests,
    backupDigest: approval.backupDigest,
    preCommitBackupAcknowledged: approval.preCommitBackupAcknowledged,
    approvedAtIso: approval.approvedAtIso,
  });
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
    const actualPayloadDigest = sha256Utf8Sync(canonicalJson(b.batchPayload));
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
  }
  return { ok: true };
}

function verifyBatchInCanonicalSnapshot(params: {
  readonly batchId: string;
  readonly expectedOps: readonly { readonly opId: string; readonly kind?: string }[];
  readonly expectedPayloadDigest?: string;
  readonly snapshot: LibrarySnapshot;
}):
  | {
      readonly verified: true;
      readonly committedRevision: number;
      readonly committedAtIso: string;
    }
  | { readonly verified: false } {
  if (params.expectedOps.length === 0) {
    return { verified: false };
  }
  const canonicalBatch = params.snapshot.batches.find(
    (b) =>
      b.generation === params.snapshot.libraryGeneration &&
      b.batchId === params.batchId,
  );
  if (!canonicalBatch) {
    return { verified: false };
  }
  const auditForBatch = new Map<
    string,
    {
      readonly opId: string;
      readonly kind: string;
      readonly appliedRevision: number;
      readonly approvedAt: string;
    }
  >();
  for (const entry of params.snapshot.audit) {
    if (entry.batchId === params.batchId) {
      auditForBatch.set(entry.opId, entry);
    }
  }
  if (auditForBatch.size === 0) {
    return { verified: false };
  }
  let committedAtIso = new Date().toISOString();
  for (let i = 0; i < params.expectedOps.length; i += 1) {
    const exp = params.expectedOps[i]!;
    const a = auditForBatch.get(exp.opId);
    if (!a) return { verified: false };
    if (exp.kind && a.kind !== exp.kind) return { verified: false };
    if (a.appliedRevision !== canonicalBatch.appliedRevision) {
      return { verified: false };
    }
    if (i === 0 && a.approvedAt) {
      committedAtIso = a.approvedAt;
    }
  }
  return {
    verified: true,
    committedRevision: canonicalBatch.appliedRevision,
    committedAtIso,
  };
}

/**
 * Deterministic cross-store reconciliation:
 * Inspects existing staging `promotionReceipts` AND canonical `snapshot.batches` +
 * `snapshot.audit` (`batchId` + complete `opId` & `kind` membership in `libraryGeneration`)
 * BEFORE submitting or retrying any batch (SYN-F01).
 * Never treats an unverified receipt or a foreign batch ID / partial audit match as committed.
 */
export function reconcileStagingPromotionWithCanonicalSnapshot(params: {
  readonly collection: StagingCollectionRecord;
  readonly plan: StagingPromotionPlan;
  readonly snapshot: LibrarySnapshot;
}): StagingPromotionReconciliationCheck {
  const existingReceiptsByBatchId = new Map(
    (params.collection.promotionReceipts ?? []).map((r) => [r.batchId, r]),
  );

  const alreadyReceiptedBatchIds: string[] = [];
  const recoveredReceipts: Array<{
    readonly batchPlan: StagingPromotionBatchPlan;
    readonly receipt: StagingPromotionBatchReceipt;
  }> = [];
  const pendingBatches: StagingPromotionBatchPlan[] = [];

  for (const b of params.plan.batches) {
    if (b.batchPayload.libraryGeneration !== params.snapshot.libraryGeneration) {
      pendingBatches.push(b);
      continue;
    }

    const expectedOps = b.batchPayload.ops.map((o) => ({
      opId: o.opId,
      kind: o.kind,
    }));
    const canonicalVerification = verifyBatchInCanonicalSnapshot({
      batchId: b.batchId,
      expectedOps,
      expectedPayloadDigest: b.batchPayloadDigest,
      snapshot: params.snapshot,
    });

    const existingReceipt = existingReceiptsByBatchId.get(b.batchId);
    if (
      existingReceipt &&
      existingReceipt.committedLibraryGeneration === params.snapshot.libraryGeneration &&
      canonicalVerification.verified
    ) {
      alreadyReceiptedBatchIds.push(b.batchId);
      continue;
    }

    if (canonicalVerification.verified) {
      const batchPayloadDigest =
        b.batchPayloadDigest ?? sha256Utf8Sync(canonicalJson(b.batchPayload));
      recoveredReceipts.push({
        batchPlan: b,
        receipt: {
          promotionRunId: params.plan.promotionRunId,
          batchId: b.batchId,
          batchIndex: b.batchIndex,
          batchPayloadDigest,
          opIds: b.batchPayload.ops.map((o) => o.opId),
          promotedRowIds: b.rowIds,
          createdConceptIds: b.createdConceptIds,
          updatedConceptIds: b.updatedConceptIds,
          committedLibraryGeneration: params.snapshot.libraryGeneration,
          committedLibraryRevision: canonicalVerification.committedRevision,
          committedAtIso: canonicalVerification.committedAtIso,
          recoveredFromCanonicalAudit: true,
        },
      });
    } else {
      pendingBatches.push(b);
    }
  }

  return {
    alreadyReceiptedBatchIds,
    recoveredReceipts,
    pendingBatches,
  };
}

/**
 * Reconstructs any missing `StagingPromotionBatchReceipt` and per-row `promotionStatus`
 * (`promoted-new` / `promoted-enriched`) and `promotedConceptId` after reload from a
 * pre-commit `pendingPromotionManifest` persisted on `StagingCollectionRecord` (SYN-F01).
 */
export async function recoverPendingPromotionManifestFromSnapshot(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
}): Promise<{
  readonly collection: StagingCollectionRecord;
  readonly recoveredReceipts: readonly StagingPromotionBatchReceipt[];
}> {
  const manifest = params.collection.pendingPromotionManifest;
  if (
    !manifest ||
    manifest.collectionGeneration !== params.collection.collectionGeneration ||
    manifest.libraryGeneration !== params.snapshot.libraryGeneration
  ) {
    return { collection: params.collection, recoveredReceipts: [] };
  }

  let workingCollection = params.collection;
  const recoveredReceipts: StagingPromotionBatchReceipt[] = [];
  const existingReceiptIds = new Set(
    (workingCollection.promotionReceipts ?? []).map((r) => r.batchId),
  );

  for (const batchSpec of manifest.batches) {
    if (existingReceiptIds.has(batchSpec.batchId)) continue;
    const verification = verifyBatchInCanonicalSnapshot({
      batchId: batchSpec.batchId,
      expectedOps: batchSpec.opIds.map((opId) => ({ opId })),
      expectedPayloadDigest: batchSpec.batchPayloadDigest,
      snapshot: params.snapshot,
    });
    if (!verification.verified) continue;

    const receipt: StagingPromotionBatchReceipt = {
      promotionRunId: manifest.promotionRunId,
      batchId: batchSpec.batchId,
      batchIndex: batchSpec.batchIndex,
      batchPayloadDigest: batchSpec.batchPayloadDigest,
      opIds: batchSpec.opIds,
      promotedRowIds: batchSpec.promotedRowIds,
      createdConceptIds: batchSpec.createdConceptIds,
      updatedConceptIds: batchSpec.updatedConceptIds,
      committedLibraryGeneration: params.snapshot.libraryGeneration,
      committedLibraryRevision: verification.committedRevision,
      committedAtIso: verification.committedAtIso,
      recoveredFromCanonicalAudit: true,
    };

    const rowOutcomesMap = new Map(
      batchSpec.rowOutcomes.map((ro) => [
        ro.rowId,
        { status: ro.status, conceptId: ro.conceptId },
      ]),
    );
    workingCollection = await recordStagingPromotionBatchReceiptOnCollection({
      collection: workingCollection,
      receipt,
      rowOutcomes: rowOutcomesMap,
      nowIso: verification.committedAtIso,
    });
    recoveredReceipts.push(receipt);
  }

  return {
    collection: workingCollection,
    recoveredReceipts,
  };
}

/**
 * Executes a `StagingPromotionPlan` through the authoritative canonical gateway
 * (`proposeChange` -> `approveChange` -> `applyChange`), requiring an explicit
 * verified `planApproval` or `confirmBatchApproval`, blocking unexpected external
 * canonical drift between batches, and updating staging batch receipts sequentially
 * via `persistCollectionUpdate` so partial failures preserve earlier batches and
 * crash recovery can resume deterministically without duplicate canonical writes.
 */
export async function executeStagingPromotionPlan(params: {
  readonly repo: LibraryRepository;
  readonly plan: StagingPromotionPlan;
  readonly collection: StagingCollectionRecord;
  readonly persistCollectionUpdate: (
    nextCollection: StagingCollectionRecord,
    expectedRevision: number,
  ) => Promise<
    | { readonly ok: true; readonly collection: StagingCollectionRecord }
    | { readonly ok: false; readonly errorMessage: string }
  >;
  readonly persistPendingManifest?: (
    nextCollection: StagingCollectionRecord,
    expectedRevision: number,
  ) => Promise<
    | { readonly ok: true; readonly collection: StagingCollectionRecord }
    | { readonly ok: false; readonly errorMessage: string }
  >;
  readonly getLatestSnapshot?: () => Promise<LibrarySnapshot>;
  readonly planApproval?: StagingPromotionPlanApproval | null;
  readonly requireVerifiedBackupProof?: boolean;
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
  let latestSnapshot = await fetchSnapshot();
  let workingCollection = params.collection;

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
  });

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

  if (params.planApproval) {
    const approvalCheck = verifyStagingPromotionPlanApproval({
      approval: params.planApproval,
      plan: params.plan,
      collection: workingCollection,
      snapshot: latestSnapshot,
      pendingBatches: reconciliation.pendingBatches,
      requireVerifiedBackupProof: params.requireVerifiedBackupProof,
    });
    if (!approvalCheck.ok) {
      return {
        status: 'stale-blocked',
        committedReceipts: [],
        recoveredReceipts: [],
        updatedCollection: workingCollection,
        latestSnapshot,
        errorMessage: approvalCheck.reason,
      };
    }
  } else if (params.requireVerifiedBackupProof && !params.plan.backupProofAvailable) {
    return {
      status: 'stale-blocked',
      committedReceipts: [],
      recoveredReceipts: [],
      updatedCollection: workingCollection,
      latestSnapshot,
      errorMessage:
        'A verified pre-commit portable backup offer is required before executing promotion.',
    };
  }

  const recoveredReceipts: StagingPromotionBatchReceipt[] = [];
  for (const rec of reconciliation.recoveredReceipts) {
    const outcomesMap = new Map(Object.entries(rec.batchPlan.rowOutcomes));
    const nextCol = await recordStagingPromotionBatchReceiptOnCollection({
      collection: workingCollection,
      receipt: rec.receipt,
      rowOutcomes: outcomesMap,
      nowIso: rec.receipt.committedAtIso,
    });
    const saved = await params.persistCollectionUpdate(
      nextCol,
      workingCollection.collectionRevision,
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

  // Persist or attach pendingPromotionManifest before committing canonical batches (SYN-F01)
  const manifestSpecs: StagingPendingPromotionBatchSpec[] =
    reconciliation.pendingBatches.map((b) => ({
      batchId: b.batchId,
      batchIndex: b.batchIndex,
      batchPayloadDigest:
        b.batchPayloadDigest ?? sha256Utf8Sync(canonicalJson(b.batchPayload)),
      opIds: b.batchPayload.ops.map((o) => o.opId),
      promotedRowIds: b.rowIds,
      createdConceptIds: b.createdConceptIds,
      updatedConceptIds: b.updatedConceptIds,
      rowOutcomes: Object.entries(b.rowOutcomes).map(([rowId, ro]) => ({
        rowId,
        status: ro.status,
        conceptId: ro.conceptId,
      })),
    }));
  const pendingManifest: StagingPendingPromotionManifest = {
    promotionRunId: params.plan.promotionRunId,
    planDigest: params.plan.planDigest,
    collectionGeneration: workingCollection.collectionGeneration,
    libraryGeneration: params.plan.libraryGeneration,
    createdAtIso: new Date().toISOString(),
    batches: manifestSpecs,
  };

  if (params.persistPendingManifest) {
    const manifestCol = await attachPendingPromotionManifestToCollection({
      collection: workingCollection,
      manifest: pendingManifest,
    });
    const manifestSaved = await params.persistPendingManifest(
      manifestCol,
      workingCollection.collectionRevision,
    );
    if (!manifestSaved.ok) {
      return {
        status: 'stale-blocked',
        committedReceipts: [],
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        errorMessage: `Failed persisting pre-commit promotion manifest: ${manifestSaved.errorMessage}`,
      };
    }
    workingCollection = manifestSaved.collection;
  } else {
    workingCollection = {
      ...workingCollection,
      pendingPromotionManifest: pendingManifest,
    };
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

  for (const batchPlan of reconciliation.pendingBatches) {
    latestSnapshot = await fetchSnapshot();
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
        status: committedReceipts.length > 0 || recoveredReceipts.length > 0
          ? 'partial-failed'
          : 'stale-blocked',
        committedReceipts,
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        failedBatchId: batchPlan.batchId,
        errorMessage: reconciledBatch.reason,
      };
    }

    let proposal: ProposedChange;
    try {
      proposal = await proposeChange(latestSnapshot, reconciledBatch.payload, {
        enforceCrossConceptCreateCollision: true,
      });
    } catch (err) {
      return {
        status: committedReceipts.length > 0 || recoveredReceipts.length > 0
          ? 'partial-failed'
          : 'stale-blocked',
        committedReceipts,
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        failedBatchId: batchPlan.batchId,
        errorMessage: err instanceof Error ? err.message : 'Unable to prepare canonical proposal.',
      };
    }

    const approval = params.confirmBatchApproval
      ? await params.confirmBatchApproval({ batchPlan, proposal })
      : params.planApproval
        ? approveChange(proposal)
        : null;
    if (!approval || approval.digest !== proposal.digest) {
      return {
        status: committedReceipts.length > 0 || recoveredReceipts.length > 0
          ? 'partial-failed'
          : 'stale-blocked',
        committedReceipts,
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        failedBatchId: batchPlan.batchId,
        errorMessage: 'Canonical batch approval was declined, cancelled, or did not match proposal digest.',
      };
    }

    const applyResult = await applyChange(params.repo, proposal, approval);
    if (applyResult.status !== 'applied') {
      return {
        status: committedReceipts.length > 0 || recoveredReceipts.length > 0
          ? 'partial-failed'
          : 'stale-blocked',
        committedReceipts,
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        failedBatchId: batchPlan.batchId,
        errorMessage:
          applyResult.status === 'replay'
            ? `Canonical batch ${batchPlan.batchId} was already replayed at revision ${applyResult.revision}.`
            : applyResult.reason || `Canonical commit returned status "${applyResult.status}".`,
      };
    }

    expectedLibraryRevision = applyResult.revision;
    for (const op of reconciledBatch.payload.ops) {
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
    const batchPayloadDigest =
      batchPlan.batchPayloadDigest ?? sha256Utf8Sync(canonicalJson(batchPlan.batchPayload));
    const receipt: StagingPromotionBatchReceipt = {
      promotionRunId: params.plan.promotionRunId,
      batchId: batchPlan.batchId,
      batchIndex: batchPlan.batchIndex,
      batchPayloadDigest,
      opIds: reconciledBatch.payload.ops.map((o) => o.opId),
      promotedRowIds: batchPlan.rowIds,
      createdConceptIds: batchPlan.createdConceptIds,
      updatedConceptIds: batchPlan.updatedConceptIds,
      committedLibraryGeneration: latestSnapshot.libraryGeneration,
      committedLibraryRevision: applyResult.revision,
      committedAtIso: nowIso,
    };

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
        status: 'partial-failed',
        committedReceipts,
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        failedBatchId: batchPlan.batchId,
        errorMessage: `Canonical batch ${batchPlan.batchId} committed at revision ${applyResult.revision}, but saving the staging receipt failed (${saved.errorMessage}). Re-run reconciliation to attach the recovered receipt without duplicating canonical writes.`,
      };
    }
    workingCollection = saved.collection;
    params.onBatchProgress?.({
      completedBatches:
        reconciliation.alreadyReceiptedBatchIds.length +
        recoveredReceipts.length +
        committedReceipts.length,
      totalBatches,
      lastCommittedRevision: applyResult.revision,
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
