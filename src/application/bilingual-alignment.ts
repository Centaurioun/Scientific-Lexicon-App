import type { QaPairedSegment, QaSectionScope } from '@/domain/writing-qa';
import { parsePlainTextDocument } from '@/application/document-input';
import type { ParsedDocument } from '@/domain/document-input';
import {
  assertValidValidatedEmbeddingRecord,
  computeSymmetricStsCosine,
  type LocalEmbeddingBackend,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';

export interface AlignmentSegment {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly sectionKind: string;
  readonly sectionLabel?: string;
}

export interface AlignmentSegmentReviewSignature {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface AlignmentProposal {
  readonly id: string;
  readonly sourceIds: readonly string[];
  readonly targetIds: readonly string[];
  readonly status: 'heuristic' | 'unmatched' | 'reviewed' | 'rejected';
  readonly reviewedSourceSignatures?: readonly AlignmentSegmentReviewSignature[];
  readonly reviewedTargetSignatures?: readonly AlignmentSegmentReviewSignature[];
}

export const SEMANTIC_ALIGNMENT_LIMITS = {
  maxSegmentsPerSide: 30,
  maxPairComparisons: 600,
  defaultMinCosineSimilarity: 0.35,
  defaultMaxSuggestionsPerSource: 2,
  defaultMaxTotalSuggestions: 30,
} as const;

export interface BilingualAlignmentRequestIdentity {
  readonly requestId: number;
  readonly sourceText: string;
  readonly targetText: string;
  readonly sourceSessionIdentity: string;
  readonly targetSessionIdentity: string;
  readonly sourceGeneration: string;
  readonly backend: LocalEmbeddingBackend | 'unavailable';
}

export function isBilingualAlignmentRequestFresh(
  expected: BilingualAlignmentRequestIdentity,
  current: BilingualAlignmentRequestIdentity,
): boolean {
  return (
    expected.requestId === current.requestId &&
    expected.sourceText === current.sourceText &&
    expected.targetText === current.targetText &&
    expected.sourceSessionIdentity === current.sourceSessionIdentity &&
    expected.targetSessionIdentity === current.targetSessionIdentity &&
    expected.sourceGeneration === current.sourceGeneration &&
    expected.backend === current.backend
  );
}

export interface SemanticAlignmentSuggestion {
  readonly suggestionId: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly sourceSpan: { readonly start: number; readonly end: number };
  readonly targetSpan: { readonly start: number; readonly end: number };
  readonly sourcePreview: string;
  readonly targetPreview: string;
  readonly cosineSimilarity: number;
  readonly rank: number;
  readonly backend: LocalEmbeddingBackend;
  readonly advisoryLabel: 'Heuristic semantic similarity suggestion (not translation equivalence)';
}

export interface SemanticAlignmentSuggestionReport {
  readonly suggestions: readonly SemanticAlignmentSuggestion[];
  readonly sourceTotalSegments: number;
  readonly sourceAnalyzedSegments: number;
  readonly sourceOmittedSegments: number;
  readonly targetTotalSegments: number;
  readonly targetAnalyzedSegments: number;
  readonly targetOmittedSegments: number;
  readonly pairComparisonsEvaluated: number;
  readonly pairBudgetTruncated: boolean;
  readonly omissionReasons: readonly string[];
}

export function buildAlignmentSegmentReviewSignatures(
  segmentIds: readonly string[],
  segments: readonly AlignmentSegment[],
): readonly AlignmentSegmentReviewSignature[] {
  const byId = new Map(segments.map((item) => [item.id, item]));
  const signatures: AlignmentSegmentReviewSignature[] = [];
  for (const id of segmentIds) {
    const seg = byId.get(id);
    if (!seg) continue;
    signatures.push({
      id: seg.id,
      start: seg.start,
      end: seg.end,
      text: seg.text,
    });
  }
  return signatures;
}

export function markProposalReviewedWithSignatures(
  proposal: AlignmentProposal,
  source: readonly AlignmentSegment[],
  target: readonly AlignmentSegment[],
): AlignmentProposal {
  const sourceSignatures = buildAlignmentSegmentReviewSignatures(proposal.sourceIds, source);
  const targetSignatures = buildAlignmentSegmentReviewSignatures(proposal.targetIds, target);
  if (
    sourceSignatures.length !== proposal.sourceIds.length ||
    targetSignatures.length !== proposal.targetIds.length ||
    sourceSignatures.length === 0 ||
    targetSignatures.length === 0
  ) {
    return {
      ...proposal,
      status: 'heuristic',
    };
  }
  return {
    ...proposal,
    status: 'reviewed',
    reviewedSourceSignatures: sourceSignatures,
    reviewedTargetSignatures: targetSignatures,
  };
}

export function segmentDocument(
  text: string,
  prefix: 'source' | 'target',
  parsed: ParsedDocument = parsePlainTextDocument(text),
): AlignmentSegment[] {
  if (parsed.text !== text) {
    throw new RangeError('Alignment document text must match its parsed source exactly.');
  }
  return parsed.sections
    .filter((section) => section.kind !== 'code')
    .flatMap((section, index) => {
      const raw = text.slice(section.start, section.end);
      const leading = raw.search(/\S/);
      const trailing = raw.search(/\s*$/);
      if (leading < 0) return [];
      const start = section.start + leading;
      const end = section.start + (trailing < 0 ? raw.length : trailing);
      if (end <= start) return [];
      return [
        {
          id: `${prefix}-${index}`,
          start,
          end,
          text: text.slice(start, end),
          sectionKind: section.kind,
          ...(section.label ? { sectionLabel: section.label } : {}),
        },
      ];
    });
}

export function proposeAlignment(
  source: readonly AlignmentSegment[],
  target: readonly AlignmentSegment[],
): AlignmentProposal[] {
  const count = Math.max(source.length, target.length);
  return Array.from({ length: count }, (_, index) => ({
    id: `alignment-${index}`,
    sourceIds: source[index] ? [source[index].id] : [],
    targetIds: target[index] ? [target[index].id] : [],
    status: source[index] && target[index] ? 'heuristic' : 'unmatched',
  }));
}

export function ambiguousAlignmentSegmentIds(
  proposals: readonly AlignmentProposal[],
): ReadonlySet<string> {
  const seenSource = new Set<string>();
  const seenTarget = new Set<string>();
  const ambiguous = new Set<string>();
  for (const proposal of proposals.filter((item) => item.status !== 'rejected')) {
    for (const id of proposal.sourceIds) {
      if (seenSource.has(id)) ambiguous.add(id);
      seenSource.add(id);
    }
    for (const id of proposal.targetIds) {
      if (seenTarget.has(id)) ambiguous.add(id);
      seenTarget.add(id);
    }
  }
  return ambiguous;
}

const KNOWN_QA_SECTION_SCOPES = new Set<QaSectionScope>([
  'abstract',
  'introduction',
  'methods',
  'results',
  'discussion',
  'conclusion',
]);

function normalizeSectionTokenToQaScope(token: string | undefined): QaSectionScope | null {
  if (!token) return null;
  const normalized = token.trim().toLowerCase();
  if (!normalized) return null;
  if (KNOWN_QA_SECTION_SCOPES.has(normalized as QaSectionScope)) {
    return normalized as QaSectionScope;
  }
  if (normalized.includes('abstract') || normalized.includes('özet')) return 'abstract';
  if (normalized.includes('introduction') || normalized.includes('giriş')) return 'introduction';
  if (
    normalized.includes('method') ||
    normalized.includes('materials') ||
    normalized.includes('yöntem')
  ) {
    return 'methods';
  }
  if (normalized.includes('result') || normalized.includes('bulgu')) return 'results';
  if (normalized.includes('discussion') || normalized.includes('tartışma')) return 'discussion';
  if (normalized.includes('conclusion') || normalized.includes('sonuç')) return 'conclusion';
  return null;
}

export function resolveKnownAlignmentSection(
  sourceSegments: readonly AlignmentSegment[],
  targetSegments: readonly AlignmentSegment[],
): QaSectionScope {
  const detected = new Set<QaSectionScope>();
  for (const seg of [...sourceSegments, ...targetSegments]) {
    const fromLabel = normalizeSectionTokenToQaScope(seg.sectionLabel);
    if (fromLabel) {
      detected.add(fromLabel);
      continue;
    }
    const fromKind = normalizeSectionTokenToQaScope(seg.sectionKind);
    if (fromKind) {
      detected.add(fromKind);
    }
  }
  if (detected.size === 1) {
    const [single] = Array.from(detected);
    return single ?? 'all';
  }
  return 'all';
}

function isValidSegmentForDocument(
  segment: AlignmentSegment,
  documentText?: string,
): boolean {
  if (
    !Number.isInteger(segment.start) ||
    !Number.isInteger(segment.end) ||
    segment.start < 0 ||
    segment.end <= segment.start
  ) {
    return false;
  }
  if (segment.text.trim().length === 0) {
    return false;
  }
  if (segment.text.length !== segment.end - segment.start) {
    return false;
  }
  if (typeof documentText === 'string') {
    if (segment.end > documentText.length) {
      return false;
    }
    if (documentText.slice(segment.start, segment.end) !== segment.text) {
      return false;
    }
  }
  return true;
}

function areReviewedSignaturesFresh(
  segmentIds: readonly string[],
  signatures: readonly AlignmentSegmentReviewSignature[] | undefined,
  byId: ReadonlyMap<string, AlignmentSegment>,
): boolean {
  if (!signatures) {
    return true;
  }
  if (signatures.length !== segmentIds.length) {
    return false;
  }
  for (let i = 0; i < segmentIds.length; i += 1) {
    const id = segmentIds[i]!;
    const sig = signatures[i];
    const current = byId.get(id);
    if (!sig || !current) return false;
    if (
      sig.id !== id ||
      sig.start !== current.start ||
      sig.end !== current.end ||
      sig.text !== current.text
    ) {
      return false;
    }
  }
  return true;
}

export interface ReviewedQaSegmentsOptions {
  readonly sourceDocumentText?: string;
  readonly targetDocumentText?: string;
}

export function reviewedQaSegments(
  proposals: readonly AlignmentProposal[],
  source: readonly AlignmentSegment[],
  target: readonly AlignmentSegment[],
  options: ReviewedQaSegmentsOptions = {},
): QaPairedSegment[] {
  const sourceById = new Map(source.map((item) => [item.id, item]));
  const targetById = new Map(target.map((item) => [item.id, item]));
  const ambiguous = ambiguousAlignmentSegmentIds(proposals);

  const pairs: QaPairedSegment[] = [];

  for (const item of proposals) {
    if (item.status !== 'reviewed') continue;
    if (item.sourceIds.length === 0 || item.targetIds.length === 0) continue;

    // Duplicate IDs within a single proposal or across proposals are rejected
    if (new Set(item.sourceIds).size !== item.sourceIds.length) continue;
    if (new Set(item.targetIds).size !== item.targetIds.length) continue;
    if (item.sourceIds.some((id) => ambiguous.has(id))) continue;
    if (item.targetIds.some((id) => ambiguous.has(id))) continue;

    // Every referenced source and target segment ID must exist and be span-valid in the current state
    const resolvedSourceSegments: AlignmentSegment[] = [];
    let validSource = true;
    for (const id of item.sourceIds) {
      const seg = sourceById.get(id);
      if (!seg || !isValidSegmentForDocument(seg, options.sourceDocumentText)) {
        validSource = false;
        break;
      }
      resolvedSourceSegments.push(seg);
    }
    if (!validSource) continue;

    const resolvedTargetSegments: AlignmentSegment[] = [];
    let validTarget = true;
    for (const id of item.targetIds) {
      const seg = targetById.get(id);
      if (!seg || !isValidSegmentForDocument(seg, options.targetDocumentText)) {
        validTarget = false;
        break;
      }
      resolvedTargetSegments.push(seg);
    }
    if (!validTarget) continue;

    // If reviewed signatures were captured at review time, verify exact segment freshness
    if (
      !areReviewedSignaturesFresh(item.sourceIds, item.reviewedSourceSignatures, sourceById) ||
      !areReviewedSignaturesFresh(item.targetIds, item.reviewedTargetSignatures, targetById)
    ) {
      continue;
    }

    const sourceText = resolvedSourceSegments.map((seg) => seg.text).join('\n\n');
    const targetText = resolvedTargetSegments.map((seg) => seg.text).join('\n\n');
    if (sourceText.trim().length === 0 || targetText.trim().length === 0) continue;

    pairs.push({
      id: item.id,
      section: resolveKnownAlignmentSection(resolvedSourceSegments, resolvedTargetSegments),
      sourceText,
      targetText,
    });
  }

  return pairs;
}

export interface ComputeSemanticAlignmentSuggestionsInput {
  readonly source: readonly AlignmentSegment[];
  readonly target: readonly AlignmentSegment[];
  readonly sourceEmbeddings: ReadonlyMap<string, ValidatedEmbeddingRecord>;
  readonly targetEmbeddings: ReadonlyMap<string, ValidatedEmbeddingRecord>;
  readonly maxSegmentsPerSide?: number;
  readonly maxPairComparisons?: number;
  readonly minCosineSimilarity?: number;
  readonly maxSuggestionsPerSource?: number;
  readonly maxTotalSuggestions?: number;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function computeSemanticAlignmentSuggestions(
  input: ComputeSemanticAlignmentSuggestionsInput,
): SemanticAlignmentSuggestionReport {
  const maxSegmentsPerSide = Math.max(
    1,
    Math.min(
      SEMANTIC_ALIGNMENT_LIMITS.maxSegmentsPerSide,
      input.maxSegmentsPerSide ?? SEMANTIC_ALIGNMENT_LIMITS.maxSegmentsPerSide,
    ),
  );
  const maxPairComparisons = Math.max(
    1,
    Math.min(
      SEMANTIC_ALIGNMENT_LIMITS.maxPairComparisons,
      input.maxPairComparisons ?? SEMANTIC_ALIGNMENT_LIMITS.maxPairComparisons,
    ),
  );
  const minCosineSimilarity =
    input.minCosineSimilarity ?? SEMANTIC_ALIGNMENT_LIMITS.defaultMinCosineSimilarity;
  const maxSuggestionsPerSource = Math.max(
    1,
    input.maxSuggestionsPerSource ?? SEMANTIC_ALIGNMENT_LIMITS.defaultMaxSuggestionsPerSource,
  );
  const maxTotalSuggestions = Math.max(
    1,
    input.maxTotalSuggestions ?? SEMANTIC_ALIGNMENT_LIMITS.defaultMaxTotalSuggestions,
  );

  const omissionReasons: string[] = [];

  const boundedSource = input.source.slice(0, maxSegmentsPerSide);
  const boundedTarget = input.target.slice(0, maxSegmentsPerSide);
  const sourceOmittedByCap = Math.max(0, input.source.length - boundedSource.length);
  const targetOmittedByCap = Math.max(0, input.target.length - boundedTarget.length);

  if (sourceOmittedByCap > 0) {
    omissionReasons.push(
      `${sourceOmittedByCap} source segment(s) omitted beyond per-side cap (${maxSegmentsPerSide}).`,
    );
  }
  if (targetOmittedByCap > 0) {
    omissionReasons.push(
      `${targetOmittedByCap} target segment(s) omitted beyond per-side cap (${maxSegmentsPerSide}).`,
    );
  }

  const validSourceEntries: Array<{
    readonly segment: AlignmentSegment;
    readonly embedding: ValidatedEmbeddingRecord;
  }> = [];
  let missingSourceEmbeddings = 0;

  for (const seg of boundedSource) {
    const emb = input.sourceEmbeddings.get(seg.id);
    if (!emb) {
      missingSourceEmbeddings += 1;
      continue;
    }
    assertValidValidatedEmbeddingRecord(emb);
    if (emb.scope.taskProfile !== 'sts-similarity') {
      throw new Error(
        `Bilingual semantic alignment requires symmetric sts-similarity source vectors; received "${emb.scope.taskProfile}" for ${seg.id}.`,
      );
    }
    validSourceEntries.push({ segment: seg, embedding: emb });
  }

  const validTargetEntries: Array<{
    readonly segment: AlignmentSegment;
    readonly embedding: ValidatedEmbeddingRecord;
  }> = [];
  let missingTargetEmbeddings = 0;

  for (const seg of boundedTarget) {
    const emb = input.targetEmbeddings.get(seg.id);
    if (!emb) {
      missingTargetEmbeddings += 1;
      continue;
    }
    assertValidValidatedEmbeddingRecord(emb);
    if (emb.scope.taskProfile !== 'sts-similarity') {
      throw new Error(
        `Bilingual semantic alignment requires symmetric sts-similarity target vectors; received "${emb.scope.taskProfile}" for ${seg.id}.`,
      );
    }
    validTargetEntries.push({ segment: seg, embedding: emb });
  }

  if (missingSourceEmbeddings > 0) {
    omissionReasons.push(
      `${missingSourceEmbeddings} source segment(s) lacked valid STS embeddings.`,
    );
  }
  if (missingTargetEmbeddings > 0) {
    omissionReasons.push(
      `${missingTargetEmbeddings} target segment(s) lacked valid STS embeddings.`,
    );
  }

  let pairComparisonsEvaluated = 0;
  let pairBudgetTruncated = false;

  const perSourceSuggestions: Array<Omit<SemanticAlignmentSuggestion, 'rank'>> = [];

  for (const srcEntry of validSourceEntries) {
    if (pairBudgetTruncated) break;
    const candidateForSource: Array<Omit<SemanticAlignmentSuggestion, 'rank'>> = [];

    for (const tgtEntry of validTargetEntries) {
      if (pairComparisonsEvaluated >= maxPairComparisons) {
        pairBudgetTruncated = true;
        break;
      }
      pairComparisonsEvaluated += 1;
      const cosine = computeSymmetricStsCosine(srcEntry.embedding, tgtEntry.embedding);
      if (cosine < minCosineSimilarity) {
        continue;
      }
      candidateForSource.push({
        suggestionId: `sem-align:${srcEntry.segment.id}:${tgtEntry.segment.id}`,
        sourceId: srcEntry.segment.id,
        targetId: tgtEntry.segment.id,
        sourceSpan: { start: srcEntry.segment.start, end: srcEntry.segment.end },
        targetSpan: { start: tgtEntry.segment.start, end: tgtEntry.segment.end },
        sourcePreview: srcEntry.segment.text.slice(0, 140),
        targetPreview: tgtEntry.segment.text.slice(0, 140),
        cosineSimilarity: Math.round(cosine * 10000) / 10000,
        backend: srcEntry.embedding.scope.space.backend,
        advisoryLabel: 'Heuristic semantic similarity suggestion (not translation equivalence)',
      });
    }

    candidateForSource.sort((a, b) => {
      if (b.cosineSimilarity !== a.cosineSimilarity) {
        return b.cosineSimilarity - a.cosineSimilarity;
      }
      return compareCodeUnits(a.targetId, b.targetId);
    });

    perSourceSuggestions.push(...candidateForSource.slice(0, maxSuggestionsPerSource));
  }

  if (pairBudgetTruncated) {
    omissionReasons.push(
      `Pair comparison budget reached (${maxPairComparisons} comparisons); remaining pairs were omitted.`,
    );
  }

  perSourceSuggestions.sort((a, b) => {
    if (b.cosineSimilarity !== a.cosineSimilarity) {
      return b.cosineSimilarity - a.cosineSimilarity;
    }
    const srcCmp = compareCodeUnits(a.sourceId, b.sourceId);
    if (srcCmp !== 0) return srcCmp;
    return compareCodeUnits(a.targetId, b.targetId);
  });

  const suggestions: SemanticAlignmentSuggestion[] = perSourceSuggestions
    .slice(0, maxTotalSuggestions)
    .map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

  const sourceAnalyzedSegments = validSourceEntries.length;
  const targetAnalyzedSegments = validTargetEntries.length;

  return {
    suggestions,
    sourceTotalSegments: input.source.length,
    sourceAnalyzedSegments,
    sourceOmittedSegments: Math.max(0, input.source.length - sourceAnalyzedSegments),
    targetTotalSegments: input.target.length,
    targetAnalyzedSegments,
    targetOmittedSegments: Math.max(0, input.target.length - targetAnalyzedSegments),
    pairComparisonsEvaluated,
    pairBudgetTruncated,
    omissionReasons,
  };
}

/**
 * Stages a semantic suggestion into alignment proposals as `status: 'heuristic'`.
 * Never overwrites a manual `'reviewed'` or `'rejected'` proposal and never auto-marks `'reviewed'`.
 */
export function stageSemanticSuggestionIntoProposals(
  proposals: readonly AlignmentProposal[],
  suggestion: Pick<SemanticAlignmentSuggestion, 'sourceId' | 'targetId'>,
): {
  readonly nextProposals: AlignmentProposal[];
  readonly staged: boolean;
  readonly blockedReason: string | null;
} {
  // Check if sourceId or targetId is already locked in a manual reviewed or rejected proposal
  const protectedProposal = proposals.find(
    (item) =>
      (item.status === 'reviewed' || item.status === 'rejected') &&
      (item.sourceIds.includes(suggestion.sourceId) ||
        item.targetIds.includes(suggestion.targetId)),
  );
  if (protectedProposal) {
    return {
      nextProposals: [...proposals],
      staged: false,
      blockedReason: `Segment is already part of ${protectedProposal.status} proposal ${protectedProposal.id}; manual decisions are never overwritten.`,
    };
  }

  const existingHeuristicIndex = proposals.findIndex(
    (item) =>
      (item.status === 'heuristic' || item.status === 'unmatched') &&
      item.sourceIds.length === 1 &&
      item.sourceIds[0] === suggestion.sourceId,
  );

  if (existingHeuristicIndex >= 0) {
    const nextProposals = proposals.map((item, index) =>
      index === existingHeuristicIndex
        ? {
            ...item,
            sourceIds: [suggestion.sourceId],
            targetIds: [suggestion.targetId],
            status: 'heuristic' as const,
            reviewedSourceSignatures: undefined,
            reviewedTargetSignatures: undefined,
          }
        : item,
    );
    return {
      nextProposals,
      staged: true,
      blockedReason: null,
    };
  }

  const nextId = `alignment-sem-${suggestion.sourceId}-${suggestion.targetId}`;
  return {
    nextProposals: [
      ...proposals,
      {
        id: nextId,
        sourceIds: [suggestion.sourceId],
        targetIds: [suggestion.targetId],
        status: 'heuristic',
      },
    ],
    staged: true,
    blockedReason: null,
  };
}
