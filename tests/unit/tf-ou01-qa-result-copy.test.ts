import { describe, expect, it } from 'vitest';
import { presentQaEngineCopy, presentQaConflictReason } from '@/features/writing-qa/qa-result-copy';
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

describe('Slice 27 coverage, limits and export notices', () => {
  it('retains protected guard count and fail-closed behavior', () => {
    const text = 'Active user-confirmed protected expressions (12,001) exceed bounded protected-guard budget (12,000); replacement suggestions are suppressed fail-closed.';
    const result = presentQaEngineCopy('tr', text);
    expect(result).toContain('12,001');
    expect(result).toContain('12,000');
    expect(result).toContain('değiştirme önerileri');
    expect(presentQaEngineCopy('en', text)).toBe(text);
  });
  it('retains profile names, counts and coverage status', () => {
    const text = 'Profile "Clinical {status} p53": applied 3 scoped literal rule(s), skipped 2 out-of-scope rule(s), 1 conflict(s) surfaced (protected guard: incomplete).';
    const result = presentQaEngineCopy('tr', text);
    expect(result).toContain('Clinical {status} p53');
    expect(result).toContain('3');
    expect(result).toContain('eksik');
  });
  it('does not confuse export offer with successful disk persistence', () => {
    const text = 'Advisory QA report "sample-{bytes}-$&.json" offered for download (1,024 bytes, matched substrings & findings included — full source omitted).';
    const result = presentQaEngineCopy('tr', text);
    expect(result).toContain('sample-{bytes}-$&.json');
    expect(result).toContain('1,024');
    expect(result).toContain('indirmeye sunuldu');
    expect(result).toContain('tam kaynak');
  });
});

describe('Slice 27 editorial conflict evidence', () => {
  it('localizes recognized conflicts while retaining rule identity and literal values', () => {
    const conflict = { ruleIdA: 'a', ruleIdB: 'z', pattern: 'p53',
      reason: 'Active preferred-form rules "z" (→ "P53") and "a" (→ "p53 {kind}") specify conflicting replacements for "p53" in overlapping scope (all / methods).' };
    const tr = presentQaConflictReason('tr', conflict);
    expect(tr).toContain('çelişen');
    for (const value of ['"z"', '"a"', 'P53', 'p53 {kind}', 'all / methods']) expect(tr).toContain(value);
    expect(presentQaConflictReason('en', conflict)).toBe(conflict.reason);
    expect(presentQaConflictReason('tr', { ...conflict, ruleIdB: 'other' })).toBe(conflict.reason);
  });
});
