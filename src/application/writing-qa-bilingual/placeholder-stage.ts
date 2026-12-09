import { parseQaFinding } from '../../domain/writing-qa';
import type {
  BilingualFindingSink,
  SegmentParsedPair,
  SurfaceToken,
} from './contracts';
import { extractPlaceholders } from './surface-tokens';

export function runSegmentPlaceholderSurfaceStage(params: {
  readonly pair: SegmentParsedPair;
  readonly sink: BilingualFindingSink;
}): {
  readonly srcPlaceholders: readonly SurfaceToken[];
  readonly tgtPlaceholders: readonly SurfaceToken[];
} {
  const {
    pair: { seg, sourceDoc, targetDoc },
    sink,
  } = params;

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
      const ok = sink.pushFinding(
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
    if (sink.isIncomplete()) break;
    const rem = srcPlaceholderRem.get(p.normalizedKey) ?? 0;
    if (rem > 0) {
      srcPlaceholderRem.set(p.normalizedKey, rem - 1);
    } else {
      const ok = sink.pushFinding(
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

  return { srcPlaceholders, tgtPlaceholders };
}
