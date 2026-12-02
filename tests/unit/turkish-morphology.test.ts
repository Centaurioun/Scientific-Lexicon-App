import { describe, expect, it } from 'vitest';
import {
  analyzeTurkishMorphologyAndExact,
  TR_MORPH_RULES,
} from '@/application/turkish-morphology';
import { parseTurkishDocument, tokenizeTurkishDocument } from '@/application/turkish-tokenizer';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const NOW = '2026-12-01T00:00:00.000Z';

function buildMorphSnapshot(): LibrarySnapshot {
  return {
    ...createEmptySnapshot(),
    schemaVersion: 2,
    libraryRevision: 7,
    concepts: [
      ...['c-bag', 'c-p53', 'c-hucre', 'c-homonym-a', 'c-homonym-b', 'c-isi', 'c-exact-conflict'].map((id) => conceptFixture(id, { revision: 1, createdAt: NOW, updatedAt: NOW })),
    ],
    expressions: [
      expressionFixture('e-bag', 'c-bag', 'periodontal bağ', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: NOW, updatedAt: NOW }),
      expressionFixture('e-p53', 'c-p53', 'p53', { revision: 1, language: { kind: 'shared' }, createdAt: NOW, updatedAt: NOW }),
      expressionFixture('e-hucre', 'c-hucre', 'kök hücre', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: NOW, updatedAt: NOW }),
      expressionFixture('e-hom-1', 'c-homonym-a', 'yüz', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: NOW, updatedAt: NOW }),
      expressionFixture('e-hom-2', 'c-homonym-b', 'yüz', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: NOW, updatedAt: NOW }),
      expressionFixture('e-isi', 'c-isi', 'ısı', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: NOW, updatedAt: NOW }),
      expressionFixture('e-conflict', 'c-exact-conflict', 'hücrede', { revision: 1, language: { kind: 'language', tag: 'tr' }, createdAt: NOW, updatedAt: NOW }),
      expressionFixture('e-hucre-tek', 'c-hucre', 'hücre', { revision: 1, language: { kind: 'language', tag: 'tr' }, role: 'alternative', createdAt: NOW, updatedAt: NOW }),
    ],
    assertions: [
      assertionFixture('a-p53', 'e-p53', 'p53', 1, NOW),
    ],
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  };
}

describe('WP07 U3: Exact registered forms and conservative Turkish suffix hypotheses', () => {
  it('detects exact registered forms independently from plural/case/genitive morphology hypotheses', async () => {
    const snapshot = buildMorphSnapshot();
    const text =
      "periodontal bağ, periodontal bağın, periodontal bağlarda ve kök hücrelerin içinde p53 ile p53'ün gözlendi.";
    const parsed = parseTurkishDocument(text, 'txt');
    const tok = tokenizeTurkishDocument(parsed);

    const out = await analyzeTurkishMorphologyAndExact({
      snapshot,
      parsedDocument: parsed,
      tokens: tok.tokens,
      mode: 'mixed',
      includeMorphologyHypotheses: true,
      includeEnglishExactInMixed: true,
      maxOccurrences: 500,
    });

    expect(TR_MORPH_RULES.length).toBeGreaterThan(5);
    expect(out.incomplete).toBe(false);

    // Exact match for 'periodontal bağ' and 'p53' preserved independently
    const exactBag = out.exactMatches.find((m) => m.surface === 'periodontal bağ');
    expect(exactBag).toBeDefined();
    expect(exactBag?.resolvedConceptId).toBe('c-bag');

    const exactP53 = out.exactMatches.find((m) => m.surface === 'p53');
    expect(exactP53).toBeDefined();
    expect(exactP53?.protectedByAssertion).toBe(true);

    // Morphology hypotheses for multiword & chained inflections
    const hypBagin = out.morphologyHypotheses.find((h) => h.surface === 'periodontal bağın');
    expect(hypBagin).toBeDefined();
    expect(hypBagin?.evidenceKind).toBe('conservative-suffix-hypothesis');
    expect(hypBagin?.analyses[0].baseText).toBe('periodontal bağ');
    expect(hypBagin?.analyses[0].suffixChain).toEqual(['ın']);
    expect(text.slice(hypBagin!.start, hypBagin!.end)).toBe('periodontal bağın');

    const hypBaglarda = out.morphologyHypotheses.find((h) => h.surface === 'periodontal bağlarda');
    expect(hypBaglarda).toBeDefined();
    expect(hypBaglarda?.analyses[0].suffixChain).toEqual(['lar', 'da']);

    const hypHucrelerin = out.morphologyHypotheses.find((h) => h.surface === 'kök hücrelerin');
    expect(hypHucrelerin).toBeDefined();
    expect(hypHucrelerin?.analyses[0].suffixChain).toEqual(['ler', 'in']);

    // p53'ün must NEVER produce a morphology hypothesis, instead emits unsupported notice
    expect(out.morphologyHypotheses.some((h) => h.surface.includes('p53'))).toBe(false);
    expect(
      out.unsupportedNotices.some(
        (n) => n.reason === 'symbol-or-numeric-apostrophe' && n.surface === "p53'ün",
      ),
    ).toBe(true);
  });

  it('enforces vowel harmony, rejects near-misses, preserves homonyms, and never overrides conflicting exact forms', async () => {
    const snapshot = buildMorphSnapshot();
    const text =
      'yüzde, yüzler, Isıda, İside, bağler, hücreta, hücrede ve periodontal bağmış incelendi.';
    const parsed = parseTurkishDocument(text, 'txt');
    const tok = tokenizeTurkishDocument(parsed);

    const out = await analyzeTurkishMorphologyAndExact({
      snapshot,
      parsedDocument: parsed,
      tokens: tok.tokens,
      mode: 'tr',
      includeMorphologyHypotheses: true,
      includeEnglishExactInMixed: false,
      maxOccurrences: 500,
    });

    // Homonym ambiguity preserved on both 'yüzler' and 'yüzde' (two distinct concepts c-homonym-a & c-homonym-b)
    const hypYuzler = out.morphologyHypotheses.find((h) => h.surface === 'yüzler');
    expect(hypYuzler).toBeDefined();
    expect(hypYuzler?.ambiguous).toBe(true);
    expect(hypYuzler?.possibleBaseConceptIds).toEqual(['c-homonym-a', 'c-homonym-b']);

    // Dotted vs dotless I/İ strict harmony:
    // 'Isıda' (lower -> 'ısıda') matches 'ısı' + '-da' (back harmony)
    expect(out.morphologyHypotheses.some((h) => h.surface === 'Isıda')).toBe(true);
    // 'İside' (lower -> 'iside') does NOT fold to 'ısı'
    expect(out.morphologyHypotheses.some((h) => h.surface === 'İside')).toBe(false);

    // Harmony/assimilation mismatches rejected:
    // 'bağler' (back stem 'bağ' + front '-ler') rejected
    expect(out.morphologyHypotheses.some((h) => h.surface === 'bağler')).toBe(false);
    // 'hücreta' (voiced-vowel stem 'hücre' + voiceless-back '-ta') rejected
    expect(out.morphologyHypotheses.some((h) => h.surface === 'hücreta')).toBe(false);
    // Unsupported ending 'bağmış' (-mış not in supported nominal rules) rejected without stemming
    expect(out.morphologyHypotheses.some((h) => h.surface === 'periodontal bağmış')).toBe(false);

    // Exact registered 'hücrede' (c-exact-conflict) must remain in exactMatches AND NOT be erased;
    // any morphology hypothesis on 'hücrede' from 'hücre' flags exactRegisteredOverlap=true
    const exactHuc = out.exactMatches.find((m) => m.surface === 'hücrede');
    expect(exactHuc?.resolvedConceptId).toBe('c-exact-conflict');
    const hypHuc = out.morphologyHypotheses.find((h) => h.surface === 'hücrede');
    expect(hypHuc?.exactRegisteredOverlap).toBe(true);
    expect(hypHuc?.exactRegisteredExpressionIds).toContain('e-conflict');
  });
});
