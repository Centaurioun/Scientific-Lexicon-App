import { describe, expect, it } from 'vitest';
import { formatRecoveryNotice, recoveryResultNotice, recoveryValidationNotice, recoveryPreparationNotice } from '@/features/exchange/recovery-copy';
import { translate, type UiLocale } from '@/features/ui-locale/locale-catalog';
const render = (locale: UiLocale, notice: ReturnType<typeof recoveryResultNotice>) =>
  formatRecoveryNotice(key => translate(locale, key), notice);
describe('recovery notices', () => {
  it('keeps stale and unavailable distinct without exposing unknown diagnostic strings', () => {
    for (const locale of ['en', 'tr'] as const) {
      const a = render(locale, recoveryResultNotice({ status: 'stale', reason: 'SYNTH_PRIVATE_TOKEN' }));
      const b = render(locale, recoveryResultNotice({ status: 'unavailable', reason: 'SYNTH_PRIVATE_TOKEN' }));
      expect(a).not.toBe(b);
      expect(a + b).not.toContain('SYNTH_PRIVATE_TOKEN');
    }
  });
  it('localizes known parser errors without copying parser input', () => {
    const n = recoveryValidationNotice(new Error('Backup file is not valid JSON: SYNTH_PRIVATE_INPUT.'), 'backup');
    expect(render('en', n)).toContain('not valid JSON');
    expect(render('tr', n)).toContain('geçerli JSON değil');
    expect(render('en', n) + render('tr', n)).not.toContain('SYNTH_PRIVATE_INPUT');
    expect(render('en', recoveryValidationNotice(new Error('Workspace bundle is not valid JSON.'), 'bundle'))).toContain('not valid JSON');
  });
  it('preserves guidance for stale backup preparation', () => {
    const n = recoveryPreparationNotice(new Error('Library changed while preparing the recovery backup. Review the latest state and try again.'));
    expect(render('en', n)).toContain('changed');
    expect(render('tr', n)).toContain('değişti');
  });
  it('preserves filenames and digest with single-pass interpolation', () => {
    const filename = 'synthetic-{revision}-$&.json', digest = 'a'.repeat(64);
    const n = { key: 'recovery.currentOffered' as const, params: { filename, revision: 7, digest } };
    for (const locale of ['en', 'tr'] as const) {
      expect(render(locale, n)).toContain(filename);
      expect(render(locale, n)).toContain(digest);
      expect(render(locale, n)).toContain('7');
    }
  });
});
