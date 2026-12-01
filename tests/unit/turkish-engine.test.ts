import { describe, expect, it } from 'vitest';
import {
  compareExactVsMorphologyOnFixture,
  runTurkishAnalysis,
} from '@/application/turkish-engine';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { canonicalJson } from '@/domain/changes';
import type { LibrarySnapshot } from '@/domain/schema';
import { TURKISH_ANALYSIS_SCHEMA_VERSION, TURKISH_LIMITS } from '@/domain/turkish-analysis';
import { WRITING_QA_LIMITS, WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';

const NOW = '2026-12-01T00:00:00.000Z';

function buildFixtureSnapshot(): LibrarySnapshot {
  return {
    schemaVersion: 1,
    libraryRevision: 4,
    concepts: [
      { id: 'c-bag', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-p53', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-en', revision: 1, createdAt: NOW, updatedAt: NOW },
    ],
    expressions: [
      {
        id: 'e-bag',
        conceptId: 'c-bag',
        revision: 1,
        text: 'periodontal bağ',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-p53',
        conceptId: 'c-p53',
        revision: 1,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-en',
        conceptId: 'c-en',
        revision: 1,
        text: 'gene expression',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    assertions: [
      {
        id: 'a-p53',
        expressionId: 'e-p53',
        field: 'text',
        value: 'p53',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: NOW,
      },
    ],
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  };
}

describe('WP07 U5: Bounded Turkish engine, exact vs morphology comparison, and optional WP06 QA bridge', () => {
  it('orchestrates deterministic analysis, distinguishes same-revision inputs, enforces bounds, and honors AbortSignal', async () => {
    const snapshot = buildFixtureSnapshot();
    const beforeSnap = JSON.stringify(snapshot);

    const r1 = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'txt',
        text: "periodontal bağın ve p53 ile gene expression düzeyi periodontal bağlar arasında incelendi.",
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot,
      analyzedAt: NOW,
    });

    const r2 = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'txt',
        text: "periodontal bağın ve p53 ile gene expression düzeyi periodontal bağlar arasında incelendi.",
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot,
      analyzedAt: NOW,
    });

    expect(JSON.stringify(snapshot)).toBe(beforeSnap);
    expect(canonicalJson(r1)).toBe(canonicalJson(r2));
    expect(r1.incomplete).toBe(false);
    expect(r1.exactMatches.some((m) => m.surface === 'p53')).toBe(true);
    expect(r1.exactMatches.some((m) => m.surface === 'gene expression')).toBe(true);
    expect(r1.morphologyHypotheses.length).toBe(2);
    expect(r1.scopedGlossary.length).toBeGreaterThan(0);

    // Same revision, different text -> different inputDigest
    const rDiff = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'txt',
        text: 'farklı metin ve periodontal bağ',
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot,
      analyzedAt: NOW,
    });
    expect(rDiff.inputDigest).not.toBe(r1.inputDigest);

    // Tight occurrence budget marks incomplete cleanly without throwing
    const tight = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'tr',
        format: 'txt',
        text: 'periodontal bağ, periodontal bağın, yeni aday ifade, başka aday terim, beşinci ifade.',
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: false,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: 3,
      },
      snapshot,
      analyzedAt: NOW,
    });
    expect(tight.incomplete).toBe(true);
    expect(tight.incompleteReason).toBeTruthy();
    expect(tight.uniqueSpanCount).toBeLessThanOrEqual(3);

    // AbortSignal rejection
    const controller = new AbortController();
    controller.abort();
    await expect(
      runTurkishAnalysis({
        request: {
          schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
          mode: 'tr',
          format: 'txt',
          text: 'periodontal bağ',
          includeMorphologyHypotheses: true,
          includeUnknownDiscovery: true,
          includeEnglishExactInMixed: false,
          libraryRevision: snapshot.libraryRevision,
          selectedExpressionIds: null,
          maxOccurrences: 100,
        },
        snapshot,
        analyzedAt: NOW,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('compares exact-only vs exact+morphology and keeps default WP06 QA unchanged unless TR bridge is explicitly enabled', async () => {
    const snapshot = buildFixtureSnapshot();
    const text = 'periodontal bağ ve periodontal bağın yanı sıra p53 incelendi.';

    const comparison = await compareExactVsMorphologyOnFixture({
      snapshot,
      text,
      mode: 'tr',
      format: 'txt',
      expectedMatchedSurfaces: ['periodontal bağ', 'p53', 'periodontal bağın'],
    });
    expect(comparison.exactOnlyCount).toBe(2);
    expect(comparison.exactPlusMorphologyCount).toBe(3);
    expect(comparison.additionalHypotheses).toEqual(['periodontal bağın']);
    expect(comparison.notG5ValidityClaim).toMatch(/G5/);

    // WP06 QA default vs explicit Turkish bridge opt-in
    const qaReq = {
      schemaVersion: WRITING_QA_SCHEMA_VERSION,
      mode: 'single-document' as const,
      format: 'txt' as const,
      sourceLanguage: 'tr' as const,
      targetLanguage: null,
      declaredSection: 'methods' as const,
      singleText: 'periodontal bağın ve p53 incelendi.',
      pairedSegments: [],
      enabledChecks: ['terminology-occurrences' as const],
      libraryRevision: snapshot.libraryRevision,
      selectedExpressionIds: null,
      policyProfileId: null,
      policyWorkspaceRevision: null,
      policyDigest: null,
      maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
    };

    const qaDefault = await runScientificWritingQaAudit({
      request: qaReq,
      snapshot,
      policy: null,
      auditedAt: NOW,
    });
    expect(
      qaDefault.findings.some((f) => f.kind === 'turkish-morphology-advisory'),
    ).toBe(false);

    const qaWithTr = await runScientificWritingQaAudit({
      request: qaReq,
      snapshot,
      policy: null,
      auditedAt: NOW,
      enableTurkishMorphologyAdvisories: true,
    });
    const trFinding = qaWithTr.findings.find((f) => f.kind === 'turkish-morphology-advisory');
    expect(trFinding).toBeDefined();
    expect(trFinding?.observedSurface).toBe('periodontal bağın');
    expect(trFinding?.suggestedForm).toBeNull();
  });
});
