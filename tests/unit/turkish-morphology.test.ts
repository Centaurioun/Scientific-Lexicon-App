import { describe, expect, it } from 'vitest';
import {
  analyzeTurkishMorphologyAndExact,
  TR_MORPH_RULES,
} from '@/application/turkish-morphology';
import { parseTurkishDocument, tokenizeTurkishDocument } from '@/application/turkish-tokenizer';
import type { LibrarySnapshot } from '@/domain/schema';

const NOW = '2026-12-01T00:00:00.000Z';

function buildMorphSnapshot(): LibrarySnapshot {
  return {
    schemaVersion: 1,
    libraryRevision: 7,
    concepts: [
      { id: 'c-bag', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-p53', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-hucre', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-homonym-a', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-homonym-b', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-isi', revision: 1, createdAt: NOW, updatedAt: NOW },
      { id: 'c-exact-conflict', revision: 1, createdAt: NOW, updatedAt: NOW },
    ],
    expressions: [
      {
        id: 'e-bag',
        conceptId: 'c-bag',
        revision: 1,
        text: 'periodontal bağ',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-p53',
        conceptId: 'c-p53',
        revision: 1,
        text: 'p53',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-hucre',
        conceptId: 'c-hucre',
        revision: 1,
        text: 'kök hücre',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-hom-1',
        conceptId: 'c-homonym-a',
        revision: 1,
        text: 'yüz',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-hom-2',
        conceptId: 'c-homonym-b',
        revision: 1,
        text: 'yüz',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-isi',
        conceptId: 'c-isi',
        revision: 1,
        text: 'ısı',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-conflict',
        conceptId: 'c-exact-conflict',
        revision: 1,
        text: 'hücrede',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'e-hucre-tek',
        conceptId: 'c-hucre',
        revision: 1,
        text: 'hücre',
        language: { kind: 'language', tag: 'tr' },
        role: 'alternative',
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
    assertions: [
      {
        id: 'a-p53',
        expressionId: 'e-p53',
        field: 'text',
        value: 'p53',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: NOW,
      },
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
