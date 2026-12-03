import { compareOccurrences } from '../domain/extraction';
import type { RankedCandidate } from '../domain/ranking';
import { compareCodeUnits, type Occurrence } from '../domain/schema';
import type { ReviewGroup } from './review-groups';

export type OccurrenceState = Occurrence['state'];

/**
 * OP02b & PR10 — Scientific Candidate Intelligence, Relevance Categories & Top-N Shortlist
 *
 * Reversible, explanation-based priority, category, and Top-N recommendation projection
 * above the preserved S1/S2 deterministic extraction and ranking baseline.
 *
 * Key Guarantees (F02 & F03):
 * - Never drops raw extracted occurrences or alters UTF-16 source spans.
 * - Never invents a numerical "scientific accuracy score" or confidence percentage.
 * - Protects short biomedical/scientific forms (e.g., p53, P53, IL-6, CD4+, CD4++, TNF-α),
 *   Greek/chemical/formula symbols, parenthetical acronym definitions,
 *   meaningful nested subterms, and legitimate long multi-word terms.
 * - Demotes generic study-local labels (e.g., "Group A", "Cohort 1", "Patient 2", "Arm B")
 *   and broken boundary fragments so they are not promoted simply due to repetition.
 * - Top-N (50 / 100 / 250 / 500 / all, default 100) is a recommendation display slice
 *   evaluated AFTER full selected-scope analysis and ranking, never a processing cap.
 */

export type ScientificCandidateCategory =
  | 'domain-terminology'
  | 'clinical-procedure'
  | 'methods-or-statistics'
  | 'abbreviation-or-symbol'
  | 'academic-phraseology'
  | 'study-local-label'
  | 'nested-subterm'
  | 'low-priority-fragment-or-noise'
  | 'uncertain';

export type ScientificPriorityTier =
  | 'high-priority'
  | 'standard-priority'
  | 'low-priority-review';

export type ScientificQualitySignalCode =
  | 'scientific-symbol-or-formula'
  | 'parenthetical-acronym-context'
  | 'technical-morphology-affix'
  | 'clinical-procedure-pattern'
  | 'methods-statistics-pattern'
  | 'multi-word-nominal-compound'
  | 'long-scientific-term'
  | 'repeated-document-salience'
  | 'known-lexicon-link'
  | 'nested-inside-longer-term'
  | 'academic-discourse-phrase'
  | 'study-local-cohort-label'
  | 'function-word-boundary-fragment'
  | 'citation-or-numeric-noise'
  | 'short-unconfirmed-fragment';

export interface ScientificQualitySignal {
  readonly code: ScientificQualitySignalCode;
  readonly direction: 'positive' | 'neutral' | 'demote';
  readonly label: string;
  readonly explanation: string;
}

export interface ScientificCandidateAssessment {
  readonly category: ScientificCandidateCategory;
  readonly categoryLabel: string;
  readonly priorityTier: ScientificPriorityTier;
  readonly isProtectedScientificForm: boolean;
  readonly isEligibleForTopNRecommendation: boolean;
  readonly isNestedSubtermOf?: string;
  readonly signals: readonly ScientificQualitySignal[];
  readonly summaryExplanation: string;
}

export type ScientificQualityFilterMode =
  | 'all'
  | 'prioritized-scientific'
  | 'hide-low-priority-noise'
  | 'scientific-and-symbols-only'
  | 'academic-phrases-only'
  | 'low-priority-noise-only'
  | 'domain-terminology'
  | 'clinical-procedure'
  | 'methods-or-statistics'
  | 'abbreviation-or-symbol'
  | 'academic-phraseology'
  | 'study-local-label'
  | 'nested-subterm'
  | 'low-priority-fragment-or-noise';

export type TopNRecommendationLimit = 50 | 100 | 250 | 500 | 'all';

export const TOP_N_RECOMMENDATION_OPTIONS: readonly TopNRecommendationLimit[] = [
  50,
  100,
  250,
  500,
  'all',
];

const ENGLISH_FUNCTION_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'by',
  'from',
  'as',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'and',
  'or',
  'but',
  'not',
  'no',
  'nor',
  'that',
  'this',
  'these',
  'those',
  'which',
  'who',
  'whom',
  'whose',
  'into',
  'onto',
  'upon',
  'within',
  'without',
  'between',
  'among',
  'through',
  'during',
  'before',
  'after',
  'above',
  'below',
  'under',
  'over',
  'such',
  'than',
  'then',
  'there',
  'here',
  'where',
  'when',
  'while',
  'can',
  'may',
  'might',
  'must',
  'shall',
  'should',
  'will',
  'would',
  'could',
  'have',
  'has',
  'had',
  'do',
  'does',
  'did',
]);

const TURKISH_FUNCTION_WORDS = new Set([
  've',
  'veya',
  'ile',
  'için',
  'gibi',
  'kadar',
  'göre',
  'olarak',
  'olan',
  'olup',
  'ancak',
  'fakat',
  'lakin',
  'ama',
  'hem',
  'ya',
  'da',
  'de',
  'ki',
  'bu',
  'şu',
  'o',
  'bir',
  'her',
  'bazı',
  'çok',
  'daha',
  'en',
]);

const ACADEMIC_PHRASE_PATTERNS: readonly RegExp[] = [
  /\b(in contrast to|with respect to|in accordance with|as a result of|on the basis of|in terms of|plays a (?:crucial|key|critical|central|major) role|statistically significant|significantly associated with|consistent with previous|in the presence of|in the absence of)\b/i,
  /\b(buna karşılık|bu bağlamda|sonuç olarak|literatürle uyumlu|istatistiksel olarak anlamlı|önemli bir rol)\b/i,
];

const CLINICAL_PROCEDURE_PATTERNS: readonly RegExp[] = [
  /\b(probing|bleeding on probing|attachment loss|clinical attachment|scaling|planing|debridement|plaque removal|mechanical plaque|biopsy|resection|implantation|intubation|catheterization|endoscopy|tomography|radiography|spectroscopy|chromatography|electrophoresis|assay|staining|sequencing|pcr|qpcr|elisa|oral health-related quality of life)\b/i,
  /\b(sondalama|ataşman kaybı|klinik ataşman|küretaj|biyopsi|rezeksiyon|implantasyon|tomografi|radyografi|spektroskopi|kromatografi)\b/i,
];

const METHODS_STATISTICS_PATTERNS: readonly RegExp[] = [
  /\b(wilcoxon|friedman|mann-whitney|kruskal-wallis|kaplan-meier|kolmogorov-smirnov|student'?s?\s+t-test|t-test|chi-square|anova|ancova|manova|regression|logistic regression|cox proportional|odds ratio|hazard ratio|confidence interval|standard deviation|interquartile range|randomi[sz]ed|double-blind|placebo-controlled|bonferroni|holm|benjamini|multiplicity adjustment|shapiro-wilk|spearman|pearson)\b/i,
  /\b(varyans analizi|lojistik regresyon|güven aralığı|standart sapma|ki-kare|korelasyon|çoklu karşılaştırma)\b/i,
];

const STUDY_LOCAL_LABEL_PATTERN =
  /^(?:group\s+[A-Z0-9IVX]+|cohort\s+[A-Z0-9IVX]+|patient(?:s)?\s+[A-Z0-9#\-]+|subject(?:s)?\s+[A-Z0-9#\-]+|sample\s+[A-Z0-9#\-]+|arm\s+[A-Z0-9IVX]+|site\s+[A-Z0-9#\-]+|case\s+\d+|visit\s+\d+|day\s+\d+|week\s+\d+|month\s+\d+|grup\s+[A-Z0-9IVX]+|hasta\s+\d+|örnek\s+\d+|synthetic\s+cohort|illustrative)$/i;

const GENERIC_NON_TERMINOLOGY_WORDS = new Set([
  'study',
  'studies',
  'result',
  'results',
  'method',
  'methods',
  'data',
  'value',
  'values',
  'group',
  'groups',
  'patient',
  'patients',
  'subject',
  'subjects',
  'cohort',
  'cohorts',
  'effect',
  'effects',
  'level',
  'levels',
  'rate',
  'rates',
  'score',
  'scores',
  'time',
  'year',
  'years',
  'case',
  'cases',
  'table',
  'tables',
  'figure',
  'figures',
  'section',
  'author',
  'authors',
  'paper',
  'article',
  'review',
  'trial',
  'trials',
  'sample',
  'samples',
  'model',
  'models',
  'test',
  'tests',
  'change',
  'changes',
  'increase',
  'decrease',
  'difference',
  'differences',
  'number',
  'total',
  'mean',
  'median',
  'range',
  'finding',
  'findings',
  'outcome',
  'outcomes',
  'analysis',
  'analyses',
  'comparison',
  'baseline',
  'follow-up',
  'sonuç',
  'sonuçlar',
  'yöntem',
  'veri',
  'veriler',
  'grup',
  'gruplar',
  'hasta',
  'hastalar',
  'çalışma',
]);

const CLAUSE_FRAGMENT_VERB_PATTERN =
  /\b(?:was|were|is|are|been|being|used\s+to|compared\s+using|showed\s+that|indicated\s+that|demonstrated\s+that|performed\s+using|analyzed\s+with|calculated\s+using)\b/i;

const SCIENTIFIC_AFFIX_PATTERN =
  /(?:itis|osis|oma|pathy|algia|ectomy|otomy|ostomy|plasty|scopy|graphy|metry|logy|lysis|genesis|poiesis|trophic|philic|phobic|ergic|ase|ine|ide|ate|ium|cyte|blast|clast|kine|ceptor|statin|mab|nib|vir|cillin|mycin|cycline|periodont\w*|gingiv\w*|alveol\w*|subgingiv\w*|biomarker\w*|ligament\w*|crevicular|metalloprotein\w*|cytokin\w*|interleukin\w*|chemokin\w*|osteoclast\w*|osteoblast\w*|fibroblast\w*|macrophag\w*|neutrophil\w*|lymphocyt\w*|epithel\w*|endothel\w*|collagen\w*|proteoglycan\w*|biofilm\w*|microbi\w*|pathogen\w*|inflamm\w*|immun\w*|regeneration|resorpt\w*|sitokin\w*|biyofilm\w*)$/i;

const GREEK_OR_SCIENTIFIC_SYMBOL_PATTERN =
  /[\u0370-\u03FF\u2070-\u209F\u2100-\u214F\u2200-\u22FF+αβγδεζηθικλμνξοπρστυφχψωΔΩμ]/;

const BIOMEDICAL_TOKEN_PATTERN =
  /^(?:[A-Za-z]{1,6}[-/]?\d{1,4}[A-Za-z0-9+\-αβγδ]*|[pP]\d{2,3}|CD\d+[A-Za-z+\-]*|IL-\d+|TNF-[A-Za-zαβγ]+|IFN-[A-Za-zαβγ]+|TGF-[A-Za-zαβγ]+|Ig[GAMED]|mRNA|tRNA|rRNA|cDNA|siRNA|miRNA|CRISPR|Cas\d+|[A-Z]{2,8}\d*)$/;

const CITATION_OR_NUMERIC_NOISE_PATTERN =
  /^(?:et\s+al\.?|fig(?:ure)?\.?\s*\d+|table\s*\d+|eq(?:uation)?\.?\s*\d+|\d+(?:\.\d+)?(?:\s*[%°]|(?:\s*(?:mg|ml|mm|cm|nm|μm|kg|g|s|ms|min|hr|h)))?|\[\d+(?:[,\-–]\d+)*\]|\(\d{4}\))$/i;

function tokenizeWords(surface: string): string[] {
  return surface
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

export function formatScientificCategoryLabel(category: ScientificCandidateCategory): string {
  switch (category) {
    case 'domain-terminology':
      return 'Domain term';
    case 'clinical-procedure':
      return 'Clinical measure / procedure';
    case 'methods-or-statistics':
      return 'Method / statistical term';
    case 'abbreviation-or-symbol':
      return 'Abbreviation / symbol';
    case 'academic-phraseology':
      return 'Academic phrase';
    case 'study-local-label':
      return 'Study label';
    case 'nested-subterm':
      return 'Nested subterm';
    case 'low-priority-fragment-or-noise':
      return 'General / noise';
    case 'uncertain':
      return 'Uncertain';
  }
}

/**
 * Checks whether the candidate occurrence is adjacent to a parenthetical acronym
 * or expansion in the source text, e.g. "periodontal disease (PD)" or "PD (periodontal disease)".
 */
export function hasParentheticalAcronymContext(
  surface: string,
  contextSnippet?: string,
): boolean {
  if (!contextSnippet) return false;
  const escaped = surface.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const beforeParen = new RegExp(`${escaped}\\s*\\([A-Za-z0-9\\-αβγ+]{2,12}\\)`, 'i');
  const insideParen = new RegExp(`\\(\\s*${escaped}\\s*\\)`, 'i');
  return beforeParen.test(contextSnippet) || insideParen.test(contextSnippet);
}

/**
 * Assesses a single candidate or unique review group for scientific candidate quality
 * and review priority without discarding any extracted data.
 */
export function assessScientificCandidateQuality(params: {
  surface: string;
  normalizedSurface: string;
  language?: string;
  frequency: number;
  state: OccurrenceState;
  contextSnippet?: string;
  containingLongerTermSurface?: string;
}): ScientificCandidateAssessment {
  const surface = params.surface.trim();
  const words = tokenizeWords(surface);
  const wordCount = words.length;
  const signals: ScientificQualitySignal[] = [];

  const isTurkish =
    params.language === 'tr' || /[ğüşıöçĞÜŞİÖÇ]/.test(surface);
  const isMixed = params.language === 'mixed';
  const isFunctionWord = (wordLower: string): boolean => {
    if (isMixed) {
      return TURKISH_FUNCTION_WORDS.has(wordLower) || ENGLISH_FUNCTION_WORDS.has(wordLower);
    }
    return isTurkish ? TURKISH_FUNCTION_WORDS.has(wordLower) : ENGLISH_FUNCTION_WORDS.has(wordLower);
  };

  const isStudyLocalLabel = STUDY_LOCAL_LABEL_PATTERN.test(surface);
  // Note: simple hyphenated words alone are NOT treated as formulas (F03: "hyphen alone not formula")
  const hasScientificSymbol =
    GREEK_OR_SCIENTIFIC_SYMBOL_PATTERN.test(surface) ||
    (surface.includes('-') && /[0-9αβγδεζηθικλμνξοπρστυφχψωΔΩμ+]/.test(surface));
  const hasBiomedicalCode = !isStudyLocalLabel && words.some((w) => BIOMEDICAL_TOKEN_PATTERN.test(w));
  const isAllCapsAbbrev =
    !isStudyLocalLabel &&
    wordCount === 1 &&
    surface.length >= 2 &&
    surface.length <= 10 &&
    /^[A-Z0-9][A-Z0-9\-+/]*$/.test(surface) &&
    /[A-Z]/.test(surface);
  const hasParenContext = !isStudyLocalLabel && hasParentheticalAcronymContext(surface, params.contextSnippet);

  const isProtectedScientificForm =
    hasScientificSymbol || hasBiomedicalCode || isAllCapsAbbrev || hasParenContext;

  if (isStudyLocalLabel) {
    signals.push({
      code: 'study-local-cohort-label',
      direction: 'demote',
      label: 'Study-local label',
      explanation:
        'Generic study group, cohort, arm, or sample label (not reusable domain terminology even if repeated).',
    });
  }

  if (hasScientificSymbol || hasBiomedicalCode || isAllCapsAbbrev) {
    signals.push({
      code: 'scientific-symbol-or-formula',
      direction: 'positive',
      label: 'Scientific Symbol / Biomedical Designation',
      explanation:
        'Contains technical nomenclature, gene/protein receptor designation, Greek character, or uppercase scientific abbreviation.',
    });
  }

  if (hasParenContext) {
    signals.push({
      code: 'parenthetical-acronym-context',
      direction: 'positive',
      label: 'Acronym Definition Context',
      explanation:
        'Appears adjacent to or inside a parenthetical abbreviation definition in the source text.',
    });
  }

  const isClinicalProcedure =
    !isStudyLocalLabel && CLINICAL_PROCEDURE_PATTERNS.some((rx) => rx.test(surface));
  if (isClinicalProcedure) {
    signals.push({
      code: 'clinical-procedure-pattern',
      direction: 'positive',
      label: 'Clinical measure / procedure',
      explanation:
        'Matches clinical assessment, diagnostic measurement, or experimental procedure terminology.',
    });
  }

  const isMethodsStats =
    !isStudyLocalLabel && METHODS_STATISTICS_PATTERNS.some((rx) => rx.test(surface));
  if (isMethodsStats) {
    signals.push({
      code: 'methods-statistics-pattern',
      direction: 'positive',
      label: 'Method / statistical term',
      explanation:
        'Matches statistical hypothesis test, analytical model, or study design methodology.',
    });
  }

  const hasTechnicalAffix =
    !isStudyLocalLabel && words.some((w) => w.length >= 5 && SCIENTIFIC_AFFIX_PATTERN.test(w));
  if (hasTechnicalAffix) {
    signals.push({
      code: 'technical-morphology-affix',
      direction: 'positive',
      label: 'Scientific Morphological Affix',
      explanation:
        'Contains domain-characteristic scientific or clinical derivation morphology.',
    });
  }

  if (!isStudyLocalLabel && wordCount >= 2 && wordCount <= 4) {
    signals.push({
      code: 'multi-word-nominal-compound',
      direction: 'positive',
      label: `Multi-Word Term (${wordCount} tokens)`,
      explanation:
        'Multi-word technical nominal phrases often capture specific domain concepts.',
    });
  } else if (!isStudyLocalLabel && wordCount >= 5) {
    signals.push({
      code: 'long-scientific-term',
      direction: 'positive',
      label: `Extended Technical Term (${wordCount} tokens)`,
      explanation:
        'Preserves extended multi-word scientific expression (>4 tokens) within grammar bounds.',
    });
  }

  if (!isStudyLocalLabel && params.frequency >= 2) {
    signals.push({
      code: 'repeated-document-salience',
      direction: 'positive',
      label: `Repeated (${params.frequency} occurrences)`,
      explanation: `Recurs ${params.frequency} times in the analyzed document.`,
    });
  }

  if (params.state === 'known-form' || params.state === 'ambiguous') {
    signals.push({
      code: 'known-lexicon-link',
      direction: 'positive',
      label:
        params.state === 'known-form'
          ? 'Matches Active Lexicon Concept'
          : 'Ambiguous Lexicon Match',
      explanation:
        'Corresponds to an existing concept or expression registered in the Lexicon.',
    });
  }

  const isAcademicPhrase = ACADEMIC_PHRASE_PATTERNS.some((rx) => rx.test(surface));
  if (isAcademicPhrase) {
    signals.push({
      code: 'academic-discourse-phrase',
      direction: 'neutral',
      label: 'Academic Phraseology Candidate',
      explanation:
        'Matches recurring scholarly discourse phrasing suitable for the Academic Phrasebank rather than a core domain concept.',
    });
  }

  const isCitationNoise = CITATION_OR_NUMERIC_NOISE_PATTERN.test(surface);
  if (isCitationNoise) {
    signals.push({
      code: 'citation-or-numeric-noise',
      direction: 'demote',
      label: 'Citation / Numeric Measurement Artifact',
      explanation:
        'Resembles an inline citation marker, figure/table reference, or standalone measurement value.',
    });
  }

  const firstWordLower = (words[0] ?? '').toLowerCase();
  const lastWordLower = (words[words.length - 1] ?? '').toLowerCase();
  const hasBoundaryFunctionWord =
    !isProtectedScientificForm &&
    (isFunctionWord(firstWordLower) || isFunctionWord(lastWordLower));

  if (hasBoundaryFunctionWord) {
    signals.push({
      code: 'function-word-boundary-fragment',
      direction: 'demote',
      label: 'Function-Word Boundary Fragment',
      explanation:
        'Begins or ends with a grammatical function word or stopword boundary.',
    });
  }

  const isShortUnconfirmed =
    !isProtectedScientificForm &&
    wordCount === 1 &&
    surface.length <= 3 &&
    params.state === 'new-candidate';

  if (isShortUnconfirmed) {
    signals.push({
      code: 'short-unconfirmed-fragment',
      direction: 'demote',
      label: 'Short Unconfirmed Token',
      explanation:
        'Very short single token without scientific symbol markers or lexicon match.',
    });
  }

  if (params.containingLongerTermSurface) {
    signals.push({
      code: 'nested-inside-longer-term',
      direction: 'neutral',
      label: `Nested Subterm of "${params.containingLongerTermSurface}"`,
      explanation: `Also occurs as a constituent subterm inside "${params.containingLongerTermSurface}". Preserved for independent concept curation.`,
    });
  }

  const isGenericStandaloneWord =
    !isProtectedScientificForm &&
    wordCount === 1 &&
    GENERIC_NON_TERMINOLOGY_WORDS.has(firstWordLower);

  const nonGenericContentWords = words.filter(
    (w) =>
      !GENERIC_NON_TERMINOLOGY_WORDS.has(w.toLowerCase()) &&
      !isFunctionWord(w.toLowerCase()),
  );
  const hasNonGenericContentWord = nonGenericContentWords.length > 0;

  const isVerboseClauseFragment =
    wordCount >= 5 && CLAUSE_FRAGMENT_VERB_PATTERN.test(surface);

  const isCleanMultiWordCompound =
    !isStudyLocalLabel &&
    !hasBoundaryFunctionWord &&
    !isVerboseClauseFragment &&
    hasNonGenericContentWord &&
    params.frequency >= 2 &&
    wordCount >= 2 &&
    wordCount <= 8;

  // FC02: Protect rare (frequency === 1) long multi-word scientific terms (3..8 tokens)
  // when composed of substantive non-generic content words with actual scientific morphology evidence
  const isRareLongScientificTerm =
    !isStudyLocalLabel &&
    !hasBoundaryFunctionWord &&
    !isVerboseClauseFragment &&
    !isCitationNoise &&
    !isAcademicPhrase &&
    wordCount >= 3 &&
    wordCount <= 8 &&
    nonGenericContentWords.length >= Math.min(3, wordCount) &&
    nonGenericContentWords.some((w) => SCIENTIFIC_AFFIX_PATTERN.test(w));

  const hasPositiveScientificEvidence =
    isProtectedScientificForm ||
    isClinicalProcedure ||
    isMethodsStats ||
    hasTechnicalAffix ||
    isCleanMultiWordCompound ||
    isRareLongScientificTerm ||
    params.state === 'known-form' ||
    params.state === 'ambiguous';

  // H07 & FC02: Default to 'uncertain' when no positive scientific evidence exists (never blanket 'domain-terminology')
  let category: ScientificCandidateCategory = 'uncertain';
  if (isStudyLocalLabel) {
    category = 'study-local-label';
  } else if (
    isCitationNoise ||
    hasBoundaryFunctionWord ||
    isShortUnconfirmed ||
    isVerboseClauseFragment ||
    isGenericStandaloneWord
  ) {
    category = 'low-priority-fragment-or-noise';
  } else if (isAcademicPhrase) {
    category = 'academic-phraseology';
  } else if (isMethodsStats) {
    category = 'methods-or-statistics';
  } else if (isClinicalProcedure) {
    category = 'clinical-procedure';
  } else if (
    wordCount === 1 &&
    (isAllCapsAbbrev || hasBiomedicalCode || hasScientificSymbol)
  ) {
    category = 'abbreviation-or-symbol';
  } else if (
    params.containingLongerTermSurface &&
    params.frequency <= 1 &&
    params.state === 'new-candidate' &&
    !hasTechnicalAffix &&
    !isProtectedScientificForm &&
    !isRareLongScientificTerm
  ) {
    category = 'nested-subterm';
  } else if (
    hasTechnicalAffix ||
    isCleanMultiWordCompound ||
    isRareLongScientificTerm ||
    isProtectedScientificForm ||
    params.state === 'known-form' ||
    params.state === 'ambiguous'
  ) {
    category = 'domain-terminology';
  } else {
    category = 'uncertain';
  }

  // H07 & FC02: Repetition alone does NOT promote generic/uncertain single words into high-priority domain terms
  let priorityTier: ScientificPriorityTier = 'standard-priority';
  if (
    category === 'low-priority-fragment-or-noise' ||
    category === 'study-local-label'
  ) {
    priorityTier = 'low-priority-review';
  } else if (
    isProtectedScientificForm ||
    isClinicalProcedure ||
    isMethodsStats ||
    (hasTechnicalAffix && !isGenericStandaloneWord) ||
    isCleanMultiWordCompound ||
    isRareLongScientificTerm ||
    params.state === 'known-form' ||
    params.state === 'ambiguous' ||
    (params.frequency >= 2 && hasPositiveScientificEvidence && !isGenericStandaloneWord)
  ) {
    priorityTier = 'high-priority';
  }

  const isEligibleForTopNRecommendation =
    category !== 'low-priority-fragment-or-noise' &&
    category !== 'study-local-label' &&
    priorityTier !== 'low-priority-review';

  const summaryExplanation =
    signals.map((s) => s.label).join(' · ') ||
    (category === 'uncertain'
      ? 'Unconfirmed candidate — no positive scientific or lexical signal yet'
      : 'Standard deterministic extraction candidate');

  return {
    category,
    categoryLabel: formatScientificCategoryLabel(category),
    priorityTier,
    isProtectedScientificForm,
    isEligibleForTopNRecommendation,
    isNestedSubtermOf: params.containingLongerTermSurface,
    signals,
    summaryExplanation,
  };
}

/**
 * Evaluates a list of unique ReviewGroups and computes nested-subterm links
 * without hiding or dropping any group.
 * H14 optimization: uses a token-inverted index over multi-word groups instead of O(N^2) scanning.
 */
export function assessReviewGroupsScientificQuality(
  groups: readonly ReviewGroup[],
  sourceText = '',
  sourceLanguage?: 'en' | 'tr' | 'mixed',
): Map<string, ScientificCandidateAssessment> {
  const result = new Map<string, ScientificCandidateAssessment>();

  // Build inverted index from each lowercase token -> multi-word container groups
  const containersByToken = new Map<string, Array<{ key: string; norm: string; display: string }>>();
  for (const g of groups) {
    const norm = g.normalizedSurface.toLowerCase();
    const parts = norm.split(/\s+/);
    if (parts.length < 2) continue;
    const entry = { key: g.key, norm, display: g.displaySurface };
    const seenTokens = new Set<string>();
    for (const part of parts) {
      if (!part || seenTokens.has(part)) continue;
      seenTokens.add(part);
      let list = containersByToken.get(part);
      if (!list) {
        list = [];
        containersByToken.set(part, list);
      }
      list.push(entry);
    }
  }

  for (const group of groups) {
    const norm = group.normalizedSurface.toLowerCase();
    let containingLongerTermSurface: string | undefined;

    const primaryContainer =
      group.primaryRankedCandidate?.features.nestedContainerSurfaces?.[0];
    if (primaryContainer) {
      containingLongerTermSurface = primaryContainer;
    } else {
      const firstToken = norm.split(/\s+/)[0];
      const candidates = firstToken ? containersByToken.get(firstToken) : undefined;
      if (candidates) {
        for (const longer of candidates) {
          if (longer.key === group.key) continue;
          if (
            longer.norm.length > norm.length &&
            (longer.norm.startsWith(`${norm} `) ||
              longer.norm.endsWith(` ${norm}`) ||
              longer.norm.includes(` ${norm} `))
          ) {
            containingLongerTermSurface = longer.display;
            break;
          }
        }
      }
    }

    const start = Math.max(0, group.firstStart - 48);
    const end = Math.min(sourceText.length, group.firstEnd + 48);
    const contextSnippet = sourceText ? sourceText.slice(start, end) : undefined;
    const primaryState: OccurrenceState = group.states[0] ?? 'new-candidate';

    const assessment = assessScientificCandidateQuality({
      surface: group.displaySurface,
      normalizedSurface: group.normalizedSurface,
      language: sourceLanguage,
      frequency: group.occurrenceCount,
      state: primaryState,
      contextSnippet,
      containingLongerTermSurface,
    });

    result.set(group.key, assessment);
  }

  return result;
}

/**
 * Evaluates raw occurrences for Raw Occurrences mode.
 */
export function assessOccurrencesScientificQuality(
  occurrences: readonly Occurrence[],
  rankedByOccId: ReadonlyMap<string, RankedCandidate>,
  sourceText = '',
  sourceLanguage?: 'en' | 'tr' | 'mixed',
): Map<string, ScientificCandidateAssessment> {
  const result = new Map<string, ScientificCandidateAssessment>();

  for (const occ of occurrences) {
    const ranked = rankedByOccId.get(occ.id);
    const start = Math.max(0, occ.start - 48);
    const end = Math.min(sourceText.length, occ.end + 48);
    const snippet = sourceText ? sourceText.slice(start, end) : undefined;

    result.set(
      occ.id,
      assessScientificCandidateQuality({
        surface: occ.surface,
        normalizedSurface: occ.surface.toLowerCase(),
        language: sourceLanguage,
        frequency: ranked?.features.frequency ?? 1,
        state: occ.state,
        contextSnippet: snippet,
        containingLongerTermSurface: ranked?.features.nestedContainerSurfaces?.[0],
      }),
    );
  }

  return result;
}

export function matchesScientificQualityFilter(
  assessment: ScientificCandidateAssessment | undefined,
  filterMode: ScientificQualityFilterMode,
): boolean {
  if (!assessment || filterMode === 'all') return true;
  if (filterMode === 'prioritized-scientific' || filterMode === 'hide-low-priority-noise') {
    return assessment.priorityTier !== 'low-priority-review';
  }
  if (filterMode === 'scientific-and-symbols-only') {
    return (
      assessment.category === 'domain-terminology' ||
      assessment.category === 'clinical-procedure' ||
      assessment.category === 'methods-or-statistics' ||
      assessment.category === 'abbreviation-or-symbol'
    );
  }
  if (filterMode === 'academic-phrases-only') {
    return assessment.category === 'academic-phraseology';
  }
  if (filterMode === 'low-priority-noise-only') {
    return (
      assessment.category === 'low-priority-fragment-or-noise' ||
      assessment.category === 'study-local-label'
    );
  }
  return assessment.category === filterMode;
}

export function comparePriorityTierOrder(
  a: ScientificCandidateAssessment | undefined,
  b: ScientificCandidateAssessment | undefined,
): number {
  const rank = (tier?: ScientificPriorityTier): number => {
    if (tier === 'high-priority') return 0;
    if (tier === 'standard-priority') return 1;
    return 2;
  };
  return rank(a?.priorityTier) - rank(b?.priorityTier);
}

export function sortReviewGroupsByScientificPriority(
  groups: readonly ReviewGroup[],
  qualityByGroupKey: ReadonlyMap<string, ScientificCandidateAssessment>,
): ReviewGroup[] {
  return [...groups].sort((a, b) => {
    const qA = qualityByGroupKey.get(a.key);
    const qB = qualityByGroupKey.get(b.key);
    const tierDiff = comparePriorityTierOrder(qA, qB);
    if (tierDiff !== 0) return tierDiff;
    if (b.occurrenceCount !== a.occurrenceCount) return b.occurrenceCount - a.occurrenceCount;
    if (a.firstStart !== b.firstStart) return a.firstStart - b.firstStart;
    return compareCodeUnits(a.key, b.key);
  });
}

export function sortOccurrencesByScientificPriority(
  occurrences: readonly Occurrence[],
  qualityByOccId: ReadonlyMap<string, ScientificCandidateAssessment>,
): Occurrence[] {
  return [...occurrences].sort((a, b) => {
    const qA = qualityByOccId.get(a.id);
    const qB = qualityByOccId.get(b.id);
    const tierDiff = comparePriorityTierOrder(qA, qB);
    if (tierDiff !== 0) return tierDiff;
    return compareOccurrences(a, b);
  });
}

/**
 * OP02b (F03): Computes the Top-N recommended group keys AFTER full selected-scope
 * analysis and deterministic ranking. Never truncates raw occurrences or excludes
 * groups from manual/raw inspection.
 */
export function selectTopNRecommendedReviewGroups(
  allGroups: readonly ReviewGroup[],
  qualityByGroupKey: ReadonlyMap<string, ScientificCandidateAssessment>,
  topN: TopNRecommendationLimit,
): {
  readonly recommendedGroups: readonly ReviewGroup[];
  readonly recommendedGroupKeys: ReadonlySet<string>;
  readonly eligibleCount: number;
  readonly totalEvaluatedGroups: number;
} {
  const prioritized = sortReviewGroupsByScientificPriority(allGroups, qualityByGroupKey);
  const eligible = prioritized.filter((group) => {
    const q = qualityByGroupKey.get(group.key);
    return q ? q.isEligibleForTopNRecommendation : true;
  });

  const sliced =
    topN === 'all' ? eligible : eligible.slice(0, Math.max(0, topN));

  return {
    recommendedGroups: sliced,
    recommendedGroupKeys: new Set(sliced.map((g) => g.key)),
    eligibleCount: eligible.length,
    totalEvaluatedGroups: allGroups.length,
  };
}

export interface SyntheticCandidateBenchmarkItem {
  readonly surface: string;
  readonly frequency: number;
  readonly language?: 'en' | 'tr' | 'mixed';
  readonly contextSnippet?: string;
  /** True if the item is a genuine scientific term/procedure/method/symbol that should be prioritized in Top-K. */
  readonly isRelevantScientificTerm: boolean;
}

export interface SyntheticCandidateBenchmarkReport {
  readonly totalCorpusItems: number;
  readonly totalRelevantItems: number;
  readonly kValues: readonly number[];
  readonly metricsByK: Readonly<
    Record<
      number,
      {
        readonly k: number;
        readonly truePositivesInTopK: number;
        readonly precisionAtK: number;
        readonly recallAtK: number;
      }
    >
  >;
  readonly g5ScientificQualificationEstablished: false;
  readonly nonG5Disclosure: string;
}

/**
 * FC02: Evaluates descriptive `precision@K` and `recall@K` on a synthetic labelled
 * biomedical/periodontology/bilingual corpus. Explicitly discloses that synthetic
 * benchmark metrics are descriptive engineering diagnostics and do NOT establish G5
 * scientific accuracy qualification.
 */
export function evaluateSyntheticCandidateQualityBenchmark(
  corpus: readonly SyntheticCandidateBenchmarkItem[],
  kValues: readonly number[] = [5, 10, 15],
): SyntheticCandidateBenchmarkReport {
  const evaluated = corpus.map((item, idx) => {
    const assessment = assessScientificCandidateQuality({
      surface: item.surface,
      normalizedSurface: item.surface.toLowerCase(),
      language: item.language,
      frequency: item.frequency,
      state: 'new-candidate',
      contextSnippet: item.contextSnippet,
    });
    return {
      idx,
      item,
      assessment,
    };
  });

  evaluated.sort((a, b) => {
    const tierDiff = comparePriorityTierOrder(a.assessment, b.assessment);
    if (tierDiff !== 0) return tierDiff;
    if (b.item.frequency !== a.item.frequency) return b.item.frequency - a.item.frequency;
    return a.idx - b.idx;
  });

  const totalRelevantItems = corpus.filter((c) => c.isRelevantScientificTerm).length;
  const metricsByK: Record<
    number,
    {
      readonly k: number;
      readonly truePositivesInTopK: number;
      readonly precisionAtK: number;
      readonly recallAtK: number;
    }
  > = {};

  for (const k of kValues) {
    const effectiveK = Math.max(1, Math.min(k, evaluated.length));
    const slice = evaluated.slice(0, effectiveK);
    const tp = slice.filter(
      (entry) =>
        entry.item.isRelevantScientificTerm &&
        entry.assessment.isEligibleForTopNRecommendation,
    ).length;
    metricsByK[k] = {
      k,
      truePositivesInTopK: tp,
      precisionAtK: Number((tp / effectiveK).toFixed(4)),
      recallAtK: totalRelevantItems > 0 ? Number((tp / totalRelevantItems).toFixed(4)) : 0,
    };
  }

  return {
    totalCorpusItems: corpus.length,
    totalRelevantItems,
    kValues,
    metricsByK,
    g5ScientificQualificationEstablished: false,
    nonG5Disclosure:
      'Descriptive synthetic corpus benchmark only (non-G5). G5 scientific accuracy qualification remains NOT ESTABLISHED.',
  };
}
