import {
  ACADEMIC_MARKDOWN_PARSER_VERSION,
  MARKDOWN_PARSER_VERSION,
  validateParsedDocument,
  type DocumentSection,
  type ExcludedRange,
  type ParsedDocument,
} from '@/domain/document-input';

export interface ParseMarkdownOptions {
  /** B1-09: Opt-in academic Markdown dialect excluding inline/display math, Pandoc citations, and bounded LaTeX commands. */
  readonly enableAcademicMarkupExclusion?: boolean;
}

interface LineSlice {
  start: number;
  end: number; // end of line content before CR/LF
  rawEnd: number; // end including line terminator
  content: string;
}

function splitLinesWithOffsets(text: string): LineSlice[] {
  const lines: LineSlice[] = [];
  const lineBreak = /\r\n|\r|\n/g;
  let start = 0;
  let match = lineBreak.exec(text);
  while (match) {
    const end = match.index;
    lines.push({ start, end, rawEnd: lineBreak.lastIndex, content: text.slice(start, end) });
    start = lineBreak.lastIndex;
    match = lineBreak.exec(text);
  }
  if (start < text.length) {
    lines.push({ start, end: text.length, rawEnd: text.length, content: text.slice(start) });
  }
  return lines;
}

const HEADING_RE = /^(\s{0,3})(#{1,6})(?:[ \t]+|$)(.*)$/;
const FENCE_OPEN_RE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^\s{0,3}(`{3,}|~{3,})[ \t]*$/;
const LIST_ITEM_RE = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;
const REF_LINK_DEF_RE = /^\s{0,3}\[[^\]]+\]:\s+\S+/;
const RAW_HTML_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[^<>]*)?\/?>/;

const CURRENCY_AFTER_DOLLAR_RE = /^\d+(?:[.,]\d+)*(?:[kKmMbB])?(?=[ \t,.;:)!?\]]|$)/;
const PANDOC_CITATION_INNER_RE = /(?:^|[\s;,\-(])@[A-Za-z0-9_][A-Za-z0-9_:.#$%&\-+?<>~/]*/;
const UNCLOSED_PANDOC_CITATION_START_RE = /^\s*-?\s*@[A-Za-z0-9_]/;
const LATEX_ACADEMIC_CMD_RE = /^\\(cite[A-Za-z]*|ref|eqref|autoref|nameref|pageref|label)\b/;
const LATEX_ENV_CMD_RE = /^\\(?:begin|end)\{[^}\r\n]+\}/;

function findLineEnd(text: string, from: number, blockEnd: number): number {
  let idx = from;
  while (idx < blockEnd) {
    const ch = text[idx];
    if (ch === '\n' || ch === '\r') return idx;
    idx += 1;
  }
  return blockEnd;
}

function matchOpeningFence(line: string): { fenceChar: string; fenceLen: number; info: string } | null {
  const m = FENCE_OPEN_RE.exec(line);
  if (!m) return null;
  const fenceChar = m[2][0];
  const fenceLen = m[2].length;
  const info = m[3];
  // CommonMark §4.5: backtick code fence info strings cannot contain backtick characters.
  // This prevents single-line multi-backtick inline code (e.g. ```code```) from opening a fence.
  if (fenceChar === '`' && info.includes('`')) {
    return null;
  }
  return { fenceChar, fenceLen, info: info.trim() };
}

function hasUnescapedPipe(line: string): boolean {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\' && i + 1 < line.length) {
      i += 1;
      continue;
    }
    if (line[i] === '|') return true;
  }
  return false;
}

function normalizeExcludedRanges(ranges: ExcludedRange[]): ExcludedRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: ExcludedRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      if (curr.end > prev.end) {
        merged[merged.length - 1] = { start: prev.start, end: curr.end, reason: prev.reason };
      }
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

/**
 * Scans inline Markdown constructs within a non-code block range [blockStart, blockEnd)
 * to exclude inline code spans (`...`) and link/image URL destinations `](url)` (plus
 * opt-in academic math, Pandoc citations, and bounded LaTeX commands in md-academic-v1)
 * while preserving exact UTF-16 offsets into the immutable analyzed text.
 */
function scanInlineExclusions(
  text: string,
  blockStart: number,
  blockEnd: number,
  excluded: ExcludedRange[],
  warnings: Set<string>,
  options: ParseMarkdownOptions = {},
): void {
  const enableAcademic = Boolean(options.enableAcademicMarkupExclusion);
  let i = blockStart;
  while (i < blockEnd) {
    const ch = text[i];

    // B1-09: Check bounded LaTeX commands (\cite{...}, \ref{...}, etc.) BEFORE generic backslash escape
    // because in CommonMark only ASCII punctuation can be backslash-escaped, whereas \cite starts with a letter.
    if (enableAcademic && ch === '\\' && i + 1 < blockEnd && /[A-Za-z]/.test(text[i + 1])) {
      const lineEnd = findLineEnd(text, i, blockEnd);
      const headSlice = text.slice(i, Math.min(lineEnd, i + 64));
      const envMatch = LATEX_ENV_CMD_RE.exec(headSlice);
      if (envMatch) {
        warnings.add(
          'Unsupported LaTeX environment command (\\begin/\\end) detected; full LaTeX parsing is out of scope.',
        );
        excluded.push({
          start: i,
          end: i + envMatch[0].length,
          reason: 'latex-command',
        });
        i += envMatch[0].length;
        continue;
      }

      const cmdMatch = LATEX_ACADEMIC_CMD_RE.exec(headSlice);
      if (cmdMatch) {
        let cursor = i + cmdMatch[0].length;
        // Optional short [...] prenote/postnote on the same line
        if (cursor < lineEnd && text[cursor] === '[') {
          const optClose = text.indexOf(']', cursor + 1);
          if (optClose !== -1 && optClose < lineEnd && optClose - cursor <= 128) {
            cursor = optClose + 1;
          }
        }
        if (cursor < lineEnd && text[cursor] === '{') {
          let j = cursor + 1;
          let closeBrace = -1;
          let hasNestedBrace = false;
          const limit = Math.min(lineEnd, cursor + 256);
          while (j < limit) {
            if (text[j] === '\\' && j + 1 < limit) {
              j += 2;
              continue;
            }
            if (text[j] === '{') {
              hasNestedBrace = true;
              break;
            }
            if (text[j] === '}') {
              closeBrace = j;
              break;
            }
            j += 1;
          }
          if (closeBrace !== -1 && !hasNestedBrace) {
            excluded.push({
              start: i,
              end: closeBrace + 1,
              reason: 'latex-command',
            });
            i = closeBrace + 1;
            continue;
          } else {
            warnings.add(
              'Unsupported nested or unclosed LaTeX command detected; analyzed conservatively as literal text without full LaTeX parsing.',
            );
            i += cmdMatch[0].length;
            continue;
          }
        }
      }
    }

    // Escaped character: skip next code unit literally
    if (ch === '\\' && i + 1 < blockEnd) {
      i += 2;
      continue;
    }

    // Inline code span (`...` or ``...``)
    if (ch === '`') {
      let tickLen = 1;
      while (i + tickLen < blockEnd && text[i + tickLen] === '`') {
        tickLen += 1;
      }
      const closer = '`'.repeat(tickLen);
      let searchFrom = i + tickLen;
      let closePos = -1;
      while (searchFrom < blockEnd) {
        const candidate = text.indexOf(closer, searchFrom);
        if (candidate === -1 || candidate + tickLen > blockEnd) break;
        const beforeIsTick = candidate > blockStart && text[candidate - 1] === '`';
        const afterIsTick =
          candidate + tickLen < blockEnd && text[candidate + tickLen] === '`';
        if (!beforeIsTick && !afterIsTick) {
          closePos = candidate;
          break;
        }
        searchFrom = candidate + 1;
      }
      if (closePos !== -1) {
        excluded.push({
          start: i,
          end: closePos + tickLen,
          reason: 'inline-code',
        });
        i = closePos + tickLen;
        continue;
      } else {
        warnings.add(
          'Unclosed inline backtick delimiter detected; analyzed conservatively as literal text.',
        );
        i += tickLen;
        continue;
      }
    }

    // B1-09: Display math ($$...$$) and inline math ($...$)
    if (enableAcademic && ch === '$') {
      // Display math $$...$$
      if (i + 1 < blockEnd && text[i + 1] === '$') {
        const limit = Math.min(blockEnd, i + 4096);
        let j = i + 2;
        let closePos = -1;
        while (j + 1 < limit) {
          if (text[j] === '\\' && j + 1 < limit) {
            j += 2;
            continue;
          }
          if (text[j] === '$' && text[j + 1] === '$') {
            closePos = j;
            break;
          }
          j += 1;
        }
        if (closePos !== -1 && closePos > i + 2) {
          excluded.push({
            start: i,
            end: closePos + 2,
            reason: 'math-block',
          });
          i = closePos + 2;
          continue;
        } else {
          warnings.add(
            'Unclosed display math delimiter ($$) detected; analyzed conservatively as literal text without excluding surrounding prose.',
          );
          i += 2;
          continue;
        }
      }

      // Single $ inline math vs literal currency ($50, $75)
      const lineEnd = findLineEnd(text, i, blockEnd);
      if (i + 1 >= lineEnd || /[ \t\r\n]/.test(text[i + 1])) {
        i += 1;
        continue;
      }
      const afterDollar = text.slice(i + 1, Math.min(lineEnd, i + 32));
      if (CURRENCY_AFTER_DOLLAR_RE.test(afterDollar)) {
        i += 1;
        continue;
      }

      const limit = Math.min(lineEnd, i + 512);
      let j = i + 1;
      let closePos = -1;
      while (j < limit) {
        if (text[j] === '\\' && j + 1 < limit) {
          j += 2;
          continue;
        }
        if (text[j] === '$') {
          if (j + 1 < limit && text[j + 1] === '$') {
            break;
          }
          const prevIsSpace = /[ \t]/.test(text[j - 1]);
          const nextIsDigit = j + 1 < lineEnd && /[0-9]/.test(text[j + 1]);
          if (!prevIsSpace && !nextIsDigit) {
            closePos = j;
            break;
          }
        }
        j += 1;
      }

      if (closePos !== -1) {
        excluded.push({
          start: i,
          end: closePos + 1,
          reason: 'math-inline',
        });
        i = closePos + 1;
        continue;
      } else {
        warnings.add(
          'Unclosed inline math delimiter ($) detected; analyzed conservatively as literal text without excluding surrounding prose.',
        );
        i += 1;
        continue;
      }
    }

    // B1-09: Pandoc / Quarto academic citation brackets [@key1; @key2]
    if (enableAcademic && ch === '[') {
      const lineEnd = findLineEnd(text, i, blockEnd);
      const limit = Math.min(lineEnd, i + 512);
      let j = i + 1;
      let closeBracket = -1;
      let nestedBracket = false;
      while (j < limit) {
        if (text[j] === '\\' && j + 1 < limit) {
          j += 2;
          continue;
        }
        if (text[j] === '[') {
          nestedBracket = true;
          break;
        }
        if (text[j] === ']') {
          closeBracket = j;
          break;
        }
        j += 1;
      }
      if (
        closeBracket !== -1 &&
        !nestedBracket &&
        !(closeBracket + 1 < blockEnd && text[closeBracket + 1] === '(')
      ) {
        const inner = text.slice(i + 1, closeBracket);
        if (PANDOC_CITATION_INNER_RE.test(inner)) {
          excluded.push({
            start: i,
            end: closeBracket + 1,
            reason: 'academic-citation',
          });
          i = closeBracket + 1;
          continue;
        }
      } else if (
        closeBracket === -1 &&
        UNCLOSED_PANDOC_CITATION_START_RE.test(text.slice(i + 1, Math.min(lineEnd, i + 32)))
      ) {
        warnings.add(
          'Unclosed academic citation bracket ([@...]) detected; analyzed conservatively as literal text without excluding surrounding prose.',
        );
        i += 1;
        continue;
      }
    }

    // Inline link or image: [label](destination) -> keep label eligible, exclude (destination)
    if (ch === ']' && i + 1 < blockEnd && text[i + 1] === '(') {
      const destStart = i + 1;
      let depth = 0;
      let j = destStart;
      let closed = false;
      while (j < blockEnd) {
        const c = text[j];
        if (c === '\\' && j + 1 < blockEnd) {
          j += 2;
          continue;
        }
        if (c === '\n' || c === '\r') break;
        if (c === '(') depth += 1;
        else if (c === ')') {
          depth -= 1;
          if (depth === 0) {
            excluded.push({
              start: destStart,
              end: j + 1,
              reason: 'link-destination',
            });
            i = j + 1;
            closed = true;
            break;
          }
        }
        j += 1;
      }
      if (closed) continue;
      warnings.add(
        'Malformed or unclosed inline link destination detected; analyzed conservatively as literal text.',
      );
    }

    i += 1;
  }

  const slice = text.slice(blockStart, blockEnd);
  if (RAW_HTML_TAG_RE.test(slice)) {
    warnings.add(
      'Raw HTML syntax detected in Markdown input; analyzed conservatively as literal text without HTML rendering.',
    );
  }
}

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
