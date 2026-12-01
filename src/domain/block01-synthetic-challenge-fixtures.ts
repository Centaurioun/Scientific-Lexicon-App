import { deepFreeze, digest } from './changes';
import { parsePhraseEditorialWorkspaceSnapshot, type PhraseEditorialWorkspaceSnapshot } from './phrasebank';
import { parseLibrarySnapshot, type LibrarySnapshot } from './schema';

export const BLOCK01_CHALLENGE_DATASET_VERSION = 'block01-syn-challenge-v1' as const;
export const BLOCK01_CHALLENGE_PROVENANCE = Object.freeze({
  datasetVersion: BLOCK01_CHALLENGE_DATASET_VERSION,
  createdAt: '2026-12-01T00:00:00.000Z',
  author: 'TermForge Synthetic Engineering Baseline (Project-Owned)',
  syntheticOnly: true,
  realDataUsed: false,
  partitionPolicy:
    'Strict document-level and concept-level disjoint split between dev (tuning/unit design) and eval (reserved evaluation partition).',
  g4Status: 'NOT READY',
  g5Status: 'NOT ESTABLISHED',
});

const TS = '2026-12-01T00:00:00.000Z';

export interface Block01SyntheticPartition {
  readonly partitionId: 'dev' | 'eval';
  readonly snapshot: LibrarySnapshot;
  readonly overCapSnapshot: LibrarySnapshot;
  readonly targetProtectedOverCapConceptId: string;
  readonly targetProtectedOverCapExpressionId: string;
  readonly targetProtectedOverCapSurface: string;
  readonly editorialWorkspace: PhraseEditorialWorkspaceSnapshot;
  readonly editorialProfileId: string;
  readonly turkishText: string;
  readonly englishText: string;
  readonly bilingualSegments: ReadonlyArray<{
    readonly id: string;
    readonly section: 'methods' | 'results';
    readonly sourceText: string;
    readonly targetText: string;
  }>;
  readonly wholeManuscriptMarkdown: string;
  readonly academicMarkdownText: string;
  readonly expectedSignals: {
    readonly protectedOverCapEditorialSurface: string;
    readonly turkishInflectedSurfaces: readonly string[];
    readonly turkishForbiddenFalsePositives: readonly string[];
    readonly englishInflectedOrCapitalizedSurfaces: readonly string[];
    readonly bilingualInflectedTargetConceptIds: readonly string[];
    readonly bilingualTrueMissingTargetConceptIds: readonly string[];
    readonly firstMentionBeforeExpansionAbbreviation: string;
    readonly sectionScopedMethodsTarget: string;
    readonly sectionScopedResultsTarget: string;
    readonly turkishCaseInsensitiveLiteralTarget: string;
    readonly academicCitationAndLatexPollutionSurfaces: readonly string[];
  };
}

function buildOverCapSnapshot(
  baseSnapshot: LibrarySnapshot,
  prefix: string,
  targetConceptId: string,
  targetExpressionId: string,
  targetEnSurface: string,
  targetTrSurface: string,
): LibrarySnapshot {
  const concepts = [...baseSnapshot.concepts];
  const expressions = [...baseSnapshot.expressions];
  const assertions = [...baseSnapshot.assertions];

  // Add 520 filler bilingual concepts (1,040 expressions) with IDs sorting BEFORE "z-"
  for (let i = 1; i <= 520; i += 1) {
    const num = String(i).padStart(4, '0');
    const cid = `${prefix}-c-filler-${num}`;
    const enId = `${prefix}-e-filler-${num}-en`;
    const trId = `${prefix}-e-filler-${num}-tr`;
    concepts.push({ id: cid, revision: 0, createdAt: TS, updatedAt: TS });
    expressions.push(
      {
        id: enId,
        conceptId: cid,
        revision: 0,
        text: `synthetic filler marker ${num}`,
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: trId,
        conceptId: cid,
        revision: 0,
        text: `sentetik dolgu belirteci ${num}`,
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    );
  }

  // Target concept with ID sorting after the first 1,000 expressions
  const targetTrExprId = `${targetExpressionId}-tr`;
  concepts.push({ id: targetConceptId, revision: 0, createdAt: TS, updatedAt: TS });
  expressions.push(
    {
      id: targetExpressionId,
      conceptId: targetConceptId,
      revision: 0,
      text: targetEnSurface,
      language: { kind: 'language', tag: 'en' },
      role: 'preferred',
      createdAt: TS,
      updatedAt: TS,
    },
    {
      id: targetTrExprId,
      conceptId: targetConceptId,
      revision: 0,
      text: targetTrSurface,
      language: { kind: 'language', tag: 'tr' },
      role: 'preferred',
      createdAt: TS,
      updatedAt: TS,
    },
  );
  assertions.push({
    id: `${targetExpressionId}-assertion`,
    expressionId: targetExpressionId,
    field: 'text',
    value: targetEnSurface,
    recordRevision: 0,
    kind: 'user-confirmed',
    actor: 'local-user',
    assertedAt: TS,
  });

  return parseLibrarySnapshot({
    schemaVersion: 1,
    libraryRevision: baseSnapshot.libraryRevision + 1,
    concepts,
    expressions,
    assertions,
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  });
}

function buildDevPartition(): Block01SyntheticPartition {
  const snapshot = parseLibrarySnapshot({
    schemaVersion: 1,
    libraryRevision: 10,
    concepts: [
      { id: 'dev-c-bag', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-kok-hucre', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-sitokin', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-bagisiklik', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-ilac', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-hukuk', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-pdlsc', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-p53-gene', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'dev-c-P53-prot', revision: 0, createdAt: TS, updatedAt: TS },
    ],
    expressions: [
      {
        id: 'dev-e-bag-tr',
        conceptId: 'dev-c-bag',
        revision: 0,
        text: 'periodontal bağ',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-bag-en',
        conceptId: 'dev-c-bag',
        revision: 0,
        text: 'periodontal ligament',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-kok-tr',
        conceptId: 'dev-c-kok-hucre',
        revision: 0,
        text: 'kök hücre',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-kok-en',
        conceptId: 'dev-c-kok-hucre',
        revision: 0,
        text: 'stem cell',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-sitokin-tr',
        conceptId: 'dev-c-sitokin',
        revision: 0,
        text: 'sitokin fırtınası',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-sitokin-en',
        conceptId: 'dev-c-sitokin',
        revision: 0,
        text: 'cytokine storm',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-bagisiklik-tr',
        conceptId: 'dev-c-bagisiklik',
        revision: 0,
        text: 'bağışıklık sistemi',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-bagisiklik-en',
        conceptId: 'dev-c-bagisiklik',
        revision: 0,
        text: 'immune system',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-ilac-tr',
        conceptId: 'dev-c-ilac',
        revision: 0,
        text: 'ilaç',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-hukuk-tr',
        conceptId: 'dev-c-hukuk',
        revision: 0,
        text: 'hukuk',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-pdlsc-full',
        conceptId: 'dev-c-pdlsc',
        revision: 0,
        text: 'periodontal ligament stem cell',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-pdlsc-abbr',
        conceptId: 'dev-c-pdlsc',
        revision: 0,
        text: 'PDLSC',
        language: { kind: 'language', tag: 'en' },
        role: 'abbreviation',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-p53',
        conceptId: 'dev-c-p53-gene',
        revision: 0,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-e-P53',
        conceptId: 'dev-c-P53-prot',
        revision: 0,
        text: 'P53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    assertions: [
      {
        id: 'dev-a-bag-tr',
        expressionId: 'dev-e-bag-tr',
        field: 'text',
        value: 'periodontal bağ',
        recordRevision: 0,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
      },
      {
        id: 'dev-a-kok-tr',
        expressionId: 'dev-e-kok-tr',
        field: 'text',
        value: 'kök hücre',
        recordRevision: 0,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
      },
      {
        id: 'dev-a-p53',
        expressionId: 'dev-e-p53',
        field: 'text',
        value: 'p53',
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

  const targetProtectedOverCapConceptId = 'z-dev-c-protected-overcap';
  const targetProtectedOverCapExpressionId = 'z-dev-e-protected-overcap';
  const targetProtectedOverCapSurface = 'alveolar bone matrix';

  const overCapSnapshot = buildOverCapSnapshot(
    snapshot,
    'a-dev',
    targetProtectedOverCapConceptId,
    targetProtectedOverCapExpressionId,
    targetProtectedOverCapSurface,
    'alveoler kemik matrisi',
  );

  const editorialWorkspace = parsePhraseEditorialWorkspaceSnapshot({
    schemaVersion: 1,
    workspaceRevision: 1,
    phrases: [],
    variants: [],
    rules: [
      {
        id: 'dev-rule-overcap-collision',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'all',
        literalTarget: targetProtectedOverCapSurface,
        preferredReplacement: 'alveolar osseous scaffold',
        caseSensitive: true,
        active: true,
        advisoryOnly: true,
        rationale: 'Synthetic editorial rule colliding with protected canonical expression beyond 1,000 cap.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-rule-methods-passive',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'methods',
        literalTarget: 'we utilized',
        preferredReplacement: 'we used',
        caseSensitive: false,
        active: true,
        advisoryOnly: true,
        rationale: 'Methods-scoped concise verb preference.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-rule-results-hedging',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'results',
        literalTarget: ' clearly proved',
        preferredReplacement: ' demonstrated',
        caseSensitive: false,
        active: true,
        advisoryOnly: true,
        rationale: 'Results-scoped objective reporting preference.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'dev-rule-tr-limitasyon',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'tr' },
        scopeSection: 'all',
        literalTarget: 'limitasyon',
        preferredReplacement: 'kısıtlılık',
        caseSensitive: false,
        active: true,
        advisoryOnly: true,
        rationale: 'Türkçe akademik üslupta limitasyon yerine kısıtlılık tercih edilir.',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    profiles: [
      {
        id: 'dev-profile-main',
        revision: 0,
        name: 'Dev Synthetic Editorial Profile',
        locale: 'bilingual-en-tr',
        description: 'Synthetic editorial profile for Block 01 dev partition.',
        active: true,
        ruleIds: [
          'dev-rule-overcap-collision',
          'dev-rule-methods-passive',
          'dev-rule-results-hedging',
          'dev-rule-tr-limitasyon',
        ],
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    appliedBatchIds: [],
  });

  return deepFreeze({
    partitionId: 'dev',
    snapshot,
    overCapSnapshot,
    targetProtectedOverCapConceptId,
    targetProtectedOverCapExpressionId,
    targetProtectedOverCapSurface,
    editorialWorkspace,
    editorialProfileId: 'dev-profile-main',
    turkishText: [
      '# Yöntem ve Bulgular',
      "Bu sentetik çalışmada periodontal bağın, kök hücrelerin, sitokin fırtınasında, bağışıklık sistemlerinde ve ilacın etkileri incelendi.",
      "Kontrol örneklerinde hukukun kapsamı ve hukuga hatalı biçimi ile p53'ün ekspresyonu karşılaştırıldı.",
      'Limitasyon değerlendirmesi ve İstatistiksel analiz tamamlandı.',
    ].join('\n'),
    englishText: [
      '# Introduction',
      'PDLSC cultures were prepared before periodontal ligament stem cell expansion was defined.',
      'Stem cells and periodontal ligaments were evaluated during cytokine storms alongside p53 and P53.',
    ].join('\n'),
    bilingualSegments: [
      {
        id: 'dev-seg-1',
        section: 'methods',
        sourceText: 'The immune system and cytokine storm were evaluated with p53.',
        targetText: "Bağışıklık sisteminde ve sitokin fırtınasında p53'ün düzeyi ölçüldü.",
      },
      {
        id: 'dev-seg-2',
        section: 'results',
        sourceText: 'The periodontal ligament and stem cell populations remained stable.',
        targetText: 'Kök hücre popülasyonları sabit kaldı.',
      },
    ],
    wholeManuscriptMarkdown: [
      '# Introduction',
      'In the introduction we utilized baseline synthetic controls.',
      '# Methods',
      'In the protocol we utilized standardized buffers on alveolar bone matrix.',
      '# Results',
      'The synthetic assay clearly proved consistent response.',
    ].join('\n'),
    academicMarkdownText: [
      '# Statistical Methods',
      'We measured stem cell proliferation ($p < 0.05$, $n = 24$) and cost ($50, escaped \\$100) [@smith2024; @kaya2025].',
      '$$E = mc^2$$',
      'As reported in \\cite{refAlpha} and Section \\ref{sec:methods}, periodontal ligament integrity was preserved.',
    ].join('\n'),
    expectedSignals: {
      protectedOverCapEditorialSurface: targetProtectedOverCapSurface,
      turkishInflectedSurfaces: [
        'periodontal bağın',
        'kök hücrelerin',
        'sitokin fırtınasında',
        'bağışıklık sistemlerinde',
        'ilacın',
        'hukukun',
      ],
      turkishForbiddenFalsePositives: ['hukuga', "p53'ün"],
      englishInflectedOrCapitalizedSurfaces: [
        'Stem cells',
        'periodontal ligaments',
        'cytokine storms',
      ],
      bilingualInflectedTargetConceptIds: ['dev-c-bagisiklik', 'dev-c-sitokin'],
      bilingualTrueMissingTargetConceptIds: ['dev-c-bag'],
      firstMentionBeforeExpansionAbbreviation: 'PDLSC',
      sectionScopedMethodsTarget: 'we utilized',
      sectionScopedResultsTarget: ' clearly proved',
      turkishCaseInsensitiveLiteralTarget: 'Limitasyon',
      academicCitationAndLatexPollutionSurfaces: ['smith2024', 'kaya2025', 'refAlpha', 'mc'],
    },
  });
}

function buildEvalPartition(): Block01SyntheticPartition {
  const snapshot = parseLibrarySnapshot({
    schemaVersion: 1,
    libraryRevision: 20,
    concepts: [
      { id: 'eval-c-mine', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-kemik-iligi', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-akis', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-kultur', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-kapak', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-tip', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-bmsc', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-cd4-single', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'eval-c-cd4-double', revision: 0, createdAt: TS, updatedAt: TS },
    ],
    expressions: [
      {
        id: 'eval-e-mine-tr',
        conceptId: 'eval-c-mine',
        revision: 0,
        text: 'diş minesi',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-mine-en',
        conceptId: 'eval-c-mine',
        revision: 0,
        text: 'dental enamel',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-ilik-tr',
        conceptId: 'eval-c-kemik-iligi',
        revision: 0,
        text: 'kemik iliği',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-ilik-en',
        conceptId: 'eval-c-kemik-iligi',
        revision: 0,
        text: 'bone marrow',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-akis-tr',
        conceptId: 'eval-c-akis',
        revision: 0,
        text: 'akış sitometrisi',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-akis-en',
        conceptId: 'eval-c-akis',
        revision: 0,
        text: 'flow cytometry',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-kultur-tr',
        conceptId: 'eval-c-kultur',
        revision: 0,
        text: 'hücre kültürü',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-kultur-en',
        conceptId: 'eval-c-kultur',
        revision: 0,
        text: 'cell culture',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-kapak-tr',
        conceptId: 'eval-c-kapak',
        revision: 0,
        text: 'kapak',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-tip-tr',
        conceptId: 'eval-c-tip',
        revision: 0,
        text: 'tıp',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-bmsc-full',
        conceptId: 'eval-c-bmsc',
        revision: 0,
        text: 'bone marrow stromal cell',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-bmsc-abbr',
        conceptId: 'eval-c-bmsc',
        revision: 0,
        text: 'BMSC',
        language: { kind: 'language', tag: 'en' },
        role: 'acronym',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-cd4-single',
        conceptId: 'eval-c-cd4-single',
        revision: 0,
        text: 'CD4+',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-e-cd4-double',
        conceptId: 'eval-c-cd4-double',
        revision: 0,
        text: 'CD4++',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    assertions: [
      {
        id: 'eval-a-mine-tr',
        expressionId: 'eval-e-mine-tr',
        field: 'text',
        value: 'diş minesi',
        recordRevision: 0,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
      },
      {
        id: 'eval-a-ilik-tr',
        expressionId: 'eval-e-ilik-tr',
        field: 'text',
        value: 'kemik iliği',
        recordRevision: 0,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
      },
      {
        id: 'eval-a-cd4-single',
        expressionId: 'eval-e-cd4-single',
        field: 'text',
        value: 'CD4+',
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

  const targetProtectedOverCapConceptId = 'z-eval-c-protected-overcap';
  const targetProtectedOverCapExpressionId = 'z-eval-e-protected-overcap';
  const targetProtectedOverCapSurface = 'extracellular vesicle cargo';

  const overCapSnapshot = buildOverCapSnapshot(
    snapshot,
    'a-eval',
    targetProtectedOverCapConceptId,
    targetProtectedOverCapExpressionId,
    targetProtectedOverCapSurface,
    'hücre dışı vezikül yükü',
  );

  const editorialWorkspace = parsePhraseEditorialWorkspaceSnapshot({
    schemaVersion: 1,
    workspaceRevision: 1,
    phrases: [],
    variants: [],
    rules: [
      {
        id: 'eval-rule-overcap-collision',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'all',
        literalTarget: targetProtectedOverCapSurface,
        preferredReplacement: 'exosomal cargo fraction',
        caseSensitive: true,
        active: true,
        advisoryOnly: true,
        rationale: 'Synthetic eval rule colliding with protected canonical expression beyond 1,000 cap.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-rule-methods-scope',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'methods',
        literalTarget: 'was performed using',
        preferredReplacement: 'used',
        caseSensitive: false,
        active: true,
        advisoryOnly: true,
        rationale: 'Methods-scoped active voice preference.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-rule-results-scope',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'en' },
        scopeSection: 'results',
        literalTarget: 'undoubtedly showed',
        preferredReplacement: 'showed',
        caseSensitive: false,
        active: true,
        advisoryOnly: true,
        rationale: 'Results-scoped neutral reporting preference.',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'eval-rule-tr-istatistiksel',
        revision: 0,
        kind: 'preferred-form',
        language: { kind: 'language', tag: 'tr' },
        scopeSection: 'all',
        literalTarget: 'istatistiksel',
        preferredReplacement: 'sayımsal',
        caseSensitive: false,
        active: true,
        advisoryOnly: true,
        rationale: 'Türkçe İ/i büyük-küçük harf duyarsız eşleşme testi.',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    profiles: [
      {
        id: 'eval-profile-main',
        revision: 0,
        name: 'Eval Synthetic Editorial Profile',
        locale: 'bilingual-en-tr',
        description: 'Synthetic editorial profile for Block 01 reserved eval partition.',
        active: true,
        ruleIds: [
          'eval-rule-overcap-collision',
          'eval-rule-methods-scope',
          'eval-rule-results-scope',
          'eval-rule-tr-istatistiksel',
        ],
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    appliedBatchIds: [],
  });

  return deepFreeze({
    partitionId: 'eval',
    snapshot,
    overCapSnapshot,
    targetProtectedOverCapConceptId,
    targetProtectedOverCapExpressionId,
    targetProtectedOverCapSurface,
    editorialWorkspace,
    editorialProfileId: 'eval-profile-main',
    turkishText: [
      '# Yöntem ve Bulgular',
      'Bu sentetik doğrulamada diş minesinde, kemik iliğinden, akış sitometrisinden, hücre kültürlerinde ve kapağın ölçümleri yapıldı.',
      'Kontrol grubunda tıbbın alanı ve kapaka hatalı biçimi incelendi.',
      'İstatistiksel dağılım raporlandı.',
    ].join('\n'),
    englishText: [
      '# Introduction',
      'BMSC isolates were characterized before bone marrow stromal cell markers were listed.',
      'Cell cultures and flow cytometries were compared alongside CD4+ and CD4++.',
    ].join('\n'),
    bilingualSegments: [
      {
        id: 'eval-seg-1',
        section: 'methods',
        sourceText: 'The cell culture and flow cytometry profiles were measured.',
        targetText: 'Hücre kültürlerinde ve akış sitometrisinden elde edilen profiller ölçüldü.',
      },
      {
        id: 'eval-seg-2',
        section: 'results',
        sourceText: 'The dental enamel and bone marrow samples remained intact.',
        targetText: 'Kemik iliği örnekleri bütünlüğünü korudu.',
      },
    ],
    wholeManuscriptMarkdown: [
      '# Introduction',
      'In prior work calibration was performed using legacy counters.',
      '# Methods',
      'Isolation was performed using gradient centrifugation on extracellular vesicle cargo.',
      '# Results',
      'The cohort undoubtedly showed stable recovery.',
    ].join('\n'),
    academicMarkdownText: [
      '# Results',
      'We quantified cell culture yield ($\\alpha = 0.01$, $R^2 = 0.98$) at budget ($75, escaped \\$250) [@demir2024; @yilmaz2025].',
      '$$\\sum_{i=1}^{n} x_i$$',
      'See \\cite{refBeta} and Table \\ref{tab:flow} for bone marrow measurements.',
    ].join('\n'),
    expectedSignals: {
      protectedOverCapEditorialSurface: targetProtectedOverCapSurface,
      turkishInflectedSurfaces: [
        'diş minesinde',
        'kemik iliğinden',
        'akış sitometrisinden',
        'hücre kültürlerinde',
        'kapağın',
      ],
      turkishForbiddenFalsePositives: ['kapaka', 'tıbbın'],
      englishInflectedOrCapitalizedSurfaces: [
        'Cell cultures',
        'flow cytometries',
      ],
      bilingualInflectedTargetConceptIds: ['eval-c-kultur', 'eval-c-akis'],
      bilingualTrueMissingTargetConceptIds: ['eval-c-mine'],
      firstMentionBeforeExpansionAbbreviation: 'BMSC',
      sectionScopedMethodsTarget: 'was performed using',
      sectionScopedResultsTarget: 'undoubtedly showed',
      turkishCaseInsensitiveLiteralTarget: 'İstatistiksel',
      academicCitationAndLatexPollutionSurfaces: ['demir2024', 'yilmaz2025', 'refBeta', 'sum'],
    },
  });
}

export const BLOCK01_SYNTHETIC_DEV_PARTITION: Block01SyntheticPartition = buildDevPartition();
export const BLOCK01_SYNTHETIC_EVAL_PARTITION: Block01SyntheticPartition = buildEvalPartition();

export async function computeBlock01ChallengeDatasetDigest(): Promise<string> {
  return digest({
    provenance: BLOCK01_CHALLENGE_PROVENANCE,
    dev: {
      turkishText: BLOCK01_SYNTHETIC_DEV_PARTITION.turkishText,
      englishText: BLOCK01_SYNTHETIC_DEV_PARTITION.englishText,
      bilingualSegments: BLOCK01_SYNTHETIC_DEV_PARTITION.bilingualSegments,
      wholeManuscriptMarkdown: BLOCK01_SYNTHETIC_DEV_PARTITION.wholeManuscriptMarkdown,
      academicMarkdownText: BLOCK01_SYNTHETIC_DEV_PARTITION.academicMarkdownText,
      expectedSignals: BLOCK01_SYNTHETIC_DEV_PARTITION.expectedSignals,
    },
    eval: {
      turkishText: BLOCK01_SYNTHETIC_EVAL_PARTITION.turkishText,
      englishText: BLOCK01_SYNTHETIC_EVAL_PARTITION.englishText,
      bilingualSegments: BLOCK01_SYNTHETIC_EVAL_PARTITION.bilingualSegments,
      wholeManuscriptMarkdown: BLOCK01_SYNTHETIC_EVAL_PARTITION.wholeManuscriptMarkdown,
      academicMarkdownText: BLOCK01_SYNTHETIC_EVAL_PARTITION.academicMarkdownText,
      expectedSignals: BLOCK01_SYNTHETIC_EVAL_PARTITION.expectedSignals,
    },
  });
}
