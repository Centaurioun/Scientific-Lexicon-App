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
  createStagingId,
  getPrimaryDisplaySurface,
  recordStagingPromotionBatchReceiptOnCollection,
  sha256Utf8Sync,
  type StagedCollectionRow,
  type StagedReconciliationDecisionKind,
  type StagingCollectionRecord,
  type StagingFieldValues,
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
      if (fp.humanDecision === 'reject' || fp.humanDecision === 'defer') {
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
  readonly snapshot: LibrarySnapshot;
}): FiveLayerRowInspectorView {
  const { row, reconciliation, snapshot } = params;
  const evaluation = params.evaluation ?? null;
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
  readonly sourceReceipt?: StagingSourceReceipt;
  readonly row: StagedCollectionRow;
  readonly reviewedAction: 'create-new-concept' | 'link-existing-concept';
  readonly targetConceptId?: string;
}): StructuredProvenanceRef {
  return {
    origin: 'staged-import',
    importFormat: params.sourceReceipt?.delimiter === '\t' ? 'tsv' : 'csv',
    fileDigest:
      params.sourceReceipt?.rawByteSha256 ?? sha256Utf8Sync(`missing-src:${params.row.sourceId}`),
    mappingDigest:
      params.sourceReceipt?.mappingDigest ?? sha256Utf8Sync('default-staging-mapping'),
    rowIndex: params.row.rowNumber,
    rowId: params.row.rowId,
    reviewedAction: params.reviewedAction,
    ...(params.targetConceptId ? { targetConceptId: params.targetConceptId } : {}),
    sourceLabel: (params.sourceReceipt?.sourceName ?? params.row.sourceName).slice(0, 512),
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
  readonly hasBackupProof?: boolean;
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

    const evaluation = params.evaluationsByRowIdRAM?.get(row.rowId) ?? null;
    const inspector = projectRowToFiveLayerInspector({
      row,
      reconciliation: rec,
      evaluation,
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
    const opIdsDigest = sha256Utf8Sync(currentOps.map((o) => o.opId).join('|')).slice(0, 12);
    const batchId = `stg-batch-${params.collection.collectionId.slice(0, 10)}-r${params.collection.collectionRevision}-b${batchIndex}-${opIdsDigest}`;
    const batchPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: params.snapshot.libraryGeneration,
      batchId,
      baseLibraryRevision: params.snapshot.libraryRevision + (batchIndex - 1),
      ops: currentOps,
    };
    batches.push({
      batchIndex,
      batchId,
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
    JSON.stringify({
      collectionId: params.collection.collectionId,
      collectionGeneration: params.collection.collectionGeneration,
      collectionRevision: params.collection.collectionRevision,
      collectionContentDigest: params.collection.contentDigest,
      libraryGeneration: params.snapshot.libraryGeneration,
      baseLibraryRevision: params.snapshot.libraryRevision,
      batches: batches.map((b) => ({
        batchId: b.batchId,
        opIds: b.batchPayload.ops.map((o) => o.opId),
      })),
    }),
  );

  return {
    promotionRunId,
    planDigest,
    collectionId: params.collection.collectionId,
    collectionGeneration: params.collection.collectionGeneration,
    collectionRevision: params.collection.collectionRevision,
    collectionContentDigest: params.collection.contentDigest,
    libraryGeneration: params.snapshot.libraryGeneration,
    baseLibraryRevision: params.snapshot.libraryRevision,
    backupProofAvailable: Boolean(params.hasBackupProof),
    existingBackupCount: params.hasBackupProof ? 1 : 0,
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

/**
 * Deterministic cross-store reconciliation:
 * Inspects existing staging `promotionReceipts` AND canonical `snapshot.batches` +
 * `snapshot.audit` (`opId` / `batchId`) BEFORE submitting or retrying any batch.
 * If a canonical batch was committed just before a crash/interruption before its
 * staging receipt was persisted, recovers that receipt without duplicating canonical ops!
 */
export function reconcileStagingPromotionWithCanonicalSnapshot(params: {
  readonly collection: StagingCollectionRecord;
  readonly plan: StagingPromotionPlan;
  readonly snapshot: LibrarySnapshot;
}): StagingPromotionReconciliationCheck {
  const existingReceiptBatchIds = new Set(
    (params.collection.promotionReceipts ?? []).map((r) => r.batchId),
  );
  const canonicalBatchById = new Map(
    params.snapshot.batches.map((b) => [b.batchId, b]),
  );
  const auditByOpId = new Map(
    params.snapshot.audit.map((a) => [a.opId, a]),
  );

  const alreadyReceiptedBatchIds: string[] = [];
  const recoveredReceipts: Array<{
    readonly batchPlan: StagingPromotionBatchPlan;
    readonly receipt: StagingPromotionBatchReceipt;
  }> = [];
  const pendingBatches: StagingPromotionBatchPlan[] = [];

  for (const b of params.plan.batches) {
    if (existingReceiptBatchIds.has(b.batchId)) {
      alreadyReceiptedBatchIds.push(b.batchId);
      continue;
    }

    const opIds = b.batchPayload.ops.map((o) => o.opId);
    const matchingBatchRec = canonicalBatchById.get(b.batchId);
    const matchedAudits = opIds
      .map((opId) => auditByOpId.get(opId))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));

    const allOpsPresentInAudit =
      opIds.length > 0 && matchedAudits.length === opIds.length;

    if (matchingBatchRec || allOpsPresentInAudit) {
      const committedRevision =
        matchingBatchRec?.appliedRevision ??
        matchedAudits[0]?.appliedRevision ??
        params.snapshot.libraryRevision;
      const committedAtIso =
        matchedAudits[0]?.approvedAt ?? new Date().toISOString();

      recoveredReceipts.push({
        batchPlan: b,
        receipt: {
          promotionRunId: params.plan.promotionRunId,
          batchId: b.batchId,
          batchIndex: b.batchIndex,
          opIds,
          promotedRowIds: b.rowIds,
          createdConceptIds: b.createdConceptIds,
          updatedConceptIds: b.updatedConceptIds,
          committedLibraryGeneration: params.snapshot.libraryGeneration,
          committedLibraryRevision: committedRevision,
          committedAtIso,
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
 * Executes a `StagingPromotionPlan` through the authoritative canonical gateway
 * (`proposeChange` -> `approveChange` -> `applyChange`), updating staging batch receipts
 * sequentially via `persistCollectionUpdate` so partial failures preserve earlier batches
 * and crash recovery can resume deterministically without duplicate canonical writes.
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
  readonly getLatestSnapshot?: () => Promise<LibrarySnapshot>;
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

  if (
    workingCollection.collectionGeneration !== params.plan.collectionGeneration ||
    workingCollection.collectionRevision !== params.plan.collectionRevision ||
    workingCollection.contentDigest !== params.plan.collectionContentDigest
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

  const reconciliation = reconcileStagingPromotionWithCanonicalSnapshot({
    collection: workingCollection,
    plan: params.plan,
    snapshot: latestSnapshot,
  });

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

  const committedReceipts: StagingPromotionBatchReceipt[] = [];
  const totalBatches = params.plan.batches.length;

  for (const batchPlan of reconciliation.pendingBatches) {
    latestSnapshot = await fetchSnapshot();
    const reconciledBatch = reconcileSharedReviewBatchAgainstSnapshot(
      batchPlan.batchPayload,
      latestSnapshot,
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
      : approveChange(proposal);
    if (!approval) {
      return {
        status: committedReceipts.length > 0 || recoveredReceipts.length > 0
          ? 'partial-failed'
          : 'stale-blocked',
        committedReceipts,
        recoveredReceipts,
        updatedCollection: workingCollection,
        latestSnapshot,
        failedBatchId: batchPlan.batchId,
        errorMessage: 'Canonical batch approval was declined or cancelled.',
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

    latestSnapshot = await fetchSnapshot();
    const nowIso = new Date().toISOString();
    const receipt: StagingPromotionBatchReceipt = {
      promotionRunId: params.plan.promotionRunId,
      batchId: batchPlan.batchId,
      batchIndex: batchPlan.batchIndex,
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
