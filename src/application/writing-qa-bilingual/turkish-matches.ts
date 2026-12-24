import {
  analyzeTurkishMorphologyAndExact,
  type TurkishMorphologyContext,
} from '../turkish-morphology';
import {
  tokenizeTurkishDocument,
  turkishComparisonKey,
  type TurkishToken,
} from '../turkish-tokenizer';
import {
  buildProtectedExpressionIdSet,
  overlapsProtectedSpan,
  type ProtectedSpanRange,
} from '../writing-qa-terminology';
import type { ParsedDocument } from '../../domain/document-input';
import {
  type Expression,
  type LibrarySnapshot,
} from '../../domain/schema';
import type { BilingualAdvisoryTargetMatch } from './contracts';

export function findTurkishCaseInsensitiveLexicalMatches(input: {
  readonly text: string;
  readonly tokens: readonly TurkishToken[];
  readonly expressions: readonly Expression[];
  readonly assertions: LibrarySnapshot['assertions'];
  readonly exactSpanKeys: ReadonlySet<string>;
  readonly protectedExprIds?: ReadonlySet<string>;
}): BilingualAdvisoryTargetMatch[] {
  const results: BilingualAdvisoryTargetMatch[] = [];
  const trExprs = input.expressions.filter((e) => {
    if (e.language.kind !== 'language' || e.language.tag !== 'tr') return false;
    const parts = e.text.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0 || parts.length > 8) return false;
    // Never fold ALL-CAPS acronyms or symbols with digits
    return parts.every(
      (p) => /^[\p{L}\p{M}]+$/u.test(p) && !/^[A-ZÇĞIİÖŞÜ]+$/.test(p),
    );
  });

  if (trExprs.length === 0 || input.tokens.length === 0) return results;

  const protectedExprIds =
    input.protectedExprIds ?? buildProtectedExpressionIdSet(trExprs, input.assertions);

  for (const expr of trExprs) {
    const partsLower = expr.text
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => turkishComparisonKey(p));
    const len = partsLower.length;
    const isProtected = protectedExprIds.has(expr.id);

    for (let i = 0; i <= input.tokens.length - len; i += 1) {
      const firstTok = input.tokens[i];
      const lastTok = input.tokens[i + len - 1];
      if (
        firstTok.sectionIndex !== lastTok.sectionIndex ||
        firstTok.sentenceId !== lastTok.sentenceId
      ) {
        continue;
      }
      let ok = true;
      for (let k = 0; k < len; k += 1) {
        const tok = input.tokens[i + k];
        if (tok.isSymbolOrAcronym || turkishComparisonKey(tok.surface) !== partsLower[k]) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      const start = firstTok.start;
      const end = lastTok.end;
      if (input.exactSpanKeys.has(`${start}:${end}`)) continue;
      const surface = input.text.slice(start, end);
      if (surface === expr.text) continue;

      results.push({
        conceptId: expr.conceptId,
        start,
        end,
        surface,
        expressionIds: [expr.id],
        protectedOverlap: isProtected,
        rationale: `Turkish case-normalized surface "${surface}" aligns with registered base "${expr.text}".`,
        isMorphInflected: false,
      });
    }
  }
  return results;
}

export async function analyzeTargetTurkishMorphologyAndCase(params: {
  readonly snapshot: LibrarySnapshot;
  readonly targetText: string;
  readonly targetDoc: ParsedDocument;
  readonly targetProtectedSpans: readonly ProtectedSpanRange[];
  readonly selectedExpressions: readonly Expression[];
  readonly selectedExpressionIds?: readonly string[] | null;
  readonly exactTargetSpanKeys: ReadonlySet<string>;
  readonly maxFindings: number;
  readonly precomputedTurkishContext?: TurkishMorphologyContext;
  readonly protectedExprIds?: ReadonlySet<string>;
  readonly signal?: AbortSignal;
  readonly recordGlossary: (conceptId: string, surface: string, ambiguous: boolean) => void;
  readonly targetConceptIds: Set<string>;
  readonly targetInflectedMatchesByConcept: Map<string, BilingualAdvisoryTargetMatch>;
}): Promise<void> {
  const trTok = tokenizeTurkishDocument(params.targetDoc, { signal: params.signal });
  const trMorph = await analyzeTurkishMorphologyAndExact({
    snapshot: params.snapshot,
    parsedDocument: params.targetDoc,
    tokens: trTok.tokens,
    mode: 'tr',
    includeMorphologyHypotheses: true,
    includeEnglishExactInMixed: false,
    selectedExpressionIds: params.selectedExpressionIds,
    maxOccurrences: Math.max(100, params.maxFindings),
    precomputedContext: params.precomputedTurkishContext,
    signal: params.signal,
  });

  for (const hyp of trMorph.morphologyHypotheses) {
    if (hyp.exactRegisteredOverlap) continue;
    const isAmbig = hyp.possibleBaseConceptIds.length > 1;
    for (const cid of hyp.possibleBaseConceptIds) {
      params.recordGlossary(cid, hyp.surface, isAmbig);
    }
    if (!isAmbig && hyp.possibleBaseConceptIds.length === 1) {
      const cid = hyp.possibleBaseConceptIds[0];
      if (!params.targetInflectedMatchesByConcept.has(cid)) {
        params.targetInflectedMatchesByConcept.set(cid, {
          conceptId: cid,
          start: hyp.start,
          end: hyp.end,
          surface: hyp.surface,
          expressionIds: hyp.possibleBaseExpressionIds,
          protectedOverlap:
            hyp.protectedByAssertion ||
            overlapsProtectedSpan(hyp.start, hyp.end, params.targetProtectedSpans),
          rationale: hyp.rationale,
          isMorphInflected: true,
        });
      }
    }
  }

  const caseMatches = findTurkishCaseInsensitiveLexicalMatches({
    text: params.targetText,
    tokens: trTok.tokens,
    expressions: params.selectedExpressions,
    assertions: params.snapshot.assertions,
    exactSpanKeys: params.exactTargetSpanKeys,
    protectedExprIds: params.protectedExprIds ?? params.precomputedTurkishContext?.protectedExprIds,
  });
  for (const cm of caseMatches) {
    params.recordGlossary(cm.conceptId, cm.surface, false);
    params.targetConceptIds.add(cm.conceptId);
  }
}

export async function analyzeSourceTurkishMorphologyAndCase(params: {
  readonly snapshot: LibrarySnapshot;
  readonly sourceText: string;
  readonly sourceDoc: ParsedDocument;
  readonly selectedExpressions: readonly Expression[];
  readonly selectedExpressionIds?: readonly string[] | null;
  readonly exactSourceSpanKeys: ReadonlySet<string>;
  readonly maxFindings: number;
  readonly precomputedTurkishContext?: TurkishMorphologyContext;
  readonly protectedExprIds?: ReadonlySet<string>;
  readonly signal?: AbortSignal;
  readonly recordGlossary: (conceptId: string, surface: string, ambiguous: boolean) => void;
  readonly sourceConceptIds: Set<string>;
}): Promise<void> {
  const trTok = tokenizeTurkishDocument(params.sourceDoc, { signal: params.signal });
  const trMorph = await analyzeTurkishMorphologyAndExact({
    snapshot: params.snapshot,
    parsedDocument: params.sourceDoc,
    tokens: trTok.tokens,
    mode: 'tr',
    includeMorphologyHypotheses: true,
    includeEnglishExactInMixed: false,
    selectedExpressionIds: params.selectedExpressionIds,
    maxOccurrences: Math.max(100, params.maxFindings),
    precomputedContext: params.precomputedTurkishContext,
    signal: params.signal,
  });

  for (const hyp of trMorph.morphologyHypotheses) {
    if (hyp.exactRegisteredOverlap) continue;
    const isAmbig = hyp.possibleBaseConceptIds.length > 1;
    for (const cid of hyp.possibleBaseConceptIds) {
      params.recordGlossary(cid, hyp.surface, isAmbig);
    }
    if (!isAmbig && hyp.possibleBaseConceptIds.length === 1) {
      params.sourceConceptIds.add(hyp.possibleBaseConceptIds[0]);
    }
  }

  const caseMatches = findTurkishCaseInsensitiveLexicalMatches({
    text: params.sourceText,
    tokens: trTok.tokens,
    expressions: params.selectedExpressions,
    assertions: params.snapshot.assertions,
    exactSpanKeys: params.exactSourceSpanKeys,
    protectedExprIds: params.protectedExprIds ?? params.precomputedTurkishContext?.protectedExprIds,
  });
  for (const cm of caseMatches) {
    params.recordGlossary(cm.conceptId, cm.surface, false);
    params.sourceConceptIds.add(cm.conceptId);
  }
}
