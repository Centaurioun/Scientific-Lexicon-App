import {
  createAssertionRecord,
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  parseLibrarySnapshot,
  type LibrarySnapshot,
} from './schema';

const FIXTURE_TS = '2026-12-01T00:00:00.000Z';

export const SYNTHETIC_TR_ORACLE_G5_BOUNDARY_NOTE =
  'Yalnızca proje içi sentetik mühendislik eşdeğerlik fikstürüdür. Bu doğruluk kontrolü G5 bilimsel veya Türkçe dilbilimsel doğruluk iddiası taşımaz (G5 NOT ESTABLISHED, G4 NOT READY).';

export const SYNTHETIC_TURKISH_WORKLOAD_CAPS = Object.freeze({
  maxInputUtf8Bytes: 2_097_152,
  maxInputUtf16Chars: 200_000,
  maxSelectedExpressions: 1_000,
  defaultMaxOccurrences: 5_000,
  hardMaxOccurrences: 10_000,
  maxTokenNgramWidth: 5,
  maxTokensScanned: 50_000,
  maxScanOpsBudget: 1_500_000,
});

/**
 * Read-only in-memory synthetic canonical termbase snapshot for WP07 U8 Turkish/mixed oracle
 * and optional session demo (never persisted to IndexedDB).
 */
export function buildSyntheticTurkishCanonicalSnapshot(): LibrarySnapshot {
  const legacyFixture = {
    schemaVersion: 1,
    libraryRevision: 9,
    concepts: [
      { id: 'syn-tr-c-bag', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-kok-hucre', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-huc-conflict', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-isi', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-yuz-a', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-yuz-b', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-p53-gene', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-P53-prot', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-cd4', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
      { id: 'syn-tr-c-hlab27', revision: 0, createdAt: FIXTURE_TS, updatedAt: FIXTURE_TS },
    ],
    expressions: [
      {
        id: 'syn-tr-e-bag-tr',
        conceptId: 'syn-tr-c-bag',
        revision: 0,
        text: 'periodontal bağ',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-bag-en',
        conceptId: 'syn-tr-c-bag',
        revision: 0,
        text: 'periodontal ligament',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-kok-hucre',
        conceptId: 'syn-tr-c-kok-hucre',
        revision: 0,
        text: 'kök hücre',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-hucre-alt',
        conceptId: 'syn-tr-c-kok-hucre',
        revision: 0,
        text: 'hücre',
        language: { kind: 'language', tag: 'tr' },
        role: 'alternative',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-huc-conflict',
        conceptId: 'syn-tr-c-huc-conflict',
        revision: 0,
        text: 'hücrede',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-isi',
        conceptId: 'syn-tr-c-isi',
        revision: 0,
        text: 'ısı',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-yuz-a',
        conceptId: 'syn-tr-c-yuz-a',
        revision: 0,
        text: 'yüz',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-yuz-b',
        conceptId: 'syn-tr-c-yuz-b',
        revision: 0,
        text: 'yüz',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-p53',
        conceptId: 'syn-tr-c-p53-gene',
        revision: 0,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-P53',
        conceptId: 'syn-tr-c-P53-prot',
        revision: 0,
        text: 'P53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-cd4',
        conceptId: 'syn-tr-c-cd4',
        revision: 0,
        text: 'CD4+',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
      {
        id: 'syn-tr-e-hlab27',
        conceptId: 'syn-tr-c-hlab27',
        revision: 0,
        text: 'HLA-B27',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: FIXTURE_TS,
        updatedAt: FIXTURE_TS,
      },
    ],
    assertions: [
      {
        id: 'syn-tr-a-p53',
        expressionId: 'syn-tr-e-p53',
        field: 'text',
        value: 'p53',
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
    ...createEmptySnapshot('synthetic-turkish-fixture'),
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

export const SYNTHETIC_TURKISH_MARKDOWN_FIXTURE = Object.freeze({
  label: 'Sentetik Türkçe/Karma Biyomedikal Markdown Fikstürü (U8)',
  text: [
    '# Yöntem (Sentetik Fikstür)',
    "🧬 Bu sentetik örnekte periodontal bağ, periodontal bağın, periodontal bağlarda ve kök hücrelerin ifadeleri incelendi.",
    "Karma bilimsel örneklerde periodontal ligament, p53, P53, CD4+, HLA-B27 ve p53'ün ayrı korundu.",
    'Eşsesli ve uyumlu örnekler: yüzler, Isıda, İside, bağler, hücrede ve periodontal bağmış ölçüldü.',
    'Sentetik iskele matrisi ile CD4+ yanıt profili tekrarlandı; sentetik iskele matrisi tekrar gözlendi.',
    'Satır içi `inline_ignored` ve [bağlantı](https://example.invalid/yüzler) alanları dışlandı.',
    '```txt',
    'periodontal bağın inline_ignored_fence',
    '```',
  ].join('\n'),
});

export const SYNTHETIC_TURKISH_ORACLE_EXPECTATIONS = Object.freeze({
  requiredExactSurfaces: [
    'periodontal bağ',
    'periodontal ligament',
    'p53',
    'P53',
    'CD4+',
    'HLA-B27',
    'hücrede',
  ],
  requiredMorphologySurfaces: [
    'periodontal bağın',
    'periodontal bağlarda',
    'kök hücrelerin',
    'yüzler',
    'Isıda',
  ],
  requiredUnknownSurfaces: [
    'sentetik iskele matrisi',
    'CD4+ yanıt profili',
  ],
  forbiddenMorphologySurfaces: [
    'bağler',
    'İside',
    'periodontal bağmış',
    "p53'ün",
  ],
  excludedCodeOrUrlFragments: [
    'inline_ignored',
    'example.invalid',
    'inline_ignored_fence',
  ],
  documentedExpectedMisses: [
    'periodontal bağmış (-mış yapım/kip eki sınırlı çekim tablosu kapsamı dışındadır)',
    'ünsüz yumuşaması/ünlü daralması gereken kök değişimleri kapsam dışıdır',
  ],
});
