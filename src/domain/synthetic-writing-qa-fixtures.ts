import { createAssertionRecord, createConceptRecord, createEmptySnapshot, createExpressionRecord, parseLibrarySnapshot, type LibrarySnapshot } from './schema';
import type { QaFindingKind, QaPairedSegment, QaSectionScope } from './writing-qa';

const FIXTURE_TS = '2026-11-30T14:00:00.000Z';

export const SYNTHETIC_ORACLE_G5_BOUNDARY_NOTE =
  'Deterministic synthetic engineering parity fixture ONLY. Passing this oracle establishes engineering consistency on project-authored synthetic examples and does NOT establish G5 scientific/translation accuracy (G5 NOT ESTABLISHED, G4 NOT READY).';

/**
 * Read-only in-memory synthetic canonical termbase snapshot for WP06 Q8 oracle tests
 * and optional read-only UI demonstration (never written to IndexedDB).
 */
export function buildSyntheticWritingQaCanonicalSnapshot(): LibrarySnapshot {
  const legacyFixture = {
    schemaVersion: 1,
    libraryRevision: 7,
    concepts: [
      { id: 'syn-c-p53-gene', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-c-P53-protein', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-c-cd4', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-c-perio', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-c-enamel', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-c-scaffold', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-c-hom-a', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-c-hom-b', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
    ],
    expressions: [
      {
        id: 'syn-e-p53-gene',
        conceptId: 'syn-c-p53-gene',
        revision: 0,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-P53-prot',
        conceptId: 'syn-c-P53-protein',
        revision: 0,
        text: 'P53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-cd4-plus',
        conceptId: 'syn-c-cd4',
        revision: 0,
        text: 'CD4+',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-perio-en-pref',
        conceptId: 'syn-c-perio',
        revision: 0,
        text: 'periodontal ligament',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-perio-en-alt',
        conceptId: 'syn-c-perio',
        revision: 0,
        text: 'PDL tissue',
        language: { kind: 'language', tag: 'en' },
        role: 'alternative',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-perio-en-nonpref-prot',
        conceptId: 'syn-c-perio',
        revision: 0,
        text: 'pericementum',
        language: { kind: 'language', tag: 'en' },
        role: 'nonpreferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-perio-tr-pref',
        conceptId: 'syn-c-perio',
        revision: 0,
        text: 'periodontal bağ',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-perio-tr-alt',
        conceptId: 'syn-c-perio',
        revision: 0,
        text: 'diş eti bağı',
        language: { kind: 'language', tag: 'tr' },
        role: 'alternative',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-enamel-en',
        conceptId: 'syn-c-enamel',
        revision: 0,
        text: 'dental enamel',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-enamel-tr',
        conceptId: 'syn-c-enamel',
        revision: 0,
        text: 'diş minesi',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-scaffold-en',
        conceptId: 'syn-c-scaffold',
        revision: 0,
        text: 'synthetic scaffold',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-hom-a',
        conceptId: 'syn-c-hom-a',
        revision: 0,
        text: 'plaque',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-e-hom-b',
        conceptId: 'syn-c-hom-b',
        revision: 0,
        text: 'plaque',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
    ],
    assertions: [
      {
        id: 'syn-a-prot-pericementum',
        expressionId: 'syn-e-perio-en-nonpref-prot',
        field: 'text',
        value: 'pericementum',
        recordRevision: 0,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: FIXTURE_TS,
      },
    ],
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  } as const;
  return parseLibrarySnapshot({
    ...createEmptySnapshot('synthetic-writing-qa-fixture'),
    libraryRevision: legacyFixture.libraryRevision,
    concepts: legacyFixture.concepts.map((concept) => createConceptRecord(concept)),
    expressions: legacyFixture.expressions.map((expression) => createExpressionRecord(expression)),
    assertions: legacyFixture.assertions.map((assertion) => createAssertionRecord({
      id: assertion.id,
      expressionId: assertion.expressionId,
      value: assertion.value,
      recordRevision: assertion.recordRevision,
      assertedAt: assertion.assertedAt,
    })),
  });
}

export const SYNTHETIC_SINGLE_MARKDOWN_FIXTURE: {
  readonly label: string;
  readonly declaredSection: QaSectionScope;
  readonly text: string;
} = Object.freeze({
  label: 'Synthetic Biomedical IMRaD Methods Markdown Fixture (Q8)',
  declaredSection: 'methods',
  text: [
    '# Methods (Synthetic Fixture)',
    '🧪 In this synthetic cohort, we utilise exact assays for p53 gene activity and P53 protein turnover.',
    'CD4+ cells were counted separately from CD4++ artifacts as described by Demir et al without trailing period.',
    'We examined periodontal ligament, PDL tissue, and protected pericementum adjacent to plaque.',
    'Capitalization note: Periodontal Ligament appeared in title case in one sentence.',
    'Statistical significance was set at p < 0.05. Statistical significance was set at p < 0.05.',
    'Inline code `utilise pericementum` and link [ref](https://example.invalid/plaque) must be ignored.',
    '```txt',
    'utilise plaque pericementum p53 P53',
    '```',
  ].join('\n'),
});

export const SYNTHETIC_BILINGUAL_PAIR_FIXTURE: {
  readonly label: string;
  readonly segments: readonly QaPairedSegment[];
} = Object.freeze({
  label: 'Synthetic EN/TR Paired Scientific Segments Fixture (Q8)',
  segments: [
    {
      id: 'syn-pair-01',
      section: 'methods' as QaSectionScope,
      sourceText:
        'We measured periodontal ligament thickness with p53 at p < 0.05 (45%) for [cohort].',
      targetText:
        'Bu çalışmada periodontal bağ kalınlığı p53 ile p < 0,05 (%45) düzeyinde [cohort] için ölçüldü.',
    },
    {
      id: 'syn-pair-02',
      section: 'results' as QaSectionScope,
      sourceText:
        'The periodontal ligament and synthetic scaffold showed plaque in 42 samples at [dose].',
      targetText: 'Örneklerde diş minesi incelendi ve 24 örnekte bulgu saptandı.',
    },
    {
      id: 'syn-pair-03',
      section: 'discussion' as QaSectionScope,
      sourceText: 'The periodontal ligament response remained stable in the synthetic cohort.',
      targetText: 'Sentetik kohortta diş eti bağı yanıtı sabit kaldı.',
    },
  ],
});

export const SYNTHETIC_WRITING_QA_ORACLE_EXPECTATIONS: {
  readonly singleDocumentRequired: ReadonlyArray<{
    readonly kind: QaFindingKind;
    readonly observedSurface: string;
    readonly suggestedForm?: string | null;
  }>;
  readonly singleDocumentForbidden: ReadonlyArray<{
    readonly kind: QaFindingKind;
    readonly observedSurface: string;
  }>;
  readonly bilingualPairRequired: ReadonlyArray<{
    readonly segmentId: string;
    readonly kind: QaFindingKind;
    readonly observedSurface: string;
  }>;
  readonly bilingualPairForbidden: ReadonlyArray<{
    readonly segmentId: string;
    readonly kind: QaFindingKind;
  }>;
} = Object.freeze({
  singleDocumentRequired: [
    { kind: 'protected-expression-review', observedSurface: 'pericementum', suggestedForm: null },
    { kind: 'ambiguous-homonym', observedSurface: 'plaque', suggestedForm: null },
    {
      kind: 'nonpreferred-variant-use',
      observedSurface: 'PDL tissue',
      suggestedForm: 'periodontal ligament',
    },
    { kind: 'inconsistent-concept-variants', observedSurface: 'PDL tissue' },
    {
      kind: 'advisory-case-mismatch',
      observedSurface: 'Periodontal Ligament',
      suggestedForm: 'periodontal ligament',
    },
    { kind: 'editorial-preferred-form', observedSurface: 'utilise', suggestedForm: 'utilize' },
    { kind: 'editorial-abbreviation-policy', observedSurface: 'et al', suggestedForm: 'et al.' },
  ],
  singleDocumentForbidden: [
    { kind: 'advisory-case-mismatch', observedSurface: 'P53' },
    { kind: 'advisory-case-mismatch', observedSurface: 'p53' },
  ],
  bilingualPairRequired: [
    {
      segmentId: 'syn-pair-02',
      kind: 'bilingual-missing-target-term',
      observedSurface: 'periodontal ligament',
    },
    {
      segmentId: 'syn-pair-02',
      kind: 'bilingual-cannot-assess',
      observedSurface: 'synthetic scaffold',
    },
    {
      segmentId: 'syn-pair-02',
      kind: 'bilingual-cannot-assess',
      observedSurface: 'plaque',
    },
    {
      segmentId: 'syn-pair-02',
      kind: 'bilingual-target-only-term',
      observedSurface: 'diş minesi',
    },
    {
      segmentId: 'syn-pair-02',
      kind: 'bilingual-numeric-surface-diff',
      observedSurface: '42',
    },
    {
      segmentId: 'syn-pair-02',
      kind: 'bilingual-placeholder-diff',
      observedSurface: '[dose]',
    },
    {
      segmentId: 'syn-pair-03',
      kind: 'bilingual-variant-inconsistency',
      observedSurface: 'diş eti bağı',
    },
  ],
  bilingualPairForbidden: [
    { segmentId: 'syn-pair-01', kind: 'bilingual-numeric-surface-diff' },
    { segmentId: 'syn-pair-01', kind: 'bilingual-placeholder-diff' },
    { segmentId: 'syn-pair-01', kind: 'bilingual-missing-target-term' },
  ],
});
