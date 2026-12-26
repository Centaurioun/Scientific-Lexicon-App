import {
  reconcileStagingCollection,
  type StagingCollectionReconciliationReport,
} from '../staging-reconciliation';
import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
} from '@/domain/canonical-audit-ownership';
import {
  canonicalJson,
  MAX_CHANGE_OPS_PER_BATCH,
  type ChangeOp,
  type ChangePayload,
} from '@/domain/changes';
import {
  computeConservativeDuplicateKey,
  createHomonymOverrideDecisionOp,
  evaluateCandidateDuplicatePreflight,
} from '@/domain/duplicate-policy';
import type { PreCommitBackupProof } from '@/domain/review-guard';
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
} from '@/domain/schema';
import type {
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import {
  createStagingId,
  getPrimaryDisplaySurface,
  sha256Utf8Sync,
  type StagingCollectionRecord,
  type StagingExpectedCanonicalOpSpec,
  type StagingPromotionFieldAttributionEntry,
  type StagingRowPromotionStatus,
} from '@/domain/staging-collections';
import { isStagingBackupProofValidForPlan } from './approval';
import {
  PROMOTION_CREATE_DECISIONS,
  PROMOTION_ENRICH_DECISIONS,
  PROMOTION_SKIP_DUPLICATE_DECISIONS,
  type StagingPromotionBatchPlan,
  type StagingPromotionExcludedRow,
  type StagingPromotionPlan,
  type StagingPromotionPreviewRow,
} from './contracts';
import { deriveExpectedCreateExprSpecs } from './expression-spec';
import {
  buildStagedImportProvenanceRef,
  computeStagingEvaluationCompositeKey,
  hasValidStagingSourceProvenance,
  inferRowLang,
  isStagingRowEvaluationFresh,
  projectRowToFiveLayerInspector,
  resolveHumanSelectedFieldValue,
  toLangUse,
} from './row-selection';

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
  readonly fieldAttributions: readonly StagingPromotionFieldAttributionEntry[];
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

function buildWorkingConceptTrackers(
  snapshot: LibrarySnapshot,
): Map<string, WorkingConceptTracker> {
  const workingConcepts = new Map<string, WorkingConceptTracker>();
  const exprsByConcept = new Map<
    string,
    Array<{ id: string; text: string; language: LanguageUse; protectedFlag: boolean }>
  >();
  for (const e of snapshot.expressions) {
    if (e.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(e.conceptId) ?? [];
    list.push({
      id: e.id,
      text: e.text,
      language: e.language,
      protectedFlag: isExpressionProtected(e, snapshot.assertions),
    });
    exprsByConcept.set(e.conceptId, list);
  }
  for (const c of snapshot.concepts) {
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
  return workingConcepts;
}

function partitionRowBundlesIntoBatches(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly rowBundles: readonly PlannedRowOpBundle[];
  readonly excludedRows: StagingPromotionExcludedRow[];
}): StagingPromotionBatchPlan[] {
  const { rowBundles, excludedRows } = params;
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
  let currentFieldAttributions: StagingPromotionFieldAttributionEntry[] = [];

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
      ...(currentFieldAttributions.length > 0
        ? { fieldAttributions: currentFieldAttributions }
        : {}),
    });
    currentOps = [];
    currentOpAttribution = new Map();
    currentRowIds = [];
    currentRowOutcomes = {};
    currentCreatedIds = new Set<string>();
    currentUpdatedIds = new Set<string>();
    currentFieldAttributions = [];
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
    if (bundle.fieldAttributions.length > 0) {
      currentFieldAttributions.push(...bundle.fieldAttributions);
    }
  }
  flushBatch();
  return batches;
}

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

  const workingConcepts = buildWorkingConceptTrackers(params.snapshot);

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

      const exprSpecs = deriveExpectedCreateExprSpecs({
        rowWorkingValues: row.workingValues,
        enExpression: finalSel.enExpression,
        trExpression: finalSel.trExpression,
        abbreviation: finalSel.abbreviation,
      });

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
      const secondaryOpIdByFieldKind = new Map<ReviewFieldKind, string>();
      for (let i = 1; i < exprSpecs.length; i += 1) {
        const sec = exprSpecs[i]!;
        const secExprId = `stg-e${i}-${sha256Utf8Sync(`${conceptId}:${i}:${sec.fieldKind}`).slice(0, 14)}`;
        const secOpId = `op-ae-${sha256Utf8Sync(secExprId).slice(0, 14)}`;
        secondaryOpIdByFieldKind.set(sec.fieldKind, secOpId);
        ops.push({
          kind: 'addExpression',
          opId: secOpId,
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

      const createConceptOpId = ops[0]!.opId;
      const rowFieldAttributions: StagingPromotionFieldAttributionEntry[] = [];
      const pushFieldAttribution = (fieldKind: ReviewFieldKind, opId: string) => {
        const meta = finalSel.fieldOrigins?.[fieldKind];
        if (!meta?.fieldOrigin) return;
        rowFieldAttributions.push({
          rowId: row.rowId,
          targetConceptId: conceptId,
          fieldKind,
          fieldOrigin: meta.fieldOrigin,
          opId,
          ...(meta.attributionKind ? { attributionKind: meta.attributionKind } : {}),
          ...(meta.providerId ? { providerId: meta.providerId } : {}),
          ...(meta.modelId ? { modelId: meta.modelId } : {}),
          ...(meta.proposalId ? { proposalId: meta.proposalId } : {}),
        });
      };
      for (let i = 0; i < exprSpecs.length; i += 1) {
        const spec = exprSpecs[i]!;
        const opId =
          i === 0
            ? createConceptOpId
            : (secondaryOpIdByFieldKind.get(spec.fieldKind) ?? createConceptOpId);
        pushFieldAttribution(spec.fieldKind, opId);
      }
      if (subjClean) pushFieldAttribution('subject-field', createConceptOpId);
      if (defClean) pushFieldAttribution('definition', createConceptOpId);

      createdSurfaceKeysInPlan.add(intraKey);
      createConceptRowCount += 1;
      rowBundles.push({
        rowId: row.rowId,
        ops,
        promotionStatus: 'promoted-new',
        targetConceptId: conceptId,
        isCreate: true,
        touchedExistingConceptId: null,
        fieldAttributions: rowFieldAttributions,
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

      const enrichOpIdByFieldKind = new Map<ReviewFieldKind, string>();
      for (let idx = 0; idx < exprAdds.length; idx += 1) {
        const item = exprAdds[idx]!;
        const exprId = `stg-add-${sha256Utf8Sync(`${targetId}:${row.rowId}:${item.fieldKind}`).slice(0, 14)}`;
        const addExprOpId = `op-ae-${sha256Utf8Sync(exprId).slice(0, 14)}`;
        enrichOpIdByFieldKind.set(item.fieldKind, addExprOpId);
        const langUse = toLangUse(item.lang);
        ops.push({
          kind: 'addExpression',
          opId: addExprOpId,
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
        const updateMetaOpId = `op-um-${sha256Utf8Sync(`${targetId}:${row.rowId}`).slice(0, 14)}`;
        if (needsSubj) enrichOpIdByFieldKind.set('subject-field', updateMetaOpId);
        if (needsDef) enrichOpIdByFieldKind.set('definition', updateMetaOpId);
        ops.push({
          kind: 'updateConceptMetadata',
          opId: updateMetaOpId,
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

      const rowFieldAttributions: StagingPromotionFieldAttributionEntry[] = [];
      const pushEnrichAttribution = (fieldKind: ReviewFieldKind) => {
        const meta = finalSel.fieldOrigins?.[fieldKind];
        const opId = enrichOpIdByFieldKind.get(fieldKind);
        if (!meta?.fieldOrigin || !opId) return;
        rowFieldAttributions.push({
          rowId: row.rowId,
          targetConceptId: targetId,
          fieldKind,
          fieldOrigin: meta.fieldOrigin,
          opId,
          ...(meta.attributionKind ? { attributionKind: meta.attributionKind } : {}),
          ...(meta.providerId ? { providerId: meta.providerId } : {}),
          ...(meta.modelId ? { modelId: meta.modelId } : {}),
          ...(meta.proposalId ? { proposalId: meta.proposalId } : {}),
        });
      };
      for (const item of exprAdds) {
        pushEnrichAttribution(item.fieldKind);
      }
      if (needsSubj) pushEnrichAttribution('subject-field');
      if (needsDef) pushEnrichAttribution('definition');

      enrichConceptRowCount += 1;
      rowBundles.push({
        rowId: row.rowId,
        ops,
        promotionStatus: 'promoted-enriched',
        targetConceptId: targetId,
        isCreate: false,
        touchedExistingConceptId: targetId,
        fieldAttributions: rowFieldAttributions,
      });
    }
  }


  const batches = partitionRowBundlesIntoBatches({
    collection: params.collection,
    snapshot: params.snapshot,
    rowBundles,
    excludedRows,
  });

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

