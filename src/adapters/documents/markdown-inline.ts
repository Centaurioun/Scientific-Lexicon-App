import type { ExcludedRange } from '@/domain/document-input';
import type { InlineScanContext, ParseMarkdownOptions } from './markdown-inline-types';
import { findLineEnd } from './markdown-source';

const RAW_HTML_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[^<>]*)?\/?>/;

const CURRENCY_AFTER_DOLLAR_RE = /^\d+(?:[.,]\d+)*(?:[kKmMbB])?(?=[ \t,.;:)!?\]]|$)/;
const PANDOC_CITATION_INNER_RE = /(?:^|[\s;,\-(])@[A-Za-z0-9_][A-Za-z0-9_:.#$%&\-+?<>~/]*/;
const UNCLOSED_PANDOC_CITATION_START_RE = /^\s*-?\s*@[A-Za-z0-9_]/;
const LATEX_ACADEMIC_CMD_RE = /^\\(cite[A-Za-z]*|ref|eqref|autoref|nameref|pageref|label)\b/;
const LATEX_ENV_CMD_RE = /^\\(?:begin|end)\{[^}\r\n]+\}/;

function tryScanBoundedLatexCommand(ctx: InlineScanContext, i: number): number | null {
  const { text, blockEnd, excluded, warnings } = ctx;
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
    return i + envMatch[0].length;
  }

  const cmdMatch = LATEX_ACADEMIC_CMD_RE.exec(headSlice);
  if (!cmdMatch) return null;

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
      return closeBrace + 1;
    }
    warnings.add(
      'Unsupported nested or unclosed LaTeX command detected; analyzed conservatively as literal text without full LaTeX parsing.',
    );
    return i + cmdMatch[0].length;
  }
  return null;
}

function scanInlineCodeSpan(ctx: InlineScanContext, i: number): number {
  const { text, blockStart, blockEnd, excluded, warnings } = ctx;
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
    return closePos + tickLen;
  }
  warnings.add(
    'Unclosed inline backtick delimiter detected; analyzed conservatively as literal text.',
  );
  return i + tickLen;
}

function scanMathExclusion(ctx: InlineScanContext, i: number): number {
  const { text, blockEnd, excluded, warnings } = ctx;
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
      return closePos + 2;
    }
    warnings.add(
      'Unclosed display math delimiter ($$) detected; analyzed conservatively as literal text without excluding surrounding prose.',
    );
    return i + 2;
  }

  // Single $ inline math vs literal currency ($50, $75)
  const lineEnd = findLineEnd(text, i, blockEnd);
  if (i + 1 >= lineEnd || /[ \t\r\n]/.test(text[i + 1])) {
    return i + 1;
  }
  const afterDollar = text.slice(i + 1, Math.min(lineEnd, i + 32));
  if (CURRENCY_AFTER_DOLLAR_RE.test(afterDollar)) {
    return i + 1;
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
    return closePos + 1;
  }
  warnings.add(
    'Unclosed inline math delimiter ($) detected; analyzed conservatively as literal text without excluding surrounding prose.',
  );
  return i + 1;
}

function tryScanPandocCitation(ctx: InlineScanContext, i: number): number | null {
  const { text, blockEnd, excluded, warnings } = ctx;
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
      return closeBracket + 1;
    }
  } else if (
    closeBracket === -1 &&
    UNCLOSED_PANDOC_CITATION_START_RE.test(text.slice(i + 1, Math.min(lineEnd, i + 32)))
  ) {
    warnings.add(
      'Unclosed academic citation bracket ([@...]) detected; analyzed conservatively as literal text without excluding surrounding prose.',
    );
    return i + 1;
  }
  return null;
}

function tryScanInlineLinkDestination(ctx: InlineScanContext, i: number): number | null {
  const { text, blockEnd, excluded, warnings } = ctx;
  const destStart = i + 1;
  let depth = 0;
  let j = destStart;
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
        return j + 1;
      }
    }
    j += 1;
  }
  warnings.add(
    'Malformed or unclosed inline link destination detected; analyzed conservatively as literal text.',
  );
  return null;
}

/**
 * Scans inline Markdown constructs within a non-code block range [blockStart, blockEnd)
 * to exclude inline code spans (`...`) and link/image URL destinations `](url)` (plus
 * opt-in academic math, Pandoc citations, and bounded LaTeX commands in md-academic-v1)
 * while preserving exact UTF-16 offsets into the immutable analyzed text.
 */
export function scanInlineExclusions(
  text: string,
  blockStart: number,
  blockEnd: number,
  excluded: ExcludedRange[],
  warnings: Set<string>,
  options: ParseMarkdownOptions = {},
): void {
  const enableAcademic = Boolean(options.enableAcademicMarkupExclusion);
  const ctx: InlineScanContext = { text, blockStart, blockEnd, excluded, warnings };
  let i = blockStart;
  while (i < blockEnd) {
    const ch = text[i];

    // B1-09: Check bounded LaTeX commands (\cite{...}, \ref{...}, etc.) BEFORE generic backslash escape
    // because in CommonMark only ASCII punctuation can be backslash-escaped, whereas \cite starts with a letter.
    if (enableAcademic && ch === '\\' && i + 1 < blockEnd && /[A-Za-z]/.test(text[i + 1])) {
      const next = tryScanBoundedLatexCommand(ctx, i);
      if (next !== null) {
        i = next;
        continue;
      }
    }

    // Escaped character: skip next code unit literally
    if (ch === '\\' && i + 1 < blockEnd) {
      i += 2;
      continue;
    }

    // Inline code span (`...` or ``...``)
    if (ch === '`') {
      i = scanInlineCodeSpan(ctx, i);
      continue;
    }

    // B1-09: Display math ($$...$$) and inline math ($...$)
    if (enableAcademic && ch === '$') {
      i = scanMathExclusion(ctx, i);
      continue;
    }

    // B1-09: Pandoc / Quarto academic citation brackets [@key1; @key2]
    if (enableAcademic && ch === '[') {
      const next = tryScanPandocCitation(ctx, i);
      if (next !== null) {
        i = next;
        continue;
      }
    }

    // Inline link or image: [label](destination) -> keep label eligible, exclude (destination)
    if (ch === ']' && i + 1 < blockEnd && text[i + 1] === '(') {
      const next = tryScanInlineLinkDestination(ctx, i);
      if (next !== null) {
        i = next;
        continue;
      }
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
