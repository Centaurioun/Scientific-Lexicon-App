import { describe, expect, it } from 'vitest';
import { presentAiContextSummary, presentAiPartialCoverageWarning } from '@/features/extraction/ai-scope-copy';
import { presentPhrasebankFocusDetail } from '@/features/phrasebank/phrasebank-copy';
import type { DiscoverAiLexiconContextRetrievalSummary } from '@/application/discover-ai-review';

const base: DiscoverAiLexiconContextRetrievalSummary = {
  mode: 'exact-and-lexical-only', totalEligibleActiveConcepts: 12, attachedConceptCount: 3,
  directMatchedConceptCount: 1, exactSurfaceMatchedConceptCount: 2, denseIndexedConceptCount: 0,
  denseMissingConceptCount: 12, queryVectorsUsedCount: 0, unprocessedOrOmittedConceptCount: 9, fallbackReason: null,
};

describe('B06B integrated residual presentation', () => {
  it('preserves exact context counts and differentiates lexical retrieval from hybrid retrieval', () => {
    const lexical = presentAiContextSummary('tr', base, 1, 2);
    expect(lexical).toContain('3/12');
    expect(lexical).toContain('9');
    expect(lexical).toContain('sözcüksel');
    expect(lexical).not.toContain('RRF');
    const hybrid = presentAiContextSummary('tr', { ...base, mode: 'hybrid-rrf', denseIndexedConceptCount: 7, queryVectorsUsedCount: 2 }, 1, 2);
    expect(hybrid).toContain('RRF (k=60)');
    expect(hybrid).toContain('7');
    expect(hybrid).toContain('2 sorgu vektörü');
  });
  it('does not expose arbitrary context fallback exception details', () => {
    const fallback = presentAiContextSummary('tr', { ...base, fallbackReason: 'SYNTH_PRIVATE_PATH' }, 1, 2);
    expect(fallback).not.toContain('SYNTH_PRIVATE_PATH');
    expect(fallback).toContain('sözcüksel');
    const stale = presentAiContextSummary('tr', { ...base, fallbackReason: 'Document scope generation "old" does not match active generation "new"; using exact/lexical retrieval.' }, 1, 2);
    expect(stale).toContain('nesli');
  });
  it('localizes only the recognized partial-coverage warning without altering the underlying counts', () => {
    const text = 'Partial review coverage: 3 of 7 candidate groups were reviewed (1 pending, 2 failed, 1 cancelled).';
    expect(presentAiPartialCoverageWarning('en', text)).toBe(text);
    const tr = presentAiPartialCoverageWarning('tr', text);
    expect(tr).toContain('7');
    expect(tr).toContain('3');
    expect(tr).toContain('2 başarısız');
    expect(presentAiPartialCoverageWarning('tr', 'p53 P53')).toBe('p53 P53');
  });
  it('renders focus metadata by current locale without translating a literal replacement', () => {
    const detail = { kind: 'rule', ruleKind: 'preferred-form', scope: 'methods', replacement: 'p53 {scope} $&' } as const;
    const tr = presentPhrasebankFocusDetail('tr', detail);
    expect(tr).toContain('Yöntem');
    expect(tr).toContain('p53 {scope} $&');
    const phrase = { kind: 'phrase', section: 'methods', rhetoricalFunction: 'methods-procedure', register: 'formal-academic' } as const;
    expect(presentPhrasebankFocusDetail('tr', phrase)).toContain('Yöntem');
    expect(presentPhrasebankFocusDetail('en', phrase)).toContain('Methods');
  });
});
