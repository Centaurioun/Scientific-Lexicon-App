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

const REFERENCES_HEADING_PATTERN =
  /\b(?:references|bibliography|works\s+cited|kaynakça|kaynaklar)\b/i;

const DECLARATIONS_HEADING_PATTERN =
  /\b(?:acknowledg(?:e)?ments|declarations?|conflict(?:s)?\s+of\s+interest|competing\s+interests|funding|author\s+contributions|ethics\s+(?:approval|declaration(?:s)?|statement)|informed\s+consent|data\s+availability|supplementary\s+(?:material|information|data)|teşekkür|beyan(?:lar)?|çıkar\s+çatışması|etik\s+kurul|finansman|yazar\s+katkıları)\b/i;

const LEGEND_PARAGRAPH_PATTERN =
  /^\s*(?:figure|fig\.?|table|tablo|şekil|legend)\s+\d+(?:[a-z])?\s*[:.\-–]/i;

export interface DocumentScopeOptions {
  readonly excludeReferences?: boolean;
  readonly excludeDeclarations?: boolean;
  readonly excludeTables?: boolean;
  readonly excludeLegends?: boolean;
}

export interface DocumentScopeResult {
  readonly parsedDocument: ParsedDocument;
  readonly excludedSectionLabels: readonly string[];
  readonly excludedCharCount: number;
  readonly includedCharCount: number;
  /** Scope exclusion controls analysis boundaries only; it never bypasses file-intake size limits. */
  readonly rawInputLimitNote: string;
}

function detectMarkdownHeadingLevel(headingText: string): number {
  const match = /^\s*(#{1,6})\s+/.exec(headingText);
  if (match) return match[1]!.length;
  // Numbered top-level headings (e.g. "1. Introduction", "7. References") default to level 2
  if (/^\s*\d+\.\d+/.test(headingText)) return 3;
  return 2;
}

function resolveScopeOptions(
  scopePreset: DocumentScopePreset,
  overrides?: DocumentScopeOptions,
): Required<DocumentScopeOptions> {
  const defaults: Required<DocumentScopeOptions> =
    scopePreset === 'all-eligible-sections'
      ? {
          excludeReferences: false,
          excludeDeclarations: false,
          excludeTables: false,
          excludeLegends: false,
        }
      : scopePreset === 'main-text-tables-and-legends'
        ? {
            excludeReferences: true,
            excludeDeclarations: true,
            excludeTables: false,
            excludeLegends: false,
          }
        : {
            // main-text-and-methods
            excludeReferences: true,
            excludeDeclarations: true,
            excludeTables: true,
            excludeLegends: true,
          };

  return {
    excludeReferences: overrides?.excludeReferences ?? defaults.excludeReferences,
    excludeDeclarations: overrides?.excludeDeclarations ?? defaults.excludeDeclarations,
    excludeTables: overrides?.excludeTables ?? defaults.excludeTables,
    excludeLegends: overrides?.excludeLegends ?? defaults.excludeLegends,
  };
}

/**
 * H05: Applies user-selected DocumentScopePreset and optional section/table/legend toggles
 * with full heading-level hierarchy awareness (e.g. `### Funding` under `## Declarations`
 * stays excluded until a sibling or higher-level included heading appears).
 * Keeps exact global UTF-16 offsets and never claims reduced raw input allocation.
 */
export function applyDocumentScopePreset(
  doc: ParsedDocument,
  scopePreset: DocumentScopePreset,
  options?: DocumentScopeOptions,
): DocumentScopeResult {
  const resolved = resolveScopeOptions(scopePreset, options);
  const rawInputLimitNote =
    'Scope filters exclude sections from candidate analysis using exact global UTF-16 offsets; raw file intake limits apply to the full document.';

  const nothingToExclude =
    !resolved.excludeReferences &&
    !resolved.excludeDeclarations &&
    !resolved.excludeTables &&
    !resolved.excludeLegends;

  if (nothingToExclude || doc.sections.length === 0) {
    const baseExcludedChars = doc.excludedRanges.reduce((sum, r) => sum + (r.end - r.start), 0);
    return {
      parsedDocument: doc,
      excludedSectionLabels: [],
      excludedCharCount: baseExcludedChars,
      includedCharCount: Math.max(0, doc.text.length - baseExcludedChars),
      rawInputLimitNote,
    };
  }

  const additionalExcluded: ExcludedRange[] = [];
  const excludedLabels: string[] = [];
  // Tracks the heading level that initiated exclusion (null when not inside an excluded heading subtree)
  let excludedHeadingLevel: number | null = null;

  for (const sec of doc.sections) {
    if (sec.kind === 'heading') {
      const headingText = doc.text.slice(sec.start, sec.end);
      const strippedHeading = headingText.replace(/^\s*#{1,6}\s*/, '');
      const level = detectMarkdownHeadingLevel(headingText);
      const isExcludedRef =
        resolved.excludeReferences && REFERENCES_HEADING_PATTERN.test(headingText);
      const isExcludedDecl =
        resolved.excludeDeclarations && DECLARATIONS_HEADING_PATTERN.test(headingText);
      const isExcludedTableOrLegendHeading =
        (resolved.excludeTables || resolved.excludeLegends) &&
        LEGEND_PARAGRAPH_PATTERN.test(strippedHeading);

      if (excludedHeadingLevel !== null && level > excludedHeadingLevel) {
        // Nested subheading inside an already excluded parent section (e.g., ### Funding under ## Declarations)
        excludedLabels.push(sec.label ?? strippedHeading.trim());
        additionalExcluded.push({
          start: sec.start,
          end: sec.end,
          reason: 'user-excluded-section',
        });
        continue;
      }

      if (isExcludedRef || isExcludedDecl || isExcludedTableOrLegendHeading) {
        excludedHeadingLevel = level;
        excludedLabels.push(sec.label ?? strippedHeading.trim());
        additionalExcluded.push({
          start: sec.start,
          end: sec.end,
          reason: 'user-excluded-section',
        });
        continue;
      }

      // Sibling or higher-level included heading exits excluded subtree
      excludedHeadingLevel = null;
      continue;
    }

    if (excludedHeadingLevel !== null) {
      additionalExcluded.push({
        start: sec.start,
        end: sec.end,
        reason: 'user-excluded-section',
      });
      continue;
    }

    if (resolved.excludeTables && sec.kind === 'table') {
      excludedLabels.push(sec.label ?? `Table [${sec.start}, ${sec.end})`);
      additionalExcluded.push({
        start: sec.start,
        end: sec.end,
        reason: 'user-excluded-section',
      });
      continue;
    }

    if (resolved.excludeLegends && sec.kind === 'paragraph') {
      const slice = doc.text.slice(sec.start, Math.min(sec.end, sec.start + 64));
      if (LEGEND_PARAGRAPH_PATTERN.test(slice)) {
        excludedLabels.push(sec.label ?? slice.trim().slice(0, 32));
        additionalExcluded.push({
          start: sec.start,
          end: sec.end,
          reason: 'user-excluded-section',
        });
      }
    }
  }

  if (additionalExcluded.length === 0) {
    const baseExcludedChars = doc.excludedRanges.reduce((sum, r) => sum + (r.end - r.start), 0);
    return {
      parsedDocument: doc,
      excludedSectionLabels: [],
      excludedCharCount: baseExcludedChars,
      includedCharCount: Math.max(0, doc.text.length - baseExcludedChars),
      rawInputLimitNote,
    };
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

  const parsedDocument = validateParsedDocument({
    ...doc,
    excludedRanges: merged,
  });
  const excludedCharCount = merged.reduce((sum, r) => sum + (r.end - r.start), 0);

  return {
    parsedDocument,
    excludedSectionLabels: Array.from(new Set(excludedLabels)),
    excludedCharCount,
    includedCharCount: Math.max(0, parsedDocument.text.length - excludedCharCount),
    rawInputLimitNote,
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

