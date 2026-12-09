import { parseQaFinding, type QaLanguage } from '../../domain/writing-qa';
import type {
  BilingualFindingSink,
  NumericSurfaceToken,
  SegmentParsedPair,
  SurfaceToken,
} from './contracts';
import { extractNumericTokens } from './surface-tokens';

export function runSegmentNumericSurfaceStage(params: {
  readonly pair: SegmentParsedPair;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage;
  readonly srcPlaceholders: readonly SurfaceToken[];
  readonly tgtPlaceholders: readonly SurfaceToken[];
  readonly sink: BilingualFindingSink;
}): number {
  const {
    pair: { seg, sourceDoc, targetDoc },
    sourceLanguage,
    targetLanguage,
    srcPlaceholders,
    tgtPlaceholders,
    sink,
  } = params;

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
    (sourceLanguage === 'en' && targetLanguage === 'tr') ||
    (sourceLanguage === 'tr' && targetLanguage === 'en');

  let localizedNumericEquivalencesObservedDelta = 0;

  // Source matched / locale-ambiguous / missing-in-target loop (intentionally asymmetric from target-extra loop)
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
        const ok = sink.pushFinding(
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
              ? `Locale-ambiguous numeric surface "${s.surface}" (${sourceLanguage.toUpperCase()}) vs "${matchedTarget.surface}" (${targetLanguage.toUpperCase()}) uses identical "${s.ambiguousSeparator}" separator (thousands grouping vs 3-digit decimal across EN/TR); human review required without assuming equality.`
              : `Unlocalized thousands grouping/decimal separator "${s.surface}" (${sourceLanguage.toUpperCase()}) vs "${matchedTarget.surface}" (${targetLanguage.toUpperCase()}) uses identical "${s.groupSeparatorUsed}" grouping across EN/TR; human review required to verify locale formatting.`,
          }),
        );
        if (!ok) break;
      } else if (matchedTarget.surface !== s.surface) {
        // Intentional localized decimal (0.05 <-> 0,05), grouping (1,234.56 <-> 1.234,56), or percentage (45% <-> %45) equivalence
        localizedNumericEquivalencesObservedDelta += 1;
      }
    } else {
      const ok = sink.pushFinding(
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

  // Target extra numeric loop (intentionally kept separate from source loop)
  const consumedSrc = new Map<string, number>();
  for (const t of tgtNums) {
    if (sink.isIncomplete()) break;
    const list = srcNumByNorm.get(t.normalizedKey) ?? [];
    const used = consumedSrc.get(t.normalizedKey) ?? 0;
    if (used < list.length) {
      consumedSrc.set(t.normalizedKey, used + 1);
    } else {
      const ok = sink.pushFinding(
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

  return localizedNumericEquivalencesObservedDelta;
}
