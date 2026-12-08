import { describe, expect, it } from 'vitest';
import {
  buildStagingCollectionExportEnvelope,
  findForbiddenStagingKeyRecursive,
  InMemoryStagingCollectionsStore,
  parseAndValidateStagingRecoveryBundle,
  validateAndBuildAllowlistedCollection,
} from '@/adapters/storage/staging-collections-store';
import {
  buildG04Synthetic2000RowWorkload,
  G04_SCIENTIFIC_CASES_CSV_TEXT,
  projectStagedRowToSharedReviewTarget,
  reconcileStagingCollection,
} from '@/application/staging-reconciliation';
import { digest } from '@/domain/changes';
import { DELIMITED_INTAKE_LIMITS } from '@/domain/delimited-intake';
import {
  GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED,
  stageBoundedGeneralSyntheticDelimitedInput,
} from '@/domain/general-delimited-intake';
import { createEmptySnapshot, type Concept, type Expression, type LibrarySnapshot } from '@/domain/schema';
import {
  appendMappedSourceToCollection,
  computeStagedRowWorkingDigest,
  computeStagingCollectionContentDigest,
  createEmptyStagingCollection,
  detectStagingReimport,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
  renameStagingCollectionRecord,
  resetStagedRowWorkingValuesToOriginal,
  serializeStagingExportEnvelope,
  STAGING_DB_NAME,
  STAGING_EXPORT_FORMAT_VERSION,
  STAGING_LIMITS,
  STAGING_SCHEMA_VERSION,
  updateStagedRowReconciliationDecision,
  updateStagedRowWorkingValues,
  type StagingCollectionRecord,
} from '@/domain/staging-collections';

const NOW = '2026-12-08T12:00:00.000Z';

function makeConcept(params: {
  id: string;
  en?: string;
  tr?: string;
  abbr?: string;
  subjectFields?: string[];
  definition?: string;
  lifecycleStatus?: 'active' | 'archived';
}): { concept: Concept; expressions: Expression[] } {
  const status = params.lifecycleStatus ?? 'active';
  const labels: Concept['labels'] = [];
  if (params.en) labels.push({ language: { kind: 'language', tag: 'en' }, text: params.en });
  if (params.tr) labels.push({ language: { kind: 'language', tag: 'tr' }, text: params.tr });

  const concept: Concept = {
    id: params.id,
    revision: 1,
    lifecycleStatus: status,
    mergedIntoConceptId: null,
    labels,
    subjectFields: params.subjectFields ?? [],
    definitions: params.definition
      ? [
          {
            id: `def-${params.id}`,
            language: { kind: 'language', tag: 'en' },
            text: params.definition,
            evidenceIds: [],
          },
        ]
      : [],
    notes: '',
    domainProfileIds: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  const expressions: Expression[] = [];
  if (params.en) {
    expressions.push({
      id: `expr-${params.id}-en`,
      conceptId: params.id,
      revision: 1,
      lifecycleStatus: status,
      text: params.en,
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      lexicalMetadata: {
        classKind: 'unknown',
        allowlistedAlternates: [],
        blockedForms: [],
        note: '',
        policyRevision: 1,
      },
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  if (params.tr) {
    expressions.push({
      id: `expr-${params.id}-tr`,
      conceptId: params.id,
      revision: 1,
      lifecycleStatus: status,
      text: params.tr,
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      lexicalMetadata: {
        classKind: 'unknown',
        allowlistedAlternates: [],
        blockedForms: [],
        note: '',
        policyRevision: 1,
      },
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
  if (params.abbr) {
    expressions.push({
      id: `expr-${params.id}-abbr`,
      conceptId: params.id,
      revision: 1,
      lifecycleStatus: status,
      text: params.abbr,
      language: { kind: 'shared' },
      role: 'abbreviation',
      lexicalMetadata: {
        classKind: 'unknown',
        allowlistedAlternates: [],
        blockedForms: [],
        note: '',
        policyRevision: 1,
      },
      createdAt: NOW,
      updatedAt: NOW,
    });
  }

  return { concept, expressions };
}

function buildScientificCasesBaselineSnapshot(overrides?: {
  libraryGeneration?: string;
  libraryRevision?: number;
}): LibrarySnapshot {
  const entries = [
    // Supports Cases A, B, D, E (1st CAL concept)
    makeConcept({
      id: 'c-cal-loss',
      en: 'Clinical attachment loss',
      tr: 'Klinik ataşman kaybı',
      abbr: 'CAL',
      subjectFields: ['Periodontology'],
      definition: 'Loss of periodontal connective tissue attachment',
    }),
    // Supports Case E (2nd CAL concept -> ambiguous multi-concept match)
    makeConcept({
      id: 'c-cal-level',
      en: 'Clinical attachment level',
      tr: 'Klinik ataşman seviyesi',
      abbr: 'CAL',
      subjectFields: ['Periodontology'],
      definition: 'Distance from cemento-enamel junction to base of periodontal pocket',
    }),
    // Supports Case C (canonical has EN + TR only; imported adds GCF + Periodontology + definition)
    makeConcept({
      id: 'c-gcf',
      en: 'Gingival crevicular fluid',
      tr: 'Dişeti oluğu sıvısı',
    }),
    // Supports protected notation checks (distinct from P53, CO, CD4++)
    makeConcept({
      id: 'c-p53-gene',
      en: 'p53',
      subjectFields: ['Molecular genetics'],
    }),
    makeConcept({
      id: 'c-co-cobalt',
      en: 'Cobalt',
      tr: 'Kobalt',
      abbr: 'Co',
      subjectFields: ['Chemistry'],
    }),
    makeConcept({
      id: 'c-cd4-plus',
      en: 'CD4+',
      subjectFields: ['Immunology'],
    }),
    // Supports inactive canonical concept target test
    makeConcept({
      id: 'c-archived-legacy',
      en: 'Legacy periodontal index',
      tr: 'Eski periodontal indeks',
      abbr: 'LPI',
      subjectFields: ['Periodontology'],
      lifecycleStatus: 'archived',
    }),
    // Supports single-concept homonym test (abbreviation PD matches Parkinson disease, full term differs)
    makeConcept({
      id: 'c-parkinson',
      en: 'Parkinson disease',
      tr: 'Parkinson hastalığı',
      abbr: 'PD',
      subjectFields: ['Neurology'],
    }),
  ];

  const base = createEmptySnapshot(overrides?.libraryGeneration ?? 'gen-g04-baseline-v1');
  return {
    ...base,
    libraryRevision: overrides?.libraryRevision ?? 12,
    concepts: entries.map((e) => e.concept),
    expressions: entries.flatMap((e) => e.expressions),
  };
}

function build2000ScaleBaselineSnapshot(): LibrarySnapshot {
  const concepts: Concept[] = [];
  const expressions: Expression[] = [];

  const pushEntry = (e: { concept: Concept; expressions: Expression[] }) => {
    concepts.push(e.concept);
    expressions.push(...e.expressions);
  };

  // 300 exact overlaps
  for (let i = 1; i <= 300; i += 1) {
    const code = String(i).padStart(4, '0');
    pushEntry(
      makeConcept({
        id: `scale-ov-${code}`,
        en: `Synthetic exact term ${code}`,
        tr: `Sentetik tam terim ${code}`,
        abbr: `SET${code}`,
        subjectFields: ['Biomedical Engineering'],
        definition: `Synthetic overlap definition ${code}`,
      }),
    );
  }

  // 100 complementary (canonical has EN + TR only; staged supplies Abbr + Subject)
  for (let i = 1; i <= 100; i += 1) {
    const code = String(i).padStart(4, '0');
    pushEntry(
      makeConcept({
        id: `scale-cp-${code}`,
        en: `Synthetic complementary term ${code}`,
        tr: `Sentetik tamamlayıcı terim ${code}`,
      }),
    );
  }

  // 70 conflicting Turkish translations
  for (let i = 1; i <= 70; i += 1) {
    const code = String(i).padStart(4, '0');
    pushEntry(
      makeConcept({
        id: `scale-cf-${code}`,
        en: `Synthetic conflict term ${code}`,
        tr: `Kanonik yerleşik çeviri ${code}`,
      }),
    );
  }

  // 30 ambiguous abbreviations (each AMBxxxx exists on TWO distinct concepts = 60 concepts)
  for (let i = 1; i <= 30; i += 1) {
    const code = String(i).padStart(4, '0');
    pushEntry(
      makeConcept({
        id: `scale-amb-a-${code}`,
        en: `Ambiguous concept alpha ${code}`,
        abbr: `AMB${code}`,
        subjectFields: ['Periodontology'],
      }),
    );
    pushEntry(
      makeConcept({
        id: `scale-amb-b-${code}`,
        en: `Ambiguous concept beta ${code}`,
        abbr: `AMB${code}`,
        subjectFields: ['Periodontology'],
      }),
    );
  }

  const base = createEmptySnapshot('gen-g04-scale-2000');
  return {
    ...base,
    libraryRevision: 50,
    concepts,
    expressions,
  };
}

describe('TF-AI-01 G04 — Staging Collections & Local Reconciliation', () => {
  it('reconciles all mandatory Scientific Cases A–F plus protected notation, Turkish-only, formula guard, intra-duplicates, and conflicting groups', async () => {
    const snapshot = buildScientificCasesBaselineSnapshot();
    const emptyCol = await createEmptyStagingCollection({
      name: 'Periodontology Reconciliation Batch',
      collectionId: 'col-cases-af',
      nowIso: NOW,
    });

    const stageReport = await stageBoundedGeneralSyntheticDelimitedInput(
      G04_SCIENTIFIC_CASES_CSV_TEXT,
      {
        delimiter: ',',
        sourceName: 'g04-scientific-cases.csv',
        allowGeneralSyntheticQualification: true,
      },
    );

    const mapping = inferDefaultCollectionColumnMapping(stageReport.stage.headers);
    const mapped = await mapDelimitedStageToCollectionRows({
      collectionId: emptyCol.collectionId,
      rawStage: stageReport.stage,
      mapping,
      intakeMode: stageReport.mode,
      sourceId: 'src-cases',
      nowIso: NOW,
    });

    const collection = await appendMappedSourceToCollection({
      collection: emptyCol,
      sourceReceipt: mapped.sourceReceipt,
      incomingRows: mapped.rows,
      nowIso: NOW,
    });

    const report = reconcileStagingCollection({
      collection,
      snapshot,
    });

    const byGroup = (gk: string) => {
      const row = collection.rows.find((r) => r.groupKey === gk);
      expect(row, `Row with groupKey ${gk} should exist`).toBeDefined();
      return { row: row!, result: report.rowsById[row!.rowId]! };
    };

    // Case A: Exact potential overlap
    const caseA = byGroup('G04-A');
    expect(caseA.result.classification).toBe('exact-potential-overlap');
    expect(caseA.result.primaryTargetConceptId).toBe('c-cal-loss');
    expect(caseA.result.conflictingFields).toHaveLength(0);

    // Case B: Less complete imported record (EN only -> canonical has richer TR, abbr, subject, definition)
    const caseB = byGroup('G04-B');
    expect(caseB.result.classification).toBe('imported-less-complete');
    expect(caseB.result.primaryTargetConceptId).toBe('c-cal-loss');
    expect(caseB.result.missingFieldsInStaged).toEqual(
      expect.arrayContaining(['tr-expression', 'abbreviation', 'subject-field', 'definition']),
    );

    // Case C: More complete imported record (adds GCF, Periodontology, definition)
    const caseC = byGroup('G04-C');
    expect(caseC.result.classification).toBe('imported-more-complete');
    expect(caseC.result.primaryTargetConceptId).toBe('c-gcf');
    expect(caseC.result.complementaryFieldsInStaged).toEqual(
      expect.arrayContaining(['abbreviation', 'subject-field', 'definition']),
    );

    // Case D: Conflicting Turkish translation (Klinik bağlantı kaybı vs Klinik ataşman kaybı)
    const caseD = byGroup('G04-D');
    expect(caseD.result.classification).toBe('conflicting-field-values');
    expect(caseD.result.primaryTargetConceptId).toBe('c-cal-loss');
    expect(caseD.result.conflictingFields.some((f) => f.fieldKind === 'tr-expression')).toBe(true);

    // Case E: Ambiguous abbreviation CAL across Clinical attachment loss & Clinical attachment level
    const caseE = byGroup('G04-E');
    expect(caseE.result.classification).toBe('ambiguous-multi-concept-match');
    expect(caseE.result.primaryTargetConceptId).toBeNull();
    expect(caseE.result.canonicalMatches.map((m) => m.conceptId).sort()).toEqual([
      'c-cal-level',
      'c-cal-loss',
    ]);

    // Case F: Potentially new concept (Supracrestal tissue attachment)
    const caseF = byGroup('G04-F');
    expect(caseF.result.classification).toBe('potentially-new');
    expect(caseF.result.canonicalMatches).toHaveLength(0);
    expect(caseF.result.hasIntraCollectionDuplicate).toBe(true); // duplicated by G04-F-DUP

    // Turkish-only record
    const trOnly = byGroup('G04-TR-ONLY');
    expect(trOnly.row.isValid).toBe(true);
    expect(trOnly.row.workingValues.enExpression).toBeNull();
    expect(trOnly.row.workingValues.trExpression).toBe('Dişeti çekilmesi');
    expect(trOnly.result.classification).toBe('potentially-new');

    // Protected scientific notation: P53 != p53, CO != Co, CD4++ != CD4+, TNF-α, İ/I/ı/i
    const p53Row = byGroup('G04-P53-PROT');
    expect(p53Row.result.protectedNotation).toBe(true);
    expect(p53Row.result.classification).toBe('potentially-new');
    expect(p53Row.result.canonicalMatches).toHaveLength(0);
    expect(p53Row.result.protectedCaseAdvisoryNotes.length).toBeGreaterThan(0);

    const coRow = byGroup('G04-CO-GAS');
    expect(coRow.result.protectedNotation).toBe(true);
    expect(coRow.result.classification).toBe('potentially-new');
    expect(coRow.result.canonicalMatches).toHaveLength(0);
    expect(coRow.result.protectedCaseAdvisoryNotes.length).toBeGreaterThan(0);

    const cd4ppRow = byGroup('G04-CD4PP');
    expect(cd4ppRow.result.protectedNotation).toBe(true);
    expect(cd4ppRow.result.classification).toBe('potentially-new');
    expect(cd4ppRow.result.canonicalMatches).toHaveLength(0);

    const tnfRow = byGroup('G04-TNF');
    expect(tnfRow.result.protectedNotation).toBe(true);

    const trDotRow = byGroup('G04-TR-DOT');
    expect(trDotRow.result.protectedNotation).toBe(true);
    expect(trDotRow.row.workingValues.enExpression).toBe('İnflamasyon belirteci');
    expect(trDotRow.row.workingValues.trExpression).toBe('Işık mikroskobu / ıslak yayma');

    // Formula-leading string kept inert and flagged
    const formulaRow = byGroup('G04-FORM');
    expect(formulaRow.result.hasFormulaWarning).toBe(true);
    expect(formulaRow.row.workingValues.enExpression).toBe('=SUM(A1:B2)+TNF-α');

    // Conflicting group rows
    const conflictGroupRows = collection.rows.filter((r) => r.groupKey === 'G04-CONFLICT-GRP');
    expect(conflictGroupRows).toHaveLength(2);
    for (const r of conflictGroupRows) {
      expect(report.rowsById[r.rowId]!.hasConflictingGroup).toBe(true);
      expect(report.rowsById[r.rowId]!.classification).toBe('conflicting-field-values');
    }

    // Truthful independent counts (totalRows === 16, distinct groups < totalRows because of G04-CONFLICT-GRP)
    expect(report.counts.totalRows).toBe(16);
    expect(report.counts.conceptGroupCount).toBe(15);
    expect(report.counts.validRows).toBe(16);
    expect(report.counts.invalidRows).toBe(0);

    // Canonical snapshot was strictly NOT mutated
    expect(snapshot.concepts).toHaveLength(8);
    expect(snapshot.libraryRevision).toBe(12);
  });

  it('handles inactive canonical targets, possible homonyms, cross-collection comparison, re-import detection, immutable originals, stale decisions, semantic advisories, and G05 adapter projection', async () => {
    const snapshot = buildScientificCasesBaselineSnapshot();

    const csvA = [
      'concept_group,en_expression,tr_expression,abbreviation,subject_field',
      'INACT-1,Legacy periodontal index,Eski periodontal indeks,LPI,Periodontology',
      'HOM-1,Probing depth,Sondalama derinliği,PD,Periodontology',
      'CROSS-1,Peri-implant mucositis,Peri-implant mukozit,PIM,Implantology',
      'BLANK-ROW,,,,',
    ].join('\n');

    const csvB = [
      'concept_group,en_expression,tr_expression,abbreviation,subject_field',
      'CROSS-B1,Peri-implant mucositis,Peri-implant dişeti iltihabı,PIM,Implantology',
    ].join('\n');

    const stageA = await stageBoundedGeneralSyntheticDelimitedInput(csvA, {
      delimiter: ',',
      sourceName: 'edge-cases-a.csv',
      allowGeneralSyntheticQualification: true,
    });
    const stageB = await stageBoundedGeneralSyntheticDelimitedInput(csvB, {
      delimiter: ',',
      sourceName: 'edge-cases-b.csv',
      allowGeneralSyntheticQualification: true,
    });

    const colA0 = await createEmptyStagingCollection({ name: 'Col A', collectionId: 'col-a', nowIso: NOW });
    const mapA = inferDefaultCollectionColumnMapping(stageA.stage.headers);
    const mappedA = await mapDelimitedStageToCollectionRows({
      collectionId: colA0.collectionId,
      rawStage: stageA.stage,
      mapping: mapA,
      intakeMode: stageA.mode,
      sourceId: 'src-a',
      nowIso: NOW,
    });
    let colA = await appendMappedSourceToCollection({
      collection: colA0,
      sourceReceipt: mappedA.sourceReceipt,
      incomingRows: mappedA.rows,
      nowIso: NOW,
    });

    const colB0 = await createEmptyStagingCollection({ name: 'Col B', collectionId: 'col-b', nowIso: NOW });
    const mapB = inferDefaultCollectionColumnMapping(stageB.stage.headers);
    const mappedB = await mapDelimitedStageToCollectionRows({
      collectionId: colB0.collectionId,
      rawStage: stageB.stage,
      mapping: mapB,
      intakeMode: stageB.mode,
      sourceId: 'src-b',
      nowIso: NOW,
    });
    const colB = await appendMappedSourceToCollection({
      collection: colB0,
      sourceReceipt: mappedB.sourceReceipt,
      incomingRows: mappedB.rows,
      nowIso: NOW,
    });

    // Re-import detection
    expect(
      detectStagingReimport({
        existingSources: colA.sources,
        incomingSourceName: 'edge-cases-a.csv',
        incomingRawByteSha256: mappedA.sourceReceipt.rawByteSha256,
        incomingMappingDigest: mappedA.sourceReceipt.mappingDigest,
      }).kind,
    ).toBe('identical-source-and-mapping');

    expect(
      detectStagingReimport({
        existingSources: colA.sources,
        incomingSourceName: 'edge-cases-a.csv',
        incomingRawByteSha256: mappedA.sourceReceipt.rawByteSha256,
        incomingMappingDigest: 'different-mapping-digest',
      }).kind,
    ).toBe('same-source-changed-mapping');

    expect(
      detectStagingReimport({
        existingSources: colA.sources,
        incomingSourceName: 'edge-cases-a.csv',
        incomingRawByteSha256: 'different-file-sha256',
        incomingMappingDigest: mappedA.sourceReceipt.mappingDigest,
      }).kind,
    ).toBe('changed-source-same-name');

    // Reconcile WITH Col B selected + optional local semantic advisory on CROSS-1
    const crossRow = colA.rows.find((r) => r.groupKey === 'CROSS-1')!;
    const reportWithB = reconcileStagingCollection({
      collection: colA,
      snapshot,
      compareCollections: [colB],
      optionalSemanticSuggestions: [
        {
          rowId: crossRow.rowId,
          conceptId: 'c-gcf',
          similarityScore: 0.78,
          advisoryNote: 'Local vector proximity in periodontology domain',
        },
      ],
    });

    // Inactive canonical target
    const inactRow = colA.rows.find((r) => r.groupKey === 'INACT-1')!;
    expect(reportWithB.rowsById[inactRow.rowId]!.inactiveCanonicalTarget).toBe(true);
    expect(reportWithB.rowsById[inactRow.rowId]!.rationale).toContain('archived');

    // Possible homonym (PD matched Parkinson disease ONLY on abbreviation while full EN differs)
    const homRow = colA.rows.find((r) => r.groupKey === 'HOM-1')!;
    expect(reportWithB.rowsById[homRow.rowId]!.classification).toBe('possible-homonym');

    // Cross-collection overlap with conflicting Turkish translation
    const crossRes = reportWithB.rowsById[crossRow.rowId]!;
    expect(crossRes.hasCrossCollectionOverlap).toBe(true);
    expect(crossRes.crossCollectionMatches).toHaveLength(1);
    expect(crossRes.crossCollectionMatches[0]!.hasFieldConflict).toBe(true);
    // Semantic suggestion is strictly advisory and NEVER overrides potentially-new classification!
    expect(crossRes.classification).toBe('potentially-new');
    expect(crossRes.canonicalMatches).toHaveLength(1);
    expect(crossRes.canonicalMatches[0]!.matchStrength).toBe('advisory-semantic');

    // When Col B is NOT selected, crossCollectionMatches is empty
    const reportWithoutB = reconcileStagingCollection({ collection: colA, snapshot });
    expect(reportWithoutB.rowsById[crossRow.rowId]!.crossCollectionMatches).toHaveLength(0);

    // Invalid / blank row
    const blankRow = colA.rows.find((r) => r.groupKey === 'BLANK-ROW')!;
    expect(blankRow.isValid).toBe(false);
    expect(reportWithB.rowsById[blankRow.rowId]!.classification).toBe('invalid-or-incomplete');

    // Editing workingValues MUST NOT mutate originalValues; Reset restores exact originalValues
    colA = await updateStagedRowWorkingValues({
      collection: colA,
      rowId: crossRow.rowId,
      workingValuesPatch: { trExpression: 'Peri-implant mukoziti (revize)' },
      nowIso: NOW,
    });
    const editedRow = colA.rows.find((r) => r.rowId === crossRow.rowId)!;
    expect(editedRow.workingValues.trExpression).toBe('Peri-implant mukoziti (revize)');
    expect(editedRow.originalValues.trExpression).toBe('Peri-implant mukozit');

    colA = await resetStagedRowWorkingValuesToOriginal({
      collection: colA,
      rowId: crossRow.rowId,
      nowIso: NOW,
    });
    const resetRow = colA.rows.find((r) => r.rowId === crossRow.rowId)!;
    expect(resetRow.workingValues.trExpression).toBe('Peri-implant mukozit');

    // Stale preparatory decision detection after canonical library revision advances
    const crossRowDigest = await computeStagedRowWorkingDigest(crossRow);
    colA = await updateStagedRowReconciliationDecision({
      collection: colA,
      rowIds: [crossRow.rowId],
      decision: {
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'Ready for G05 review',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: crossRowDigest,
      },
      nowIso: NOW,
    });
    const freshReport = reconcileStagingCollection({ collection: colA, snapshot });
    expect(freshReport.rowsById[crossRow.rowId]!.isDecisionStale).toBe(false);

    const newerSnapshot = buildScientificCasesBaselineSnapshot({ libraryRevision: 13 });
    const staleReport = reconcileStagingCollection({ collection: colA, snapshot: newerSnapshot });
    expect(staleReport.rowsById[crossRow.rowId]!.isDecisionStale).toBe(true);
    expect(staleReport.counts.staleDecisionCount).toBe(1);

    // G05 adapter boundary projection (clean, read-only, zero canonical writes)
    const g05Target = projectStagedRowToSharedReviewTarget({
      collection: colA,
      row: colA.rows.find((r) => r.rowId === crossRow.rowId)!,
      reconciliation: freshReport.rowsById[crossRow.rowId]!,
      snapshot,
    });
    expect(g05Target.identity.sourceKind).toBe('staging-collection');
    expect(g05Target.canonicalApplicationStatus).toBe('staged');
    expect(g05Target.displaySurface).toBe('Peri-implant mucositis');

    // Fail-closed general CSV policy preserved
    expect(GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED).toBe(false);
    await expect(
      stageBoundedGeneralSyntheticDelimitedInput(csvA, {
        delimiter: ',',
        sourceName: 'unapproved-user-file.csv',
        allowGeneralSyntheticQualification: false,
      }),
    ).rejects.toThrow(/allowlist/i);
  });

  it('enforces termforge-staging-v1 storage contract: RAM-only default, opt-in save/delete, non-truncation, forbidden keys, non-eviction quotas, corruption purge, CAS conflicts, and SHA-256 export/recovery', async () => {
    expect(STAGING_DB_NAME).toBe('termforge-staging-v1');
    const store = new InMemoryStagingCollectionsStore();

    // 1. RAM-only default: zero durable writes allowed before opt-in
    const initRead = await store.readAll();
    expect(initRead.ok).toBe(true);
    if (!initRead.ok) throw new Error('unreachable');
    expect(initRead.data.meta.persistenceMode).toBe('ram-only');
    expect(initRead.data.collections).toHaveLength(0);

    const col1 = await createEmptyStagingCollection({
      name: 'Saved Batch 1',
      collectionId: 'col-store-1',
      nowIso: NOW,
    });
    const blockedSave = await store.saveCollection({
      expectedStoreEpoch: 0,
      expectedCollectionRevision: null,
      collection: col1,
      nowIso: NOW,
    });
    expect(blockedSave.ok).toBe(false);

    // 2. Explicit opt-in to saved-local-collections
    const optIn = await store.setPersistenceMode({ mode: 'saved-local-collections', nowIso: NOW });
    expect(optIn.ok).toBe(true);
    if (!optIn.ok) throw new Error('unreachable');
    expect(optIn.data.persistenceMode).toBe('saved-local-collections');
    let epoch = optIn.data.storeEpoch;

    const save1 = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: null,
      collection: col1,
      nowIso: NOW,
    });
    expect(save1.ok).toBe(true);
    if (!save1.ok) throw new Error('unreachable');
    epoch = save1.data.storeEpoch;

    // 3. Stale epoch CAS rejected
    const staleEpochSave = await store.saveCollection({
      expectedStoreEpoch: epoch - 1,
      expectedCollectionRevision: col1.collectionRevision,
      collection: col1,
      nowIso: NOW,
    });
    expect(staleEpochSave.ok).toBe(false);
    if (!staleEpochSave.ok) expect(staleEpochSave.errorCode).toBe('EPOCH_CONFLICT');

    // 4. Stale collection revision CAS rejected
    const renamed = await renameStagingCollectionRecord({
      collection: col1,
      newName: 'Saved Batch 1 Renamed',
      nowIso: NOW,
    });
    const staleRevSave = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: 99,
      collection: renamed,
      nowIso: NOW,
    });
    expect(staleRevSave.ok).toBe(false);
    if (!staleRevSave.ok) expect(staleRevSave.errorCode).toBe('REVISION_CONFLICT');

    // 5. Non-truncation: oversized scientific value (>8,192 chars) rejected with OVERSIZED_VALUE
    const oversizedCol: StagingCollectionRecord = {
      ...col1,
      rows: [
        {
          rowId: 'r-oversized',
          collectionId: col1.collectionId,
          sourceId: 's1',
          sourceName: 'test.csv',
          rowNumber: 1,
          startLine: 2,
          endLine: 2,
          groupKey: null,
          originalValues: {
            enExpression: 'A'.repeat(STAGING_LIMITS.maxCellValueLength + 1),
            trExpression: null,
            abbreviation: null,
            subjectField: null,
            definition: null,
            languageTag: 'en',
            expressionRole: null,
            groupKey: null,
            notes: null,
            sourceReference: null,
          },
          workingValues: {
            enExpression: 'A'.repeat(STAGING_LIMITS.maxCellValueLength + 1),
            trExpression: null,
            abbreviation: null,
            subjectField: null,
            definition: null,
            languageTag: 'en',
            expressionRole: null,
            groupKey: null,
            notes: null,
            sourceReference: null,
          },
          wasTransformedOnImport: false,
          hasFormulaWarning: false,
          isProtectedNotation: false,
          unmappedCellCount: 0,
          issues: [],
          isValid: true,
          reconciliationDecision: {
            kind: 'unresolved',
            selectedTargetConceptId: null,
            selectedComplementaryFields: [],
            decisionNote: '',
            decidedAtIso: null,
            decidedAgainstLibraryGeneration: null,
            decidedAgainstLibraryRevision: null,
            decidedAgainstRowDigest: null,
          },
          updatedAtIso: NOW,
        },
      ],
    };
    const oversizedRes = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: col1.collectionRevision,
      collection: oversizedCol,
      nowIso: NOW,
    });
    expect(oversizedRes.ok).toBe(false);
    if (!oversizedRes.ok) expect(oversizedRes.errorCode).toBe('OVERSIZED_VALUE');

    // 6. Recursive forbidden-key rejection
    expect(findForbiddenStagingKeyRecursive({ ok: { nested: { apiKey: 'secret' } } })).toBe('apiKey');
    expect(findForbiddenStagingKeyRecursive({ rawFileText: 'a,b\n1,2' })).toBe('rawFileText');
    expect(findForbiddenStagingKeyRecursive({ rows: [{ prompt: 'hi' }] })).toBe('prompt');
    expect(findForbiddenStagingKeyRecursive({ rows: [{ embedding: [0.1, 0.2] }] })).toBe('embedding');

    // 7. Corrupted record injection & fail-closed auto-purge on read without harming valid collections
    store.injectCorruptedCollectionForTest('corrupted-col', {
      collectionId: 'corrupted-col',
      name: 'Corrupt',
      rawFileText: 'forbidden raw file',
    });
    const afterCorruptRead = await store.readAll();
    expect(afterCorruptRead.ok).toBe(true);
    if (!afterCorruptRead.ok) throw new Error('unreachable');
    expect(afterCorruptRead.data.discardedCorruptedCount).toBe(1);
    expect(afterCorruptRead.data.collections.map((c) => c.collectionId)).toEqual(['col-store-1']);

    // 8. Quota enforcement WITHOUT silent eviction (20 collections max -> 21st rejected)
    for (let i = 2; i <= STAGING_LIMITS.maxRetainedCollections; i += 1) {
      const c = await createEmptyStagingCollection({
        name: `Quota Col ${i}`,
        collectionId: `col-quota-${i}`,
        nowIso: NOW,
      });
      const r = await store.saveCollection({
        expectedStoreEpoch: epoch,
        expectedCollectionRevision: null,
        collection: c,
        nowIso: NOW,
      });
      expect(r.ok).toBe(true);
      if (r.ok) epoch = r.data.storeEpoch;
    }
    const col21 = await createEmptyStagingCollection({
      name: 'Overflow Col 21',
      collectionId: 'col-quota-21',
      nowIso: NOW,
    });
    const overflowRes = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: null,
      collection: col21,
      nowIso: NOW,
    });
    expect(overflowRes.ok).toBe(false);
    if (!overflowRes.ok) expect(overflowRes.errorCode).toBe('QUOTA_EXCEEDED');

    // Existing 20 collections remain completely intact (zero silent eviction)
    const verifyNoEviction = await store.readAll();
    expect(verifyNoEviction.ok && verifyNoEviction.data.collections.length).toBe(20);

    // 9. Independent SHA-256 export & validated recovery envelope
    const exportEnv = await buildStagingCollectionExportEnvelope({
      collections: [col1],
      nowIso: NOW,
    });
    expect(exportEnv.ok).toBe(true);
    if (!exportEnv.ok) throw new Error('unreachable');
    expect(exportEnv.data.formatVersion).toBe(STAGING_EXPORT_FORMAT_VERSION);

    const serialized = serializeStagingExportEnvelope(exportEnv.data);
    const parsedValid = await parseAndValidateStagingRecoveryBundle(serialized);
    expect(parsedValid.ok).toBe(true);

    // Tampered bundle rejected
    const tampered = serialized.replace('Saved Batch 1', 'Tampered Batch');
    const parsedTampered = await parseAndValidateStagingRecoveryBundle(tampered);
    expect(parsedTampered.ok).toBe(false);

    // Canonical backup envelope rejected by staging recovery
    const canonicalBackupRejected = await parseAndValidateStagingRecoveryBundle(
      JSON.stringify({ formatVersion: 'termforge-backup-v2', concepts: [] }),
    );
    expect(canonicalBackupRejected.ok).toBe(false);

    // 10. Switching back to RAM-only clears durable store
    const backToRam = await store.setPersistenceMode({ mode: 'ram-only', nowIso: NOW });
    expect(backToRam.ok).toBe(true);
    const afterRam = await store.readAll();
    expect(afterRam.ok && afterRam.data.collections.length).toBe(0);
  });

  it('qualifies the 2,000-row synthetic reconciliation workload across 3 bounded files (700 + 700 + 600) with exact expected counts and O(N+M) performance', async () => {
    const workload = buildG04Synthetic2000RowWorkload();
    const snapshot = build2000ScaleBaselineSnapshot();

    expect(workload.files).toHaveLength(3);
    expect(workload.files.map((f) => f.rowCount)).toEqual([700, 700, 600]);

    let collection = await createEmptyStagingCollection({
      name: '2,000-Row Scale Qualification Collection',
      collectionId: 'col-scale-2000',
      nowIso: NOW,
    });

    for (const file of workload.files) {
      const byteLen = new TextEncoder().encode(file.rawText).byteLength;
      expect(file.rowCount).toBeLessThanOrEqual(DELIMITED_INTAKE_LIMITS.maxDataRows);
      expect(byteLen).toBeLessThanOrEqual(DELIMITED_INTAKE_LIMITS.maxFileBytes);

      const staged = await stageBoundedGeneralSyntheticDelimitedInput(file.rawText, {
        delimiter: file.delimiter,
        sourceName: file.filename,
        allowGeneralSyntheticQualification: true,
      });
      const mapping = inferDefaultCollectionColumnMapping(staged.stage.headers);
      const mapped = await mapDelimitedStageToCollectionRows({
        collectionId: collection.collectionId,
        rawStage: staged.stage,
        mapping,
        intakeMode: staged.mode,
        sourceId: `src-scale-${file.fileIndex}`,
        nowIso: NOW,
      });
      collection = await appendMappedSourceToCollection({
        collection,
        sourceReceipt: mapped.sourceReceipt,
        incomingRows: mapped.rows,
        nowIso: NOW,
      });
    }

    expect(collection.sources).toHaveLength(3);
    expect(collection.rows).toHaveLength(2000);

    const report = reconcileStagingCollection({ collection, snapshot });

    expect(report.counts.totalRows).toBe(workload.expectedCounts.totalRows);
    expect(report.counts.exactOverlapCount).toBe(workload.expectedCounts.exactOverlap);
    expect(report.counts.moreCompleteCount).toBe(workload.expectedCounts.moreComplete);
    expect(report.counts.conflictingCount).toBe(workload.expectedCounts.conflicting);
    expect(report.counts.ambiguousCount).toBe(workload.expectedCounts.ambiguous);
    expect(report.counts.potentiallyNewCount).toBe(workload.expectedCounts.potentiallyNew);
    expect(report.counts.invalidRows).toBe(0);
    // O(N + M) local reconciliation should finish well under 2 seconds even in CI
    expect(report.elapsedMs).toBeLessThan(2000);
  });

  it('G04-F01: enforces create-only vs update-existing write semantics, NOT_FOUND on deleted collection, generation mismatch, and atomic saved-mode switch', async () => {
    const store = new InMemoryStagingCollectionsStore();
    const optIn = await store.setPersistenceMode({ mode: 'saved-local-collections', nowIso: NOW });
    if (!optIn.ok) throw new Error('opt-in failed');
    let epoch = optIn.data.storeEpoch;

    const col1 = await createEmptyStagingCollection({
      name: 'Concurrency Col',
      collectionId: 'col-f01-1',
      nowIso: NOW,
    });
    const created = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: null,
      writeMode: 'create-only',
      collection: col1,
      nowIso: NOW,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error('create failed');
    epoch = created.data.storeEpoch;

    // Duplicate create-only MUST fail even if expectedCollectionRevision is null
    const dupCreate = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: null,
      writeMode: 'create-only',
      collection: col1,
      nowIso: NOW,
    });
    expect(dupCreate.ok).toBe(false);
    if (!dupCreate.ok) expect(dupCreate.errorCode).toBe('REVISION_CONFLICT');

    // Update with wrong collectionGeneration MUST fail
    const renamedWrongGen = {
      ...(await renameStagingCollectionRecord({ collection: col1, newName: 'New Name', nowIso: NOW })),
    };
    const wrongGenSave = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: col1.collectionRevision,
      expectedCollectionGeneration: 'stale-gen-id',
      writeMode: 'update-existing',
      collection: renamedWrongGen,
      nowIso: NOW,
    });
    expect(wrongGenSave.ok).toBe(false);
    if (!wrongGenSave.ok) expect(wrongGenSave.errorCode).toBe('REVISION_CONFLICT');

    // Delete collection, then try to save update -> MUST return NOT_FOUND (no resurrection!)
    const delRes = await store.deleteCollection({
      expectedStoreEpoch: epoch,
      collectionId: col1.collectionId,
      nowIso: NOW,
    });
    expect(delRes.ok).toBe(true);
    if (!delRes.ok) throw new Error('delete failed');
    epoch = delRes.data.storeEpoch;

    const resurrectAttempt = await store.saveCollection({
      expectedStoreEpoch: epoch,
      expectedCollectionRevision: col1.collectionRevision,
      expectedCollectionGeneration: col1.collectionGeneration,
      writeMode: 'update-existing',
      collection: renamedWrongGen,
      nowIso: NOW,
    });
    expect(resurrectAttempt.ok).toBe(false);
    if (!resurrectAttempt.ok) expect(resurrectAttempt.errorCode).toBe('NOT_FOUND');

    // Atomic enableSavedModeWithCollections rolls back completely on quota failure
    await store.setPersistenceMode({ mode: 'ram-only', nowIso: NOW });
    const tooManyCols = await Promise.all(
      Array.from({ length: 21 }, (_, idx) =>
        createEmptyStagingCollection({
          name: `Atomic Col ${idx}`,
          collectionId: `atomic-${idx}`,
          nowIso: NOW,
        }),
      ),
    );
    const atomicFail = await store.enableSavedModeWithCollections({
      collections: tooManyCols,
      nowIso: NOW,
    });
    expect(atomicFail.ok).toBe(false);
    if (!atomicFail.ok) expect(atomicFail.errorCode).toBe('QUOTA_EXCEEDED');
    const afterAtomicFail = await store.readAll();
    expect(afterAtomicFail.ok && afterAtomicFail.data.meta.persistenceMode).toBe('ram-only');
  });

  it('G04-F02 & G04-F03: fail-closed validation rejects forged recovery provenance, tampered contentDigest, invalid enums/timestamps/columns, and source/row mismatches', async () => {
    const baseCol = await createEmptyStagingCollection({
      name: 'Valid Base',
      collectionId: 'col-f03-1',
      nowIso: NOW,
    });
    const staged = await stageBoundedGeneralSyntheticDelimitedInput(G04_SCIENTIFIC_CASES_CSV_TEXT, {
      delimiter: ',',
      sourceName: 'g04-scientific-reconciliation-cases.csv',
      allowGeneralSyntheticQualification: true,
    });
    const mapping = inferDefaultCollectionColumnMapping(staged.stage.headers);
    const mapped = await mapDelimitedStageToCollectionRows({
      collectionId: baseCol.collectionId,
      rawStage: staged.stage,
      mapping,
      intakeMode: staged.mode,
      sourceId: 'src-valid',
      nowIso: NOW,
    });
    const fullCol = await appendMappedSourceToCollection({
      collection: baseCol,
      sourceReceipt: mapped.sourceReceipt,
      incomingRows: mapped.rows,
      nowIso: NOW,
    });

    // 1. Bad timestamp rejected fail-closed
    const badTs = validateAndBuildAllowlistedCollection({
      ...fullCol,
      createdAtIso: 'not-a-timestamp',
    });
    expect(badTs.ok).toBe(false);

    // 2. Bad hex contentDigest rejected fail-closed
    const badHex = validateAndBuildAllowlistedCollection({
      ...fullCol,
      contentDigest: 'not-64-hex',
    });
    expect(badHex.ok).toBe(false);

    // 3. Invalid enum decision kind rejected without silent coercion
    const badEnum = validateAndBuildAllowlistedCollection({
      ...fullCol,
      rows: [
        {
          ...fullCol.rows[0]!,
          reconciliationDecision: {
            ...fullCol.rows[0]!.reconciliationDecision,
            kind: 'invented-kind' as unknown as 'unresolved',
          },
        },
        ...fullCol.rows.slice(1),
      ],
    });
    expect(badEnum.ok).toBe(false);

    // 4. Out-of-bounds column index rejected
    const badColIdx = validateAndBuildAllowlistedCollection({
      ...fullCol,
      sources: [
        {
          ...fullCol.sources[0]!,
          mapping: {
            ...fullCol.sources[0]!.mapping,
            enExpressionColumnIndex: 32,
          },
        },
      ],
    });
    expect(badColIdx.ok).toBe(false);

    // 5. Source rowCount mismatch rejected
    const badRowCount = validateAndBuildAllowlistedCollection({
      ...fullCol,
      sources: [
        {
          ...fullCol.sources[0]!,
          rowCount: 999,
        },
      ],
    });
    expect(badRowCount.ok).toBe(false);

    // 6. Forged untrusted CSV inside BOTH re-signed contentDigest AND outer SHA-256 recovery envelope rejected fail-closed
    const forgedColUnsigned: StagingCollectionRecord = {
      ...fullCol,
      sources: [
        {
          ...fullCol.sources[0]!,
          intakeMode: 'bounded-general-synthetic-qualification',
          rawByteSha256: 'f'.repeat(64), // unknown arbitrary file digest
        },
      ],
    };
    const forgedCol: StagingCollectionRecord = {
      ...forgedColUnsigned,
      contentDigest: await computeStagingCollectionContentDigest(forgedColUnsigned),
    };
    const forgedPayload = {
      formatVersion: STAGING_EXPORT_FORMAT_VERSION,
      schemaVersion: STAGING_SCHEMA_VERSION,
      exportedAtIso: NOW,
      collections: [forgedCol],
    };
    const forgedEnvelope = JSON.stringify({
      ...forgedPayload,
      digest: await digest(forgedPayload),
    });
    const forgedResult = await parseAndValidateStagingRecoveryBundle(forgedEnvelope);
    expect(forgedResult.ok).toBe(false);
    if (!forgedResult.ok) expect(forgedResult.errorMessage).toMatch(/GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED/i);

    // 7. Re-signed tampered row contentDigest inside valid outer SHA-256 recovery envelope rejected
    const tamperedInnerCol: StagingCollectionRecord = {
      ...fullCol,
      rows: [
        {
          ...fullCol.rows[0]!,
          workingValues: {
            ...fullCol.rows[0]!.workingValues,
            enExpression: 'Mutated After Digest',
          },
        },
        ...fullCol.rows.slice(1),
      ],
    };
    const tamperedInnerPayload = {
      formatVersion: STAGING_EXPORT_FORMAT_VERSION,
      schemaVersion: STAGING_SCHEMA_VERSION,
      exportedAtIso: NOW,
      collections: [tamperedInnerCol],
    };
    const tamperedInnerEnvelope = JSON.stringify({
      ...tamperedInnerPayload,
      digest: await digest(tamperedInnerPayload),
    });
    const tamperedInnerRes = await parseAndValidateStagingRecoveryBundle(tamperedInnerEnvelope);
    expect(tamperedInnerRes.ok).toBe(false);
    if (!tamperedInnerRes.ok) expect(tamperedInnerRes.errorMessage).toMatch(/contentDigest/i);

    // 8. InMemoryStagingCollectionsStore.readAll() purges records with tampered contentDigest
    const memStore = new InMemoryStagingCollectionsStore();
    await memStore.setPersistenceMode({ mode: 'saved-local-collections', nowIso: NOW });
    memStore.injectCorruptedCollectionForTest(tamperedInnerCol.collectionId, tamperedInnerCol);
    const purgedRead = await memStore.readAll();
    expect(purgedRead.ok).toBe(true);
    if (purgedRead.ok) {
      expect(purgedRead.data.discardedCorruptedCount).toBe(1);
      expect(purgedRead.data.collections).toHaveLength(0);
    }
  });

  it('G04-F04: detects stale decisions across working edit, collectionGeneration change, target revision/deletion, and produces invariant per-row target digests', async () => {
    const snapshot = buildScientificCasesBaselineSnapshot({ libraryRevision: 12 });
    const baseCol = await createEmptyStagingCollection({
      name: 'Freshness Col',
      collectionId: 'col-f04-1',
      nowIso: NOW,
    });
    const staged = await stageBoundedGeneralSyntheticDelimitedInput(G04_SCIENTIFIC_CASES_CSV_TEXT, {
      delimiter: ',',
      sourceName: 'g04-scientific-reconciliation-cases.csv',
      allowGeneralSyntheticQualification: true,
    });
    const mapping = inferDefaultCollectionColumnMapping(staged.stage.headers);
    const mapped = await mapDelimitedStageToCollectionRows({
      collectionId: baseCol.collectionId,
      rawStage: staged.stage,
      mapping,
      intakeMode: staged.mode,
      sourceId: 'src-f04',
      nowIso: NOW,
    });
    let col = await appendMappedSourceToCollection({
      collection: baseCol,
      sourceReceipt: mapped.sourceReceipt,
      incomingRows: mapped.rows,
      nowIso: NOW,
    });

    const rowB = col.rows.find((r) => r.groupKey === 'G04-C')!;
    const rowC = col.rows.find((r) => r.groupKey === 'G04-D')!;
    const rowBDigestBefore = await computeStagedRowWorkingDigest(rowB);

    col = await updateStagedRowReconciliationDecision({
      collection: col,
      rowIds: [rowB.rowId],
      decision: {
        kind: 'prepare-complementary-fields',
        selectedTargetConceptId: 'c-gcf',
        selectedComplementaryFields: ['abbreviation', 'definition'],
        decisionNote: 'Match Case C',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
        decidedAgainstLibraryRevision: snapshot.libraryRevision,
        decidedAgainstRowDigest: rowBDigestBefore,
        decidedAgainstSourceId: rowB.sourceId,
        decidedAgainstMappingDigest: col.sources[0]!.mappingDigest,
        decidedAgainstCollectionGeneration: col.collectionGeneration,
        decidedAgainstTargetConceptId: 'c-gcf',
        decidedAgainstTargetRevision: 1,
      },
      nowIso: NOW,
    });

    const initialReport = reconcileStagingCollection({ collection: col, snapshot });
    expect(initialReport.rowsById[rowB.rowId]!.isDecisionStale).toBe(false);

    // Per-row identity.contentDigest for rowB MUST be independent of unrelated rowC edits
    const targetBBefore = projectStagedRowToSharedReviewTarget({
      collection: col,
      row: col.rows.find((r) => r.rowId === rowB.rowId)!,
      reconciliation: initialReport.rowsById[rowB.rowId]!,
      snapshot,
    });
    const colEditedOtherRow = await updateStagedRowWorkingValues({
      collection: col,
      rowId: rowC.rowId,
      workingValuesPatch: { definition: 'Unrelated sibling row edit' },
      nowIso: NOW,
    });
    const editedOtherReport = reconcileStagingCollection({ collection: colEditedOtherRow, snapshot });
    const targetBAfterUnrelated = projectStagedRowToSharedReviewTarget({
      collection: colEditedOtherRow,
      row: colEditedOtherRow.rows.find((r) => r.rowId === rowB.rowId)!,
      reconciliation: editedOtherReport.rowsById[rowB.rowId]!,
      snapshot,
    });
    expect(targetBAfterUnrelated.identity.contentDigest).toBe(targetBBefore.identity.contentDigest);
    expect(editedOtherReport.rowsById[rowB.rowId]!.isDecisionStale).toBe(false);

    // Editing rowB's own working values MUST mark rowB's decision stale even if snapshot revision didn't change
    const colEditedRowB = await updateStagedRowWorkingValues({
      collection: col,
      rowId: rowB.rowId,
      workingValuesPatch: { trExpression: 'Changed Working Value' },
      nowIso: NOW,
    });
    const reportAfterRowEdit = reconcileStagingCollection({ collection: colEditedRowB, snapshot });
    expect(reportAfterRowEdit.rowsById[rowB.rowId]!.isDecisionStale).toBe(true);
    expect(reportAfterRowEdit.rowsById[rowB.rowId]!.staleDecisionReason).toMatch(/working values/i);

    // Changing collectionGeneration marks decision stale
    const colDiffGen: StagingCollectionRecord = {
      ...col,
      collectionGeneration: 'gen-regenerated',
    };
    const reportDiffGen = reconcileStagingCollection({ collection: colDiffGen, snapshot });
    expect(reportDiffGen.rowsById[rowB.rowId]!.isDecisionStale).toBe(true);
    expect(reportDiffGen.rowsById[rowB.rowId]!.staleDecisionReason).toMatch(/generation/i);

    // Target concept archival/revision bump marks decision stale even at same libraryRevision if concept changed
    const archivedTargetSnapshot: LibrarySnapshot = {
      ...snapshot,
      concepts: snapshot.concepts.map((c) =>
        c.id === 'c-gcf' ? { ...c, revision: 2, lifecycleStatus: 'archived' as const } : c,
      ),
    };
    const reportArchivedTarget = reconcileStagingCollection({
      collection: col,
      snapshot: archivedTargetSnapshot,
    });
    expect(reportArchivedTarget.rowsById[rowB.rowId]!.isDecisionStale).toBe(true);
    expect(reportArchivedTarget.rowsById[rowB.rowId]!.staleDecisionReason).toMatch(/archived/i);

    const revBumpedTargetSnapshot: LibrarySnapshot = {
      ...snapshot,
      concepts: snapshot.concepts.map((c) => (c.id === 'c-gcf' ? { ...c, revision: 2 } : c)),
    };
    const reportRevBumped = reconcileStagingCollection({
      collection: col,
      snapshot: revBumpedTargetSnapshot,
    });
    expect(reportRevBumped.rowsById[rowB.rowId]!.isDecisionStale).toBe(true);
    expect(reportRevBumped.rowsById[rowB.rowId]!.staleDecisionReason).toMatch(/changed from rev 1 to rev 2/i);
  });
});
