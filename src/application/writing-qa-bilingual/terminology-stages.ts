import {
  overlapsProtectedSpan,
  runTerminologyQaCheck,
  type ProtectedSpanRange,
} from '../writing-qa-terminology';
import {
  compareCodeUnits,
  formatLanguageUse,
  type Expression,
} from '../../domain/schema';
import {
  parseQaFinding,
  type QaGlossaryEntry,
  type QaLanguage,
} from '../../domain/writing-qa';
import type {
  BilingualAdvisoryTargetMatch,
  BilingualFindingSink,
  BilingualQaInput,
  CrossSegmentUse,
  ExpressionIndexByConcept,
  GlossaryObservedInfo,
  SegmentParsedPair,
} from './contracts';
import {
  analyzeSourceTurkishMorphologyAndCase,
  analyzeTargetTurkishMorphologyAndCase,
} from './turkish-matches';

export function getExpressionsForLanguage(
  conceptExprs: readonly Expression[],
  language: QaLanguage,
): Expression[] {
  if (language === 'undetermined') return [];
  return conceptExprs.filter(
    (e) => e.language.kind === 'language' && e.language.tag === language,
  );
}

function getRegionalEnglishTags(conceptExprs: readonly Expression[]): ('en-GB' | 'en-US')[] {
  const tags = new Set<'en-GB' | 'en-US'>();
  for (const expr of conceptExprs) {
    if (
      expr.language.kind === 'language' &&
      (expr.language.tag === 'en-US' || expr.language.tag === 'en-GB')
    ) {
      tags.add(expr.language.tag);
    }
  }
  return Array.from(tags).sort(compareCodeUnits) as ('en-GB' | 'en-US')[];
}

export function getUnambiguousPreferredForLanguage(
  conceptExprs: readonly Expression[],
  language: QaLanguage,
): string | null {
  const langExprs = getExpressionsForLanguage(conceptExprs, language).filter(
    (e) => e.role === 'preferred',
  );
  const unique = Array.from(new Set(langExprs.map((e) => e.text))).sort(compareCodeUnits);
  return unique.length === 1 ? unique[0] : null;
}

export async function runSegmentTerminologyStage(params: {
  readonly input: BilingualQaInput;
  readonly pair: SegmentParsedPair;
  readonly selected: readonly Expression[];
  readonly exprsByConcept: ExpressionIndexByConcept;
  readonly sink: BilingualFindingSink;
  readonly recordGlossary: (conceptId: string, surface: string, ambiguous: boolean) => void;
  readonly crossSegmentSourceUses: Map<string, CrossSegmentUse[]>;
  readonly crossSegmentTargetUses: Map<string, CrossSegmentUse[]>;
}): Promise<void> {
  const {
    input,
    pair: { seg, sourceDoc, targetDoc },
    selected,
    exprsByConcept,
    sink,
    recordGlossary,
    crossSegmentSourceUses,
    crossSegmentTargetUses,
  } = params;

  if (input.sourceLanguage === 'undetermined' || input.targetLanguage === 'undetermined') {
    sink.pushFinding(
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
    return;
  }

  const srcOut = await runTerminologyQaCheck({
    snapshot: input.snapshot,
    text: seg.sourceText,
    format: input.format,
    language: input.sourceLanguage,
    section: seg.section,
    side: 'source',
    segmentId: seg.id,
    maxFindings: sink.getRemainingBudget(),
    selectedExpressionIds: input.selectedExpressionIds,
    parsedDocument: sourceDoc,
    enableOccurrences: false,
    enableConsistency: false,
    enableEnglishAdvisoryMorphology:
      input.enableEnglishAdvisoryMorphology === true && input.sourceLanguage === 'en',
    signal: input.signal,
  });
  if (srcOut.incomplete) {
    sink.markIncomplete(srcOut.incompleteReason);
    return;
  }

  const tgtOut = await runTerminologyQaCheck({
    snapshot: input.snapshot,
    text: seg.targetText,
    format: input.format,
    language: input.targetLanguage,
    section: seg.section,
    side: 'target',
    segmentId: seg.id,
    maxFindings: sink.getRemainingBudget(),
    selectedExpressionIds: input.selectedExpressionIds,
    parsedDocument: targetDoc,
    enableOccurrences: false,
    enableConsistency: false,
    enableEnglishAdvisoryMorphology:
      input.enableEnglishAdvisoryMorphology === true && input.targetLanguage === 'en',
    signal: input.signal,
  });
  if (tgtOut.incomplete) {
    sink.markIncomplete(tgtOut.incompleteReason);
    return;
  }

  const srcProtected: readonly ProtectedSpanRange[] = srcOut.protectedSpans;
  const tgtProtected: readonly ProtectedSpanRange[] = tgtOut.protectedSpans;
  if (
    srcOut.protectedCoverage.status !== 'complete' ||
    tgtOut.protectedCoverage.status !== 'complete'
  ) {
    sink.markProtectedCoverageIncomplete();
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
      await analyzeTargetTurkishMorphologyAndCase({
        snapshot: input.snapshot,
        targetText: seg.targetText,
        targetDoc,
        targetProtectedSpans: tgtProtected,
        selectedExpressions: selected,
        selectedExpressionIds: input.selectedExpressionIds,
        exactTargetSpanKeys: new Set(tgtOut.occurrences.map((o) => `${o.start}:${o.end}`)),
        maxFindings: input.maxFindings,
        signal: input.signal,
        recordGlossary,
        targetConceptIds,
        targetInflectedMatchesByConcept,
      });
    }

    if (input.sourceLanguage === 'tr' && seg.sourceText.trim().length > 0) {
      await analyzeSourceTurkishMorphologyAndCase({
        snapshot: input.snapshot,
        sourceText: seg.sourceText,
        sourceDoc,
        selectedExpressions: selected,
        selectedExpressionIds: input.selectedExpressionIds,
        exactSourceSpanKeys: new Set(srcOut.occurrences.map((o) => `${o.start}:${o.end}`)),
        maxFindings: input.maxFindings,
        signal: input.signal,
        recordGlossary,
        sourceConceptIds,
      });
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
      const ok = sink.pushFinding(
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
      const ok = sink.pushFinding(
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
      const regionalEnTags =
        input.targetLanguage === 'en' ? getRegionalEnglishTags(conceptExprs) : [];
      const rationale =
        regionalEnTags.length > 0
          ? hasSharedExpr
            ? `Shared scientific symbol "${occ.surface}" (concept ${cid}) was not matched verbatim on the target side; manual review required (no strict "en" target expression registered; regional English forms (${regionalEnTags.join(', ')}) exist on this concept but are excluded by strict "en" matching).`
            : `Concept ${cid} ("${occ.surface}") has no registered strict "en" expression in the canonical library; regional English forms (${regionalEnTags.join(', ')}) exist on this concept but are excluded by strict "en" matching (coverage warning; manual review required).`
          : hasSharedExpr
            ? `Shared scientific symbol "${occ.surface}" (concept ${cid}) was not matched verbatim on the target side; manual review required (no target-language translation registered).`
            : `Concept ${cid} ("${occ.surface}") has no registered "${input.targetLanguage}" expression in the canonical library; unavailable translation cannot be assessed as an error.`;
      const ok = sink.pushFinding(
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
          rationale,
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
      const ok = sink.pushFinding(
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
      isProt || !sink.isProtectedCoverageComplete()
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

    const ok = sink.pushFinding(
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
    if (sink.isIncomplete()) break;
    if (occ.state === 'ambiguous' || !occ.resolvedConceptId) continue;
    const cid = occ.resolvedConceptId;
    if (sourceConceptIds.has(cid)) continue;

    const conceptExprs = exprsByConcept.get(cid) ?? [];
    const sourceLangExprs = getExpressionsForLanguage(conceptExprs, input.sourceLanguage);
    if (sourceLangExprs.length === 0) {
      const regionalEnTags =
        input.sourceLanguage === 'en' ? getRegionalEnglishTags(conceptExprs) : [];
      if (regionalEnTags.length > 0) {
        const isProt = overlapsProtectedSpan(occ.start, occ.end, tgtProtected);
        const ok = sink.pushFinding(
          parseQaFinding({
            key: `bi-cannot-src-regional-en:${seg.id}:${cid}:${occ.start}:${occ.end}`,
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
            rationale: `Concept ${cid} ("${occ.surface}") has no registered strict "en" source expression in the canonical library; regional English forms (${regionalEnTags.join(', ')}) exist on this concept but are excluded by strict "en" matching (coverage warning; manual review required).`,
          }),
        );
        if (!ok) break;
      }
      continue;
    }

    const isProt = overlapsProtectedSpan(occ.start, occ.end, tgtProtected);
    const selectedIdSet = new Set(selected.map((e) => e.id));
    const hasExcludedSourceExpr = sourceLangExprs.some((e) => !selectedIdSet.has(e.id));
    if (hasExcludedSourceExpr) {
      const ok = sink.pushFinding(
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

    const ok = sink.pushFinding(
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
    !sink.isIncomplete() &&
    missingSourceCandidates.length > 0 &&
    targetOnlyCandidates.length > 0
  ) {
    const srcCand = missingSourceCandidates[0];
    const tgtCand = targetOnlyCandidates[0];
    const conceptIds = Array.from(new Set([srcCand.conceptId, tgtCand.conceptId])).sort(
      compareCodeUnits,
    );
    sink.pushFinding(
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
  }
}

export function runCrossSegmentVariantChecks(params: {
  readonly usesByConcept: ReadonlyMap<string, readonly CrossSegmentUse[]>;
  readonly side: 'source' | 'target';
  readonly lang: QaLanguage;
  readonly exprsByConcept: ExpressionIndexByConcept;
  readonly sink: BilingualFindingSink;
}): void {
  const { usesByConcept, side, lang, exprsByConcept, sink } = params;
  const sortedConceptIds = Array.from(usesByConcept.keys()).sort(compareCodeUnits);
  for (const cid of sortedConceptIds) {
    if (sink.isIncomplete()) break;
    const uses = usesByConcept.get(cid) ?? [];
    const distinctSurfaces = Array.from(new Set(uses.map((u) => u.surface))).sort(
      compareCodeUnits,
    );
    if (distinctSurfaces.length < 2) continue;

    const firstSurface = uses[0].surface;
    const secondary = uses.find((u) => u.surface !== firstSurface) ?? uses[0];
    const conceptExprs = exprsByConcept.get(cid) ?? [];
    const preferredForm =
      secondary.protectedOverlap || !sink.isProtectedCoverageComplete()
        ? null
        : getUnambiguousPreferredForLanguage(conceptExprs, lang);
    const suggestedForm =
      preferredForm && preferredForm !== secondary.surface ? preferredForm : null;

    const span = {
      start: secondary.start,
      end: secondary.end,
      surface: secondary.surface,
    };

    const ok = sink.pushFinding(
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
}

export function buildScopedGlossary(params: {
  readonly glossaryObserved: ReadonlyMap<string, GlossaryObservedInfo>;
  readonly exprsByConcept: ExpressionIndexByConcept;
  readonly protectedExprIds: ReadonlySet<string>;
}): QaGlossaryEntry[] {
  const { glossaryObserved, exprsByConcept, protectedExprIds } = params;
  return Array.from(glossaryObserved.keys())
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
}
