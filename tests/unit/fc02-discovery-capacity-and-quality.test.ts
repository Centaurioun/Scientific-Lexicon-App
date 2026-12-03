import { describe, expect, it } from 'vitest';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import {
  assessReviewGroupsScientificQuality,
  assessScientificCandidateQuality,
  evaluateSyntheticCandidateQualityBenchmark,
  selectTopNRecommendedReviewGroups,
  type SyntheticCandidateBenchmarkItem,
  type TopNRecommendationLimit,
} from '@/application/candidate-quality';
import { reconcileExtractionRunAfterOwnCommit } from '@/application/curation-cart';
import { retrieveRelevantLexiconContextForGroups } from '@/application/discover-ai-review';
import { parseDocumentText, readDocument } from '@/application/document-input';
import { analyzeText, InputLimitError } from '@/application/extraction';
import { analyzeTextInBoundedBlocks } from '@/application/extraction-chunked';
import { rankCandidates } from '@/application/ranking';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import { applyDocumentScopePreset } from '@/domain/document-input';
import { type NlpEngine, type Token } from '@/domain/extraction';
import {
  DEFAULT_PROCESSING_LIMITS,
  MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS,
  OccurrenceLimitExceededError,
  type ProcessingLimits,
} from '@/domain/processing-limits';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  DEFAULT_LEXICAL_METADATA,
  type Occurrence,
} from '@/domain/schema';
import { inferDiscoverExpressionLanguage } from '@/features/extraction/bulk-approval-coordinator';

/**
 * Fast deterministic synthetic tokenizer for large-document (>200k UTF-16, >5k occurrences) tests.
 * Note: 'within' stays tagged NOUN so the retained 2,600-sentence dense fixture reproduces high
 * nominal phrase density (>25k distinct spans), while representative prose using 'in'/'alongside'/'during'
 * and 'measured' stays comfortably under the 25,000 default whole-run ceiling.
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
        lower === 'expressed' || lower === 'measured'
          ? 'VERB'
          : lower === 'in' || lower === 'during' || lower === 'alongside'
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

function makeSyntheticReviewGroup(surface: string, idx: number, frequency: number): ReviewGroup {
  const occ: Occurrence = {
    id: `occ-synth-${idx}`,
    start: idx * 10,
    end: idx * 10 + surface.length,
    surface,
    expressionIds: [],
    conceptIds: [],
    state: 'new-candidate',
    resolvedConceptId: null,
  };
  return {
    key: `${surface}::new-candidate`,
    scopeId: 'all',
    familyKind: 'exact',
    normalizedSurface: surface.toLowerCase(),
    displaySurface: surface,
    occurrenceCount: frequency,
    firstStart: occ.start,
    firstEnd: occ.end,
    variants: [{ surface, count: frequency, firstStart: occ.start }],
    states: ['new-candidate'],
    countsByState: { 'new-candidate': frequency },
    hasMixedState: false,
    hasMixedAssociations: false,
    subgroups: [],
    occurrences: [occ],
    primaryRankedCandidate: null,
    primaryRankIndex: idx,
  };
}

describe('FC02 — Scientific Discovery, Chunked Capacity (>200k UTF-16 & >5k Occurrences) & Candidate Quality', () => {
  it('ingests, analyzes under default limits, ranks, and reconciles a >200k UTF-16 char / >5k occurrence manuscript across bounded blocks', async () => {
    const snapshot = createEmptySnapshot();
    const matcher = new RevisionCachedRegisteredMatcher();

    // Build 2,500 representative sentences (~215k UTF-16 chars, ~15,000 distinct spans: >5k and <25k default whole-run limit)
    const paragraphs: string[] = [];
    for (let i = 0; i < 2_500; i += 1) {
      paragraphs.push(
        `During protocol ${i + 1}, investigators measured IL-${(i % 18) + 1} alongside TNF-α in gingival tissue.${(i + 1) % 10 === 0 ? '\n\n' : ' '}`,
      );
    }
    const longText = paragraphs.join('');
    expect(longText.length).toBeGreaterThan(205_000);
    expect(longText.length).toBeLessThan(300_000);

    // 1. Both paste (txt & markdown) and file upload succeed with allowChunkedDocumentCapacity: true under DEFAULT_PROCESSING_LIMITS
    const parsedFromPaste = parseDocumentText(longText, 'txt', DEFAULT_PROCESSING_LIMITS, {
      allowChunkedDocumentCapacity: true,
    });
    expect(parsedFromPaste.text.length).toBe(longText.length);

    const parsedFromMarkdown = parseDocumentText(longText, 'markdown', DEFAULT_PROCESSING_LIMITS, {
      allowChunkedDocumentCapacity: true,
    });
    expect(parsedFromMarkdown.text.length).toBe(longText.length);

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

    // 2. Normal default route (no custom maxWholeRunCandidateOccurrences override) completes >200k chars & >5k spans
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
    expect(blockCoverage.wholeRunOccurrenceLimit).toBe(25_000);
    expect(progressEvents).toBe(blockCoverage.totalBlocks);
    expect(run.occurrences.length).toBeGreaterThan(5_000);
    expect(run.occurrences.length).toBeLessThanOrEqual(25_000);

    // Verify exact global UTF-16 offsets and zero duplicate [start, end) spans
    const seenSpans = new Set<string>();
    for (const occ of run.occurrences) {
      const spanKey = `${occ.start}:${occ.end}`;
      expect(seenSpans.has(spanKey)).toBe(false);
      seenSpans.add(spanKey);
      expect(longText.slice(occ.start, occ.end)).toBe(occ.surface);
    }

    // 3. Deterministic C-value ranking and review grouping succeed across the >5k occurrence run
    const ranked = rankCandidates(run.occurrences, 'c-value', run.tokens);
    const groups = projectReviewGroups({
      scopeId: 'all',
      occurrences: run.occurrences,
      rankedGroups: ranked,
      rankMode: 'c-value',
    });
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.some((g) => g.displaySurface === 'TNF-α')).toBe(true);

    // 4. Own-commit reconciliation on the >200k / >5k chunked run upgrades newly registered forms without false 5k failure
    const now = '2026-12-03T00:00:00.000Z';
    const concept = createConceptRecord({ id: 'c-tnf', createdAt: now, updatedAt: now });
    const expr = createExpressionRecord({
      id: 'e-tnf',
      conceptId: concept.id,
      text: 'TNF-α',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: now,
      updatedAt: now,
    });
    const nextSnapshot = {
      ...snapshot,
      libraryRevision: snapshot.libraryRevision + 1,
      concepts: [concept],
      expressions: [expr],
    };

    const reconciledRun = await reconcileExtractionRunAfterOwnCommit({
      run,
      nextSnapshot,
      matcher,
      limits: DEFAULT_PROCESSING_LIMITS,
      wholeRunOccurrenceLimit: blockCoverage.wholeRunOccurrenceLimit,
    });
    expect(reconciledRun.id).toBe(run.id);
    expect(reconciledRun.libraryRevision).toBe(nextSnapshot.libraryRevision);
    expect(reconciledRun.occurrences).toHaveLength(run.occurrences.length);
    const tnfKnown = reconciledRun.occurrences.filter((o) => o.surface === 'TNF-α');
    expect(tnfKnown.length).toBe(2_500);
    expect(tnfKnown.every((o) => o.state === 'known-form' && o.resolvedConceptId === concept.id)).toBe(
      true,
    );
  });

  it('rejects dense inputs exceeding whole-run limits without partial output and keeps ingestion/chunked/legacy bounds consistent', async () => {
    const snapshot = createEmptySnapshot();
    const matcher = new RevisionCachedRegisteredMatcher();

    // 1. Retained original 2,600-sentence dense nominal fixture (~28,600 distinct spans > 25,000 default whole-run cap)
    const denseSentences: string[] = [];
    for (let i = 0; i < 2_600; i += 1) {
      denseSentences.push(
        `In clinical evaluation ${i + 1}, patients expressed IL-${(i % 18) + 1} and TNF-α within gingival tissue. `,
      );
    }
    const denseText = denseSentences.join('');
    const parsedDense = parseDocumentText(denseText, 'txt', DEFAULT_PROCESSING_LIMITS, {
      allowChunkedDocumentCapacity: true,
    });

    await expect(
      analyzeTextInBoundedBlocks(denseText, snapshot, fastSyntheticNlp, matcher, {
        parsedDocument: parsedDense,
        maxBlockChars: 32_000,
      }),
    ).rejects.toBeInstanceOf(OccurrenceLimitExceededError);

    // 2. Lowered user ProcessingLimits propagate identically across paste, file upload, and chunked analysis
    const loweredLimits: ProcessingLimits = {
      maxTxtInputBytes: 50_000,
      maxTextUtf16CodeUnits: 40_000,
      maxCandidateOccurrences: 2_000,
    };
    const overLoweredUtf16 = `${'alpha '.repeat(8_000)}`; // 48,000 chars (< 50k bytes, > 40k UTF-16)
    expect(() =>
      parseDocumentText(overLoweredUtf16, 'txt', loweredLimits, {
        allowChunkedDocumentCapacity: true,
      }),
    ).toThrow(InputLimitError);

    const overLoweredBytes = `${'ğ'.repeat(28_000)}`; // 28k UTF-16 chars, 56k UTF-8 bytes (> 50k bytes)
    expect(() =>
      parseDocumentText(overLoweredBytes, 'txt', loweredLimits, {
        allowChunkedDocumentCapacity: true,
      }),
    ).toThrow(InputLimitError);

    const overLoweredUtf16Bytes = new TextEncoder().encode(overLoweredUtf16);
    await expect(
      readDocument(
        {
          name: 'lowered-cap.txt',
          size: overLoweredUtf16Bytes.byteLength,
          async arrayBuffer() {
            return overLoweredUtf16Bytes.buffer;
          },
        },
        loweredLimits,
        undefined,
        { allowChunkedDocumentCapacity: true },
      ),
    ).rejects.toThrow(InputLimitError);

    await expect(
      analyzeTextInBoundedBlocks(overLoweredUtf16, snapshot, fastSyntheticNlp, matcher, {
        limits: loweredLimits,
      }),
    ).rejects.toThrow(InputLimitError);

    // 3. Invalid integer ceilings throw RangeError; fatal UTF-8 rejection & legacy single-block ceiling are preserved
    for (const badCeiling of [Number.NaN, 0, -5, 1.5, MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS + 1]) {
      expect(() =>
        parseDocumentText('valid term', 'txt', DEFAULT_PROCESSING_LIMITS, {
          allowChunkedDocumentCapacity: true,
          maxChunkedDocumentUtf16CodeUnits: badCeiling,
        }),
      ).toThrow(RangeError);
    }

    expect(() =>
      parseDocumentText('a '.repeat(100_005), 'txt', DEFAULT_PROCESSING_LIMITS),
    ).toThrow(InputLimitError);

    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0x80, 0x81]);
    await expect(
      readDocument(
        {
          name: 'bad-utf8.txt',
          size: invalidUtf8.byteLength,
          async arrayBuffer() {
            return invalidUtf8.buffer;
          },
        },
        DEFAULT_PROCESSING_LIMITS,
        undefined,
        { allowChunkedDocumentCapacity: true },
      ),
    ).rejects.toThrow(InputLimitError);
  });

  it('matches single-pass WinkNlpEngine oracle across block splits, surrogates, nested EN/TR headings, evidence offsets, and cancellation', async () => {
    const nlp = new WinkNlpEngine();
    const matcher = new RevisionCachedRegisteredMatcher();
    const now = '2026-12-03T00:00:00.000Z';
    const concept = createConceptRecord({ id: 'c-plf', createdAt: now, updatedAt: now });
    const expr = createExpressionRecord({
      id: 'e-plf',
      conceptId: concept.id,
      text: 'periodontal ligament fibroblasts',
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: now,
      updatedAt: now,
    });
    const snapshot = {
      ...createEmptySnapshot(),
      concepts: [concept],
      expressions: [expr],
    };

    const markdownDoc = [
      '## Methods',
      'Baseline cellular viability assays evaluated gingival tissue response 🧪 across treatment intervals before evaluating periodontal ligament fibroblasts in culture.',
      '',
      '## Declarations',
      'All declarations are summarized below.',
      '',
      '### Funding',
      'Synthetic grant exclusion marker XYZ-999 should stay excluded across nested subheadings.',
      '',
      '## Kaynaklar',
      'Excluded Turkish reference entry alpha-beta-gamma.',
      '',
      '## Discussion',
      'Repeated periodontal ligament fibroblasts measurements confirmed stable matrix synthesis 🧪 alongside alveolar bone remodeling.',
    ].join('\n\n');

    const parsed = parseDocumentText(markdownDoc, 'markdown', DEFAULT_PROCESSING_LIMITS, {
      enableAcademicMarkupExclusion: true,
      allowChunkedDocumentCapacity: true,
    });
    const scoped = applyDocumentScopePreset(parsed, 'main-text-and-methods');

    const singlePass = await analyzeText(scoped.parsedDocument.text, snapshot, nlp, matcher, {
      parsedDocument: scoped.parsedDocument,
    });

    const chunked = await analyzeTextInBoundedBlocks(scoped.parsedDocument.text, snapshot, nlp, matcher, {
      parsedDocument: scoped.parsedDocument,
      maxBlockChars: 300,
    });

    expect(chunked.blockCoverage.blockMode).toBe('bounded-blocks');
    expect(chunked.blockCoverage.totalBlocks).toBeGreaterThanOrEqual(2);

    // Parity on occurrences with single-pass oracle
    expect(
      chunked.run.occurrences.map((o) => `${o.start}:${o.end}:${o.state}:${o.surface}`),
    ).toEqual(singlePass.occurrences.map((o) => `${o.start}:${o.end}:${o.state}:${o.surface}`));

    // Excluded nested headings & Turkish references remain excluded; cross-boundary registered phrase matches cleanly
    const surfaces = chunked.run.occurrences.map((o) => o.surface);
    expect(surfaces).toContain('periodontal ligament fibroblasts');
    expect(surfaces.some((s) => s.includes('XYZ-999') || s.includes('alpha-beta-gamma'))).toBe(false);

    // Every occurrence and evidenceBySpan matches exact global UTF-16 slice (surrogate pair 🧪 intact)
    for (const occ of chunked.run.occurrences) {
      expect(markdownDoc.slice(occ.start, occ.end)).toBe(occ.surface);
    }
    for (const ev of chunked.run.evidenceBySpan?.values() ?? []) {
      expect(markdownDoc.slice(ev.start, ev.end)).toBe(ev.surface);
    }

    // Deterministic ranking & review-group parity between chunked run and single-pass oracle
    const singleRanked = rankCandidates(singlePass.occurrences, 'c-value', singlePass.tokens);
    const chunkedRanked = rankCandidates(chunked.run.occurrences, 'c-value', chunked.run.tokens);
    expect(chunkedRanked.map((r) => `${r.group.surface}:${r.score}`)).toEqual(
      singleRanked.map((r) => `${r.group.surface}:${r.score}`),
    );
    const singleGroups = projectReviewGroups({
      scopeId: 'all',
      occurrences: singlePass.occurrences,
      rankedGroups: singleRanked,
      rankMode: 'c-value',
    });
    const chunkedGroups = projectReviewGroups({
      scopeId: 'all',
      occurrences: chunked.run.occurrences,
      rankedGroups: chunkedRanked,
      rankMode: 'c-value',
    });
    expect(chunkedGroups.map((g) => g.key)).toEqual(singleGroups.map((g) => g.key));

    // AbortSignal mid-chunked analysis rejects cleanly with AbortError
    const abortController = new AbortController();
    await expect(
      analyzeTextInBoundedBlocks(scoped.parsedDocument.text, snapshot, nlp, matcher, {
        parsedDocument: scoped.parsedDocument,
        maxBlockChars: 300,
        signal: abortController.signal,
        onBlockProgress: () => {
          abortController.abort();
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('enforces EN, TR, and mixed language tagging and research field Lexicon relevance without saving TR as EN', () => {
    // Turkish expression without diacritics when sourceLanguage is 'tr' MUST be tagged 'tr' (never saved as 'en')
    expect(inferDiscoverExpressionLanguage('periodontal sondalama', 'tr')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    expect(inferDiscoverExpressionLanguage('klinik atasman seviyesi', 'tr')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    // Mixed language mode distinguishes Turkish diacritics vs English and exposes neutral assessment for ambiguous forms
    expect(inferDiscoverExpressionLanguage('diş eti oluğu sıvısı', 'mixed')).toEqual({
      kind: 'language',
      tag: 'tr',
    });
    expect(inferDiscoverExpressionLanguage('gingival crevicular fluid', 'mixed')).toEqual({
      kind: 'language',
      tag: 'en',
    });

    const ambiguousMixedGroup = makeSyntheticReviewGroup('klinik test', 0, 1);
    const mixedQuality = assessReviewGroupsScientificQuality(
      [ambiguousMixedGroup],
      'klinik test evaluation',
      'mixed',
    ).get(ambiguousMixedGroup.key);
    expect(mixedQuality?.category).toBe('uncertain');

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

  it('protects rare long scientific terms & symbols, demotes study labels/noise, enforces view-only Top-N (50/100/250/500/all), and reports non-G5 benchmark', () => {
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

    // View-only Top-N (50, 100, 250, 500, all) preserves all 600 evaluated groups and excludes study labels/noise even when repeated
    const manyGroups: ReviewGroup[] = [];
    for (let i = 0; i < 550; i += 1) {
      manyGroups.push(makeSyntheticReviewGroup(`periodontitis biomarker ${i + 1}`, i, 2));
    }
    const noiseSurfaces = ['Group A', 'Cohort 1', 'Patient 2', 'results', 'of the'];
    for (let i = 0; i < 50; i += 1) {
      const base = noiseSurfaces[i % noiseSurfaces.length]!;
      const surface = i < 5 ? base : `Group ${i + 1}`;
      manyGroups.push(makeSyntheticReviewGroup(surface, 550 + i, 25));
    }
    const qualityMap = assessReviewGroupsScientificQuality(manyGroups);
    const topNValues: TopNRecommendationLimit[] = [50, 100, 250, 500, 'all'];
    for (const topN of topNValues) {
      const res = selectTopNRecommendedReviewGroups(manyGroups, qualityMap, topN);
      expect(res.totalEvaluatedGroups).toBe(600);
      expect(res.eligibleCount).toBe(550);
      expect(res.recommendedGroups).toHaveLength(topN === 'all' ? 550 : topN);
      expect(
        res.recommendedGroups.some((g) => noiseSurfaces.includes(g.displaySurface)),
      ).toBe(false);
    }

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
