import { z } from 'zod';

export const TXT_PARSER_VERSION = 'txt-utf8-v1';
export const MARKDOWN_PARSER_VERSION = 'md-conservative-v1';
export const ACADEMIC_MARKDOWN_PARSER_VERSION = 'md-academic-v1';

export const DocumentFormatSchema = z.enum(['txt', 'markdown', 'docx']);
export type DocumentFormat = z.infer<typeof DocumentFormatSchema>;

export const DocumentSectionKindSchema = z.enum([
  'heading',
  'paragraph',
  'list',
  'table',
  'code',
  'other',
]);
export type DocumentSectionKind = z.infer<typeof DocumentSectionKindSchema>;

export const DocumentSectionSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    kind: DocumentSectionKindSchema,
    label: z.string().min(1).optional(),
  })
  .strict()
  .refine((s) => s.end > s.start, { message: 'DocumentSection end must exceed start.' });

export type DocumentSection = z.infer<typeof DocumentSectionSchema>;

export const ExcludedRangeReasonSchema = z.enum([
  'code-fence',
  'inline-code',
  'link-destination',
  'table-separator',
  'markup-syntax',
  'math-inline',
  'math-block',
  'academic-citation',
  'latex-command',
  'user-excluded-section',
]);
export type ExcludedRangeReason = z.infer<typeof ExcludedRangeReasonSchema>;

export const DocumentScopePresetSchema = z.enum([
  'main-text-and-methods',
  'all-eligible-sections',
  'main-text-tables-and-legends',
]);
export type DocumentScopePreset = z.infer<typeof DocumentScopePresetSchema>;

export const ExcludedRangeSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    reason: ExcludedRangeReasonSchema,
  })
  .strict()
  .refine((r) => r.end > r.start, { message: 'ExcludedRange end must exceed start.' });

export type ExcludedRange = z.infer<typeof ExcludedRangeSchema>;

export const ParsedDocumentSchema = z
  .object({
    format: DocumentFormatSchema,
    text: z.string(),
    parserVersion: z.string().min(1),
    sections: z.array(DocumentSectionSchema),
    excludedRanges: z.array(ExcludedRangeSchema),
    warnings: z.array(z.string()),
  })
  .strict();

export type ParsedDocument = z.infer<typeof ParsedDocumentSchema>;

const EXCLUDED_HEADING_PATTERNS_MAIN_METHODS =
  /\b(?:references|bibliography|acknowledg(?:e)?ments|conflict(?:s)?\s+of\s+interest|competing\s+interests|funding|author\s+contributions|ethics\s+declaration(?:s)?|data\s+availability|kaynakça|kaynaklar|teşekkür|çıkar\s+çatışması)\b/i;

/**
 * Applies user-selected DocumentScopePreset exclusions (e.g., excluding References, Declarations,
 * Acknowledgements, or Tables when "Main text and methods" is selected) while keeping exact
 * global UTF-16 offsets and recording visible excluded ranges.
 */
export function applyDocumentScopePreset(
  doc: ParsedDocument,
  scopePreset: DocumentScopePreset,
): { readonly parsedDocument: ParsedDocument; readonly excludedSectionLabels: readonly string[] } {
  if (scopePreset === 'all-eligible-sections' || doc.sections.length === 0) {
    return { parsedDocument: doc, excludedSectionLabels: [] };
  }

  const additionalExcluded: ExcludedRange[] = [];
  const excludedLabels: string[] = [];
  let inExcludedTailHeading = false;

  for (const sec of doc.sections) {
    if (sec.kind === 'heading') {
      const headingText = doc.text.slice(sec.start, sec.end);
      if (EXCLUDED_HEADING_PATTERNS_MAIN_METHODS.test(headingText)) {
        inExcludedTailHeading = true;
        excludedLabels.push(sec.label ?? headingText.replace(/^#+\s*/, '').trim());
        additionalExcluded.push({
          start: sec.start,
          end: sec.end,
          reason: 'user-excluded-section',
        });
        continue;
      } else {
        inExcludedTailHeading = false;
      }
    }

    if (inExcludedTailHeading) {
      additionalExcluded.push({
        start: sec.start,
        end: sec.end,
        reason: 'user-excluded-section',
      });
      continue;
    }

    if (scopePreset === 'main-text-and-methods' && sec.kind === 'table') {
      excludedLabels.push(sec.label ?? `Table [${sec.start}, ${sec.end})`);
      additionalExcluded.push({
        start: sec.start,
        end: sec.end,
        reason: 'user-excluded-section',
      });
    }
  }

  if (additionalExcluded.length === 0) {
    return { parsedDocument: doc, excludedSectionLabels: [] };
  }

  const allRanges = [...doc.excludedRanges, ...additionalExcluded].sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
  const merged: ExcludedRange[] = [allRanges[0]!];
  for (let i = 1; i < allRanges.length; i += 1) {
    const prev = merged[merged.length - 1]!;
    const curr = allRanges[i]!;
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) {
        merged[merged.length - 1] = { start: prev.start, end: curr.end, reason: prev.reason };
      }
    } else {
      merged.push(curr);
    }
  }

  return {
    parsedDocument: validateParsedDocument({
      ...doc,
      excludedRanges: merged,
    }),
    excludedSectionLabels: Array.from(new Set(excludedLabels)),
  };
}

export function validateParsedDocument(doc: ParsedDocument): ParsedDocument {
  const parsed = ParsedDocumentSchema.parse(doc);
  const len = parsed.text.length;

  let prevEnd = 0;
  for (const sec of parsed.sections) {
    if (sec.end > len) {
      throw new RangeError(
        `DocumentSection [${sec.start}, ${sec.end}) exceeds analyzed text length ${len}.`,
      );
    }
    if (sec.start < prevEnd) {
      throw new RangeError(
        `DocumentSection [${sec.start}, ${sec.end}) overlaps or is out of order after offset ${prevEnd}.`,
      );
    }
    prevEnd = sec.end;
  }

  prevEnd = 0;
  for (const ex of parsed.excludedRanges) {
    if (ex.end > len) {
      throw new RangeError(
        `ExcludedRange [${ex.start}, ${ex.end}) exceeds analyzed text length ${len}.`,
      );
    }
    if (ex.start < prevEnd) {
      throw new RangeError(
        `ExcludedRange [${ex.start}, ${ex.end}) overlaps or is out of order after offset ${prevEnd}.`,
      );
    }
    prevEnd = ex.end;
  }

  return parsed;
}

/**
 * Finds the containing section index for a half-open span [start, end) using binary search.
 * Returns -1 if the span does not lie completely within a single section.
 */
export function findContainingSectionIndex(
  start: number,
  end: number,
  sections: readonly DocumentSection[],
): number {
  let low = 0;
  let high = sections.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const sec = sections[mid];
    if (start < sec.start) {
      high = mid - 1;
    } else if (start >= sec.end) {
      low = mid + 1;
    } else {
      return end <= sec.end ? mid : -1;
    }
  }
  return -1;
}

/**
 * Checks whether [start, end) is strictly inside a single non-code section
 * and does not overlap any excluded Markdown range (code fence, inline code, link URL, etc.).
 */
export function isSpanEligibleInDocument(
  start: number,
  end: number,
  doc: ParsedDocument,
): boolean {
  if (start < 0 || end <= start || end > doc.text.length) return false;

  if (doc.sections.length > 0) {
    const secIndex = findContainingSectionIndex(start, end, doc.sections);
    if (secIndex === -1) return false;
    if (doc.sections[secIndex].kind === 'code') return false;
  }

  // Binary search sorted excluded ranges for any overlap
  const excluded = doc.excludedRanges;
  let low = 0;
  let high = excluded.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const ex = excluded[mid];
    if (end <= ex.start) {
      high = mid - 1;
    } else if (start >= ex.end) {
      low = mid + 1;
    } else {
      return false;
    }
  }

  return true;
}

/**
 * B1-09: Distinguishes candidate/prose exclusions from numeric/statistical QA evidence.
 * Inline and display math spans ('math-inline', 'math-block') remain accessible to numeric
 * and statistical QA checks (e.g., p-values, sample sizes, units) while code fences, inline
 * code, link destinations, table separators, citations, and LaTeX reference commands remain excluded.
 */
export function isSpanEligibleForNumericOrStatisticalQa(
  start: number,
  end: number,
  doc: ParsedDocument,
): boolean {
  if (start < 0 || end <= start || end > doc.text.length) return false;

  if (doc.sections.length > 0) {
    const secIndex = findContainingSectionIndex(start, end, doc.sections);
    if (secIndex === -1) return false;
    if (doc.sections[secIndex].kind === 'code') return false;
  }

  for (const ex of doc.excludedRanges) {
    if (ex.end <= start) continue;
    if (ex.start >= end) break;
    if (ex.reason === 'math-inline' || ex.reason === 'math-block') {
      continue;
    }
    return false;
  }

  return true;
}

