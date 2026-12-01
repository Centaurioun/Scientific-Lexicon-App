import { deepFreeze } from '@/domain/changes';
import type {
  AcademicRegister,
  ImradSection,
  PhraseEditorialWorkspaceSnapshot,
  PhraseKind,
  PhraseRecord,
  PhraseVariantRecord,
  RhetoricalFunction,
  VariantRole,
} from '@/domain/phrasebank';
import { compareCodeUnits, languageMatchesFilter } from '@/domain/schema';

export type PhraseSearchLanguageFilter = 'all' | 'en' | 'tr' | 'shared';
export type PhraseSearchSortMode = 'alphabetical' | 'section' | 'function';

export interface PhraseSearchFilters {
  readonly query?: string;
  readonly advisoryFoldedSearch?: boolean;
  readonly language?: PhraseSearchLanguageFilter;
  readonly kind?: 'all' | PhraseKind;
  readonly rhetoricalFunction?: 'all' | RhetoricalFunction;
  readonly section?: 'all' | ImradSection;
  readonly register?: 'all' | AcademicRegister;
  readonly variantRole?: 'all' | VariantRole;
  readonly includeArchived?: boolean;
  readonly sort?: PhraseSearchSortMode;
}

export interface PhraseSearchEntry {
  readonly phrase: PhraseRecord;
  readonly variants: readonly PhraseVariantRecord[];
  readonly primaryText: string;
}

export interface PhraseSearchResult {
  readonly matchMode: 'exact' | 'advisory-case-folded';
  readonly totalMatches: number;
  readonly items: readonly PhraseSearchEntry[];
}

function compareVariantOrder(a: PhraseVariantRecord, b: PhraseVariantRecord): number {
  const roleWeight = (r: VariantRole) => (r === 'preferred' ? 0 : r === 'alternative' ? 1 : 2);
  const byRole = roleWeight(a.role) - roleWeight(b.role);
  if (byRole !== 0) return byRole;
  const byText = compareCodeUnits(a.text, b.text);
  if (byText !== 0) return byText;
  return compareCodeUnits(a.id, b.id);
}

/**
 * Local exact indexed search and multi-facet filtering over Phrasebank entries (WP05 P4).
 * Default search is exact UTF-16 case/Unicode-sensitive (`p53` != `P53`, `İ` != `I` != `ı`).
 * Optional `advisoryFoldedSearch` uses lowercase ASCII/Unicode comparison for display lookup ONLY
 * without ever mutating or merging stored variants.
 */
export function searchPhrasebank(
  snapshot: PhraseEditorialWorkspaceSnapshot,
  filters: PhraseSearchFilters = {},
): PhraseSearchResult {
  const query = filters.query ?? '';
  const matchMode: 'exact' | 'advisory-case-folded' = filters.advisoryFoldedSearch
    ? 'advisory-case-folded'
    : 'exact';
  const foldedQuery = matchMode === 'advisory-case-folded' ? query.toLowerCase() : query;

  const variantsByPhrase = new Map<string, PhraseVariantRecord[]>();
  for (const variant of snapshot.variants) {
    const list = variantsByPhrase.get(variant.phraseId) ?? [];
    list.push(variant);
    variantsByPhrase.set(variant.phraseId, list);
  }

  const languageFilter = filters.language ?? 'all';
  const kindFilter = filters.kind ?? 'all';
  const functionFilter = filters.rhetoricalFunction ?? 'all';
  const sectionFilter = filters.section ?? 'all';
  const registerFilter = filters.register ?? 'all';
  const roleFilter = filters.variantRole ?? 'all';
  const includeArchived = filters.includeArchived ?? false;
  const sortMode = filters.sort ?? 'alphabetical';

  const matchesText = (haystack: string): boolean => {
    if (query.length === 0) return true;
    if (matchMode === 'exact') {
      return haystack.includes(query);
    }
    return haystack.toLowerCase().includes(foldedQuery);
  };

  const entries: PhraseSearchEntry[] = [];

  for (const phrase of snapshot.phrases) {
    if (!includeArchived && phrase.archived) continue;
    if (kindFilter !== 'all' && phrase.kind !== kindFilter) continue;
    if (functionFilter !== 'all' && phrase.rhetoricalFunction !== functionFilter) continue;
    if (sectionFilter !== 'all' && phrase.section !== sectionFilter) continue;
    if (registerFilter !== 'all' && phrase.register !== registerFilter) continue;

    const allPhraseVariants = [...(variantsByPhrase.get(phrase.id) ?? [])].sort(
      compareVariantOrder,
    );
    if (allPhraseVariants.length === 0) continue;

    const matchingFacetVariants = allPhraseVariants.filter((v) => {
      if (languageFilter !== 'all' && !languageMatchesFilter(v.language, languageFilter)) {
        return false;
      }
      if (roleFilter !== 'all' && v.role !== roleFilter) {
        return false;
      }
      return true;
    });

    if (matchingFacetVariants.length === 0) continue;

    if (query.length > 0) {
      const hitInVariant = matchingFacetVariants.some(
        (v) => matchesText(v.text) || (v.usageNote ? matchesText(v.usageNote) : false),
      );
      const hitInPhraseMeta =
        matchesText(phrase.id) ||
        (phrase.grammaticalPattern ? matchesText(phrase.grammaticalPattern) : false) ||
        (phrase.usageRestrictions ? matchesText(phrase.usageRestrictions) : false) ||
        (phrase.equivalenceNote ? matchesText(phrase.equivalenceNote) : false);

      if (!hitInVariant && !hitInPhraseMeta) continue;
    }

    entries.push({
      phrase,
      variants: allPhraseVariants,
      primaryText: allPhraseVariants[0].text,
    });
  }

  entries.sort((a, b) => {
    if (sortMode === 'section') {
      const bySec = compareCodeUnits(a.phrase.section, b.phrase.section);
      if (bySec !== 0) return bySec;
    } else if (sortMode === 'function') {
      const byFn = compareCodeUnits(a.phrase.rhetoricalFunction, b.phrase.rhetoricalFunction);
      if (byFn !== 0) return byFn;
    }
    const byText = compareCodeUnits(a.primaryText, b.primaryText);
    if (byText !== 0) return byText;
    return compareCodeUnits(a.phrase.id, b.phrase.id);
  });

  return deepFreeze({
    matchMode,
    totalMatches: entries.length,
    items: entries,
  });
}

// --- Bounded Local 2–5 Token N-Gram Phrase Candidate Demo (WP05 P4) ---

export const NGRAM_DEMO_LIMITS = Object.freeze({
  maxInputChars: 50_000,
  minN: 2,
  maxN: 5,
  maxCandidates: 200,
});

export interface NgramSpanOccurrence {
  readonly start: number;
  readonly end: number;
  readonly section: ImradSection;
}

export interface LocalNgramCandidate {
  readonly surface: string;
  readonly tokenCount: number;
  readonly frequency: number;
  readonly sections: readonly ImradSection[];
  readonly spans: readonly NgramSpanOccurrence[];
  readonly nestedInsideLonger: boolean;
  readonly descriptiveFrequencyOnly: true;
}

export interface LocalNgramExtractionResult {
  readonly inputCharCount: number;
  readonly sentenceCount: number;
  readonly candidates: readonly LocalNgramCandidate[];
  readonly truncated: boolean;
  readonly descriptiveFrequencyOnly: true;
  readonly disclosure: string;
}

const PRESERVED_ABBREVIATIONS = new Set([
  'et al.',
  'al.',
  'e.g.',
  'i.e.',
  'vs.',
  'fig.',
  'Fig.',
  'dr.',
  'Dr.',
  'ark.',
]);

const SECTION_HEADING_MAP: Readonly<Record<string, ImradSection>> = {
  abstract: 'abstract',
  introduction: 'introduction',
  methods: 'methods',
  materials: 'methods',
  results: 'results',
  discussion: 'discussion',
  conclusion: 'conclusion',
  conclusions: 'conclusion',
};

function detectSectionHeading(line: string): ImradSection | null {
  const cleaned = line
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/:$/, '')
    .toLowerCase();
  return SECTION_HEADING_MAP[cleaned] ?? null;
}

interface PositionedToken {
  readonly text: string;
  readonly start: number;
  readonly end: number;
  readonly endsSentence: boolean;
}

function tokenizeLineWithExactSpans(line: string, lineOffset: number): PositionedToken[] {
  const tokens: PositionedToken[] = [];
  const tokenRegex = /\S+/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(line)) !== null) {
    let raw = match[0];
    let start = lineOffset + match.index;
    let end = start + raw.length;

    // Trim leading non-word wrappers (quotes/parens) while preserving exact span
    while (raw.length > 0 && /^[("'[\u201c\u2018]/.test(raw)) {
      raw = raw.slice(1);
      start += 1;
    }

    let endsSentence = false;
    // Preserve trailing punctuation for known scientific abbreviations like "al." / "ark."
    if (raw.length > 0 && !PRESERVED_ABBREVIATIONS.has(raw)) {
      while (raw.length > 0 && /[)"'\u201d\u2019,;:!?]$/.test(raw)) {
        const last = raw[raw.length - 1];
        if (last === '!' || last === '?') endsSentence = true;
        raw = raw.slice(0, -1);
        end -= 1;
      }
      if (raw.endsWith('.') && !PRESERVED_ABBREVIATIONS.has(raw)) {
        endsSentence = true;
        raw = raw.slice(0, -1);
        end -= 1;
      }
    }

    if (raw.length > 0) {
      tokens.push({ text: raw, start, end, endsSentence });
    }
  }
  return tokens;
}

/**
 * Bounded local 2–5 token n-gram phrase candidate demonstration over project-authored
 * synthetic text. Respects section/sentence boundaries, preserves exact UTF-16 spans
 * and exact Unicode/case distinctions (`p53` vs `P53`, `İ` vs `I` vs `ı`), keeps
 * nested spans intact, and reports descriptive frequency ONLY (no statistical claim,
 * no automatic canonical promotion).
 */
export function extractBoundedLocalNgramCandidates(
  sourceText: string,
  options: {
    readonly minN?: number;
    readonly maxN?: number;
    readonly maxCandidates?: number;
  } = {},
): LocalNgramExtractionResult {
  if (typeof sourceText !== 'string') {
    throw new Error('Source text must be a string.');
  }
  if (sourceText.length > NGRAM_DEMO_LIMITS.maxInputChars) {
    throw new Error(
      `Bounded n-gram demo input (${sourceText.length} UTF-16 chars) exceeds maximum ${NGRAM_DEMO_LIMITS.maxInputChars} characters.`,
    );
  }

  const minN = Math.max(NGRAM_DEMO_LIMITS.minN, Math.min(NGRAM_DEMO_LIMITS.maxN, options.minN ?? 2));
  const maxN = Math.max(minN, Math.min(NGRAM_DEMO_LIMITS.maxN, options.maxN ?? 5));
  const maxCandidates = Math.max(
    1,
    Math.min(NGRAM_DEMO_LIMITS.maxCandidates, options.maxCandidates ?? NGRAM_DEMO_LIMITS.maxCandidates),
  );

  // Split lines while tracking exact UTF-16 offsets
  const sentences: Array<{ section: ImradSection; tokens: PositionedToken[] }> = [];
  let currentSection: ImradSection = 'general';
  let cursor = 0;

  while (cursor < sourceText.length) {
    const nlIndex = sourceText.indexOf('\n', cursor);
    const lineEnd = nlIndex === -1 ? sourceText.length : nlIndex;
    const rawLine = sourceText.slice(cursor, lineEnd);
    const trimmedLine = rawLine.trim();

    const headingSection = detectSectionHeading(trimmedLine);
    if (headingSection) {
      currentSection = headingSection;
    } else if (trimmedLine.length > 0) {
      const lineTokens = tokenizeLineWithExactSpans(rawLine, cursor);
      let currentSentence: PositionedToken[] = [];
      for (const tok of lineTokens) {
        currentSentence.push(tok);
        if (tok.endsSentence) {
          sentences.push({ section: currentSection, tokens: currentSentence });
          currentSentence = [];
        }
      }
      if (currentSentence.length > 0) {
        sentences.push({ section: currentSection, tokens: currentSentence });
      }
    }

    cursor = nlIndex === -1 ? sourceText.length : nlIndex + 1;
  }

  const candidateMap = new Map<
    string,
    {
      surface: string;
      tokenCount: number;
      spans: NgramSpanOccurrence[];
      sections: Set<ImradSection>;
    }
  >();

  for (const sentence of sentences) {
    const toks = sentence.tokens;
    for (let i = 0; i < toks.length; i += 1) {
      for (let n = minN; n <= maxN && i + n <= toks.length; n += 1) {
        const start = toks[i].start;
        const end = toks[i + n - 1].end;
        const surface = sourceText.slice(start, end);
        if (surface.trim().length === 0) continue;

        let entry = candidateMap.get(surface);
        if (!entry) {
          entry = {
            surface,
            tokenCount: n,
            spans: [],
            sections: new Set(),
          };
          candidateMap.set(surface, entry);
        }
        entry.spans.push({ start, end, section: sentence.section });
        entry.sections.add(sentence.section);
      }
    }
  }

  const allEntries = Array.from(candidateMap.values());
  const allTokenArrays = allEntries.map((e) => ({
    surface: e.surface,
    tokens: e.surface.split(/\s+/).filter(Boolean),
  }));

  const isStrictTokenSubsequence = (
    shortTokens: readonly string[],
    longTokens: readonly string[],
  ): boolean => {
    if (shortTokens.length === 0 || longTokens.length <= shortTokens.length) return false;
    const maxStart = longTokens.length - shortTokens.length;
    for (let i = 0; i <= maxStart; i += 1) {
      let match = true;
      for (let j = 0; j < shortTokens.length; j += 1) {
        if (longTokens[i + j] !== shortTokens[j]) {
          match = false;
          break;
        }
      }
      if (match) return true;
    }
    return false;
  };

  const sorted: LocalNgramCandidate[] = allEntries
    .map((entry): LocalNgramCandidate => {
      const entryTokens = entry.surface.split(/\s+/).filter(Boolean);
      const nestedInsideLonger = allTokenArrays.some(
        (other) =>
          other.tokens.length > entryTokens.length &&
          isStrictTokenSubsequence(entryTokens, other.tokens),
      );
      return {
        surface: entry.surface,
        tokenCount: entry.tokenCount,
        frequency: entry.spans.length,
        sections: Array.from(entry.sections).sort(compareCodeUnits),
        spans: entry.spans,
        nestedInsideLonger,
        descriptiveFrequencyOnly: true,
      };
    })
    .sort((a, b) => {
      if (b.frequency !== a.frequency) return b.frequency - a.frequency;
      if (b.tokenCount !== a.tokenCount) return b.tokenCount - a.tokenCount;
      return compareCodeUnits(a.surface, b.surface);
    });

  const truncated = sorted.length > maxCandidates;
  const candidates = truncated ? sorted.slice(0, maxCandidates) : sorted;

  return deepFreeze({
    inputCharCount: sourceText.length,
    sentenceCount: sentences.length,
    candidates,
    truncated,
    descriptiveFrequencyOnly: true,
    disclosure:
      'Bounded local 2–5 token n-gram demonstration over synthetic text. Frequencies are strictly descriptive counts within this local input (NOT statistical significance, NOT canonical terminology, and never auto-promoted).',
  });
}
