import { describe, expect, it } from 'vitest';
import { parseMarkdownDocument } from '@/adapters/documents/markdown';
import {
  buildDiscoverAiReviewPacketPlan,
  computeAiReviewCoverageSummary,
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
  isDiscoverAiPacketPlanFresh,
  prepareLexiconContextInventory,
  resolveDiscoverAiPacketOperatingCap,
  resolveDiscoverAiReviewScope,
  retrieveRelevantLexiconContextForGroupsWithSummary,
  runCompleteLocalRuleReview,
  validateAndGroundDiscoverAiReviewResponse,
} from '@/application/discover-ai-review';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import {
  buildSharedReviewEvaluationsFromStagingReview,
  buildStagingAiReviewPacketPlan,
  collectVerifiedStagingAiCoverageKeys,
  partitionStagingFieldsAfterLocalReconciliation,
  runLocalDeterministicStagingReview,
  selectStagingAiReviewScope,
  summarizeStagingAiReviewCoverage,
  validateAndGroundStagingAiReviewResponse,
} from '@/application/staging-ai-review';
import {
  buildG04Synthetic2000RowWorkload,
  formatCanonicalSummaryLabel,
  formatLanguageUseCompact,
  projectStagedRowToSharedReviewTarget,
  reconcileStagingCollection,
} from '@/application/staging-reconciliation';
import { runBilingualConsistencyQaCheck } from '@/application/writing-qa-bilingual';
import {
  loadWp06PolicyFromWorkspace,
  runEditorialAndPhraseQaCheck,
} from '@/application/writing-qa-editorial';
import { parseQaDocument } from '@/application/writing-qa-terminology';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  type DiscoverAiReviewResponseV1,
} from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import { stageBoundedGeneralSyntheticDelimitedInput } from '@/domain/general-delimited-intake';
import {
  ACADEMIC_MARKDOWN_PARSER_VERSION,
  MARKDOWN_PARSER_VERSION,
} from '@/domain/document-input';
import { parsePhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import {
  createAssertionRecord,
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  appendMappedSourceToCollection,
  createEmptyStagingCollection,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
  type StagingCollectionRecord,
} from '@/domain/staging-collections';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';

const FIXED_NOW_ISO = '2026-12-09T14:00:00.000Z';

function buildW2Snapshot(): LibrarySnapshot {
  const base = createEmptySnapshot();
  const en = { kind: 'language', tag: 'en' } as const;
  const tr = { kind: 'language', tag: 'tr' } as const;
  const cP53 = createConceptRecord({
    id: 'c-w2-p53',
    revision: 2,
    labels: [{ language: en, text: 'p53' }],
    subjectFields: ['Oncology'],
    definitions: [
      {
        id: 'def-w2-p53',
        language: en,
        text: 'Tumor suppressor protein p53.',
        evidenceIds: [],
      },
    ],
    notes: '',
    domainProfileIds: [],
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const cPerio = createConceptRecord({
    id: 'c-w2-perio',
    revision: 1,
    labels: [{ language: en, text: 'periodontal ligament' }],
    subjectFields: ['Periodontology'],
    definitions: [],
    notes: '',
    domainProfileIds: [],
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const cCd4 = createConceptRecord({
    id: 'c-w2-cd4',
    revision: 1,
    labels: [{ language: en, text: 'CD4+' }],
    subjectFields: ['Immunology'],
    definitions: [],
    notes: '',
    domainProfileIds: [],
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });

  const eP53En = createExpressionRecord({
    id: 'e-w2-p53-en',
    conceptId: cP53.id,
    revision: 1,
    text: 'p53',
    language: en,
    role: 'preferred',
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const ePerioEn = createExpressionRecord({
    id: 'e-w2-perio-en',
    conceptId: cPerio.id,
    revision: 1,
    text: 'periodontal ligament',
    language: en,
    role: 'preferred',
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const ePerioTr = createExpressionRecord({
    id: 'e-w2-perio-tr',
    conceptId: cPerio.id,
    revision: 1,
    text: 'periodontal bağ',
    language: tr,
    role: 'preferred',
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });
  const eCd4En = createExpressionRecord({
    id: 'e-w2-cd4-en',
    conceptId: cCd4.id,
    revision: 1,
    text: 'CD4+',
    language: en,
    role: 'preferred',
    createdAt: FIXED_NOW_ISO,
    updatedAt: FIXED_NOW_ISO,
  });

  const aP53 = createAssertionRecord({
    id: 'a-w2-p53',
    expressionId: eP53En.id,
    value: 'p53',
    recordRevision: 1,
    assertedAt: FIXED_NOW_ISO,
  });
  const aCd4 = createAssertionRecord({
    id: 'a-w2-cd4',
    expressionId: eCd4En.id,
    value: 'CD4+',
    recordRevision: 1,
    assertedAt: FIXED_NOW_ISO,
  });

  return {
    ...base,
    libraryGeneration: 'lib-gen-w2-char',
    libraryRevision: 7,
    concepts: [cP53, cPerio, cCd4],
    expressions: [eP53En, ePerioEn, ePerioTr, eCd4En],
    assertions: [aP53, aCd4],
  };
}

function buildDiscoverFixture(snapshot: LibrarySnapshot): {
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
} {
  const s1 = 'Expression of p53 in gingival tissue modulates periodontal ligament repair. ';
  const s2 = 'Elevated cytokine signaling and macrophage polarization accompany alveolar bone loss.';
  const text = `${s1}${s2}`;

  const occ1Start = text.indexOf('p53');
  const occ2Start = text.indexOf('periodontal ligament');
  const occ3Start = text.indexOf('macrophage polarization');

  const occ1 = {
    id: 'occ-w2-1',
    surface: 'p53',
    start: occ1Start,
    end: occ1Start + 'p53'.length,
    expressionIds: ['e-w2-p53-en'],
    conceptIds: ['c-w2-p53'],
    state: 'known-form' as const,
    resolvedConceptId: 'c-w2-p53',
  };
  const occ2 = {
    id: 'occ-w2-2',
    surface: 'periodontal ligament',
    start: occ2Start,
    end: occ2Start + 'periodontal ligament'.length,
    expressionIds: ['e-w2-perio-en'],
    conceptIds: ['c-w2-perio'],
    state: 'known-form' as const,
    resolvedConceptId: 'c-w2-perio',
  };
  const occ3 = {
    id: 'occ-w2-3',
    surface: 'macrophage polarization',
    start: occ3Start,
    end: occ3Start + 'macrophage polarization'.length,
    expressionIds: [],
    conceptIds: [],
    state: 'new-candidate' as const,
    resolvedConceptId: null,
  };

  const run: ExtractionRun = {
    id: 'run-w2-char-1',
    text,
    algorithmVersion: 's2-grammar-v1',
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    occurrences: [occ1, occ2, occ3],
  };

  const groups = projectReviewGroups({
    scopeId: run.id,
    occurrences: run.occurrences,
  });
  return { run, groups };
}

async function buildW2StagingCollection(): Promise<StagingCollectionRecord> {
  const empty = await createEmptyStagingCollection({
    name: 'W2 Characterization Staging',
    description: 'Deterministic W2 reconciliation & AI review dataset',
    nowIso: FIXED_NOW_ISO,
  });
  const csv = [
    'en_term,tr_term,abbr,subject_field,definition',
    'p53,p53 proteini,TP53,Oncology,Tumor suppressor protein p53.',
    'P53,P53 varyantı,P53V,Oncology,Case-sensitive protected uppercase symbol.',
    'periodontal ligament,periodontal bağ,PDL,Periodontology,Connective tissue attaching tooth to bone.',
    'CD4++,CD4++ alt kümesi,CD4PP,Immunology,Distinct protected notation CD4++.',
    'macrophage polarization,makrofaj polarizasyonu,MP,Immunology,Macrophage phenotype switching.',
    'macrophage polarization,makrofaj polarizasyonu,MP,Immunology,Intra-collection duplicate row.',
  ].join('\n');
  const stage = await stageBoundedGeneralSyntheticDelimitedInput(csv, {
    delimiter: ',',
    sourceName: 'w2-char-staging.csv',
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
  return appendMappedSourceToCollection({
    collection: empty,
    sourceReceipt: mapped.sourceReceipt,
    incomingRows: mapped.rows,
    nowIso: FIXED_NOW_ISO,
  });
}

describe('CS-W2-00 Baseline Characterization Tests (W2 Failure Classes 1-5 across F04/F12/F10/F13/F14/F01)', () => {
  it('FC1 (F04 discover-ai-review): caps, scope selection, lexicon context retrieval, packet plan freshness, local review, grounding, and coverage', async () => {
    const snapshot = buildW2Snapshot();
    const { run, groups } = buildDiscoverFixture(snapshot);

    expect(resolveDiscoverAiPacketOperatingCap({ providerId: 'manual-packet' })).toBe(
      DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
    );
    expect(resolveDiscoverAiPacketOperatingCap({ providerId: 'chatgpt-siwc' })).toBe(
      DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
    );
    expect(
      resolveDiscoverAiPacketOperatingCap({
        providerId: 'chatgpt-siwc',
        requestedMaxGroupsPerPacket: DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
      }),
    ).toBe(DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP);

    const keyP53 = groups.find((g) => g.displaySurface === 'p53')!.key;
    const keyPerio = groups.find((g) => g.displaySurface === 'periodontal ligament')!.key;
    const keyMacro = groups.find((g) => g.displaySurface === 'macrophage polarization')!.key;

    const scopeSelected = resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      scopeMode: 'selected-subset',
      selectedGroupKeys: new Set([keyMacro, keyP53]),
      coveredGroupKeys: new Set([keyP53]),
      excludeAlreadyCovered: false,
    });
    expect(scopeSelected.eligibleGroupsForReview.map((g) => g.key)).toEqual([
      keyP53,
      keyMacro,
    ]);
    expect(scopeSelected.outsideSelectedSubsetCount).toBe(1);

    const scopeUnreviewed = resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      scopeMode: 'all-eligible',
      coveredGroupKeys: new Set([keyP53]),
      excludeAlreadyCovered: true,
    });
    expect(scopeUnreviewed.eligibleGroupsForReview.map((g) => g.key)).toEqual([
      keyPerio,
      keyMacro,
    ]);
    expect(scopeUnreviewed.alreadyCoveredExcludedCount).toBe(1);

    const inventory = prepareLexiconContextInventory(snapshot);
    expect(inventory.entries).toHaveLength(3);
    const retrieval = retrieveRelevantLexiconContextForGroupsWithSummary({
      groups,
      snapshot,
      preparedInventory: inventory,
      maxConcepts: 10,
    });
    expect(retrieval.concepts.map((c) => c.conceptId)).toContain('c-w2-p53');
    expect(retrieval.concepts.map((c) => c.conceptId)).toContain('c-w2-perio');
    expect(retrieval.summary.mode).toBe('exact-and-lexical-only');

    const qualityByGroupKey = new Map();
    const plan = await buildDiscoverAiReviewPacketPlan({
      run,
      groups,
      qualityByGroupKey,
      snapshot,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
      maxGroupsPerPacket: 2,
    });
    expect(plan.packets).toHaveLength(2);
    expect(plan.totalEligibleGroups).toBe(3);
    expect(plan.packets.map((p) => p.packet.candidateGroups.map((c) => c.groupKey))).toEqual([
      [keyP53, keyPerio],
      [keyMacro],
    ]);

    expect(
      isDiscoverAiPacketPlanFresh({
        plan,
        run,
        snapshot,
        providerId: 'gemini',
        modelId: 'gemini-3.5-flash',
        refinementInstruction: '',
        totalEligibleGroups: 3,
        maxGroupsPerPacket: 2,
      }),
    ).toBe(true);
    expect(
      isDiscoverAiPacketPlanFresh({
        plan,
        run,
        snapshot: { ...snapshot, libraryRevision: snapshot.libraryRevision + 1 },
        providerId: 'gemini',
        modelId: 'gemini-3.5-flash',
        refinementInstruction: '',
        totalEligibleGroups: 3,
        maxGroupsPerPacket: 2,
      }),
    ).toBe(false);

    const localComplete = await runCompleteLocalRuleReview({
      run,
      groups,
      qualityByGroupKey,
      snapshot,
    });
    expect(localComplete.groundedGroups).toHaveLength(3);

    const firstPacket = plan.packets[0]!.packet;
    const rawResponse: DiscoverAiReviewResponseV1 = {
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: firstPacket.packetDigest,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
      generatedAtIso: FIXED_NOW_ISO,
      groupRecommendations: [
        {
          groupKey: keyP53,
          recommendedAction: 'approve-link-existing',
          targetConceptId: 'c-w2-p53',
          rationale: 'Protected symbol matches canonical concept.',
          suggestedSurface: 'P53',
        },
        {
          groupKey: keyPerio,
          recommendedAction: 'approve-link-existing',
          targetConceptId: 'c-w2-perio',
          rationale: 'Matches periodontal ligament.',
          suggestedTrExpression: 'periodontal bağ',
          suggestedDefinition: 'Connective tissue surrounding tooth root.',
          suggestedSubjectField: 'Periodontology',
        },
        {
          groupKey: 'unknown::non-existent-hallucinated-key',
          recommendedAction: 'approve-create-concept',
          rationale: 'Must be rejected because groupKey is not in packet.',
        },
      ],
      missingTerms: [
        {
          proposalId: 'mt-1',
          surface: 'alveolar bone loss',
          languageTag: 'en',
          rationale: 'Present verbatim in source text.',
        },
        {
          proposalId: 'mt-2',
          surface: 'hallucinated term absent from text',
          languageTag: 'en',
          rationale: 'Must be rejected because absent from source text.',
        },
      ],
      relationProposals: [],
    };

    const groundedRes = validateAndGroundDiscoverAiReviewResponse({
      rawJsonText: JSON.stringify(rawResponse),
      expectedPacket: firstPacket,
      run,
      groups,
      snapshot,
    });
    expect(groundedRes.ok).toBe(true);
    if (!groundedRes.ok) throw new Error(groundedRes.error);
    expect(groundedRes.evaluated.groundedGroups).toHaveLength(2);
    expect(
      groundedRes.evaluated.groundedMissingTerms
        .filter((m) => m.isSourceGrounded)
        .map((m) => m.proposal.surface),
    ).toEqual(['alveolar bone loss']);
    expect(
      groundedRes.evaluated.groundedMissingTerms
        .filter((m) => !m.isSourceGrounded)
        .map((m) => m.proposal.surface),
    ).toEqual(['hallucinated term absent from text']);

    const coverage = computeAiReviewCoverageSummary({
      totalEligibleGroups: 3,
      packets: [
        { ...plan.packets[0]!, status: 'completed' },
        { ...plan.packets[1]!, status: 'pending' },
      ],
      evaluatedGroupCount: 2,
    });
    expect(coverage.totalEligibleGroups).toBe(3);
    expect(coverage.reviewedCount).toBe(2);
    expect(coverage.pendingCount).toBe(1);
    expect(coverage.isPartial).toBe(true);
    expect(coverage.isComplete).toBe(false);
  });

  it('FC2a (F12 staging-reconciliation edge matrix): all five field diff statuses, inactive target, possible-homonym, explicit compareCollections, and optional semantic advisory', async () => {
    const base = buildW2Snapshot();
    const en = { kind: 'language', tag: 'en' } as const;

    const cAbbr = createConceptRecord({
      id: 'c-w2-abbr',
      revision: 1,
      labels: [{ language: en, text: 'Clinical attachment loss' }],
      subjectFields: ['Periodontology'],
      definitions: [],
      notes: '',
      domainProfileIds: [],
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
    });
    const cArchived = createConceptRecord({
      id: 'c-w2-arch',
      revision: 1,
      lifecycleStatus: 'archived',
      labels: [{ language: en, text: 'obsolete lesion' }],
      subjectFields: [],
      definitions: [],
      notes: '',
      domainProfileIds: [],
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
    });
    const eAbbrEn = createExpressionRecord({
      id: 'e-w2-abbr-en',
      conceptId: cAbbr.id,
      revision: 1,
      text: 'Clinical attachment loss',
      language: en,
      role: 'preferred',
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
    });
    const eAbbrCode = createExpressionRecord({
      id: 'e-w2-abbr-code',
      conceptId: cAbbr.id,
      revision: 1,
      text: 'CAL',
      language: en,
      role: 'abbreviation',
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
    });
    const eArchEn = createExpressionRecord({
      id: 'e-w2-arch-en',
      conceptId: cArchived.id,
      revision: 1,
      text: 'obsolete lesion',
      language: en,
      role: 'preferred',
      createdAt: FIXED_NOW_ISO,
      updatedAt: FIXED_NOW_ISO,
    });

    const snapshot: LibrarySnapshot = {
      ...base,
      concepts: [...base.concepts, cAbbr, cArchived],
      expressions: [...base.expressions, eAbbrEn, eAbbrCode, eArchEn],
    };

    const emptyA = await createEmptyStagingCollection({
      name: 'Col A',
      description: 'Edge matrix',
      nowIso: FIXED_NOW_ISO,
    });
    const csvA = [
      'en_term,tr_term,abbr,subject_field,definition',
      // Row 0: vs c-w2-p53 (canonical has EN 'p53', Subject 'Oncology', Def 'Tumor suppressor protein p53.'; no TR, no Abbr)
      // staged has EN 'p53' (matched), TR 'p53 proteini' (complementary), Abbr '' (both-empty), Subject 'Genetics' (conflict), Def '' (missing-in-staged)
      'p53,p53 proteini,,Genetics,',
      // Row 1: homonym on abbr 'CAL' with distinct EN 'Computer-assisted learning'
      'Computer-assisted learning,,CAL,Education,',
      // Row 2: inactive archived target match
      'obsolete lesion,,,,',
      // Row 3: potentially-new even with optional semantic advisory suggestion
      'novel biomarker,yeni biyobelirteç,,Oncology,',
    ].join('\n');
    const stageA = await stageBoundedGeneralSyntheticDelimitedInput(csvA, {
      delimiter: ',',
      sourceName: 'edge-a.csv',
      allowGeneralSyntheticQualification: true,
    });
    const mapA = inferDefaultCollectionColumnMapping(stageA.stage.headers);
    const mappedA = await mapDelimitedStageToCollectionRows({
      collectionId: emptyA.collectionId,
      rawStage: stageA.stage,
      mapping: mapA,
      intakeMode: stageA.mode,
      nowIso: FIXED_NOW_ISO,
    });
    const colA = await appendMappedSourceToCollection({
      collection: emptyA,
      sourceReceipt: mappedA.sourceReceipt,
      incomingRows: mappedA.rows,
      nowIso: FIXED_NOW_ISO,
    });

    const emptyB = await createEmptyStagingCollection({
      name: 'Col B Explicit Compare',
      description: 'Compare target',
      nowIso: FIXED_NOW_ISO,
    });
    const stageB = await stageBoundedGeneralSyntheticDelimitedInput(
      'en_term,tr_term\nnovel biomarker,farklı biyobelirteç\n',
      {
        delimiter: ',',
        sourceName: 'edge-b.csv',
        allowGeneralSyntheticQualification: true,
      },
    );
    const mappedB = await mapDelimitedStageToCollectionRows({
      collectionId: emptyB.collectionId,
      rawStage: stageB.stage,
      mapping: inferDefaultCollectionColumnMapping(stageB.stage.headers),
      intakeMode: stageB.mode,
      nowIso: FIXED_NOW_ISO,
    });
    const colB = await appendMappedSourceToCollection({
      collection: emptyB,
      sourceReceipt: mappedB.sourceReceipt,
      incomingRows: mappedB.rows,
      nowIso: FIXED_NOW_ISO,
    });

    const rowNew = colA.rows[3]!;
    const report = reconcileStagingCollection({
      collection: colA,
      snapshot,
      compareCollections: [colA, colB], // colA (self) must be filtered out; colB included
      optionalSemanticSuggestions: [
        {
          rowId: rowNew.rowId,
          conceptId: 'c-w2-perio',
          similarityScore: 0.78,
          advisoryNote: 'Advisory neighbor only.',
        },
      ],
    });

    expect(report.comparedCollectionIds).toEqual([colB.collectionId]);
    expect(report.counts.inactiveTargetCount).toBe(1);
    expect(report.counts.homonymCount).toBe(1);
    expect(report.counts.crossCollectionOverlapCount).toBe(1);

    // All 5 field diff statuses on row 0
    const diffRes = report.rowsById[colA.rows[0]!.rowId]!;
    expect(diffRes.classification).toBe('conflicting-field-values');
    expect(diffRes.fieldDiffs.map((d) => [d.fieldKind, d.status])).toEqual([
      ['en-expression', 'matched'],
      ['tr-expression', 'complementary'],
      ['abbreviation', 'both-empty'],
      ['subject-field', 'conflict'],
      ['definition', 'missing-in-staged'],
    ]);
    expect(diffRes.fieldDiffs[3]!.existingValue).toBe('Oncology');
    expect(diffRes.fieldDiffs[3]!.stagedValue).toBe('Genetics');

    // Possible homonym on row 1
    const homRes = report.rowsById[colA.rows[1]!.rowId]!;
    expect(homRes.classification).toBe('possible-homonym');
    expect(homRes.primaryTargetConceptId).toBe('c-w2-abbr');

    // Inactive target on row 2
    const depRes = report.rowsById[colA.rows[2]!.rowId]!;
    expect(depRes.inactiveCanonicalTarget).toBe(true);
    expect(depRes.rationale).toContain('archived');

    // Row 3: cross-collection overlap with conflict + advisory semantic does NOT assert canonical identity
    const newRes = report.rowsById[rowNew.rowId]!;
    expect(newRes.classification).toBe('potentially-new');
    expect(newRes.primaryTargetConceptId).toBeNull();
    expect(newRes.hasCrossCollectionOverlap).toBe(true);
    expect(newRes.crossCollectionMatches[0]!.hasFieldConflict).toBe(true);
    expect(newRes.canonicalMatches).toHaveLength(1);
    expect(newRes.canonicalMatches[0]!.matchStrength).toBe('advisory-semantic');
    expect(newRes.canonicalMatches[0]!.semanticAdvisoryScore).toBe(0.78);

    // 2000-row synthetic generator integrity
    const workload = buildG04Synthetic2000RowWorkload();
    expect(workload.files.reduce((acc, f) => acc + f.rowCount, 0)).toBe(2000);
    expect(workload.expectedCounts.potentiallyNew).toBe(1500);
  });

  it('FC2 (F12 staging-reconciliation & F10 staging-ai-review): exact/protected/intra-collection reconciliation, staging scope/packet/grounding/evaluations/coverage', async () => {
    const snapshot = buildW2Snapshot();
    const collection = await buildW2StagingCollection();

    const report = reconcileStagingCollection({
      collection,
      snapshot,
    });

    expect(report.counts.totalRows).toBe(6);
    const r0 = report.rowsById[collection.rows[0]!.rowId]!;
    const r1 = report.rowsById[collection.rows[1]!.rowId]!;
    const r2 = report.rowsById[collection.rows[2]!.rowId]!;
    const r3 = report.rowsById[collection.rows[3]!.rowId]!;
    const r4 = report.rowsById[collection.rows[4]!.rowId]!;
    const r5 = report.rowsById[collection.rows[5]!.rowId]!;

    // Row 0 ('p53' with TR + abbr added) matches canonical c-w2-p53 as imported-more-complete
    expect(r0.classification).toBe('imported-more-complete');
    expect(r0.primaryTargetConceptId).toBe('c-w2-p53');
    // Row 1 ('P53' uppercase) vs protected 'p53' -> potentially-new (case-sensitive protected symbol preserved distinct)
    expect(r1.classification).toBe('potentially-new');
    // Row 2 ('periodontal ligament' with abbr + def) matches c-w2-perio as imported-more-complete
    expect(r2.classification).toBe('imported-more-complete');
    expect(r2.primaryTargetConceptId).toBe('c-w2-perio');
    // Row 3 ('CD4++') vs canonical 'CD4+' -> potentially-new
    expect(r3.classification).toBe('potentially-new');
    // Rows 4 & 5 ('macrophage polarization') detect intra-collection overlap
    expect(r4.intraCollectionMatches.length).toBeGreaterThanOrEqual(1);
    expect(r5.intraCollectionMatches.length).toBeGreaterThanOrEqual(1);

    // Formatter & shared projection checks
    expect(formatLanguageUseCompact({ kind: 'language', tag: 'tr' })).toBe('tr');
    expect(formatCanonicalSummaryLabel(r0.canonicalMatches[0]!)).toContain('p53');
    const projectedTarget = projectStagedRowToSharedReviewTarget({
      collection,
      row: collection.rows[0]!,
      reconciliation: r0,
      snapshot,
    });
    expect(projectedTarget.identity.targetId).toBe(
      `${collection.collectionId}::${collection.rows[0]!.rowId}`,
    );
    expect(projectedTarget.identity.sourceKind).toBe('staging-collection');

    // F10 Staging AI Review scope, field partition, packet plan, local deterministic review, grounding, evaluations, coverage
    const partition = partitionStagingFieldsAfterLocalReconciliation({
      row: collection.rows[0]!,
      reconciliation: r0,
      objective: 'fill-missing',
      requestedFields: ['en-expression', 'tr-expression', 'abbreviation', 'subject-field', 'definition'],
    });
    expect(partition.omittedCompatibleFields).toEqual([
      'en-expression',
      'tr-expression',
      'abbreviation',
      'subject-field',
      'definition',
    ]);
    expect(partition.outboundGapFields).toEqual([]);

    const scope = selectStagingAiReviewScope({
      collection,
      reconciliationReport: report,
      snapshot,
      scopeMode: 'all-valid',
      objective: 'audit-existing',
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });
    expect(scope.selectedTargets).toHaveLength(6);

    const planResult = await buildStagingAiReviewPacketPlan({
      collection,
      targets: scope.selectedTargets,
      snapshot,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
      reviewObjective: 'audit-existing',
      maxGroupsPerPacket: 3,
    });
    expect(planResult.plan.packets).toHaveLength(2);
    expect(planResult.targetsByRowId.size).toBe(6);

    const localStagingEvals = runLocalDeterministicStagingReview({
      collection,
      targets: scope.selectedTargets,
      snapshot,
      objective: 'audit-existing',
    });
    expect(localStagingEvals).toHaveLength(6);
    const localSummary = summarizeStagingAiReviewCoverage(localStagingEvals);
    expect(localSummary.totalTargets).toBe(6);

    // Explicit grounding test on Packet 1
    const packet1 = planResult.plan.packets[0]!.packet;
    const firstTarget = scope.selectedTargets[0]!;
    const rawStagingResp: DiscoverAiReviewResponseV1 = {
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: packet1.packetDigest,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
      generatedAtIso: FIXED_NOW_ISO,
      groupRecommendations: [
        {
          groupKey: firstTarget.row.rowId,
          recommendedAction: 'approve-link-existing',
          targetConceptId: 'c-w2-p53',
          rationale: 'Matches canonical p53 concept.',
          suggestedTrExpression: 'p53 tümör baskılayıcı proteini',
        },
        {
          groupKey: 'stg::nonexistent-row',
          recommendedAction: 'approve-create-concept',
          rationale: 'Must be rejected by staging grounding.',
        },
      ],
      missingTerms: [],
      relationProposals: [],
    };
    const groundedStaging = validateAndGroundStagingAiReviewResponse({
      rawJsonText: JSON.stringify(rawStagingResp),
      expectedPacket: packet1,
      targetsByRowId: planResult.targetsByRowId,
      reviewGroups: planResult.reviewGroups,
      collection,
      snapshot,
    });
    expect(groundedStaging.ok).toBe(true);
    if (!groundedStaging.ok) throw new Error(groundedStaging.error);
    expect(groundedStaging.evaluated.groundedGroups).toHaveLength(1);
    expect(groundedStaging.rejectedUnknownTargetIds).toEqual(['stg::nonexistent-row']);

    const evals = buildSharedReviewEvaluationsFromStagingReview({
      collection,
      recommendations: groundedStaging.evaluated.groundedGroups.map((g) => g.recommendation),
      targets: scope.selectedTargets,
      snapshot,
      objective: 'audit-existing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });
    expect(evals).toHaveLength(6);
    const cov = summarizeStagingAiReviewCoverage(evals);
    expect(cov.groundedTargets).toBe(1);
    expect(cov.omittedTargets).toBe(5);
    const verifiedKeysPartial = collectVerifiedStagingAiCoverageKeys({
      targets: scope.selectedTargets,
      evaluations: evals,
      libraryGeneration: snapshot.libraryGeneration,
      objective: 'audit-existing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });
    expect(verifiedKeysPartial.coveredTargetKeys).toHaveLength(0);
    expect(verifiedKeysPartial.coveredFieldKeys).toHaveLength(1);

    const singleFieldScope = selectStagingAiReviewScope({
      collection,
      reconciliationReport: report,
      snapshot,
      scopeMode: 'all-valid',
      objective: 'audit-existing',
      requestedFields: ['tr-expression'],
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });
    const singleFieldEvals = buildSharedReviewEvaluationsFromStagingReview({
      collection,
      recommendations: groundedStaging.evaluated.groundedGroups.map((g) => g.recommendation),
      targets: singleFieldScope.selectedTargets,
      snapshot,
      objective: 'audit-existing',
      requestedFields: ['tr-expression'],
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });
    const verifiedKeysFull = collectVerifiedStagingAiCoverageKeys({
      targets: singleFieldScope.selectedTargets,
      evaluations: singleFieldEvals,
      libraryGeneration: snapshot.libraryGeneration,
      objective: 'audit-existing',
      deepReview: false,
      providerId: 'gemini',
      modelId: 'gemini-3.5-flash',
    });
    expect(verifiedKeysFull.coveredTargetKeys).toHaveLength(1);
    expect(verifiedKeysFull.coveredFieldKeys).toHaveLength(1);
  });

  it('FC3 (F13 writing-qa-bilingual): exact UTF-16 offsets, source-vs-target numeric asymmetry, placeholders, Turkish dotted/dotless lexical match, and terminology drift', async () => {
    const snapshot = buildW2Snapshot();
    const sourceText =
      'The periodontal ligament showed 12.5% expansion in {0} with p53 at 3.2 mg/mL.';
    const targetText =
      'Periodontal bağ %12,5 genişleme gösterdi ve ekstra 99.4 mg/mL değerinde p53 saptandı.';

    const out = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: [
        {
          id: 'seg-w2-1',
          section: 'methods',
          sourceText,
          targetText,
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      maxFindings: 500,
    });

    // Exact UTF-16 offset verification for every emitted sourceSpan and targetSpan
    for (const f of out.findings) {
      if (f.sourceSpan) {
        expect(sourceText.slice(f.sourceSpan.start, f.sourceSpan.end)).toBe(f.sourceSpan.surface);
      }
      if (f.targetSpan) {
        expect(targetText.slice(f.targetSpan.start, f.targetSpan.end)).toBe(f.targetSpan.surface);
      }
    }

    // Missing placeholder {0} detected on source side
    expect(
      out.findings.some(
        (f) => f.kind === 'bilingual-placeholder-diff' && f.observedSurface === '{0}',
      ),
    ).toBe(true);

    // Asymmetric numeric mismatches: source 3.2 missing in target AND extra 99.4 in target (while 12.5% matches %12,5)
    const numericFindings = out.findings.filter((f) => f.kind === 'bilingual-numeric-surface-diff');
    expect(numericFindings.some((f) => f.observedSurface.includes('3.2'))).toBe(true);
    expect(numericFindings.some((f) => f.observedSurface.includes('99.4'))).toBe(true);
    expect(numericFindings.some((f) => f.observedSurface.includes('12.5'))).toBe(false);

    // With enableTurkishMorphologyAdvisories disabled (default): capitalized 'Periodontal bağ' does not exact-match lowercase 'periodontal bağ'
    expect(
      out.findings.some(
        (f) =>
          f.kind === 'bilingual-missing-target-term' &&
          f.observedSurface === 'periodontal ligament',
      ),
    ).toBe(true);

    // With enableTurkishMorphologyAdvisories enabled: Turkish case-insensitive lexical match emits bilingual-possible-inflected-target
    const outTrMorph = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: [
        {
          id: 'seg-w2-1',
          section: 'methods',
          sourceText,
          targetText,
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 500,
    });
    // With enableTurkishMorphologyAdvisories enabled: Turkish case-insensitive lexical match adds 'c-w2-perio' to targetConceptIds (suppressing missing-target-term) and records 'Periodontal bağ' in glossary
    expect(
      outTrMorph.findings.some(
        (f) =>
          f.kind === 'bilingual-missing-target-term' &&
          f.observedSurface === 'periodontal ligament',
      ),
    ).toBe(false);
    expect(
      outTrMorph.scopedGlossary.some(
        (g) => g.conceptId === 'c-w2-perio' && g.observedSurfaces.includes('Periodontal bağ'),
      ),
    ).toBe(true);
  });

  it('FC3a (F13 writing-qa-bilingual edge matrix): TR->EN, CRLF+emoji UTF-16 slices, mixed thousands/percent equivalence, excluded code, maxFindings=1 cap, and AbortError', async () => {
    const snapshot = buildW2Snapshot();
    const abortCtrl = new AbortController();
    abortCtrl.abort();
    await expect(
      runBilingualConsistencyQaCheck({
        snapshot,
        format: 'markdown',
        sourceLanguage: 'tr',
        targetLanguage: 'en',
        segments: [],
        enableBilingualTerminology: true,
        enableSurfaceChecks: true,
        maxFindings: 10,
        signal: abortCtrl.signal,
      }),
    ).rejects.toThrow();

    const trSource = '🧬 İlk değer 1.234,56 (%45) ve `999.9`.\r\nİkinci satırda {x} var.';
    const enTarget = '🧬 First value 1,234.56 (45%) on periodontal ligament.';

    const trToEn = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'markdown',
      sourceLanguage: 'tr',
      targetLanguage: 'en',
      segments: [{ id: 'seg-tr-en', section: 'results', sourceText: trSource, targetText: enTarget }],
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      maxFindings: 100,
    });

    // 1.234,56 <-> 1,234.56 and %45 <-> 45% are recognized as localized equivalences (NOT numeric diffs),
    // and inline code `999.9` is excluded from numeric surface QA.
    expect(trToEn.localizedNumericEquivalencesObserved).toBe(2);
    expect(trToEn.findings.some((f) => f.kind === 'bilingual-numeric-surface-diff')).toBe(false);
    // Missing placeholder {x} preserves exact UTF-16 offset after surrogate emoji 🧬 and CRLF
    const phFinding = trToEn.findings.find(
      (f) => f.kind === 'bilingual-placeholder-diff' && f.observedSurface === '{x}',
    );
    expect(phFinding).toBeDefined();
    expect(trSource.slice(phFinding!.sourceSpan!.start, phFinding!.sourceSpan!.end)).toBe('{x}');
    // Target-only registered concept (periodontal ligament) flagged on target side for TR->EN
    expect(
      trToEn.findings.some(
        (f) => f.kind === 'bilingual-target-only-term' && f.side === 'target',
      ),
    ).toBe(true);

    // Budget cap maxFindings = 1 truncates and sets incomplete = true
    const capped = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'markdown',
      sourceLanguage: 'tr',
      targetLanguage: 'en',
      segments: [{ id: 'seg-tr-en', section: 'results', sourceText: trSource, targetText: enTarget }],
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      maxFindings: 1,
    });
    expect(capped.incomplete).toBe(true);
    expect(capped.findings).toHaveLength(1);

    // Disabled stages yield 0 findings and complete = true
    const disabled = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'markdown',
      sourceLanguage: 'tr',
      targetLanguage: 'en',
      segments: [{ id: 'seg-tr-en', section: 'results', sourceText: trSource, targetText: enTarget }],
      enableBilingualTerminology: false,
      enableSurfaceChecks: false,
      maxFindings: 50,
    });
    expect(disabled.findings).toHaveLength(0);
    expect(disabled.incomplete).toBe(false);
  });

  it('FC4 (F14 writing-qa-editorial): markdown heading-to-section mapping, Turkish dotted/dotless length parity, conflict suppression, and protected span guard', async () => {
    const base = buildSyntheticPhraseEditorialSample();
    const workspace = parsePhraseEditorialWorkspaceSnapshot({
      ...base,
      rules: [
        ...base.rules,
        {
          id: 'w2-tr-case-rule',
          revision: 0,
          kind: 'preferred-form',
          language: { kind: 'language', tag: 'tr' },
          scopeSection: 'discussion',
          literalTarget: 'istanbul',
          preferredReplacement: 'İstanbul',
          caseSensitive: false,
          active: true,
          advisoryOnly: true,
          rationale: 'Turkish dotted I exact UTF-16 length test.',
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
        {
          id: 'w2-tr-methods-rule',
          revision: 0,
          kind: 'avoid-form',
          language: { kind: 'language', tag: 'tr' },
          scopeSection: 'methods',
          literalTarget: 'gayet iyi',
          caseSensitive: false,
          active: true,
          advisoryOnly: true,
          rationale: 'Avoid informal phrasing in Methods.',
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
      ],
      profiles: [
        ...base.profiles,
        {
          id: 'w2-tr-profile',
          name: 'W2 TR Profile',
          locale: 'tr',
          description: 'W2 TR characterization editorial profile',
          revision: 0,
          ruleIds: ['w2-tr-case-rule', 'w2-tr-methods-rule'],
          active: true,
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
      ],
    });

    const policy = await loadWp06PolicyFromWorkspace(workspace, 'w2-tr-profile');
    expect(policy.policyDigest).toMatch(/^[0-9a-f]{64}$/);

    const trDoc = [
      '# Yöntemler',
      'Deney düzeneği gayet iyi çalışmıştır ve İSTANBUL merkezinde ölçüm yapılmıştır.',
      '',
      '# Tartışma',
      'İSTANBUL grubundaki veriler gayet iyi değerlendirilmemelidir.',
    ].join('\n');
    const parsedDocument = parseQaDocument(trDoc, 'markdown');

    const out = await runEditorialAndPhraseQaCheck({
      policy,
      text: trDoc,
      parsedDocument,
      language: 'tr',
      section: 'all',
      side: 'single',
      segmentId: null,
      protectedSpans: [],
      enableEditorial: true,
      enablePhraseCheck: false,
      maxFindings: 200,
    });

    for (const f of out.findings) {
      if (f.sourceSpan) {
        expect(trDoc.slice(f.sourceSpan.start, f.sourceSpan.end)).toBe(f.sourceSpan.surface);
      }
    }

    // 'gayet iyi' fires ONLY under # Yöntemler (methods), NOT under # Tartışma (discussion)
    const methodsFindings = out.findings.filter((f) => f.observedSurface === 'gayet iyi');
    expect(methodsFindings).toHaveLength(1);
    expect(methodsFindings[0]!.sourceSpan!.start).toBe(trDoc.indexOf('gayet iyi'));

    // 'İSTANBUL' fires ONLY under # Tartışma (discussion) with exact 8-char UTF-16 slice (no I -> i\u0307 shift!)
    const discFindings = out.findings.filter((f) => f.observedSurface === 'İSTANBUL');
    expect(discFindings).toHaveLength(1);
    expect(discFindings[0]!.sourceSpan!.start).toBe(trDoc.lastIndexOf('İSTANBUL'));
    expect(discFindings[0]!.sourceSpan!.end - discFindings[0]!.sourceSpan!.start).toBe(
      'İSTANBUL'.length,
    );
  });

  it('FC4a (F14 writing-qa-editorial edge matrix): incomplete protectedCoverageStatus replacement suppression, declared section override, contradictory rule conflict, phrase references, and exact repetition advisory', async () => {
    const base = buildSyntheticPhraseEditorialSample();
    const enPhraseText = 'significantly higher compared with control';
    const workspace = parsePhraseEditorialWorkspaceSnapshot({
      ...base,
      rules: [
        ...base.rules,
        {
          id: 'w2-ed-conflict-a',
          revision: 0,
          kind: 'preferred-form',
          language: { kind: 'language', tag: 'en' },
          scopeSection: 'methods',
          literalTarget: 'in vitro',
          preferredReplacement: 'in vitro (italics)',
          caseSensitive: false,
          active: true,
          advisoryOnly: true,
          rationale: 'Conflict test A.',
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
        {
          id: 'w2-ed-conflict-b',
          revision: 0,
          kind: 'avoid-form',
          language: { kind: 'language', tag: 'en' },
          scopeSection: 'methods',
          literalTarget: 'in vitro',
          caseSensitive: false,
          active: true,
          advisoryOnly: true,
          rationale: 'Conflict test B.',
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
        {
          id: 'w2-ed-pref-single',
          revision: 0,
          kind: 'preferred-form',
          language: { kind: 'language', tag: 'en' },
          scopeSection: 'methods',
          literalTarget: 'utilise',
          preferredReplacement: 'utilize',
          caseSensitive: false,
          active: true,
          advisoryOnly: true,
          rationale: 'US spelling preference.',
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
      ],
      phrases: [
        ...base.phrases,
        {
          id: 'w2-phr-rep',
          revision: 0,
          kind: 'phrase',
          rhetoricalFunction: 'results-comparison',
          section: 'methods',
          register: 'formal-academic',
          equivalenceKind: 'unpaired',
          relatedCanonicalConceptIds: [],
          archived: false,
          sourceMarker: 'synthetic-sample',
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
      ],
      variants: [
        ...base.variants,
        {
          id: 'w2-phr-var-en',
          phraseId: 'w2-phr-rep',
          revision: 0,
          text: enPhraseText,
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
      ],
      profiles: [
        ...base.profiles,
        {
          id: 'w2-ed-profile',
          name: 'W2 EN Edge Profile',
          locale: 'en',
          description: 'Edge test profile',
          revision: 0,
          ruleIds: ['w2-ed-conflict-a', 'w2-ed-conflict-b', 'w2-ed-pref-single'],
          active: true,
          createdAt: FIXED_NOW_ISO,
          updatedAt: FIXED_NOW_ISO,
        },
      ],
    });

    const policy = await loadWp06PolicyFromWorkspace(workspace, 'w2-ed-profile');
    const enDoc = [
      '# Tartışma',
      `We should utilise this assay in vitro; results were ${enPhraseText} and remain ${enPhraseText}.`,
    ].join('\n');
    const parsedDocument = parseQaDocument(enDoc, 'markdown');

    const outIncomplete = await runEditorialAndPhraseQaCheck({
      policy,
      text: enDoc,
      parsedDocument,
      language: 'en',
      section: 'methods',
      side: 'source',
      segmentId: 'seg-ed-1',
      protectedSpans: [],
      protectedCoverageStatus: 'incomplete',
      enableEditorial: true,
      enablePhraseCheck: true,
      maxFindings: 50,
    });

    // Incomplete protected coverage guard suppresses replacement suggestion fail-closed
    const utilFinding = outIncomplete.findings.find((f) => f.observedSurface === 'utilise');
    expect(utilFinding).toBeDefined();
    expect(utilFinding!.kind).toBe('editorial-preferred-form');
    expect(utilFinding!.suggestedForm).toBeNull();
    expect(utilFinding!.rationale).toContain('incomplete');

    // Contradictory rules on 'in vitro' produce single suppressed conflict finding
    const conflictFinding = outIncomplete.findings.find(
      (f) => f.kind === 'editorial-conflict-suppressed' && f.observedSurface === 'in vitro',
    );
    expect(conflictFinding).toBeDefined();
    expect(conflictFinding!.suggestedForm).toBeNull();

    // Phrasebank reference included & exact repetition advisory emitted on SECOND occurrence
    expect(outIncomplete.phraseReferences.some((p) => p.phraseId === 'w2-phr-rep')).toBe(true);
    const repFinding = outIncomplete.findings.find((f) => f.kind === 'phrase-repetition-advisory');
    expect(repFinding).toBeDefined();
    expect(repFinding!.sourceSpan!.start).toBe(enDoc.lastIndexOf(enPhraseText));
    expect(enDoc.slice(repFinding!.sourceSpan!.start, repFinding!.sourceSpan!.end)).toBe(enPhraseText);
  });

  it('FC5 (F01 markdown adapter): exact inline exclusion branch precedence, academic vs conservative parity, currency preservation, and exact UTF-16 ranges', () => {
    const md = [
      '# Study',
      'Cost was $50 and escaped \\$100 for `p53` in \\cite{smith2024} [@jones2023; p. 4].',
      'Equation $E = mc^2$ and [link](https://example.org/p53) with <span>tag</span>.',
      '```ts',
      'const x = "fenced";',
      '```',
      '| ColA | ColB |',
      '| --- | --- |',
      '| val1 | val2 |',
    ].join('\n');

    const conservative = parseMarkdownDocument(md);
    expect(conservative.parserVersion).toBe(MARKDOWN_PARSER_VERSION);
    expect(conservative.warnings.some((w) => w.toLowerCase().includes('html'))).toBe(true);
    const consReasons = conservative.excludedRanges.map((r) => [r.reason, md.slice(r.start, r.end)]);
    expect(consReasons).toContainEqual(['inline-code', '`p53`']);
    expect(consReasons).toContainEqual(['link-destination', '(https://example.org/p53)']);
    expect(consReasons.some(([k]) => k === 'code-fence')).toBe(true);
    expect(consReasons.some(([k]) => k === 'table-separator')).toBe(true);
    expect(consReasons.some(([k]) => k === 'math-inline')).toBe(false);
    expect(consReasons.some(([k]) => k === 'academic-citation')).toBe(false);

    const academic = parseMarkdownDocument(md, { enableAcademicMarkupExclusion: true });
    expect(academic.parserVersion).toBe(ACADEMIC_MARKDOWN_PARSER_VERSION);
    const acadReasons = academic.excludedRanges.map((r) => [r.reason, md.slice(r.start, r.end)]);
    expect(acadReasons).toContainEqual(['inline-code', '`p53`']);
    expect(acadReasons).toContainEqual(['latex-command', '\\cite{smith2024}']);
    expect(acadReasons).toContainEqual(['academic-citation', '[@jones2023; p. 4]']);
    expect(acadReasons).toContainEqual(['math-inline', '$E = mc^2$']);
    expect(acadReasons).toContainEqual(['link-destination', '(https://example.org/p53)']);
    // Currency $50 and escaped \$100 MUST NOT be excluded
    const fiftyStart = md.indexOf('$50');
    expect(
      academic.excludedRanges.some((r) => r.start <= fiftyStart && r.end > fiftyStart),
    ).toBe(false);
    const hundredStart = md.indexOf('100');
    expect(
      academic.excludedRanges.some((r) => r.start <= hundredStart && r.end > hundredStart),
    ).toBe(false);
    // Exact sorted non-overlapping UTF-16 ranges
    for (let i = 1; i < academic.excludedRanges.length; i += 1) {
      expect(academic.excludedRanges[i]!.start).toBeGreaterThanOrEqual(
        academic.excludedRanges[i - 1]!.end,
      );
    }
  });

  it('FC5a (F01 markdown adapter edge matrix): CRLF+emoji UTF-16 offsets, nested/escaped link parens, LaTeX env+prenote, multi-backtick inline code, ref links, and unclosed warnings', () => {
    const md = [
      '# 🧬 Title `code`',
      '``inline ` tick`` and [lbl](https://ex.org/fn(x\\)y)) with \\cite[see p. 2]{doe2025} and \\begin{equation}.',
      '- Unclosed ``backtick and $$display math and [bad](unclosed',
      '[r1]: https://ref.example.org/path',
    ].join('\r\n');

    const parsed = parseMarkdownDocument(md, { enableAcademicMarkupExclusion: true });
    expect(parsed.parserVersion).toBe(ACADEMIC_MARKDOWN_PARSER_VERSION);

    const reasons = parsed.excludedRanges.map((r) => [r.reason, md.slice(r.start, r.end)]);
    expect(reasons).toContainEqual(['inline-code', '`code`']);
    expect(reasons).toContainEqual(['inline-code', '``inline ` tick``']);
    expect(reasons).toContainEqual(['link-destination', '(https://ex.org/fn(x\\)y))']);
    expect(reasons).toContainEqual(['latex-command', '\\cite[see p. 2]{doe2025}']);
    expect(reasons).toContainEqual(['latex-command', '\\begin{equation}']);
    expect(reasons).toContainEqual(['link-destination', '[r1]: https://ref.example.org/path']);

    // Multi-backtick inline line must NOT be misparsed as fenced code block
    expect(parsed.sections.some((s) => s.kind === 'code')).toBe(false);
    expect(parsed.sections.some((s) => s.kind === 'list')).toBe(true);
    expect(parsed.sections.some((s) => s.kind === 'other' && s.label === 'Link reference')).toBe(
      true,
    );

    // Specific warnings triggered cleanly without swallowing prose
    expect(parsed.warnings).toEqual(
      expect.arrayContaining([
        'Unsupported LaTeX environment command (\\begin/\\end) detected; full LaTeX parsing is out of scope.',
        'Unclosed inline backtick delimiter detected; analyzed conservatively as literal text.',
        'Unclosed display math delimiter ($$) detected; analyzed conservatively as literal text without excluding surrounding prose.',
        'Malformed or unclosed inline link destination detected; analyzed conservatively as literal text.',
        'Reference-style link definition detected; link target excluded conservatively.',
      ]),
    );
  });
});
