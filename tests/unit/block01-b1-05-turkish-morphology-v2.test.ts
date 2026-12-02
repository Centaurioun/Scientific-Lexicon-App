import { describe, expect, it } from 'vitest';
import { runTurkishAnalysis } from '@/application/turkish-engine';
import { analyzeTurkishMorphologyAndExact } from '@/application/turkish-morphology';
import { parseTurkishDocument, tokenizeTurkishDocument } from '@/application/turkish-tokenizer';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture } from '../fixtures/canonical-v2';
import { TURKISH_ANALYSIS_SCHEMA_VERSION, TURKISH_LIMITS } from '@/domain/turkish-analysis';

const TS = '2026-12-01T00:00:00.000Z';

describe('B1-05: Turkish Read-Only Morphology v2 (tr-morph-v2)', () => {
  it('recognizes inflected forms of user-confirmed protected Turkish expressions as read-only morphology hypotheses with protectedByAssertion=true', async () => {
    const devRes = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'markdown',
        text: BLOCK01_SYNTHETIC_DEV_PARTITION.turkishText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        morphologyPolicyVersion: 'tr-morph-v2',
        libraryRevision: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      analyzedAt: TS,
    });

    const evalRes = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'markdown',
        text: BLOCK01_SYNTHETIC_EVAL_PARTITION.turkishText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        morphologyPolicyVersion: 'tr-morph-v2',
        libraryRevision: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot,
      analyzedAt: TS,
    });

    expect(devRes.morphologyPolicyVersion).toBe('tr-morph-v2');
    expect(evalRes.morphologyPolicyVersion).toBe('tr-morph-v2');
    const devHypSurfaces = devRes.morphologyHypotheses.map((h) => h.surface);
    const evalHypSurfaces = evalRes.morphologyHypotheses.map((h) => h.surface);

    // Protected base expressions in DEV ('periodontal bağ', 'kök hücre') and EVAL ('diş minesi', 'kemik iliği')
    expect(devHypSurfaces).toContain('periodontal bağın');
    expect(devHypSurfaces).toContain('kök hücrelerin');
    expect(evalHypSurfaces).toContain('diş minesinde');
    expect(evalHypSurfaces).toContain('kemik iliğinden');

    const baginHyp = devRes.morphologyHypotheses.find((h) => h.surface === 'periodontal bağın');
    expect(baginHyp?.protectedByAssertion).toBe(true);
    expect(baginHyp?.advisoryOnly).toBe(true);

    const baginCombined = devRes.combinedSpans.find((s) => s.surface === 'periodontal bağın');
    expect(baginCombined?.protectedByAssertion).toBe(true);
  });

  it('recognizes 3sg possessive compound oblique cases with pronominal-n and compound plurals (-lArI/-lArIndA/-lArInIn)', async () => {
    const devRes = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'markdown',
        text: BLOCK01_SYNTHETIC_DEV_PARTITION.turkishText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: false,
        includeEnglishExactInMixed: true,
        morphologyPolicyVersion: 'tr-morph-v2',
        libraryRevision: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot: BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot,
      analyzedAt: TS,
    });

    const evalRes = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'markdown',
        text: BLOCK01_SYNTHETIC_EVAL_PARTITION.turkishText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: false,
        includeEnglishExactInMixed: true,
        morphologyPolicyVersion: 'tr-morph-v2',
        libraryRevision: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot: BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot,
      analyzedAt: TS,
    });

    const hypSurfaces = [
      ...devRes.morphologyHypotheses.map((h) => h.surface),
      ...evalRes.morphologyHypotheses.map((h) => h.surface),
    ];

    // 3sg possessive compound oblique cases with pronominal-n:
    // 'sitokin fırtınası' -> 'sitokin fırtınasında'
    // 'diş minesi' -> 'diş minesinde'
    // 'akış sitometrisi' -> 'akış sitometrisinden'
    expect(hypSurfaces).toContain('sitokin fırtınasında');
    expect(hypSurfaces).toContain('diş minesinde');
    expect(hypSurfaces).toContain('akış sitometrisinden');

    // Compound plural + case where base ends in 3sg possessive:
    // 'bağışıklık sistemi' -> 'bağışıklık sistemlerinde'
    // 'hücre kültürü' -> 'hücre kültürlerinde'
    expect(hypSurfaces).toContain('bağışıklık sistemlerinde');
    expect(hypSurfaces).toContain('hücre kültürlerinde');
  });

  it('recognizes validated lexicalized consonant softening and blocks both unsoftened false positives (*kapaka) and non-softening stems (*hukuga, *tıbbın)', async () => {
    const mergedSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 30,
      concepts: [
        ...BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.concepts,
        ...BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot.concepts,
      ],
      expressions: [
        ...BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.expressions,
        ...BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot.expressions,
      ],
      assertions: [
        ...BLOCK01_SYNTHETIC_DEV_PARTITION.snapshot.assertions,
        ...BLOCK01_SYNTHETIC_EVAL_PARTITION.snapshot.assertions,
      ],
    };
    const text =
      'kemik iliğinden, ilacın, kapağın, hukukun analiz edildi; ancak kapaka, hukuga ve tıbbın reddedilmeli.';
    const parsed = parseTurkishDocument(text, 'txt');
    const tok = tokenizeTurkishDocument(parsed);

    const out = await analyzeTurkishMorphologyAndExact({
      snapshot: mergedSnapshot,
      parsedDocument: parsed,
      tokens: tok.tokens,
      mode: 'tr',
      includeMorphologyHypotheses: true,
      includeEnglishExactInMixed: false,
      morphologyPolicyVersion: 'tr-morph-v2',
      maxOccurrences: 500,
    });

    const hypSurfaces = out.morphologyHypotheses.map((h) => h.surface);

    // Validated softened forms matched:
    expect(hypSurfaces).toContain('kemik iliğinden');
    expect(hypSurfaces).toContain('ilacın');
    expect(hypSurfaces).toContain('kapağın');

    // Non-softening stem 'hukuk' allows unsoftened 'hukukun'
    expect(hypSurfaces).toContain('hukukun');

    // Unsoftened vowel-initial suffix on softening-required stem ('kapak' -> '*kapaka') MUST be rejected!
    expect(hypSurfaces).not.toContain('kapaka');

    // Non-softening stem ('hukuk' -> '*hukuga') and gemination ('tıp' -> '*tıbbın') MUST be rejected!
    expect(hypSurfaces).not.toContain('hukuga');
    expect(hypSurfaces).not.toContain('tıbbın');
  });

  it('preserves tr-morph-v1 reproducibility when morphologyPolicyVersion="tr-morph-v1" is explicitly requested', async () => {
    const snapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      concepts: [conceptFixture('c-bag', { createdAt: TS, revision: 0 })],
      expressions: [expressionFixture('e-bag', 'c-bag', 'periodontal bağ', { createdAt: TS, revision: 0, language: { kind: 'language', tag: 'tr' } })],
      assertions: [assertionFixture('a-bag', 'e-bag', 'periodontal bağ', 0, TS)],
    };

    const v1Out = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'tr',
        format: 'txt',
        text: 'periodontal bağın yapısı incelendi.',
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: false,
        includeEnglishExactInMixed: false,
        morphologyPolicyVersion: 'tr-morph-v1',
        libraryRevision: 1,
        selectedExpressionIds: null,
        maxOccurrences: 100,
      },
      snapshot,
      analyzedAt: TS,
    });

    expect(v1Out.morphologyPolicyVersion).toBe('tr-morph-v1');
    // Under legacy tr-morph-v1, protected expressions were skipped
    expect(v1Out.morphologyHypotheses).toHaveLength(0);

    const v2Out = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'tr',
        format: 'txt',
        text: 'periodontal bağın yapısı incelendi.',
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: false,
        includeEnglishExactInMixed: false,
        morphologyPolicyVersion: 'tr-morph-v2',
        libraryRevision: 1,
        selectedExpressionIds: null,
        maxOccurrences: 100,
      },
      snapshot,
      analyzedAt: TS,
    });

    expect(v2Out.morphologyPolicyVersion).toBe('tr-morph-v2');
    expect(v2Out.morphologyHypotheses).toHaveLength(1);
    expect(v2Out.morphologyHypotheses[0].surface).toBe('periodontal bağın');
    expect(v2Out.morphologyHypotheses[0].protectedByAssertion).toBe(true);
  });
});
