import { describe, expect, it } from 'vitest';
import {
  createAssertionRecord,
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import { stageBoundedGeneralSyntheticDelimitedInput } from '@/domain/general-delimited-intake';
import {
  appendMappedSourceToCollection,
  computeStagedRowWorkingDigestSync,
  computeStagingCollectionContentDigest,
  createEmptyStagingCollection,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
  updateStagedRowReconciliationDecision,
  type StagingCollectionRecord,
} from '@/domain/staging-collections';
import { reconcileStagingCollection } from '@/application/staging-reconciliation';
import {
  approveStagingPromotionPlan,
  buildStagingPromotionPlan,
  computeStagingEvaluationCompositeKey,
  createStagingPromotionBackupOffer,
  verifyStagingPromotionPlanApproval,
} from '@/application/staging-promotion';
import { planSharedReviewCanonicalApplication } from '@/application/shared-terminology-review';
import {
  findForbiddenStagingKeyRecursive,
  validateAndBuildAllowlistedCollection,
  validateAndBuildAllowlistedRow,
} from '@/adapters/storage/staging-collections-store';
import {
  InMemoryReviewInboxStore,
  isMetaValid,
  isPendingRowValid,
  isReceiptValid,
  validateAndBuildPersistedSavedEvaluation,
} from '@/adapters/storage/review-inbox-store';
import { projectSharedReviewInbox } from '@/application/review-inbox';
import type {
  PersistedReviewCoverageReceipt,
  ReviewInboxQueueStatus,
} from '@/domain/review-inbox-persistence';
import type {
  FieldProposal,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import type { SavedLexiconReviewTarget } from '@/application/saved-lexicon-review';
import {
  REVIEW_INBOX_MAX_DEFINITION_LENGTH,
  REVIEW_INBOX_MAX_EXPRESSION_LENGTH,
  REVIEW_INBOX_SCHEMA_VERSION,
} from '@/domain/review-inbox-persistence';

const FIXED_NOW_ISO = '2026-12-09T12:00:00.000Z';
const FIXED_EXPIRES_ISO = '2027-01-08T12:00:00.000Z';

function makeBaseSnapshot(): LibrarySnapshot {
  const base = createEmptySnapshot();
  const enLang = { kind: 'language', tag: 'en' } as const;
  const cAlpha = createConceptRecord({
    id: 'concept-alpha',
    revision: 2,
    labels: [{ language: enLang, text: 'Alpha Label' }],
    subjectFields: ['Oncology'],
    definitions: [
      {
        id: 'def-alpha-existing',
        language: enLang,
        text: 'Existing oncology definition.',
        evidenceIds: [],
      },
    ],
    notes: 'Preserve existing notes verbatim.',
    domainProfileIds: [],
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const cBeta = createConceptRecord({
    id: 'concept-beta',
    revision: 1,
    labels: [],
    subjectFields: ['Immunology'],
    definitions: [],
    notes: '',
    domainProfileIds: [],
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const eAlpha = createExpressionRecord({
    id: 'expr-alpha-en',
    conceptId: cAlpha.id,
    revision: 1,
    text: 'p53',
    language: enLang,
    role: 'preferred',
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const eBeta = createExpressionRecord({
    id: 'expr-beta-en',
    conceptId: cBeta.id,
    revision: 1,
    text: 'CD4+',
    language: enLang,
    role: 'preferred',
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const aAlpha = createAssertionRecord({
    id: 'assert-alpha-p53',
    expressionId: eAlpha.id,
    value: 'p53',
    recordRevision: 1,
    assertedAt: FIXED_NOW_ISO,
  });
  const aBeta = createAssertionRecord({
    id: 'assert-beta-cd4',
    expressionId: eBeta.id,
    value: 'CD4+',
    recordRevision: 1,
    assertedAt: FIXED_NOW_ISO,
  });
  return {
    ...base,
    libraryGeneration: 'lib-gen-w1-char',
    libraryRevision: 4,
    concepts: [cAlpha, cBeta],
    expressions: [eAlpha, eBeta],
    assertions: [aAlpha, aBeta],
  };
}

function makeSavedEvaluation(
  overrides: Partial<SharedReviewTargetEvaluation> & {
    readonly targetId?: string;
    readonly sourceKind?: 'saved-lexicon' | 'discover-run' | 'staging-collection';
    readonly conceptRevision?: number;
    readonly contentDigest?: string;
    readonly fieldProposals?: readonly FieldProposal[];
  } = {},
): SharedReviewTargetEvaluation {
  const targetId = overrides.targetId ?? 'concept-alpha';
  const sourceKind = overrides.sourceKind ?? 'saved-lexicon';
  const defaultProposal: FieldProposal = {
    proposalId: `prop-${targetId}-tr`,
    targetId,
    fieldKind: 'tr-expression',
    fieldLabel: 'Turkish Expression',
    status: 'proposed',
    originalValue: null,
    proposedValue: 'p53 proteini',
    languageTag: 'tr',
    expressionRole: 'preferred',
    rationale: 'Protected scientific notation preserved.',
    hasConflict: false,
    isProtectedNotation: true,
    humanDecision: 'pending',
  };
  return {
    identity: {
      sourceKind,
      targetId,
      libraryGeneration: 'lib-gen-w1-char',
      baseLibraryRevision: 4,
      ...(sourceKind === 'saved-lexicon'
        ? { conceptRevision: overrides.conceptRevision ?? 2 }
        : {}),
      contentDigest: overrides.contentDigest ?? 'digest-alpha-v1',
    },
    displaySurface: overrides.displaySurface ?? 'p53',
    normalizedSurface: overrides.normalizedSurface ?? 'p53',
    languageTag: overrides.languageTag ?? 'en',
    occurrenceCount: 1,
    representativeOccurrenceId: `occ-${targetId}`,
    contextSnippet: 'p53 tumor suppressor pathway',
    recommendedAction: 'approve-link-existing',
    objective: overrides.objective ?? 'fill-missing',
    deepReview: false,
    providerId: 'gemini',
    modelId: 'gemini-3.5-flash',
    suitability: overrides.suitability ?? {
      targetId,
      classification: 'suitable',
      rationale: 'Valid scientific term.',
      independentOfEnrichment: true,
      humanDecision: 'pending',
    },
    fieldProposals: overrides.fieldProposals ?? [defaultProposal],
    requestedFields: ['en-expression', 'tr-expression', 'definition'],
    coveredFields: ['en-expression', 'tr-expression', 'definition'],
    uncoveredFields: [],
    isFullyFieldCovered: overrides.isFullyFieldCovered ?? true,
    hasAnyConflict: false,
    isProtected: true,
    humanTargetStatus: 'awaiting-review',
    ...(overrides.canonicalApplicationStatus !== undefined
      ? { canonicalApplicationStatus: overrides.canonicalApplicationStatus }
      : {}),
    ...(overrides.appliedLibraryRevision !== undefined
      ? { appliedLibraryRevision: overrides.appliedLibraryRevision }
      : {}),
  };
}

async function createMultiSourceCollection(): Promise<StagingCollectionRecord> {
  const empty = await createEmptyStagingCollection({
    name: 'W1 Characterization Collection',
    description: 'Deterministic characterization dataset',
    nowIso: FIXED_NOW_ISO,
  });
  const csv1 = [
    'en_term,tr_term,abbr,subject_field,definition',
    'p53,p53 proteini,TP53,Oncology,Tumor suppressor protein p53',
    'interleukin-6,interlökin-6,IL-6,Immunology,Pro-inflammatory cytokine',
    'macrophage polarization,makrofaj polarizasyonu,MP,Immunology,Phenotypic macrophage differentiation',
  ].join('\n');
  const stage1 = await stageBoundedGeneralSyntheticDelimitedInput(csv1, {
    delimiter: ',',
    sourceName: 'w1-char-batch-1.csv',
    allowGeneralSyntheticQualification: true,
  });
  const map1 = inferDefaultCollectionColumnMapping(stage1.stage.headers);
  const mapped1 = await mapDelimitedStageToCollectionRows({
    collectionId: empty.collectionId,
    rawStage: stage1.stage,
    mapping: map1,
    intakeMode: stage1.mode,
    nowIso: FIXED_NOW_ISO,
  });
  let col = await appendMappedSourceToCollection({
    collection: empty,
    sourceReceipt: mapped1.sourceReceipt,
    incomingRows: mapped1.rows,
    nowIso: FIXED_NOW_ISO,
  });

  const csv2 = [
    'en_term,tr_term,abbr,subject_field,definition',
    'cytokine storm,sitokin fırtınası,CS,Immunology,Severe hyperinflammatory syndrome',
  ].join('\n');
  const stage2 = await stageBoundedGeneralSyntheticDelimitedInput(csv2, {
    delimiter: ',',
    sourceName: 'w1-char-batch-2.csv',
    allowGeneralSyntheticQualification: true,
  });
  const map2 = inferDefaultCollectionColumnMapping(stage2.stage.headers);
  const mapped2 = await mapDelimitedStageToCollectionRows({
    collectionId: col.collectionId,
    rawStage: stage2.stage,
    mapping: map2,
    intakeMode: stage2.mode,
    nowIso: FIXED_NOW_ISO,
  });
  col = await appendMappedSourceToCollection({
    collection: col,
    sourceReceipt: mapped2.sourceReceipt,
    incomingRows: mapped2.rows,
    nowIso: FIXED_NOW_ISO,
  });
  return col;
}

describe('CS-W1-00 Independent Characterization Tests (W1 Failure Classes 1-5)', () => {
  it('1. Staging promotion planning, expression derivation, batch boundaries, and approval verification', async () => {
    const snapshot = makeBaseSnapshot();
    let collection = await createMultiSourceCollection();
    const row0 = collection.rows[0]!;
    const row1 = collection.rows[1]!;
    const row2 = collection.rows[2]!;
    const row3 = collection.rows[3]!;

    collection = await updateStagedRowReconciliationDecision({
      collection,
      rowIds: [row0.rowId],
      decision: {
        kind: 'retain-distinct-concept',
        selectedTargetConceptId: 'concept-alpha',
        selectedComplementaryFields: [],
        decisionNote: 'Distinct isoform context in synthetic characterization test.',
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: null,
        decidedAtIso: FIXED_NOW_ISO,
      },
      nowIso: FIXED_NOW_ISO,
    });
    collection = await updateStagedRowReconciliationDecision({
      collection,
      rowIds: [row1.rowId, row2.rowId, row3.rowId],
      decision: {
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'Approved new scientific concept',
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: null,
        decidedAtIso: FIXED_NOW_ISO,
      },
      nowIso: FIXED_NOW_ISO,
    });

    const report = reconcileStagingCollection({ collection, snapshot });
    const evalsByKey = new Map<string, SharedReviewTargetEvaluation>();
    for (const row of collection.rows) {
      const compKey = computeStagingEvaluationCompositeKey({
        collectionId: collection.collectionId,
        collectionGeneration: collection.collectionGeneration,
        row,
      });
      evalsByKey.set(
        compKey,
        makeSavedEvaluation({
          sourceKind: 'staging-collection',
          targetId: row.rowId,
          contentDigest: computeStagedRowWorkingDigestSync(row),
          displaySurface: row.workingValues.enExpression ?? row.rowId,
          fieldProposals: [
            {
              proposalId: `p-${row.rowId}-en`,
              targetId: row.rowId,
              fieldKind: 'en-expression',
              fieldLabel: 'EN',
              status: 'proposed',
              originalValue: row.workingValues.enExpression,
              proposedValue: row.workingValues.enExpression,
              languageTag: 'en',
              expressionRole: 'preferred',
              rationale: 'Keep EN',
              hasConflict: false,
              isProtectedNotation: false,
              humanDecision: 'accept',
            },
            {
              proposalId: `p-${row.rowId}-tr`,
              targetId: row.rowId,
              fieldKind: 'tr-expression',
              fieldLabel: 'TR',
              status: 'proposed',
              originalValue: row.workingValues.trExpression,
              proposedValue: row.workingValues.trExpression,
              languageTag: 'tr',
              expressionRole: 'preferred',
              rationale: 'Keep TR',
              hasConflict: false,
              isProtectedNotation: false,
              humanDecision: 'accept',
            },
            {
              proposalId: `p-${row.rowId}-abbr`,
              targetId: row.rowId,
              fieldKind: 'abbreviation',
              fieldLabel: 'Abbreviation',
              status: 'proposed',
              originalValue: row.workingValues.abbreviation,
              proposedValue: row.workingValues.abbreviation,
              languageTag: 'en',
              expressionRole: 'abbreviation',
              rationale: 'Keep abbreviation',
              hasConflict: false,
              isProtectedNotation: false,
              humanDecision: 'accept',
            },
          ],
        }),
      );
    }

    const plan = buildStagingPromotionPlan({
      collection,
      snapshot,
      reconciliationReport: report,
      evaluationsByRowIdRAM: evalsByKey,
      nowIso: FIXED_NOW_ISO,
    });

    expect(plan.counts.createConceptRowCount).toBe(4);
    expect(plan.excludedRows).toHaveLength(0);
    expect(plan.batches).toHaveLength(1);
    const b0 = plan.batches[0]!;
    // Row 0 has createConcept + recordCurationDecision + 2 addExpressions (4 ops); rows 1-3 each have 3 ops -> 13 ops total
    expect(b0.batchPayload.ops.length).toBe(13);
    expect(b0.batchPayload.ops[0]?.kind).toBe('createConcept');
    expect(b0.batchPayload.ops[1]?.kind).toBe('recordCurationDecision');
    expect(b0.batchPayload.ops[2]?.kind).toBe('addExpression');
    expect(b0.batchPayload.ops[3]?.kind).toBe('addExpression');
    // Verify exact expression derivation structure across all 4 created concepts
    const createOps = b0.batchPayload.ops.filter((o) => o.kind === 'createConcept');
    expect(createOps).toHaveLength(4);
    expect(createOps.map((o) => (o.kind === 'createConcept' ? o.firstExpression.text : ''))).toEqual([
      'p53',
      'interleukin-6',
      'macrophage polarization',
      'cytokine storm',
    ]);
    const addExprOps = b0.batchPayload.ops.filter((o) => o.kind === 'addExpression');
    expect(addExprOps).toHaveLength(8);
    expect(plan.planDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(b0.batchPayloadDigest).toMatch(/^[0-9a-f]{64}$/);

    // Re-running planner with identical inputs must produce exact same planDigest and batchPayloadDigest
    const plan2 = buildStagingPromotionPlan({
      collection,
      snapshot,
      reconciliationReport: report,
      evaluationsByRowIdRAM: evalsByKey,
      nowIso: FIXED_NOW_ISO,
    });
    expect(plan2.planDigest).toBe(plan.planDigest);
    expect(plan2.batches[0]!.batchPayloadDigest).toBe(b0.batchPayloadDigest);

    const backup = await createStagingPromotionBackupOffer({ plan, snapshot, nowIso: FIXED_NOW_ISO });
    expect(backup.filename).toContain('termforge');

    const approval = approveStagingPromotionPlan({
      plan,
      collection,
      snapshot,
      backupProof: backup.proof,
      preCommitBackupAcknowledged: true,
      nowIso: FIXED_NOW_ISO,
    });

    const verifiedOk = verifyStagingPromotionPlanApproval({
      approval,
      plan,
      collection,
      snapshot,
      pendingBatches: plan.batches,
    });
    expect(verifiedOk.ok).toBe(true);

    // Tampered digest must fail closed
    const verifiedTampered = verifyStagingPromotionPlanApproval({
      approval: { ...approval, planDigest: '0'.repeat(64) },
      plan,
      collection,
      snapshot,
      pendingBatches: plan.batches,
    });
    expect(verifiedTampered.ok).toBe(false);
  });

  it('2. Shared terminology review canonical planning: selective approvals, metadata coalescing, unattached skips, and revision sequencing', () => {
    const snapshot = makeBaseSnapshot();

    const evalSaved = makeSavedEvaluation({
      targetId: 'concept-alpha',
      sourceKind: 'saved-lexicon',
      conceptRevision: 2,
      fieldProposals: [
        {
          proposalId: 'fp-1',
          targetId: 'concept-alpha',
          fieldKind: 'tr-expression',
          fieldLabel: 'TR Expression',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'p53 tümör baskılayıcı',
          languageTag: 'tr',
          expressionRole: 'preferred',
          rationale: 'Accepted TR',
          hasConflict: false,
          isProtectedNotation: true,
          humanDecision: 'accept',
        },
        {
          proposalId: 'fp-2',
          targetId: 'concept-alpha',
          fieldKind: 'subject-field',
          fieldLabel: 'Subject Field',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'Molecular Biology',
          rationale: 'Accepted subject field',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
        {
          proposalId: 'fp-3',
          targetId: 'concept-alpha',
          fieldKind: 'relation',
          fieldLabel: 'Relation',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'related: concept-beta',
          targetConceptId: 'concept-beta',
          relationKind: 'related',
          rationale: 'Accepted relation',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
        {
          proposalId: 'fp-4-rejected',
          targetId: 'concept-alpha',
          fieldKind: 'relation',
          fieldLabel: 'Rejected Relation',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'broader: concept-beta',
          targetConceptId: 'concept-beta',
          relationKind: 'broader',
          rationale: 'Rejected relation must not emit',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'reject',
        },
      ],
    });

    const evalSavedCoalesce = makeSavedEvaluation({
      targetId: 'concept-alpha',
      sourceKind: 'saved-lexicon',
      conceptRevision: 2,
      fieldProposals: [
        {
          proposalId: 'fp-5-def',
          targetId: 'concept-alpha',
          fieldKind: 'definition',
          fieldLabel: 'Definition',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'Second coalesced definition for p53.',
          languageTag: 'en',
          rationale: 'Coalesced metadata update',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
      ],
    });

    const evalMetadataOnly = makeSavedEvaluation({
      targetId: 'disc-meta-only',
      sourceKind: 'discover-run',
      displaySurface: 'unattached surface',
      fieldProposals: [
        {
          proposalId: 'fp-meta-only',
          targetId: 'disc-meta-only',
          fieldKind: 'subject-field',
          fieldLabel: 'Subject Field',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'Hematology',
          rationale: 'Metadata without expression must not fabricate concept',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
      ],
    });

    const evalNewConcept = makeSavedEvaluation({
      targetId: 'disc-new-1',
      sourceKind: 'discover-run',
      displaySurface: 'apoptosis',
      languageTag: 'en',
      fieldProposals: [
        {
          proposalId: 'fp-new-en',
          targetId: 'disc-new-1',
          fieldKind: 'en-expression',
          fieldLabel: 'EN',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'apoptosis',
          languageTag: 'en',
          expressionRole: 'preferred',
          rationale: 'New concept EN',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
        {
          proposalId: 'fp-new-tr',
          targetId: 'disc-new-1',
          fieldKind: 'tr-expression',
          fieldLabel: 'TR',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'apoptoz',
          languageTag: 'tr',
          expressionRole: 'preferred',
          rationale: 'New concept TR',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
        {
          proposalId: 'fp-new-abbr',
          targetId: 'disc-new-1',
          fieldKind: 'abbreviation',
          fieldLabel: 'Abbrev',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'APO',
          languageTag: 'en',
          expressionRole: 'abbreviation',
          rationale: 'Abbrev',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
      ],
    });

    const evalStaleRev = makeSavedEvaluation({
      targetId: 'concept-beta',
      sourceKind: 'saved-lexicon',
      conceptRevision: 99,
      fieldProposals: [
        {
          proposalId: 'fp-stale',
          targetId: 'concept-beta',
          fieldKind: 'subject-field',
          fieldLabel: 'Subject Field',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'Stale Field',
          rationale: 'Must skip on stale revision',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'accept',
        },
      ],
    });

    const plan = planSharedReviewCanonicalApplication({
      evaluations: [evalSaved, evalSavedCoalesce, evalMetadataOnly, evalNewConcept, evalStaleRev],
      snapshot,
      nowIso: FIXED_NOW_ISO,
    });

    expect(plan.changeBatches).toHaveLength(1);
    const ops = plan.changeBatches[0]!.ops;
    expect(ops).toHaveLength(6);
    expect(ops.map((o) => o.kind)).toEqual([
      'addExpression',
      'updateConceptMetadata',
      'upsertRelation',
      'createConcept',
      'addExpression',
      'addExpression',
    ]);

    const metaOp = ops[1]!;
    expect(metaOp.kind).toBe('updateConceptMetadata');
    if (metaOp.kind === 'updateConceptMetadata') {
      expect(metaOp.expectedRevision).toBe(3);
      expect(metaOp.notes).toBe('Preserve existing notes verbatim.');
      expect(metaOp.subjectFields).toEqual(['Oncology', 'Molecular Biology']);
      expect(metaOp.definitions.map((d) => d.text)).toEqual([
        'Existing oncology definition.',
        'Second coalesced definition for p53.',
      ]);
    }

    const sec1 = ops[4]!;
    const sec2 = ops[5]!;
    if (sec1.kind === 'addExpression' && sec2.kind === 'addExpression') {
      expect(sec1.expectedConceptRevision).toBe(0);
      expect(sec2.expectedConceptRevision).toBe(1);
    }

    expect(plan.skippedUnattachedProposals.map((p) => p.proposalId)).toEqual([
      'fp-meta-only',
      'fp-stale',
    ]);
    expect(plan.batchGroups[0]!.targetOpSpecs?.['concept-alpha']?.proposalIds).toContain('fp-5-def');
  });

  it('3. Staging collections allowlist: forbidden keys, exact prefix error strings, and omitted optional property semantics', async () => {
    expect(findForbiddenStagingKeyRecursive({ safe: { nested: { apiKey: 'secret' } } })).toBe(
      'apiKey',
    );
    expect(findForbiddenStagingKeyRecursive({ safe: { ok: 1 } })).toBeNull();

    const empty = await createEmptyStagingCollection({ name: 'Allowlist Test', nowIso: FIXED_NOW_ISO });
    const stageReport = await stageBoundedGeneralSyntheticDelimitedInput(
      'en_term,tr_term\ncell,hücre',
      {
        delimiter: ',',
        sourceName: 'allowlist-test.csv',
        allowGeneralSyntheticQualification: true,
      },
    );
    const mapping = inferDefaultCollectionColumnMapping(stageReport.stage.headers);
    const mapped = await mapDelimitedStageToCollectionRows({
      collectionId: empty.collectionId,
      rawStage: stageReport.stage,
      mapping,
      intakeMode: stageReport.mode,
      nowIso: FIXED_NOW_ISO,
    });
    const col = await appendMappedSourceToCollection({
      collection: empty,
      sourceReceipt: mapped.sourceReceipt,
      incomingRows: mapped.rows,
      nowIso: FIXED_NOW_ISO,
    });

    const rowValid = validateAndBuildAllowlistedRow(col.rows[0], col.collectionId);
    expect(rowValid.ok).toBe(true);

    const validCol = validateAndBuildAllowlistedCollection(col);
    expect(validCol.ok).toBe(true);
    if (validCol.ok) {
      expect('promotionReceipts' in validCol.data).toBe(false);
      expect('pendingPromotionManifest' in validCol.data).toBe(false);
    }

    const badReceipt = {
      ...col,
      promotionReceipts: [
        {
          promotionRunId: 'run-1',
          batchId: 'batch-1',
          batchIndex: 1,
          opIds: [''],
          promotedRowIds: [col.rows[0]!.rowId],
          createdConceptIds: [],
          updatedConceptIds: [],
          committedLibraryGeneration: 'lib-gen-w1-char',
          committedLibraryRevision: 1,
          committedAtIso: FIXED_NOW_ISO,
        },
      ],
    };
    const badReceiptRes = validateAndBuildAllowlistedCollection(badReceipt);
    expect(badReceiptRes.ok).toBe(false);
    if (!badReceiptRes.ok) {
      expect(badReceiptRes.errorMessage).toBe('Promotion receipt opIds contains an invalid ID.');
    }

    const badManifest = {
      ...col,
      pendingPromotionManifest: {
        schemaVersion: 2,
        promotionRunId: 'run-1',
        planDigest: 'a'.repeat(64),
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: 'lib-gen-w1-char',
        createdAtIso: FIXED_NOW_ISO,
        batches: [
          {
            batchId: 'batch-1',
            batchIndex: 1,
            batchPayloadDigest: 'b'.repeat(64),
            opIds: [''],
            promotedRowIds: [col.rows[0]!.rowId],
            createdConceptIds: [],
            updatedConceptIds: [],
            rowOutcomes: [
              {
                rowId: col.rows[0]!.rowId,
                status: 'promoted-new',
                conceptId: 'concept-1',
              },
            ],
          },
        ],
      },
    };
    const badManifestRes = validateAndBuildAllowlistedCollection(badManifest);
    expect(badManifestRes.ok).toBe(false);
    if (!badManifestRes.ok) {
      expect(badManifestRes.errorMessage).toBe(
        'pendingPromotionManifest opIds contains an invalid ID.',
      );
    }

    const digestVal = await computeStagingCollectionContentDigest(col);
    expect(digestVal).toBe(col.contentDigest);
  });

  it('4. Review inbox store write-allowlist vs strict read validation separation and oversized fail-closed behavior', async () => {
    const validEval = makeSavedEvaluation();
    const okRes = validateAndBuildPersistedSavedEvaluation(validEval);
    expect(okRes.ok).toBe(true);

    const oversizedExprEval = makeSavedEvaluation({
      fieldProposals: [
        {
          ...validEval.fieldProposals[0]!,
          proposedValue: 'x'.repeat(REVIEW_INBOX_MAX_EXPRESSION_LENGTH + 1),
        },
      ],
    });
    const oversizedExprRes = validateAndBuildPersistedSavedEvaluation(oversizedExprEval);
    expect(oversizedExprRes.ok).toBe(false);
    if (!oversizedExprRes.ok) {
      expect(oversizedExprRes.errorCode).toBe('OVERSIZED_VALUE');
    }

    const oversizedDefEval = makeSavedEvaluation({
      fieldProposals: [
        {
          ...validEval.fieldProposals[0]!,
          fieldKind: 'definition',
          fieldLabel: 'Definition',
          proposedValue: 'd'.repeat(REVIEW_INBOX_MAX_DEFINITION_LENGTH + 1),
        },
      ],
    });
    const oversizedDefRes = validateAndBuildPersistedSavedEvaluation(oversizedDefEval);
    expect(oversizedDefRes.ok).toBe(false);
    if (!oversizedDefRes.ok) {
      expect(oversizedDefRes.errorCode).toBe('OVERSIZED_VALUE');
    }

    const discoverEval = makeSavedEvaluation({ sourceKind: 'discover-run', targetId: 'disc-1' });
    const discoverRes = validateAndBuildPersistedSavedEvaluation(discoverEval);
    expect(discoverRes.ok).toBe(false);
    if (!discoverRes.ok) {
      expect(discoverRes.errorCode).toBe('MODE_DISALLOWED');
    }

    expect(
      isMetaValid({
        key: 'review-inbox-meta',
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        persistenceMode: 'receipts-only',
        storeEpoch: 1,
        ttlDays: 14,
        updatedAtIso: FIXED_NOW_ISO,
      }),
    ).toBe(true);
    expect(
      isMetaValid({
        key: 'review-inbox-meta',
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        persistenceMode: 'receipts-only',
        storeEpoch: 1,
        ttlDays: 14,
        updatedAtIso: FIXED_NOW_ISO,
        apiKey: 'forbidden',
      }),
    ).toBe(false);

    const validReceipt: PersistedReviewCoverageReceipt = {
      receiptKey: 'saved-lexicon::concept-alpha::fill-missing',
      schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
      sourceKind: 'saved-lexicon',
      targetId: 'concept-alpha',
      libraryGeneration: 'lib-gen-w1-char',
      conceptRevision: 2,
      contentDigest: 'digest-alpha-v1',
      reviewObjective: 'fill-missing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
      requestedFields: ['tr-expression'],
      coveredFields: ['tr-expression'],
      isFullyFieldCovered: true,
      queueStatus: 'completed',
      canonicalApplicationStatus: 'not-applied',
      committedBatchIds: [],
      hasRetainedPendingProposals: true,
      updatedAtIso: FIXED_NOW_ISO,
      expiresAtIso: FIXED_EXPIRES_ISO,
    };
    expect(isReceiptValid(validReceipt)).toBe(true);
    expect(isReceiptValid({ ...validReceipt, prompt: 'forbidden-prompt' })).toBe(false);

    expect(
      isPendingRowValid({
        evaluationKey: 'saved-lexicon::concept-alpha::fill-missing',
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        targetId: 'concept-alpha',
        libraryGeneration: 'lib-gen-w1-char',
        conceptRevision: 2,
        contentDigest: 'digest-alpha-v1',
        reviewObjective: 'fill-missing',
        evaluation: okRes.ok ? okRes.data : validEval,
        updatedAtIso: FIXED_NOW_ISO,
        expiresAtIso: FIXED_EXPIRES_ISO,
      }),
    ).toBe(true);

    const store = new InMemoryReviewInboxStore(FIXED_NOW_ISO);
    const modeRes = await store.setPersistenceMode({
      mode: 'receipts-and-pending-proposals',
      nowIso: FIXED_NOW_ISO,
    });
    expect(modeRes.ok).toBe(true);
    const epoch = modeRes.ok ? modeRes.data.storeEpoch : 0;
    const writeRes = await store.writeReceiptsAndProposals({
      expectedEpoch: epoch,
      receipts: [validReceipt],
      pendingSavedEvaluations: [validEval],
      nowIso: FIXED_NOW_ISO,
    });
    expect(writeRes.ok).toBe(true);
    const readRes = await store.read({
      activeLibraryGeneration: 'lib-gen-w1-char',
      nowIso: FIXED_NOW_ISO,
    });
    expect(readRes.ok).toBe(true);
    if (readRes.ok) {
      expect(readRes.data.receipts).toHaveLength(1);
      expect(readRes.data.pendingEvaluations).toHaveLength(1);
    }
  });

  it('5. Shared review inbox projection: receipt tie-breaking, outdated/result-not-retained classification, and single-pass counts', () => {
    const savedTargets: SavedLexiconReviewTarget[] = [
      {
        conceptId: 'concept-alpha',
        conceptRevision: 2,
        libraryGeneration: 'lib-gen-w1-char',
        libraryRevision: 4,
        displaySurface: 'p53',
        languageTag: 'en',
        existingEn: 'p53',
        existingTr: null,
        existingAbbreviation: null,
        existingSubjectFields: ['Oncology'],
        existingDefinitions: ['Existing oncology definition.'],
        expressions: [],
        hasProtectedExpression: true,
        homonymSiblingCount: 0,
        inDuplicateCluster: false,
        missingFields: ['tr-expression'],
        relevantContentDigest: 'digest-alpha-v1',
        eligible: true,
      },
      {
        conceptId: 'concept-beta',
        conceptRevision: 1,
        libraryGeneration: 'lib-gen-w1-char',
        libraryRevision: 4,
        displaySurface: 'CD4+',
        languageTag: 'en',
        existingEn: 'CD4+',
        existingTr: null,
        existingAbbreviation: null,
        existingSubjectFields: ['Immunology'],
        existingDefinitions: [],
        expressions: [],
        hasProtectedExpression: true,
        homonymSiblingCount: 0,
        inDuplicateCluster: true,
        missingFields: ['tr-expression', 'definition'],
        relevantContentDigest: 'digest-beta-v2',
        eligible: true,
      },
    ];

    const receipts: PersistedReviewCoverageReceipt[] = [
      {
        receiptKey: 'saved-lexicon::concept-alpha::fill-missing',
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        sourceKind: 'saved-lexicon',
        targetId: 'concept-alpha',
        libraryGeneration: 'lib-gen-w1-char',
        conceptRevision: 2,
        contentDigest: 'digest-alpha-v1',
        reviewObjective: 'fill-missing',
        deepReview: false,
        providerId: 'gemini',
        modelId: 'm1',
        requestedFields: ['tr-expression'],
        coveredFields: ['tr-expression'],
        isFullyFieldCovered: true,
        queueStatus: 'completed',
        canonicalApplicationStatus: 'not-applied',
        committedBatchIds: [],
        hasRetainedPendingProposals: false,
        updatedAtIso: '2026-12-09T10:00:00.000Z',
        expiresAtIso: FIXED_EXPIRES_ISO,
      },
      {
        receiptKey: 'saved-lexicon::concept-alpha::audit-existing',
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        sourceKind: 'saved-lexicon',
        targetId: 'concept-alpha',
        libraryGeneration: 'lib-gen-w1-char',
        conceptRevision: 2,
        contentDigest: 'digest-alpha-v1',
        reviewObjective: 'audit-existing',
        deepReview: false,
        providerId: 'gemini',
        modelId: 'm1',
        requestedFields: ['tr-expression'],
        coveredFields: ['tr-expression'],
        isFullyFieldCovered: true,
        queueStatus: 'completed',
        canonicalApplicationStatus: 'not-applied',
        committedBatchIds: [],
        hasRetainedPendingProposals: false,
        updatedAtIso: '2026-12-09T11:00:00.000Z',
        expiresAtIso: FIXED_EXPIRES_ISO,
      },
      {
        receiptKey: 'saved-lexicon::concept-beta::fill-missing',
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        sourceKind: 'saved-lexicon',
        targetId: 'concept-beta',
        libraryGeneration: 'lib-gen-w1-char',
        conceptRevision: 1,
        contentDigest: 'digest-beta-v1-OLD',
        reviewObjective: 'fill-missing',
        deepReview: false,
        providerId: 'gemini',
        modelId: 'm1',
        requestedFields: ['tr-expression'],
        coveredFields: ['tr-expression'],
        isFullyFieldCovered: false,
        queueStatus: 'completed',
        canonicalApplicationStatus: 'not-applied',
        committedBatchIds: [],
        hasRetainedPendingProposals: false,
        updatedAtIso: FIXED_NOW_ISO,
        expiresAtIso: FIXED_EXPIRES_ISO,
      },
      {
        receiptKey: 'discover-run::disc-orphan::fill-missing',
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        sourceKind: 'discover-run',
        targetId: 'disc-orphan',
        libraryGeneration: 'lib-gen-w1-char',
        contentDigest: 'digest-disc-1',
        reviewObjective: 'fill-missing',
        deepReview: false,
        providerId: 'gemini',
        modelId: 'm1',
        requestedFields: ['tr-expression'],
        coveredFields: ['tr-expression'],
        isFullyFieldCovered: true,
        queueStatus: 'completed',
        canonicalApplicationStatus: 'not-applied',
        committedBatchIds: [],
        hasRetainedPendingProposals: false,
        updatedAtIso: FIXED_NOW_ISO,
        expiresAtIso: FIXED_EXPIRES_ISO,
      },
    ];

    const liveDiscoverEval = makeSavedEvaluation({
      sourceKind: 'discover-run',
      targetId: 'disc-live',
      displaySurface: 'cytokine',
    });

    const activeQueueStatusByTargetId = new Map<string, ReviewInboxQueueStatus>();
    const projected = projectSharedReviewInbox({
      savedTargets,
      evaluations: [liveDiscoverEval],
      receipts,
      activeQueueStatusByTargetId,
      activeLibraryGeneration: 'lib-gen-w1-char',
      activeObjective: 'fill-missing',
    });

    expect(projected.items).toHaveLength(4);
    const alphaItem = projected.items.find((i) => i.targetId === 'concept-alpha')!;
    expect(alphaItem.receipt?.reviewObjective).toBe('audit-existing');
    expect(alphaItem.resultNotRetainedOnReload).toBe(true);
    expect(alphaItem.humanDecisionBucket).toBe('result-not-retained');

    const betaItem = projected.items.find((i) => i.targetId === 'concept-beta')!;
    expect(betaItem.isOutdated).toBe(true);
    expect(betaItem.queueStatus).toBe('outdated');
    expect(betaItem.hasSuitabilityFlag).toBe(true);

    const orphanItem = projected.items.find((i) => i.targetId === 'disc-orphan')!;
    expect(orphanItem.resultNotRetainedOnReload).toBe(true);
    expect(orphanItem.humanDecisionBucket).toBe('result-not-retained');

    expect(projected.counts).toEqual({
      total: 4,
      ready: 0,
      queuedOrRunning: 0,
      awaitingHuman: 1,
      completed: 3,
      failedOrPartial: 0,
      unknownOrCancelled: 0,
      outdated: 1,
      resultNotRetained: 3,
      flagged: 1,
      unresolvedFlags: 0,
      conflicts: 3,
      partialCoverage: 1,
      unappliedApproved: 0,
      partialCommit: 0,
      committed: 0,
    });
  });
});
