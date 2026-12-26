import { describe, expect, it } from 'vitest';
import {
  createAssertionRecord,
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  type ExpressionRole,
  type LanguageTag,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  canonicalJson,
  type ChangeOp,
  type ChangePayload,
} from '@/domain/changes';
import { computeCanonicalProposalDigestSync } from '@/domain/canonical-audit-ownership';
import { createHomonymOverrideDecisionOp } from '@/domain/duplicate-policy';
import { stageBoundedGeneralSyntheticDelimitedInput } from '@/domain/general-delimited-intake';
import {
  appendMappedSourceToCollection,
  computeStagedRowWorkingDigestSync,
  computeStagingCollectionContentDigest,
  createEmptyStagingCollection,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
  sha256Utf8Sync,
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

describe('CS-W1-E1 Independent Expected-Object Oracle (Non-Circular)', () => {
  it('E1a. Full independent 13-op batchPayload, IDs, provenance, expectedConceptRevision, 12 ordered expression triples, batchPayloadDigest, planDigest, and mutation discrimination', async () => {
    const snapshot = makeBaseSnapshot();
    let collection = await createMultiSourceCollection();
    const [row0, row1, row2, row3] = collection.rows;
    expect(row0 && row1 && row2 && row3).toBeTruthy();

    const homonymReason = 'Distinct isoform context in synthetic characterization test.';
    collection = await updateStagedRowReconciliationDecision({
      collection,
      rowIds: [row0!.rowId],
      decision: {
        kind: 'retain-distinct-concept',
        selectedTargetConceptId: 'concept-alpha',
        selectedComplementaryFields: [],
        decisionNote: homonymReason,
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: null,
        decidedAtIso: FIXED_NOW_ISO,
      },
      nowIso: FIXED_NOW_ISO,
    });
    collection = await updateStagedRowReconciliationDecision({
      collection,
      rowIds: [row1!.rowId, row2!.rowId, row3!.rowId],
      decision: {
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: '',
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: null,
        decidedAtIso: FIXED_NOW_ISO,
      },
      nowIso: FIXED_NOW_ISO,
    });

    // Execute system under test once (never used to build expected values below).
    const actualPlan = buildStagingPromotionPlan({
      collection,
      snapshot,
      nowIso: FIXED_NOW_ISO,
    });

    // Construct the COMPLETE expected payload independently from fixture inputs + pinned domain rules.
    const sourcesById = new Map(collection.sources.map((s) => [s.sourceId, s]));
    interface IndependentRowExpectation {
      readonly rowIndexInCollection: number;
      readonly homonymReason?: string;
      readonly subjectField: string;
      readonly definition: string;
      readonly expressions: readonly [
        { readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation'; readonly text: string; readonly lang: LanguageTag; readonly role: ExpressionRole; readonly classKind: 'scientific-symbol' | 'unknown' },
        { readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation'; readonly text: string; readonly lang: LanguageTag; readonly role: ExpressionRole; readonly classKind: 'scientific-symbol' | 'unknown' },
        { readonly fieldKind: 'en-expression' | 'tr-expression' | 'abbreviation'; readonly text: string; readonly lang: LanguageTag; readonly role: ExpressionRole; readonly classKind: 'scientific-symbol' | 'unknown' },
      ];
    }

    const pinnedFixtureExpectations: readonly IndependentRowExpectation[] = [
      {
        rowIndexInCollection: 0,
        homonymReason,
        subjectField: 'Oncology',
        definition: 'Tumor suppressor protein p53',
        expressions: [
          { fieldKind: 'en-expression', text: 'p53', lang: 'en', role: 'preferred', classKind: 'scientific-symbol' },
          { fieldKind: 'tr-expression', text: 'p53 proteini', lang: 'tr', role: 'preferred', classKind: 'scientific-symbol' },
          { fieldKind: 'abbreviation', text: 'TP53', lang: 'en', role: 'abbreviation', classKind: 'scientific-symbol' },
        ],
      },
      {
        rowIndexInCollection: 1,
        subjectField: 'Immunology',
        definition: 'Pro-inflammatory cytokine',
        expressions: [
          { fieldKind: 'en-expression', text: 'interleukin-6', lang: 'en', role: 'preferred', classKind: 'unknown' },
          { fieldKind: 'tr-expression', text: 'interlökin-6', lang: 'tr', role: 'preferred', classKind: 'unknown' },
          { fieldKind: 'abbreviation', text: 'IL-6', lang: 'en', role: 'abbreviation', classKind: 'scientific-symbol' },
        ],
      },
      {
        rowIndexInCollection: 2,
        subjectField: 'Immunology',
        definition: 'Phenotypic macrophage differentiation',
        expressions: [
          { fieldKind: 'en-expression', text: 'macrophage polarization', lang: 'en', role: 'preferred', classKind: 'unknown' },
          { fieldKind: 'tr-expression', text: 'makrofaj polarizasyonu', lang: 'tr', role: 'preferred', classKind: 'unknown' },
          { fieldKind: 'abbreviation', text: 'MP', lang: 'en', role: 'abbreviation', classKind: 'unknown' },
        ],
      },
      {
        rowIndexInCollection: 3,
        subjectField: 'Immunology',
        definition: 'Severe hyperinflammatory syndrome',
        expressions: [
          { fieldKind: 'en-expression', text: 'cytokine storm', lang: 'en', role: 'preferred', classKind: 'unknown' },
          { fieldKind: 'tr-expression', text: 'sitokin fırtınası', lang: 'tr', role: 'preferred', classKind: 'unknown' },
          { fieldKind: 'abbreviation', text: 'CS', lang: 'en', role: 'abbreviation', classKind: 'unknown' },
        ],
      },
    ];

    const expectedOps: ChangeOp[] = [];
    const expectedRowIds: string[] = [];
    const expectedRowOutcomes: Record<string, { readonly status: 'promoted-new'; readonly conceptId: string }> = {};
    const expectedCreatedConceptIds: string[] = [];

    for (const spec of pinnedFixtureExpectations) {
      const row = collection.rows[spec.rowIndexInCollection]!;
      const src = sourcesById.get(row.sourceId)!;
      const conceptId = `stg-c-${sha256Utf8Sync(`${collection.collectionId}:${row.rowId}`).slice(0, 16)}`;
      const firstExprId = `stg-e0-${sha256Utf8Sync(`${conceptId}:0`).slice(0, 14)}`;
      const defId = `stg-def-${sha256Utf8Sync(`${conceptId}:def`).slice(0, 14)}`;
      const externalRef = {
        origin: 'staged-import' as const,
        importFormat: 'csv' as const,
        fileDigest: src.rawByteSha256,
        mappingDigest: src.mappingDigest,
        rowIndex: row.rowNumber,
        rowId: row.rowId,
        reviewedAction: 'create-new-concept' as const,
        sourceLabel: (src.sourceName || row.sourceName).slice(0, 512),
      };

      const primary = spec.expressions[0];
      expectedOps.push({
        kind: 'createConcept',
        opId: `op-cc-${sha256Utf8Sync(conceptId).slice(0, 14)}`,
        concept: createConceptRecord({
          id: conceptId,
          subjectFields: [spec.subjectField],
          definitions: [
            {
              id: defId,
              language: { kind: 'language', tag: primary.lang },
              text: spec.definition,
              evidenceIds: [],
            },
          ],
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        }),
        firstExpression: createExpressionRecord({
          id: firstExprId,
          conceptId,
          text: primary.text,
          language: { kind: 'language', tag: primary.lang },
          role: primary.role,
          lexicalMetadata: {
            classKind: primary.classKind,
            allowlistedAlternates: [],
            blockedForms: [],
            note: '',
            policyRevision: 0,
          },
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        }),
        provenance: createProvenanceRecord({
          id: `stg-pv0-${sha256Utf8Sync(firstExprId).slice(0, 14)}`,
          expressionId: firstExprId,
          kind: 'staged-import',
          createdAt: FIXED_NOW_ISO,
          source: null,
          externalRef,
        }),
      });

      if (spec.homonymReason) {
        expectedOps.push(
          createHomonymOverrideDecisionOp({
            opId: `op-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}`,
            decisionId: `dec-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}`,
            conceptId,
            observedSurface: primary.text,
            language: { kind: 'language', tag: primary.lang },
            reason: spec.homonymReason,
            nowIso: FIXED_NOW_ISO,
          }),
        );
      }

      for (let i = 1; i < spec.expressions.length; i += 1) {
        const sec = spec.expressions[i]!;
        const secExprId = `stg-e${i}-${sha256Utf8Sync(`${conceptId}:${i}:${sec.fieldKind}`).slice(0, 14)}`;
        expectedOps.push({
          kind: 'addExpression',
          opId: `op-ae-${sha256Utf8Sync(secExprId).slice(0, 14)}`,
          expectedConceptRevision: i - 1,
          expression: createExpressionRecord({
            id: secExprId,
            conceptId,
            text: sec.text,
            language: { kind: 'language', tag: sec.lang },
            role: sec.role,
            lexicalMetadata: {
              classKind: sec.classKind,
              allowlistedAlternates: [],
              blockedForms: [],
              note: '',
              policyRevision: 0,
            },
            createdAt: FIXED_NOW_ISO,
            updatedAt: FIXED_NOW_ISO,
          }),
          provenance: createProvenanceRecord({
            id: `stg-pv-${sha256Utf8Sync(secExprId).slice(0, 14)}`,
            expressionId: secExprId,
            kind: 'staged-import',
            createdAt: FIXED_NOW_ISO,
            source: null,
            externalRef,
          }),
        });
      }

      expectedRowIds.push(row.rowId);
      expectedRowOutcomes[row.rowId] = { status: 'promoted-new', conceptId };
      expectedCreatedConceptIds.push(conceptId);
    }

    const expectedOpsCanonicalDigest = sha256Utf8Sync(canonicalJson(expectedOps)).slice(0, 14);
    const expectedColGenHash = sha256Utf8Sync(
      `${collection.collectionId}:${collection.collectionGeneration}`,
    ).slice(0, 10);
    const expectedBatchId = `stg-batch-${expectedColGenHash}-r${collection.collectionRevision}-b1-${expectedOpsCanonicalDigest}`;
    const expectedBatchPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: expectedBatchId,
      baseLibraryRevision: snapshot.libraryRevision,
      ops: expectedOps,
    };
    const expectedBatchPayloadDigest = computeCanonicalProposalDigestSync(expectedBatchPayload);
    const expectedPlanDigest = sha256Utf8Sync(
      canonicalJson({
        collectionId: collection.collectionId,
        collectionGeneration: collection.collectionGeneration,
        collectionRevision: collection.collectionRevision,
        collectionContentDigest: collection.contentDigest,
        libraryGeneration: snapshot.libraryGeneration,
        baseLibraryRevision: snapshot.libraryRevision,
        batches: [
          {
            batchIndex: 1,
            batchId: expectedBatchId,
            batchPayloadDigest: expectedBatchPayloadDigest,
            batchPayload: expectedBatchPayload,
            rowIds: expectedRowIds,
            rowOutcomes: expectedRowOutcomes,
            createdConceptIds: expectedCreatedConceptIds,
            updatedConceptIds: [],
          },
        ],
        skippedDuplicates: [],
        alreadyPromotedRowIds: [],
        excludedRows: [],
      }),
    );

    // 1. Exact 13-op sequence & full deep payload equality against independent oracle
    expect(actualPlan.batches).toHaveLength(1);
    const actualBatch = actualPlan.batches[0]!;
    expect(actualBatch.batchPayload.ops.map((op) => op.kind)).toEqual([
      'createConcept',
      'recordCurationDecision',
      'addExpression',
      'addExpression',
      'createConcept',
      'addExpression',
      'addExpression',
      'createConcept',
      'addExpression',
      'addExpression',
      'createConcept',
      'addExpression',
      'addExpression',
    ]);
    expect(actualBatch.batchId).toBe(expectedBatchId);
    expect(actualBatch.batchPayload).toEqual(expectedBatchPayload);
    expect(actualBatch.batchPayloadDigest).toBe(expectedBatchPayloadDigest);
    expect(actualPlan.planDigest).toBe(expectedPlanDigest);

    // 2. Explicit verification of all 12 ordered expression triples (text / lang / role)
    const actualExprTriples = actualBatch.batchPayload.ops.flatMap((op) => {
      if (op.kind === 'createConcept') {
        const lang = op.firstExpression.language.kind === 'language' ? op.firstExpression.language.tag : 'other';
        return [[op.firstExpression.text, lang, op.firstExpression.role]];
      }
      if (op.kind === 'addExpression') {
        const lang = op.expression.language.kind === 'language' ? op.expression.language.tag : 'other';
        return [[op.expression.text, lang, op.expression.role]];
      }
      return [];
    });
    expect(actualExprTriples).toEqual([
      ['p53', 'en', 'preferred'],
      ['p53 proteini', 'tr', 'preferred'],
      ['TP53', 'en', 'abbreviation'],
      ['interleukin-6', 'en', 'preferred'],
      ['interlökin-6', 'tr', 'preferred'],
      ['IL-6', 'en', 'abbreviation'],
      ['macrophage polarization', 'en', 'preferred'],
      ['makrofaj polarizasyonu', 'tr', 'preferred'],
      ['MP', 'en', 'abbreviation'],
      ['cytokine storm', 'en', 'preferred'],
      ['sitokin fırtınası', 'tr', 'preferred'],
      ['CS', 'en', 'abbreviation'],
    ]);

    // 3. Explicit verification of expectedConceptRevision progression (0, 1 for each of the 4 concepts)
    const actualAddRevisions = actualBatch.batchPayload.ops
      .filter((op): op is Extract<ChangeOp, { kind: 'addExpression' }> => op.kind === 'addExpression')
      .map((op) => op.expectedConceptRevision);
    expect(actualAddRevisions).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);

    // 4. Discriminating mutation proof: flipping a secondary expression role or language breaks both deep equality and digest
    const mutatedPayload: ChangePayload = {
      ...actualBatch.batchPayload,
      ops: actualBatch.batchPayload.ops.map((op, idx) => {
        if (idx === 3 && op.kind === 'addExpression') {
          return {
            ...op,
            expression: {
              ...op.expression,
              role: 'alternative' as const,
            },
          };
        }
        return op;
      }),
    };
    expect(mutatedPayload).not.toEqual(expectedBatchPayload);
    expect(computeCanonicalProposalDigestSync(mutatedPayload)).not.toBe(expectedBatchPayloadDigest);

    const swappedOrderPayload: ChangePayload = {
      ...actualBatch.batchPayload,
      ops: [
        ...actualBatch.batchPayload.ops.slice(0, 2),
        actualBatch.batchPayload.ops[3]!,
        actualBatch.batchPayload.ops[2]!,
        ...actualBatch.batchPayload.ops.slice(4),
      ],
    };
    expect(swappedOrderPayload).not.toEqual(expectedBatchPayload);
    expect(computeCanonicalProposalDigestSync(swappedOrderPayload)).not.toBe(expectedBatchPayloadDigest);
  });

  it('E1b. Adverse/edge independent oracle fixtures: TR-first, EN/TR identical text, duplicate/blank abbr omission, reject/defer/edit/keep-original, and protected p53/P53 + CD4+/CD4++ distinction', async () => {
    const snapshot = makeBaseSnapshot();
    const empty = await createEmptyStagingCollection({
      name: 'W1-E1 Adverse Edge Collection',
      description: 'Independent oracle adverse/edge cases',
      nowIso: FIXED_NOW_ISO,
    });
    const csv = [
      'en_term,tr_term,abbr,subject_field,definition',
      ',hücre döngüsü,HD,Biyoloji,Hücre bölünme süreci',
      'apoptosis,apoptosis,APOP,Oncology,Programmed cell death',
      'DNA,DNA zinciri,DNA,Genetics,Deoxyribonucleic acid',
      'mitosis,mitoz,   ,Cell Biology,Nuclear division',
      'P53,P53 varyantı,P53V,Oncology,Protected uppercase P53 distinct from p53',
      'CD4++,CD4++ alt kümesi,CD4PP,Immunology,Protected CD4++ distinct from CD4+',
    ].join('\n');
    const stage = await stageBoundedGeneralSyntheticDelimitedInput(csv, {
      delimiter: ',',
      sourceName: 'w1-e1-edges.csv',
      allowGeneralSyntheticQualification: true,
    });
    const mapping = inferDefaultCollectionColumnMapping(stage.stage.headers);
    const mapped = await mapDelimitedStageToCollectionRows({
      collectionId: empty.collectionId,
      rawStage: stage.stage,
      mapping,
      intakeMode: stage.mode,
      nowIso: FIXED_NOW_ISO,
    });
    let collection = await appendMappedSourceToCollection({
      collection: empty,
      sourceReceipt: mapped.sourceReceipt,
      incomingRows: mapped.rows,
      nowIso: FIXED_NOW_ISO,
    });
    collection = await updateStagedRowReconciliationDecision({
      collection,
      rowIds: collection.rows.map((r) => r.rowId),
      decision: {
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: '',
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: null,
        decidedAtIso: FIXED_NOW_ISO,
      },
      nowIso: FIXED_NOW_ISO,
    });

    // Attach fresh human-reviewed RAM evaluation on row 3 (mitosis) covering reject, defer, edit, keep-original:
    // - en-expression: keep-original -> keeps 'mitosis'
    // - tr-expression: edit -> uses editedValue 'mitoz bölünmesi'
    // - abbreviation: reject -> omitted
    // - definition: defer -> omitted, while originalValues.definition remains 'Nuclear division'
    const rowMitosis = collection.rows[3]!;
    const mitosisWorkingDigest = computeStagedRowWorkingDigestSync(rowMitosis);
    const mitosisEval: SharedReviewTargetEvaluation = {
      identity: {
        sourceKind: 'staging-collection',
        targetId: rowMitosis.rowId,
        sourceRunId: collection.collectionId,
        sourceTextDigest: collection.collectionGeneration,
        libraryGeneration: snapshot.libraryGeneration,
        baseLibraryRevision: snapshot.libraryRevision,
        contentDigest: mitosisWorkingDigest,
      },
      displaySurface: 'mitosis',
      normalizedSurface: 'mitosis',
      languageTag: 'en',
      occurrenceCount: 1,
      representativeOccurrenceId: rowMitosis.rowId,
      contextSnippet: 'mitosis',
      recommendedAction: 'approve-create-concept',
      objective: 'fill-missing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
      suitability: {
        targetId: rowMitosis.rowId,
        classification: 'suitable',
        rationale: 'Valid biological term.',
        independentOfEnrichment: true,
        humanDecision: 'keep-for-lexicon',
      },
      fieldProposals: [
        {
          proposalId: 'prop-mitosis-en',
          targetId: rowMitosis.rowId,
          fieldKind: 'en-expression',
          fieldLabel: 'English Expression',
          status: 'proposed',
          originalValue: 'mitosis',
          proposedValue: 'mitotic division',
          languageTag: 'en',
          expressionRole: 'preferred',
          rationale: 'Suggest alternate.',
          hasConflict: true,
          isProtectedNotation: false,
          humanDecision: 'keep-original',
        },
        {
          proposalId: 'prop-mitosis-tr',
          targetId: rowMitosis.rowId,
          fieldKind: 'tr-expression',
          fieldLabel: 'Turkish Expression',
          status: 'proposed',
          originalValue: 'mitoz',
          proposedValue: 'mitoz bölünme',
          editedValue: 'mitoz bölünmesi',
          languageTag: 'tr',
          expressionRole: 'preferred',
          rationale: 'Human edited.',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'edit',
        },
        {
          proposalId: 'prop-mitosis-abbr',
          targetId: rowMitosis.rowId,
          fieldKind: 'abbreviation',
          fieldLabel: 'Abbreviation',
          status: 'proposed',
          originalValue: null,
          proposedValue: 'MIT',
          languageTag: 'en',
          expressionRole: 'abbreviation',
          rationale: 'Rejected abbreviation.',
          hasConflict: false,
          isProtectedNotation: false,
          humanDecision: 'reject',
        },
        {
          proposalId: 'prop-mitosis-def',
          targetId: rowMitosis.rowId,
          fieldKind: 'definition',
          fieldLabel: 'Definition',
          status: 'proposed',
          originalValue: 'Nuclear division',
          proposedValue: 'Eukaryotic nuclear division.',
          languageTag: 'en',
          rationale: 'Deferred definition.',
          hasConflict: true,
          isProtectedNotation: false,
          humanDecision: 'defer',
        },
      ],
      requestedFields: ['en-expression', 'tr-expression', 'abbreviation', 'definition'],
      coveredFields: ['en-expression', 'tr-expression', 'abbreviation', 'definition'],
      uncoveredFields: [],
      isFullyFieldCovered: true,
      hasAnyConflict: true,
      isProtected: false,
      humanTargetStatus: 'decided',
    };

    const evaluationsByRowIdRAM = new Map<string, SharedReviewTargetEvaluation>([
      [
        computeStagingEvaluationCompositeKey({
          collectionId: collection.collectionId,
          collectionGeneration: collection.collectionGeneration,
          row: rowMitosis,
        }),
        mitosisEval,
      ],
    ]);

    const actualPlan = buildStagingPromotionPlan({
      collection,
      snapshot,
      evaluationsByRowIdRAM,
      nowIso: FIXED_NOW_ISO,
    });

    expect(actualPlan.excludedRows).toHaveLength(0);
    expect(actualPlan.batches).toHaveLength(1);
    const ops = actualPlan.batches[0]!.batchPayload.ops;

    // Group actual emitted expressions & definitions per conceptId in deterministic order
    const emittedByConceptId = new Map<
      string,
      {
        readonly definitions: readonly string[];
        readonly expressions: Array<readonly [string, string, string]>;
      }
    >();
    for (const op of ops) {
      if (op.kind === 'createConcept') {
        const lang = op.firstExpression.language.kind === 'language' ? op.firstExpression.language.tag : 'other';
        emittedByConceptId.set(op.concept.id, {
          definitions: op.concept.definitions.map((d) => d.text),
          expressions: [[op.firstExpression.text, lang, op.firstExpression.role]],
        });
      } else if (op.kind === 'addExpression') {
        const lang = op.expression.language.kind === 'language' ? op.expression.language.tag : 'other';
        emittedByConceptId.get(op.expression.conceptId)!.expressions.push([
          op.expression.text,
          lang,
          op.expression.role,
        ]);
      }
    }

    const conceptIdForRow = (idx: number) =>
      `stg-c-${sha256Utf8Sync(`${collection.collectionId}:${collection.rows[idx]!.rowId}`).slice(0, 16)}`;

    // Row 0: TR-first row -> primary is TR preferred, abbreviation inherits language 'tr'
    expect(emittedByConceptId.get(conceptIdForRow(0))!.expressions).toEqual([
      ['hücre döngüsü', 'tr', 'preferred'],
      ['HD', 'tr', 'abbreviation'],
    ]);

    // Row 1: EN/TR identical text ('apoptosis') with distinct languages -> BOTH kept
    expect(emittedByConceptId.get(conceptIdForRow(1))!.expressions).toEqual([
      ['apoptosis', 'en', 'preferred'],
      ['apoptosis', 'tr', 'preferred'],
      ['APOP', 'en', 'abbreviation'],
    ]);

    // Row 2: Abbreviation ('DNA') identical to EN primary ('DNA') in same language -> abbreviation omitted
    expect(emittedByConceptId.get(conceptIdForRow(2))!.expressions).toEqual([
      ['DNA', 'en', 'preferred'],
      ['DNA zinciri', 'tr', 'preferred'],
    ]);

    // Row 3: Blank/rejected abbr omitted, keep-original EN kept, edited TR exact, deferred definition omitted while originalValues stays intact
    expect(emittedByConceptId.get(conceptIdForRow(3))!.expressions).toEqual([
      ['mitosis', 'en', 'preferred'],
      ['mitoz bölünmesi', 'tr', 'preferred'],
    ]);
    expect(emittedByConceptId.get(conceptIdForRow(3))!.definitions).toEqual([]);
    expect(collection.rows[3]!.originalValues.definition).toBe('Nuclear division');

    // Rows 4 & 5: Protected P53 (vs canonical p53) and CD4++ (vs canonical CD4+) kept distinct and created cleanly
    expect(emittedByConceptId.get(conceptIdForRow(4))!.expressions).toEqual([
      ['P53', 'en', 'preferred'],
      ['P53 varyantı', 'tr', 'preferred'],
      ['P53V', 'en', 'abbreviation'],
    ]);
    expect(emittedByConceptId.get(conceptIdForRow(5))!.expressions).toEqual([
      ['CD4++', 'en', 'preferred'],
      ['CD4++ alt kümesi', 'tr', 'preferred'],
      ['CD4PP', 'en', 'abbreviation'],
    ]);
  });
});

