import {
  ACADEMIC_MARKDOWN_PARSER_VERSION,
  MARKDOWN_PARSER_VERSION,
  validateParsedDocument,
  type DocumentSection,
  type ExcludedRange,
  type ParsedDocument,
} from '@/domain/document-input';
import type { ParseMarkdownOptions } from './markdown-inline-types';
import { scanInlineExclusions } from './markdown-inline';
import {
  FENCE_CLOSE_RE,
  hasUnescapedPipe,
  HEADING_RE,
  LIST_ITEM_RE,
  matchOpeningFence,
  normalizeExcludedRanges,
  REF_LINK_DEF_RE,
  splitLinesWithOffsets,
  TABLE_SEP_RE,
} from './markdown-source';

export type { ParseMarkdownOptions } from './markdown-inline-types';


/**
 * Conservative dependency-free Markdown structural parser (md-conservative-v1, or opt-in md-academic-v1).
 * Preserves immutable literal analyzed text so all UTF-16 offsets are exact and never fabricated.
 */
export function parseMarkdownDocument(
  text: string,
  options: ParseMarkdownOptions = {},
): ParsedDocument {
  const lines = splitLinesWithOffsets(text);
  const sections: DocumentSection[] = [];
  const excluded: ExcludedRange[] = [];
  const warnings = new Set<string>();

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines between sections
    if (line.content.trim().length === 0) {
      i += 1;
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fence = matchOpeningFence(line.content);
    if (fence) {
      const { fenceChar, fenceLen, info } = fence;
      const fenceStart = line.start;
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        const closeMatch = FENCE_CLOSE_RE.exec(lines[j].content);
        if (
          closeMatch &&
          closeMatch[1][0] === fenceChar &&
          closeMatch[1].length >= fenceLen
        ) {
          closed = true;
          break;
        }
        j += 1;
      }

      const lastLineIndex = closed ? j : lines.length - 1;
      const fenceEnd = lines[lastLineIndex].end > fenceStart
        ? lines[lastLineIndex].end
        : lines[lastLineIndex].rawEnd;

      if (!closed) {
        warnings.add(
          'Malformed or unclosed fenced code block detected; remaining lines excluded conservatively as code.',
        );
      }

      sections.push({
        start: fenceStart,
        end: fenceEnd,
        kind: 'code',
        label: info ? `Code (${info})` : 'Code block',
      });
      excluded.push({ start: fenceStart, end: fenceEnd, reason: 'code-fence' });
      i = closed ? j + 1 : lines.length;
      continue;
    }

    // 2. ATX Heading (# ... ######)
    const headingMatch = HEADING_RE.exec(line.content);
    if (headingMatch) {
      const level = headingMatch[2].length;
      const label = headingMatch[3].trim();
      sections.push({
        start: line.start,
        end: line.end,
        kind: 'heading',
        label: label ? `H${level}: ${label.slice(0, 48)}` : `H${level}`,
      });
      scanInlineExclusions(text, line.start, line.end, excluded, warnings, options);
      i += 1;
      continue;
    }

    // 3. Reference-style link definition ([ref]: https://...)
    if (REF_LINK_DEF_RE.test(line.content)) {
      warnings.add(
        'Reference-style link definition detected; link target excluded conservatively.',
      );
      sections.push({
        start: line.start,
        end: line.end,
        kind: 'other',
        label: 'Link reference',
      });
      excluded.push({ start: line.start, end: line.end, reason: 'link-destination' });
      i += 1;
      continue;
    }

    // 4. Pipe table (header + separator row + body rows)
    if (
      i + 1 < lines.length &&
      hasUnescapedPipe(line.content) &&
      TABLE_SEP_RE.test(lines[i + 1].content)
    ) {
      const tableStart = line.start;
      const sepLine = lines[i + 1];
      excluded.push({
        start: sepLine.start,
        end: sepLine.end,
        reason: 'table-separator',
      });

      let j = i + 2;
      while (j < lines.length && lines[j].content.trim().length > 0 && hasUnescapedPipe(lines[j].content)) {
        j += 1;
      }

      const tableEnd = lines[j - 1].end;
      sections.push({
        start: tableStart,
        end: tableEnd,
        kind: 'table',
        label: `Table (${j - i} lines)`,
      });

      // Scan inline exclusions per table row (skipping separator row)
      scanInlineExclusions(text, line.start, line.end, excluded, warnings, options);
      for (let r = i + 2; r < j; r += 1) {
        scanInlineExclusions(text, lines[r].start, lines[r].end, excluded, warnings, options);
      }

      i = j;
      continue;
    }

    // 5. List block (each list item is its own section so candidates never span across separate list items)
    if (LIST_ITEM_RE.test(line.content)) {
      sections.push({
        start: line.start,
        end: line.end,
        kind: 'list',
        label: 'List item',
      });
      scanInlineExclusions(text, line.start, line.end, excluded, warnings, options);
      i += 1;
      continue;
    }

    // 6. Paragraph block (consecutive non-blank, non-special lines)
    const paraStart = line.start;
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      if (
        next.content.trim().length === 0 ||
        matchOpeningFence(next.content) !== null ||
        HEADING_RE.test(next.content) ||
        LIST_ITEM_RE.test(next.content) ||
        REF_LINK_DEF_RE.test(next.content) ||
        (j + 1 < lines.length && hasUnescapedPipe(next.content) && TABLE_SEP_RE.test(lines[j + 1].content))
      ) {
        break;
      }
      j += 1;
    }
    const paraEnd = lines[j - 1].end;
    sections.push({
      start: paraStart,
      end: paraEnd,
      kind: 'paragraph',
    });
    scanInlineExclusions(text, paraStart, paraEnd, excluded, warnings, options);
    i = j;
  }

  return validateParsedDocument({
    format: 'markdown',
    text,
    parserVersion: options.enableAcademicMarkupExclusion
      ? ACADEMIC_MARKDOWN_PARSER_VERSION
      : MARKDOWN_PARSER_VERSION,
    sections,
    excludedRanges: normalizeExcludedRanges(excluded),
    warnings: Array.from(warnings),
  });
}
