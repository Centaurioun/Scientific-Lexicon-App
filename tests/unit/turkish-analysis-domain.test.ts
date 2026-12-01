import { describe, expect, it } from 'vitest';
import {
  computeTurkishInputDigest,
  parseTurkishAnalysisRequest,
  parseTurkishAnalysisResult,
  parseTurkishSpan,
  TURKISH_ANALYSIS_ENGINE_VERSION,
  TURKISH_ANALYSIS_SCHEMA_VERSION,
  TURKISH_DISCOVERY_POLICY_VERSION,
  TURKISH_LIMITS,
  TURKISH_MORPHOLOGY_POLICY_VERSION,
} from '@/domain/turkish-analysis';

describe('WP07 U1: Turkish analysis contracts, Unicode spans, and strict validation', () => {
  it('validates Turkish/mixed requests, computes deterministic input digests, and enforces bounds', async () => {
    const reqA = parseTurkishAnalysisRequest({
      schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
      mode: 'mixed',
      format: 'markdown',
      text: 'Periodontal bağın 🧬 p53 ve CD4+ değerlendirmesi.',
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: true,
      libraryRevision: 3,
      selectedExpressionIds: ['exp-2', 'exp-1'],
      maxOccurrences: 500,
    });

    const reqB = parseTurkishAnalysisRequest({
      schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
      mode: 'mixed',
      format: 'markdown',
      text: 'Periodontal bağın 🧬 p53 ve CD4+ değerlendirmesi.',
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: true,
      libraryRevision: 3,
      selectedExpressionIds: ['exp-1', 'exp-2'],
      maxOccurrences: 500,
    });

    expect(Object.isFrozen(reqA)).toBe(true);
    const digestA = await computeTurkishInputDigest(reqA);
    const digestB = await computeTurkishInputDigest(reqB);
    expect(digestA).toBe(digestB);

    // Same revision with different mode or text produces a distinct digest
    const reqC = parseTurkishAnalysisRequest({
      ...reqA,
      mode: 'tr',
    });
    expect(await computeTurkishInputDigest(reqC)).not.toBe(digestA);

    // Unknown extra properties rejected (.strict())
    expect(() =>
      parseTurkishAnalysisRequest({
        ...reqA,
        unexpectedField: 'nope',
      }),
    ).toThrow();

    // Exceeding UTF-16 code unit limit rejected
    expect(() =>
      parseTurkishAnalysisRequest({
        ...reqA,
        text: 'a'.repeat(TURKISH_LIMITS.maxInputUtf16Chars + 1),
      }),
    ).toThrow(/UTF-16/i);

    // Exceeding hard occurrence limit rejected
    expect(() =>
      parseTurkishAnalysisRequest({
        ...reqA,
        maxOccurrences: TURKISH_LIMITS.hardMaxOccurrences + 1,
      }),
    ).toThrow();
  });

  it('rejects split UTF-16 surrogate spans, length mismatches, and incomplete results without reason', async () => {
    // Valid emoji span (2 UTF-16 code units)
    const validEmoji = parseTurkishSpan({ start: 0, end: 2, surface: '🧬' });
    expect(validEmoji.surface).toBe('🧬');

    // Split leading surrogate rejected
    const leadOnly = '🧬'.slice(0, 1);
    expect(() => parseTurkishSpan({ start: 0, end: 1, surface: leadOnly })).toThrow(/surrogate/i);

    // Split trailing surrogate rejected
    const trailOnly = '🧬'.slice(1, 2);
    expect(() => parseTurkishSpan({ start: 1, end: 2, surface: trailOnly })).toThrow(/surrogate/i);

    // Mismatched span length rejected
    expect(() => parseTurkishSpan({ start: 0, end: 4, surface: 'bağ' })).toThrow(/length/i);

    const req = parseTurkishAnalysisRequest({
      schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
      mode: 'tr',
      format: 'txt',
      text: 'periodontal bağın',
      includeMorphologyHypotheses: true,
      includeUnknownDiscovery: true,
      includeEnglishExactInMixed: false,
      libraryRevision: 0,
      selectedExpressionIds: null,
      maxOccurrences: 100,
    });
    const inputDigest = await computeTurkishInputDigest(req);

    // Incomplete result without incompleteReason must fail
    expect(() =>
      parseTurkishAnalysisResult({
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        engineVersion: TURKISH_ANALYSIS_ENGINE_VERSION,
        parserVersion: 'txt-utf8-v1',
        matcherVersion: 'ahocorasick-1.0.2-tables-v1',
        morphologyPolicyVersion: TURKISH_MORPHOLOGY_POLICY_VERSION,
        discoveryPolicyVersion: TURKISH_DISCOVERY_POLICY_VERSION,
        analyzedAt: '2026-12-01T00:00:00.000Z',
        mode: 'tr',
        format: 'txt',
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: false,
        libraryRevision: 0,
        selectedExpressionCount: 0,
        excludedExpressionCount: 0,
        inputDigest,
        occurrenceBudget: 100,
        uniqueSpanCount: 0,
        incomplete: true,
        incompleteReason: null,
        coverage: [],
        exactMatches: [],
        morphologyHypotheses: [],
        unknownCandidates: [],
        combinedSpans: [],
        unsupportedNotices: [],
        scopedGlossary: [],
        limitations: ['Bounded heuristic only.'],
        noAccuracyClaimDisclosure: 'No scientific accuracy or full linguistic coverage claimed.',
      }),
    ).toThrow(/incompleteReason/i);
  });
});
