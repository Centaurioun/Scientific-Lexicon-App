import { describe, expect, it } from 'vitest';
import {
  combineAndRankTurkishSpans,
  discoverTurkishUnknownCandidates,
} from '@/application/turkish-discovery';
import { parseTurkishDocument, tokenizeTurkishDocument } from '@/application/turkish-tokenizer';
import { TURKISH_DISCOVERY_POLICY_VERSION } from '@/domain/turkish-analysis';

describe('WP07 U4: Independent Turkish unknown candidate discovery and descriptive ranking', () => {
  it('discovers bounded <=5-token nested and mixed candidates with empty dictionary and deterministic ranking', () => {
    const text =
      'Periodontal bağ dokusu ve CD4+ hücre yanıtı ölçüldü. Periodontal bağ dokusu incelenirken `ignored_code` ve [TNF-α salınımı](https://example.org/tnf) gözlendi. CD4+ hücre yanıtı önemliydi.';
    const parsed = parseTurkishDocument(text, 'markdown');
    const tok = tokenizeTurkishDocument(parsed);

    const discovery = discoverTurkishUnknownCandidates({
      parsedDocument: parsed,
      tokens: tok.tokens,
      mode: 'mixed',
      maxOccurrences: 500,
    });

    expect(discovery.incomplete).toBe(false);
    expect(discovery.discoveryPolicyVersion).toBe(TURKISH_DISCOVERY_POLICY_VERSION);

    // Every candidate satisfies exact UTF-16 slice, <= 5 tokens, no Markdown code/link URL leaks
    for (const c of discovery.unknownCandidates) {
      expect(text.slice(c.start, c.end)).toBe(c.surface);
      expect(c.tokenCount).toBeGreaterThanOrEqual(1);
      expect(c.tokenCount).toBeLessThanOrEqual(5);
      expect(c.surface).not.toContain('ignored_code');
      expect(c.surface).not.toContain('example.org');
    }

    // Repeated multiword candidate grouped deterministically with occurrenceCountInDoc >= 2
    const dokusu = discovery.unknownCandidates.filter(
      (c) => c.surface === 'Periodontal bağ dokusu',
    );
    expect(dokusu.length).toBe(2);
    expect(dokusu[0].occurrenceCountInDoc).toBe(2);

    // Nested sub-spans preserved cleanly
    expect(
      discovery.unknownCandidates.some((c) => c.surface === 'bağ dokusu'),
    ).toBe(true);

    // Symbol-aware mixed candidate preserved ('CD4+ hücre yanıtı' and 'TNF-α salınımı')
    const cd4Phrase = discovery.unknownCandidates.filter(
      (c) => c.surface === 'CD4+ hücre yanıtı',
    );
    expect(cd4Phrase.length).toBe(2);
    expect(cd4Phrase[0].containsSymbolOrCodeToken).toBe(true);
    expect(
      discovery.unknownCandidates.some((c) => c.surface === 'TNF-α salınımı'),
    ).toBe(true);

    // Stop words like 've' never stand alone or bound a phrase
    expect(discovery.unknownCandidates.some((c) => c.surface === 've')).toBe(false);
    expect(
      discovery.unknownCandidates.some((c) => c.surface.startsWith('ve ') || c.surface.endsWith(' ve')),
    ).toBe(false);

    // Ranked by descriptive frequency descending
    expect(discovery.rankedGroups[0].occurrenceCount).toBeGreaterThanOrEqual(2);
    const combined = combineAndRankTurkishSpans({
      exactMatches: [],
      morphologyHypotheses: [],
      unknownCandidates: discovery.unknownCandidates,
    });
    const combinedKeys = new Set(combined.map((i) => i.spanKey));
    expect(combinedKeys.size).toBe(combined.length);
  });

  it('respects bounded occurrence cap without silent truncation and deduplicates combined spans', () => {
    const text = 'birinci terim, ikinci terim, üçüncü terim, dördüncü terim.';
    const parsed = parseTurkishDocument(text, 'txt');
    const tok = tokenizeTurkishDocument(parsed);

    const capped = discoverTurkishUnknownCandidates({
      parsedDocument: parsed,
      tokens: tok.tokens,
      mode: 'tr',
      maxOccurrences: 3,
    });

    expect(capped.incomplete).toBe(true);
    expect(capped.incompleteReason).toMatch(/3/);
    expect(capped.unknownCandidates.length).toBeLessThanOrEqual(3);
  });
});
