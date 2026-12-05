import { describe, expect, it } from 'vitest';
import type { SemanticConceptSuggestion } from '@/application/semantic-similarity';
import { presentRetrievalExplanation, presentRetrievalRejection } from '@/features/ui-locale/retrieval-copy';

const hit: SemanticConceptSuggestion = {
  conceptId: 'synthetic', preferredLabel: 'CD4+', domain: 'Immunology',
  matchedSurface: 'CD4+ {rank}', matchedField: 'alias', similarity: 0.8,
  sourceKind: 'lexical-trigram-advisory', category: 'variant-or-synonym',
  recommendedRelationType: 'related', exactMatchTier: 'none', exactCaseMatched: false,
  lexicalScore: 0.8, lexicalRank: 1, denseCosine: null, denseRank: null, rrfScore: 0.0164,
  fusedRank: 1, advisoryStatusLabel: 'Deterministic lexical trigram advisory',
  explanation: 'Deterministic lexical trigram advisory: lexical score 0.800 with "CD4+ {rank}" [matched via alias] (Immunology) — deterministic advisory only.',
};
describe('B06B retrieval presentation', () => {
  it('retains exact matched text and scores, without rewriting arbitrary diagnostics', () => {
    expect(presentRetrievalExplanation('en', hit)).toBe(hit.explanation);
    expect(presentRetrievalExplanation('tr', hit)).toContain('"CD4+ {rank}" ile sözcüksel skor 0.800');
    expect(presentRetrievalExplanation('tr', hit)).toContain('Immunology');
    const unknown = { ...hit, explanation: 'Unrecognized evidence CD4+ {rank}' };
    expect(presentRetrievalExplanation('tr', unknown)).toBe(unknown.explanation);
  });
  it('preserves actual dense rank and lexical absence', () => {
    const dense: SemanticConceptSuggestion = { ...hit, sourceKind: 'local-embeddinggemma2-hybrid-rrf',
      denseCosine: 0.92, lexicalScore: null, fusedRank: 2,
      explanation: 'Local EmbeddingGemma 2 (webgpu) RRF rank #2: dense cosine 0.920, lexical n/a with "CD4+ {rank}" [matched via alias] (Immunology) — similarity advisory only.' };
    expect(presentRetrievalExplanation('tr', dense)).toContain('RRF sırası #2');
    expect(presentRetrievalExplanation('tr', dense)).toContain('semantik kosinüs 0.920, sözcüksel skor yok');
  });
  it('does not expose raw exception values or paths', () => {
    expect(presentRetrievalRejection('tr', 'Document scope libraryGeneration "private-a" does not match active snapshot generation "private-b".')).toBe('Belge indeksi farklı bir sözlük nesline ait.');
    for (const locale of ['en', 'tr'] as const) expect(presentRetrievalRejection(locale, 'Unexpected /private/path')).not.toContain('/private/path');
  });
});
