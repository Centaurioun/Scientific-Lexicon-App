import type {
  AcronymExpansionHypothesis,
  CandidateEvidence,
} from '@/domain/candidate-evidence';
import type { DictionaryPackSuggestion } from '@/domain/dictionary-pack';
import {
  validateParsedDocument,
  type DocumentSection,
  type ExcludedRange,
  type ParsedDocument,
} from '@/domain/document-input';
import {
  CANDIDATE_GRAMMAR_VERSION,
  compareOccurrences,
  makeOccurrenceId,
  MATCH_BOUNDARY_POLICY,
  type ExtractionRun,
  type NlpEngine,
  type RegisteredMatcher,
  type Token,
} from '@/domain/extraction';
import {
  DEFAULT_CANDIDATE_OCCURRENCES,
  DEFAULT_PROCESSING_LIMITS,
  MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS,
  MAX_TEXT_UTF16_CODE_UNITS,
  MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES,
  parseProcessingLimits,
  resolveChunkedDocumentCapacityBounds,
  WholeRunOccurrenceLimitTracker,
  type ProcessingLimits,
} from '@/domain/processing-limits';
import { activeCanonicalExpressions, type LibrarySnapshot, type Occurrence } from '@/domain/schema';
import {
  analyzeText,
  formatExtractionAlgorithmVersion,
  InputLimitError,
  type AnalyzeTextOptions,
} from './extraction';

/**
 * R2 (H04) & FC02 — Safe Bounded Block-Aware Extraction Orchestration
 *
 * Processes long synthetic/research documents in bounded UTF-16 blocks while preserving:
 * - Exact global UTF-16 code unit offsets (never splits surrogate pairs, words, symbols, or exclusion ranges)
 * - Overlap derived from the maximum phrase/registered-expression window so cross-boundary
 *   terms and multi-word expressions are never lost
 * - Global deduplication by exact [start, end) span identity, preserving known/ambiguous precedence
 * - Clear distinction between whole-document input capacity (up to 1,000,000 UTF-16 chars across <= 64 blocks),
 *   per-block processing limits (`maxTextUtf16CodeUnits <= 200,000`, `maxCandidateOccurrences <= 10,000`),
 *   and whole-run candidate occurrence bounds (`maxWholeRunCandidateOccurrences`, default 25,000, max 50,000)
 * - Explicit block coverage accounting (never truncates silently)
 */

export const DEFAULT_BLOCK_TARGET_CHARS = 32_000;
export const MIN_BLOCK_TARGET_CHARS = 256;
export const MAX_TOTAL_CHUNKED_BLOCKS = 64;

export interface DocumentBlockSlice {
  readonly blockIndex: number;
  /** Inclusive core start (global UTF-16 offset). */
  readonly coreStart: number;
  /** Exclusive core end (global UTF-16 offset). */
  readonly coreEnd: number;
  /** Inclusive slice start including left overlap (global UTF-16 offset). */
  readonly sliceStart: number;
  /** Exclusive slice end including right overlap (global UTF-16 offset). */
  readonly sliceEnd: number;
  /** Alias for sliceStart. */
  readonly rawStart: number;
  /** Alias for sliceEnd. */
  readonly rawEnd: number;
}

export interface BlockExtractionCoverage {
  readonly blockMode: 'single-pass' | 'bounded-blocks';
  readonly totalBlocks: number;
  readonly completedBlocks: number;
  readonly analyzedBlocks: number;
  readonly totalUtf16Chars: number;
  readonly coveredUtf16Chars: number;
  readonly overlapUtf16Chars: number;
  readonly overlapChars: number;
  readonly maxBlockChars: number;
  readonly perBlockOccurrenceLimit: number;
  readonly wholeRunOccurrenceLimit: number;
  readonly isComplete: boolean;
}

export interface AnalyzeTextInBlocksOptions extends AnalyzeTextOptions {
  /** Target UTF-16 size of each core block (defaults to 32,000). */
  readonly maxBlockChars?: number;
  /** Alias for maxBlockChars. */
  readonly targetBlockChars?: number;
  /** Maximum total blocks allowed before rejecting with InputLimitError (defaults to 64). */
  readonly maxBlocks?: number;
  /** Optional explicit overlap in UTF-16 chars (otherwise derived from grammar + lexicon). */
  readonly minOverlapChars?: number;
  /** Whole-document UTF-16 ceiling across bounded blocks (defaults to MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS = 1,000,000). */
  readonly maxWholeDocumentUtf16CodeUnits?: number;
  /** Whole-run distinct occurrence ceiling across bounded blocks (defaults to 25,000, max 50,000). */
  readonly maxWholeRunCandidateOccurrences?: number;
  readonly onBlockProgress?: (progress: {
    readonly completedBlocks: number;
    readonly totalBlocks: number;
  }) => void;
}

export interface BlockExtractionResult {
  readonly run: ExtractionRun;
  readonly coverage: BlockExtractionCoverage;
  readonly blockCoverage: BlockExtractionCoverage;
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function isSafeWhitespaceChar(ch: string): boolean {
  return ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t';
}

function isInsideExcludedRange(offset: number, excluded?: readonly ExcludedRange[]): ExcludedRange | null {
  if (!excluded || excluded.length === 0) return null;
  for (const r of excluded) {
    if (offset > r.start && offset < r.end) return r;
    if (r.start >= offset) break;
  }
  return null;
}

/**
 * Adjusts a candidate split offset so it never splits inside a UTF-16 surrogate pair,
 * inside a word/symbol token, or inside a ParsedDocument excluded range.
 */
export function snapToSafeBoundary(
  text: string,
  targetOffset: number,
  minOffset: number,
  maxOffset: number,
  excludedRanges?: readonly ExcludedRange[],
  preferDirection: 'backward' | 'forward' = 'backward',
): number {
  let pos = Math.max(minOffset, Math.min(maxOffset, targetOffset));
  if (pos <= minOffset || pos >= maxOffset) return pos;

  // Never split a surrogate pair
  if (
    pos > 0 &&
    pos < text.length &&
    isHighSurrogate(text.charCodeAt(pos - 1)) &&
    isLowSurrogate(text.charCodeAt(pos))
  ) {
    pos = preferDirection === 'backward' ? pos - 1 : pos + 1;
  }

  // Never split inside an excluded range
  const insideEx = isInsideExcludedRange(pos, excludedRanges);
  if (insideEx) {
    pos =
      preferDirection === 'backward'
        ? Math.max(minOffset, insideEx.start)
        : Math.min(maxOffset, insideEx.end);
  }

  // Prefer paragraph break ("\n\n") nearby first
  const searchWindow = 240;
  if (preferDirection === 'backward') {
    const windowStart = Math.max(minOffset, pos - searchWindow);
    const paraBreak = text.lastIndexOf('\n\n', pos);
    if (paraBreak >= windowStart && paraBreak + 2 <= maxOffset) {
      const candidate = paraBreak + 2;
      if (!isInsideExcludedRange(candidate, excludedRanges)) {
        return candidate;
      }
    }
    // Fall back to sentence/newline/whitespace boundary
    for (let i = pos; i > minOffset; i -= 1) {
      if (
        isSafeWhitespaceChar(text[i - 1]!) &&
        !isSafeWhitespaceChar(text[i] ?? '') &&
        !isInsideExcludedRange(i, excludedRanges)
      ) {
        return i;
      }
    }
  } else {
    const windowEnd = Math.min(maxOffset, pos + searchWindow);
    const paraBreak = text.indexOf('\n\n', pos);
    if (paraBreak !== -1 && paraBreak + 2 <= windowEnd) {
      const candidate = paraBreak + 2;
      if (!isInsideExcludedRange(candidate, excludedRanges)) {
        return candidate;
      }
    }
    for (let i = pos; i < maxOffset; i += 1) {
      if (
        isSafeWhitespaceChar(text[i]!) &&
        !isInsideExcludedRange(i + 1, excludedRanges)
      ) {
        const nextPos =
          text[i] === '\r' && text[i + 1] === '\n' && !isInsideExcludedRange(i + 2, excludedRanges)
            ? i + 2
            : i + 1;
        return Math.min(maxOffset, nextPos);
      }
    }
  }

  // Final surrogate safety guard
  if (
    pos > 0 &&
    pos < text.length &&
    isHighSurrogate(text.charCodeAt(pos - 1)) &&
    isLowSurrogate(text.charCodeAt(pos))
  ) {
    return pos - 1;
  }
  return pos;
}

/**
 * Computes overlap in UTF-16 chars from the active canonical lexicon's longest expression
 * and the maximum 8-token candidate phrase grammar window so cross-boundary phrases are covered.
 */
export function deriveSafeBlockOverlapChars(
  snapshot: LibrarySnapshot,
  minOverlapChars = 192,
): number {
  let maxExprLen = 0;
  for (const expr of activeCanonicalExpressions(snapshot)) {
    if (expr.text.length > maxExprLen) {
      maxExprLen = expr.text.length;
    }
  }
  // 8-token phrase grammar upper bound (~160-192 chars) or longest expression + safety margin
  return Math.max(minOverlapChars, maxExprLen + 48);
}

/**
 * Partitions a document into bounded, boundary-safe UTF-16 slices with deterministic overlap.
 */
export function planBoundedDocumentBlocks(params: {
  readonly text: string;
  readonly maxBlockChars?: number;
  readonly targetBlockChars?: number;
  readonly overlapChars: number;
  readonly excludedRanges?: readonly ExcludedRange[];
  readonly maxBlocks?: number;
}): DocumentBlockSlice[] {
  const { text, excludedRanges } = params;
  const requestedBlockChars =
    params.maxBlockChars ?? params.targetBlockChars ?? DEFAULT_BLOCK_TARGET_CHARS;
  if (!Number.isSafeInteger(requestedBlockChars) || requestedBlockChars < 1) {
    throw new RangeError('maxBlockChars must be a positive safe integer.');
  }
  const maxBlockChars = Math.max(
    MIN_BLOCK_TARGET_CHARS,
    Math.min(MAX_TEXT_UTF16_CODE_UNITS, requestedBlockChars),
  );
  const requestedMaxBlocks = params.maxBlocks ?? MAX_TOTAL_CHUNKED_BLOCKS;
  if (
    !Number.isSafeInteger(requestedMaxBlocks) ||
    requestedMaxBlocks < 1 ||
    requestedMaxBlocks > MAX_TOTAL_CHUNKED_BLOCKS
  ) {
    throw new RangeError(
      `maxBlocks must be a safe integer between 1 and ${MAX_TOTAL_CHUNKED_BLOCKS}.`,
    );
  }
  const maxBlocks = requestedMaxBlocks;
  if (!Number.isSafeInteger(params.overlapChars) || params.overlapChars < 0) {
    throw new RangeError('overlapChars must be a non-negative safe integer.');
  }
  const overlapChars = params.overlapChars;

  if (text.length <= maxBlockChars) {
    return [
      {
        blockIndex: 0,
        coreStart: 0,
        coreEnd: text.length,
        sliceStart: 0,
        sliceEnd: text.length,
        rawStart: 0,
        rawEnd: text.length,
      },
    ];
  }

  const slices: DocumentBlockSlice[] = [];
  let coreStart = 0;
  let blockIndex = 0;

  while (coreStart < text.length) {
    if (blockIndex >= maxBlocks) {
      throw new InputLimitError(
        `Document requires more than the bounded limit of ${maxBlocks} analysis blocks. Input is rejected rather than truncated.`,
      );
    }

    const rawCoreEnd = Math.min(text.length, coreStart + maxBlockChars);
    let coreEnd =
      rawCoreEnd >= text.length
        ? text.length
        : snapToSafeBoundary(text, rawCoreEnd, coreStart + 1, text.length, excludedRanges, 'backward');

    // Guarantee forward progress even on pathological single-token strings without whitespace
    if (coreEnd <= coreStart) {
      coreEnd = rawCoreEnd;
      if (
        coreEnd > coreStart &&
        coreEnd < text.length &&
        isHighSurrogate(text.charCodeAt(coreEnd - 1)) &&
        isLowSurrogate(text.charCodeAt(coreEnd))
      ) {
        coreEnd = Math.min(text.length, coreEnd + 1);
      }
    }

    const sliceStart =
      coreStart === 0
        ? 0
        : snapToSafeBoundary(
            text,
            Math.max(0, coreStart - overlapChars),
            0,
            coreStart,
            excludedRanges,
            'backward',
          );

    const sliceEnd =
      coreEnd >= text.length
        ? text.length
        : snapToSafeBoundary(
            text,
            Math.min(text.length, coreEnd + overlapChars),
            coreEnd,
            text.length,
            excludedRanges,
            'forward',
          );

    slices.push({
      blockIndex,
      coreStart,
      coreEnd,
      sliceStart,
      sliceEnd,
      rawStart: sliceStart,
      rawEnd: sliceEnd,
    });

    coreStart = coreEnd;
    blockIndex += 1;
  }

  return slices;
}

function sliceParsedDocumentForBlock(
  doc: ParsedDocument,
  sliceStart: number,
  sliceEnd: number,
): ParsedDocument {
  const blockText = doc.text.slice(sliceStart, sliceEnd);
  const sections: DocumentSection[] = [];
  for (const sec of doc.sections) {
    if (sec.end <= sliceStart) continue;
    if (sec.start >= sliceEnd) break;
    const s = Math.max(sec.start, sliceStart) - sliceStart;
    const e = Math.min(sec.end, sliceEnd) - sliceStart;
    if (e > s) {
      sections.push({
        start: s,
        end: e,
        kind: sec.kind,
        ...(sec.label ? { label: sec.label } : {}),
      });
    }
  }

  const excludedRanges: ExcludedRange[] = [];
  for (const ex of doc.excludedRanges) {
    if (ex.end <= sliceStart) continue;
    if (ex.start >= sliceEnd) break;
    const s = Math.max(ex.start, sliceStart) - sliceStart;
    const e = Math.min(ex.end, sliceEnd) - sliceStart;
    if (e > s) {
      excludedRanges.push({
        start: s,
        end: e,
        reason: ex.reason,
      });
    }
  }

  return validateParsedDocument({
    format: doc.format,
    text: blockText,
    parserVersion: doc.parserVersion,
    sections,
    excludedRanges,
    warnings: doc.warnings,
  });
}

function occurrencePrecedence(state: Occurrence['state']): number {
  switch (state) {
    case 'known-form':
      return 4;
    case 'ambiguous':
      return 3;
    case 'possible-new-form':
      return 2;
    case 'new-candidate':
      return 1;
  }
}

/**
 * Analyzes a document in bounded blocks with exact global UTF-16 offset mapping,
 * cross-boundary overlap, global deduplication, and AbortSignal cancellation.
 * Falls back transparently to single-pass `analyzeText` when the document fits in one block.
 */
export async function analyzeTextInBoundedBlocks(
  text: string,
  snapshot: LibrarySnapshot,
  nlp: NlpEngine,
  matcher: RegisteredMatcher,
  options: AnalyzeTextInBlocksOptions = {},
): Promise<BlockExtractionResult> {
  if (options.signal?.aborted) {
    throw new DOMException('Extraction analysis was aborted.', 'AbortError');
  }

  const limits: ProcessingLimits = parseProcessingLimits(
    options.limits ?? DEFAULT_PROCESSING_LIMITS,
  );
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new InputLimitError('Input text must not be empty or whitespace-only.');
  }

  const requestedBlockChars =
    options.maxBlockChars ?? options.targetBlockChars ?? DEFAULT_BLOCK_TARGET_CHARS;
  if (!Number.isSafeInteger(requestedBlockChars) || requestedBlockChars < 1) {
    throw new RangeError('maxBlockChars must be a positive safe integer.');
  }
  if (
    options.minOverlapChars !== undefined &&
    (!Number.isSafeInteger(options.minOverlapChars) ||
      options.minOverlapChars < 0 ||
      options.minOverlapChars > MAX_TEXT_UTF16_CODE_UNITS)
  ) {
    throw new RangeError(
      `minOverlapChars must be a safe integer between 0 and ${MAX_TEXT_UTF16_CODE_UNITS}.`,
    );
  }
  if (
    options.maxWholeDocumentUtf16CodeUnits !== undefined &&
    (!Number.isSafeInteger(options.maxWholeDocumentUtf16CodeUnits) ||
      options.maxWholeDocumentUtf16CodeUnits < 1 ||
      options.maxWholeDocumentUtf16CodeUnits > MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS)
  ) {
    throw new RangeError(
      `maxWholeDocumentUtf16CodeUnits must be a safe integer between 1 and ${MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS}.`,
    );
  }
  if (
    options.maxWholeRunCandidateOccurrences !== undefined &&
    (!Number.isSafeInteger(options.maxWholeRunCandidateOccurrences) ||
      options.maxWholeRunCandidateOccurrences < 1 ||
      options.maxWholeRunCandidateOccurrences > MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES)
  ) {
    throw new RangeError(
      `maxWholeRunCandidateOccurrences must be a safe integer between 1 and ${MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES}.`,
    );
  }

  const bounds = resolveChunkedDocumentCapacityBounds(limits);
  const effectiveWholeDocumentUtf16Limit =
    options.maxWholeDocumentUtf16CodeUnits !== undefined
      ? Math.min(bounds.maxWholeDocumentUtf16CodeUnits, options.maxWholeDocumentUtf16CodeUnits)
      : bounds.maxWholeDocumentUtf16CodeUnits;

  if (text.length > effectiveWholeDocumentUtf16Limit) {
    throw new InputLimitError(
      `Input text exceeds the ${effectiveWholeDocumentUtf16Limit.toLocaleString('en-US')} UTF-16 character limit (${text.length.toLocaleString('en-US')} provided). Input is rejected rather than truncated.`,
    );
  }

  if (text.length > limits.maxTextUtf16CodeUnits) {
    const byteLength = new TextEncoder().encode(text).byteLength;
    if (byteLength > limits.maxTxtInputBytes) {
      throw new InputLimitError(
        `Input text exceeds the ${limits.maxTxtInputBytes.toLocaleString('en-US')} byte size limit (${byteLength.toLocaleString('en-US')} UTF-8 bytes). Input is rejected rather than truncated.`,
      );
    }
  }

  const effectiveWholeRunOccurrenceLimit =
    limits.maxCandidateOccurrences < DEFAULT_CANDIDATE_OCCURRENCES
      ? Math.min(
          limits.maxCandidateOccurrences,
          options.maxWholeRunCandidateOccurrences ?? limits.maxCandidateOccurrences,
        )
      : (options.maxWholeRunCandidateOccurrences ?? bounds.maxWholeRunCandidateOccurrences);

  const overlapChars = deriveSafeBlockOverlapChars(snapshot, options.minOverlapChars ?? 192);
  const safeMaxPerBlockChars =
    limits.maxTextUtf16CodeUnits > overlapChars * 2 + 512
      ? Math.min(requestedBlockChars, limits.maxTextUtf16CodeUnits - overlapChars * 2 - 512)
      : requestedBlockChars;
  const maxBlockChars = Math.max(MIN_BLOCK_TARGET_CHARS, safeMaxPerBlockChars);
  const blocks = planBoundedDocumentBlocks({
    text,
    maxBlockChars,
    overlapChars,
    excludedRanges: options.parsedDocument?.excludedRanges,
    maxBlocks: options.maxBlocks,
  });

  if (blocks.length <= 1) {
    const run = await analyzeText(text, snapshot, nlp, matcher, options);
    options.onBlockProgress?.({ completedBlocks: 1, totalBlocks: 1 });
    const coverage: BlockExtractionCoverage = {
      blockMode: 'single-pass',
      totalBlocks: 1,
      completedBlocks: 1,
      analyzedBlocks: 1,
      totalUtf16Chars: text.length,
      coveredUtf16Chars: text.length,
      overlapUtf16Chars: 0,
      overlapChars: 0,
      maxBlockChars,
      perBlockOccurrenceLimit: limits.maxCandidateOccurrences,
      wholeRunOccurrenceLimit: limits.maxCandidateOccurrences,
      isComplete: true,
    };
    return {
      run,
      coverage,
      blockCoverage: coverage,
    };
  }

  const globalTracker = new WholeRunOccurrenceLimitTracker(effectiveWholeRunOccurrenceLimit);
  const globalOccurrences = new Map<string, Occurrence>();
  const globalTokensBySpan = new Map<string, Token>();
  let globalEvidence: Map<string, CandidateEvidence> | undefined;
  let globalHypotheses: AcronymExpansionHypothesis[] | undefined;
  let globalPackSuggestions: Map<string, DictionaryPackSuggestion[]> | undefined;
  let algorithmVersion = '';
  let sentenceOffset = 0;

  for (let idx = 0; idx < blocks.length; idx += 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Extraction analysis was aborted.', 'AbortError');
    }

    const block = blocks[idx]!;
    const blockText = text.slice(block.sliceStart, block.sliceEnd);
    if (blockText.trim().length === 0) {
      options.onBlockProgress?.({ completedBlocks: idx + 1, totalBlocks: blocks.length });
      continue;
    }

    const blockParsedDoc = options.parsedDocument
      ? sliceParsedDocumentForBlock(options.parsedDocument, block.sliceStart, block.sliceEnd)
      : undefined;

    const blockRun = await analyzeText(blockText, snapshot, nlp, matcher, {
      ...options,
      parsedDocument: blockParsedDoc,
      limits,
    });
    algorithmVersion = blockRun.algorithmVersion;

    // Map tokens inside [coreStart, coreEnd) with global UTF-16 offsets & monotonic sentence IDs
    let maxBlockSentenceId = -1;
    for (const tok of blockRun.tokens ?? []) {
      const globalStart = block.sliceStart + tok.start;
      const globalEnd = block.sliceStart + tok.end;
      if (globalStart < block.coreStart || globalStart >= block.coreEnd) continue;
      const tokKey = `${globalStart}:${globalEnd}`;
      if (!globalTokensBySpan.has(tokKey)) {
        globalTokensBySpan.set(tokKey, {
          ...tok,
          start: globalStart,
          end: globalEnd,
          sentenceId: tok.sentenceId + sentenceOffset,
        });
      }
      if (tok.sentenceId > maxBlockSentenceId) {
        maxBlockSentenceId = tok.sentenceId;
      }
    }
    sentenceOffset += maxBlockSentenceId + 1;

    // Map occurrences to exact global UTF-16 offsets, accepting any span that starts inside
    // [coreStart, coreEnd) OR crosses coreStart/coreEnd within the overlap window
    for (const occ of blockRun.occurrences) {
      const globalStart = block.sliceStart + occ.start;
      const globalEnd = block.sliceStart + occ.end;
      // Keep spans whose start lies in core OR that straddle a block boundary
      const startsInCore = globalStart >= block.coreStart && globalStart < block.coreEnd;
      const straddlesLeft = globalStart < block.coreStart && globalEnd > block.coreStart;
      const straddlesRight = globalStart < block.coreEnd && globalEnd > block.coreEnd;
      if (!startsInCore && !straddlesLeft && !straddlesRight) continue;

      const globalKey = `${globalStart}:${globalEnd}`;
      const mappedOcc: Occurrence = {
        ...occ,
        id: makeOccurrenceId(globalStart, globalEnd),
        start: globalStart,
        end: globalEnd,
        surface: text.slice(globalStart, globalEnd),
      };

      const existing = globalOccurrences.get(globalKey);
      if (!existing) {
        globalTracker.add(globalStart, globalEnd);
        globalOccurrences.set(globalKey, mappedOcc);
      } else if (occurrencePrecedence(mappedOcc.state) > occurrencePrecedence(existing.state)) {
        globalOccurrences.set(globalKey, mappedOcc);
      }
    }

    if (blockRun.evidenceBySpan) {
      if (!globalEvidence) globalEvidence = new Map();
      for (const ev of blockRun.evidenceBySpan.values()) {
        const globalStart = block.sliceStart + ev.start;
        const globalEnd = block.sliceStart + ev.end;
        const globalKey = `${globalStart}:${globalEnd}`;
        if (!globalOccurrences.has(globalKey)) continue;
        const prev = globalEvidence.get(globalKey);
        if (!prev) {
          globalEvidence.set(globalKey, {
            ...ev,
            spanKey: globalKey,
            start: globalStart,
            end: globalEnd,
            surface: text.slice(globalStart, globalEnd),
          });
        } else {
          const mergedReasons = Array.from(new Set([...prev.reasons, ...ev.reasons]));
          globalEvidence.set(globalKey, {
            ...prev,
            reasons: mergedReasons,
          });
        }
      }
    }

    if (blockRun.hypotheses && blockRun.hypotheses.length > 0) {
      if (!globalHypotheses) globalHypotheses = [];
      for (const h of blockRun.hypotheses) {
        const mapped: AcronymExpansionHypothesis = {
          ...h,
          longFormSpan: {
            ...h.longFormSpan,
            start: block.sliceStart + h.longFormSpan.start,
            end: block.sliceStart + h.longFormSpan.end,
          },
          acronymSpan: {
            ...h.acronymSpan,
            start: block.sliceStart + h.acronymSpan.start,
            end: block.sliceStart + h.acronymSpan.end,
          },
        };
        const dup = globalHypotheses.some(
          (e) =>
            e.longFormSpan.start === mapped.longFormSpan.start &&
            e.longFormSpan.end === mapped.longFormSpan.end &&
            e.acronymSpan.start === mapped.acronymSpan.start &&
            e.acronymSpan.end === mapped.acronymSpan.end,
        );
        if (!dup) globalHypotheses.push(mapped);
      }
    }

    if (blockRun.packSuggestionsBySpan) {
      if (!globalPackSuggestions) globalPackSuggestions = new Map();
      for (const list of blockRun.packSuggestionsBySpan.values()) {
        for (const sug of list) {
          const globalStart = block.sliceStart + sug.start;
          const globalEnd = block.sliceStart + sug.end;
          const globalKey = `${globalStart}:${globalEnd}`;
          const mappedSug: DictionaryPackSuggestion = {
            ...sug,
            start: globalStart,
            end: globalEnd,
            surface: text.slice(globalStart, globalEnd),
          };
          const existingList = globalPackSuggestions.get(globalKey);
          if (!existingList) {
            globalPackSuggestions.set(globalKey, [mappedSug]);
          } else if (!existingList.some((e) => e.packId === mappedSug.packId)) {
            existingList.push(mappedSug);
          }
        }
      }
    }

    options.onBlockProgress?.({ completedBlocks: idx + 1, totalBlocks: blocks.length });
  }

  const occurrences = Array.from(globalOccurrences.values()).sort(compareOccurrences);
  const tokens = Array.from(globalTokensBySpan.values()).sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );

  const run: ExtractionRun = {
    id: crypto.randomUUID(),
    text,
    algorithmVersion: algorithmVersion || formatExtractionAlgorithmVersion(options),
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    occurrences,
    tokens,
    ...(globalEvidence ? { evidenceBySpan: globalEvidence } : {}),
    ...(globalHypotheses ? { hypotheses: globalHypotheses } : {}),
    ...(options.parsedDocument ? { parsedDocument: options.parsedDocument } : {}),
    ...(globalPackSuggestions ? { packSuggestionsBySpan: globalPackSuggestions } : {}),
  };

  const coverage: BlockExtractionCoverage = {
    blockMode: 'bounded-blocks',
    totalBlocks: blocks.length,
    completedBlocks: blocks.length,
    analyzedBlocks: blocks.length,
    totalUtf16Chars: text.length,
    coveredUtf16Chars: text.length,
    overlapUtf16Chars: overlapChars,
    overlapChars,
    maxBlockChars,
    perBlockOccurrenceLimit: limits.maxCandidateOccurrences,
    wholeRunOccurrenceLimit: effectiveWholeRunOccurrenceLimit,
    isComplete: true,
  };

  return {
    run,
    coverage,
    blockCoverage: coverage,
  };
}
