import { isSpanEligibleInDocument, type ParsedDocument } from '@/domain/document-input';
import { checkScientificBoundary, makeOccurrenceId } from '@/domain/extraction';
import type { OccurrenceSpanTracker } from '@/domain/processing-limits';
import {
  compareCodeUnits,
  activeCanonicalExpressions,
  isExpressionProtected,
  type Expression,
  type LibrarySnapshot,
  type Occurrence,
} from '@/domain/schema';

export const ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION = 'en-morph-v1' as const;
export const MAX_ENGLISH_ADVISORY_TOKENS = 8;

const PURE_ASCII_WORD_RE = /^[a-z]{3,}$/;
const PURE_ASCII_RAW_TOKEN_RE = /^[A-Za-z]{3,}$/;
const CONSONANT_BEFORE_Y_RE = /^[bcdfghjklmnpqrstvwxz]$/;

export type EnglishAdvisoryInflectionKind =
  | 'plural-s'
  | 'plural-es'
  | 'plural-ies-to-y'
  | 'sentence-initial-capitalization'
  | 'sentence-initial-and-plural';

export interface EnglishAdvisoryAnalysisOption {
  readonly baseExpressionId: string;
  readonly baseConceptId: string;
  readonly baseText: string;
  readonly inflectionKind: EnglishAdvisoryInflectionKind;
  readonly ruleId: string;
  readonly protectedByAssertion: boolean;
}

export interface EnglishAdvisoryHypothesis {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly policyVersion: typeof ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION;
  readonly advisoryOnly: true;
  readonly possibleBaseExpressionIds: readonly string[];
  readonly possibleBaseConceptIds: readonly string[];
  readonly resolvedConceptId: string | null;
  readonly ambiguous: boolean;
  readonly protectedByAssertion: boolean;
  readonly analyses: readonly EnglishAdvisoryAnalysisOption[];
  readonly rationale: string;
}

export interface AnalyzeEnglishAdvisoryInput {
  readonly snapshot: LibrarySnapshot;
  readonly text: string;
  readonly parsedDocument?: ParsedDocument;
  readonly selectedExpressions?: readonly Expression[];
  readonly exactSpanKeys?: ReadonlySet<string>;
  readonly occurrenceTracker?: OccurrenceSpanTracker;
  readonly maxScanOpsBudget?: number;
  readonly signal?: AbortSignal;
}

export interface AnalyzeEnglishAdvisoryOutput {
  readonly policyVersion: typeof ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION;
  readonly hypotheses: readonly EnglishAdvisoryHypothesis[];
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

/** Use the same span precedence during analysis and after a local library write. */
export function addEnglishAdvisoryOccurrences(
  bySpan: Map<string, Occurrence>,
  input: Omit<AnalyzeEnglishAdvisoryInput, 'exactSpanKeys'>,
  sessionResolutions?: ReadonlyMap<string, string>,
): void {
  const scan = analyzeEnglishAdvisoryInflections({ ...input, exactSpanKeys: new Set(bySpan.keys()) });
  if (scan.incomplete) throw new RangeError(scan.incompleteReason ?? 'Incomplete advisory scan.');
  for (const hyp of scan.hypotheses) {
    const key = `${hyp.start}:${hyp.end}`;
    if (bySpan.has(key)) continue;
    const id = makeOccurrenceId(hyp.start, hyp.end);
    const choice = sessionResolutions?.get(id);
    bySpan.set(key, {
      id,
      start: hyp.start,
      end: hyp.end,
      surface: hyp.surface,
      expressionIds: [...hyp.possibleBaseExpressionIds],
      conceptIds: [...hyp.possibleBaseConceptIds],
      state: hyp.ambiguous ? 'ambiguous' : 'possible-new-form',
      resolvedConceptId: hyp.ambiguous
        ? (choice && hyp.possibleBaseConceptIds.includes(choice) ? choice : null)
        : hyp.resolvedConceptId,
    });
  }
}

interface EnglishWordToken {
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly lowerSurface: string;
  readonly isPureAsciiLexical: boolean;
  readonly isSentenceOrLineInitial: boolean;
}

function isEligibleEnglishLexicalExpression(
  expr: Expression,
  allExpressions: readonly Expression[],
): boolean {
  if (expr.language.kind !== 'language') return false;
  if (
    expr.language.tag !== 'en' &&
    expr.language.tag !== 'en-US' &&
    expr.language.tag !== 'en-GB'
  ) {
    return false;
  }
  if (expr.text.length < 3) return false;
  // Never fold or inflect terms containing digits, symbols, hyphens, or ALL-CAPS tokens (e.g., p53, P53, CD4+, HLA-B27, PDLSC)
  const parts = expr.text.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0 || parts.length > MAX_ENGLISH_ADVISORY_TOKENS) return false;
  for (const part of parts) {
    if (!PURE_ASCII_RAW_TOKEN_RE.test(part)) return false;
    if (/^[A-Z]+$/.test(part)) return false;
  }
  // Never fold if another distinct expression in a different concept has the same ASCII lowercase text with different casing
  const lower = expr.text.toLowerCase();
  for (const other of allExpressions) {
    if (
      other.conceptId !== expr.conceptId &&
      other.text !== expr.text &&
      other.text.toLowerCase() === lower
    ) {
      return false;
    }
  }
  return true;
}

function deriveSingularCandidatesFromPluralToken(
  lowerWord: string,
): ReadonlyArray<{ singular: string; kind: 'plural-s' | 'plural-es' | 'plural-ies-to-y'; ruleId: string }> {
  const results: Array<{
    singular: string;
    kind: 'plural-s' | 'plural-es' | 'plural-ies-to-y';
    ruleId: string;
  }> = [];

  if (lowerWord.length < 4 || !PURE_ASCII_WORD_RE.test(lowerWord)) {
    return results;
  }

  // 1. -ies -> -y after consonant (e.g. cytometries -> cytometry, therapies -> therapy)
  if (lowerWord.endsWith('ies') && lowerWord.length >= 5) {
    const beforeIes = lowerWord[lowerWord.length - 4];
    if (CONSONANT_BEFORE_Y_RE.test(beforeIes)) {
      results.push({
        singular: `${lowerWord.slice(0, -3)}y`,
        kind: 'plural-ies-to-y',
        ruleId: 'en-plural-ies-to-y',
      });
    }
  }

  // 2. -es after sibilant (-ses, -xes, -zes, -ches, -shes)
  if (
    lowerWord.endsWith('ses') ||
    lowerWord.endsWith('xes') ||
    lowerWord.endsWith('zes') ||
    lowerWord.endsWith('ches') ||
    lowerWord.endsWith('shes')
  ) {
    const stem = lowerWord.slice(0, -2);
    if (stem.length >= 3) {
      results.push({
        singular: stem,
        kind: 'plural-es',
        ruleId: 'en-plural-es',
      });
    }
  }

  // 3. Regular -s (excluding -ss, -us, -is which are usually singular scientific stems like analysis, callus, stress)
  if (
    lowerWord.endsWith('s') &&
    !lowerWord.endsWith('ss') &&
    !lowerWord.endsWith('us') &&
    !lowerWord.endsWith('is') &&
    !lowerWord.endsWith('ies')
  ) {
    const stem = lowerWord.slice(0, -1);
    if (stem.length >= 3) {
      results.push({
        singular: stem,
        kind: 'plural-s',
        ruleId: 'en-plural-s',
      });
    }
  }

  return results;
}

function isAtSentenceOrHeadingStart(text: string, tokenStart: number): boolean {
  let idx = tokenStart - 1;
  while (idx >= 0) {
    const ch = text[idx];
    if (ch === ' ' || ch === '\t' || ch === '"' || ch === "'" || ch === '(' || ch === '[') {
      idx -= 1;
      continue;
    }
    if (
      ch === '\n' ||
      ch === '\r' ||
      ch === '.' ||
      ch === '!' ||
      ch === '?' ||
      ch === ':' ||
      ch === ';' ||
      ch === '#' ||
      ch === '-' ||
      ch === '*'
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function tokenizeEnglishText(
  text: string,
  parsedDocument?: ParsedDocument,
): EnglishWordToken[] {
  const tokens: EnglishWordToken[] = [];
  const wordRegex = /[^\s.,;:!?()[\]{}"'“”‘’/\\<>]+/g;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(text)) !== null) {
    const surface = match[0];
    const start = match.index;
    const end = start + surface.length;
    if (parsedDocument && !isSpanEligibleInDocument(start, end, parsedDocument)) {
      continue;
    }
    const isPureAsciiLexical =
      PURE_ASCII_RAW_TOKEN_RE.test(surface) && !/^[A-Z]+$/.test(surface);
    tokens.push({
      start,
      end,
      surface,
      lowerSurface: surface.toLowerCase(),
      isPureAsciiLexical,
      isSentenceOrLineInitial: isAtSentenceOrHeadingStart(text, start),
    });
  }
  return tokens;
}

interface IndexedEnglishBase {
  readonly expr: Expression;
  readonly protectedByAssertion: boolean;
  readonly prefixLower: readonly string[];
  readonly lastTokenLower: string;
}

export function analyzeEnglishAdvisoryInflections(
  input: AnalyzeEnglishAdvisoryInput,
): AnalyzeEnglishAdvisoryOutput {
  if (input.signal?.aborted) {
    throw new DOMException('English advisory morphology scan aborted.', 'AbortError');
  }

  const pool = input.selectedExpressions ?? activeCanonicalExpressions(input.snapshot);
  const activeIds = new Set(activeCanonicalExpressions(input.snapshot).map((expression) => expression.id));
  const eligibleExprs = pool.filter((e) =>
    activeIds.has(e.id) &&
    isEligibleEnglishLexicalExpression(e, input.snapshot.expressions),
  );

  if (eligibleExprs.length === 0 || input.text.trim().length === 0) {
    return {
      policyVersion: ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION,
      hypotheses: [],
      incomplete: false,
      incompleteReason: null,
    };
  }

  const indexByLastToken = new Map<string, IndexedEnglishBase[]>();
  for (const expr of eligibleExprs) {
    const parts = expr.text.trim().split(/\s+/).filter(Boolean);
    const lastTokenLower = parts[parts.length - 1].toLowerCase();
    const prefixLower = parts.slice(0, -1).map((p) => p.toLowerCase());
    const list = indexByLastToken.get(lastTokenLower) ?? [];
    list.push({
      expr,
      protectedByAssertion: isExpressionProtected(expr, input.snapshot.assertions),
      prefixLower,
      lastTokenLower,
    });
    indexByLastToken.set(lastTokenLower, list);
  }

  const tokens = tokenizeEnglishText(input.text, input.parsedDocument);
  const exactSpanKeys = input.exactSpanKeys ?? new Set<string>();
  const maxOps = input.maxScanOpsBudget ?? 1_500_000;
  let scanOps = 0;
  let incomplete = false;
  let incompleteReason: string | null = null;

  const hypotheses: EnglishAdvisoryHypothesis[] = [];

  for (let tokIdx = 0; tokIdx < tokens.length; tokIdx += 1) {
    if (input.signal?.aborted) {
      throw new DOMException('English advisory morphology scan aborted.', 'AbortError');
    }
    const tok = tokens[tokIdx];
    if (!tok.isPureAsciiLexical) continue;

    // Candidate stem lookups for the head (last) token:
    // 1. Direct lowercase match (for sentence-initial capitalization on singular or multiword terms)
    // 2. Plural stripped stems (-s, -es, -ies -> -y)
    const stemLookups: Array<{
      stemLower: string;
      pluralKind: 'none' | 'plural-s' | 'plural-es' | 'plural-ies-to-y';
      ruleId: string;
    }> = [
      {
        stemLower: tok.lowerSurface,
        pluralKind: 'none',
        ruleId: 'en-sentence-initial-case',
      },
      ...deriveSingularCandidatesFromPluralToken(tok.lowerSurface).map((c) => ({
        stemLower: c.singular,
        pluralKind: c.kind,
        ruleId: c.ruleId,
      })),
    ];

    const matchesBySpan = new Map<
      string,
      {
        start: number;
        end: number;
        analyses: EnglishAdvisoryAnalysisOption[];
        hasProtectedBase: boolean;
      }
    >();

    for (const lookup of stemLookups) {
      scanOps += 1;
      if (scanOps > maxOps) {
        incomplete = true;
        incompleteReason = `English advisory morphology scan exceeded bounded operation cap (${maxOps.toLocaleString('en-US')}).`;
        break;
      }

      const bases = indexByLastToken.get(lookup.stemLower);
      if (!bases || bases.length === 0) continue;

      for (const base of bases) {
        const prefixLen = base.prefixLower.length;
        if (tokIdx - prefixLen < 0) continue;

        const firstTok = tokens[tokIdx - prefixLen];
        let prefixOk = true;
        for (let p = 0; p < prefixLen; p += 1) {
          const curr = tokens[tokIdx - prefixLen + p];
          if (!curr.isPureAsciiLexical || curr.lowerSurface !== base.prefixLower[p]) {
            prefixOk = false;
            break;
          }
          const next = tokens[tokIdx - prefixLen + p + 1];
          const gap = input.text.slice(curr.end, next.start);
          if (!/^[ \t]+$/.test(gap)) {
            prefixOk = false;
            break;
          }
        }
        if (!prefixOk) continue;

        const spanStart = firstTok.start;
        const spanEnd = tok.end;
        const spanKey = `${spanStart}:${spanEnd}`;
        if (exactSpanKeys.has(spanKey)) continue;
        if (
          input.parsedDocument &&
          !isSpanEligibleInDocument(spanStart, spanEnd, input.parsedDocument)
        ) {
          continue;
        }
        const boundary = checkScientificBoundary(input.text, spanStart, spanEnd);
        if (!boundary.allowed || boundary.provisionalHyphen) continue;

        const rawSurface = input.text.slice(spanStart, spanEnd);
        if (rawSurface === base.expr.text) continue; // exact match already handled by exact matcher

        // Check whether case difference is valid:
        // If pluralKind === 'none', we ONLY allow sentence/line-initial capitalization where the first letter is uppercase
        const isFirstInitialCap =
          firstTok.isSentenceOrLineInitial &&
          /^[A-Z][a-z]+$/.test(firstTok.surface) &&
          (prefixLen > 0
            ? firstTok.lowerSurface === base.prefixLower[0]
            : lookup.stemLower === base.lastTokenLower);

        // Ensure non-first tokens match exact lowercase of base tokens (except the plural suffix on the last token)
        let internalCaseMatchesBase = true;
        const baseTokens = base.expr.text.trim().split(/\s+/).filter(Boolean);
        for (let p = 0; p < prefixLen; p += 1) {
          const curr = tokens[tokIdx - prefixLen + p];
          if (p === 0) {
            if (curr.surface !== baseTokens[0] && !isFirstInitialCap) {
              internalCaseMatchesBase = false;
              break;
            }
          } else if (curr.surface !== baseTokens[p]) {
            internalCaseMatchesBase = false;
            break;
          }
        }
        if (!internalCaseMatchesBase) continue;

        if (lookup.pluralKind === 'none') {
          if (!isFirstInitialCap) continue;
        } else {
          // For plural last token: if prefixLen === 0, either exact lowercase stem or sentence-initial capitalized stem
          if (prefixLen === 0) {
            const expectedExactStem = baseTokens[0].slice(0, 1);
            if (tok.surface[0] !== expectedExactStem && !isFirstInitialCap) {
              continue;
            }
          } else {
            // Last token in a multiword phrase must start with the same case as the base's last token
            const baseLast = baseTokens[baseTokens.length - 1];
            if (tok.surface[0] !== baseLast[0]) {
              continue;
            }
          }
        }

        const inflectionKind: EnglishAdvisoryInflectionKind =
          lookup.pluralKind === 'none'
            ? 'sentence-initial-capitalization'
            : isFirstInitialCap && rawSurface[0] !== base.expr.text[0]
              ? 'sentence-initial-and-plural'
              : lookup.pluralKind;

        const ruleId =
          inflectionKind === 'sentence-initial-and-plural'
            ? `${lookup.ruleId}+sentence-initial`
            : lookup.ruleId;

        const group = matchesBySpan.get(spanKey) ?? {
          start: spanStart,
          end: spanEnd,
          analyses: [],
          hasProtectedBase: false,
        };
        group.analyses.push({
          baseExpressionId: base.expr.id,
          baseConceptId: base.expr.conceptId,
          baseText: base.expr.text,
          inflectionKind,
          ruleId,
          protectedByAssertion: base.protectedByAssertion,
        });
        if (base.protectedByAssertion) {
          group.hasProtectedBase = true;
        }
        matchesBySpan.set(spanKey, group);
      }
    }

    if (incomplete) break;

    const sortedKeys = Array.from(matchesBySpan.keys()).sort(compareCodeUnits);
    for (const spanKey of sortedKeys) {
      const group = matchesBySpan.get(spanKey)!;
      if (input.occurrenceTracker) {
        input.occurrenceTracker.add(group.start, group.end);
      }
      const rawSurface = input.text.slice(group.start, group.end);
      const sortedAnalyses = [...group.analyses].sort(
        (a, b) =>
          compareCodeUnits(a.baseExpressionId, b.baseExpressionId) ||
          compareCodeUnits(a.ruleId, b.ruleId),
      );
      const uniqueExprIds = Array.from(
        new Set(sortedAnalyses.map((a) => a.baseExpressionId)),
      ).sort(compareCodeUnits);
      const uniqueConceptIds = Array.from(
        new Set(sortedAnalyses.map((a) => a.baseConceptId)),
      ).sort(compareCodeUnits);
      const ambiguous = uniqueConceptIds.length > 1;
      const resolvedConceptId = uniqueConceptIds.length === 1 ? uniqueConceptIds[0] : null;
      const summary = sortedAnalyses
        .map((a) => `"${a.baseText}" [${a.ruleId}]`)
        .join('; ');

      hypotheses.push({
        id: `enmorph:${group.start}:${group.end}`,
        start: group.start,
        end: group.end,
        surface: rawSurface,
        policyVersion: ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION,
        advisoryOnly: true,
        possibleBaseExpressionIds: uniqueExprIds,
        possibleBaseConceptIds: uniqueConceptIds,
        resolvedConceptId,
        ambiguous,
        protectedByAssertion: group.hasProtectedBase,
        analyses: sortedAnalyses,
        rationale: ambiguous
          ? `Advisory English inflection/capitalization hypothesis "${rawSurface}" maps to multiple concepts (${uniqueConceptIds.join(', ')}); manual disambiguation required.`
          : `Advisory English inflection/capitalization hypothesis (${ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION}): "${rawSurface}" aligns with registered base ${summary}.`,
      });
    }
  }

  hypotheses.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));

  return {
    policyVersion: ENGLISH_ADVISORY_MORPHOLOGY_POLICY_VERSION,
    hypotheses,
    incomplete,
    incompleteReason,
  };
}
