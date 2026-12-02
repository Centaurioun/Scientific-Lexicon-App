import { describe, expect, it } from 'vitest';
import {
  isAllowedProviderModel,
  parseUpstreamProviderJsonResponse,
} from '@/application/ai-providers';
import {
  assessScientificCandidateQuality,
  selectTopNRecommendedReviewGroups,
} from '@/application/candidate-quality';
import {
  buildDiscoverAiReviewPacketPlan,
  computeAiReviewCoverageSummary,
  isDiscoverAiPacketPlanFresh,
  retrieveRelevantLexiconContextForGroups,
  runCompleteLocalRuleReview,
} from '@/application/discover-ai-review';
import { parseDocumentText } from '@/application/document-input';
import type { ReviewGroup } from '@/application/review-groups';
import { createWorkspaceBundleEnvelope } from '@/application/workspace-bundle';
import { groupQaFindingsBySpan } from '@/application/writing-qa-grouping';
import { applyDocumentScopePreset, isSpanEligibleInDocument } from '@/domain/document-input';
import type { ExtractionRun } from '@/domain/extraction';
import { createEmptyPhraseEditorialWorkspace } from '@/domain/phrasebank';
import { DEFAULT_PROCESSING_LIMITS } from '@/domain/processing-limits';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import type { QaFinding } from '@/domain/writing-qa';

function makeSyntheticGroup(index: number, surface: string, count = 2): ReviewGroup {
  const start = index * 32;
  const end = start + surface.length;
  const occ = {
    id: `occ:${start}:${end}`,
    surface,
    start,
    end,
    state: 'new-candidate' as const,
    conceptIds: [] as readonly string[],
    expressionIds: [] as readonly string[],
  };
  return {
    key: `grp:${surface}:${index}`,
    scopeId: 'run-synthetic',
    familyKind: 'exact',
    normalizedSurface: surface.toLowerCase(),
    displaySurface: surface,
    occurrenceCount: count,
    firstStart: start,
    firstEnd: end,
    variants: [{ surface, count, firstStart: start }],
    states: ['new-candidate'],
    countsByState: { 'new-candidate': count },
    hasMixedStates: false,
    hasMixedAssociations: false,
    subgroups: [],
    occurrences: [occ],
    conceptIds: [],
    expressionIds: [],
    primaryRankedCandidate: null,
    bestRankIndex: index,
  } as unknown as ReviewGroup;
}

describe('TermForge Consolidated Overhaul Regressions (OP01a–OP08)', () => {
  describe('OP02a: Document scope preset exclusions preserve global UTF-16 offsets', () => {
    it('excludes References and Funding while keeping exact source text and eligible spans', () => {
      const markdown = [
        '# Introduction',
        'Periodontal ligament fibroblasts express TNF-α.',
        '',
        '## Methods',
        'Serum CRP levels were measured in triplicate.',
        '',
        '## Funding',
        'Supported by Synthetic Grant 001.',
        '',
        '## References',
        '1. Author A. Synthetic citation text.',
      ].join('\n');

      const parsed = parseDocumentText(markdown, 'markdown', DEFAULT_PROCESSING_LIMITS);
      const scoped = applyDocumentScopePreset(parsed, 'main-text-and-methods');

      expect(scoped.parsedDocument.text).toBe(markdown);
      expect(scoped.excludedSectionLabels.length).toBeGreaterThanOrEqual(2);

      const tnfIndex = markdown.indexOf('TNF-α');
      const refIndex = markdown.indexOf('Synthetic citation');
      expect(
        isSpanEligibleInDocument(tnfIndex, tnfIndex + 'TNF-α'.length, scoped.parsedDocument),
      ).toBe(true);
      expect(
        isSpanEligibleInDocument(
          refIndex,
          refIndex + 'Synthetic citation'.length,
          scoped.parsedDocument,
        ),
      ).toBe(false);
    });
  });

  describe('OP02b: Scientific candidate intelligence and post-analysis Top-N selection', () => {
    it('demotes study-local labels, avoids misclassifying plain hyphens as symbols, and protects CD4+/CD4++', () => {
      const studyLabel = assessScientificCandidateQuality({
        surface: 'Group A',
        normalizedSurface: 'group a',
        frequency: 5,
        state: 'new-candidate',
      });
      expect(studyLabel.category).toBe('study-local-label');
      expect(studyLabel.isEligibleForTopNRecommendation).toBe(false);

      const plainHyphen = assessScientificCandidateQuality({
        surface: 'well-known',
        normalizedSurface: 'well-known',
        frequency: 2,
        state: 'new-candidate',
      });
      expect(plainHyphen.category).not.toBe('abbreviation-or-symbol');

      const symbolA = assessScientificCandidateQuality({
        surface: 'CD4+',
        normalizedSurface: 'cd4+',
        frequency: 3,
        state: 'new-candidate',
      });
      const symbolB = assessScientificCandidateQuality({
        surface: 'CD4++',
        normalizedSurface: 'cd4++',
        frequency: 3,
        state: 'new-candidate',
      });
      expect(symbolA.category).toBe('abbreviation-or-symbol');
      expect(symbolB.category).toBe('abbreviation-or-symbol');
      expect(symbolA.isProtectedScientificForm).toBe(true);
      expect(symbolB.isProtectedScientificForm).toBe(true);
    });

    it('applies Top-N slicing after full scope assessment without selecting study-local labels', () => {
      const groups: ReviewGroup[] = [
        makeSyntheticGroup(0, 'Group A', 10),
        makeSyntheticGroup(1, 'Cohort 1', 8),
        ...Array.from({ length: 54 }, (_, idx) =>
          makeSyntheticGroup(idx + 2, `periodontal biomarker ${idx + 1}`, 4),
        ),
      ];
      const qualityMap = new Map(
        groups.map((g) => [
          g.key,
          assessScientificCandidateQuality({
            surface: g.displaySurface,
            normalizedSurface: g.normalizedSurface,
            frequency: g.occurrenceCount,
            state: 'new-candidate',
          }),
        ]),
      );

      const top50 = selectTopNRecommendedReviewGroups(groups, qualityMap, 50);

      expect(top50.recommendedGroups.length).toBe(50);
      expect(top50.eligibleCount).toBe(54);
      expect(top50.totalEvaluatedGroups).toBe(56);
      expect(top50.recommendedGroups.some((g) => g.displaySurface === 'Group A')).toBe(false);
      expect(top50.recommendedGroups.some((g) => g.displaySurface === 'Cohort 1')).toBe(false);
    });
  });

  describe('OP04a–OP04c: Complete 433-group local coverage, multi-packet batching, full-library retrieval, and stale invalidation', () => {
    const baseSnapshot = createEmptySnapshot();
    const textChunks: string[] = [];
    const groups433: ReviewGroup[] = [];
    for (let i = 0; i < 433; i += 1) {
      const surface = `synTerm${i} biomarker`;
      const start = textChunks.join(' ').length + (textChunks.length > 0 ? 1 : 0);
      textChunks.push(surface);
      const end = start + surface.length;
      groups433.push({
        key: `grp:${surface}`,
        scopeId: 'run-433-synthetic',
        familyKind: 'exact',
        normalizedSurface: surface.toLowerCase(),
        displaySurface: surface,
        occurrenceCount: 2,
        firstStart: start,
        firstEnd: end,
        variants: [{ surface, count: 2, firstStart: start }],
        states: ['new-candidate'],
        countsByState: { 'new-candidate': 2 },
        hasMixedStates: false,
        hasMixedAssociations: false,
        subgroups: [],
        occurrences: [
          {
            id: `occ:${start}:${end}`,
            surface,
            start,
            end,
            state: 'new-candidate',
            conceptIds: [],
            expressionIds: [],
          },
        ],
        conceptIds: [],
        expressionIds: [],
        primaryRankedCandidate: null,
        bestRankIndex: i,
      } as unknown as ReviewGroup);
    }

    const fullText = textChunks.join(' ');
    const syntheticRun = {
      id: 'run-433-synthetic',
      createdAt: '2026-12-02T10:00:00.000Z',
      text: fullText,
      algorithmVersion: 's1-grammar-1',
      libraryGeneration: baseSnapshot.libraryGeneration,
      libraryRevision: baseSnapshot.libraryRevision,
      tokens: [],
      occurrences: groups433.flatMap((g) => g.occurrences),
    } as unknown as ExtractionRun;

    const qualityMap = new Map(
      groups433.map((g) => [
        g.key,
        assessScientificCandidateQuality({
          surface: g.displaySurface,
          normalizedSurface: g.normalizedSurface,
          frequency: g.occurrenceCount,
          state: 'new-candidate',
        }),
      ]),
    );

    it('reviews 100% of 433 candidate groups locally with zero 120-group truncation (TF-02 / TF-04)', async () => {
      const evaluated = await runCompleteLocalRuleReview({
        run: syntheticRun,
        groups: groups433,
        qualityByGroupKey: qualityMap,
        snapshot: baseSnapshot,
      });

      expect(evaluated.groundedGroups.length).toBe(433);
      expect(evaluated.packet.candidateGroups.length).toBe(433);
    });

    it('partitions 433 groups into bounded external packets (<= 120 groups & <= 256 KiB each) and tracks non-overlapping coverage', async () => {
      const plan = await buildDiscoverAiReviewPacketPlan({
        run: syntheticRun,
        groups: groups433,
        qualityByGroupKey: qualityMap,
        snapshot: baseSnapshot,
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
        refinementInstruction: 'Focus on biomarkers',
      });

      expect(plan.totalEligibleGroups).toBe(433);
      expect(plan.packets.length).toBeGreaterThanOrEqual(4);
      let summedGroupCounts = 0;
      for (const pkt of plan.packets) {
        summedGroupCounts += pkt.groupCount;
        expect(pkt.groupCount).toBeLessThanOrEqual(120);
        expect(pkt.byteLength).toBeLessThanOrEqual(256 * 1024);
      }
      expect(summedGroupCounts).toBe(433);

      // Simulate partial completion: packet 1 completed, packet 2 failed, rest pending
      const mutatedPackets = plan.packets.map((pkt, idx) =>
        idx === 0
          ? { ...pkt, status: 'completed' as const }
          : idx === 1
            ? { ...pkt, status: 'failed' as const }
            : pkt,
      );
      const coverage = computeAiReviewCoverageSummary({
        totalEligibleGroups: 433,
        packets: mutatedPackets,
      });

      expect(
        coverage.reviewedCount +
          coverage.pendingCount +
          coverage.runningCount +
          coverage.failedCount +
          coverage.excludedOrCancelledCount,
      ).toBe(coverage.totalEligibleGroups);
      expect(coverage.isPartial).toBe(true);
      expect(coverage.isComplete).toBe(false);
    });

    it('retrieves relevant Lexicon concepts beyond the first 120 entries (TF-03)', () => {
      const now = '2026-12-02T10:00:00.000Z';
      const concepts = Array.from({ length: 180 }, (_, idx) => ({
        id: `c-${idx}`,
        revision: 1,
        lifecycleStatus: 'active' as const,
        mergedIntoConceptId: null,
        labels: [],
        definitions: [],
        subjectFields: ['biomedicine'],
        domainProfileIds: [],
        notes: '',
        createdAt: now,
        updatedAt: now,
      }));
      const expressions = Array.from({ length: 180 }, (_, idx) => ({
        id: `e-${idx}`,
        conceptId: `c-${idx}`,
        revision: 1,
        lifecycleStatus: 'active' as const,
        text: idx === 165 ? 'peri-implantitis' : `unrelatedTerm${idx}`,
        language: { kind: 'language' as const, tag: 'en' as const },
        role: 'preferred' as const,
        lexicalMetadata: {
          classKind: 'unknown' as const,
          allowlistedAlternates: [],
          blockedForms: [],
          note: '',
          policyRevision: 1,
        },
        createdAt: now,
        updatedAt: now,
      }));
      const largeSnapshot: LibrarySnapshot = {
        ...baseSnapshot,
        concepts,
        expressions,
      };

      const targetGroup = makeSyntheticGroup(0, 'peri-implantitis', 3);
      const retrieved = retrieveRelevantLexiconContextForGroups({
        groups: [targetGroup],
        snapshot: largeSnapshot,
        maxConcepts: 40,
      });

      expect(retrieved.some((c) => c.conceptId === 'c-165')).toBe(true);
    });

    it('invalidates packet plan freshness when libraryGeneration changes even if revision and concept count match', async () => {
      const plan = await buildDiscoverAiReviewPacketPlan({
        run: syntheticRun,
        groups: groups433.slice(0, 5),
        qualityByGroupKey: qualityMap,
        snapshot: baseSnapshot,
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
        refinementInstruction: '',
      });

      const regeneratedSnapshot: LibrarySnapshot = {
        ...baseSnapshot,
        libraryGeneration: `${baseSnapshot.libraryGeneration}-restored`,
      };

      expect(
        isDiscoverAiPacketPlanFresh({
          plan,
          run: syntheticRun,
          snapshot: baseSnapshot,
          providerId: 'gemini',
          modelId: 'gemini-2.5-flash',
          refinementInstruction: '',
          totalEligibleGroups: 5,
        }),
      ).toBe(true);
      expect(
        isDiscoverAiPacketPlanFresh({
          plan,
          run: syntheticRun,
          snapshot: regeneratedSnapshot,
          providerId: 'gemini',
          modelId: 'gemini-2.5-flash',
          refinementInstruction: '',
          totalEligibleGroups: 5,
        }),
      ).toBe(false);
    });
  });

  describe('OP04b: Upstream HTML gateway interception and model allowlist', () => {
    it('classifies unexpected HTML gateway responses cleanly without JSON parse crash or leaking HTML (TF-06)', async () => {
      const htmlResponse = new Response('<!DOCTYPE html><html><body>Proxy Login</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });

      const parsed = await parseUpstreamProviderJsonResponse(htmlResponse, 'Google Gemini');
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.errorCode).toBe('UPSTREAM_HTML_INTERCEPTED');
        expect(parsed.errorMessage).not.toContain('Proxy Login');
      }
    });

    it('validates explicit provider model allowlists', () => {
      expect(isAllowedProviderModel('gemini', 'gemini-2.5-flash')).toBe(true);
      expect(isAllowedProviderModel('gemini', 'untrusted-model-xyz')).toBe(false);
    });
  });

  describe('OP06a: Passage-level QA finding grouping (F07)', () => {
    it('groups multiple findings sharing exact UTF-16 span while preserving protected & homonym warnings', () => {
      const findings: QaFinding[] = [
        {
          key: 'f-1',
          kind: 'protected-expression-review',
          category: 'terminology',
          severity: 'warning',
          observedSurface: 'PD',
          sourceSpan: { start: 10, end: 12 },
          protectedOverlap: true,
          rationale: 'Protected canonical expression.',
        } as QaFinding,
        {
          key: 'f-2',
          kind: 'ambiguous-homonym',
          category: 'terminology',
          severity: 'advisory',
          observedSurface: 'PD',
          sourceSpan: { start: 10, end: 12 },
          protectedOverlap: false,
          rationale: 'Multiple concepts share PD.',
        } as QaFinding,
        {
          key: 'f-3',
          kind: 'editorial-preferred-form',
          category: 'editorial',
          severity: 'info',
          observedSurface: 'utilise',
          sourceSpan: { start: 30, end: 37 },
          protectedOverlap: false,
          suggestedForm: 'utilize',
          rationale: 'House style prefers utilize.',
        } as QaFinding,
      ];

      const grouped = groupQaFindingsBySpan(findings);
      expect(grouped.length).toBe(2);
      expect(grouped[0]!.findings.length).toBe(2);
      expect(grouped[0]!.hasProtectedOverlap).toBe(true);
      expect(grouped[0]!.hasAmbiguousHomonym).toBe(true);
      expect(grouped[0]!.highestSeverity).toBe('warning');
      expect(grouped[1]!.findings.length).toBe(1);
    });
  });

  describe('OP07b: Versioned workspace bundle envelope with independent digests (F10)', () => {
    it('creates a versioned bundle with independent digests and keeps combined destructive restore gated', async () => {
      const lexSnap = createEmptySnapshot();
      const pbSnap = createEmptyPhraseEditorialWorkspace();

      const bundle = await createWorkspaceBundleEnvelope({
        lexiconSnapshot: lexSnap,
        phrasebankSnapshot: pbSnap,
      });

      expect(bundle.format).toBe('termforge-workspace-bundle');
      expect(bundle.version).toBe(1);
      expect(bundle.coverage.lexiconIncluded).toBe(true);
      expect(bundle.coverage.phrasebankIncluded).toBe(true);
      expect(bundle.coverage.lexiconDigest).toBe(bundle.lexiconBackup.digest);
      expect(bundle.coverage.phrasebankDigest).toBe(bundle.phrasebankBackup?.digest);
      expect(bundle.restorePolicy.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);
      expect(bundle.bundleDigest.length).toBe(64);
    });
  });
});
