import { compareOccurrences } from '../domain/extraction';
import type { RankedCandidate } from '../domain/ranking';
import { compareCodeUnits, type Occurrence } from '../domain/schema';
import type { ReviewGroup } from './review-groups';

export type OccurrenceState = Occurrence['state'];

/**
 * PR10 — Scientific Candidate Quality & Prioritization
 *
 * Reversible, explanation-based priority and quality projection above the
 * preserved S1/S2 deterministic extraction and ranking baseline.
 *
 * Key Guarantees:
 * - Never drops raw extracted occurrences or alters UTF-16 source spans.
 * - Never invents a numerical "scientific accuracy score".
 * - Protects short biomedical/scientific forms (e.g., p53, IL-6, CD4+, TNF-α),
 *   Greek/chemical/formula symbols, parenthetical acronym definitions,
 *   meaningful nested subterms, and legitimate long multi-word terms.
 * - Provides transparent, inspectable human-readable signal explanations.
 */

export type ScientificCandidateCategory =
  | 'domain-terminology'
  | 'abbreviation-or-symbol'
  | 'academic-phraseology'
  | 'nested-subterm'
  | 'low-priority-fragment-or-noise';

export type ScientificPriorityTier =
  | 'high-priority'
  | 'standard-priority'
  | 'low-priority-review';

export type ScientificQualitySignalCode =
  | 'scientific-symbol-or-formula'
  | 'parenthetical-acronym-context'
  | 'technical-morphology-affix'
  | 'multi-word-nominal-compound'
  | 'long-scientific-term'
  | 'repeated-document-salience'
  | 'known-lexicon-link'
  | 'nested-inside-longer-term'
  | 'academic-discourse-phrase'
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
  readonly priorityTier: ScientificPriorityTier;
  readonly isProtectedScientificForm: boolean;
  readonly isNestedSubtermOf?: string;
  readonly signals: readonly ScientificQualitySignal[];
  readonly summaryExplanation: string;
}

export type ScientificQualityFilterMode =
  | 'all'
  | 'prioritized-scientific'
  | 'domain-terminology'
  | 'abbreviation-or-symbol'
  | 'academic-phraseology'
  | 'nested-subterm'
  | 'low-priority-fragment-or-noise';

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

const SCIENTIFIC_AFFIX_PATTERN =
  /(?:itis|osis|oma|pathy|algia|ectomy|otomy|ostomy|plasty|scopy|graphy|metry|logy|lysis|genesis|poiesis|trophic|philic|phobic|ergic|ase|ine|ide|ate|ium|cyte|blast|clast|kine|ceptor|statin|mab|nib|vir|cillin|mycin|cycline|ation|ition|ment|ance|ence|ity|ism)$/i;

const GREEK_OR_SCIENTIFIC_SYMBOL_PATTERN =
  /[\u0370-\u03FF\u2070-\u209F\u2100-\u214F\u2200-\u22FF+\-αβγδεζηθικλμνξοπρστυφχψωΔΩμ]/;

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
  const functionWords = isTurkish ? TURKISH_FUNCTION_WORDS : ENGLISH_FUNCTION_WORDS;

  const hasScientificSymbol = GREEK_OR_SCIENTIFIC_SYMBOL_PATTERN.test(surface);
  const hasBiomedicalCode = words.some((w) => BIOMEDICAL_TOKEN_PATTERN.test(w));
  const isAllCapsAbbrev =
    wordCount === 1 &&
    surface.length >= 2 &&
    surface.length <= 10 &&
    /^[A-Z0-9][A-Z0-9\-+/]*$/.test(surface) &&
    /[A-Z]/.test(surface);
  const hasParenContext = hasParentheticalAcronymContext(surface, params.contextSnippet);

  const isProtectedScientificForm =
    hasScientificSymbol || hasBiomedicalCode || isAllCapsAbbrev || hasParenContext;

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

  const hasTechnicalAffix = words.some((w) => w.length >= 5 && SCIENTIFIC_AFFIX_PATTERN.test(w));
  if (hasTechnicalAffix) {
    signals.push({
      code: 'technical-morphology-affix',
      direction: 'positive',
      label: 'Scientific Morphological Affix',
      explanation:
        'Contains domain-characteristic scientific or clinical derivation morphology.',
    });
  }

  if (wordCount >= 2 && wordCount <= 4) {
    signals.push({
      code: 'multi-word-nominal-compound',
      direction: 'positive',
      label: `Multi-Word Term (${wordCount} tokens)`,
      explanation:
        'Multi-word technical nominal phrases often capture specific domain concepts.',
    });
  } else if (wordCount >= 5) {
    signals.push({
      code: 'long-scientific-term',
      direction: 'positive',
      label: `Extended Technical Term (${wordCount} tokens)`,
      explanation:
        'Preserves extended multi-word scientific expression (>4 tokens) within grammar bounds.',
    });
  }

  if (params.frequency >= 2) {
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
    (functionWords.has(firstWordLower) || functionWords.has(lastWordLower));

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

  let category: ScientificCandidateCategory = 'domain-terminology';
  if (isCitationNoise || hasBoundaryFunctionWord || isShortUnconfirmed) {
    category = 'low-priority-fragment-or-noise';
  } else if (isAcademicPhrase) {
    category = 'academic-phraseology';
  } else if (
    wordCount === 1 &&
    (isAllCapsAbbrev || hasBiomedicalCode || hasScientificSymbol)
  ) {
    category = 'abbreviation-or-symbol';
  } else if (
    params.containingLongerTermSurface &&
    params.frequency <= 1 &&
    params.state === 'new-candidate'
  ) {
    category = 'nested-subterm';
  }

  let priorityTier: ScientificPriorityTier = 'standard-priority';
  if (category === 'low-priority-fragment-or-noise') {
    priorityTier = 'low-priority-review';
  } else if (
    isProtectedScientificForm ||
    hasTechnicalAffix ||
    params.frequency >= 2 ||
    (wordCount >= 2 && wordCount <= 6 && !hasBoundaryFunctionWord) ||
    params.state === 'known-form' ||
    params.state === 'ambiguous'
  ) {
    priorityTier = 'high-priority';
  }

  const summaryExplanation =
    signals.map((s) => s.label).join(' · ') || 'Standard deterministic extraction candidate';

  return {
    category,
    priorityTier,
    isProtectedScientificForm,
    isNestedSubtermOf: params.containingLongerTermSurface,
    signals,
    summaryExplanation,
  };
}

/**
 * Evaluates a list of unique ReviewGroups and computes nested-subterm links
 * without hiding or dropping any group.
 */
export function assessReviewGroupsScientificQuality(
  groups: readonly ReviewGroup[],
  sourceText = '',
): Map<string, ScientificCandidateAssessment> {
  const result = new Map<string, ScientificCandidateAssessment>();

  const multiWordGroups = groups.filter(
    (g) => g.displaySurface.trim().split(/\s+/).length >= 2,
  );

  for (const group of groups) {
    const norm = group.normalizedSurface.toLowerCase();
    let containingLongerTermSurface: string | undefined;

    const primaryContainer =
      group.primaryRankedCandidate?.features.nestedContainerSurfaces?.[0];
    if (primaryContainer) {
      containingLongerTermSurface = primaryContainer;
    } else {
      for (const longer of multiWordGroups) {
        if (longer.key === group.key) continue;
        const longerNorm = longer.normalizedSurface.toLowerCase();
        if (
          longerNorm.length > norm.length &&
          (longerNorm.startsWith(`${norm} `) ||
            longerNorm.endsWith(` ${norm}`) ||
            longerNorm.includes(` ${norm} `))
        ) {
          containingLongerTermSurface = longer.displaySurface;
          break;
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
  if (filterMode === 'prioritized-scientific') {
    return assessment.priorityTier !== 'low-priority-review';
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
