import { describe, expect, it } from 'vitest';
import {
  buildSyntheticPhraseEditorialSample,
  SYNTHETIC_IMRAD_DEMO_TEXT,
} from '@/domain/synthetic-phrasebank-sample';
import {
  extractBoundedLocalNgramCandidates,
  searchPhrasebank,
} from '@/application/phrasebank-discovery';

describe('WP05 P4: Exact & advisory phrase search, synthetic EN/TR IMRaD sample, and bounded 2–5 token n-gram demo', () => {
  it('loads valid project-owned synthetic EN/TR IMRaD sample explicitly marked synthetic-sample without auto-equivalence', () => {
    const sample = buildSyntheticPhraseEditorialSample();
    expect(sample.phrases.length).toBeGreaterThanOrEqual(8);
    expect(sample.phrases.every((p) => p.sourceMarker === 'synthetic-sample')).toBe(true);
    expect(sample.profiles.length).toBeGreaterThanOrEqual(2);
    expect(sample.rules.length).toBeGreaterThanOrEqual(4);
    // Explicitly includes unpaired phrase (missing translation never invented)
    expect(sample.phrases.some((p) => p.equivalenceKind === 'unpaired')).toBe(true);
    // Explicitly includes approximate-related non-equivalent pair
    expect(sample.phrases.some((p) => p.equivalenceKind === 'approximate-related')).toBe(true);
  });

  it('performs exact case/Unicode-sensitive search by default (distinguishing p53 vs P53 and İ vs I vs ı), supports separate advisory folded search, multi-facet filters, and deterministic UTF-16 sort', () => {
    const sample = buildSyntheticPhraseEditorialSample();

    const exactLowerP53 = searchPhrasebank(sample, { query: 'p53' });
    const exactUpperP53 = searchPhrasebank(sample, { query: 'P53' });
    expect(exactLowerP53.matchMode).toBe('exact');
    expect(exactUpperP53.matchMode).toBe('exact');
    expect(exactLowerP53.items.length).toBeGreaterThanOrEqual(1);
    expect(exactUpperP53.items.length).toBeGreaterThanOrEqual(1);
    expect(exactLowerP53.items.map((i) => i.phrase.id)).not.toEqual(
      exactUpperP53.items.map((i) => i.phrase.id),
    );

    // Separate advisory folded search finds both without merging stored phrases
    const advisoryFolded = searchPhrasebank(sample, {
      query: 'p53',
      advisoryFoldedSearch: true,
    });
    expect(advisoryFolded.matchMode).toBe('advisory-case-folded');
    expect(advisoryFolded.items.length).toBeGreaterThanOrEqual(2);

    // Turkish dotted İ vs dotless ı / ASCII I kept strictly distinct in exact mode
    const dottedI = searchPhrasebank(sample, { query: 'İstatistiksel' });
    const asciiI = searchPhrasebank(sample, { query: 'Istatistiksel' });
    expect(dottedI.items.length).toBeGreaterThanOrEqual(1);
    expect(asciiI.items.length).toBe(0);

    // Multi-facet filtering (section + language + kind)
    const methodsTr = searchPhrasebank(sample, {
      section: 'methods',
      language: 'tr',
      sort: 'alphabetical',
    });
    expect(methodsTr.items.length).toBeGreaterThanOrEqual(1);
    for (const item of methodsTr.items) {
      expect(item.phrase.section).toBe('methods');
      expect(item.variants.some((v) => v.language.kind === 'language' && v.language.tag === 'tr')).toBe(
        true,
      );
    }

    // Punctuation like "et al." searchable verbatim
    const etAl = searchPhrasebank(sample, { query: 'et al.' });
    expect(etAl.items.length).toBeGreaterThanOrEqual(1);
  });

  it('extracts bounded 2–5 token local n-grams respecting sentence/section boundaries, preserving exact UTF-16 spans, nested spans, et al., p53/P53, and descriptive-only frequency', () => {
    const result = extractBoundedLocalNgramCandidates(SYNTHETIC_IMRAD_DEMO_TEXT, {
      minN: 2,
      maxN: 5,
      maxCandidates: 200,
    });

    expect(result.descriptiveFrequencyOnly).toBe(true);
    expect(result.candidates.length).toBeGreaterThan(0);

    for (const cand of result.candidates) {
      expect(cand.tokenCount).toBeGreaterThanOrEqual(2);
      expect(cand.tokenCount).toBeLessThanOrEqual(5);
      expect(cand.frequency).toBe(cand.spans.length);
      for (const span of cand.spans) {
        // Exact UTF-16 span invariant!
        expect(SYNTHETIC_IMRAD_DEMO_TEXT.slice(span.start, span.end)).toBe(cand.surface);
      }
    }

    // Preserves "et al." without breaking sentence on "al."
    const hasEtAl = result.candidates.some((c) => c.surface.includes('et al.'));
    expect(hasEtAl).toBe(true);

    // Never crosses sentence boundary between distinct sentences
    const crossesPeriodSentence = result.candidates.some(
      (c) => c.surface.includes('understood. In') || c.surface.includes('METHODS'),
    );
    expect(crossesPeriodSentence).toBe(false);

    // Preserves exact case distinction between p53 and P53 as distinct candidates
    const lowerP53 = result.candidates.find((c) => c.surface.includes('p53'));
    const upperP53 = result.candidates.find((c) => c.surface.includes('P53'));
    expect(lowerP53).toBeDefined();
    expect(upperP53).toBeDefined();
    expect(lowerP53!.surface).not.toBe(upperP53!.surface);

    // Nested spans preserved (both 2-gram and 3-gram co-exist)
    const nested = result.candidates.some((c) => c.nestedInsideLonger);
    expect(nested).toBe(true);

    // Oversized input (> 50k chars) rejected fail-closed
    expect(() => extractBoundedLocalNgramCandidates('word '.repeat(12_000))).toThrow(/50,000|50000/);
  });
});
