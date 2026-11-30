import { parseMarkdownDocument } from '@/adapters/documents/markdown';
import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
  AhoCorasickRegisteredMatcher,
} from '@/adapters/matching/registered-matcher';
import {
  isSpanEligibleInDocument,
  TXT_PARSER_VERSION,
  validateParsedDocument,
  type ParsedDocument,
} from '@/domain/document-input';
import { checkScientificBoundary } from '@/domain/extraction';
import { OccurrenceLimitExceededError, OccurrenceLimitTracker } from '@/domain/processing-limits';
import {
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtected,
  type Expression,
  type LibrarySnapshot,
  type Occurrence,
} from '@/domain/schema';
import {
  compareQaFindings,
  parseQaFinding,
  WRITING_QA_LIMITS,
  type QaDocumentFormat,
  type QaFinding,
  type QaGlossaryEntry,
  type QaLanguage,
  type QaSectionScope,
  type QaSide,
} from '@/domain/writing-qa';

export interface ProtectedSpanRange {
  readonly start: number;
  readonly end: number;
  readonly expressionIds: readonly string[];
}

export interface SelectedExpressionsResult {
  readonly selected: readonly Expression[];
  readonly excludedExpressionCount: number;
}

export function parseQaDocument(text: string, format: QaDocumentFormat): ParsedDocument {
  if (format === 'markdown') {
    return parseMarkdownDocument(text);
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

export function selectBoundedCanonicalExpressions(
  snapshot: LibrarySnapshot,
  selectedExpressionIds?: readonly string[] | null,
): SelectedExpressionsResult {
  let pool: Expression[];
  if (selectedExpressionIds && selectedExpressionIds.length > 0) {
    const allowed = new Set(selectedExpressionIds);
    pool = snapshot.expressions.filter((e) => allowed.has(e.id));
  } else {
    pool = [...snapshot.expressions];
  }
  pool.sort((a, b) => compareCodeUnits(a.id, b.id));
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
  return expr.language.kind === 'language' && expr.language.tag === language;
}

function findUnambiguousPreferredForm(
  conceptId: string,
  matchedExprs: readonly Expression[],
  allConceptExprs: readonly Expression[],
  declaredLanguage: QaLanguage,
  observedSurface: string,
): string | null {
  // Determine target language from the matched expression(s) if single-language, else declared language
  const matchedLangTags = new Set<string>();
  let hasShared = false;
  for (const expr of matchedExprs) {
    if (expr.language.kind === 'language') {
      matchedLangTags.add(expr.language.tag);
    } else if (expr.language.kind === 'shared') {
      hasShared = true;
    }
  }

  const candidatePreferred = allConceptExprs.filter((expr) => {
    if (expr.role !== 'preferred') return false;
    if (matchedLangTags.size === 1) {
      const onlyTag = [...matchedLangTags][0];
      return expr.language.kind === 'language' && expr.language.tag === onlyTag;
    }
    if (hasShared && matchedLangTags.size === 0) {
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
  const { selected, excludedExpressionCount } = selectBoundedCanonicalExpressions(
    input.snapshot,
    input.selectedExpressionIds,
  );

  const exprById = new Map<string, Expression>();
  const exprsByConcept = new Map<string, Expression[]>();
  const protectedExprIds = new Set<string>();

  for (const expr of input.snapshot.expressions) {
    exprById.set(expr.id, expr);
    const bucket = exprsByConcept.get(expr.conceptId) ?? [];
    bucket.push(expr);
    exprsByConcept.set(expr.conceptId, bucket);
    if (isExpressionProtected(expr, input.snapshot.assertions)) {
      protectedExprIds.add(expr.id);
    }
  }

  const matcher = new AhoCorasickRegisteredMatcher();
  const occurrenceLimit = Math.min(
    WRITING_QA_LIMITS.hardMaxFindings,
    Math.max(input.maxFindings, WRITING_QA_LIMITS.defaultMaxFindings),
  );
  const tracker = new OccurrenceLimitTracker(occurrenceLimit);

  let occurrences: Occurrence[] = [];
  let incomplete = false;
  let incompleteReason: string | null = null;

  if (selected.length > 0 && input.text.length > 0) {
    try {
      occurrences = await matcher.match(input.text, selected, {
        parsedDocument,
        occurrenceTracker: tracker,
        signal: input.signal,
      });
    } catch (err) {
      if (err instanceof OccurrenceLimitExceededError) {
        incomplete = true;
        incompleteReason = `Terminology occurrence scan exceeded bounded limit (${occurrenceLimit.toLocaleString('en-US')} spans).`;
        occurrences = [];
      } else {
        throw err;
      }
    }
  }

  const protectedSpans: ProtectedSpanRange[] = [];
  for (const occ of occurrences) {
    const matchedProtectedIds = occ.expressionIds.filter((id) => protectedExprIds.has(id));
    if (matchedProtectedIds.length > 0) {
      protectedSpans.push({
        start: occ.start,
        end: occ.end,
        expressionIds: matchedProtectedIds,
      });
    }
  }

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
      const preferredSuggestion = isProt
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
      const preferredSuggestion = isProt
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
            suggestedForm: expr.text,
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
    findings,
    scopedGlossary,
    incomplete,
    incompleteReason,
  };
}
