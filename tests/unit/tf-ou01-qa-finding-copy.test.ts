import { describe, expect, it } from 'vitest';
import { presentQaFindingRationale } from '@/features/writing-qa/qa-finding-copy';
import type { QaFinding } from '@/domain/writing-qa';

const base: QaFinding = {
  key: 'synthetic', category: 'terminology', kind: 'protected-expression-review',
  severity: 'info', advisoryOnly: true, autoRewriteForbidden: true, side: 'single',
  segmentId: null, section: 'all', sourceSpan: { start: 0, end: 4, surface: 'CD4+' },
  targetSpan: null, missingSpanReason: null, observedSurface: 'CD4+', conceptIds: ['c1'],
  expressionIds: ['e1'], ruleIds: [], phraseIds: [], protectedOverlap: true,
  suggestedForm: null, rationale: 'Protected user-confirmed canonical expression "CD4+" observed; replacement suggestions are disabled for protected spans.',
};
describe('B06B finding rationale presentation', () => {
  it('preserves original protected evidence and guards in both languages', () => {
    const input = Object.freeze(base);
    expect(presentQaFindingRationale('en', input)).toBe(input.rationale);
    expect(presentQaFindingRationale('tr', input)).toContain('"CD4+"');
    expect(presentQaFindingRationale('tr', input)).toContain('değiştirme önerileri devre dışıdır');
    expect(input.suggestedForm).toBeNull();
  });
  it('distinguishes missing registered translation from a missing occurrence', () => {
    const noTranslation: QaFinding = { ...base, category: 'bilingual', kind: 'bilingual-cannot-assess',
      rationale: 'Concept c1 ("CD4+") has no registered "tr" expression in the canonical library; unavailable translation cannot be assessed as an error.' };
    const missing: QaFinding = { ...noTranslation, kind: 'bilingual-missing-target-term',
      rationale: 'Source concept c1 ("CD4+") has no matching registered "tr" form in the paired target segment (review manually; morphological inflection or paraphrase may apply).' };
    expect(presentQaFindingRationale('tr', noTranslation)).toContain('hata olarak değerlendirilemez');
    expect(presentQaFindingRationale('tr', missing)).toContain('hedef bölümde bulunamadı');
  });
  it('does not translate unknown rationale, contradictory evidence, or injected placeholder-like surface text', () => {
    const changed = { ...base, observedSurface: 'p53' };
    expect(presentQaFindingRationale('tr', changed)).toBe(changed.rationale);
    const arbitrary = { ...base, rationale: 'User-authored {surface} p53 İ' };
    expect(presentQaFindingRationale('tr', arbitrary)).toBe(arbitrary.rationale);
    const surface = 'CD4+ {id}';
    const literal = { ...base, observedSurface: surface, rationale: 'Protected user-confirmed canonical expression "' + surface + '" observed; replacement suggestions are disabled for protected spans.' };
    expect(presentQaFindingRationale('tr', literal)).toContain('"CD4+ {id}"');
  });
});

describe('B06B remaining structured rationale variants', () => {
  it('distinguishes protected, incomplete and preferred variant outcomes', () => {
    const finding: QaFinding = { ...base, kind: 'nonpreferred-variant-use',
      rationale: 'Canonical alternative/nonpreferred variant "CD4+" is protected by an active user-confirmed assertion; review manually without automated replacement.' };
    expect(presentQaFindingRationale('tr', finding)).toContain('otomatik değiştirme olmadan');
    const blocked: QaFinding = { ...finding, protectedOverlap: false,
      rationale: 'Canonical alternative variant "CD4+" observed; replacement suggestion is suppressed fail-closed because protected canonical expression coverage is incomplete.' };
    expect(presentQaFindingRationale('tr', blocked)).toContain('kapsamı eksik');
    const preferred: QaFinding = { ...blocked, suggestedForm: 'CD4 receptor',
      rationale: 'Canonical alternative variant "CD4+" observed; unambiguous preferred form in scope is "CD4 receptor".' };
    expect(presentQaFindingRationale('tr', preferred)).toContain('"CD4 receptor"');
    expect(presentQaFindingRationale('tr', { ...preferred, protectedOverlap: true })).toBe(preferred.rationale);
  });
  it('keeps repetition counts and exact quoted surfaces', () => {
    const surface = 'CD4+ {count} "cells"';
    const finding: QaFinding = { ...base, category: 'phrasebank', kind: 'phrase-repetition-advisory',
      observedSurface: surface, rationale: 'Exact phrasebank variant "' + surface + '" repeats 12 times in the analyzed text; consider stylistic variation if appropriate (advisory only).' };
    expect(presentQaFindingRationale('tr', finding)).toContain('"' + surface + '", incelenen metinde 12 kez');
    expect(presentQaFindingRationale('tr', { ...finding, observedSurface: 'p53' })).toBe(finding.rationale);
  });
  it('preserves source/target identity even when concept IDs are sorted', () => {
    const finding: QaFinding = { ...base, category: 'bilingual', kind: 'bilingual-possible-mismatch',
      side: 'pair', segmentId: 's1', conceptIds: ['a-target', 'z-source'],
      targetSpan: { start: 0, end: 3, surface: 'p53' },
      rationale: 'Possible terminology mismatch in paired segment "s1": source concept z-source ("CD4+") is absent on the target side while unpaired target concept a-target ("p53") appears.' };
    expect(presentQaFindingRationale('tr', finding)).toContain('z-source kaynak kavramı ("CD4+")');
    expect(presentQaFindingRationale('tr', finding)).toContain('a-target hedef kavramı ("p53")');
  });
});
