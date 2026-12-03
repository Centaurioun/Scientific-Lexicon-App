import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { parseDocumentText, readDocument } from '@/application/document-input';
import { analyzeTextInBoundedBlocks } from '@/application/extraction-chunked';
import {
  assessScientificCandidateQuality,
  evaluateSyntheticCandidateQualityBenchmark,
  selectTopNRecommendedReviewGroups,
  type SyntheticCandidateBenchmarkItem,
} from '@/application/candidate-quality';
import { retrieveRelevantLexiconContextForGroups, runCompleteLocalRuleReview } from '@/application/discover-ai-review';
import { projectReviewGroups } from '@/application/review-groups';
import { applyDocumentScopePreset } from '@/domain/document-input';
import { rankCandidates, type NlpEngine, type Token } from '@/domain/extraction';
import { DEFAULT_PROCESSING_LIMITS, OccurrenceLimitExceededError } from '@/domain/processing-limits';
import { createEmptySnapshot, DEFAULT_LEXICAL_METADATA } from '@/domain/schema';
import { inferDiscoverExpressionLanguage } from '@/features/extraction/bulk-approval-coordinator';

/**
 * Fast deterministic synthetic tokenizer for large-document (>200k UTF-16, >5k occurrences) tests.
 */
const fastSyntheticNlp: NlpEngine = {
  async analyze(text: string): Promise<Token[]> {
    const tokens: Token[] = [];
    const wordRe = /[A-Za-z0-9ğüşıöçĞÜŞİÖÇαβγ+\-]+/g;
    let sentenceId = 0;
    let m = wordRe.exec(text);
    while (m !== null) {
      const surface = m[0];
      const lower = surface.toLowerCase();
      const start = m.index;
      const end = start + surface.length;
      const pos: Token['pos'] =
        lower === 'expressed'
          ? 'VERB'
          : lower === 'in'
            ? 'ADP'
            : lower === 'and'
              ? 'OTHER'
              : /^\d+$/.test(surface)
                ? 'NUM'
                : lower === 'clinical' || lower === 'gingival'
                  ? 'ADJ'
                  : 'NOUN';
      tokens.push({
        start,
        end,
        surface,
        pos,
        sentenceId,
      });
      if (text[end] === '.') {
        sentenceId += 1;
      }
      m = wordRe.exec(text);
    }
    return tokens;
  },
};

describe('FC02 — Scientific Discovery, Chunked Capacity (>200k UTF-16 & >5k Occurrences) & Candidate Quality', () => {
  it('ingests and analyzes a document >200,000 UTF-16 chars with >5,000 occurrences across bounded blocks with exact global offsets and no duplicates', async () => {
    const snapshot = createEmptySnapshot();
    const matcher = new RevisionCachedRegisteredMatcher();

    // Build 2,600 distinct sentences (~234,000 UTF-16 characters, >200k chars and >5k occurrences, <25k default whole-run cap)
    const sentences: string[] = [];
    for (let i = 0; i < 2600; i += 1) {
      sentences.push(
        `In clinical evaluation ${i + 1}, patients expressed IL-${(i % 18) + 1} and TNF-α within gingival tissue. `,
      );
    }
    const longText = sentences.join('');
    expect(longText.length).toBeGreaterThan(220_000);

    // 1. Both paste (parseDocumentText) and file upload (readDocument) succeed with allowChunkedDocumentCapacity: true
    const parsedFromPaste = parseDocumentText(longText, 'txt', DEFAULT_PROCESSING_LIMITS, {
      allowChunkedDocumentCapacity: true,
    });
    expect(parsedFromPaste.text.length).toBe(longText.length);

    const bytes = new TextEncoder().encode(longText);
    const parsedFromFile = await readDocument(
      {
        name: 'synthetic-large-manuscript.txt',
        size: bytes.byteLength,
        async arrayBuffer() {
          return bytes.buffer;
        },
      },
      DEFAULT_PROCESSING_LIMITS,
      undefined,
      { allowChunkedDocumentCapacity: true },
    );
    expect(parsedFromFile.text.length).toBe(longText.length);

    // 2. Chunked extraction processes >200k chars and >5,000 occurrences across bounded 32k blocks
    let progressEvents = 0;
    const { run, blockCoverage } = await analyzeTextInBoundedBlocks(
      longText,
      snapshot,
      fastSyntheticNlp,
      matcher,
      {
        parsedDocument: parsedFromPaste,
        maxBlockChars: 32_000,
        onBlockProgress: () => {
          progressEvents += 1;
        },
      },
    );

    expect(blockCoverage.blockMode).toBe('bounded-blocks');
    expect(blockCoverage.totalBlocks).toBeGreaterThanOrEqual(7);
    expect(blockCoverage.analyzedBlocks).toBe(blockCoverage.totalBlocks);
    expect(progressEvents).toBe(blockCoverage.totalBlocks);
    expect(run.occurrences.length).toBeGreaterThan(5_000);

    // Verify exact global UTF-16 offsets and zero duplicate [start, end) spans
    const seenSpans = new Set<string>();
    for (const occ of run.occurrences) {
      const spanKey = `${occ.start}:${occ.end}`;
      expect(seenSpans.has(spanKey)).toBe(false);
      seenSpans.add(spanKey);
      expect(longText.slice(occ.start, occ.end)).toBe(occ.surface);
    }

    // 3. Rejects cleanly (never truncates silently) if whole-run occurrence ceiling is exhausted
    await expect(
      analyzeTextInBoundedBlocks(longText, snapshot, fastSyntheticNlp, matcher, {
        parsedDocument: parsedFromPaste,
        maxBlockChars: 32_000,
        maxWholeRunCandidateOccurrences: 2_500,
      }),
    ).rejects.toBeInstanceOf(OccurrenceLimitExceededError);
  });

  it('enforces EN, TR, and mixed language tagging and research field Lexicon relevance without saving TR as EN', async () => {
    // Turkish expression without diacritics when sourceLanguage is 'tr' MUST be tagged 'tr'
    expect(inferDiscoverExpressionLanguage('periodontal sondalama', 'tr')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    expect(inferDiscoverExpressionLanguage('klinik atasman seviyesi', 'tr')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    // Mixed language mode distinguishes Turkish diacritics vs English
    expect(inferDiscoverExpressionLanguage('diş eti oluğu sıvısı', 'mixed')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    expect(inferDiscoverExpressionLanguage('gingival crevicular fluid', 'mixed')).toEqual({
      kind: 'language',
      tag: 'en',
    });

    // Research field choice boosts matching domain concepts in Lexicon context retrieval
    const baseSnapshot = createEmptySnapshot();
    const snapshot = {
      ...baseSnapshot,
      concepts: [
        {
          id: 'c-cardio',
          createdAt: '2026-12-03T00:00:00.000Z',
          updatedAt: '2026-12-03T00:00:00.000Z',
          revision: 1,
          lifecycleStatus: 'active' as const,
          mergedIntoConceptId: null,
          labels: [],
          subjectFields: ['Cardiology'],
          definitions: [],
          notes: '',
          domainProfileIds: [],
        },
        {
          id: 'c-perio',
          createdAt: '2026-12-03T00:00:00.000Z',
          updatedAt: '2026-12-03T00:00:00.000Z',
          revision: 1,
          lifecycleStatus: 'active' as const,
          mergedIntoConceptId: null,
          labels: [],
          subjectFields: ['Periodontology', 'Dentistry'],
          definitions: [],
          notes: '',
          domainProfileIds: [],
        },
      ],
      expressions: [
        {
          id: 'e-cardio',
          conceptId: 'c-cardio',
          text: 'ventricular index',
          language: { kind: 'language' as const, tag: 'en' as const },
          role: 'preferred' as const,
          lifecycleStatus: 'active' as const,
          lexicalMetadata: DEFAULT_LEXICAL_METADATA,
          createdAt: '2026-12-03T00:00:00.000Z',
          updatedAt: '2026-12-03T00:00:00.000Z',
          revision: 1,
        },
        {
          id: 'e-perio',
          conceptId: 'c-perio',
          text: 'subgingival index',
          language: { kind: 'language' as const, tag: 'en' as const },
          role: 'preferred' as const,
          lifecycleStatus: 'active' as const,
          lexicalMetadata: DEFAULT_LEXICAL_METADATA,
          createdAt: '2026-12-03T00:00:00.000Z',
          updatedAt: '2026-12-03T00:00:00.000Z',
          revision: 1,
        },
      ],
    };

    const retrieved = retrieveRelevantLexiconContextForGroups({
      groups: [],
      snapshot,
      researchField: 'Periodontology / dentistry',
      maxConcepts: 1,
    });
    expect(retrieved).toHaveLength(1);
    expect(retrieved[0]?.conceptId).toBe('c-perio');
  });

  it('protects rare long scientific terms and exact biomedical symbols while demoting noise and reporting descriptive non-G5 precision@K and recall@K', () => {
    // Rare long scientific term (frequency === 1, 4 tokens) is protected and promoted
    const rareLong = assessScientificCandidateQuality({
      surface: 'subgingival mechanical biofilm debridement',
      normalizedSurface: 'subgingival mechanical biofilm debridement',
      frequency: 1,
      state: 'new-candidate',
    });
    expect(['domain-terminology', 'clinical-procedure']).toContain(rareLong.category);
    expect(rareLong.priorityTier).toBe('high-priority');
    expect(rareLong.isEligibleForTopNRecommendation).toBe(true);

    // Exact scientific symbols & case variants remain protected
    for (const sym of ['p53', 'P53', 'IL-6', 'CD4+', 'CD4++', 'TNF-α']) {
      const q = assessScientificCandidateQuality({
        surface: sym,
        normalizedSurface: sym.toLowerCase(),
        frequency: 1,
        state: 'new-candidate',
      });
      expect(q.isProtectedScientificForm).toBe(true);
      expect(q.priorityTier).toBe('high-priority');
    }

    // Ambiguous single word without scientific evidence defaults to uncertain
    const uncertainWord = assessScientificCandidateQuality({
      surface: 'pathway',
      normalizedSurface: 'pathway',
      frequency: 1,
      state: 'new-candidate',
    });
    expect(uncertainWord.category).toBe('uncertain');

    // Descriptive synthetic labelled corpus benchmark (precision@K, recall@K, non-G5)
    const corpus: SyntheticCandidateBenchmarkItem[] = [
      { surface: 'TNF-α', frequency: 4, isRelevantScientificTerm: true },
      { surface: 'IL-6', frequency: 3, isRelevantScientificTerm: true },
      { surface: 'CD4+', frequency: 3, isRelevantScientificTerm: true },
      { surface: 'p53', frequency: 2, isRelevantScientificTerm: true },
      { surface: 'probing pocket depth', frequency: 5, isRelevantScientificTerm: true },
      { surface: 'clinical attachment loss', frequency: 4, isRelevantScientificTerm: true },
      { surface: 'gingival crevicular fluid', frequency: 3, isRelevantScientificTerm: true },
      { surface: 'subgingival mechanical biofilm debridement', frequency: 1, isRelevantScientificTerm: true },
      { surface: 'Wilcoxon signed-rank test', frequency: 2, isRelevantScientificTerm: true },
      { surface: 'Bonferroni multiplicity adjustment', frequency: 1, isRelevantScientificTerm: true },
      { surface: 'Group A', frequency: 12, isRelevantScientificTerm: false },
      { surface: 'Cohort 1', frequency: 9, isRelevantScientificTerm: false },
      { surface: 'Patient 2', frequency: 8, isRelevantScientificTerm: false },
      { surface: 'of the', frequency: 20, isRelevantScientificTerm: false },
      { surface: 'et al.', frequency: 15, isRelevantScientificTerm: false },
      { surface: 'Table 1', frequency: 6, isRelevantScientificTerm: false },
      { surface: 'results', frequency: 18, isRelevantScientificTerm: false },
      { surface: 'study', frequency: 25, isRelevantScientificTerm: false },
      { surface: 've hasta', frequency: 10, language: 'tr', isRelevantScientificTerm: false },
    ];

    const report = evaluateSyntheticCandidateQualityBenchmark(corpus, [5, 10]);
    expect(report.g5ScientificQualificationEstablished).toBe(false);
    expect(report.nonG5Disclosure).toMatch(/non-G5/i);
    expect(report.metricsByK[5]?.precisionAtK).toBe(1);
    expect(report.metricsByK[10]?.precisionAtK).toBe(1);
    expect(report.metricsByK[10]?.recallAtK).toBe(1);
  });
});
