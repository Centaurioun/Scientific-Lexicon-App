import { parseMarkdownDocument } from '@/adapters/documents/markdown';
import {
  TXT_PARSER_VERSION,
  validateParsedDocument,
  type ParsedDocument,
} from '@/domain/document-input';
import {
  isSplitSurrogateSpan,
  TURKISH_LIMITS,
  type TurkishDocumentFormat,
} from '@/domain/turkish-analysis';

export const TURKISH_TOKENIZER_VERSION = 'tr-tokenizer-v1' as const;

export type TurkishTokenClass =
  | 'lexical'
  | 'lexical-apostrophe'
  | 'symbol-code'
  | 'symbol-apostrophe'
  | 'numeric'
  | 'emoji-or-symbol'
  | 'punct';

export interface TurkishToken {
  readonly index: number;
  readonly start: number;
  readonly end: number;
  readonly surface: string;
  readonly lowerSurface: string;
  readonly tokenClass: TurkishTokenClass;
  readonly sectionIndex: number;
  readonly sentenceId: number;
  readonly apostropheStem: string | null;
  readonly apostropheSuffix: string | null;
  readonly isSymbolOrAcronym: boolean;
}

export interface TurkishTokenizationResult {
  readonly parsedDocument: ParsedDocument;
  readonly tokenizerVersion: typeof TURKISH_TOKENIZER_VERSION;
  readonly tokens: readonly TurkishToken[];
  readonly incomplete: boolean;
  readonly incompleteReason: string | null;
}

const TURKISH_UPPER_TO_LOWER: Record<string, string> = {
  I: 'ı',
  İ: 'i',
  Ç: 'ç',
  Ğ: 'ğ',
  Ö: 'ö',
  Ş: 'ş',
  Ü: 'ü',
  A: 'a',
  B: 'b',
  C: 'c',
  D: 'd',
  E: 'e',
  F: 'f',
  G: 'g',
  H: 'h',
  J: 'j',
  K: 'k',
  L: 'l',
  M: 'm',
  N: 'n',
  O: 'o',
  P: 'p',
  Q: 'q',
  R: 'r',
  S: 's',
  T: 't',
  U: 'u',
  V: 'v',
  W: 'w',
  X: 'x',
  Y: 'y',
  Z: 'z',
};

/**
 * Deterministic 1:1 UTF-16-safe Turkish lowercasing (preserves I->ı, İ->i without U+0307 expansion).
 */
export function turkishSurfaceLowercase(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; ) {
    const cp = input.codePointAt(i);
    if (cp === undefined) break;
    const step = cp > 0xffff ? 2 : 1;
    const ch = input.slice(i, i + step);
    const mapped = TURKISH_UPPER_TO_LOWER[ch];
    if (mapped !== undefined) {
      out += mapped;
    } else if (cp > 0xffff) {
      out += ch;
    } else {
      const lower = ch.toLowerCase();
      out += lower.length === ch.length ? lower : ch;
    }
    i += step;
  }
  return out;
}

/**
 * Comparison-only Turkish canonical key: composes Unicode canonical equivalents (e.g. I+U+0307 -> İ)
 * before Turkish case folding while preserving I->ı / İ->i contrast and keeping `turkishSurfaceLowercase`
 * 1:1 UTF-16 offset-safe for offset-bearing strings.
 */
export function turkishComparisonKey(input: string): string {
  return turkishSurfaceLowercase(input.normalize('NFC'));
}

/**
 * Comparison-only NFC-first case folding for non-Turkish (`en`, `en-US`, `en-GB`, `shared`, `undetermined`)
 * scientific surfaces: normalizes to NFC, maps `İ` (U+0130) to `i` without U+0307 expansion,
 * and preserves ASCII `I` -> `i` (never turning English capital `I` into dotless `ı`).
 */
export function foldTurkishSafeCase(input: string): string {
  return input.normalize('NFC').replace(/\u0130/g, 'i').toLowerCase();
}

export function parseTurkishDocument(
  text: string,
  format: TurkishDocumentFormat,
  options: { readonly enableAcademicMarkupExclusion?: boolean } = {},
): ParsedDocument {
  if (format === 'markdown') {
    return parseMarkdownDocument(text, options);
  }

  // Split TXT into paragraphs at blank lines while keeping exact UTF-16 offsets
  const sections: { start: number; end: number; kind: 'paragraph' }[] = [];
  const sepRe = /(?:\r\n|\r|\n)[ \t]*(?:\r\n|\r|\n)+/g;
  let pos = 0;
  let match = sepRe.exec(text);
  while (match) {
    if (match.index > pos) {
      sections.push({ start: pos, end: match.index, kind: 'paragraph' });
    }
    pos = sepRe.lastIndex;
    match = sepRe.exec(text);
  }
  if (pos < text.length) {
    sections.push({ start: pos, end: text.length, kind: 'paragraph' });
  }

  return validateParsedDocument({
    format: 'txt',
    text,
    parserVersion: TXT_PARSER_VERSION,
    sections,
    excludedRanges: [],
    warnings: [],
  });
}

interface EligibleSlice {
  readonly start: number;
  readonly end: number;
  readonly sectionIndex: number;
}

function buildEligibleSlices(doc: ParsedDocument): EligibleSlice[] {
  const slices: EligibleSlice[] = [];
  const excluded = doc.excludedRanges;

  for (let secIdx = 0; secIdx < doc.sections.length; secIdx += 1) {
    const sec = doc.sections[secIdx];
    if (sec.kind === 'code') continue;

    let cursor = sec.start;
    for (const ex of excluded) {
      if (ex.end <= cursor) continue;
      if (ex.start >= sec.end) break;
      if (ex.start > cursor) {
        slices.push({
          start: cursor,
          end: Math.min(ex.start, sec.end),
          sectionIndex: secIdx,
        });
      }
      cursor = Math.max(cursor, Math.min(ex.end, sec.end));
      if (cursor >= sec.end) break;
    }
    if (cursor < sec.end) {
      slices.push({
        start: cursor,
        end: sec.end,
        sectionIndex: secIdx,
      });
    }
  }

  return slices;
}

const WHITESPACE_RE = /^\s$/u;
const LETTER_RE = /^\p{L}$/u;
const MARK_RE = /^\p{M}$/u;
const DIGIT_RE = /^\p{N}$/u;
const GREEK_RE = /\p{Script=Greek}/u;
const PUNCT_RE = /^[\p{P}]$/u;

const ABBREVIATIONS_WITH_DOT = new Set([
  'dr.',
  'prof.',
  'doç.',
  'uzm.',
  'vb.',
  'vs.',
  'bkz.',
  'örn.',
  'dk.',
  'sn.',
  'al.',
]);

function readGraphemeCluster(text: string, pos: number, limit: number): { end: number; firstCp: number; value: string } {
  const cp = text.codePointAt(pos);
  if (cp === undefined) {
    return { end: pos + 1, firstCp: 0, value: text.slice(pos, pos + 1) };
  }
  let end = pos + (cp > 0xffff ? 2 : 1);
  while (end < limit) {
    const nextCp = text.codePointAt(end);
    if (nextCp === undefined) break;
    const step = nextCp > 0xffff ? 2 : 1;
    const nextCh = text.slice(end, end + step);
    if (!MARK_RE.test(nextCh)) break;
    end += step;
  }
  return { end, firstCp: cp, value: text.slice(pos, end) };
}

function isCoreWordChar(ch: string): boolean {
  const base = ch.slice(0, ch.codePointAt(0)! > 0xffff ? 2 : 1);
  return LETTER_RE.test(base) || DIGIT_RE.test(base);
}

function looksLikeScientificOrAcronym(stem: string): boolean {
  const nfcStem = stem.normalize('NFC');
  if (/[\d+\-]/.test(nfcStem)) return true;
  if (GREEK_RE.test(nfcStem)) return true;
  // Mixed lowercase-then-uppercase like p53, mRNA, cDNA, qPCR
  if (/^[a-zçğıöşü]+[A-ZÇĞIİÖŞÜ]/.test(nfcStem)) return true;
  // Short all-caps acronym (2..10 chars) like PCR, DNA, RNA, HLA, TNF
  if (nfcStem.length >= 2 && nfcStem.length <= 10 && /^[A-ZÇĞIİÖŞÜ]+$/.test(nfcStem)) return true;
  return false;
}

export interface TokenizeTurkishOptions {
  readonly maxTokens?: number;
  readonly signal?: AbortSignal;
}

export function tokenizeTurkishDocument(
  doc: ParsedDocument,
  options: TokenizeTurkishOptions = {},
): TurkishTokenizationResult {
  const maxTokens = options.maxTokens ?? TURKISH_LIMITS.maxTokensScanned;
  const text = doc.text;
  const slices = buildEligibleSlices(doc);

  const tokens: TurkishToken[] = [];
  let incomplete = false;
  let incompleteReason: string | null = null;
  let sentenceId = 0;
  let lastSectionIndex = -1;

  const pushToken = (
    start: number,
    end: number,
    tokenClass: TurkishTokenClass,
    sectionIndex: number,
    apostropheStem: string | null,
    apostropheSuffix: string | null,
    isSymbolOrAcronym: boolean,
  ): boolean => {
    if (tokens.length >= maxTokens) {
      incomplete = true;
      incompleteReason = `Token scan limit (${maxTokens.toLocaleString('en-US')}) reached; remaining text skipped without silent truncation.`;
      return false;
    }
    const surface = text.slice(start, end);
    if (surface.length === 0 || isSplitSurrogateSpan(surface)) {
      return true;
    }
    tokens.push({
      index: tokens.length,
      start,
      end,
      surface,
      lowerSurface: turkishSurfaceLowercase(surface),
      tokenClass,
      sectionIndex,
      sentenceId,
      apostropheStem,
      apostropheSuffix,
      isSymbolOrAcronym,
    });
    return true;
  };

  for (const slice of slices) {
    if (options.signal?.aborted) {
      throw new DOMException('Turkish tokenization aborted.', 'AbortError');
    }
    if (lastSectionIndex !== -1 && slice.sectionIndex !== lastSectionIndex) {
      sentenceId += 1;
    }
    lastSectionIndex = slice.sectionIndex;

    let pos = slice.start;
    while (pos < slice.end) {
      if (options.signal?.aborted) {
        throw new DOMException('Turkish tokenization aborted.', 'AbortError');
      }

      const g = readGraphemeCluster(text, pos, slice.end);
      const baseChar = g.value.slice(0, g.firstCp > 0xffff ? 2 : 1);

      // Skip whitespace cleanly
      if (WHITESPACE_RE.test(baseChar)) {
        pos = g.end;
        continue;
      }

      // 1. Numeric expressions (including EN/TR decimals 0.05, 0,05, 45%, %45)
      if (
        DIGIT_RE.test(baseChar) ||
        (baseChar === '%' && g.end < slice.end && /^\d/.test(text.slice(g.end, g.end + 1)))
      ) {
        const rest = text.slice(pos, slice.end);
        const numMatch = /^(?:%\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*%?)/.exec(rest);
        if (numMatch) {
          // Make sure numeric is not actually an alphanumeric identifier like "4s" or "1H" unless pure numeric+%
          const afterNumPos = pos + numMatch[0].length;
          const nextCh = afterNumPos < slice.end ? text.slice(afterNumPos, afterNumPos + 1) : '';
          const nextIsCoreLetter = nextCh.length > 0 && LETTER_RE.test(nextCh);
          if (!nextIsCoreLetter) {
            const ok = pushToken(
              pos,
              afterNumPos,
              'numeric',
              slice.sectionIndex,
              null,
              null,
              false,
            );
            if (!ok) break;
            pos = afterNumPos;
            continue;
          }
        }
      }

      // 2. Lexical / scientific / hyphenated / apostrophe tokens
      if (isCoreWordChar(g.value)) {
        let cur = g.end;
        let hasHyphen = false;
        let hasDigit = DIGIT_RE.test(baseChar);
        let hasGreek = GREEK_RE.test(baseChar);

        while (cur < slice.end) {
          const nextG = readGraphemeCluster(text, cur, slice.end);
          const nextBase = nextG.value.slice(0, nextG.firstCp > 0xffff ? 2 : 1);

          if (isCoreWordChar(nextG.value)) {
            if (DIGIT_RE.test(nextBase)) hasDigit = true;
            if (GREEK_RE.test(nextBase)) hasGreek = true;
            cur = nextG.end;
            continue;
          }

          // Internal hyphen linking another word/symbol token (e.g. HLA-B27, TNF-α, anti-CD4)
          if (nextBase === '-' && nextG.end < slice.end) {
            const afterHyphenG = readGraphemeCluster(text, nextG.end, slice.end);
            if (isCoreWordChar(afterHyphenG.value)) {
              hasHyphen = true;
              const afterBase = afterHyphenG.value.slice(
                0,
                afterHyphenG.firstCp > 0xffff ? 2 : 1,
              );
              if (DIGIT_RE.test(afterBase)) hasDigit = true;
              if (GREEK_RE.test(afterBase)) hasGreek = true;
              cur = afterHyphenG.end;
              continue;
            }
          }

          break;
        }

        // Trailing + / ++ for scientific markers like CD4+ / CD4++
        let hasPlus = false;
        while (cur < slice.end && text[cur] === '+') {
          hasPlus = true;
          cur += 1;
        }

        const coreStem = text.slice(pos, cur);

        // Trailing '.' for known Turkish/scientific abbreviations (Dr., Prof., vb., vs., bkz., örn., al.)
        if (cur < slice.end && text[cur] === '.') {
          const candidateAbbr = turkishComparisonKey(`${coreStem}.`);
          if (ABBREVIATIONS_WITH_DOT.has(candidateAbbr)) {
            const ok = pushToken(
              pos,
              cur + 1,
              'lexical',
              slice.sectionIndex,
              null,
              null,
              false,
            );
            if (!ok) break;
            pos = cur + 1;
            continue;
          }
        }

        // Trailing apostrophe suffix (e.g. İstanbul'da, p53'ün, HLA-B27'nin)
        if (cur < slice.end && (text[cur] === "'" || text[cur] === '’')) {
          let sufEnd = cur + 1;
          while (sufEnd < slice.end) {
            const sg = readGraphemeCluster(text, sufEnd, slice.end);
            const sb = sg.value.slice(0, sg.firstCp > 0xffff ? 2 : 1);
            if (!LETTER_RE.test(sb)) break;
            sufEnd = sg.end;
          }
          if (sufEnd > cur + 1) {
            const suffixStr = text.slice(cur + 1, sufEnd);
            const symOrAcr =
              hasDigit || hasPlus || hasHyphen || hasGreek || looksLikeScientificOrAcronym(coreStem);
            const tokClass: TurkishTokenClass = symOrAcr
              ? 'symbol-apostrophe'
              : 'lexical-apostrophe';
            const ok = pushToken(
              pos,
              sufEnd,
              tokClass,
              slice.sectionIndex,
              coreStem,
              suffixStr,
              symOrAcr,
            );
            if (!ok) break;
            pos = sufEnd;
            continue;
          }
        }

        const isSym =
          hasDigit || hasPlus || hasHyphen || hasGreek || looksLikeScientificOrAcronym(coreStem);
        const tokClass: TurkishTokenClass =
          hasDigit || hasPlus || hasHyphen || hasGreek || /^[a-zçğıöşü]+[A-ZÇĞIİÖŞÜ]/.test(coreStem)
            ? 'symbol-code'
            : 'lexical';
        const ok = pushToken(
          pos,
          cur,
          tokClass,
          slice.sectionIndex,
          null,
          null,
          isSym,
        );
        if (!ok) break;
        pos = cur;
        continue;
      }

      // 3. Punctuation vs Emoji / Non-lexical symbol
      const tokClass: TurkishTokenClass = PUNCT_RE.test(baseChar) ? 'punct' : 'emoji-or-symbol';
      const ok = pushToken(
        pos,
        g.end,
        tokClass,
        slice.sectionIndex,
        null,
        null,
        tokClass === 'emoji-or-symbol',
      );
      if (!ok) break;

      // Conservative sentence boundary after terminal punctuation (. ! ?) followed by whitespace or end
      if (tokClass === 'punct' && (baseChar === '.' || baseChar === '!' || baseChar === '?')) {
        const nextCh = g.end < slice.end ? text.slice(g.end, g.end + 1) : '';
        if (nextCh === '' || WHITESPACE_RE.test(nextCh)) {
          sentenceId += 1;
        }
      }

      pos = g.end;
    }

    if (incomplete) break;
  }

  return {
    parsedDocument: doc,
    tokenizerVersion: TURKISH_TOKENIZER_VERSION,
    tokens,
    incomplete,
    incompleteReason,
  };
}
