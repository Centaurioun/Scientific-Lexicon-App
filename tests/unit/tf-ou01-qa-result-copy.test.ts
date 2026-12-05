import { describe, expect, it } from 'vitest';
import { presentQaEngineCopy } from '@/features/writing-qa/qa-result-copy';
import { WRITING_QA_NO_SCORE_DISCLOSURE } from '@/domain/writing-qa';

describe('B06B deterministic QA result presentation', () => {
  it('localizes known disclosures and numeric coverage without altering their values', () => {
    expect(presentQaEngineCopy('tr', WRITING_QA_NO_SCORE_DISCLOSURE)).toContain('Bilimsel doğruluk');
    const original = 'Scanned 120 canonical expression(s) (5 excluded by cap); 23 exact occurrence(s), 4 protected span(s).';
    expect(presentQaEngineCopy('en', original)).toBe(original);
    expect(presentQaEngineCopy('tr', original)).toBe('120 kanonik ifade tarandı (5 üst sınır nedeniyle dışarıda); 23 tam eşleşme geçişi, 4 korunan metin aralığı.');
  });
  it('preserves unknown or user-owned text, and does not partially rewrite lookalike evidence', () => {
    const original = 'Scanned p53 canonical expression(s) (5 excluded by cap); 23 exact occurrence(s), 4 protected span(s).';
    expect(presentQaEngineCopy('tr', original)).toBe(original);
    expect(presentQaEngineCopy('tr', 'Profile "CD4+ İ"')).toBe('Profile "CD4+ İ"');
    expect(presentQaEngineCopy('tr', 'Check disabled by user. p53')).toBe('Check disabled by user. p53');
  });
});
