import type { CanonicalPos, Token } from '@/domain/extraction';

export class OffsetReconstructionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OffsetReconstructionError';
  }
}

export interface RawWinkToken {
  value: string;
  pos: string;
  sentenceId: number;
  precedingSpaces: string;
}

const GAP_ALLOWED_RE = /^[\s\u200B-\u200D\uFEFF]*$/;

export function mapWinkPosToCanonical(rawPos: string): CanonicalPos {
  switch (rawPos) {
    case 'NOUN':
      return 'NOUN';
    case 'PROPN':
      return 'PROPN';
    case 'ADJ':
      return 'ADJ';
    case 'ADP':
      return 'ADP';
    case 'DET':
      return 'DET';
    case 'VERB':
    case 'AUX':
      return 'VERB';
    case 'NUM':
      return 'NUM';
    case 'SYM':
      return 'SYM';
    case 'PUNCT':
      return 'PUNCT';
    default:
      return 'OTHER';
  }
}

/**
 * Reconstructs exact half-open UTF-16 token spans against original source text.
 * Fails explicitly with OffsetReconstructionError if any token cannot be aligned
 * or if non-whitespace characters are skipped.
 */
export function reconstructTokenSpans(text: string, rawTokens: readonly RawWinkToken[]): Token[] {
  const tokens: Token[] = [];
  let cursor = 0;

  for (let i = 0; i < rawTokens.length; i += 1) {
    const raw = rawTokens[i];
    if (!raw.value || raw.value.length === 0) {
      throw new OffsetReconstructionError(`Empty token surface encountered at token index ${i}.`);
    }

    let start = -1;
    const expectedStart = cursor + raw.precedingSpaces.length;

    if (
      text.startsWith(raw.precedingSpaces, cursor) &&
      text.startsWith(raw.value, expectedStart)
    ) {
      start = expectedStart;
    } else {
      const found = text.indexOf(raw.value, cursor);
      if (found === -1) {
        throw new OffsetReconstructionError(
          `Unable to locate token "${raw.value}" at or after UTF-16 offset ${cursor}.`,
        );
      }
      const gap = text.slice(cursor, found);
      if (!GAP_ALLOWED_RE.test(gap)) {
        throw new OffsetReconstructionError(
          `Unexpected non-whitespace gap between UTF-16 offsets ${cursor} and ${found} before token "${raw.value}".`,
        );
      }
      start = found;
    }

    const end = start + raw.value.length;
    if (end <= start || end > text.length) {
      throw new OffsetReconstructionError(
        `Invalid reconstructed span [${start}, ${end}) for token "${raw.value}".`,
      );
    }

    const slice = text.slice(start, end);
    if (slice !== raw.value) {
      throw new OffsetReconstructionError(
        `Reconstructed slice "${slice}" does not match token surface "${raw.value}" at [${start}, ${end}).`,
      );
    }

    tokens.push({
      start,
      end,
      surface: slice,
      pos: mapWinkPosToCanonical(raw.pos),
      sentenceId: raw.sentenceId,
    });
    cursor = end;
  }

  return mergeSplitUnicodeWordTokens(text, tokens);
}

const UNICODE_WORD_FRAGMENT_RE = /^[\p{L}\p{M}]+$/u;

function mergeSplitUnicodeWordTokens(text: string, tokens: readonly Token[]): Token[] {
  if (tokens.length <= 1) return [...tokens];

  const merged: Token[] = [tokens[0]];
  for (let i = 1; i < tokens.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = tokens[i];
    if (
      prev.sentenceId === curr.sentenceId &&
      prev.end === curr.start &&
      UNICODE_WORD_FRAGMENT_RE.test(prev.surface) &&
      UNICODE_WORD_FRAGMENT_RE.test(curr.surface)
    ) {
      const surface = text.slice(prev.start, curr.end);
      merged[merged.length - 1] = {
        start: prev.start,
        end: curr.end,
        surface,
        pos: prev.pos !== 'OTHER' ? prev.pos : curr.pos,
        sentenceId: prev.sentenceId,
      };
    } else {
      merged.push(curr);
    }
  }
  return merged;
}
