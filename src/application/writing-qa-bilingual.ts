import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
} from '@/adapters/matching/registered-matcher';
import {
  overlapsProtectedSpan,
  parseQaDocument,
  runTerminologyQaCheck,
  selectBoundedCanonicalExpressions,
  type ProtectedSpanRange,
} from '@/application/writing-qa-terminology';
import { isSpanEligibleInDocument, type ParsedDocument } from '@/domain/document-input';
import {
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

const DISALLOWED_NUM_LEFT_RE = /^[A-Za-z0-9_\u00C0-\u024F-]$/;
const DISALLOWED_NUM_RIGHT_RE = /^[A-Za-z0-9_\u00C0-\u024F]$/;
const NUMERIC_CANDIDATE_RE = /%\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?%?/g;

function normalizeNumericSurface(surface: string): string {
  const isPercent = surface.startsWith('%') || surface.endsWith('%');
  const core = surface.replace(/^%|%$/g, '');
  // Normalize EN/TR decimal comma <-> dot for conservative numeric comparison ONLY
  const normalizedNum = core.replace(',', '.');
  return isPercent ? `pct:${normalizedNum}` : `num:${normalizedNum}`;
}

function extractNumericTokens(
  text: string,
  parsedDoc: ParsedDocument,
  placeholderTokens: readonly SurfaceToken[],
): SurfaceToken[] {
  const tokens: SurfaceToken[] = [];
  NUMERIC_CANDIDATE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUMERIC_CANDIDATE_RE.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (!isSpanEligibleInDocument(start, end, parsedDoc)) continue;
    // Skip numbers inside placeholders
    if (placeholderTokens.some((p) => start >= p.start && end <= p.end)) continue;
    // Skip numbers glued to letters/identifiers (e.g. p53, HLA-B27, CD4+)
    const leftChar = start > 0 ? text.slice(start - 1, start) : '';
    const rightChar = end < text.length ? text.slice(end, end + 1) : '';
    if (leftChar && DISALLOWED_NUM_LEFT_RE.test(leftChar)) continue;
    if (rightChar && DISALLOWED_NUM_RIGHT_RE.test(rightChar)) continue;

    tokens.push({
      start,
      end,
      surface: m[0],
      normalizedKey: normalizeNumericSurface(m[0]),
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
  for (const expr of input.snapshot.expressions) {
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

    const sourceDoc = parseQaDocument(seg.sourceText, input.format);
    const targetDoc = parseQaDocument(seg.targetText, input.format);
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
          signal: input.signal,
        });
        if (tgtOut.incomplete) {
          incomplete = true;
          incompleteReason = tgtOut.incompleteReason;
          break;
        }

        const srcProtected: readonly ProtectedSpanRange[] = srcOut.protectedSpans;
        const tgtProtected: readonly ProtectedSpanRange[] = tgtOut.protectedSpans;

        const sourceConceptIds = new Set<string>();
        const targetConceptIds = new Set<string>();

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

          // Registered target-language forms exist, yet none matched on target side
          const preferredTarget = isProt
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

        const tgtNumByNorm = new Map<string, SurfaceToken[]>();
        for (const t of tgtNums) {
          const list = tgtNumByNorm.get(t.normalizedKey) ?? [];
          list.push(t);
          tgtNumByNorm.set(t.normalizedKey, list);
        }
        const srcNumByNorm = new Map<string, SurfaceToken[]>();
        for (const s of srcNums) {
          const list = srcNumByNorm.get(s.normalizedKey) ?? [];
          list.push(s);
          srcNumByNorm.set(s.normalizedKey, list);
        }

        const consumedTgt = new Map<string, number>();
        for (const s of srcNums) {
          const list = tgtNumByNorm.get(s.normalizedKey) ?? [];
          const used = consumedTgt.get(s.normalizedKey) ?? 0;
          if (used < list.length) {
            const matchedTarget = list[used];
            consumedTgt.set(s.normalizedKey, used + 1);
            if (matchedTarget.surface !== s.surface) {
              // Intentional localized decimal (0.05 <-> 0,05) or percentage (45% <-> %45) equivalence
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
      const preferredForm = secondary.protectedOverlap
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
    incomplete,
    incompleteReason,
  };
}
