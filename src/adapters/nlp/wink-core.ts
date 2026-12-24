import winkNLP, { type ItemSentence, type WinkMethods } from 'wink-nlp';
import model from 'wink-eng-lite-web-model';
import type { NlpEngine, Token } from '@/domain/extraction';
import {
  OffsetReconstructionError,
  mapWinkPosToCanonical,
  reconstructTokenSpans,
  type RawWinkToken,
} from './wink-utils';

export {
  OffsetReconstructionError,
  mapWinkPosToCanonical,
  reconstructTokenSpans,
  type RawWinkToken,
};

let cachedWinkInstance: WinkMethods | null = null;

function getWinkInstance(): WinkMethods {
  if (!cachedWinkInstance) {
    cachedWinkInstance = winkNLP(model);
  }
  return cachedWinkInstance;
}

const NON_TERMINAL_ABBREVS = new Set([
  'Dr',
  'Mr',
  'Mrs',
  'Ms',
  'Prof',
  'Fig',
  'Figs',
  'Tab',
  'Ref',
  'Refs',
  'No',
  'Vol',
  'al',
  'vs',
  'etc',
  'approx',
  'inc',
  'ed',
  'eds',
  'p',
  'pp',
]);

function shouldSplitAfterSentencePunct(
  values: readonly string[],
  spaces: readonly string[],
  index: number,
): boolean {
  const token = values[index];
  if (index + 1 >= values.length) return false;

  const nextSpace = spaces[index + 1];
  if (!nextSpace || nextSpace.length === 0) return false;

  const isStandalonePunct = token === '.' || token === '!' || token === '?';
  const isAttachedSymbolPeriod =
    /^[A-Z]\.$/.test(token) && spaces[index] === '' && index > 0;

  if (!isStandalonePunct && !isAttachedSymbolPeriod) return false;
  if (nextSpace.includes('\n')) return true;

  if (isStandalonePunct) {
    const prev = index > 0 ? values[index - 1] : '';
    if (NON_TERMINAL_ABBREVS.has(prev)) return false;

    const prevPrev = index > 1 ? values[index - 2] : '';
    if (prev.length === 1 && /^[A-Z]$/.test(prev) && prevPrev !== '-') {
      return false;
    }
  }

  const nextVal = values[index + 1];
  return /^[\p{Lu}\p{N}]/u.test(nextVal);
}

export class WinkNlpEngine implements NlpEngine {
  async analyze(text: string, signal?: AbortSignal): Promise<Token[]> {
    if (signal?.aborted) {
      throw new DOMException('Analysis aborted', 'AbortError');
    }
    if (text.trim().length === 0) {
      return [];
    }

    const nlp = getWinkInstance();
    const doc = nlp.readDoc(text);
    if (signal?.aborted) {
      throw new DOMException('Analysis aborted', 'AbortError');
    }
    const rawTokens: RawWinkToken[] = [];

    let sentenceIndex = 0;
    doc.sentences().each((sentence: ItemSentence) => {
      if (signal?.aborted) {
        throw new DOMException('Analysis aborted', 'AbortError');
      }
      const sentenceTokens = sentence.tokens();
      const values = sentenceTokens.out(nlp.its.value);
      const posTags = sentenceTokens.out(nlp.its.pos);
      const spaces = sentenceTokens.out(nlp.its.precedingSpaces);

      if (values.length !== posTags.length || values.length !== spaces.length) {
        throw new OffsetReconstructionError(
          `Wink token attribute arrays diverged in sentence ${sentenceIndex}.`,
        );
      }

      for (let i = 0; i < values.length; i += 1) {
        rawTokens.push({
          value: values[i],
          pos: posTags[i],
          sentenceId: sentenceIndex,
          precedingSpaces: spaces[i],
        });
        if (shouldSplitAfterSentencePunct(values, spaces, i)) {
          sentenceIndex += 1;
        }
      }
      sentenceIndex += 1;
    });

    if (signal?.aborted) {
      throw new DOMException('Analysis aborted', 'AbortError');
    }

    return reconstructTokenSpans(text, rawTokens);
  }
}
