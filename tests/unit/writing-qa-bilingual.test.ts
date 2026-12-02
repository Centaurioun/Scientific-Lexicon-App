import { describe, expect, it } from 'vitest';
import { runBilingualConsistencyQaCheck } from '@/application/writing-qa-bilingual';
import { legacySnapshotFixtureAsV2 } from '../fixtures/canonical-v2';

const TS = '2026-11-30T12:00:00.000Z';

function buildBilingualSnapshot() {
  return legacySnapshotFixtureAsV2({
    schemaVersion: 1,
    libraryRevision: 5,
    concepts: [
      { id: 'c-perio', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-enamel', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-only-en', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-p53', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-hom-a', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-hom-b', revision: 0, createdAt: TS, updatedAt: TS },
    ],
    expressions: [
      {
        id: 'e-perio-en',
        conceptId: 'c-perio',
        revision: 0,
        text: 'periodontal ligament',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-perio-tr-pref',
        conceptId: 'c-perio',
        revision: 0,
        text: 'periodontal bağ',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-perio-tr-alt',
        conceptId: 'c-perio',
        revision: 0,
        text: 'diş eti bağı',
        language: { kind: 'language', tag: 'tr' },
        role: 'alternative',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-enamel-en',
        conceptId: 'c-enamel',
        revision: 0,
        text: 'dental enamel',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-enamel-tr',
        conceptId: 'c-enamel',
        revision: 0,
        text: 'diş minesi',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-only-en',
        conceptId: 'c-only-en',
        revision: 0,
        text: 'synthetic scaffold',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-p53',
        conceptId: 'c-p53',
        revision: 0,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-hom-a',
        conceptId: 'c-hom-a',
        revision: 0,
        text: 'plaque',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-hom-b',
        conceptId: 'c-hom-b',
        revision: 0,
        text: 'plaque',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    assertions: [],
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  });
}

describe('WP06 Q4 — Paired EN/TR translation consistency QA', () => {
  it('checks manually paired segments with exact per-side UTF-16 spans, missing target terms, unavailable-translation cannot-assess, variant inconsistency, and localized numeric/placeholder rules', async () => {
    const snapshot = buildBilingualSnapshot();
    const segments = [
      {
        id: 'seg-1',
        section: 'methods' as const,
        // Positive parity + EN/TR localized decimal (0.05 vs 0,05) and percentage (45% vs %45) should NOT error
        sourceText:
          'We measured periodontal ligament thickness with p53 at p < 0.05 (45%) for [cohort].',
        targetText:
          'Bu çalışmada periodontal bağ kalınlığı p53 ile p < 0,05 (%45) düzeyinde [cohort] için ölçüldü.',
      },
      {
        id: 'seg-2',
        section: 'results' as const,
        // Missing target term (periodontal ligament -> missing), target-only (diş minesi), unavailable translation (synthetic scaffold), homonym (plaque), numeric mismatch (42 vs 24), missing placeholder ([dose])
        sourceText:
          'The periodontal ligament and synthetic scaffold showed plaque in 42 samples at [dose].',
        targetText: 'Örneklerde diş minesi incelendi ve 24 örnekte bulgu saptandı.',
      },
      {
        id: 'seg-3',
        section: 'discussion' as const,
        // Cross-segment Turkish variant inconsistency (periodontal bağ in seg-1 vs diş eti bağı in seg-3)
        sourceText: 'The periodontal ligament response remained stable.',
        targetText: 'İncelemede diş eti bağı yanıtı sabit kaldı.',
      },
    ];

    const out = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments,
      enableBilingualTerminology: true,
      enableSurfaceChecks: true,
      maxFindings: 5000,
    });

    // Every emitted span MUST match the exact UTF-16 slice of its own segment & side
    const segMap = new Map(segments.map((s) => [s.id, s]));
    for (const f of out.findings) {
      if (!f.segmentId) continue;
      const seg = segMap.get(f.segmentId)!;
      if (f.sourceSpan) {
        expect(seg.sourceText.slice(f.sourceSpan.start, f.sourceSpan.end)).toBe(
          f.sourceSpan.surface,
        );
      }
      if (f.targetSpan) {
        expect(seg.targetText.slice(f.targetSpan.start, f.targetSpan.end)).toBe(
          f.targetSpan.surface,
        );
      }
    }

    // seg-1: localized 0.05 <-> 0,05 and 45% <-> %45 must NOT produce numeric diff findings
    expect(
      out.findings.some(
        (f) => f.segmentId === 'seg-1' && f.kind === 'bilingual-numeric-surface-diff',
      ),
    ).toBe(false);
    // seg-1: [cohort] matches on both sides -> no placeholder diff
    expect(
      out.findings.some((f) => f.segmentId === 'seg-1' && f.kind === 'bilingual-placeholder-diff'),
    ).toBe(false);
    // seg-1: periodontal ligament & p53 match -> no missing-target-term
    expect(
      out.findings.some(
        (f) => f.segmentId === 'seg-1' && f.kind === 'bilingual-missing-target-term',
      ),
    ).toBe(false);

    // seg-2: periodontal ligament missing in target -> bilingual-missing-target-term with suggestedForm 'periodontal bağ'
    const missingPerio = out.findings.find(
      (f) =>
        f.segmentId === 'seg-2' &&
        f.kind === 'bilingual-missing-target-term' &&
        f.observedSurface === 'periodontal ligament',
    );
    expect(missingPerio).toBeDefined();
    expect(missingPerio?.suggestedForm).toBe('periodontal bağ');

    // seg-2: synthetic scaffold has NO Turkish expression in library -> bilingual-cannot-assess (NOT missing-target-term)
    const unavail = out.findings.find(
      (f) =>
        f.segmentId === 'seg-2' &&
        f.kind === 'bilingual-cannot-assess' &&
        f.observedSurface === 'synthetic scaffold',
    );
    expect(unavail).toBeDefined();
    expect(unavail?.suggestedForm).toBeNull();
    expect(
      out.findings.some(
        (f) =>
          f.segmentId === 'seg-2' &&
          f.kind === 'bilingual-missing-target-term' &&
          f.observedSurface === 'synthetic scaffold',
      ),
    ).toBe(false);

    // seg-2: homonym "plaque" -> bilingual-cannot-assess with suggestedForm null
    expect(
      out.findings.some(
        (f) =>
          f.segmentId === 'seg-2' &&
          f.kind === 'bilingual-cannot-assess' &&
          f.observedSurface === 'plaque' &&
          f.suggestedForm === null,
      ),
    ).toBe(true);

    // seg-2: target-only "diş minesi" + possible mismatch advisory
    expect(
      out.findings.some(
        (f) =>
          f.segmentId === 'seg-2' &&
          f.kind === 'bilingual-target-only-term' &&
          f.observedSurface === 'diş minesi',
      ),
    ).toBe(true);
    expect(
      out.findings.some((f) => f.segmentId === 'seg-2' && f.kind === 'bilingual-possible-mismatch'),
    ).toBe(true);

    // seg-2: genuine numeric mismatch (42 vs 24) and missing placeholder ([dose])
    expect(
      out.findings.some(
        (f) =>
          f.segmentId === 'seg-2' &&
          f.kind === 'bilingual-numeric-surface-diff' &&
          f.observedSurface === '42',
      ),
    ).toBe(true);
    expect(
      out.findings.some(
        (f) =>
          f.segmentId === 'seg-2' &&
          f.kind === 'bilingual-placeholder-diff' &&
          f.observedSurface === '[dose]',
      ),
    ).toBe(true);

    // Cross-segment Turkish variant inconsistency (periodontal bağ in seg-1 vs diş eti bağı in seg-3)
    expect(
      out.findings.some(
        (f) => f.kind === 'bilingual-variant-inconsistency' && f.observedSurface === 'diş eti bağı',
      ),
    ).toBe(true);
  });
});
