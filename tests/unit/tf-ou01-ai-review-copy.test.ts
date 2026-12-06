import { describe, expect, it } from 'vitest';
import { presentDiscoverReviewNotice } from '@/features/extraction/ai-review-copy';
import { presentProviderSetup, presentProviderBilling } from '@/features/ui-locale/ai-connection-copy';

describe('Discover review notice localization', () => {
  it('preserves all distinct coverage counts and omitted versus reviewed status', () => {
    const message = 'Partial review: 17 of 120 candidate groups reviewed (3 failed, 70 pending, 20 cancelled, 10 omitted).';
    expect(presentDiscoverReviewNotice('en', message, 'status')).toBe(message);
    expect(presentDiscoverReviewNotice('tr', message, 'status')).toBe('Kısmi inceleme: 120 aday grubunun 17 tanesi incelendi (3 başarısız, 70 bekleyen, 20 iptal edilen, 10 atlanan).');
    expect(presentDiscoverReviewNotice('tr', '3 group(s) omitted by provider response (not marked reviewed).', 'packet')).toContain('incelenmiş sayılmadı');
  });
  it('keeps packet positions without displaying raw provider errors', () => {
    for (const locale of ['en', 'tr'] as const) {
      const copy = presentDiscoverReviewNotice(locale, 'Packet 2 of 5 failed: /private/path secret-token', 'error');
      expect(copy).toContain('2');
      expect(copy).toContain('5');
      expect(copy).not.toContain('/private/path');
      expect(copy).not.toContain('secret-token');
    }
    expect(presentDiscoverReviewNotice('tr', 'Invalid JSON syntax in AI review response.', 'error')).toContain('JSON');
    expect(presentDiscoverReviewNotice('tr', 'Stale or mismatched packetDigest: secret', 'error')).not.toContain('secret');
  });
  it('localizes offline setup and unknown billing conservatively', () => {
    expect(presentProviderSetup('tr', 'Always available offline without external credentials. Reviews all candidate groups locally; does not interpret free-text instructions.')).toContain('serbest metin talimatlarını yorumlamaz');
    expect(presentProviderBilling('tr', 'unexpected secret')).not.toContain('secret');
  });
});
