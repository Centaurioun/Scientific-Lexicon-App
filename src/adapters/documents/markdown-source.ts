import type { ExcludedRange } from '@/domain/document-input';
import type { LineSlice } from './markdown-inline-types';

export const HEADING_RE = /^(\s{0,3})(#{1,6})(?:[ \t]+|$)(.*)$/;
const FENCE_OPEN_RE = /^(\s{0,3})(`{3,}|~{3,})(.*)$/;
export const FENCE_CLOSE_RE = /^\s{0,3}(`{3,}|~{3,})[ \t]*$/;
export const LIST_ITEM_RE = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/;
export const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;
export const REF_LINK_DEF_RE = /^\s{0,3}\[[^\]]+\]:\s+\S+/;

export function splitLinesWithOffsets(text: string): LineSlice[] {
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

export function findLineEnd(text: string, from: number, blockEnd: number): number {
  let idx = from;
  while (idx < blockEnd) {
    const ch = text[idx];
    if (ch === '\n' || ch === '\r') return idx;
    idx += 1;
  }
  return blockEnd;
}

export function matchOpeningFence(
  line: string,
): { fenceChar: string; fenceLen: number; info: string } | null {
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

export function hasUnescapedPipe(line: string): boolean {
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\' && i + 1 < line.length) {
      i += 1;
      continue;
    }
    if (line[i] === '|') return true;
  }
  return false;
}

export function normalizeExcludedRanges(ranges: ExcludedRange[]): ExcludedRange[] {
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
