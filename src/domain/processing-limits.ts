import { z } from 'zod';

export const MAX_TXT_INPUT_BYTES = 2_097_152;
export const MAX_TEXT_UTF16_CODE_UNITS = 200_000;
export const MIN_CANDIDATE_OCCURRENCES = 100;
export const DEFAULT_CANDIDATE_OCCURRENCES = 5_000;
export const MAX_CANDIDATE_OCCURRENCES = 10_000;
export const MAX_BACKUP_FILE_BYTES = 16_777_216;

/**
 * FC02 / H04: Explicit whole-document capacity bounds for bounded multi-block (chunked)
 * ingestion and extraction. Each individual block still enforces `ProcessingLimits`
 * (`maxTextUtf16CodeUnits <= 200,000` and `maxCandidateOccurrences <= 10,000`), while
 * the chunked orchestrator safely processes documents > 200,000 UTF-16 code units and
 * > 5,000 whole-run occurrences within the 2 MiB file ceiling and 64-block bound.
 */
export const MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS = 1_000_000;
export const DEFAULT_WHOLE_RUN_CANDIDATE_OCCURRENCES = 25_000;
export const MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES = 50_000;

const ProcessingLimitsSchema = z
  .object({
    maxTxtInputBytes: z.number().int().min(1).max(MAX_TXT_INPUT_BYTES),
    maxTextUtf16CodeUnits: z.number().int().min(1).max(MAX_TEXT_UTF16_CODE_UNITS),
    maxCandidateOccurrences: z
      .number()
      .int()
      .min(MIN_CANDIDATE_OCCURRENCES)
      .max(MAX_CANDIDATE_OCCURRENCES),
  })
  .strict();

export type ProcessingLimits = z.infer<typeof ProcessingLimitsSchema>;

export const DEFAULT_PROCESSING_LIMITS: ProcessingLimits = Object.freeze({
  maxTxtInputBytes: MAX_TXT_INPUT_BYTES,
  maxTextUtf16CodeUnits: MAX_TEXT_UTF16_CODE_UNITS,
  maxCandidateOccurrences: DEFAULT_CANDIDATE_OCCURRENCES,
});

export function parseProcessingLimits(input: unknown): ProcessingLimits {
  return ProcessingLimitsSchema.parse(input);
}

export class OccurrenceLimitExceededError extends Error {
  readonly limit: number;
  readonly observedAtLeast: number;

  constructor(limit: number) {
    super(
      `Analysis exceeded the configured limit of ${limit.toLocaleString('en-US')} distinct occurrence spans. No partial extraction results are available. Reduce the source or raise the limit within the supported range, then analyze again.`,
    );
    this.name = 'OccurrenceLimitExceededError';
    this.limit = limit;
    this.observedAtLeast = limit + 1;
  }
}

export interface OccurrenceSpanTracker {
  readonly limit: number;
  readonly count: number;
  add(start: number, end: number): boolean;
}

/**
 * Resolves consistent whole-document and whole-run capacity bounds from user-configured
 * per-block ProcessingLimits, strictly preserving lowered user caps.
 */
export function resolveChunkedDocumentCapacityBounds(limits: ProcessingLimits): {
  readonly maxTxtInputBytes: number;
  readonly maxWholeDocumentUtf16CodeUnits: number;
  readonly maxPerBlockUtf16CodeUnits: number;
  readonly maxPerBlockCandidateOccurrences: number;
  readonly maxWholeRunCandidateOccurrences: number;
} {
  const validated = parseProcessingLimits(limits);
  return {
    maxTxtInputBytes: validated.maxTxtInputBytes,
    maxWholeDocumentUtf16CodeUnits:
      validated.maxTextUtf16CodeUnits < MAX_TEXT_UTF16_CODE_UNITS
        ? validated.maxTextUtf16CodeUnits
        : MAX_CHUNKED_DOCUMENT_UTF16_CODE_UNITS,
    maxPerBlockUtf16CodeUnits: validated.maxTextUtf16CodeUnits,
    maxPerBlockCandidateOccurrences: validated.maxCandidateOccurrences,
    maxWholeRunCandidateOccurrences:
      validated.maxCandidateOccurrences < DEFAULT_CANDIDATE_OCCURRENCES
        ? validated.maxCandidateOccurrences
        : Math.max(
            validated.maxCandidateOccurrences,
            DEFAULT_WHOLE_RUN_CANDIDATE_OCCURRENCES,
          ),
  };
}

/** Counts unique half-open UTF-16 spans across matcher and candidate generation within a single pass or block. */
export class OccurrenceLimitTracker implements OccurrenceSpanTracker {
  private readonly spans = new Set<string>();

  constructor(readonly limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_CANDIDATE_OCCURRENCES) {
      throw new RangeError(`Occurrence tracker limit must be between 1 and ${MAX_CANDIDATE_OCCURRENCES}.`);
    }
  }

  get count(): number {
    return this.spans.size;
  }

  add(start: number, end: number): boolean {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
      throw new RangeError('Occurrence span must be a non-empty nonnegative half-open range.');
    }
    const key = `${start}:${end}`;
    if (this.spans.has(key)) return false;
    if (this.spans.size >= this.limit) {
      throw new OccurrenceLimitExceededError(this.limit);
    }
    this.spans.add(key);
    return true;
  }
}

/**
 * FC02: Counts unique half-open global UTF-16 spans across a multi-block chunked extraction run
 * up to `MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES` (while each block enforces its per-block `OccurrenceLimitTracker`).
 */
export class WholeRunOccurrenceLimitTracker implements OccurrenceSpanTracker {
  private readonly spans = new Set<string>();

  constructor(readonly limit: number = DEFAULT_WHOLE_RUN_CANDIDATE_OCCURRENCES) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES) {
      throw new RangeError(
        `Whole-run occurrence tracker limit must be between 1 and ${MAX_WHOLE_RUN_CANDIDATE_OCCURRENCES}.`,
      );
    }
  }

  get count(): number {
    return this.spans.size;
  }

  add(start: number, end: number): boolean {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
      throw new RangeError('Occurrence span must be a non-empty nonnegative half-open range.');
    }
    const key = `${start}:${end}`;
    if (this.spans.has(key)) return false;
    if (this.spans.size >= this.limit) {
      throw new OccurrenceLimitExceededError(this.limit);
    }
    this.spans.add(key);
    return true;
  }
}
