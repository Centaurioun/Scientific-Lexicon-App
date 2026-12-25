import { describe, expect, it } from 'vitest';
import {
  appendMappedSourceToCollection,
  computeStagedRowWorkingDigestSync,
  createEmptyStagingCollection,
  hasProtectedScientificNotationInValues,
  hasTurkishCaseSensitiveGuard,
  inferDefaultCollectionColumnMapping,
  isProtectedScientificSymbolSurface,
  mapDelimitedStageToCollectionRows,
  updateStagedRowReconciliationDecision,
  updateStagedRowWorkingValues,
  type StagingCollectionRecord,
} from '@/domain/staging-collections';
import { stageBoundedGeneralSyntheticDelimitedInput } from '@/domain/general-delimited-intake';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import { reconcileStagingCollection } from '@/application/staging-reconciliation';
import { buildStagingPromotionPlan } from '@/application/staging-promotion/planning';
import {
  buildSharedReviewEvaluationsFromStagingReview,
  selectStagingAiReviewScope,
} from '@/application/staging-ai-review';
import { verifyProtectedScientificNotation } from '@/application/shared-terminology-review';
import { projectSharedReviewInbox } from '@/application/review-inbox-projection';

const NOW = '2026-12-24T12:00:00.000Z';

async function stageCsvIntoCollection(
  csvText: string,
  name = 'Turkish & Symbol Separation Test',
): Promise<StagingCollectionRecord> {
  const empty = await createEmptyStagingCollection({ name, nowIso: NOW });
  const staged = await stageBoundedGeneralSyntheticDelimitedInput(csvText, {
    delimiter: ',',
    sourceName: 'synthetic-turkish-symbol.csv',
    allowGeneralSyntheticQualification: true,
  });
  const mapping = inferDefaultCollectionColumnMapping(staged.stage.headers);
  const { sourceReceipt, rows } = await mapDelimitedStageToCollectionRows({
    collectionId: empty.collectionId,
    rawStage: staged.stage,
    mapping,
    intakeMode: staged.mode,
    nowIso: NOW,
  });
  return appendMappedSourceToCollection({
    collection: empty,
    sourceReceipt,
    incomingRows: rows,
    nowIso: NOW,
  });
}

describe('Separate symbol classification from Turkish case guards', () => {
  it('1. Pure helpers separate scientific symbols from Turkish prose and keep Turkish İ/I case guards', () => {
    // Ordinary Turkish prose terms must NOT be classified as scientific symbols
    for (const prose of [
      'İmmünoloji',
      'Işık mikroskobu',
      'Tümör nekroz faktörü alfa',
      'Periodontal kök hücre',
      'Immunology',
      'Tumor necrosis factor alpha',
      'Light microscope',
    ]) {
      expect(isProtectedScientificSymbolSurface(prose), `prose: ${prose}`).toBe(false);
    }

    // Genuine scientific symbols MUST be classified as scientific symbols
    for (const symbol of ['TNF-α', 'p53', 'P53', 'Na+/K+', 'CD4+', 'CD4++', 'IL-6', 'Co', 'CO', 'mRNA']) {
      expect(isProtectedScientificSymbolSurface(symbol), `symbol: ${symbol}`).toBe(true);
    }

    // Turkish İ/I/ı case-sensitivity guard catches Turkish dotted/dotless I words without flagging English prose
    expect(hasTurkishCaseSensitiveGuard('İmmünoloji')).toBe(true);
    expect(hasTurkishCaseSensitiveGuard('Işık mikroskobu')).toBe(true);
    expect(hasTurkishCaseSensitiveGuard('Irmak', 'tr')).toBe(true);
    expect(hasTurkishCaseSensitiveGuard('Immunology', 'en')).toBe(false);
    expect(hasTurkishCaseSensitiveGuard('TNF-α', 'en')).toBe(false);
  });

  it('2. Promoting Turkish prose rows (İmmünoloji, Işık mikroskobu) assigns classKind: "unknown" to every expression', async () => {
    const snapshot = createEmptySnapshot('gen-tr-prose');
    let collection = await stageCsvIntoCollection(
      [
        'en_term,tr_term,subject_field',
        'Immunology,İmmünoloji,Immunology',
        'Light microscope,Işık mikroskobu,Optics',
      ].join('\n'),
    );

    expect(collection.rows[0]!.isProtectedNotation).toBe(false);
    expect(collection.rows[1]!.isProtectedNotation).toBe(false);

    const rec = reconcileStagingCollection({ collection, snapshot });
    expect(rec.counts.protectedNotationCount).toBe(0);
    expect(rec.rowsById[collection.rows[0]!.rowId]!.protectedNotation).toBe(false);
    expect(rec.rowsById[collection.rows[1]!.rowId]!.protectedNotation).toBe(false);

    for (const row of collection.rows) {
      collection = await updateStagedRowReconciliationDecision({
        collection,
        rowIds: [row.rowId],
        decision: {
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          selectedComplementaryFields: [],
          decisionNote: 'Promote clean Turkish prose',
          decidedAtIso: NOW,
          decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
          decidedAgainstLibraryRevision: snapshot.libraryRevision,
          decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
        },
        nowIso: NOW,
      });
    }

    const plan = buildStagingPromotionPlan({ collection, snapshot, nowIso: NOW });
    const allOps = plan.batches.flatMap((b) => b.batchPayload.ops);
    const exprClasses = allOps
      .filter((op) => op.kind === 'createConcept' || op.kind === 'addExpression')
      .map((op) => {
        const expr = op.kind === 'createConcept' ? op.firstExpression : op.expression;
        return [expr.text, expr.lexicalMetadata.classKind] as const;
      });

    expect(exprClasses).toEqual([
      ['Immunology', 'unknown'],
      ['İmmünoloji', 'unknown'],
      ['Light microscope', 'unknown'],
      ['Işık mikroskobu', 'unknown'],
    ]);
  });

  it('3. Mixed prose+symbol rows assign classKind: "scientific-symbol" ONLY to the symbol expression (create & enrich)', async () => {
    const existingConcept = createConceptRecord({
      id: 'c-sodium-pump',
      subjectFields: ['Physiology'],
      createdAt: NOW,
      updatedAt: NOW,
    });
    const existingEnExpr = createExpressionRecord({
      id: 'e-sodium-pump-en',
      conceptId: existingConcept.id,
      text: 'Sodium potassium pump',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: NOW,
      updatedAt: NOW,
    });
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot('gen-mixed-rows'),
      concepts: [existingConcept],
      expressions: [existingEnExpr],
    };

    let collection = await stageCsvIntoCollection(
      [
        'en_term,tr_term,abbr,subject_field',
        'Tumor necrosis factor alpha,Tümör nekroz faktörü alfa,TNF-α,Immunology',
        'Tumor protein,Tümör baskılayıcı protein,p53,Oncology',
        'Helper lymphocyte marker,Yardımcı lenfosit belirteci,CD4+,Immunology',
        'Sodium potassium pump,Sodyum potasyum pompası,Na+/K+,Physiology',
      ].join('\n'),
    );

    // Every row has a genuine symbol in abbreviation, so row-level active flag is true
    for (const row of collection.rows) {
      expect(row.isProtectedNotation).toBe(true);
    }

    const rec = reconcileStagingCollection({ collection, snapshot });
    expect(rec.counts.protectedNotationCount).toBe(4);

    // Rows 0..2: create-new-concept; Row 3: link-existing-concept (enrich)
    for (let i = 0; i < 3; i += 1) {
      const row = collection.rows[i]!;
      collection = await updateStagedRowReconciliationDecision({
        collection,
        rowIds: [row.rowId],
        decision: {
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          selectedComplementaryFields: [],
          decisionNote: 'Promote mixed prose+symbol row',
          decidedAtIso: NOW,
          decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
          decidedAgainstLibraryRevision: snapshot.libraryRevision,
          decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
        },
        nowIso: NOW,
      });
    }

    const enrichRow = collection.rows[3]!;
    collection = await updateStagedRowReconciliationDecision({
      collection,
      rowIds: [enrichRow.rowId],
      decision: {
        kind: 'prepare-complementary-fields',
        selectedTargetConceptId: existingConcept.id,
        selectedComplementaryFields: ['tr-expression', 'abbreviation'],
        decisionNote: 'Enrich existing concept with TR prose and Na+/K+ symbol',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(enrichRow),
        decidedAgainstTargetConceptId: existingConcept.id,
        decidedAgainstTargetRevision: existingConcept.revision,
      },
      nowIso: NOW,
    });

    const plan = buildStagingPromotionPlan({ collection, snapshot, nowIso: NOW });
    const allOps = plan.batches.flatMap((b) => b.batchPayload.ops);
    const exprClassMap = new Map<string, string>();
    for (const op of allOps) {
      if (op.kind === 'createConcept') {
        exprClassMap.set(op.firstExpression.text, op.firstExpression.lexicalMetadata.classKind);
      } else if (op.kind === 'addExpression') {
        exprClassMap.set(op.expression.text, op.expression.lexicalMetadata.classKind);
      }
    }

    // Prose expressions must remain 'unknown'
    expect(exprClassMap.get('Tumor necrosis factor alpha')).toBe('unknown');
    expect(exprClassMap.get('Tümör nekroz faktörü alfa')).toBe('unknown');
    expect(exprClassMap.get('Tumor protein')).toBe('unknown');
    expect(exprClassMap.get('Tümör baskılayıcı protein')).toBe('unknown');
    expect(exprClassMap.get('Helper lymphocyte marker')).toBe('unknown');
    expect(exprClassMap.get('Yardımcı lenfosit belirteci')).toBe('unknown');
    expect(exprClassMap.get('Sodyum potasyum pompası')).toBe('unknown');

    // Genuine scientific symbols must be 'scientific-symbol'
    expect(exprClassMap.get('TNF-α')).toBe('scientific-symbol');
    expect(exprClassMap.get('p53')).toBe('scientific-symbol');
    expect(exprClassMap.get('CD4+')).toBe('scientific-symbol');
    expect(exprClassMap.get('Na+/K+')).toBe('scientific-symbol');
  });

  it('4. Editing workingValues to replace a symbol with prose clears isProtectedNotation while preserving immutable originalValues', async () => {
    const snapshot = createEmptySnapshot('gen-edit-clear');
    const initial = await stageCsvIntoCollection(
      ['en_term,tr_term,abbr', 'p53,p53 proteini,TP53'].join('\n'),
    );
    const row = initial.rows[0]!;
    expect(row.isProtectedNotation).toBe(true);
    expect(row.originalValues.enExpression).toBe('p53');

    const edited = await updateStagedRowWorkingValues({
      collection: initial,
      rowId: row.rowId,
      workingValuesPatch: {
        enExpression: 'Tumor suppressor protein',
        trExpression: 'Tümör baskılayıcı protein',
        abbreviation: null,
      },
      nowIso: NOW,
    });

    const updatedRow = edited.rows[0]!;
    // originalValues stays strictly immutable
    expect(updatedRow.originalValues.enExpression).toBe('p53');
    expect(updatedRow.originalValues.trExpression).toBe('p53 proteini');
    expect(updatedRow.originalValues.abbreviation).toBe('TP53');

    // Active workingValues no longer contains a symbol -> flag clears everywhere
    expect(hasProtectedScientificNotationInValues(updatedRow.workingValues)).toBe(false);
    expect(updatedRow.isProtectedNotation).toBe(false);

    const rec = reconcileStagingCollection({ collection: edited, snapshot });
    expect(rec.counts.protectedNotationCount).toBe(0);
    expect(rec.rowsById[updatedRow.rowId]!.protectedNotation).toBe(false);

    const scope = selectStagingAiReviewScope({
      collection: edited,
      reconciliationReport: rec,
      snapshot,
      scopeMode: 'selected-rows',
      selectedRowIds: new Set([updatedRow.rowId]),
      objective: 'fill-missing',
      providerId: 'gemini',
      modelId: 'local-reconciler-v1',
    });
    const evals = buildSharedReviewEvaluationsFromStagingReview({
      collection: edited,
      recommendations: [],
      targets: scope.selectedTargets,
      snapshot,
      objective: 'fill-missing',
      deepReview: false,
      providerId: 'gemini',
      isLocalDeterministic: true,
    });

    expect(evals[0]!.isProtected).toBe(false);
    expect(evals[0]!.fieldProposals.every((fp) => !fp.isProtectedNotation)).toBe(true);

    const inbox = projectSharedReviewInbox({
      savedTargets: [],
      evaluations: evals,
      receipts: [],
      activeLibraryGeneration: snapshot.libraryGeneration,
      activeObjective: 'fill-missing',
    });
    expect(inbox.items[0]!.hasConflictOrProtectedWarning).toBe(false);
  });

  it('5. AI review rejects Turkish İ/I case folding while non-conflicting Turkish prose has no false inbox warnings', async () => {
    // Direct notation check: İ -> I and I -> i folding must be flagged as violations
    const dottedFold = verifyProtectedScientificNotation({
      originalSurface: 'İmmünoloji',
      proposedSurface: 'Immunoloji',
      languageTag: 'tr',
    });
    expect(dottedFold.hasViolation).toBe(true);
    expect(dottedFold.reason).toMatch(/Turkish casing conflict/i);

    const dotlessFold = verifyProtectedScientificNotation({
      originalSurface: 'Işık mikroskobu',
      proposedSurface: 'işık mikroskobu',
      languageTag: 'tr',
    });
    expect(dotlessFold.hasViolation).toBe(true);
    expect(dotlessFold.reason).toMatch(/Turkish casing conflict/i);

    // Non-conflicting Turkish prose must NOT be flagged as a protected scientific symbol
    const cleanCheck = verifyProtectedScientificNotation({
      originalSurface: 'İmmünoloji',
      proposedSurface: null,
      languageTag: 'tr',
    });
    expect(cleanCheck.isProtected).toBe(false);
    expect(cleanCheck.hasTurkishCaseGuard).toBe(true);
    expect(cleanCheck.hasViolation).toBe(false);

    const snapshot = createEmptySnapshot('gen-ai-tr');
    const collection = await stageCsvIntoCollection(
      [
        'en_term,tr_term,subject_field',
        'Immunology,İmmünoloji,Immunology',
        'Light microscope,Işık mikroskobu,Optics',
      ].join('\n'),
    );
    const rec = reconcileStagingCollection({ collection, snapshot });
    const scope = selectStagingAiReviewScope({
      collection,
      reconciliationReport: rec,
      snapshot,
      scopeMode: 'selected-rows',
      selectedRowIds: new Set(collection.rows.map((r) => r.rowId)),
      objective: 'audit-existing',
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });

    const rowImm = collection.rows[0]!;
    const rowLight = collection.rows[1]!;

    // Row 0: AI attempts to fold İmmünoloji -> Immunoloji (MUST conflict); Row 1: AI keeps exact Turkish prose (MUST NOT warn)
    const evals = buildSharedReviewEvaluationsFromStagingReview({
      collection,
      recommendations: [
        {
          groupKey: rowImm.rowId,
          recommendedAction: 'approve-create-concept',
          rationale: 'Audited row',
          fieldProposals: [
            { fieldKind: 'en-expression', proposedValue: 'Immunology', rationale: 'Unchanged' },
            { fieldKind: 'tr-expression', proposedValue: 'Immunoloji', rationale: 'ASCII folded' },
          ],
        },
        {
          groupKey: rowLight.rowId,
          recommendedAction: 'approve-create-concept',
          rationale: 'Audited row',
          fieldProposals: [
            { fieldKind: 'en-expression', proposedValue: 'Light microscope', rationale: 'Unchanged' },
            { fieldKind: 'tr-expression', proposedValue: 'Işık mikroskobu', rationale: 'Unchanged' },
          ],
        },
      ],
      targets: scope.selectedTargets,
      snapshot,
      objective: 'audit-existing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });

    const evImm = evals.find((e) => e.identity.targetId === rowImm.rowId)!;
    const evLight = evals.find((e) => e.identity.targetId === rowLight.rowId)!;

    const immTrProposal = evImm.fieldProposals.find((fp) => fp.fieldKind === 'tr-expression')!;
    const immEnProposal = evImm.fieldProposals.find((fp) => fp.fieldKind === 'en-expression')!;
    expect(immTrProposal.status).toBe('conflict-flagged');
    expect(immTrProposal.hasConflict).toBe(true);
    expect(immTrProposal.conflictReason).toMatch(/Turkish casing conflict/i);
    // Unrelated EN prose field on the same row stays clean
    expect(immEnProposal.hasConflict).toBe(false);
    expect(immEnProposal.isProtectedNotation).toBe(false);

    // Row 1 (clean non-conflicting Turkish prose): zero conflicts, zero protected-symbol warnings
    expect(evLight.hasAnyConflict).toBe(false);
    expect(evLight.isProtected).toBe(false);
    expect(evLight.fieldProposals.every((fp) => !fp.hasConflict && !fp.isProtectedNotation)).toBe(true);

    const inbox = projectSharedReviewInbox({
      savedTargets: [],
      evaluations: evals,
      receipts: [],
      activeLibraryGeneration: snapshot.libraryGeneration,
      activeObjective: 'audit-existing',
    });
    const immItem = inbox.items.find((i) => i.targetId === rowImm.rowId)!;
    const lightItem = inbox.items.find((i) => i.targetId === rowLight.rowId)!;

    expect(immItem.hasConflictOrProtectedWarning).toBe(true);
    expect(lightItem.hasConflictOrProtectedWarning).toBe(false);
  });
});
