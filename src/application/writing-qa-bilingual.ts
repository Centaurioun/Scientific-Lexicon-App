import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
} from '@/adapters/matching/registered-matcher';
import { analyzeTurkishMorphologyAndExact } from '@/application/turkish-morphology';
import {
  tokenizeTurkishDocument,
  turkishComparisonKey,
  type TurkishToken,
} from '@/application/turkish-tokenizer';
import {
  overlapsProtectedSpan,
  parseQaDocument,
  runTerminologyQaCheck,
  selectBoundedCanonicalExpressions,
  type ProtectedSpanRange,
} from '@/application/writing-qa-terminology';
import {
  isSpanEligibleForNumericOrStatisticalQa,
  isSpanEligibleInDocument,
  type ParsedDocument,
} from '@/domain/document-input';
import {
  activeCanonicalExpressions,
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtected,
  type Expression,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  compareQaFindings,
  parseQaFinding,
  WRITING_QA_LIMITS,
  type QaDocumentFormat,
  type QaFinding,
  type QaGlossaryEntry,
  type QaLanguage,
  type QaPairedSegment,
  type QaSectionScope,
} from '@/domain/writing-qa';

export interface BilingualQaInput {
  readonly snapshot: LibrarySnapshot;
  readonly format: QaDocumentFormat;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage;
  readonly segments: readonly QaPairedSegment[];
  readonly selectedExpressionIds?: readonly string[] | null;
  readonly enableBilingualTerminology: boolean;
  readonly enableSurfaceChecks: boolean;
  /** Opt-in metadata-gated Turkish morphology (default tr-morph-v3) and Turkish sentence-initial case matching in Paired EN/TR mode. */
  readonly enableTurkishMorphologyAdvisories?: boolean;
  /** B1-06/B1-07: Opt-in advisory English morphology (en-morph-v1) in Paired EN/TR mode. */
  readonly enableEnglishAdvisoryMorphology?: boolean;
  /** B1-09: Opt-in academic Markdown dialect exclusion (md-academic-v1). */
  readonly enableAcademicMarkupExclusion?: boolean;
  readonly maxFindings: number;
  readonly signal?: AbortSignal;
}

export interface BilingualQaOutput {
  readonly parserVersion: string;
  readonly matcherVersion: string;
  readonly selectedExpressionCount: number;
  readonly excludedExpressionCount: number;
  readonly findings: readonly QaFinding[];
  readonly scopedGlossary: readonly QaGlossaryEntry[];
  readonly localizedNumericEquivalencesObserved: number;
  readonly protectedCoverageComplete?: boolean;
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

interface SurfaceToken {
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly normalizedKey: string;
}

const PLACEHOLDER_RE = /(\{\{[^{}\s]+\}\}|\{[^{}\s]+\}|\[[^\[\]\s]+\]|<[A-Za-z][A-Za-z0-9_-]*>)/g;

function extractPlaceholders(text: string, parsedDoc: ParsedDocument): SurfaceToken[] {
  const tokens: SurfaceToken[] = [];
  PLACEHOLDER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PLACEHOLDER_RE.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (!isSpanEligibleInDocument(start, end, parsedDoc)) continue;
    tokens.push({
      start,
      end,
      surface: m[0],
      normalizedKey: m[0],
    });
  }
  return tokens;
}

interface NumericSurfaceToken extends SurfaceToken {
  readonly ambiguousSeparator: ',' | '.' | null;
  readonly groupSeparatorUsed: ',' | '.' | null;
}

const DISALLOWED_NUM_LEFT_RE = /^[A-Za-z0-9_\u00C0-\u024F]$/;
const DISALLOWED_NUM_ID_BEFORE_MINUS_RE = /^[A-Za-z0-9_\u00C0-\u024F-]$/;
const DISALLOWED_NUM_RIGHT_RE = /^[A-Za-z0-9_\u00C0-\u024F]$/;
const NUMERIC_CANDIDATE_RE = /%\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*%?/g;

function normalizeNumericSurface(surface: string): {
  readonly normalizedKey: string;
  readonly ambiguousSeparator: ',' | '.' | null;
  readonly groupSeparatorUsed: ',' | '.' | null;
} {
  const hasLeadingMinus = surface.startsWith('-');
  const unsigned = hasLeadingMinus ? surface.slice(1) : surface;
  const isPercent = unsigned.startsWith('%') || unsigned.endsWith('%');
  const core = unsigned.replace(/^%|%$/g, '');
  const prefix = `${isPercent ? 'pct:' : 'num:'}${hasLeadingMinus ? '-' : ''}`;

  const seps = core.match(/[.,]/g);
  if (!seps || seps.length === 0) {
    return {
      normalizedKey: `${prefix}${core}`,
      ambiguousSeparator: null,
      groupSeparatorUsed: null,
    };
  }

  const parts = core.split(/[.,]/);
  if (seps.length === 1 && parts.length === 2) {
    const sep = seps[0] as ',' | '.';
    const [intPart, fracPart] = parts;
    const isAmbiguousGroupedOrDecimal =
      !/^0+$/.test(intPart) && intPart.length <= 3 && fracPart.length === 3;
    return {
      normalizedKey: `${prefix}${intPart}.${fracPart}`,
      ambiguousSeparator: isAmbiguousGroupedOrDecimal ? sep : null,
      groupSeparatorUsed: null,
    };
  }

  // Multi-separator: either repeated identical thousands separators (1,000,000) or mixed thousands + decimal (1,234.56)
  const lastSep = seps[seps.length - 1] as ',' | '.';
  const priorSeps = seps.slice(0, -1);
  const firstSep = priorSeps[0] as ',' | '.';
  const allSameSep = seps.every((s) => s === firstSep);
  const leadingOk = !/^0+$/.test(parts[0]) && parts[0].length <= 3;

  if (allSameSep && leadingOk && parts.slice(1).every((p) => p.length === 3)) {
    return {
      normalizedKey: `${prefix}${parts.join('')}`,
      ambiguousSeparator: null,
      groupSeparatorUsed: firstSep,
    };
  }

  if (
    lastSep !== firstSep &&
    priorSeps.every((s) => s === firstSep) &&
    leadingOk &&
    parts.slice(1, -1).every((p) => p.length === 3)
  ) {
    return {
      normalizedKey: `${prefix}${parts.slice(0, -1).join('')}.${parts[parts.length - 1]}`,
      ambiguousSeparator: null,
      groupSeparatorUsed: firstSep,
    };
  }

  return {
    normalizedKey: `${prefix}${core}`,
    ambiguousSeparator: null,
    groupSeparatorUsed: null,
  };
}

function extractNumericTokens(
  text: string,
  parsedDoc: ParsedDocument,
  placeholderTokens: readonly SurfaceToken[],
): NumericSurfaceToken[] {
  const tokens: NumericSurfaceToken[] = [];
  NUMERIC_CANDIDATE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUMERIC_CANDIDATE_RE.exec(text)) !== null) {
    let start = m.index;
    const end = start + m[0].length;
    if (!isSpanEligibleForNumericOrStatisticalQa(start, end, parsedDoc)) continue;
    // Skip numbers inside placeholders
    if (placeholderTokens.some((p) => start >= p.start && end <= p.end)) continue;
    // Skip numbers glued to letters/identifiers (e.g. p53, HLA-B27, CD4+, 1.5e-3)
    const leftChar = start > 0 ? text.slice(start - 1, start) : '';
    const rightChar = end < text.length ? text.slice(end, end + 1) : '';
    if (rightChar && DISALLOWED_NUM_RIGHT_RE.test(rightChar)) continue;
    if (leftChar === '-') {
      const beforeMinus = start >= 2 ? text.slice(start - 2, start - 1) : '';
      if (beforeMinus && DISALLOWED_NUM_ID_BEFORE_MINUS_RE.test(beforeMinus)) continue;
      if (!m[0].startsWith('%')) {
        start -= 1;
      }
    } else if (leftChar && DISALLOWED_NUM_LEFT_RE.test(leftChar)) {
      continue;
    }

    const surface = text.slice(start, end);
    const meta = normalizeNumericSurface(surface);
    tokens.push({
      start,
      end,
      surface,
      normalizedKey: meta.normalizedKey,
      ambiguousSeparator: meta.ambiguousSeparator,
      groupSeparatorUsed: meta.groupSeparatorUsed,
    });
  }
  return tokens;
}

function getExpressionsForLanguage(
  conceptExprs: readonly Expression[],
  language: QaLanguage,
): Expression[] {
  if (language === 'undetermined') return [];
  return conceptExprs.filter(
    (e) => e.language.kind === 'language' && e.language.tag === language,
  );
}

function getUnambiguousPreferredForLanguage(
  conceptExprs: readonly Expression[],
  language: QaLanguage,
): string | null {
  const langExprs = getExpressionsForLanguage(conceptExprs, language).filter(
    (e) => e.role === 'preferred',
  );
  const unique = Array.from(new Set(langExprs.map((e) => e.text))).sort(compareCodeUnits);
  return unique.length === 1 ? unique[0] : null;
}

interface CrossSegmentUse {
  readonly segmentId: string;
  readonly section: QaSectionScope;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly expressionIds: readonly string[];
  readonly protectedOverlap: boolean;
}

interface BilingualAdvisoryTargetMatch {
  readonly conceptId: string;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly expressionIds: readonly string[];
  readonly protectedOverlap: boolean;
  readonly rationale: string;
  readonly isMorphInflected: boolean;
}

function findTurkishCaseInsensitiveLexicalMatches(input: {
  readonly text: string;
  readonly tokens: readonly TurkishToken[];
  readonly expressions: readonly Expression[];
  readonly assertions: LibrarySnapshot['assertions'];
  readonly exactSpanKeys: ReadonlySet<string>;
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

  for (const expr of trExprs) {
    const partsLower = expr.text
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => turkishComparisonKey(p));
    const len = partsLower.length;
    const isProtected = isExpressionProtected(expr, input.assertions);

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

export async function runBilingualConsistencyQaCheck(
  input: BilingualQaInput,
): Promise<BilingualQaOutput> {
  if (input.signal?.aborted) {
    throw new DOMException('Writing QA bilingual check aborted.', 'AbortError');
  }
  if (input.segments.length > WRITING_QA_LIMITS.maxPairedSegments) {
    throw new RangeError(
      `Paired segment count (${input.segments.length}) exceeds maximum ${WRITING_QA_LIMITS.maxPairedSegments}.`,
    );
  }

  const { selected, excludedExpressionCount } = selectBoundedCanonicalExpressions(
    input.snapshot,
    input.selectedExpressionIds,
  );

  const exprsByConcept = new Map<string, Expression[]>();
  const protectedExprIds = new Set<string>();
  for (const expr of activeCanonicalExpressions(input.snapshot)) {
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
    if (isExpressionProtected(expr, input.snapshot.assertions)) {
      protectedExprIds.add(expr.id);
    }
  }

  const findings: QaFinding[] = [];
  let incomplete = false;
  let incompleteReason: string | null = null;
  let localizedNumericEquivalencesObserved = 0;
  let protectedCoverageComplete = true;

  const pushFinding = (candidate: QaFinding): boolean => {
    if (findings.length >= input.maxFindings) {
      incomplete = true;
      incompleteReason =
        incompleteReason ??
        `Findings budget (${input.maxFindings.toLocaleString('en-US')}) reached during bilingual consistency QA.`;
      return false;
    }
    findings.push(candidate);
    return true;
  };

  // Track glossary & cross-segment variant consistency per (conceptId, side)
  const glossaryObserved = new Map<
    string,
    { surfaces: Set<string>; count: number; ambiguous: boolean }
  >();
  const crossSegmentSourceUses = new Map<string, CrossSegmentUse[]>();
  const crossSegmentTargetUses = new Map<string, CrossSegmentUse[]>();

  const recordGlossary = (conceptId: string, surface: string, ambiguous: boolean) => {
    const entry = glossaryObserved.get(conceptId) ?? {
      surfaces: new Set<string>(),
      count: 0,
      ambiguous: false,
    };
    entry.surfaces.add(surface);
    entry.count += 1;
    if (ambiguous) entry.ambiguous = true;
    glossaryObserved.set(conceptId, entry);
  };

  let parserVersion = input.format === 'markdown' ? 'md-conservative-v1' : 'txt-utf8-v1';

  for (const seg of input.segments) {
    if (input.signal?.aborted) {
      throw new DOMException('Writing QA bilingual check aborted.', 'AbortError');
    }
    if (incomplete) break;

    const sourceDoc = parseQaDocument(seg.sourceText, input.format, {
      enableAcademicMarkupExclusion: input.enableAcademicMarkupExclusion,
    });
    const targetDoc = parseQaDocument(seg.targetText, input.format, {
      enableAcademicMarkupExclusion: input.enableAcademicMarkupExclusion,
    });
    parserVersion = sourceDoc.parserVersion;

    // 1. Bilingual Terminology Consistency
    if (input.enableBilingualTerminology) {
      if (input.sourceLanguage === 'undetermined' || input.targetLanguage === 'undetermined') {
        const ok = pushFinding(
          parseQaFinding({
            key: `bi-lang-undet:${seg.id}`,
            category: 'bilingual',
            kind: 'bilingual-cannot-assess',
            severity: 'info',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            side: 'pair',
            segmentId: seg.id,
            section: seg.section,
            sourceSpan: null,
            targetSpan: null,
            missingSpanReason:
              'Source or target language is declared as undetermined; bilingual terminology equivalence cannot be assessed without explicit languages.',
            observedSurface: '',
            conceptIds: [],
            expressionIds: [],
            ruleIds: [],
            phraseIds: [],
            protectedOverlap: false,
            suggestedForm: null,
            rationale:
              'Bilingual terminology assessment skipped for this paired segment because source or target language is undetermined.',
          }),
        );
        if (!ok) break;
      } else {
        const srcOut = await runTerminologyQaCheck({
          snapshot: input.snapshot,
          text: seg.sourceText,
          format: input.format,
          language: input.sourceLanguage,
          section: seg.section,
          side: 'source',
          segmentId: seg.id,
          maxFindings: Math.max(1, input.maxFindings - findings.length),
          selectedExpressionIds: input.selectedExpressionIds,
          parsedDocument: sourceDoc,
          enableOccurrences: false,
          enableConsistency: false,
          enableEnglishAdvisoryMorphology:
            input.enableEnglishAdvisoryMorphology === true && input.sourceLanguage === 'en',
          signal: input.signal,
        });
        if (srcOut.incomplete) {
          incomplete = true;
          incompleteReason = srcOut.incompleteReason;
          break;
        }

        const tgtOut = await runTerminologyQaCheck({
          snapshot: input.snapshot,
          text: seg.targetText,
          format: input.format,
          language: input.targetLanguage,
          section: seg.section,
          side: 'target',
          segmentId: seg.id,
          maxFindings: Math.max(1, input.maxFindings - findings.length),
          selectedExpressionIds: input.selectedExpressionIds,
          parsedDocument: targetDoc,
          enableOccurrences: false,
          enableConsistency: false,
          enableEnglishAdvisoryMorphology:
            input.enableEnglishAdvisoryMorphology === true && input.targetLanguage === 'en',
          signal: input.signal,
        });
        if (tgtOut.incomplete) {
          incomplete = true;
          incompleteReason = tgtOut.incompleteReason;
          break;
        }

        const srcProtected: readonly ProtectedSpanRange[] = srcOut.protectedSpans;
        const tgtProtected: readonly ProtectedSpanRange[] = tgtOut.protectedSpans;
        if (
          srcOut.protectedCoverage.status !== 'complete' ||
          tgtOut.protectedCoverage.status !== 'complete'
        ) {
          protectedCoverageComplete = false;
        }

        const sourceConceptIds = new Set<string>();
        const targetConceptIds = new Set<string>();
        const targetInflectedMatchesByConcept = new Map<string, BilingualAdvisoryTargetMatch>();

        for (const occ of srcOut.occurrences) {
          const isAmbig = occ.state === 'ambiguous' || occ.conceptIds.length > 1;
          for (const cid of occ.conceptIds) {
            recordGlossary(cid, occ.surface, isAmbig);
          }
          if (!isAmbig && occ.resolvedConceptId) {
            sourceConceptIds.add(occ.resolvedConceptId);
            const list = crossSegmentSourceUses.get(occ.resolvedConceptId) ?? [];
            list.push({
              segmentId: seg.id,
              section: seg.section,
              start: occ.start,
              end: occ.end,
              surface: occ.surface,
              expressionIds: occ.expressionIds,
              protectedOverlap: overlapsProtectedSpan(occ.start, occ.end, srcProtected),
            });
            crossSegmentSourceUses.set(occ.resolvedConceptId, list);
          }
        }

        for (const occ of tgtOut.occurrences) {
          const isAmbig = occ.state === 'ambiguous' || occ.conceptIds.length > 1;
          for (const cid of occ.conceptIds) {
            recordGlossary(cid, occ.surface, isAmbig);
          }
          if (!isAmbig && occ.resolvedConceptId) {
            if (occ.state === 'possible-new-form') {
              // English advisory morphology match on target side
              if (!targetInflectedMatchesByConcept.has(occ.resolvedConceptId)) {
                targetInflectedMatchesByConcept.set(occ.resolvedConceptId, {
                  conceptId: occ.resolvedConceptId,
                  start: occ.start,
                  end: occ.end,
                  surface: occ.surface,
                  expressionIds: occ.expressionIds,
                  protectedOverlap: overlapsProtectedSpan(occ.start, occ.end, tgtProtected),
                  rationale: `Target surface "${occ.surface}" aligns with registered English base form via advisory morphology (en-morph-v1).`,
                  isMorphInflected: true,
                });
              }
            } else {
              targetConceptIds.add(occ.resolvedConceptId);
              const list = crossSegmentTargetUses.get(occ.resolvedConceptId) ?? [];
              list.push({
                segmentId: seg.id,
                section: seg.section,
                start: occ.start,
                end: occ.end,
                surface: occ.surface,
                expressionIds: occ.expressionIds,
                protectedOverlap: overlapsProtectedSpan(occ.start, occ.end, tgtProtected),
              });
              crossSegmentTargetUses.set(occ.resolvedConceptId, list);
            }
          }
        }

        // Opt-in Turkish morphology uses the active metadata-gated tr-morph-v3 policy.
        if (input.enableTurkishMorphologyAdvisories === true) {
          if (input.targetLanguage === 'tr' && seg.targetText.trim().length > 0) {
            const trTok = tokenizeTurkishDocument(targetDoc, { signal: input.signal });
            const trMorph = await analyzeTurkishMorphologyAndExact({
              snapshot: input.snapshot,
              parsedDocument: targetDoc,
              tokens: trTok.tokens,
              mode: 'tr',
              includeMorphologyHypotheses: true,
              includeEnglishExactInMixed: false,
              selectedExpressionIds: input.selectedExpressionIds,
              maxOccurrences: Math.max(100, input.maxFindings),
              signal: input.signal,
            });
            for (const hyp of trMorph.morphologyHypotheses) {
              if (hyp.exactRegisteredOverlap) continue;
              const isAmbig = hyp.possibleBaseConceptIds.length > 1;
              for (const cid of hyp.possibleBaseConceptIds) {
                recordGlossary(cid, hyp.surface, isAmbig);
              }
              if (!isAmbig && hyp.possibleBaseConceptIds.length === 1) {
                const cid = hyp.possibleBaseConceptIds[0];
                if (!targetInflectedMatchesByConcept.has(cid)) {
                  targetInflectedMatchesByConcept.set(cid, {
                    conceptId: cid,
                    start: hyp.start,
                    end: hyp.end,
                    surface: hyp.surface,
                    expressionIds: hyp.possibleBaseExpressionIds,
                    protectedOverlap:
                      hyp.protectedByAssertion ||
                      overlapsProtectedSpan(hyp.start, hyp.end, tgtProtected),
                    rationale: hyp.rationale,
                    isMorphInflected: true,
                  });
                }
              }
            }
            const exactTargetSpanKeys = new Set(
              tgtOut.occurrences.map((o) => `${o.start}:${o.end}`),
            );
            const caseMatches = findTurkishCaseInsensitiveLexicalMatches({
              text: seg.targetText,
              tokens: trTok.tokens,
              expressions: selected,
              assertions: input.snapshot.assertions,
              exactSpanKeys: exactTargetSpanKeys,
            });
            for (const cm of caseMatches) {
              recordGlossary(cm.conceptId, cm.surface, false);
              targetConceptIds.add(cm.conceptId);
            }
          }

          if (input.sourceLanguage === 'tr' && seg.sourceText.trim().length > 0) {
            const trTok = tokenizeTurkishDocument(sourceDoc, { signal: input.signal });
            const trMorph = await analyzeTurkishMorphologyAndExact({
              snapshot: input.snapshot,
              parsedDocument: sourceDoc,
              tokens: trTok.tokens,
              mode: 'tr',
              includeMorphologyHypotheses: true,
              includeEnglishExactInMixed: false,
              selectedExpressionIds: input.selectedExpressionIds,
              maxOccurrences: Math.max(100, input.maxFindings),
              signal: input.signal,
            });
            for (const hyp of trMorph.morphologyHypotheses) {
              if (hyp.exactRegisteredOverlap) continue;
              const isAmbig = hyp.possibleBaseConceptIds.length > 1;
              for (const cid of hyp.possibleBaseConceptIds) {
                recordGlossary(cid, hyp.surface, isAmbig);
              }
              if (!isAmbig && hyp.possibleBaseConceptIds.length === 1) {
                sourceConceptIds.add(hyp.possibleBaseConceptIds[0]);
              }
            }
            const exactSourceSpanKeys = new Set(
              srcOut.occurrences.map((o) => `${o.start}:${o.end}`),
            );
            const caseMatches = findTurkishCaseInsensitiveLexicalMatches({
              text: seg.sourceText,
              tokens: trTok.tokens,
              expressions: selected,
              assertions: input.snapshot.assertions,
              exactSpanKeys: exactSourceSpanKeys,
            });
            for (const cm of caseMatches) {
              recordGlossary(cm.conceptId, cm.surface, false);
              sourceConceptIds.add(cm.conceptId);
            }
          }
        }

        const missingSourceCandidates: Array<{
          conceptId: string;
          start: number;
          end: number;
          surface: string;
          expressionIds: readonly string[];
          protectedOverlap: boolean;
        }> = [];
        const targetOnlyCandidates: Array<{
          conceptId: string;
          start: number;
          end: number;
          surface: string;
          expressionIds: readonly string[];
          protectedOverlap: boolean;
        }> = [];

        // Evaluate every source occurrence
        for (const occ of srcOut.occurrences) {
          const isProt = overlapsProtectedSpan(occ.start, occ.end, srcProtected);

          if (occ.state === 'ambiguous' || !occ.resolvedConceptId) {
            const ok = pushFinding(
              parseQaFinding({
                key: `bi-cannot-hom:${seg.id}:${occ.start}:${occ.end}`,
                category: 'bilingual',
                kind: 'bilingual-cannot-assess',
                severity: 'info',
                advisoryOnly: true,
                autoRewriteForbidden: true,
                side: 'source',
                segmentId: seg.id,
                section: seg.section,
                sourceSpan: { start: occ.start, end: occ.end, surface: occ.surface },
                targetSpan: null,
                missingSpanReason: null,
                observedSurface: occ.surface,
                conceptIds: [...occ.conceptIds],
                expressionIds: [...occ.expressionIds],
                ruleIds: [],
                phraseIds: [],
                protectedOverlap: isProt,
                suggestedForm: null,
                rationale: `Source surface "${occ.surface}" is an ambiguous homonym (${occ.conceptIds.join(', ')}); bilingual equivalence cannot be assessed automatically.`,
              }),
            );
            if (!ok) break;
            continue;
          }

          const cid = occ.resolvedConceptId;
          if (targetConceptIds.has(cid)) {
            // Matched on both sides -> positive parity
            continue;
          }

          // B1-07: Check whether an advisory inflected target hypothesis matched this concept
          const inflectedTarget = targetInflectedMatchesByConcept.get(cid);
          if (inflectedTarget) {
            const combinedExprIds = Array.from(
              new Set([...occ.expressionIds, ...inflectedTarget.expressionIds]),
            ).sort(compareCodeUnits);
            const ok = pushFinding(
              parseQaFinding({
                key: `bi-inflected-tgt:${seg.id}:${cid}:${occ.start}:${occ.end}:${inflectedTarget.start}:${inflectedTarget.end}`,
                category: 'bilingual',
                kind: 'bilingual-possible-inflected-target',
                severity: 'info',
                advisoryOnly: true,
                autoRewriteForbidden: true,
                side: 'pair',
                segmentId: seg.id,
                section: seg.section,
                sourceSpan: { start: occ.start, end: occ.end, surface: occ.surface },
                targetSpan: {
                  start: inflectedTarget.start,
                  end: inflectedTarget.end,
                  surface: inflectedTarget.surface,
                },
                missingSpanReason: null,
                observedSurface: `${occ.surface} ↔ ${inflectedTarget.surface}`,
                conceptIds: [cid],
                expressionIds: combinedExprIds,
                ruleIds: [],
                phraseIds: [],
                protectedOverlap: isProt || inflectedTarget.protectedOverlap,
                suggestedForm: null,
                rationale: `Source concept ${cid} ("${occ.surface}") aligns with inflected target surface "${inflectedTarget.surface}" via read-only advisory morphology (${inflectedTarget.rationale}).`,
              }),
            );
            if (!ok) break;
            continue;
          }

          const conceptExprs = exprsByConcept.get(cid) ?? [];
          const targetLangExprs = getExpressionsForLanguage(conceptExprs, input.targetLanguage);
          const hasSharedExpr = conceptExprs.some((e) => e.language.kind === 'shared');

          if (targetLangExprs.length === 0) {
            // Unavailable target translation OR shared symbol -> cannot-assess (NEVER an error!)
            const ok = pushFinding(
              parseQaFinding({
                key: `bi-cannot-unavail:${seg.id}:${cid}:${occ.start}:${occ.end}`,
                category: 'bilingual',
                kind: 'bilingual-cannot-assess',
                severity: 'info',
                advisoryOnly: true,
                autoRewriteForbidden: true,
                side: 'source',
                segmentId: seg.id,
                section: seg.section,
                sourceSpan: { start: occ.start, end: occ.end, surface: occ.surface },
                targetSpan: null,
                missingSpanReason: null,
                observedSurface: occ.surface,
                conceptIds: [cid],
                expressionIds: [...occ.expressionIds],
                ruleIds: [],
                phraseIds: [],
                protectedOverlap: isProt,
                suggestedForm: null,
                rationale: hasSharedExpr
                  ? `Shared scientific symbol "${occ.surface}" (concept ${cid}) was not matched verbatim on the target side; manual review required (no target-language translation registered).`
                  : `Concept ${cid} ("${occ.surface}") has no registered "${input.targetLanguage}" expression in the canonical library; unavailable translation cannot be assessed as an error.`,
              }),
            );
            if (!ok) break;
            continue;
          }

          // B1-04: If any registered target-language expression for this concept was excluded from the
          // active scan scope (e.g. via selectedExpressionIds or the 1,000-expression cap), emit
          // bilingual-cannot-assess instead of a false bilingual-missing-target-term warning.
          const selectedIdSet = new Set(selected.map((e) => e.id));
          const hasExcludedTargetExpr = targetLangExprs.some((e) => !selectedIdSet.has(e.id));
          if (hasExcludedTargetExpr) {
            const ok = pushFinding(
              parseQaFinding({
                key: `bi-cannot-scope:${seg.id}:${cid}:${occ.start}:${occ.end}`,
                category: 'bilingual',
                kind: 'bilingual-cannot-assess',
                severity: 'info',
                advisoryOnly: true,
                autoRewriteForbidden: true,
                side: 'source',
                segmentId: seg.id,
                section: seg.section,
                sourceSpan: { start: occ.start, end: occ.end, surface: occ.surface },
                targetSpan: null,
                missingSpanReason: null,
                observedSurface: occ.surface,
                conceptIds: [cid],
                expressionIds: [...occ.expressionIds],
                ruleIds: [],
                phraseIds: [],
                protectedOverlap: isProt,
                suggestedForm: null,
                rationale: `Concept ${cid} ("${occ.surface}") has registered "${input.targetLanguage}" expressions that were excluded from the active scan scope; bilingual equivalence cannot be assessed without full concept scope.`,
              }),
            );
            if (!ok) break;
            continue;
          }

          // Registered target-language forms exist and were all in active scan scope, yet none matched on target side
          const preferredTarget =
            isProt || !protectedCoverageComplete
              ? null
              : getUnambiguousPreferredForLanguage(conceptExprs, input.targetLanguage);

          missingSourceCandidates.push({
            conceptId: cid,
            start: occ.start,
            end: occ.end,
            surface: occ.surface,
            expressionIds: occ.expressionIds,
            protectedOverlap: isProt,
          });

          const ok = pushFinding(
            parseQaFinding({
              key: `bi-missing-tgt:${seg.id}:${cid}:${occ.start}:${occ.end}`,
              category: 'bilingual',
              kind: 'bilingual-missing-target-term',
              severity: 'warning',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: 'source',
              segmentId: seg.id,
              section: seg.section,
              sourceSpan: { start: occ.start, end: occ.end, surface: occ.surface },
              targetSpan: null,
              missingSpanReason: null,
              observedSurface: occ.surface,
              conceptIds: [cid],
              expressionIds: [...occ.expressionIds],
              ruleIds: [],
              phraseIds: [],
              protectedOverlap: isProt,
              suggestedForm: preferredTarget,
              rationale: preferredTarget
                ? `Source concept ${cid} ("${occ.surface}") has no matching registered "${input.targetLanguage}" form in the paired target segment; registered preferred target form is "${preferredTarget}".`
                : `Source concept ${cid} ("${occ.surface}") has no matching registered "${input.targetLanguage}" form in the paired target segment (review manually; morphological inflection or paraphrase may apply).`,
            }),
          );
          if (!ok) break;
        }

        // Evaluate target-only occurrences
        for (const occ of tgtOut.occurrences) {
          if (incomplete) break;
          if (occ.state === 'ambiguous' || !occ.resolvedConceptId) continue;
          const cid = occ.resolvedConceptId;
          if (sourceConceptIds.has(cid)) continue;

          const conceptExprs = exprsByConcept.get(cid) ?? [];
          const sourceLangExprs = getExpressionsForLanguage(conceptExprs, input.sourceLanguage);
          if (sourceLangExprs.length === 0) continue;

          const isProt = overlapsProtectedSpan(occ.start, occ.end, tgtProtected);
          const selectedIdSet = new Set(selected.map((e) => e.id));
          const hasExcludedSourceExpr = sourceLangExprs.some((e) => !selectedIdSet.has(e.id));
          if (hasExcludedSourceExpr) {
            const ok = pushFinding(
              parseQaFinding({
                key: `bi-cannot-src-scope:${seg.id}:${cid}:${occ.start}:${occ.end}`,
                category: 'bilingual',
                kind: 'bilingual-cannot-assess',
                severity: 'info',
                advisoryOnly: true,
                autoRewriteForbidden: true,
                side: 'target',
                segmentId: seg.id,
                section: seg.section,
                sourceSpan: null,
                targetSpan: { start: occ.start, end: occ.end, surface: occ.surface },
                missingSpanReason: null,
                observedSurface: occ.surface,
                conceptIds: [cid],
                expressionIds: [...occ.expressionIds],
                ruleIds: [],
                phraseIds: [],
                protectedOverlap: isProt,
                suggestedForm: null,
                rationale: `Concept ${cid} ("${occ.surface}") has registered "${input.sourceLanguage}" expressions that were excluded from the active scan scope; bilingual equivalence cannot be assessed without full concept scope.`,
              }),
            );
            if (!ok) break;
            continue;
          }

          targetOnlyCandidates.push({
            conceptId: cid,
            start: occ.start,
            end: occ.end,
            surface: occ.surface,
            expressionIds: occ.expressionIds,
            protectedOverlap: isProt,
          });

          const ok = pushFinding(
            parseQaFinding({
              key: `bi-tgt-only:${seg.id}:${cid}:${occ.start}:${occ.end}`,
              category: 'bilingual',
              kind: 'bilingual-target-only-term',
              severity: 'advisory',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: 'target',
              segmentId: seg.id,
              section: seg.section,
              sourceSpan: null,
              targetSpan: { start: occ.start, end: occ.end, surface: occ.surface },
              missingSpanReason: null,
              observedSurface: occ.surface,
              conceptIds: [cid],
              expressionIds: [...occ.expressionIds],
              ruleIds: [],
              phraseIds: [],
              protectedOverlap: isProt,
              suggestedForm: null,
              rationale: `Target concept ${cid} ("${occ.surface}") was observed in the target segment without a matching registered "${input.sourceLanguage}" concept in the paired source segment.`,
            }),
          );
          if (!ok) break;
        }

        // Possible terminology mismatch advisory when segment has BOTH missing source concept and unpaired target concept
        if (
          !incomplete &&
          missingSourceCandidates.length > 0 &&
          targetOnlyCandidates.length > 0
        ) {
          const srcCand = missingSourceCandidates[0];
          const tgtCand = targetOnlyCandidates[0];
          const conceptIds = Array.from(new Set([srcCand.conceptId, tgtCand.conceptId])).sort(
            compareCodeUnits,
          );
          const ok = pushFinding(
            parseQaFinding({
              key: `bi-mismatch:${seg.id}:${srcCand.conceptId}:${tgtCand.conceptId}`,
              category: 'bilingual',
              kind: 'bilingual-possible-mismatch',
              severity: 'advisory',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: 'pair',
              segmentId: seg.id,
              section: seg.section,
              sourceSpan: {
                start: srcCand.start,
                end: srcCand.end,
                surface: srcCand.surface,
              },
              targetSpan: {
                start: tgtCand.start,
                end: tgtCand.end,
                surface: tgtCand.surface,
              },
              missingSpanReason: null,
              observedSurface: `${srcCand.surface} ↔ ${tgtCand.surface}`,
              conceptIds,
              expressionIds: Array.from(
                new Set([...srcCand.expressionIds, ...tgtCand.expressionIds]),
              ).sort(compareCodeUnits),
              ruleIds: [],
              phraseIds: [],
              protectedOverlap: srcCand.protectedOverlap || tgtCand.protectedOverlap,
              suggestedForm: null,
              rationale: `Possible terminology mismatch in paired segment "${seg.id}": source concept ${srcCand.conceptId} ("${srcCand.surface}") is absent on the target side while unpaired target concept ${tgtCand.conceptId} ("${tgtCand.surface}") appears.`,
            }),
          );
          if (!ok) break;
        }
      }
    }

    // 2. Bilingual Numeric, Percentage & Placeholder Surface Checks
    if (input.enableSurfaceChecks && !incomplete) {
      const srcPlaceholders = extractPlaceholders(seg.sourceText, sourceDoc);
      const tgtPlaceholders = extractPlaceholders(seg.targetText, targetDoc);

      const tgtPlaceholderCounts = new Map<string, number>();
      for (const p of tgtPlaceholders) {
        tgtPlaceholderCounts.set(p.normalizedKey, (tgtPlaceholderCounts.get(p.normalizedKey) ?? 0) + 1);
      }
      const srcPlaceholderCounts = new Map<string, number>();
      for (const p of srcPlaceholders) {
        srcPlaceholderCounts.set(p.normalizedKey, (srcPlaceholderCounts.get(p.normalizedKey) ?? 0) + 1);
      }

      const tgtPlaceholderRem = new Map(tgtPlaceholderCounts);
      for (const p of srcPlaceholders) {
        const rem = tgtPlaceholderRem.get(p.normalizedKey) ?? 0;
        if (rem > 0) {
          tgtPlaceholderRem.set(p.normalizedKey, rem - 1);
        } else {
          const ok = pushFinding(
            parseQaFinding({
              key: `bi-ph-src:${seg.id}:${p.start}:${p.end}`,
              category: 'surface',
              kind: 'bilingual-placeholder-diff',
              severity: 'warning',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: 'source',
              segmentId: seg.id,
              section: seg.section,
              sourceSpan: { start: p.start, end: p.end, surface: p.surface },
              targetSpan: null,
              missingSpanReason: null,
              observedSurface: p.surface,
              conceptIds: [],
              expressionIds: [],
              ruleIds: [],
              phraseIds: [],
              protectedOverlap: false,
              suggestedForm: null,
              rationale: `Placeholder token "${p.surface}" appears in source segment "${seg.id}" but is missing from the paired target segment.`,
            }),
          );
          if (!ok) break;
        }
      }

      const srcPlaceholderRem = new Map(srcPlaceholderCounts);
      for (const p of tgtPlaceholders) {
        if (incomplete) break;
        const rem = srcPlaceholderRem.get(p.normalizedKey) ?? 0;
        if (rem > 0) {
          srcPlaceholderRem.set(p.normalizedKey, rem - 1);
        } else {
          const ok = pushFinding(
            parseQaFinding({
              key: `bi-ph-tgt:${seg.id}:${p.start}:${p.end}`,
              category: 'surface',
              kind: 'bilingual-placeholder-diff',
              severity: 'warning',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              side: 'target',
              segmentId: seg.id,
              section: seg.section,
              sourceSpan: null,
              targetSpan: { start: p.start, end: p.end, surface: p.surface },
              missingSpanReason: null,
              observedSurface: p.surface,
              conceptIds: [],
              expressionIds: [],
              ruleIds: [],
              phraseIds: [],
              protectedOverlap: false,
              suggestedForm: null,
              rationale: `Placeholder token "${p.surface}" appears in target segment "${seg.id}" but is absent from the paired source segment.`,
            }),
          );
          if (!ok) break;
        }
      }

      if (!incomplete) {
        const srcNums = extractNumericTokens(seg.sourceText, sourceDoc, srcPlaceholders);
        const tgtNums = extractNumericTokens(seg.targetText, targetDoc, tgtPlaceholders);

        const tgtNumByNorm = new Map<string, NumericSurfaceToken[]>();
        for (const t of tgtNums) {
          const list = tgtNumByNorm.get(t.normalizedKey) ?? [];
          list.push(t);
          tgtNumByNorm.set(t.normalizedKey, list);
        }
        const srcNumByNorm = new Map<string, NumericSurfaceToken[]>();
        for (const s of srcNums) {
          const list = srcNumByNorm.get(s.normalizedKey) ?? [];
          list.push(s);
          srcNumByNorm.set(s.normalizedKey, list);
        }

        const isEnTrCrossPair =
          (input.sourceLanguage === 'en' && input.targetLanguage === 'tr') ||
          (input.sourceLanguage === 'tr' && input.targetLanguage === 'en');

        const consumedTgt = new Map<string, number>();
        for (const s of srcNums) {
          const list = tgtNumByNorm.get(s.normalizedKey) ?? [];
          const used = consumedTgt.get(s.normalizedKey) ?? 0;
          if (used < list.length) {
            const matchedTarget = list[used];
            consumedTgt.set(s.normalizedKey, used + 1);
            const sameAmbigSep =
              isEnTrCrossPair &&
              s.ambiguousSeparator !== null &&
              s.ambiguousSeparator === matchedTarget.ambiguousSeparator;
            const sameGroupSep =
              isEnTrCrossPair &&
              s.groupSeparatorUsed !== null &&
              s.groupSeparatorUsed === matchedTarget.groupSeparatorUsed;

            if (sameAmbigSep || sameGroupSep) {
              const ok = pushFinding(
                parseQaFinding({
                  key: `bi-num-amb:${seg.id}:${s.start}:${s.end}:${matchedTarget.start}:${matchedTarget.end}`,
                  category: 'surface',
                  kind: 'bilingual-numeric-surface-diff',
                  severity: 'warning',
                  advisoryOnly: true,
                  autoRewriteForbidden: true,
                  side: 'pair',
                  segmentId: seg.id,
                  section: seg.section,
                  sourceSpan: { start: s.start, end: s.end, surface: s.surface },
                  targetSpan: {
                    start: matchedTarget.start,
                    end: matchedTarget.end,
                    surface: matchedTarget.surface,
                  },
                  missingSpanReason: null,
                  observedSurface: `${s.surface} ↔ ${matchedTarget.surface}`,
                  conceptIds: [],
                  expressionIds: [],
                  ruleIds: [],
                  phraseIds: [],
                  protectedOverlap: false,
                  suggestedForm: null,
                  rationale: sameAmbigSep
                    ? `Locale-ambiguous numeric surface "${s.surface}" (${input.sourceLanguage.toUpperCase()}) vs "${matchedTarget.surface}" (${input.targetLanguage.toUpperCase()}) uses identical "${s.ambiguousSeparator}" separator (thousands grouping vs 3-digit decimal across EN/TR); human review required without assuming equality.`
                    : `Unlocalized thousands grouping/decimal separator "${s.surface}" (${input.sourceLanguage.toUpperCase()}) vs "${matchedTarget.surface}" (${input.targetLanguage.toUpperCase()}) uses identical "${s.groupSeparatorUsed}" grouping across EN/TR; human review required to verify locale formatting.`,
                }),
              );
              if (!ok) break;
            } else if (matchedTarget.surface !== s.surface) {
              // Intentional localized decimal (0.05 <-> 0,05), grouping (1,234.56 <-> 1.234,56), or percentage (45% <-> %45) equivalence
              localizedNumericEquivalencesObserved += 1;
            }
          } else {
            const ok = pushFinding(
              parseQaFinding({
                key: `bi-num-src:${seg.id}:${s.start}:${s.end}`,
                category: 'surface',
                kind: 'bilingual-numeric-surface-diff',
                severity: 'warning',
                advisoryOnly: true,
                autoRewriteForbidden: true,
                side: 'source',
                segmentId: seg.id,
                section: seg.section,
                sourceSpan: { start: s.start, end: s.end, surface: s.surface },
                targetSpan: null,
                missingSpanReason: null,
                observedSurface: s.surface,
                conceptIds: [],
                expressionIds: [],
                ruleIds: [],
                phraseIds: [],
                protectedOverlap: false,
                suggestedForm: null,
                rationale: `Numeric/percentage surface "${s.surface}" in source segment "${seg.id}" has no equivalent normalized numeric value in the paired target segment (caveat: intentional localization, rounding, or unit conversion requires human review).`,
              }),
            );
            if (!ok) break;
          }
        }

        const consumedSrc = new Map<string, number>();
        for (const t of tgtNums) {
          if (incomplete) break;
          const list = srcNumByNorm.get(t.normalizedKey) ?? [];
          const used = consumedSrc.get(t.normalizedKey) ?? 0;
          if (used < list.length) {
            consumedSrc.set(t.normalizedKey, used + 1);
          } else {
            const ok = pushFinding(
              parseQaFinding({
                key: `bi-num-tgt:${seg.id}:${t.start}:${t.end}`,
                category: 'surface',
                kind: 'bilingual-numeric-surface-diff',
                severity: 'warning',
                advisoryOnly: true,
                autoRewriteForbidden: true,
                side: 'target',
                segmentId: seg.id,
                section: seg.section,
                sourceSpan: null,
                targetSpan: { start: t.start, end: t.end, surface: t.surface },
                missingSpanReason: null,
                observedSurface: t.surface,
                conceptIds: [],
                expressionIds: [],
                ruleIds: [],
                phraseIds: [],
                protectedOverlap: false,
                suggestedForm: null,
                rationale: `Numeric/percentage surface "${t.surface}" in target segment "${seg.id}" has no equivalent normalized numeric value in the paired source segment (caveat: intentional localization, rounding, or unit conversion requires human review).`,
              }),
            );
            if (!ok) break;
          }
        }
      }
    }
  }

  // 3. Cross-segment variant consistency per (conceptId, side)
  const checkCrossSegmentVariants = (
    usesByConcept: Map<string, CrossSegmentUse[]>,
    side: 'source' | 'target',
    lang: QaLanguage,
  ) => {
    const sortedConceptIds = Array.from(usesByConcept.keys()).sort(compareCodeUnits);
    for (const cid of sortedConceptIds) {
      if (incomplete) break;
      const uses = usesByConcept.get(cid) ?? [];
      const distinctSurfaces = Array.from(new Set(uses.map((u) => u.surface))).sort(
        compareCodeUnits,
      );
      if (distinctSurfaces.length < 2) continue;

      const firstSurface = uses[0].surface;
      const secondary = uses.find((u) => u.surface !== firstSurface) ?? uses[0];
      const conceptExprs = exprsByConcept.get(cid) ?? [];
      const preferredForm =
        secondary.protectedOverlap || !protectedCoverageComplete
          ? null
          : getUnambiguousPreferredForLanguage(conceptExprs, lang);
      const suggestedForm =
        preferredForm && preferredForm !== secondary.surface ? preferredForm : null;

      const span = {
        start: secondary.start,
        end: secondary.end,
        surface: secondary.surface,
      };

      const ok = pushFinding(
        parseQaFinding({
          key: `bi-var-incons:${side}:${cid}:${secondary.segmentId}:${secondary.start}:${secondary.end}`,
          category: 'bilingual',
          kind: 'bilingual-variant-inconsistency',
          severity: 'advisory',
          advisoryOnly: true,
          autoRewriteForbidden: true,
          side,
          segmentId: secondary.segmentId,
          section: secondary.section,
          sourceSpan: side === 'source' ? span : null,
          targetSpan: side === 'target' ? span : null,
          missingSpanReason: null,
          observedSurface: secondary.surface,
          conceptIds: [cid],
          expressionIds: Array.from(new Set(uses.flatMap((u) => u.expressionIds))).sort(
            compareCodeUnits,
          ),
          ruleIds: [],
          phraseIds: [],
          protectedOverlap: secondary.protectedOverlap,
          suggestedForm,
          rationale: `Across paired segments, concept ${cid} appears under ${distinctSurfaces.length} distinct ${side}-side variants (${distinctSurfaces.map((s) => `"${s}"`).join(', ')}).`,
        }),
      );
      if (!ok) break;
    }
  };

  if (input.enableBilingualTerminology && !incomplete) {
    checkCrossSegmentVariants(crossSegmentSourceUses, 'source', input.sourceLanguage);
    checkCrossSegmentVariants(crossSegmentTargetUses, 'target', input.targetLanguage);
  }

  // Build merged scoped glossary for all observed concepts
  const scopedGlossary: QaGlossaryEntry[] = Array.from(glossaryObserved.keys())
    .sort(compareCodeUnits)
    .map((conceptId) => {
      const info = glossaryObserved.get(conceptId)!;
      const registered = (exprsByConcept.get(conceptId) ?? [])
        .slice()
        .sort((a, b) => compareCodeUnits(a.id, b.id));
      return {
        conceptId,
        observedSurfaces: Array.from(info.surfaces).sort(compareCodeUnits),
        occurrenceCount: info.count,
        ambiguous: info.ambiguous,
        hasProtectedExpression: registered.some((e) => protectedExprIds.has(e.id)),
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
    parserVersion,
    matcherVersion: AHOCORASICK_TABLE_ADAPTER_VERSION,
    selectedExpressionCount: selected.length,
    excludedExpressionCount,
    findings,
    scopedGlossary,
    localizedNumericEquivalencesObserved,
    protectedCoverageComplete,
    incomplete,
    incompleteReason,
  };
}
