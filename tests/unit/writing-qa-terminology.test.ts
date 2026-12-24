import { describe, expect, it } from 'vitest';
import {
  parseQaDocument,
  runTerminologyQaCheck,
  scanProtectedCanonicalCoverage,
} from '@/application/writing-qa-terminology';
import { legacySnapshotFixtureAsV2 } from '../fixtures/canonical-v2';

const TS = '2026-11-30T12:00:00.000Z';

function buildTerminologyQaFixtureSnapshot() {
  return legacySnapshotFixtureAsV2({
    schemaVersion: 1,
    libraryRevision: 4,
    concepts: [
      { id: 'c-p53-gene', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-P53-protein', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-cd4', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-hla', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-perio', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-tr-stat', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-homonym-a', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-homonym-b', revision: 0, createdAt: TS, updatedAt: TS },
    ],
    expressions: [
      {
        id: 'e-p53-gene',
        conceptId: 'c-p53-gene',
        revision: 0,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-P53-prot',
        conceptId: 'c-P53-protein',
        revision: 0,
        text: 'P53',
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
        id: 'e-hla-b',
        conceptId: 'c-hla',
        revision: 0,
        text: 'HLA-B',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-hla-b27',
        conceptId: 'c-hla',
        revision: 0,
        text: 'HLA-B27',
        language: { kind: 'shared' },
        role: 'alternative',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-perio-pref',
        conceptId: 'c-perio',
        revision: 0,
        text: 'periodontal ligament',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-perio-alt',
        conceptId: 'c-perio',
        revision: 0,
        text: 'PDL tissue',
        language: { kind: 'language', tag: 'en' },
        role: 'alternative',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-perio-nonpref-protected',
        conceptId: 'c-perio',
        revision: 0,
        text: 'pericementum',
        language: { kind: 'language', tag: 'en' },
        role: 'nonpreferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-tr-stat',
        conceptId: 'c-tr-stat',
        revision: 0,
        text: 'İstatistiksel',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-hom-a',
        conceptId: 'c-homonym-a',
        revision: 0,
        text: 'plaque',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-hom-b',
        conceptId: 'c-homonym-b',
        revision: 0,
        text: 'plaque',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    assertions: [
      {
        id: 'a-prot-pericementum',
        expressionId: 'e-perio-nonpref-protected',
        field: 'text',
        value: 'pericementum',
        recordRevision: 0,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
      },
    ],
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  });
}

describe('WP06 Q2 — Read-only terminology & scoped glossary QA', () => {
  it('preserves p53/P53, CD4+/CD4++, HLA-B/HLA-B27, Turkish I/İ/ı, emoji offsets, homonyms, protected-span guard, and Markdown code exclusions', async () => {
    const snapshot = buildTerminologyQaFixtureSnapshot();
    const mdText = [
      '# Methods',
      '🧪 In this cohort, p53 transcription differs from P53 protein turnover.',
      'CD4+ T-cells were counted separately from CD4++ artifacts, while HLA-B27 nested HLA-B.',
      'We observed periodontal ligament, PDL tissue, and pericementum near dental plaque.',
      'A safe ASCII case signal: Periodontal Ligament appeared capitalized.',
      'Turkish check: İstatistiksel analiz (not Istatistiksel).',
      'Inline code `pericementum` and link [notes](https://example.invalid/plaque) must be excluded.',
      '```txt',
      'p53 P53 plaque pericementum',
      '```',
    ].join('\n');

    const beforeSnapshotJson = JSON.stringify(snapshot);
    const out = await runTerminologyQaCheck({
      snapshot,
      text: mdText,
      format: 'markdown',
      language: 'en',
      section: 'methods',
      side: 'single',
      segmentId: null,
      maxFindings: 5000,
    });

    // Zero canonical mutation
    expect(JSON.stringify(snapshot)).toBe(beforeSnapshotJson);

    // Every emitted span MUST match exact UTF-16 slice
    for (const f of out.findings) {
      if (f.sourceSpan) {
        expect(mdText.slice(f.sourceSpan.start, f.sourceSpan.end)).toBe(f.sourceSpan.surface);
      }
    }

    // Markdown code fence, inline code, and link URL produced zero occurrences
    const codeFenceStart = mdText.indexOf('```txt');
    expect(out.occurrences.every((o) => o.start < codeFenceStart)).toBe(true);
    expect(out.occurrences.filter((o) => o.surface === 'pericementum')).toHaveLength(1);
    expect(out.occurrences.filter((o) => o.surface === 'plaque')).toHaveLength(1);

    // p53 and P53 remain distinct concepts and NEVER merge
    const p53Occ = out.occurrences.find((o) => o.surface === 'p53');
    const P53Occ = out.occurrences.find((o) => o.surface === 'P53');
    expect(p53Occ?.resolvedConceptId).toBe('c-p53-gene');
    expect(P53Occ?.resolvedConceptId).toBe('c-P53-protein');

    // CD4+ matches CD4+, NOT inside CD4++
    const cd4Matches = out.occurrences.filter((o) => o.surface === 'CD4+');
    expect(cd4Matches).toHaveLength(1);

    // HLA-B27 is matched verbatim without false boundary breakage
    expect(out.occurrences.some((o) => o.surface === 'HLA-B27')).toBe(true);

    // Homonym "plaque" emits ambiguous-homonym with suggestedForm: null
    const homonymFinding = out.findings.find((f) => f.kind === 'ambiguous-homonym');
    expect(homonymFinding).toBeDefined();
    expect(homonymFinding?.observedSurface).toBe('plaque');
    expect(homonymFinding?.suggestedForm).toBeNull();

    // Protected nonpreferred "pericementum" has protectedOverlap: true and NEVER receives a suggestedForm
    const pericementumFindings = out.findings.filter((f) => f.observedSurface === 'pericementum');
    expect(pericementumFindings.length).toBeGreaterThan(0);
    for (const pf of pericementumFindings) {
      expect(pf.protectedOverlap).toBe(true);
      expect(pf.suggestedForm).toBeNull();
    }

    // Non-protected alternative "PDL tissue" receives advisory suggestion "periodontal ligament"
    const altFinding = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'PDL tissue',
    );
    expect(altFinding).toBeDefined();
    expect(altFinding?.suggestedForm).toBe('periodontal ligament');

    // Inconsistent variants for c-perio (periodontal ligament + PDL tissue + pericementum)
    expect(out.findings.some((f) => f.kind === 'inconsistent-concept-variants')).toBe(true);

    // Conservative ASCII case advisory detects "Periodontal Ligament" with exact UTF-16 slice,
    // while Turkish "Istatistiksel" is NOT silently folded to "İstatistiksel"
    const caseFindings = out.findings.filter((f) => f.kind === 'advisory-case-mismatch');
    expect(caseFindings.some((f) => f.observedSurface === 'Periodontal Ligament')).toBe(true);
    expect(caseFindings.some((f) => f.observedSurface === 'Istatistiksel')).toBe(false);

    // Scoped glossary includes ONLY observed concepts and marks plaque ambiguous
    const plaqueGlossary = out.scopedGlossary.find((g) => g.conceptId === 'c-homonym-a');
    expect(plaqueGlossary?.ambiguous).toBe(true);
  });

  it('protects user-confirmed en-US and en-GB expressions on en documents in scanProtectedCanonicalCoverage', async () => {
    const snapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 2,
      concepts: [
        { id: 'c-hb-gb', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-tumor-us', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        {
          id: 'e-hb-gb',
          conceptId: 'c-hb-gb',
          revision: 0,
          text: 'haemoglobin',
          language: { kind: 'language', tag: 'en-GB' },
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
      ],
      assertions: [
        {
          id: 'a-hb-gb',
          expressionId: 'e-hb-gb',
          field: 'text',
          value: 'haemoglobin',
          recordRevision: 0,
          kind: 'user-confirmed',
          actor: 'local-user',
          assertedAt: TS,
        },
        {
          id: 'a-tumor-us',
          expressionId: 'e-tumor-us',
          field: 'text',
          value: 'tumor',
          recordRevision: 0,
          kind: 'user-confirmed',
          actor: 'local-user',
          assertedAt: TS,
        },
      ],
      provenance: [],
      documents: [],
      runs: [],
      batches: [],
      audit: [],
    });

    const text = 'The haemoglobin level and tumor volume were measured.';
    const parsedDocument = parseQaDocument(text, 'txt');

    const enCov = await scanProtectedCanonicalCoverage({
      snapshot,
      text,
      parsedDocument,
      language: 'en',
    });
    expect(enCov.status).toBe('complete');
    expect(enCov.protectedExpressionCount).toBe(2);
    expect(enCov.protectedSpanCount).toBe(2);
    expect(enCov.protectedSpans.map((s) => text.slice(s.start, s.end))).toEqual([
      'haemoglobin',
      'tumor',
    ]);

    const trCov = await scanProtectedCanonicalCoverage({
      snapshot,
      text,
      parsedDocument,
      language: 'tr',
    });
    expect(trCov.status).toBe('complete');
    expect(trCov.protectedExpressionCount).toBe(0);
    expect(trCov.protectedSpans).toEqual([]);
  });

  it('resolves single en-US/en-GB preferred forms and suppresses single-form suggestions when dual en-US and en-GB preferred spellings exist', async () => {
    const snapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 3,
      concepts: [
        { id: 'c-single-gb', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-single-us', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-dual-en', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        // Single en-GB preferred + en nonpreferred + abbreviation
        {
          id: 'e-gb-pref',
          conceptId: 'c-single-gb',
          revision: 0,
          text: 'oedema',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-gb-nonpref',
          conceptId: 'c-single-gb',
          revision: 0,
          text: 'dropsy',
          language: { kind: 'language', tag: 'en' },
          role: 'nonpreferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-gb-abbr',
          conceptId: 'c-single-gb',
          revision: 0,
          text: 'OD',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'abbreviation',
          createdAt: TS,
          updatedAt: TS,
        },
        // Single en-US preferred + en-US nonpreferred
        {
          id: 'e-us-pref',
          conceptId: 'c-single-us',
          revision: 0,
          text: 'anesthesia',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-us-nonpref',
          conceptId: 'c-single-us',
          revision: 0,
          text: 'narcosis',
          language: { kind: 'language', tag: 'en-US' },
          role: 'nonpreferred',
          createdAt: TS,
          updatedAt: TS,
        },
        // Dual distinct en-US and en-GB preferred spellings + nonpreferred + abbreviation
        {
          id: 'e-dual-us',
          conceptId: 'c-dual-en',
          revision: 0,
          text: 'hemoglobin',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-dual-gb',
          conceptId: 'c-dual-en',
          revision: 0,
          text: 'haemoglobin',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-dual-nonpref',
          conceptId: 'c-dual-en',
          revision: 0,
          text: 'blood pigment',
          language: { kind: 'language', tag: 'en' },
          role: 'nonpreferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-dual-abbr',
          conceptId: 'c-dual-en',
          revision: 0,
          text: 'Hb',
          language: { kind: 'language', tag: 'en' },
          role: 'abbreviation',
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

    const text =
      'OD appeared before oedema and dropsy. Prior narcosis was noted. Hb preceded haemoglobin and blood pigment.';

    const out = await runTerminologyQaCheck({
      snapshot,
      text,
      format: 'txt',
      language: 'en',
      section: 'methods',
      side: 'single',
      segmentId: null,
      maxFindings: 5000,
    });

    // Single en-GB preferred form resolves for nonpreferred "dropsy"
    const dropsyFinding = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'dropsy',
    );
    expect(dropsyFinding?.suggestedForm).toBe('oedema');

    // Single en-US preferred form resolves for nonpreferred "narcosis"
    const narcosisFinding = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'narcosis',
    );
    expect(narcosisFinding?.suggestedForm).toBe('anesthesia');

    // Single en-GB preferred form triggers abbreviation-used-before-expansion for OD -> oedema
    const odAbbrFinding = out.findings.find(
      (f) => f.kind === 'abbreviation-used-before-expansion' && f.observedSurface === 'OD',
    );
    expect(odAbbrFinding).toBeDefined();
    expect(odAbbrFinding?.suggestedForm).toBeNull();
    expect(odAbbrFinding?.rationale).toContain('"oedema"');

    // Dual en-US + en-GB preferred spellings suppress single-form suggestion for "blood pigment"
    const dualNonPref = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'blood pigment',
    );
    expect(dualNonPref).toBeDefined();
    expect(dualNonPref?.suggestedForm).toBeNull();

    // Dual en-US + en-GB preferred spellings skip abbreviation-used-before-expansion for Hb
    const hbAbbrFinding = out.findings.find(
      (f) => f.kind === 'abbreviation-used-before-expansion' && f.observedSurface === 'Hb',
    );
    expect(hbAbbrFinding).toBeUndefined();
  });

  it('prevents unwanted cross-dialect en-US/en-GB preferred-form suggestions while resolving same-dialect regional preferred forms', async () => {
    const snapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 4,
      concepts: [
        { id: 'c-gb-vs-us-only', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-us-vs-gb-only', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-gb-vs-coarse-only', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-both-regional-pref', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        // en-GB alternative with only en-US preferred -> must NOT suggest en-US
        {
          id: 'e-1-gb-alt',
          conceptId: 'c-gb-vs-us-only',
          revision: 0,
          text: 'haemoglobin-alt',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'alternative',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-1-us-pref',
          conceptId: 'c-gb-vs-us-only',
          revision: 0,
          text: 'hemoglobin',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        // en-US nonpreferred with only en-GB preferred -> must NOT suggest en-GB
        {
          id: 'e-2-us-nonpref',
          conceptId: 'c-us-vs-gb-only',
          revision: 0,
          text: 'tumor-old',
          language: { kind: 'language', tag: 'en-US' },
          role: 'nonpreferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-2-gb-pref',
          conceptId: 'c-us-vs-gb-only',
          revision: 0,
          text: 'tumour',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        // en-GB nonpreferred with only coarse en preferred -> must NOT override regional with coarse en
        {
          id: 'e-3-gb-nonpref',
          conceptId: 'c-gb-vs-coarse-only',
          revision: 0,
          text: 'leukaemia-old',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'nonpreferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-3-en-pref',
          conceptId: 'c-gb-vs-coarse-only',
          revision: 0,
          text: 'leukemia',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        // Both en-GB and en-US preferred exist: en-GB nonpreferred resolves ONLY en-GB preferred
        {
          id: 'e-4-gb-pref',
          conceptId: 'c-both-regional-pref',
          revision: 0,
          text: 'oedema',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-4-us-pref',
          conceptId: 'c-both-regional-pref',
          revision: 0,
          text: 'edema',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-4-gb-nonpref',
          conceptId: 'c-both-regional-pref',
          revision: 0,
          text: 'swelling-gb',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'nonpreferred',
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

    const out = await runTerminologyQaCheck({
      snapshot,
      text: 'Observed haemoglobin-alt, tumor-old, leukaemia-old, and swelling-gb.',
      format: 'txt',
      language: 'en',
      section: 'results',
      side: 'single',
      segmentId: null,
      maxFindings: 5000,
    });

    const gbVsUs = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'haemoglobin-alt',
    );
    expect(gbVsUs).toBeDefined();
    expect(gbVsUs?.suggestedForm).toBeNull();

    const usVsGb = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'tumor-old',
    );
    expect(usVsGb).toBeDefined();
    expect(usVsGb?.suggestedForm).toBeNull();

    const gbVsCoarse = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'leukaemia-old',
    );
    expect(gbVsCoarse).toBeDefined();
    expect(gbVsCoarse?.suggestedForm).toBeNull();

    const sameDialectGb = out.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'swelling-gb',
    );
    expect(sameDialectGb).toBeDefined();
    expect(sameDialectGb?.suggestedForm).toBe('oedema');

    // Original regional tags are preserved verbatim in scopedGlossary
    const bothGlossary = out.scopedGlossary.find((g) => g.conceptId === 'c-both-regional-pref');
    expect(bothGlossary?.expressions.map((e) => e.languageLabel)).toContain('en-GB');
    expect(bothGlossary?.expressions.map((e) => e.languageLabel)).toContain('en-US');
  });

  it('replaces #42 defect-characterization baseline with corrected en-GB protection/abbreviation checks and enforces fail-closed caps and shared/undetermined semantics', async () => {
    const snapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 5,
      concepts: [
        { id: 'c-hb', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-us-prot', revision: 0, createdAt: TS, updatedAt: TS },
        { id: 'c-shared-sym', revision: 0, createdAt: TS, updatedAt: TS },
      ],
      expressions: [
        {
          id: 'e-hb-gb',
          conceptId: 'c-hb',
          revision: 0,
          text: 'haemoglobin',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-hb-abbr',
          conceptId: 'c-hb',
          revision: 0,
          text: 'Hb',
          language: { kind: 'language', tag: 'en' },
          role: 'abbreviation',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-hb-nonpref',
          conceptId: 'c-hb',
          revision: 0,
          text: 'red pigment',
          language: { kind: 'language', tag: 'en' },
          role: 'nonpreferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-us-prot',
          conceptId: 'c-us-prot',
          revision: 0,
          text: 'anesthesia',
          language: { kind: 'language', tag: 'en-US' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-shared-alt',
          conceptId: 'c-shared-sym',
          revision: 0,
          text: 'NaCl-old',
          language: { kind: 'shared' },
          role: 'nonpreferred',
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'e-shared-gb-pref',
          conceptId: 'c-shared-sym',
          revision: 0,
          text: 'sodium chloride',
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      assertions: [
        {
          id: 'a-hb-gb',
          expressionId: 'e-hb-gb',
          kind: 'user-confirmed',
          field: 'text',
          value: 'haemoglobin',
          recordRevision: 0,
          actor: 'local-user',
          assertedAt: TS,
        },
        {
          id: 'a-us-prot',
          expressionId: 'e-us-prot',
          kind: 'user-confirmed',
          field: 'text',
          value: 'anesthesia',
          recordRevision: 0,
          actor: 'local-user',
          assertedAt: TS,
        },
      ],
      provenance: [],
      documents: [],
      runs: [],
      batches: [],
      audit: [],
    });

    // Corrected regression for #42 scenario: en-GB user-confirmed term is protected and abbreviation check runs
    const enOut = await runTerminologyQaCheck({
      snapshot,
      text: 'Hb levels were measured before haemoglobin was defined; NaCl-old was noted.',
      format: 'txt',
      language: 'en',
      section: 'results',
      side: 'single',
      segmentId: null,
      maxFindings: 500,
    });
    expect(enOut.protectedCoverage.status).toBe('complete');
    expect(enOut.protectedCoverage.protectedExpressionCount).toBe(2);
    expect(enOut.protectedSpans.length).toBe(1);
    expect(enOut.findings.some((f) => f.kind === 'abbreviation-used-before-expansion')).toBe(true);

    // Shared expression does NOT receive an en-GB preferred replacement
    const sharedFinding = enOut.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'NaCl-old',
    );
    expect(sharedFinding).toBeDefined();
    expect(sharedFinding?.suggestedForm).toBeNull();

    // Undetermined document still protects regional English terms, while skipping preferred-form abbreviation checks
    const undetOut = await runTerminologyQaCheck({
      snapshot,
      text: 'Hb levels were measured before haemoglobin was defined.',
      format: 'txt',
      language: 'undetermined',
      section: 'results',
      side: 'single',
      segmentId: null,
      maxFindings: 500,
    });
    expect(undetOut.protectedCoverage.status).toBe('complete');
    expect(undetOut.protectedSpans.length).toBe(1);
    expect(undetOut.findings.some((f) => f.kind === 'abbreviation-used-before-expansion')).toBe(
      false,
    );

    // Fail-closed cap: when regional English protected expressions exceed maxProtectedExpressions,
    // coverage becomes incomplete and replacement suggestions are suppressed fail-closed.
    const cappedOut = await runTerminologyQaCheck({
      snapshot,
      text: 'Observed red pigment and haemoglobin.',
      format: 'txt',
      language: 'en',
      section: 'results',
      side: 'single',
      segmentId: null,
      maxFindings: 500,
      protectedCoverageLimits: { maxProtectedExpressions: 1 },
    });
    expect(cappedOut.protectedCoverage.status).toBe('incomplete');
    expect(cappedOut.incomplete).toBe(true);
    const cappedNonPref = cappedOut.findings.find(
      (f) => f.kind === 'nonpreferred-variant-use' && f.observedSurface === 'red pigment',
    );
    expect(cappedNonPref).toBeDefined();
    expect(cappedNonPref?.suggestedForm).toBeNull();
  });
});
