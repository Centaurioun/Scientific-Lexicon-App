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

  it('SC-01: flags locale-ambiguous 1,000 / 1.000 pairs between EN and TR for human review without silently equating or breaking localized decimals/percentages', async () => {
    const snapshot = buildBilingualSnapshot();
    const segments = [
      {
        id: 'amb-comma-en-tr',
        section: 'results' as const,
        sourceText: 'We counted 1,000 cells in total.',
        targetText: 'Toplamda 1,000 hücre sayıldı.',
      },
      {
        id: 'amb-dot-en-tr',
        section: 'results' as const,
        sourceText: 'A ratio of 1.000 was recorded.',
        targetText: 'Oran 1.000 olarak kaydedildi.',
      },
      {
        id: 'amb-mixed-group-verbatim',
        section: 'results' as const,
        sourceText: 'Total revenue reached 1,234.56 units across 1,000,000 trials.',
        targetText: 'Toplam 1,000,000 denemede 1,234.56 birime ulaşıldı.',
      },
      {
        id: 'pos-controls',
        section: 'methods' as const,
        sourceText: 'p53, HLA-B27, CD4+, p < 0.05 (45%), 1,000 cases, 1,234.56 units, and 5 mg; 1.5e-3 excluded.',
        targetText: 'p53, HLA-B27, CD4+, p < 0,05 (%45), 1.000 olgu, 1.234,56 birim ve 5 mg; 1,5e-3 excluded.',
      },
    ];

    const out = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments,
      enableBilingualTerminology: false,
      enableSurfaceChecks: true,
      maxFindings: 5000,
    });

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
      expect(f.advisoryOnly).toBe(true);
      expect(f.autoRewriteForbidden).toBe(true);
      expect(f.suggestedForm).toBeNull();
    }

    // Ambiguous 1,000 <-> 1,000 in EN<->TR must emit human-review numeric finding (NOT silently equate)
    const commaAmb = out.findings.filter(
      (f) => f.segmentId === 'amb-comma-en-tr' && f.kind === 'bilingual-numeric-surface-diff',
    );
    expect(commaAmb.length).toBeGreaterThanOrEqual(1);
    expect(commaAmb.some((f) => f.observedSurface.includes('1,000'))).toBe(true);

    // Ambiguous 1.000 <-> 1.000 in EN<->TR must emit human-review numeric finding
    const dotAmb = out.findings.filter(
      (f) => f.segmentId === 'amb-dot-en-tr' && f.kind === 'bilingual-numeric-surface-diff',
    );
    expect(dotAmb.length).toBeGreaterThanOrEqual(1);
    expect(dotAmb.some((f) => f.observedSurface.includes('1.000'))).toBe(true);

    // Unlocalized EN grouping/decimal kept verbatim in TR (1,234.56 / 1,000,000) must also flag review
    const mixedAmb = out.findings.filter(
      (f) =>
        f.segmentId === 'amb-mixed-group-verbatim' && f.kind === 'bilingual-numeric-surface-diff',
    );
    expect(mixedAmb.length).toBeGreaterThanOrEqual(2);

    // Positive controls (0.05/0,05, 45%/%45, EN 1,000/TR 1.000, EN 1,234.56/TR 1.234,56, 5 mg, p53, HLA-B27, CD4+, 1.5e-3) must NOT warn
    expect(
      out.findings.filter(
        (f) => f.segmentId === 'pos-controls' && f.kind === 'bilingual-numeric-surface-diff',
      ),
    ).toEqual([]);

    // Reverse direction (TR -> EN) and repeated ambiguous surfaces
    const reverseOut = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'tr',
      targetLanguage: 'en',
      segments: [
        {
          id: 'rev-repeat',
          section: 'results',
          sourceText: 'İlk grupta 1,000 ve ikinci grupta 1,000; oran 1.000.',
          targetText: 'First group 1,000 and second group 1,000; ratio 1.000.',
        },
      ],
      enableBilingualTerminology: false,
      enableSurfaceChecks: true,
      maxFindings: 5000,
    });
    const revFindings = reverseOut.findings.filter(
      (f) => f.kind === 'bilingual-numeric-surface-diff',
    );
    expect(revFindings.length).toBe(3);

    // Same-language equality (en -> en) MUST NOT emit ambiguity warning on matching 1,000 <-> 1,000
    const sameLangOut = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'en',
      segments: [
        {
          id: 'same-en',
          section: 'results',
          sourceText: 'Observed 1,000 cells.',
          targetText: 'Measured 1,000 cells.',
        },
      ],
      enableBilingualTerminology: false,
      enableSurfaceChecks: true,
      maxFindings: 5000,
    });
    expect(
      sameLangOut.findings.filter((f) => f.kind === 'bilingual-numeric-surface-diff'),
    ).toEqual([]);
  });

  it('SC-02: recognizes Unicode canonical equivalence (İstanbul <-> I\\u0307stanbul both directions) in derived lexical advisory matching while preserving I/ı distinction and exact UTF-16 slices', async () => {
    const base = buildBilingualSnapshot();
    const { conceptFixture, expressionFixture, snapshotFixture } = await import(
      '../fixtures/canonical-v2'
    );
    const composedSnap = snapshotFixture({
      ...base,
      concepts: [
        ...base.concepts,
        conceptFixture('c-ist', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        ...base.expressions,
        expressionFixture('e-ist-en', 'c-ist', 'Istanbul cohort', {
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ist-tr-composed', 'c-ist', 'İstanbul', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    });

    // Direction 1: canonical composed İstanbul (\u0130) matched by decomposed I\u0307stanbul in target text
    const segDecompInTarget = {
      id: 'sc02-dir1',
      section: 'methods' as const,
      sourceText: 'The Istanbul cohort included p53 cases.',
      targetText: 'Bu çalışmada I\u0307stanbul ve p53 olguları değerlendirildi.',
    };
    const out1 = await runBilingualConsistencyQaCheck({
      snapshot: composedSnap,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: [segDecompInTarget],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 5000,
    });
    expect(
      out1.findings.some(
        (f) => f.kind === 'bilingual-missing-target-term' && f.conceptIds.includes('c-ist'),
      ),
    ).toBe(false);

    // Negative control: ASCII "Istanbul" (lowercase ıstanbul under Turkish casing) must NOT falsely match "İstanbul"
    const outNeg = await runBilingualConsistencyQaCheck({
      snapshot: composedSnap,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: [
        {
          id: 'sc02-neg',
          section: 'methods',
          sourceText: 'The Istanbul cohort showed change.',
          targetText: 'Bu çalışmada Istanbul olguları incelendi.',
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 5000,
    });
    expect(
      outNeg.findings.some(
        (f) => f.kind === 'bilingual-missing-target-term' && f.conceptIds.includes('c-ist'),
      ),
    ).toBe(true);

    // Direction 2: decomposed I\u0307stanbul registered in snapshot, composed İstanbul'da inflected in target text (preserving exact UTF-16 slice)
    const decompSnap = snapshotFixture({
      ...base,
      concepts: [
        ...base.concepts,
        conceptFixture('c-ist-decomp', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        ...base.expressions,
        expressionFixture('e-ist-d-en', 'c-ist-decomp', 'Istanbul protocol', {
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        expressionFixture('e-ist-d-tr', 'c-ist-decomp', 'I\u0307stanbul', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
      ],
    });
    const inflectedSeg = {
      id: 'sc02-dir2-inflected',
      section: 'methods' as const,
      sourceText: 'Follow the Istanbul protocol.',
      targetText: "Bu yöntem İstanbul'da uygulandı.",
    };
    const out2 = await runBilingualConsistencyQaCheck({
      snapshot: decompSnap,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: [inflectedSeg],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 5000,
    });
    expect(
      out2.findings.some(
        (f) =>
          f.kind === 'bilingual-missing-target-term' && f.conceptIds.includes('c-ist-decomp'),
      ),
    ).toBe(false);
    const inflectedFinding = out2.findings.find(
      (f) =>
        f.kind === 'bilingual-possible-inflected-target' &&
        f.conceptIds.includes('c-ist-decomp'),
    );
    expect(inflectedFinding).toBeDefined();
    expect(inflectedFinding?.targetSpan?.surface).toBe("İstanbul'da");
    expect(
      inflectedSeg.targetText.slice(
        inflectedFinding!.targetSpan!.start,
        inflectedFinding!.targetSpan!.end,
      ),
    ).toBe("İstanbul'da");

    // Reverse inflected: composed İstanbul in snapshot, decomposed I\u0307stanbul'da in target text -> exact 12-char UTF-16 slice
    const decompInflectedSeg = {
      id: 'sc02-dir3-decomp-inflected',
      section: 'methods' as const,
      sourceText: 'Follow the Istanbul cohort.',
      targetText: "Bu yöntem I\u0307stanbul'da uygulandı.",
    };
    const out3 = await runBilingualConsistencyQaCheck({
      snapshot: composedSnap,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: [decompInflectedSeg],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 5000,
    });
    const out3Inflected = out3.findings.find(
      (f) =>
        f.kind === 'bilingual-possible-inflected-target' && f.conceptIds.includes('c-ist'),
    );
    expect(out3Inflected).toBeDefined();
    expect(out3Inflected?.targetSpan?.surface).toBe("I\u0307stanbul'da");
    expect(out3Inflected?.targetSpan?.surface.length).toBe("I\u0307stanbul'da".length);
    expect(
      decompInflectedSeg.targetText.slice(
        out3Inflected!.targetSpan!.start,
        out3Inflected!.targetSpan!.end,
      ),
    ).toBe("I\u0307stanbul'da");

    // Reverse language pair (TR -> EN): decomposed I\u0307stanbul on Turkish source side matches composed İstanbul in canonical snapshot
    const trSourceOut = await runBilingualConsistencyQaCheck({
      snapshot: composedSnap,
      format: 'txt',
      sourceLanguage: 'tr',
      targetLanguage: 'en',
      segments: [
        {
          id: 'sc02-tr-src',
          section: 'methods',
          sourceText: 'I\u0307stanbul olguları değerlendirildi.',
          targetText: 'The Istanbul cohort was evaluated.',
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      enableTurkishMorphologyAdvisories: true,
      maxFindings: 5000,
    });
    expect(
      trSourceOut.findings.some(
        (f) => f.kind === 'bilingual-target-only-term' && f.conceptIds.includes('c-ist'),
      ),
    ).toBe(false);

    // SC-01 negative numbers & full Writing QA engine emitted summary check
    const { runScientificWritingQaAudit } = await import('@/application/writing-qa-engine');
    const engineAmbRes = await runScientificWritingQaAudit({
      request: {
        schemaVersion: 1,
        mode: 'bilingual-pair',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: 'tr',
        declaredSection: 'results',
        singleText: null,
        pairedSegments: [
          {
            id: 'eng-amb-1',
            section: 'results',
            sourceText: 'Counts were 1,000 (delta -0.05).',
            targetText: 'Sayılar 1,000 idi (fark -0,05).',
          },
        ],
        enabledChecks: ['bilingual-surface-checks'],
        libraryRevision: composedSnap.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: 100,
      },
      snapshot: composedSnap,
      policy: null,
    });
    const surfaceCov = engineAmbRes.coverage.find(
      (c) => c.checkId === 'bilingual-surface-checks',
    );
    expect(surfaceCov?.findingCount).toBe(1);
    expect(surfaceCov?.summary).toContain('1 localized EN/TR');
    expect(engineAmbRes.findings[0]?.observedSurface).toBe('1,000 ↔ 1,000');
  });

  it('recognizes en-US and en-GB expressions in TR-to-EN and EN-to-TR bilingual QA and keeps dual preferred forms unambiguous', async () => {
    const { getUnambiguousPreferredForLanguage } = await import(
      '@/application/writing-qa-bilingual/terminology-stages'
    );

    const snapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 6,
      concepts: [
        { id: 'c-oedema-gb', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-tumor-us', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-dual-hb', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        {
          id: 'e-oedema-tr',
          conceptId: 'c-oedema-gb',
          revision: 0,
          text: 'ödem',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-oedema-gb',
          conceptId: 'c-oedema-gb',
          revision: 0,
          text: 'oedema',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-tumor-tr',
          conceptId: 'c-tumor-us',
          revision: 0,
          text: 'tümör',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-tumor-us',
          conceptId: 'c-tumor-us',
          revision: 0,
          text: 'tumor',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-hb-tr',
          conceptId: 'c-dual-hb',
          revision: 0,
          text: 'hemoglobin düzeyi',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-hb-us',
          conceptId: 'c-dual-hb',
          revision: 0,
          text: 'hemoglobin',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-hb-gb',
          conceptId: 'c-dual-hb',
          revision: 0,
          text: 'haemoglobin',
          language: { kind: 'language', tag: 'en-GB' },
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

    // Direct helper checks for single regional EN vs dual distinct en-US/en-GB preferred forms
    expect(
      getUnambiguousPreferredForLanguage(
        snapshot.expressions.filter((e) => e.conceptId === 'c-oedema-gb'),
        'en',
      ),
    ).toBe('oedema');
    expect(
      getUnambiguousPreferredForLanguage(
        snapshot.expressions.filter((e) => e.conceptId === 'c-tumor-us'),
        'en',
      ),
    ).toBe('tumor');
    expect(
      getUnambiguousPreferredForLanguage(
        snapshot.expressions.filter((e) => e.conceptId === 'c-dual-hb'),
        'en',
      ),
    ).toBeNull();

    // TR -> EN: concepts with only en-GB, en-US, or dual en-US/en-GB emit bilingual-missing-target-term (never bilingual-cannot-assess)
    const trToEnOut = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'tr',
      targetLanguage: 'en',
      segments: [
        {
          id: 'seg-tr-en',
          section: 'results',
          sourceText: 'Hastalarda ödem, tümör ve hemoglobin düzeyi değerlendirildi.',
          targetText: 'Patients were evaluated at baseline.',
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      maxFindings: 5000,
    });

    expect(
      trToEnOut.findings.some((f) => f.kind === 'bilingual-cannot-assess'),
    ).toBe(false);

    const missingOedema = trToEnOut.findings.find(
      (f) => f.kind === 'bilingual-missing-target-term' && f.observedSurface === 'ödem',
    );
    expect(missingOedema).toBeDefined();
    expect(missingOedema?.suggestedForm).toBe('oedema');

    const missingTumor = trToEnOut.findings.find(
      (f) => f.kind === 'bilingual-missing-target-term' && f.observedSurface === 'tümör',
    );
    expect(missingTumor).toBeDefined();
    expect(missingTumor?.suggestedForm).toBe('tumor');

    const missingDualHb = trToEnOut.findings.find(
      (f) =>
        f.kind === 'bilingual-missing-target-term' && f.observedSurface === 'hemoglobin düzeyi',
    );
    expect(missingDualHb).toBeDefined();
    expect(missingDualHb?.suggestedForm).toBeNull();

    // EN -> TR: target-only checks run when the source concept uses en-GB or en-US
    const enToTrOut = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      segments: [
        {
          id: 'seg-en-tr',
          section: 'results',
          sourceText: 'Patients were evaluated at baseline.',
          targetText: 'Hastalarda ödem ve tümör değerlendirildi.',
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      maxFindings: 5000,
    });

    expect(
      enToTrOut.findings.some(
        (f) => f.kind === 'bilingual-target-only-term' && f.observedSurface === 'ödem',
      ),
    ).toBe(true);
    expect(
      enToTrOut.findings.some(
        (f) => f.kind === 'bilingual-target-only-term' && f.observedSurface === 'tümör',
      ),
    ).toBe(true);

    // Original regional tags are preserved verbatim in scopedGlossary
    const oedemaGlossary = trToEnOut.scopedGlossary.find((g) => g.conceptId === 'c-oedema-gb');
    expect(oedemaGlossary?.expressions.map((e) => e.languageLabel)).toContain('en-GB');
    const tumorGlossary = trToEnOut.scopedGlossary.find((g) => g.conceptId === 'c-tumor-us');
    expect(tumorGlossary?.expressions.map((e) => e.languageLabel)).toContain('en-US');
  });

  it('prevents cross-dialect preferred suggestions in cross-segment variant checks and preserves shared/undetermined bilingual semantics', async () => {
    const snapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 7,
      concepts: [
        { id: 'c-cross-dialect', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-shared-only', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        {
          id: 'e-cd-tr',
          conceptId: 'c-cross-dialect',
          revision: 0,
          text: 'hemoglobin',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-cd-us-pref',
          conceptId: 'c-cross-dialect',
          revision: 0,
          text: 'hemoglobin',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-cd-gb-alt',
          conceptId: 'c-cross-dialect',
          revision: 0,
          text: 'haemoglobin',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'alternative',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-sh-sym',
          conceptId: 'c-shared-only',
          revision: 0,
          text: 'HbA1c',
          language: { kind: 'shared' },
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

    // Cross-segment target variants: seg-1 uses en-US 'hemoglobin', seg-2 uses en-GB 'haemoglobin' (alternative).
    // Variant inconsistency is reported, but suggestedForm MUST be null (no en-GB -> en-US cross-dialect suggestion).
    const crossSegOut = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'tr',
      targetLanguage: 'en',
      segments: [
        {
          id: 'seg-1',
          section: 'methods',
          sourceText: 'Kanda hemoglobin ölçüldü.',
          targetText: 'Blood hemoglobin was measured.',
        },
        {
          id: 'seg-2',
          section: 'results',
          sourceText: 'Kanda hemoglobin ve HbA1c ölçüldü.',
          targetText: 'Blood haemoglobin was reported.',
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      maxFindings: 5000,
    });

    const variantFinding = crossSegOut.findings.find(
      (f) =>
        f.kind === 'bilingual-variant-inconsistency' &&
        f.side === 'target' &&
        f.observedSurface === 'haemoglobin',
    );
    expect(variantFinding).toBeDefined();
    expect(variantFinding?.suggestedForm).toBeNull();

    // Shared symbol missing on target side still emits bilingual-cannot-assess (never bilingual-missing-target-term)
    expect(
      crossSegOut.findings.some(
        (f) => f.kind === 'bilingual-cannot-assess' && f.observedSurface === 'HbA1c',
      ),
    ).toBe(true);
    expect(
      crossSegOut.findings.some(
        (f) => f.kind === 'bilingual-missing-target-term' && f.observedSurface === 'HbA1c',
      ),
    ).toBe(false);

    // Undetermined target language still emits bilingual-cannot-assess
    const undetOut = await runBilingualConsistencyQaCheck({
      snapshot,
      format: 'txt',
      sourceLanguage: 'tr',
      targetLanguage: 'undetermined',
      segments: [
        {
          id: 'seg-undet',
          section: 'results',
          sourceText: 'Kanda hemoglobin ölçüldü.',
          targetText: 'Blood levels were measured.',
        },
      ],
      enableBilingualTerminology: true,
      enableSurfaceChecks: false,
      maxFindings: 5000,
    });
    expect(undetOut.findings.some((f) => f.kind === 'bilingual-cannot-assess')).toBe(true);
  });
});
