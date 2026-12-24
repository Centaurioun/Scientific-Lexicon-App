import {
  AHOCORASICK_TABLE_ADAPTER_VERSION,
} from '@/adapters/matching/registered-matcher';
import {
  prepareTurkishMorphologyContext,
  type TurkishMorphologyContext,
} from '@/application/turkish-morphology';
import {
  buildProtectedExpressionIdSet,
  parseQaDocument,
  prepareTerminologyQaContext,
  selectBoundedCanonicalExpressions,
  type TerminologyQaContext,
} from '@/application/writing-qa-terminology';
import {
  activeCanonicalExpressions,
  type Expression,
} from '@/domain/schema';
import {
  compareQaFindings,
  WRITING_QA_LIMITS,
  type QaFinding,
} from '@/domain/writing-qa';
import type {
  BilingualFindingSink,
  BilingualQaInput,
  BilingualQaOutput,
  CrossSegmentUse,
  GlossaryObservedInfo,
} from './writing-qa-bilingual/contracts';
import { runSegmentNumericSurfaceStage } from './writing-qa-bilingual/numeric-stage';
import { runSegmentPlaceholderSurfaceStage } from './writing-qa-bilingual/placeholder-stage';
import {
  buildScopedGlossary,
  runCrossSegmentVariantChecks,
  runSegmentTerminologyStage,
} from './writing-qa-bilingual/terminology-stages';

export type { BilingualQaInput, BilingualQaOutput };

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

  const shouldPrepareTerminologyContext =
    input.enableBilingualTerminology &&
    input.segments.length > 0 &&
    input.sourceLanguage !== 'undetermined' &&
    input.targetLanguage !== 'undetermined';

  let terminologyContext: TerminologyQaContext | undefined;
  let selected: readonly Expression[];
  let excludedExpressionCount: number;
  let selectedIdSet: ReadonlySet<string>;
  let exprsByConcept: ReadonlyMap<string, readonly Expression[]>;
  let protectedExprIds: ReadonlySet<string>;

  if (shouldPrepareTerminologyContext) {
    terminologyContext = prepareTerminologyQaContext({
      snapshot: input.snapshot,
      selectedExpressionIds: input.selectedExpressionIds,
    });
    selected = terminologyContext.selected;
    excludedExpressionCount = terminologyContext.excludedExpressionCount;
    selectedIdSet = terminologyContext.selectedIdSet;
    exprsByConcept = terminologyContext.exprsByConcept;
    protectedExprIds = terminologyContext.protectedExprIds;
  } else {
    const selection = selectBoundedCanonicalExpressions(
      input.snapshot,
      input.selectedExpressionIds,
    );
    selected = selection.selected;
    excludedExpressionCount = selection.excludedExpressionCount;
    selectedIdSet = new Set(selected.map((e) => e.id));

    const activeExpressions = activeCanonicalExpressions(input.snapshot);
    protectedExprIds = buildProtectedExpressionIdSet(
      activeExpressions,
      input.snapshot.assertions,
    );
    const byConcept = new Map<string, Expression[]>();
    for (const expr of activeExpressions) {
      const list = byConcept.get(expr.conceptId);
      if (list) {
        list.push(expr);
      } else {
        byConcept.set(expr.conceptId, [expr]);
      }
    }
    exprsByConcept = byConcept;
  }

  let turkishMorphologyContext: TurkishMorphologyContext | undefined;
  if (
    shouldPrepareTerminologyContext &&
    input.enableTurkishMorphologyAdvisories === true &&
    (input.sourceLanguage === 'tr' || input.targetLanguage === 'tr')
  ) {
    turkishMorphologyContext = prepareTurkishMorphologyContext({
      snapshot: input.snapshot,
      mode: 'tr',
      includeMorphologyHypotheses: true,
      includeEnglishExactInMixed: false,
      selectedExpressionIds: input.selectedExpressionIds,
      protectedExprIds,
    });
  }

  const findings: QaFinding[] = [];
  let incomplete = false;
  let incompleteReason: string | null = null;
  let localizedNumericEquivalencesObserved = 0;
  let protectedCoverageComplete = true;

  const sink: BilingualFindingSink = {
    pushFinding: (candidate: QaFinding): boolean => {
      if (findings.length >= input.maxFindings) {
        incomplete = true;
        incompleteReason =
          incompleteReason ??
          `Findings budget (${input.maxFindings.toLocaleString('en-US')}) reached during bilingual consistency QA.`;
        return false;
      }
      findings.push(candidate);
      return true;
    },
    markIncomplete: (reason: string | null): void => {
      incomplete = true;
      incompleteReason = reason;
    },
    isIncomplete: (): boolean => incomplete,
    getRemainingBudget: (): number => Math.max(1, input.maxFindings - findings.length),
    isProtectedCoverageComplete: (): boolean => protectedCoverageComplete,
    markProtectedCoverageIncomplete: (): void => {
      protectedCoverageComplete = false;
    },
  };

  // Track glossary & cross-segment variant consistency per (conceptId, side)
  const glossaryObserved = new Map<string, GlossaryObservedInfo>();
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

    const pair = { seg, sourceDoc, targetDoc };

    // 1. Bilingual Terminology Consistency
    if (input.enableBilingualTerminology) {
      await runSegmentTerminologyStage({
        input,
        pair,
        selected,
        selectedIdSet,
        exprsByConcept,
        terminologyContext,
        turkishMorphologyContext,
        sink,
        recordGlossary,
        crossSegmentSourceUses,
        crossSegmentTargetUses,
      });
    }

    // 2. Bilingual Numeric, Percentage & Placeholder Surface Checks
    if (input.enableSurfaceChecks && !incomplete) {
      const { srcPlaceholders, tgtPlaceholders } = runSegmentPlaceholderSurfaceStage({
        pair,
        sink,
      });

      if (!incomplete) {
        localizedNumericEquivalencesObserved += runSegmentNumericSurfaceStage({
          pair,
          sourceLanguage: input.sourceLanguage,
          targetLanguage: input.targetLanguage,
          srcPlaceholders,
          tgtPlaceholders,
          sink,
        });
      }
    }
  }

  // 3. Cross-segment variant consistency per (conceptId, side)
  if (input.enableBilingualTerminology && !incomplete) {
    runCrossSegmentVariantChecks({
      usesByConcept: crossSegmentSourceUses,
      side: 'source',
      lang: input.sourceLanguage,
      exprsByConcept,
      sink,
    });
    runCrossSegmentVariantChecks({
      usesByConcept: crossSegmentTargetUses,
      side: 'target',
      lang: input.targetLanguage,
      exprsByConcept,
      sink,
    });
  }

  const scopedGlossary = buildScopedGlossary({
    glossaryObserved,
    exprsByConcept,
    protectedExprIds,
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
