import { describe, expect, it } from 'vitest';
import { matchesQualityFlagQuery } from '@/features/exchange/quality-inspector-copy';

describe('B06B quality flag filter presentation', () => {
  it('accepts the existing diagnostic code and both locale labels', () => {
    expect(matchesQualityFlagQuery('MISSING_TR_EXPRESSION', 'missing_tr')).toBe(true);
    expect(matchesQualityFlagQuery('MISSING_TR_EXPRESSION', 'Türkçe ifade eksik')).toBe(true);
    expect(matchesQualityFlagQuery('MISSING_EN_EXPRESSION', 'İNGİLİZCE')).toBe(true);
    expect(matchesQualityFlagQuery('NO_PREFERRED_EXPRESSION', 'TERCİH EDİLEN')).toBe(true);
    expect(matchesQualityFlagQuery('UNSPECIFIED_ROLE', 'rol belirtilmemiş')).toBe(true);
  });
  it('keeps independent flags distinct and does not treat a scientific surface as a flag', () => {
    expect(matchesQualityFlagQuery('MISSING_EN_EXPRESSION', 'Türkçe')).toBe(false);
    expect(matchesQualityFlagQuery('EMPTY_CONCEPT', 'CD4+')).toBe(false);
    expect(matchesQualityFlagQuery('EMPTY_CONCEPT', '   ')).toBe(true);
  });
});
