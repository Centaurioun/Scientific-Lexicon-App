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

describe('Slice 27 residual scientific rationale', () => {
  it('preserves literal variant lists and validates concept identity', () => {
    const finding: QaFinding = { ...base, kind: 'inconsistent-concept-variants',
      rationale: 'Concept c1 appears under 2 distinct surfaces in the same text ("CD4+", "CD4 receptor {count}").' };
    const result = presentQaFindingRationale('tr', finding);
    expect(result).toContain('2 farklı biçim');
    expect(result).toContain('"CD4+", "CD4 receptor {count}"');
    expect(presentQaFindingRationale('tr', { ...finding, conceptIds: ['c2'] })).toBe(finding.rationale);
  });
  it('checks the actual abbreviation offset and retains the full form', () => {
    const finding: QaFinding = { ...base, kind: 'abbreviation-used-before-expansion',
      rationale: 'Abbreviation/acronym "CD4+" (offset 0) appears before the first occurrence of its preferred full form "CD4 receptor" (offset 18) in the same document.' };
    expect(presentQaFindingRationale('tr', finding)).toContain('18');
    expect(presentQaFindingRationale('tr', finding)).toContain('ilk geçişinden önce');
    expect(presentQaFindingRationale('tr', { ...finding, sourceSpan: { start: 1, end: 5, surface: 'CD4+' } })).toBe(finding.rationale);
  });
  it('preserves user editorial rationale and profile name as literal values', () => {
    const finding: QaFinding = { ...base, kind: 'editorial-preferred-form', category: 'editorial',
      protectedOverlap: false, ruleIds: ['r1'], suggestedForm: 'CD4 receptor',
      rationale: 'Editorial profile "Clinical {kind}" (preferred-form): User note p53 {suggestion}. Advisory preference: "CD4 receptor".' };
    const result = presentQaFindingRationale('tr', finding);
    expect(result).toContain('Clinical {kind}');
    expect(result).toContain('User note p53 {suggestion}.');
    expect(result).toContain('CD4 receptor');
    expect(result).toContain('Önerilen tercih');
    expect(presentQaFindingRationale('tr', { ...finding, protectedOverlap: true })).toBe(finding.rationale);
  });
  it('retains the source and target identity in advisory morphology', () => {
    const finding: QaFinding = { ...base, category: 'bilingual', kind: 'bilingual-possible-inflected-target', side: 'pair',
      segmentId: 's1', observedSurface: 'CD4+ ↔ CD4+lar', targetSpan: { start: 0, end: 7, surface: 'CD4+lar' },
      rationale: 'Source concept c1 ("CD4+") aligns with inflected target surface "CD4+lar" via read-only advisory morphology (Conservative advisory suffix hypothesis: "CD4+lar" aligns with registered base CD4+).' };
    expect(presentQaFindingRationale('tr', finding)).toContain('salt okunur');
    expect(presentQaFindingRationale('tr', finding)).toContain('CD4+lar');
    expect(presentQaFindingRationale('tr', { ...finding, targetSpan: null })).toBe(finding.rationale);
  });
});

describe('Slice 27 morphology producer identity', () => {
  it('recognizes the actual ambiguous-homonym producer kind for English morphology', () => {
    const finding: QaFinding = { ...base, kind: 'ambiguous-homonym', observedSurface: 'Cells',
      conceptIds: ['c1', 'c2'], rationale: 'Advisory English inflection/capitalization hypothesis "Cells" maps to multiple concepts (c1, c2); manual disambiguation required.' };
    expect(presentQaFindingRationale('tr', finding)).toContain('hipotezi');
    expect(presentQaFindingRationale('tr', finding)).toContain('c1, c2');
  });
});

describe('Regional-English bilingual coverage warning localization', () => {
  it('localizes target, source, and shared regional-English bilingual-cannot-assess rationales into Turkish', () => {
    const targetMissing: QaFinding = {
      ...base,
      category: 'bilingual',
      kind: 'bilingual-cannot-assess',
      observedSurface: 'hemoglobin',
      conceptIds: ['c-hb'],
      rationale:
        'Concept c-hb ("hemoglobin") has no registered strict "en" expression in the canonical library; regional English forms (en-GB) exist on this concept but are excluded by strict "en" matching (coverage warning; manual review required).',
    };
    const sourceMissing: QaFinding = {
      ...targetMissing,
      side: 'target',
      rationale:
        'Concept c-hb ("hemoglobin") has no registered strict "en" source expression in the canonical library; regional English forms (en-GB, en-US) exist on this concept but are excluded by strict "en" matching (coverage warning; manual review required).',
    };
    const sharedMissing: QaFinding = {
      ...targetMissing,
      observedSurface: 'HbA1c',
      rationale:
        'Shared scientific symbol "HbA1c" (concept c-hb) was not matched verbatim on the target side; manual review required (no strict "en" target expression registered; regional English forms (en-US) exist on this concept but are excluded by strict "en" matching).',
    };

    expect(presentQaFindingRationale('en', targetMissing)).toBe(targetMissing.rationale);
    expect(presentQaFindingRationale('tr', targetMissing)).toContain('bölgesel İngilizce biçimler (en-GB)');
    expect(presentQaFindingRationale('tr', targetMissing)).toContain('kapsam uyarısı');

    expect(presentQaFindingRationale('tr', sourceMissing)).toContain('kayıtlı katı "en" kaynak ifadesi yok');
    expect(presentQaFindingRationale('tr', sourceMissing)).toContain('en-GB, en-US');

    expect(presentQaFindingRationale('tr', sharedMissing)).toContain('Ortak bilimsel simge "HbA1c"');
    expect(presentQaFindingRationale('tr', sharedMissing)).toContain('en-US');

    // Negative guard: mismatched concept ID preserves raw rationale unchanged
    expect(presentQaFindingRationale('tr', { ...targetMissing, conceptIds: ['other'] })).toBe(
      targetMissing.rationale,
    );
  });
});
