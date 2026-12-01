import { describe, expect, it } from 'vitest';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { exportWritingQaReport } from '@/application/writing-qa-export';
import { runTurkishAnalysis } from '@/application/turkish-engine';
import { exportTurkishAnalysisReport } from '@/application/turkish-export';
import { analyzeText } from '@/application/extraction';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import { AhoCorasickRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { parseDocumentText } from '@/application/document-input';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { WRITING_QA_LIMITS, WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';
import { TURKISH_ANALYSIS_SCHEMA_VERSION, TURKISH_LIMITS } from '@/domain/turkish-analysis';

const TS = '2026-11-30T12:00:00.000Z';

function buildBoundarySnapshot(): LibrarySnapshot {
  return {
    ...createEmptySnapshot(),
    libraryRevision: 3,
    concepts: [
      { id: 'c-p53-lower', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-cd4', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-hlab', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-tr-cell', revision: 0, createdAt: TS, updatedAt: TS },
    ],
    expressions: [
      {
        id: 'e-p53-lower',
        conceptId: 'c-p53-lower',
        revision: 1,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-cd4-plus',
        conceptId: 'c-cd4',
        revision: 0,
        text: 'CD4+',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-hlab',
        conceptId: 'c-hlab',
        revision: 0,
        text: 'HLA-B',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-hlab-alt',
        conceptId: 'c-hlab',
        revision: 0,
        text: 'HLA-B legacy',
        language: { kind: 'language', tag: 'en' },
        role: 'alternative',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-tr-hucre',
        conceptId: 'c-tr-cell',
        revision: 0,
        text: 'hücre',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    assertions: [
      {
        id: 'a-p53',
        expressionId: 'e-p53-lower',
        field: 'text',
        value: 'p53',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
      },
    ],
  };
}

describe('FIR-R6 cross-module Unicode, boundary, protection & fail-closed semantics', () => {
  it('preserves exact UTF-16 offsets across emoji, combining marks, and Turkish I/İ/ı without splitting boundaries', async () => {
    const snap = buildBoundarySnapshot();
    const docText = [
      '# Methods',
      '🧬 İstatistiksel I\u0307n vitro analiz: CD4+ vs CD4++, HLA-B vs HLA-B27, p53 vs P53, hücrelerden ve p53.',
      'Excluded inline `CD4+ p53` and link [HLA-B](https://example.invalid/p53).',
      '```txt',
      'p53 CD4+ HLA-B',
      '```',
    ].join('\n');

    // 1. Extraction
    const parsed = parseDocumentText(docText, 'markdown');
    const ext = await analyzeText(docText, snap, new WinkNlpEngine(), new AhoCorasickRegisteredMatcher(), {
      grammarMode: 's2-grammar-2',
      parsedDocument: parsed,
    });
    for (const occ of ext.occurrences) {
      expect(docText.slice(occ.start, occ.end)).toBe(occ.surface);
    }
    const cd4Matches = ext.occurrences.filter((o) => o.surface === 'CD4+');
    expect(cd4Matches).toHaveLength(1); // code/fenced/CD4++ not falsely matched
    expect(ext.occurrences.some((o) => o.surface === 'CD4+' && docText.slice(o.start, o.end) === 'CD4+')).toBe(true);
    // Prose HLA-B + link anchor [HLA-B], excluding HLA-B27 and fenced code
    expect(ext.occurrences.filter((o) => o.surface === 'HLA-B' && o.state === 'known-form')).toHaveLength(2);
    expect(ext.occurrences.some((o) => o.surface === 'HLA-B27' && o.state === 'known-form')).toBe(false);
    // Two prose p53 spans on line 2, excluding URL / inline code / fenced code
    expect(ext.occurrences.filter((o) => o.surface === 'p53' && o.state === 'known-form')).toHaveLength(2);
    expect(ext.occurrences.some((o) => o.surface === 'P53' && o.state === 'known-form')).toBe(false);

    // 2. Writing QA single-document
    const qa = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: docText,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'terminology-consistency'],
        libraryRevision: snap.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
      },
      snapshot: snap,
      policy: null,
    });
    for (const f of qa.findings) {
      if (f.sourceSpan) {
        expect(docText.slice(f.sourceSpan.start, f.sourceSpan.end)).toBe(f.sourceSpan.surface);
      }
      if (f.protectedOverlap) {
        expect(f.suggestedForm).toBeNull();
      }
    }
    // User-confirmed p53 emits protected-expression-review without suggestedForm
    expect(
      qa.findings.some((f) => f.observedSurface === 'p53' && f.protectedOverlap && f.suggestedForm === null),
    ).toBe(true);

    // 3. Turkish analyzer
    const tr = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'markdown',
        text: docText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        libraryRevision: snap.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot: snap,
    });
    for (const span of tr.combinedSpans) {
      expect(docText.slice(span.start, span.end)).toBe(span.surface);
    }
    expect(tr.morphologyHypotheses.some((h) => h.surface === 'hücrelerden')).toBe(true);
    expect(tr.exactMatches.some((m) => m.surface === 'p53' && m.protectedByAssertion)).toBe(true);
  });

  it('fails closed when exporting incomplete Writing QA or Turkish analysis results', async () => {
    const snap = buildBoundarySnapshot();
    const repeated = 'HLA-B legacy '.repeat(30);

    const incompleteQa = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: repeated,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences'],
        libraryRevision: snap.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: 5,
      },
      snapshot: snap,
      policy: null,
    });
    expect(incompleteQa.incomplete).toBe(true);
    expect(() =>
      exportWritingQaReport({
        result: incompleteQa,
        format: 'json',
        includeExcerpts: false,
        syntheticExcerptConsent: false,
        singleText: repeated,
        pairedSegments: [],
      }),
    ).toThrow(/incomplete/i);

    const incompleteTr = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'txt',
        text: repeated,
        includeMorphologyHypotheses: false,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: true,
        libraryRevision: snap.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: 3,
      },
      snapshot: snap,
    });
    expect(incompleteTr.incomplete).toBe(true);
    expect(() =>
      exportTurkishAnalysisReport({
        result: incompleteTr,
        format: 'json',
        includeExcerpts: false,
        syntheticExcerptConsent: false,
        rawText: repeated,
      }),
    ).toThrow(/incomplete/i);
  });
});
