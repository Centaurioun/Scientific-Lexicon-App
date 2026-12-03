import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import {
  assessReviewGroupsScientificQuality,
  assessScientificCandidateQuality,
  selectTopNRecommendedReviewGroups,
} from '@/application/candidate-quality';
import type { CurationCartItemDraft } from '@/application/curation-cart';
import { parseDocumentText } from '@/application/document-input';
import { analyzeText } from '@/application/extraction';
import {
  analyzeTextInBoundedBlocks,
  planBoundedDocumentBlocks,
} from '@/application/extraction-chunked';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import { applyDocumentScopePreset } from '@/domain/document-input';
import { DEFAULT_PROCESSING_LIMITS } from '@/domain/processing-limits';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  type LibrarySnapshot,
  type Occurrence,
} from '@/domain/schema';
import {
  advanceBulkApprovalSequenceAfterCommit,
  countOpsForCurationDraft,
  inferDiscoverExpressionLanguage,
  partitionDraftsIntoAtomicBatches,
  startBulkApprovalSequence,
  stopBulkApprovalSequenceOnFailureOrStale,
} from '@/features/extraction/bulk-approval-coordinator';
import { buildDisplaySegments } from '@/features/extraction/source-segments';

function buildTestLibrarySnapshot(): LibrarySnapshot {
  const empty = createEmptySnapshot();
  const now = '2026-12-03T00:00:00.000Z';
  const concept1Id = '11111111-1111-4111-8111-111111111111';
  const expr1Id = '22222222-2222-4222-8222-222222222222';
  const prov1Id = '33333333-3333-4333-8333-333333333333';
  const concept2Id = '44444444-4444-4444-8444-444444444444';
  const expr2Id = '55555555-5555-4555-8555-555555555555';
  const prov2Id = '66666666-6666-4666-8666-666666666666';

  return {
    ...empty,
    libraryRevision: 2,
    concepts: [
      createConceptRecord({
        id: concept1Id,
        createdAt: now,
        updatedAt: now,
      }),
      createConceptRecord({
        id: concept2Id,
        createdAt: now,
        updatedAt: now,
      }),
    ],
    expressions: [
      createExpressionRecord({
        id: expr1Id,
        conceptId: concept1Id,
        text: 'professional mechanical plaque removal',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: now,
        updatedAt: now,
      }),
      createExpressionRecord({
        id: expr2Id,
        conceptId: concept2Id,
        text: 'Na+/K+-ATPase',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: now,
        updatedAt: now,
      }),
    ],
    provenance: [
      createProvenanceRecord({
        id: prov1Id,
        expressionId: expr1Id,
        kind: 'manual',
        createdAt: now,
      }),
      createProvenanceRecord({
        id: prov2Id,
        expressionId: expr2Id,
        kind: 'manual',
        createdAt: now,
      }),
    ],
  };
}

describe('R2 & R4: Bounded Block Extraction (H04), Hierarchical Document Scope (H05), Language Integrity (H06), Candidate Quality (H07), Linear Projections (H14), and Bulk Approval Coordinator (R4)', () => {
  it('H04: analyzeTextInBoundedBlocks produces exact global UTF-16 spans and state equivalence with single-pass analyzeText across block boundaries and surrogate pairs', async () => {
    const snapshot = buildTestLibrarySnapshot();
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();

    const paragraph1 =
      'Periodontal ligament stem cells were evaluated 🧪 alongside TNF-α signaling and professional mechanical plaque removal in gingival crevicular fluid. ';
    const paragraph2 =
      'Subsequent subgingival instrumentation preserved Na+/K+-ATPase activity and reduced alveolar bone resorption across CD4+ T lymphocytes and p53 expression. ';
    const paragraph3 =
      'Additionally, professional mechanical plaque removal improved clinical attachment level and probing pocket depth measurements in chronic periodontitis.';
    const text = `${paragraph1}\n\n${paragraph2}\n\n${paragraph3}`;

    const parsedDocument = parseDocumentText(text, 'markdown', DEFAULT_PROCESSING_LIMITS);

    const singlePass = await analyzeText(text, snapshot, nlp, matcher, {
      parsedDocument,
      grammarMode: 's1-grammar-1',
      enableEnglishAdvisoryMorphology: true,
    });

    const chunked = await analyzeTextInBoundedBlocks(text, snapshot, nlp, matcher, {
      parsedDocument,
      grammarMode: 's1-grammar-1',
      enableEnglishAdvisoryMorphology: true,
      targetBlockChars: 160,
    });

    expect(chunked.blockCoverage.totalBlocks).toBeGreaterThan(2);
    expect(chunked.blockCoverage.analyzedBlocks).toBe(chunked.blockCoverage.totalBlocks);

    // Every single-pass occurrence span must exist with identical global UTF-16 offsets and state
    const singlePassKeys = singlePass.occurrences.map(
      (o) => `${o.start}:${o.end}:${o.surface}:${o.state}`,
    );
    const chunkedKeys = chunked.run.occurrences.map(
      (o) => `${o.start}:${o.end}:${o.surface}:${o.state}`,
    );

    expect(chunkedKeys).toEqual(singlePassKeys);

    // Verify exact UTF-16 slice alignment on every occurrence (including after 🧪 surrogate pair)
    for (const occ of chunked.run.occurrences) {
      expect(text.slice(occ.start, occ.end)).toBe(occ.surface);
    }

    // Verify block planner never splits surrogate pairs
    const emojiText = `${'A'.repeat(199)}🧪${'B'.repeat(200)}`;
    const blocks = planBoundedDocumentBlocks({
      text: emojiText,
      targetBlockChars: 200,
      overlapChars: 32,
    });
    for (const b of blocks) {
      const slice = emojiText.slice(b.rawStart, b.rawEnd);
      // No lone high or low surrogate at slice boundaries
      const firstCode = slice.charCodeAt(0);
      const lastCode = slice.charCodeAt(slice.length - 1);
      expect(firstCode >= 0xdc00 && firstCode <= 0xdfff).toBe(false);
      expect(lastCode >= 0xd800 && lastCode <= 0xdbff).toBe(false);
    }
  });

  it('H05: applyDocumentScopePreset tracks nested heading levels and optional table/legend exclusions while preserving exact global UTF-16 offsets', () => {
    const markdown = [
      '# Introduction',
      'Gingival crevicular fluid biomarkers were measured.',
      '',
      '## Declarations',
      '### Funding',
      'Supported by Grant 12345.',
      '### Competing Interests',
      'The authors declare no competing interests.',
      '',
      '## Discussion',
      'Subgingival biofilm control improved clinical attachment level.',
      '',
      '### Table 1. Baseline periodontal parameters',
      '| Parameter | Value |',
      '| --- | --- |',
      '| PD | 4.2 mm |',
      '',
      '## Kaynaklar',
      '1. Lindhe J et al. Clinical Periodontology.',
    ].join('\n');

    const baseParsed = parseDocumentText(markdown, 'markdown', DEFAULT_PROCESSING_LIMITS);
    const scoped = applyDocumentScopePreset(baseParsed, 'main-text-and-methods');

    // Nested ### Funding and ### Competing Interests under ## Declarations must remain excluded,
    // while ## Discussion must re-enable inclusion, and ## Kaynaklar (Turkish References) must be excluded.
    expect(scoped.excludedSectionLabels.some((l) => l.includes('Declarations'))).toBe(true);
    expect(scoped.excludedSectionLabels.some((l) => l.includes('Table 1'))).toBe(true);
    expect(scoped.excludedSectionLabels.some((l) => l.includes('Kaynaklar'))).toBe(true);
    expect(scoped.excludedCharCount).toBeGreaterThan(0);
    expect(scoped.includedCharCount + scoped.excludedCharCount).toBe(markdown.length);

    const fundingOffset = markdown.indexOf('Supported by Grant');
    const discussionOffset = markdown.indexOf('Subgingival biofilm control');
    const tableOffset = markdown.indexOf('Baseline periodontal parameters');
    const kaynaklarOffset = markdown.indexOf('Lindhe J');

    const isExcludedAt = (offset: number) =>
      scoped.parsedDocument.excludedRanges.some((r) => offset >= r.start && offset < r.end);

    expect(isExcludedAt(fundingOffset)).toBe(true);
    expect(isExcludedAt(discussionOffset)).toBe(false);
    expect(isExcludedAt(tableOffset)).toBe(true);
    expect(isExcludedAt(kaynaklarOffset)).toBe(true);

    // With main-text-tables-and-legends, Table 1 is included while Declarations and Kaynaklar remain excluded
    const withTables = applyDocumentScopePreset(baseParsed, 'main-text-tables-and-legends');
    const isTableExcluded = withTables.parsedDocument.excludedRanges.some(
      (r) => tableOffset >= r.start && tableOffset < r.end,
    );
    expect(isTableExcluded).toBe(false);
  });

  it('H06: inferDiscoverExpressionLanguage honors explicit Turkish and Mixed sourceLanguage modes without hardcoding English', () => {
    expect(inferDiscoverExpressionLanguage('periodontal cep derinliği', 'tr')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    expect(inferDiscoverExpressionLanguage('klinik ataşman kaybı', 'mixed')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    expect(inferDiscoverExpressionLanguage('gingival crevicular fluid', 'mixed')).toEqual({
      kind: 'language',
      tag: 'en',
    });
    expect(inferDiscoverExpressionLanguage('alveolar bone loss', 'en')).toEqual({
      kind: 'language',
      tag: 'en',
    });
  });

  it('H07: candidate quality heuristic defaults unconfirmed items to uncertain, demotes study labels and generic/clause fragments, and preserves domain terms & symbols', () => {
    // 1. Unconfirmed single-occurrence neutral noun defaults to 'uncertain' rather than blanket 'domain-terminology'
    const neutralAssessment = assessScientificCandidateQuality({
      surface: 'local clinical observation',
      normalizedSurface: 'local clinical observation',
      frequency: 1,
      state: 'new-candidate',
    });
    expect(neutralAssessment.category).toBe('uncertain');

    // 2. Repeated generic words (frequency >= 2) are NOT promoted to domain-terminology
    const repeatedGeneric = assessScientificCandidateQuality({
      surface: 'results',
      normalizedSurface: 'results',
      frequency: 8,
      state: 'new-candidate',
    });
    expect(repeatedGeneric.category).toBe('low-priority-fragment-or-noise');
    expect(repeatedGeneric.isEligibleForTopNRecommendation).toBe(false);

    // 3. Study-local labels (Group A, Cohort 1) are demoted
    const studyLabel = assessScientificCandidateQuality({
      surface: 'Group A',
      normalizedSurface: 'group a',
      frequency: 5,
      state: 'new-candidate',
    });
    expect(studyLabel.category).toBe('study-local-label');
    expect(studyLabel.isEligibleForTopNRecommendation).toBe(false);

    // 4. Verbose clause fragments with finite verbs are demoted
    const clauseFragment = assessScientificCandidateQuality({
      surface: 'patients who were treated with scaling',
      normalizedSurface: 'patients who were treated with scaling',
      frequency: 2,
      state: 'new-candidate',
    });
    expect(clauseFragment.category).toBe('low-priority-fragment-or-noise');
    expect(clauseFragment.isEligibleForTopNRecommendation).toBe(false);

    // 5. Real long multi-word domain terms and statistical methods are protected and recommended
    const plaqueRemoval = assessScientificCandidateQuality({
      surface: 'professional mechanical plaque removal',
      normalizedSurface: 'professional mechanical plaque removal',
      frequency: 2,
      state: 'new-candidate',
    });
    expect(['domain-terminology', 'clinical-procedure']).toContain(plaqueRemoval.category);
    expect(plaqueRemoval.isEligibleForTopNRecommendation).toBe(true);

    const wilcoxon = assessScientificCandidateQuality({
      surface: 'Wilcoxon signed-rank test',
      normalizedSurface: 'wilcoxon signed-rank test',
      frequency: 2,
      state: 'new-candidate',
    });
    expect(['domain-terminology', 'methods-or-statistics', 'abbreviation-or-symbol']).toContain(
      wilcoxon.category,
    );
    expect(wilcoxon.isEligibleForTopNRecommendation).toBe(true);

    // 6. Synthetic gold fixture descriptive Precision / Recall / P@K benchmark
    const goldPositives = new Set([
      'professional mechanical plaque removal',
      'gingival crevicular fluid',
      'TNF-α',
      'CD4+',
      'p53',
      'Wilcoxon signed-rank test',
      'alveolar bone resorption',
    ]);
    const syntheticSurfaces = [
      'professional mechanical plaque removal',
      'gingival crevicular fluid',
      'TNF-α',
      'CD4+',
      'p53',
      'Wilcoxon signed-rank test',
      'alveolar bone resorption',
      'Group A',
      'Cohort 2',
      'results',
      'study',
      'patients who were treated with scaling',
      'Table 1',
      'statistical significance was set at',
    ];

    const mockOccurrences: Occurrence[] = syntheticSurfaces.flatMap((surface, idx) => [
      {
        id: `occ-${idx}-1`,
        start: idx * 60,
        end: idx * 60 + surface.length,
        surface,
        state: 'new-candidate' as const,
        conceptIds: [],
        expressionIds: [],
        resolvedConceptId: null,
      },
      {
        id: `occ-${idx}-2`,
        start: idx * 60 + 25,
        end: idx * 60 + 25 + surface.length,
        surface,
        state: 'new-candidate' as const,
        conceptIds: [],
        expressionIds: [],
        resolvedConceptId: null,
      },
    ]);

    const mockGroups = projectReviewGroups({
      scopeId: 'gold-fixture',
      occurrences: mockOccurrences,
      rankedGroups: [],
      rankMode: 'source-order',
    });

    const qualityMap = assessReviewGroupsScientificQuality(mockGroups);
    const shortlist = selectTopNRecommendedReviewGroups(mockGroups, qualityMap, 50);
    const recommendedSurfaces = shortlist.recommendedGroups.map((g) => g.displaySurface);

    const truePositives = recommendedSurfaces.filter((s) => goldPositives.has(s)).length;
    const precision = truePositives / Math.max(1, recommendedSurfaces.length);
    const recall = truePositives / goldPositives.size;

    expect(precision).toBe(1);
    expect(recall).toBe(1);
  });

  it('H14: 5,000-occurrence synthetic workload completes review-group projection, quality assessment, and display segmentation in linear time', () => {
    const occurrences: Occurrence[] = [];
    const parts: string[] = [];
    let cursor = 0;

    for (let i = 0; i < 5000; i += 1) {
      const term = `periodontal biomarker-${i % 400}`;
      const prefix = i === 0 ? '' : ' in clinical observation ';
      parts.push(prefix);
      cursor += prefix.length;
      const start = cursor;
      parts.push(term);
      cursor += term.length;
      const end = cursor;
      occurrences.push({
        id: `occ-${i}`,
        start,
        end,
        surface: term,
        state: 'new-candidate',
        conceptIds: [],
        expressionIds: [],
        resolvedConceptId: null,
      });
    }

    const fullText = parts.join('');
    const t0 = performance.now();

    const groups = projectReviewGroups({
      scopeId: 'perf-run-5000',
      occurrences,
      rankedGroups: [],
      rankMode: 'source-order',
    });
    const qualityMap = assessReviewGroupsScientificQuality(groups, fullText);
    const segments = buildDisplaySegments(fullText, occurrences, null);

    const elapsedMs = performance.now() - t0;

    expect(groups.length).toBe(400);
    expect(qualityMap.size).toBe(400);
    expect(segments.length).toBeGreaterThan(5000);
    // Linear indexed pipeline should complete well under 1,500 ms even in constrained CI containers
    expect(elapsedMs).toBeLessThan(1500);
  });

  it('R4: bulk approval coordinator enforces <=250 ChangeOps per atomic batch (counting 2-op homonym overrides), halts on mid-sequence failure, and aborts on external libraryGeneration switch', () => {
    const drafts: CurationCartItemDraft[] = [];
    for (let i = 0; i < 200; i += 1) {
      drafts.push({
        kind: 'createConcept',
        occurrenceId: `occ-${i}`,
        start: i * 10,
        end: i * 10 + 5,
        surface: `Term ${i}`,
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        // First 60 items have homonym overrides -> 2 ChangeOps each (60*2 + 140*1 = 260 ChangeOps total!)
        ...(i < 60 ? { homonymOverrideReason: 'Distinct domain homonym rationale' } : {}),
      });
    }

    expect(countOpsForCurationDraft(drafts[0])).toBe(2);
    expect(countOpsForCurationDraft(drafts[100])).toBe(1);

    const batches = partitionDraftsIntoAtomicBatches(drafts);
    expect(batches.length).toBe(2);

    const batch1Ops = batches[0].opCount;
    const batch2Ops = batches[1].opCount;
    expect(batch1Ops).toBeLessThanOrEqual(250);
    expect(batch2Ops).toBeLessThanOrEqual(250);
    expect(batch1Ops + batch2Ops).toBe(260);

    const snapGen1 = buildTestLibrarySnapshot();
    const started = startBulkApprovalSequence({
      batches: batches.map((b) => b.drafts),
      libraryGeneration: snapGen1.libraryGeneration,
      partialCoverageWarning: 'Packet 1 of 2 reviewed',
    });

    expect(started.state.totalBatchesPlanned).toBe(2);
    expect(started.state.committedBatchesCount).toBe(0);
    expect(started.state.pendingBatches.length).toBe(1);

    // Advance after Batch 1 commits on same libraryGeneration
    const advanced = advanceBulkApprovalSequenceAfterCommit({
      state: started.state,
      latestSnapshot: { ...snapGen1, libraryRevision: snapGen1.libraryRevision + 1 },
    });
    expect(advanced.action).toBe('advance-to-next');
    expect(advanced.nextState.committedBatchesCount).toBe(1);
    expect(advanced.nextState.pendingBatches.length).toBe(0);

    // If an external destructive restore changes libraryGeneration mid-sequence, fail closed
    const restarted = startBulkApprovalSequence({
      batches: batches.map((b) => b.drafts),
      libraryGeneration: snapGen1.libraryGeneration,
    });
    const genSwitched = advanceBulkApprovalSequenceAfterCommit({
      state: restarted.state,
      latestSnapshot: {
        ...snapGen1,
        libraryGeneration: '99999999-9999-4999-8999-999999999999',
        libraryRevision: 1,
      },
    });
    expect(genSwitched.action).toBe('aborted-generation-switch');
    expect(genSwitched.nextState.pendingBatches.length).toBe(0);

    // Stopping on mid-sequence error never rolls back or retries already committed batches
    const stopped = stopBulkApprovalSequenceOnFailureOrStale({
      state: advanced.nextState,
      reason: 'Revision conflict on Batch 2',
    });
    expect(stopped.committedBatchesCount).toBe(1);
    expect(stopped.pendingBatches.length).toBe(0);
    expect(stopped.stoppedReason).toContain('Revision conflict');
  });
});
