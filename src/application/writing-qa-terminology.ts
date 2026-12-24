import { parseMarkdownDocument } from '@/adapters/documents/markdown';
import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
  AhoCorasickRegisteredMatcher,
  compileIndex,
  executeCompiledSearch,
  type CompiledIndex,
} from '@/adapters/matching/registered-matcher';
import { analyzeEnglishAdvisoryInflections } from '@/application/english-advisory-morphology';
import {
  isSpanEligibleInDocument,
  TXT_PARSER_VERSION,
  validateParsedDocument,
  type ParsedDocument,
} from '@/domain/document-input';
import { checkScientificBoundary } from '@/domain/extraction';
import { OccurrenceLimitExceededError, OccurrenceLimitTracker } from '@/domain/processing-limits';
import {
  activeCanonicalExpressions,
  buildProtectedExpressionIdSet,
  compareCodeUnits,
  formatLanguageUse,
  languageMatchesFilter,
  type Expression,
  type LibrarySnapshot,
  type Occurrence,
  type VerificationAssertion,
} from '@/domain/schema';
import {
  compareQaFindings,
  parseQaFinding,
  WRITING_QA_LIMITS,
  type QaDocumentFormat,
  type QaFinding,
  type QaGlossaryEntry,
  type QaLanguage,
  type QaProtectedCoverage,
  type QaSectionScope,
  type QaSide,
} from '@/domain/writing-qa';

export interface ProtectedSpanRange {
  readonly start: number;
  readonly end: number;
  readonly expressionIds: readonly string[];
}

export interface ProtectedCoverageLimits {
  readonly maxProtectedExpressions: number;
  readonly maxProtectedSpanOccurrences: number;
}

export interface ProtectedCoverageScanResult extends QaProtectedCoverage {
  readonly protectedSpans: readonly ProtectedSpanRange[];
}

export interface SelectedExpressionsResult {
  readonly selected: readonly Expression[];
  readonly excludedExpressionCount: number;
}

export interface CompiledProtectedLanguageIndex {
  readonly expressionCount: number;
  readonly overCap: boolean;
  readonly maxProtectedExpressions: number;
  readonly getCompiledIndex: () => CompiledIndex | null;
}

export class PrecomputedContextMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PrecomputedContextMismatchError';
  }
}

export interface SnapshotContextBinding {
  readonly snapshotRef: LibrarySnapshot;
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly conceptsRef: LibrarySnapshot['concepts'];
  readonly expressionsRef: LibrarySnapshot['expressions'];
  readonly assertionsRef: LibrarySnapshot['assertions'];
  readonly conceptsLength: number;
  readonly expressionsLength: number;
  readonly assertionsLength: number;
}

export function createSnapshotContextBinding(snapshot: LibrarySnapshot): SnapshotContextBinding {
  return {
    snapshotRef: snapshot,
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    conceptsRef: snapshot.concepts,
    expressionsRef: snapshot.expressions,
    assertionsRef: snapshot.assertions,
    conceptsLength: snapshot.concepts.length,
    expressionsLength: snapshot.expressions.length,
    assertionsLength: snapshot.assertions.length,
  };
}

export function assertSnapshotContextBindingMatches(
  binding: SnapshotContextBinding,
  snapshot: LibrarySnapshot,
  contextLabel: string,
): void {
  if (binding.libraryGeneration !== snapshot.libraryGeneration) {
    throw new PrecomputedContextMismatchError(
      `${contextLabel} libraryGeneration mismatch (context="${binding.libraryGeneration}", snapshot="${snapshot.libraryGeneration}").`,
    );
  }
  if (binding.libraryRevision !== snapshot.libraryRevision) {
    throw new PrecomputedContextMismatchError(
      `${contextLabel} libraryRevision mismatch (context=${binding.libraryRevision}, snapshot=${snapshot.libraryRevision}).`,
    );
  }
  if (
    binding.snapshotRef !== snapshot ||
    binding.conceptsRef !== snapshot.concepts ||
    binding.expressionsRef !== snapshot.expressions ||
    binding.assertionsRef !== snapshot.assertions ||
    binding.conceptsLength !== snapshot.concepts.length ||
    binding.expressionsLength !== snapshot.expressions.length ||
    binding.assertionsLength !== snapshot.assertions.length
  ) {
    throw new PrecomputedContextMismatchError(
      `${contextLabel} snapshot identity or collection references do not match the supplied LibrarySnapshot.`,
    );
  }
}

export function canonicalizeSelectedExpressionIds(
  selectedExpressionIds?: readonly string[] | null,
): string {
  if (!selectedExpressionIds || selectedExpressionIds.length === 0) {
    return '';
  }
  return JSON.stringify(Array.from(new Set(selectedExpressionIds)).sort(compareCodeUnits));
}

export interface TerminologyQaContext {
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly selected: readonly Expression[];
  readonly excludedExpressionCount: number;
  readonly selectedIdSet: ReadonlySet<string>;
  readonly exprById: ReadonlyMap<string, Expression>;
  readonly exprsByConcept: ReadonlyMap<string, readonly Expression[]>;
  readonly protectedExprIds: ReadonlySet<string>;
  readonly selectedCompiledIndex: CompiledIndex | null;
  readonly getProtectedLanguageIndex: (
    language: QaLanguage,
    maxProtectedExpressions: number,
  ) => CompiledProtectedLanguageIndex;
}

interface TerminologyQaContextBinding {
  readonly snapshot: SnapshotContextBinding;
  readonly selectionKey: string;
}

const terminologyQaContextBindings = new WeakMap<
  TerminologyQaContext,
  TerminologyQaContextBinding
>();

function assertTerminologyQaContextMatches(
  ctx: TerminologyQaContext,
  snapshot: LibrarySnapshot,
  options: {
    readonly validateSelection: boolean;
    readonly selectedExpressionIds?: readonly string[] | null;
  },
): void {
  const binding = terminologyQaContextBindings.get(ctx);
  if (!binding) {
    throw new PrecomputedContextMismatchError(
      'Unrecognized TerminologyQaContext: precomputed context must be created by prepareTerminologyQaContext.',
    );
  }
  assertSnapshotContextBindingMatches(binding.snapshot, snapshot, 'TerminologyQaContext');
  if (options.validateSelection) {
    const expectedKey = canonicalizeSelectedExpressionIds(options.selectedExpressionIds);
    if (binding.selectionKey !== expectedKey) {
      throw new PrecomputedContextMismatchError(
        'TerminologyQaContext selectedExpressionIds do not match the requested selection.',
      );
    }
  }
}

export function parseQaDocument(
  text: string,
  format: QaDocumentFormat,
  options: { readonly enableAcademicMarkupExclusion?: boolean } = {},
): ParsedDocument {
  if (format === 'markdown') {
    return parseMarkdownDocument(text, options);
  }
  return validateParsedDocument({
    format: 'txt',
    text,
    parserVersion: TXT_PARSER_VERSION,
    sections:
      text.length > 0
        ? [
            {
              start: 0,
              end: text.length,
              kind: 'paragraph',
            },
          ]
        : [],
    excludedRanges: [],
    warnings: [],
  });
}

function selectBoundedCanonicalExpressionsFromActive(
  activeExpressions: readonly Expression[],
  assertions: readonly VerificationAssertion[],
  selectedExpressionIds?: readonly string[] | null,
  precomputedProtectedExprIds?: ReadonlySet<string>,
): SelectedExpressionsResult {
  if (selectedExpressionIds && selectedExpressionIds.length > 0) {
    const allowed = new Set(selectedExpressionIds);
    const pool = activeExpressions
      .filter((e) => allowed.has(e.id))
      .sort((a, b) => compareCodeUnits(a.id, b.id));
    if (pool.length <= WRITING_QA_LIMITS.maxSelectedExpressions) {
      return {
        selected: pool,
        excludedExpressionCount: 0,
      };
    }
    return {
      selected: pool.slice(0, WRITING_QA_LIMITS.maxSelectedExpressions),
      excludedExpressionCount: pool.length - WRITING_QA_LIMITS.maxSelectedExpressions,
    };
  }

  const allSorted = [...activeExpressions].sort((a, b) => compareCodeUnits(a.id, b.id));
  if (allSorted.length <= WRITING_QA_LIMITS.maxSelectedExpressions) {
    return {
      selected: allSorted,
      excludedExpressionCount: 0,
    };
  }

  // B1-04: Concept-coherent selection when the library exceeds maxSelectedExpressions.
  // Prioritize concepts that have active user-confirmed expressions first, then remaining concepts
  // in deterministic code-unit order, keeping each concept's EN/TR/sibling expressions together.
  const protectedExprIds =
    precomputedProtectedExprIds ?? buildProtectedExpressionIdSet(allSorted, assertions);
  const exprsByConcept = new Map<string, Expression[]>();
  const protectedConceptIds = new Set<string>();
  for (const expr of allSorted) {
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
    if (protectedExprIds.has(expr.id)) {
      protectedConceptIds.add(expr.conceptId);
    }
  }

  const conceptIds = Array.from(exprsByConcept.keys()).sort((a, b) => {
    const aProt = protectedConceptIds.has(a);
    const bProt = protectedConceptIds.has(b);
    if (aProt !== bProt) return aProt ? -1 : 1;
    return compareCodeUnits(a, b);
  });

  const selected: Expression[] = [];
  for (const cid of conceptIds) {
    const group = exprsByConcept.get(cid) ?? [];
    if (selected.length + group.length <= WRITING_QA_LIMITS.maxSelectedExpressions) {
      selected.push(...group);
    } else if (selected.length === 0) {
      selected.push(...group.slice(0, WRITING_QA_LIMITS.maxSelectedExpressions));
      break;
    } else {
      break;
    }
  }

  selected.sort((a, b) => compareCodeUnits(a.id, b.id));
  return {
    selected,
    excludedExpressionCount: allSorted.length - selected.length,
  };
}

export function selectBoundedCanonicalExpressions(
  snapshot: LibrarySnapshot,
  selectedExpressionIds?: readonly string[] | null,
): SelectedExpressionsResult {
  return selectBoundedCanonicalExpressionsFromActive(
    activeCanonicalExpressions(snapshot),
    snapshot.assertions,
    selectedExpressionIds,
  );
}

export function prepareTerminologyQaContext(input: {
  readonly snapshot: LibrarySnapshot;
  readonly selectedExpressionIds?: readonly string[] | null;
}): TerminologyQaContext {
  const activeExpressions = activeCanonicalExpressions(input.snapshot);
  const protectedExprIds = buildProtectedExpressionIdSet(
    activeExpressions,
    input.snapshot.assertions,
  );
  const { selected, excludedExpressionCount } = selectBoundedCanonicalExpressionsFromActive(
    activeExpressions,
    input.snapshot.assertions,
    input.selectedExpressionIds,
    protectedExprIds,
  );

  const selectedIdSet = new Set<string>();
  for (const expr of selected) {
    selectedIdSet.add(expr.id);
  }

  const exprById = new Map<string, Expression>();
  const exprsByConcept = new Map<string, Expression[]>();
  const allProtectedSorted: Expression[] = [];

  for (const expr of activeExpressions) {
    exprById.set(expr.id, expr);
    const bucket = exprsByConcept.get(expr.conceptId);
    if (bucket) {
      bucket.push(expr);
    } else {
      exprsByConcept.set(expr.conceptId, [expr]);
    }
    if (protectedExprIds.has(expr.id)) {
      allProtectedSorted.push(expr);
    }
  }
  allProtectedSorted.sort((a, b) => compareCodeUnits(a.id, b.id));

  const selectedCompiledIndex = selected.length > 0 ? compileIndex(selected) : null;
  const protectedIndexCache = new Map<string, CompiledProtectedLanguageIndex>();

  const getProtectedLanguageIndex = (
    language: QaLanguage,
    maxProtectedExpressions: number,
  ): CompiledProtectedLanguageIndex => {
    const cacheKey = `${language}:${maxProtectedExpressions}`;
    const cached = protectedIndexCache.get(cacheKey);
    if (cached) return cached;

    const filtered = allProtectedSorted.filter((expr) =>
      protectedExpressionRelevantToLanguage(expr, language),
    );
    const overCap = filtered.length > maxProtectedExpressions;
    let compiled: CompiledIndex | null = null;
    let didCompile = false;

    const entry: CompiledProtectedLanguageIndex = {
      expressionCount: filtered.length,
      overCap,
      maxProtectedExpressions,
      getCompiledIndex: () => {
        if (overCap || filtered.length === 0) return null;
        if (!didCompile) {
          compiled = compileIndex(filtered);
          didCompile = true;
        }
        return compiled;
      },
    };
    protectedIndexCache.set(cacheKey, entry);
    return entry;
  };

  const context: TerminologyQaContext = {
    libraryGeneration: input.snapshot.libraryGeneration,
    libraryRevision: input.snapshot.libraryRevision,
    selected,
    excludedExpressionCount,
    selectedIdSet,
    exprById,
    exprsByConcept,
    protectedExprIds,
    selectedCompiledIndex,
    getProtectedLanguageIndex,
  };
  terminologyQaContextBindings.set(context, {
    snapshot: createSnapshotContextBinding(input.snapshot),
    selectionKey: canonicalizeSelectedExpressionIds(input.selectedExpressionIds),
  });
  return context;
}

export function spansOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

export function overlapsProtectedSpan(
  start: number,
  end: number,
  protectedSpans: readonly ProtectedSpanRange[],
): boolean {
  for (const span of protectedSpans) {
    if (spansOverlap(start, end, span.start, span.end)) {
      return true;
    }
  }
  return false;
}

function expressionMatchesLanguage(expr: Expression, language: QaLanguage): boolean {
  if (expr.language.kind === 'shared') return true;
  if (language === 'undetermined') return false;
  return languageMatchesFilter(expr.language, language);
}

function protectedExpressionRelevantToLanguage(expr: Expression, language: QaLanguage): boolean {
  if (expr.language.kind === 'shared') return true;
  if (language === 'undetermined') return true;
  return languageMatchesFilter(expr.language, language);
}

/**
 * B1-02: Independent read-only protected canonical expression scanner.
 * Scans all active verified (`user-confirmed`) expressions relevant to the document/segment language
 * independently of `selectedExpressionIds`, the 1,000-expression general terminology cap, or whether
 * `terminology-occurrences` check is enabled.
 */
export async function scanProtectedCanonicalCoverage(input: {
  readonly snapshot: LibrarySnapshot | null;
  readonly text: string;
  readonly parsedDocument: ParsedDocument;
  readonly language: QaLanguage;
  readonly limits?: Partial<ProtectedCoverageLimits>;
  readonly precomputedContext?: TerminologyQaContext;
  readonly signal?: AbortSignal;
}): Promise<ProtectedCoverageScanResult> {
  if (input.signal?.aborted) {
    throw new DOMException('Protected canonical coverage scan aborted.', 'AbortError');
  }

  const maxProtectedExpressions =
    input.limits?.maxProtectedExpressions ?? WRITING_QA_LIMITS.maxProtectedExpressions;
  const maxProtectedSpanOccurrences =
    input.limits?.maxProtectedSpanOccurrences ?? WRITING_QA_LIMITS.maxProtectedSpanOccurrences;

  if (!input.snapshot) {
    return {
      status: 'unavailable',
      protectedExpressionCount: 0,
      protectedSpanCount: 0,
      maxProtectedExpressions,
      maxProtectedSpanOccurrences,
      reason:
        'Canonical terminology library snapshot is unavailable; protected user-confirmed expression coverage cannot be verified.',
      protectedSpans: [],
    };
  }

  if (input.precomputedContext) {
    assertTerminologyQaContextMatches(input.precomputedContext, input.snapshot, {
      validateSelection: false,
    });
    const langIndex = input.precomputedContext.getProtectedLanguageIndex(
      input.language,
      maxProtectedExpressions,
    );
    if (langIndex.overCap) {
      return {
        status: 'incomplete',
        protectedExpressionCount: langIndex.expressionCount,
        protectedSpanCount: 0,
        maxProtectedExpressions,
        maxProtectedSpanOccurrences,
        reason: `Active user-confirmed protected expressions (${langIndex.expressionCount.toLocaleString('en-US')}) exceed bounded protected-guard budget (${maxProtectedExpressions.toLocaleString('en-US')}); replacement suggestions are suppressed fail-closed.`,
        protectedSpans: [],
      };
    }

    if (langIndex.expressionCount === 0 || input.text.length === 0) {
      return {
        status: 'complete',
        protectedExpressionCount: langIndex.expressionCount,
        protectedSpanCount: 0,
        maxProtectedExpressions,
        maxProtectedSpanOccurrences,
        reason: null,
        protectedSpans: [],
      };
    }

    const compiledIndex = langIndex.getCompiledIndex();
    if (!compiledIndex) {
      return {
        status: 'complete',
        protectedExpressionCount: langIndex.expressionCount,
        protectedSpanCount: 0,
        maxProtectedExpressions,
        maxProtectedSpanOccurrences,
        reason: null,
        protectedSpans: [],
      };
    }

    const tracker = new OccurrenceLimitTracker(maxProtectedSpanOccurrences);
    try {
      const occs = await executeCompiledSearch(input.text, compiledIndex, {
        parsedDocument: input.parsedDocument,
        occurrenceTracker: tracker,
        signal: input.signal,
      });
      const protectedSpans: ProtectedSpanRange[] = occs.map((occ) => ({
        start: occ.start,
        end: occ.end,
        expressionIds: [...occ.expressionIds].sort(compareCodeUnits),
      }));
      return {
        status: 'complete',
        protectedExpressionCount: langIndex.expressionCount,
        protectedSpanCount: protectedSpans.length,
        maxProtectedExpressions,
        maxProtectedSpanOccurrences,
        reason: null,
        protectedSpans,
      };
    } catch (err) {
      if (err instanceof OccurrenceLimitExceededError) {
        return {
          status: 'incomplete',
          protectedExpressionCount: langIndex.expressionCount,
          protectedSpanCount: 0,
          maxProtectedExpressions,
          maxProtectedSpanOccurrences,
          reason: `Protected expression occurrence scan exceeded bounded limit (${maxProtectedSpanOccurrences.toLocaleString('en-US')} spans); replacement suggestions are suppressed fail-closed.`,
          protectedSpans: [],
        };
      }
      throw err;
    }
  }

  const activeExpressions = activeCanonicalExpressions(input.snapshot);
  const protectedIds = buildProtectedExpressionIdSet(activeExpressions, input.snapshot.assertions);
  const protectedExpressions = activeExpressions
    .filter(
      (expr) =>
        protectedIds.has(expr.id) &&
        protectedExpressionRelevantToLanguage(expr, input.language),
    )
    .sort((a, b) => compareCodeUnits(a.id, b.id));

  if (protectedExpressions.length > maxProtectedExpressions) {
    return {
      status: 'incomplete',
      protectedExpressionCount: protectedExpressions.length,
      protectedSpanCount: 0,
      maxProtectedExpressions,
      maxProtectedSpanOccurrences,
      reason: `Active user-confirmed protected expressions (${protectedExpressions.length.toLocaleString('en-US')}) exceed bounded protected-guard budget (${maxProtectedExpressions.toLocaleString('en-US')}); replacement suggestions are suppressed fail-closed.`,
      protectedSpans: [],
    };
  }

  if (protectedExpressions.length === 0 || input.text.length === 0) {
    return {
      status: 'complete',
      protectedExpressionCount: protectedExpressions.length,
      protectedSpanCount: 0,
      maxProtectedExpressions,
      maxProtectedSpanOccurrences,
      reason: null,
      protectedSpans: [],
    };
  }

  const matcher = new AhoCorasickRegisteredMatcher();
  const tracker = new OccurrenceLimitTracker(maxProtectedSpanOccurrences);

  try {
    const occs = await matcher.match(input.text, protectedExpressions, {
      parsedDocument: input.parsedDocument,
      occurrenceTracker: tracker,
      signal: input.signal,
    });
    const protectedSpans: ProtectedSpanRange[] = occs.map((occ) => ({
      start: occ.start,
      end: occ.end,
      expressionIds: [...occ.expressionIds].sort(compareCodeUnits),
    }));
    return {
      status: 'complete',
      protectedExpressionCount: protectedExpressions.length,
      protectedSpanCount: protectedSpans.length,
      maxProtectedExpressions,
      maxProtectedSpanOccurrences,
      reason: null,
      protectedSpans,
    };
  } catch (err) {
    if (err instanceof OccurrenceLimitExceededError) {
      return {
        status: 'incomplete',
        protectedExpressionCount: protectedExpressions.length,
        protectedSpanCount: 0,
        maxProtectedExpressions,
        maxProtectedSpanOccurrences,
        reason: `Protected expression occurrence scan exceeded bounded limit (${maxProtectedSpanOccurrences.toLocaleString('en-US')} spans); replacement suggestions are suppressed fail-closed.`,
        protectedSpans: [],
      };
    }
    throw err;
  }
}

function findUnambiguousPreferredForm(
  conceptId: string,
  matchedExprs: readonly Expression[],
  allConceptExprs: readonly Expression[],
  declaredLanguage: QaLanguage,
  observedSurface: string,
): string | null {
  // Determine target language family from the matched expression(s) if single-language, else declared language
  const matchedLangFamilies = new Set<'en' | 'tr'>();
  let hasShared = false;
  for (const expr of matchedExprs) {
    if (languageMatchesFilter(expr.language, 'en')) {
      matchedLangFamilies.add('en');
    } else if (languageMatchesFilter(expr.language, 'tr')) {
      matchedLangFamilies.add('tr');
    } else if (expr.language.kind === 'shared') {
      hasShared = true;
    }
  }

  const candidatePreferred = allConceptExprs.filter((expr) => {
    if (expr.role !== 'preferred') return false;
    if (matchedLangFamilies.size === 1) {
      const onlyFamily = [...matchedLangFamilies][0];
      return languageMatchesFilter(expr.language, onlyFamily);
    }
    if (hasShared && matchedLangFamilies.size === 0) {
      return expr.language.kind === 'shared';
    }
    return expressionMatchesLanguage(expr, declaredLanguage);
  });

  const uniqueTexts = Array.from(new Set(candidatePreferred.map((e) => e.text))).sort(
    compareCodeUnits,
  );
  if (uniqueTexts.length !== 1) return null;
  return uniqueTexts[0] === observedSurface ? null : uniqueTexts[0];
}

const PURE_ASCII_ALPHA_PHRASE = /^[A-Za-z][A-Za-z ]+[A-Za-z]$/;
const PURE_ASCII_SLICE = /^[A-Za-z ]+$/;

function isEligibleForConservativeAsciiCaseAdvisory(
  expr: Expression,
  allSelected: readonly Expression[],
): boolean {
  if (expr.text.length < 4) return false;
  if (!PURE_ASCII_ALPHA_PHRASE.test(expr.text)) return false;
  // Never fold Turkish-tagged expressions (I/İ/ı discipline) or undetermined language
  if (expr.language.kind === 'language' && expr.language.tag === 'tr') return false;
  const lower = expr.text.toLowerCase();
  // Skip if multiple expressions share the same ASCII-lowercase string (e.g. case-distinct symbols or homonyms)
  let countSameLower = 0;
  for (const other of allSelected) {
    if (PURE_ASCII_SLICE.test(other.text) && other.text.toLowerCase() === lower) {
      countSameLower += 1;
      if (countSameLower > 1) return false;
    }
  }
  return true;
}

export interface TerminologyQaInput {
  readonly snapshot: LibrarySnapshot;
  readonly text: string;
  readonly format: QaDocumentFormat;
  readonly language: QaLanguage;
  readonly section: QaSectionScope;
  readonly side: QaSide;
  readonly segmentId: string | null;
  readonly maxFindings: number;
  readonly selectedExpressionIds?: readonly string[] | null;
  readonly parsedDocument?: ParsedDocument;
  readonly enableOccurrences?: boolean;
  readonly enableConsistency?: boolean;
  /** B1-06: Opt-in advisory English plural and sentence-initial capitalization recognition (disabled by default). */
  readonly enableEnglishAdvisoryMorphology?: boolean;
  readonly precomputedProtectedCoverage?: ProtectedCoverageScanResult;
  readonly precomputedContext?: TerminologyQaContext;
  readonly protectedCoverageLimits?: Partial<ProtectedCoverageLimits>;
  readonly signal?: AbortSignal;
}

export interface TerminologyQaOutput {
  readonly parsedDocument: ParsedDocument;
  readonly parserVersion: string;
  readonly matcherVersion: string;
  readonly selectedExpressionCount: number;
  readonly excludedExpressionCount: number;
  readonly occurrences: readonly Occurrence[];
  readonly protectedSpans: readonly ProtectedSpanRange[];
  readonly protectedCoverage: ProtectedCoverageScanResult;
  readonly findings: readonly QaFinding[];
  readonly scopedGlossary: readonly QaGlossaryEntry[];
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

export async function runTerminologyQaCheck(
  input: TerminologyQaInput,
): Promise<TerminologyQaOutput> {
  if (input.signal?.aborted) {
    throw new DOMException('Writing QA terminology check aborted.', 'AbortError');
  }

  const parsedDocument = input.parsedDocument ?? parseQaDocument(input.text, input.format);
  const ctx = input.precomputedContext;

  let selected: readonly Expression[];
  let excludedExpressionCount: number;
  let exprById: ReadonlyMap<string, Expression>;
  let exprsByConcept: ReadonlyMap<string, readonly Expression[]>;
  let protectedExprIds: ReadonlySet<string>;

  if (ctx) {
    assertTerminologyQaContextMatches(ctx, input.snapshot, {
      validateSelection: true,
      selectedExpressionIds: input.selectedExpressionIds,
    });
    selected = ctx.selected;
    excludedExpressionCount = ctx.excludedExpressionCount;
    exprById = ctx.exprById;
    exprsByConcept = ctx.exprsByConcept;
    protectedExprIds = ctx.protectedExprIds;
  } else {
    const activeExpressions = activeCanonicalExpressions(input.snapshot);
    const computedProtectedIds = buildProtectedExpressionIdSet(
      activeExpressions,
      input.snapshot.assertions,
    );
    const selection = selectBoundedCanonicalExpressionsFromActive(
      activeExpressions,
      input.snapshot.assertions,
      input.selectedExpressionIds,
      computedProtectedIds,
    );
    selected = selection.selected;
    excludedExpressionCount = selection.excludedExpressionCount;

    const byId = new Map<string, Expression>();
    const byConcept = new Map<string, Expression[]>();
    for (const expr of activeExpressions) {
      byId.set(expr.id, expr);
      const bucket = byConcept.get(expr.conceptId);
      if (bucket) {
        bucket.push(expr);
      } else {
        byConcept.set(expr.conceptId, [expr]);
      }
    }
    exprById = byId;
    exprsByConcept = byConcept;
    protectedExprIds = computedProtectedIds;
  }

  const protectedCoverage =
    input.precomputedProtectedCoverage ??
    (await scanProtectedCanonicalCoverage({
      snapshot: input.snapshot,
      text: input.text,
      parsedDocument,
      language: input.language,
      limits: input.protectedCoverageLimits,
      precomputedContext: ctx,
      signal: input.signal,
    }));

  const occurrenceLimit = Math.min(
    WRITING_QA_LIMITS.hardMaxFindings,
    Math.max(input.maxFindings, WRITING_QA_LIMITS.defaultMaxFindings),
  );
  const tracker = new OccurrenceLimitTracker(occurrenceLimit);

  let occurrences: Occurrence[] = [];
  let incomplete = protectedCoverage.status !== 'complete';
  let incompleteReason: string | null = protectedCoverage.reason;

  if (selected.length > 0 && input.text.length > 0) {
    try {
      if (ctx?.selectedCompiledIndex) {
        occurrences = await executeCompiledSearch(input.text, ctx.selectedCompiledIndex, {
          parsedDocument,
          occurrenceTracker: tracker,
          signal: input.signal,
        });
      } else {
        const matcher = new AhoCorasickRegisteredMatcher();
        occurrences = await matcher.match(input.text, selected, {
          parsedDocument,
          occurrenceTracker: tracker,
          signal: input.signal,
        });
      }
    } catch (err) {
      if (err instanceof OccurrenceLimitExceededError) {
        incomplete = true;
        incompleteReason =
          incompleteReason ??
          `Terminology occurrence scan exceeded bounded limit (${occurrenceLimit.toLocaleString('en-US')} spans).`;
        occurrences = [];
      } else {
        throw err;
      }
    }
  }

  const protectedSpans: readonly ProtectedSpanRange[] = protectedCoverage.protectedSpans;
  const suppressReplacementsForIncompleteGuard = protectedCoverage.status !== 'complete';

  const findings: QaFinding[] = [];
  const pushFinding = (candidate: QaFinding): boolean => {
    if (findings.length >= input.maxFindings) {
      incomplete = true;
      incompleteReason =
        incompleteReason ??
        `Findings budget (${input.maxFindings.toLocaleString('en-US')}) reached during terminology QA.`;
      return false;
    }
    findings.push(candidate);
    return true;
  };

  const makeSpanFields = (start: number, end: number, surface: string) => {
    const span = { start, end, surface };
    return input.side === 'target'
      ? { sourceSpan: null, targetSpan: span }
      : { sourceSpan: span, targetSpan: null };
  };

  const enableOccurrences = input.enableOccurrences !== false;
  const enableConsistency = input.enableConsistency !== false;

  // Track observed surfaces per concept for consistency & scoped glossary
  const conceptObservedOccurrences = new Map<string, Occurrence[]>();
  const conceptAmbiguous = new Set<string>();

  for (const occ of occurrences) {
    const isAmbiguousOcc = occ.state === 'ambiguous' || occ.conceptIds.length > 1;
    for (const cid of occ.conceptIds) {
      const list = conceptObservedOccurrences.get(cid) ?? [];
      list.push(occ);
      conceptObservedOccurrences.set(cid, list);
      if (isAmbiguousOcc) {
        conceptAmbiguous.add(cid);
      }
    }

    if (!enableOccurrences) continue;

    const spanFields = makeSpanFields(occ.start, occ.end, occ.surface);
    const isProt = overlapsProtectedSpan(occ.start, occ.end, protectedSpans);
    const matchedExprs = occ.expressionIds
      .map((id) => exprById.get(id))
      .filter((e): e is Expression => e !== undefined);

    if (isProt) {
      const ok = pushFinding(
        parseQaFinding({
          key: `term-prot:${input.segmentId ?? 'doc'}:${input.side}:${occ.start}:${occ.end}`,
          category: 'terminology',
          kind: 'protected-expression-review',
          severity: 'info',
          advisoryOnly: true,
          autoRewriteForbidden: true,
          side: input.side,
          segmentId: input.segmentId,
          section: input.section,
          ...spanFields,
          missingSpanReason: null,
          observedSurface: occ.surface,
          conceptIds: [...occ.conceptIds],
          expressionIds: [...occ.expressionIds],
          ruleIds: [],
          phraseIds: [],
          protectedOverlap: true,
          suggestedForm: null,
          rationale: `Protected user-confirmed canonical expression "${occ.surface}" observed; replacement suggestions are disabled for protected spans.`,
        }),
      );
      if (!ok) break;
    }

    if (isAmbiguousOcc) {
      const ok = pushFinding(
        parseQaFinding({
          key: `term-hom:${input.segmentId ?? 'doc'}:${input.side}:${occ.start}:${occ.end}`,
          category: 'terminology',
          kind: 'ambiguous-homonym',
          severity: 'warning',
          advisoryOnly: true,
          autoRewriteForbidden: true,
          side: input.side,
          segmentId: input.segmentId,
          section: input.section,
          ...spanFields,
          missingSpanReason: null,
          observedSurface: occ.surface,
          conceptIds: [...occ.conceptIds],
          expressionIds: [...occ.expressionIds],
          ruleIds: [],
          phraseIds: [],
          protectedOverlap: isProt,
          suggestedForm: null,
          rationale: `Exact surface "${occ.surface}" maps to ${occ.conceptIds.length} canonical concepts (${occ.conceptIds.join(', ')}); manual disambiguation is required and no replacement is suggested.`,
        }),
      );
      if (!ok) break;
      continue;
    }

    const resolvedConceptId = occ.resolvedConceptId;
    if (!resolvedConceptId) continue;

    const hasPreferredMatch = matchedExprs.some((e) => e.role === 'preferred');
    const hasNonPreferredOrAlt = matchedExprs.some(
      (e) => e.role === 'alternative' || e.role === 'nonpreferred',
    );

    if (!hasPreferredMatch && hasNonPreferredOrAlt) {
      const conceptExprs = exprsByConcept.get(resolvedConceptId) ?? [];
      const preferredSuggestion =
        isProt || suppressReplacementsForIncompleteGuard
          ? null
          : findUnambiguousPreferredForm(
              resolvedConceptId,
              matchedExprs,
              conceptExprs,
              input.language,
              occ.surface,
            );
      const roles = Array.from(new Set(matchedExprs.map((e) => e.role)))
        .sort(compareCodeUnits)
        .join('/');

      const ok = pushFinding(
        parseQaFinding({
          key: `term-nonpref:${input.segmentId ?? 'doc'}:${input.side}:${occ.start}:${occ.end}`,
          category: 'terminology',
          kind: 'nonpreferred-variant-use',
          severity: matchedExprs.some((e) => e.role === 'nonpreferred') ? 'warning' : 'advisory',
          advisoryOnly: true,
          autoRewriteForbidden: true,
          side: input.side,
          segmentId: input.segmentId,
          section: input.section,
          ...spanFields,
          missingSpanReason: null,
          observedSurface: occ.surface,
          conceptIds: [resolvedConceptId],
          expressionIds: [...occ.expressionIds],
          ruleIds: [],
          phraseIds: [],
          protectedOverlap: isProt,
          suggestedForm: preferredSuggestion,
          rationale: isProt
            ? `Canonical ${roles} variant "${occ.surface}" is protected by an active user-confirmed assertion; review manually without automated replacement.`
            : suppressReplacementsForIncompleteGuard
              ? `Canonical ${roles} variant "${occ.surface}" observed; replacement suggestion is suppressed fail-closed because protected canonical expression coverage is ${protectedCoverage.status}.`
              : preferredSuggestion
                ? `Canonical ${roles} variant "${occ.surface}" observed; unambiguous preferred form in scope is "${preferredSuggestion}".`
                : `Canonical ${roles} variant "${occ.surface}" observed; no single unambiguous preferred replacement is available in this language scope.`,
        }),
      );
      if (!ok) break;
    }
  }

  // Consistency across observed variants of the same unambiguous concept
  if (enableConsistency && !incomplete) {
    const resolvedConceptBuckets = new Map<string, Occurrence[]>();
    for (const occ of occurrences) {
      if (occ.state === 'ambiguous' || !occ.resolvedConceptId) continue;
      const list = resolvedConceptBuckets.get(occ.resolvedConceptId) ?? [];
      list.push(occ);
      resolvedConceptBuckets.set(occ.resolvedConceptId, list);
    }

    const sortedConceptIds = Array.from(resolvedConceptBuckets.keys()).sort(compareCodeUnits);
    for (const conceptId of sortedConceptIds) {
      const bucket = resolvedConceptBuckets.get(conceptId) ?? [];
      const distinctSurfaces = Array.from(new Set(bucket.map((o) => o.surface))).sort(
        compareCodeUnits,
      );
      if (distinctSurfaces.length < 2) continue;

      // Anchor on the first occurrence of the second-appearing distinct surface so span is exact
      const firstSurface = bucket[0].surface;
      const anchor = bucket.find((o) => o.surface !== firstSurface) ?? bucket[0];
      const isProt = overlapsProtectedSpan(anchor.start, anchor.end, protectedSpans);
      const conceptExprs = exprsByConcept.get(conceptId) ?? [];
      const anchorExprs = anchor.expressionIds
        .map((id) => exprById.get(id))
        .filter((e): e is Expression => e !== undefined);
      const preferredSuggestion =
        isProt || suppressReplacementsForIncompleteGuard
          ? null
          : findUnambiguousPreferredForm(
              conceptId,
              anchorExprs,
              conceptExprs,
              input.language,
              anchor.surface,
            );
      const spanFields = makeSpanFields(anchor.start, anchor.end, anchor.surface);

      const ok = pushFinding(
        parseQaFinding({
          key: `term-incons:${input.segmentId ?? 'doc'}:${input.side}:${conceptId}:${anchor.start}:${anchor.end}`,
          category: 'terminology',
          kind: 'inconsistent-concept-variants',
          severity: 'advisory',
          advisoryOnly: true,
          autoRewriteForbidden: true,
          side: input.side,
          segmentId: input.segmentId,
          section: input.section,
          ...spanFields,
          missingSpanReason: null,
          observedSurface: anchor.surface,
          conceptIds: [conceptId],
          expressionIds: Array.from(new Set(bucket.flatMap((o) => o.expressionIds))).sort(
            compareCodeUnits,
          ),
          ruleIds: [],
          phraseIds: [],
          protectedOverlap: isProt,
          suggestedForm: preferredSuggestion,
          rationale: `Concept ${conceptId} appears under ${distinctSurfaces.length} distinct surfaces in the same text (${distinctSurfaces.map((s) => `"${s}"`).join(', ')}).`,
        }),
      );
      if (!ok) break;
    }

    // B1-07: First-mention abbreviation / acronym check before expansion
    for (const conceptId of sortedConceptIds) {
      if (incomplete) break;
      if (conceptAmbiguous.has(conceptId)) continue;
      const bucket = resolvedConceptBuckets.get(conceptId) ?? [];
      if (bucket.length < 2) continue;

      const conceptExprs = exprsByConcept.get(conceptId) ?? [];
      const preferredInLang = conceptExprs.filter(
        (e) => e.role === 'preferred' && expressionMatchesLanguage(e, input.language),
      );
      const uniquePreferredTexts = Array.from(new Set(preferredInLang.map((e) => e.text))).sort(
        compareCodeUnits,
      );
      if (uniquePreferredTexts.length !== 1) continue;
      const preferredFullForm = uniquePreferredTexts[0];

      let earliestAbbrOcc: Occurrence | null = null;
      let earliestFullOcc: Occurrence | null = null;

      for (const occ of bucket) {
        const matchedExprs = occ.expressionIds
          .map((id) => exprById.get(id))
          .filter((e): e is Expression => e !== undefined);
        const isAbbr = matchedExprs.some(
          (e) =>
            (e.role === 'abbreviation' || e.role === 'acronym') &&
            e.text.length < preferredFullForm.length,
        );
        const isFull = matchedExprs.some(
          (e) => e.role === 'preferred' && e.text === preferredFullForm,
        );
        if (isAbbr && (!earliestAbbrOcc || occ.start < earliestAbbrOcc.start)) {
          earliestAbbrOcc = occ;
        }
        if (isFull && (!earliestFullOcc || occ.start < earliestFullOcc.start)) {
          earliestFullOcc = occ;
        }
      }

      if (earliestAbbrOcc && earliestFullOcc && earliestAbbrOcc.start < earliestFullOcc.start) {
        const isProt = overlapsProtectedSpan(
          earliestAbbrOcc.start,
          earliestAbbrOcc.end,
          protectedSpans,
        );
        const spanFields = makeSpanFields(
          earliestAbbrOcc.start,
          earliestAbbrOcc.end,
          earliestAbbrOcc.surface,
        );
        const ok = pushFinding(
          parseQaFinding({
            key: `term-abbr-order:${input.segmentId ?? 'doc'}:${input.side}:${conceptId}:${earliestAbbrOcc.start}:${earliestAbbrOcc.end}`,
            category: 'terminology',
            kind: 'abbreviation-used-before-expansion',
            severity: 'advisory',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            side: input.side,
            segmentId: input.segmentId,
            section: input.section,
            ...spanFields,
            missingSpanReason: null,
            observedSurface: earliestAbbrOcc.surface,
            conceptIds: [conceptId],
            expressionIds: [...earliestAbbrOcc.expressionIds],
            ruleIds: [],
            phraseIds: [],
            protectedOverlap: isProt,
            suggestedForm: null,
            rationale: `Abbreviation/acronym "${earliestAbbrOcc.surface}" (offset ${earliestAbbrOcc.start}) appears before the first occurrence of its preferred full form "${preferredFullForm}" (offset ${earliestFullOcc.start}) in the same document.`,
          }),
        );
        if (!ok) break;
      }
    }
  }

  // B1-06: Opt-in English advisory inflection and sentence-initial capitalization recognition
  if (
    input.enableEnglishAdvisoryMorphology === true &&
    !incomplete &&
    input.text.length > 0 &&
    input.language !== 'tr'
  ) {
    const exactSpanKeys = new Set(occurrences.map((o) => `${o.start}:${o.end}`));
    const enAdvisory = analyzeEnglishAdvisoryInflections({
      snapshot: input.snapshot,
      text: input.text,
      parsedDocument,
      selectedExpressions: selected,
      exactSpanKeys,
      signal: input.signal,
    });
    if (enAdvisory.incomplete) {
      incomplete = true;
      incompleteReason = incompleteReason ?? enAdvisory.incompleteReason;
    } else {
      for (const hyp of enAdvisory.hypotheses) {
        const synthOcc: Occurrence = {
          id: hyp.id,
          start: hyp.start,
          end: hyp.end,
          surface: hyp.surface,
          expressionIds: [...hyp.possibleBaseExpressionIds],
          conceptIds: [...hyp.possibleBaseConceptIds],
          state: hyp.ambiguous ? 'ambiguous' : 'possible-new-form',
          resolvedConceptId: hyp.ambiguous ? null : hyp.resolvedConceptId,
        };
        occurrences.push(synthOcc);
        for (const cid of hyp.possibleBaseConceptIds) {
          const list = conceptObservedOccurrences.get(cid) ?? [];
          list.push(synthOcc);
          conceptObservedOccurrences.set(cid, list);
          if (hyp.ambiguous) {
            conceptAmbiguous.add(cid);
          }
        }
        if (enableOccurrences) {
          const isProt =
            hyp.protectedByAssertion ||
            overlapsProtectedSpan(hyp.start, hyp.end, protectedSpans);
          const spanFields = makeSpanFields(hyp.start, hyp.end, hyp.surface);
          const ok = pushFinding(
            parseQaFinding({
              key: `${hyp.ambiguous ? 'en-morph-hom' : 'en-morph'}:${input.segmentId ?? 'doc'}:${input.side}:${hyp.start}:${hyp.end}`,
              category: 'terminology',
              kind: hyp.ambiguous ? 'ambiguous-homonym' : 'english-morphology-advisory',
              severity: hyp.ambiguous ? 'warning' : 'info',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: input.side,
              segmentId: input.segmentId,
              section: input.section,
              ...spanFields,
              missingSpanReason: null,
              observedSurface: hyp.surface,
              conceptIds: [...hyp.possibleBaseConceptIds],
              expressionIds: [...hyp.possibleBaseExpressionIds],
              ruleIds: [],
              phraseIds: [],
              protectedOverlap: isProt,
              suggestedForm: null,
              rationale: hyp.rationale,
            }),
          );
          if (!ok) break;
        }
      }
    }
  }

  // Conservative pure-ASCII case-mismatch advisory (never folds Turkish I/İ/ı, symbols, digits, or protected spans)
  if (enableConsistency && !incomplete && input.text.length > 0 && input.language !== 'tr') {
    const exactSpanSet = new Set(occurrences.map((o) => `${o.start}:${o.end}`));
    // Pure ASCII-only A-Z -> a-z mapping preserves exact 1:1 UTF-16 code-unit offsets even alongside Turkish İ or emoji
    const asciiLowerText = input.text.replace(/[A-Z]/g, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) + 32),
    );
    const eligibleExprs = selected.filter((e) =>
      isEligibleForConservativeAsciiCaseAdvisory(e, selected),
    );
    let scanOps = 0;

    for (const expr of eligibleExprs) {
      if (input.signal?.aborted) {
        throw new DOMException('Writing QA terminology check aborted.', 'AbortError');
      }
      const needleLower = expr.text.replace(/[A-Z]/g, (ch) =>
        String.fromCharCode(ch.charCodeAt(0) + 32),
      );
      let searchFrom = 0;
      while (searchFrom < asciiLowerText.length) {
        scanOps += 1;
        if (scanOps > WRITING_QA_LIMITS.maxScanOpsBudget) {
          incomplete = true;
          incompleteReason =
            incompleteReason ??
            `Conservative ASCII case scan exceeded operation budget (${WRITING_QA_LIMITS.maxScanOpsBudget.toLocaleString('en-US')}).`;
          break;
        }
        const idx = asciiLowerText.indexOf(needleLower, searchFrom);
        if (idx === -1) break;
        const end = idx + expr.text.length;
        searchFrom = idx + 1;

        const observed = input.text.slice(idx, end);
        if (observed === expr.text) continue; // exact match already handled
        if (!PURE_ASCII_SLICE.test(observed)) continue;
        if (exactSpanSet.has(`${idx}:${end}`)) continue;
        if (!isSpanEligibleInDocument(idx, end, parsedDocument)) continue;
        const boundary = checkScientificBoundary(input.text, idx, end);
        if (!boundary.allowed || boundary.provisionalHyphen) continue;
        if (overlapsProtectedSpan(idx, end, protectedSpans)) continue;

        const spanFields = makeSpanFields(idx, end, observed);
        const ok = pushFinding(
          parseQaFinding({
            key: `term-case:${input.segmentId ?? 'doc'}:${input.side}:${expr.id}:${idx}:${end}`,
            category: 'terminology',
            kind: 'advisory-case-mismatch',
            severity: 'info',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            side: input.side,
            segmentId: input.segmentId,
            section: input.section,
            ...spanFields,
            missingSpanReason: null,
            observedSurface: observed,
            conceptIds: [expr.conceptId],
            expressionIds: [expr.id],
            ruleIds: [],
            phraseIds: [],
            protectedOverlap: false,
            suggestedForm: suppressReplacementsForIncompleteGuard ? null : expr.text,
            rationale: `Pure-ASCII capitalization difference detected: "${observed}" differs in case from registered expression "${expr.text}" (Turkish/symbolic forms are never silently folded).`,
          }),
        );
        if (!ok) break;
      }
      if (incomplete) break;
    }
  }

  // Build scoped glossary containing ONLY observed concepts
  const observedConceptIds = Array.from(conceptObservedOccurrences.keys()).sort(compareCodeUnits);
  const scopedGlossary: QaGlossaryEntry[] = observedConceptIds.map((conceptId) => {
    const occs = conceptObservedOccurrences.get(conceptId) ?? [];
    const observedSurfaces = Array.from(new Set(occs.map((o) => o.surface))).sort(compareCodeUnits);
    const registered = (exprsByConcept.get(conceptId) ?? [])
      .slice()
      .sort((a, b) => compareCodeUnits(a.id, b.id));
    const hasProtectedExpression = registered.some((e) => protectedExprIds.has(e.id));

    return {
      conceptId,
      observedSurfaces,
      occurrenceCount: occs.length,
      ambiguous: conceptAmbiguous.has(conceptId),
      hasProtectedExpression,
      expressions: registered.map((e) => ({
        expressionId: e.id,
        text: e.text,
        languageLabel: formatLanguageUse(e.language),
        role: e.role,
        protectedByAssertion: protectedExprIds.has(e.id),
      })),
    };
  });

  findings.sort(compareQaFindings);

  return {
    parsedDocument,
    parserVersion: parsedDocument.parserVersion,
    matcherVersion: AHOCORASICK_TABLE_ADAPTER_VERSION,
    selectedExpressionCount: selected.length,
    excludedExpressionCount,
    occurrences,
    protectedSpans,
    protectedCoverage,
    findings,
    scopedGlossary,
    incomplete,
    incompleteReason,
  };
}
