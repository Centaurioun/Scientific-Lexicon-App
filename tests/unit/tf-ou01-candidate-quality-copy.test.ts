import { describe, expect, it } from 'vitest';
import { assessScientificCandidateQuality } from '@/application/candidate-quality';
import { presentCandidateSignal } from '@/features/extraction/candidate-quality-copy';

describe('B06B candidate quality presentation', () => {
  it('preserves exact scientific surfaces and numeric evidence', () => {
    const result = assessScientificCandidateQuality({
      surface: 'CD4+', normalizedSurface: 'CD4+', frequency: 3, state: 'new-candidate',
      containingLongerTermSurface: 'CD4+ {count} cells',
    });
    const nested = result.signals.find(s => s.code === 'nested-inside-longer-term')!;
    const repeated = result.signals.find(s => s.code === 'repeated-document-salience')!;
    expect(presentCandidateSignal('tr', nested, result).label).toContain('CD4+ {count} cells');
    expect(presentCandidateSignal('tr', repeated, result).explanation).toBe('İncelenen belgede 3 kez geçer.');
    expect(presentCandidateSignal('en', nested, result)).toBe(nested);
  });
  it('retains negative study label evidence and the distinction between known and ambiguous', () => {
    const assess = (surface: string, state: 'new-candidate' | 'known-form' | 'ambiguous') =>
      assessScientificCandidateQuality({ surface, normalizedSurface: surface, frequency: 2, state });
    const study = assess('Group A', 'new-candidate');
    expect(presentCandidateSignal('tr', study.signals.find(s => s.code === 'study-local-cohort-label')!, study).explanation).toContain('yeniden kullanılabilir alan terminolojisi değildir');
    for (const [state, label] of [['known-form', 'Etkin sözlük kavramıyla eşleşir'], ['ambiguous', 'Belirsiz sözlük eşleşmesi']] as const) {
      const result = assess('p53', state);
      const link = result.signals.find(s => s.code === 'known-lexicon-link')!;
      expect(presentCandidateSignal('tr', link, result).label).toBe(label);
      const unknown = { ...link, explanation: 'Unrecognized diagnostic p53' };
      expect(presentCandidateSignal('tr', unknown, result)).toBe(unknown);
    }
  });
});
