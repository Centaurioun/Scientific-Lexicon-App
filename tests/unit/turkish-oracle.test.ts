import { describe, expect, it } from 'vitest';
import {
  compareExactVsMorphologyOnFixture,
  runTurkishAnalysis,
} from '@/application/turkish-engine';
import {
  buildSyntheticTurkishCanonicalSnapshot,
  SYNTHETIC_TR_ORACLE_G5_BOUNDARY_NOTE,
  SYNTHETIC_TURKISH_MARKDOWN_FIXTURE,
  SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS,
} from '@/domain/synthetic-turkish-fixtures';
import { TURKISH_ANALYSIS_SCHEMA_VERSION, TURKISH_LIMITS } from '@/domain/turkish-analysis';

const FIXED_NOW = '2026-12-01T00:00:00.000Z';

describe('WP07 U8: Project-owned Turkish & mixed synthetic oracle parity', () => {
  it('matches exact spans, morphology hypotheses, homonyms, symbols, Turkish I/İ, and Markdown exclusions deterministically', async () => {
    const snapshot = buildSyntheticTurkishCanonicalSnapshot();
    const res = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'markdown',
        text: SYNTHETIC_TURKISH_MARKDOWN_FIXTURE.text,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot,
      analyzedAt: FIXED_NOW,
    });

    expect(SYNTHETIC_TR_ORACLE_G5_BOUNDARY_NOTE).toMatch(/G5 NOT ESTABLISHED/);
    expect(res.incomplete).toBe(false);

    for (const expectedExact of SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.requiredExactSurfaces) {
      expect(res.exactMatches.some((m) => m.surface === expectedExact)).toBe(true);
    }

    for (const expectedMorph of SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.requiredMorphologySurfaces) {
      expect(res.morphologyHypotheses.some((h) => h.surface === expectedMorph)).toBe(true);
    }

    for (const expectedUnknown of SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.requiredUnknownSurfaces) {
      expect(res.unknownCandidates.some((u) => u.surface === expectedUnknown)).toBe(true);
    }

    for (const forbidden of SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.forbiddenMorphologySurfaces) {
      expect(res.morphologyHypotheses.some((h) => h.surface === forbidden)).toBe(false);
    }

    for (const excl of SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.excludedCodeOrUrlFragments) {
      expect(res.combinedSpans.some((s) => s.surface.includes(excl))).toBe(false);
    }

    const p53UnNotice = res.unsupportedNotices.find(
      (n) => n.reason === 'symbol-or-numeric-apostrophe' && n.surface === "p53'ün",
    );
    expect(p53UnNotice).toBeDefined();

    // Every emitted span satisfies exact raw UTF-16 slice
    for (const item of res.combinedSpans) {
      expect(SYNTHETIC_TURKISH_MARKDOWN_FIXTURE.text.slice(item.start, item.end)).toBe(item.surface);
    }
  });

  it('records exact-only vs exact+heuristic comparison and expected documented misses separately', async () => {
    const snapshot = buildSyntheticTurkishCanonicalSnapshot();
    const comparison = await compareExactVsMorphologyOnFixture({
      snapshot,
      text: SYNTHETIC_TURKISH_MARKDOWN_FIXTURE.text,
      mode: 'mixed',
      format: 'markdown',
      expectedMatchedSurfaces: [
        ...SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.requiredExactSurfaces,
        ...SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.requiredMorphologySurfaces,
      ],
      expectedNegativeSurfaces: SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS.forbiddenMorphologySurfaces,
    });

    expect(comparison.exactPlusMorphologyCount).toBeGreaterThan(comparison.exactOnlyCount);
    expect(comparison.falseNegatives).toEqual([]);
    expect(comparison.falsePositivesFromExpectedNegatives).toEqual([]);
    expect(comparison.notG5ValidityClaim).toMatch(/G5/);
  });
});
