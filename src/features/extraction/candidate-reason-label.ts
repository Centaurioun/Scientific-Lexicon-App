import { formatCandidateReason, type CandidateReasonTag } from '@/domain/candidate-evidence';
import type { UiLocale } from '@/features/ui-locale/locale-catalog';

const turkishLabels: Record<CandidateReasonTag, string> = {
  'pos-np': 'Ad öbeği',
  'scientific-symbol': 'Bilimsel simge veya formül',
  'compound-hyphen': 'Kısa çizgili birleşik bilimsel terim',
  'biomedical-of-phrase': 'Edat içeren biyomedikal ifade',
  'eponym-term': 'Kişi adıyla anılan bilimsel terim',
  'acronym-expansion-hypothesis': 'Olası kısaltma açılımı (doğrulanmadı)',
  'dictionary-pack-hint': 'Sözlük paketi önerisi (doğrulanmadı)',
};

export function candidateReasonLabel(tag: CandidateReasonTag, locale: UiLocale) {
  return locale === 'tr' ? turkishLabels[tag] : formatCandidateReason(tag);
}
