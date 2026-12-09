import {
  isSpanEligibleForNumericOrStatisticalQa,
  isSpanEligibleInDocument,
  type ParsedDocument,
} from '../../domain/document-input';
import type { NumericSurfaceToken, SurfaceToken } from './contracts';

const PLACEHOLDER_RE = /(\{\{[^{}\s]+\}\}|\{[^{}\s]+\}|\[[^\[\]\s]+\]|<[A-Za-z][A-Za-z0-9_-]*>)/g;

const DISALLOWED_NUM_LEFT_RE = /^[A-Za-z0-9_\u00C0-\u024F]$/;
const DISALLOWED_NUM_ID_BEFORE_MINUS_RE = /^[A-Za-z0-9_\u00C0-\u024F-]$/;
const DISALLOWED_NUM_RIGHT_RE = /^[A-Za-z0-9_\u00C0-\u024F]$/;
const NUMERIC_CANDIDATE_RE = /%\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*%?/g;

export function extractPlaceholders(text: string, parsedDoc: ParsedDocument): SurfaceToken[] {
  const tokens: SurfaceToken[] = [];
  PLACEHOLDER_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PLACEHOLDER_RE.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (!isSpanEligibleInDocument(start, end, parsedDoc)) continue;
    tokens.push({
      start,
      end,
      surface: m[0],
      normalizedKey: m[0],
    });
  }
  return tokens;
}

export function normalizeNumericSurface(surface: string): {
  readonly normalizedKey: string;
  readonly ambiguousSeparator: ',' | '.' | null;
  readonly groupSeparatorUsed: ',' | '.' | null;
} {
  const hasLeadingMinus = surface.startsWith('-');
  const unsigned = hasLeadingMinus ? surface.slice(1) : surface;
  const isPercent = unsigned.startsWith('%') || unsigned.endsWith('%');
  const core = unsigned.replace(/^%|%$/g, '');
  const prefix = `${isPercent ? 'pct:' : 'num:'}${hasLeadingMinus ? '-' : ''}`;

  const seps = core.match(/[.,]/g);
  if (!seps || seps.length === 0) {
    return {
      normalizedKey: `${prefix}${core}`,
      ambiguousSeparator: null,
      groupSeparatorUsed: null,
    };
  }

  const parts = core.split(/[.,]/);
  if (seps.length === 1 && parts.length === 2) {
    const sep = seps[0] as ',' | '.';
    const [intPart, fracPart] = parts;
    const isAmbiguousGroupedOrDecimal =
      !/^0+$/.test(intPart) && intPart.length <= 3 && fracPart.length === 3;
    return {
      normalizedKey: `${prefix}${intPart}.${fracPart}`,
      ambiguousSeparator: isAmbiguousGroupedOrDecimal ? sep : null,
      groupSeparatorUsed: null,
    };
  }

  // Multi-separator: either repeated identical thousands separators (1,000,000) or mixed thousands + decimal (1,234.56)
  const lastSep = seps[seps.length - 1] as ',' | '.';
  const priorSeps = seps.slice(0, -1);
  const firstSep = priorSeps[0] as ',' | '.';
  const allSameSep = seps.every((s) => s === firstSep);
  const leadingOk = !/^0+$/.test(parts[0]) && parts[0].length <= 3;

  if (allSameSep && leadingOk && parts.slice(1).every((p) => p.length === 3)) {
    return {
      normalizedKey: `${prefix}${parts.join('')}`,
      ambiguousSeparator: null,
      groupSeparatorUsed: firstSep,
    };
  }

  if (
    lastSep !== firstSep &&
    priorSeps.every((s) => s === firstSep) &&
    leadingOk &&
    parts.slice(1, -1).every((p) => p.length === 3)
  ) {
    return {
      normalizedKey: `${prefix}${parts.slice(0, -1).join('')}.${parts[parts.length - 1]}`,
      ambiguousSeparator: null,
      groupSeparatorUsed: firstSep,
    };
  }

  return {
    normalizedKey: `${prefix}${core}`,
    ambiguousSeparator: null,
    groupSeparatorUsed: null,
  };
}

export function extractNumericTokens(
  text: string,
  parsedDoc: ParsedDocument,
  placeholderTokens: readonly SurfaceToken[],
): NumericSurfaceToken[] {
  const tokens: NumericSurfaceToken[] = [];
  NUMERIC_CANDIDATE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NUMERIC_CANDIDATE_RE.exec(text)) !== null) {
    let start = m.index;
    const end = start + m[0].length;
    if (!isSpanEligibleForNumericOrStatisticalQa(start, end, parsedDoc)) continue;
    // Skip numbers inside placeholders
    if (placeholderTokens.some((p) => start >= p.start && end <= p.end)) continue;
    // Skip numbers glued to letters/identifiers (e.g. p53, HLA-B27, CD4+, 1.5e-3)
    const leftChar = start > 0 ? text.slice(start - 1, start) : '';
    const rightChar = end < text.length ? text.slice(end, end + 1) : '';
    if (rightChar && DISALLOWED_NUM_RIGHT_RE.test(rightChar)) continue;
    if (leftChar === '-') {
      const beforeMinus = start >= 2 ? text.slice(start - 2, start - 1) : '';
      if (beforeMinus && DISALLOWED_NUM_ID_BEFORE_MINUS_RE.test(beforeMinus)) continue;
      if (!m[0].startsWith('%')) {
        start -= 1;
      }
    } else if (leftChar && DISALLOWED_NUM_LEFT_RE.test(leftChar)) {
      continue;
    }

    const surface = text.slice(start, end);
    const meta = normalizeNumericSurface(surface);
    tokens.push({
      start,
      end,
      surface,
      normalizedKey: meta.normalizedKey,
      ambiguousSeparator: meta.ambiguousSeparator,
      groupSeparatorUsed: meta.groupSeparatorUsed,
    });
  }
  return tokens;
}
