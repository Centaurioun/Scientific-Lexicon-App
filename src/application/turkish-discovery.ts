import { isSpanEligibleInDocument, type ParsedDocument } from '@/domain/document-input';
import { OccurrenceLimitExceededError, OccurrenceLimitTracker } from '@/domain/processing-limits';
import { compareCodeUnits } from '@/domain/schema';
import {
  compareTurkishSpans,
  isSplitSurrogateSpan,
  TURKISH_DISCOVERY_POLICY_VERSION,
  TURKISH_LIMITS,
  type TurkishAnalysisMode,
  type TurkishCandidateKind,
  type TurkishCombinedSpanItem,
  type TurkishExactMatch,
  type TurkishMorphologyHypothesis,
  type TurkishUnknownCandidate,
} from '@/domain/turkish-analysis';
import { turkishSurfaceLowercase, type TurkishToken } from './turkish-tokenizer';

const TURKISH_STOP_CUES = new Set([
  've',
  'veya',
  'ya',
  'ile',
  'için',
  'gibi',
  'kadar',
  'göre',
  'karşı',
  'ancak',
  'fakat',
  'ama',
  'lakin',
  'çünkü',
  'hem',
  'daha',
  'en',
  'çok',
  'az',
  'bir',
  'bu',
  'şu',
  'o',
  'her',
  'bazı',
  'tüm',
  'bütün',
  'de',
  'da',
  'ki',
  'ise',
  'mi',
  'mı',
  'mu',
  'mü',
  'olan',
  'olarak',
  'üzere',
  'sonra',
  'önce',
  'arasında',
  'altında',
  'üstünde',
  'içinde',
  'dışında',
  'üzerinde',
  'tarafından',
  'nedeniyle',
  'dolayı',
  'yönelik',
  'ait',
  'ilişkin',
  'ilgili',
  'dair',
  'kapsamında',
  've',
  'dr.',
  'prof.',
  'vb.',
  'vs.',
  'bkz.',
  'örn.',
]);

const MIXED_ENGLISH_STOP_CUES = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'with',
  'by',
  'from',
  'as',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'that',
  'this',
  'these',
  'those',
]);

function isCandidateEligibleToken(tok: TurkishToken, mode: TurkishAnalysisMode): boolean {
  if (
    tok.tokenClass !== 'lexical' &&
    tok.tokenClass !== 'symbol-code' &&
    tok.tokenClass !== 'lexical-apostrophe'
  ) {
    return false;
  }
  const coreLower =
    tok.tokenClass === 'lexical-apostrophe' && tok.apostropheStem
      ? turkishSurfaceLowercase(tok.apostropheStem)
      : tok.lowerSurface;
  if (coreLower.length < 2) {
    // Allow single-letter scientific letter token like "T" only inside multiword with symbol (e.g. "CD4+ T"),
    // handled specifically by checking single-token min length >= 2 separately.
    return tok.surface === 'T' || tok.surface === 'B';
  }
  if (TURKISH_STOP_CUES.has(coreLower)) return false;
  if (mode === 'mixed' && MIXED_ENGLISH_STOP_CUES.has(coreLower)) return false;
  return true;
}

export interface RankedTurkishCandidateGroup {
  readonly surfaceGroupKey: string;
  readonly representativeSurface: string;
  readonly observedSurfaces: readonly string[];
  readonly occurrenceCount: number;
  readonly tokenCount: number;
  readonly firstStart: number;
}

export interface DiscoverTurkishCandidatesInput {
  readonly parsedDocument: ParsedDocument;
  readonly tokens: readonly TurkishToken[];
  readonly mode: TurkishAnalysisMode;
  readonly existingSpanKeys?: ReadonlySet<string>;
  readonly maxOccurrences: number;
  readonly occurrenceTracker?: OccurrenceLimitTracker;
  readonly signal?: AbortSignal;
}

export interface DiscoverTurkishCandidatesOutput {
  readonly discoveryPolicyVersion: typeof TURKISH_DISCOVERY_POLICY_VERSION;
  readonly unknownCandidates: readonly TurkishUnknownCandidate[];
  readonly rankedGroups: readonly RankedTurkishCandidateGroup[];
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

export function discoverTurkishUnknownCandidates(
  input: DiscoverTurkishCandidatesInput,
): DiscoverTurkishCandidatesOutput {
  if (input.signal?.aborted) {
    throw new DOMException('Turkish candidate discovery aborted.', 'AbortError');
  }

  const tracker =
    input.occurrenceTracker ?? new OccurrenceLimitTracker(input.maxOccurrences);
  const existingKeys = input.existingSpanKeys ?? new Set<string>();
  const text = input.parsedDocument.text;

  interface DraftCandidate {
    readonly id: string;
    readonly start: number;
    readonly end: number;
    readonly surface: string;
    readonly sectionIndex: number;
    readonly sentenceId: number;
    readonly tokenCount: number;
    readonly surfaceGroupKey: string;
    readonly containsSymbolOrCodeToken: boolean;
  }

  const drafts: DraftCandidate[] = [];
  let incomplete = false;
  let incompleteReason: string | null = null;
  let scanOps = 0;

  for (let i = 0; i < input.tokens.length; i += 1) {
    if (input.signal?.aborted) {
      throw new DOMException('Turkish candidate discovery aborted.', 'AbortError');
    }
    const first = input.tokens[i];
    if (!isCandidateEligibleToken(first, input.mode)) continue;

    let containsSymbol =
      first.tokenClass === 'symbol-code' || first.isSymbolOrAcronym;

    for (
      let width = 1;
      width <= TURKISH_LIMITS.maxTokenNgramWidth && i + width - 1 < input.tokens.length;
      width += 1
    ) {
      scanOps += 1;
      if (scanOps > TURKISH_LIMITS.maxScanOpsBudget) {
        incomplete = true;
        incompleteReason = `Unknown candidate discovery exceeded bounded operation cap (${TURKISH_LIMITS.maxScanOpsBudget.toLocaleString('en-US')}).`;
        break;
      }

      const lastIdx = i + width - 1;
      const last = input.tokens[lastIdx];

      if (width > 1) {
        if (
          last.sectionIndex !== first.sectionIndex ||
          last.sentenceId !== first.sentenceId
        ) {
          break;
        }
        const prev = input.tokens[lastIdx - 1];
        const gap = text.slice(prev.end, last.start);
        if (!/^[ \t]+$/.test(gap)) {
          break;
        }
        if (!isCandidateEligibleToken(last, input.mode)) {
          break;
        }
        if (last.tokenClass === 'symbol-code' || last.isSymbolOrAcronym) {
          containsSymbol = true;
        }
      } else {
        // Single-token candidates require >= 2 chars and exclude bare 'T'/'B' letters
        if (first.surface.length < 2) {
          continue;
        }
      }

      const start = first.start;
      const end = last.end;
      if (!isSpanEligibleInDocument(start, end, input.parsedDocument)) {
        break;
      }

      const spanKey = `${start}:${end}`;
      if (existingKeys.has(spanKey)) {
        continue;
      }

      const surface = text.slice(start, end);
      if (surface.trim().length < 2 || isSplitSurrogateSpan(surface)) {
        continue;
      }

      try {
        tracker.add(start, end);
      } catch (err) {
        if (err instanceof OccurrenceLimitExceededError) {
          incomplete = true;
          incompleteReason = `Candidate discovery reached occurrence limit (${input.maxOccurrences.toLocaleString('en-US')}).`;
          break;
        }
        throw err;
      }

      drafts.push({
        id: `trcand:${start}:${end}`,
        start,
        end,
        surface,
        sectionIndex: first.sectionIndex,
        sentenceId: first.sentenceId,
        tokenCount: width,
        surfaceGroupKey: turkishSurfaceLowercase(surface),
        containsSymbolOrCodeToken: containsSymbol,
      });
    }

    if (incomplete) break;
  }

  // Group and count by Turkish surface key
  const groupStats = new Map<
    string,
    {
      surfaces: Map<string, number>;
      count: number;
      tokenCount: number;
      firstStart: number;
    }
  >();

  for (const d of drafts) {
    const existing = groupStats.get(d.surfaceGroupKey) ?? {
      surfaces: new Map<string, number>(),
      count: 0,
      tokenCount: d.tokenCount,
      firstStart: d.start,
    };
    existing.count += 1;
    existing.firstStart = Math.min(existing.firstStart, d.start);
    existing.surfaces.set(d.surface, (existing.surfaces.get(d.surface) ?? 0) + 1);
    groupStats.set(d.surfaceGroupKey, existing);
  }

  const unknownCandidates: TurkishUnknownCandidate[] = drafts.map((d) => {
    const count = groupStats.get(d.surfaceGroupKey)?.count ?? 1;
    return {
      id: d.id,
      start: d.start,
      end: d.end,
      surface: d.surface,
      sectionIndex: d.sectionIndex,
      sentenceId: d.sentenceId,
      tokenCount: d.tokenCount,
      surfaceGroupKey: d.surfaceGroupKey,
      occurrenceCountInDoc: count,
      containsSymbolOrCodeToken: d.containsSymbolOrCodeToken,
      heuristicKind: 'bounded-surface-ngram',
      discoveryPolicyVersion: TURKISH_DISCOVERY_POLICY_VERSION,
      rationale: d.containsSymbolOrCodeToken
        ? `Bounded ${d.tokenCount}-token unknown scientific/symbol surface candidate (${count}× in text); no automatic canonical add or POS certainty.`
        : `Bounded ${d.tokenCount}-token unknown Turkish/mixed surface candidate (${count}× in text); descriptive surface heuristic only.`,
    };
  });

  // Sort candidates deterministically by frequency desc -> tokenCount desc -> source offset asc
  unknownCandidates.sort(
    (a, b) =>
      b.occurrenceCountInDoc - a.occurrenceCountInDoc ||
      b.tokenCount - a.tokenCount ||
      compareTurkishSpans(a, b),
  );

  const rankedGroups: RankedTurkishCandidateGroup[] = Array.from(groupStats.entries())
    .map(([key, stats]) => {
      const sortedSurfaces = Array.from(stats.surfaces.keys()).sort(
        (a, b) =>
          (stats.surfaces.get(b) ?? 0) - (stats.surfaces.get(a) ?? 0) ||
          compareCodeUnits(a, b),
      );
      return {
        surfaceGroupKey: key,
        representativeSurface: sortedSurfaces[0] ?? key,
        observedSurfaces: sortedSurfaces,
        occurrenceCount: stats.count,
        tokenCount: stats.tokenCount,
        firstStart: stats.firstStart,
      };
    })
    .sort(
      (a, b) =>
        b.occurrenceCount - a.occurrenceCount ||
        b.tokenCount - a.tokenCount ||
        a.firstStart - b.firstStart ||
        compareCodeUnits(a.surfaceGroupKey, b.surfaceGroupKey),
    );

  return {
    discoveryPolicyVersion: TURKISH_DISCOVERY_POLICY_VERSION,
    unknownCandidates,
    rankedGroups,
    incomplete,
    incompleteReason,
  };
}

export function combineAndRankTurkishSpans(input: {
  readonly exactMatches: readonly TurkishExactMatch[];
  readonly morphologyHypotheses: readonly TurkishMorphologyHypothesis[];
  readonly unknownCandidates: readonly TurkishUnknownCandidate[];
}): TurkishCombinedSpanItem[] {
  interface MutableBucket {
    readonly spanKey: string;
    readonly start: number;
    readonly end: number;
    readonly surface: string;
    readonly sectionIndex: number;
    readonly sentenceId: number;
    exactMatch: TurkishExactMatch | null;
    morphology: TurkishMorphologyHypothesis | null;
    unknown: TurkishUnknownCandidate | null;
  }

  const bySpan = new Map<string, MutableBucket>();
  const ensureBucket = (
    start: number,
    end: number,
    surface: string,
    sectionIndex: number,
    sentenceId: number,
  ): MutableBucket => {
    const key = `${start}:${end}`;
    let bucket = bySpan.get(key);
    if (!bucket) {
      bucket = {
        spanKey: key,
        start,
        end,
        surface,
        sectionIndex,
        sentenceId,
        exactMatch: null,
        morphology: null,
        unknown: null,
      };
      bySpan.set(key, bucket);
    }
    return bucket;
  };

  for (const m of input.exactMatches) {
    ensureBucket(m.start, m.end, m.surface, m.sectionIndex, m.sentenceId).exactMatch = m;
  }
  for (const h of input.morphologyHypotheses) {
    ensureBucket(h.start, h.end, h.surface, h.sectionIndex, h.sentenceId).morphology = h;
  }
  for (const u of input.unknownCandidates) {
    ensureBucket(u.start, u.end, u.surface, u.sectionIndex, u.sentenceId).unknown = u;
  }

  const surfaceCounts = new Map<string, number>();
  for (const b of bySpan.values()) {
    const key = turkishSurfaceLowercase(b.surface);
    surfaceCounts.set(key, (surfaceCounts.get(key) ?? 0) + 1);
  }

  const combined: TurkishCombinedSpanItem[] = [];
  for (const b of bySpan.values()) {
    const kindsPresent: TurkishCandidateKind[] = [];
    if (b.exactMatch) kindsPresent.push('exact-registered');
    if (b.morphology) kindsPresent.push('morphology-hypothesis');
    if (b.unknown) kindsPresent.push('unknown-candidate');

    const primaryKind: TurkishCandidateKind =
      b.exactMatch
        ? 'exact-registered'
        : b.morphology
          ? 'morphology-hypothesis'
          : 'unknown-candidate';

    const rationaleParts: string[] = [];
    if (b.exactMatch) rationaleParts.push(b.exactMatch.rationale);
    if (b.morphology) rationaleParts.push(b.morphology.rationale);
    if (b.unknown && !b.exactMatch && !b.morphology) rationaleParts.push(b.unknown.rationale);

    combined.push({
      spanKey: b.spanKey,
      start: b.start,
      end: b.end,
      surface: b.surface,
      sectionIndex: b.sectionIndex,
      sentenceId: b.sentenceId,
      primaryKind,
      kindsPresent,
      exactMatchId: b.exactMatch?.id ?? null,
      morphologyHypothesisId: b.morphology?.id ?? null,
      unknownCandidateId: b.unknown?.id ?? null,
      occurrenceCountInDoc: surfaceCounts.get(turkishSurfaceLowercase(b.surface)) ?? 1,
      ambiguous: Boolean(b.exactMatch?.ambiguous || b.morphology?.ambiguous),
      protectedByAssertion: Boolean(
        b.exactMatch?.protectedByAssertion || b.morphology?.protectedByAssertion,
      ),
      rationale: rationaleParts.join(' '),
    });
  }

  combined.sort(compareTurkishSpans);
  return combined;
}
