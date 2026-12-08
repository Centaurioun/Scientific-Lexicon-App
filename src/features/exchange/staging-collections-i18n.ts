import type { StagedReconciliationDecisionKind } from '@/domain/staging-collections';
import type { StagingReconciliationClassification } from '@/application/staging-reconciliation';

export type UiLocale = 'en' | 'tr';

export function getClassificationLabel(
  classification: StagingReconciliationClassification,
  locale: UiLocale,
): string {
  const map: Record<StagingReconciliationClassification, { en: string; tr: string }> = {
    'exact-potential-overlap': {
      en: 'Exact potential overlap',
      tr: 'Tam olası örtüşme',
    },
    'imported-less-complete': {
      en: 'Less complete than Lexicon',
      tr: 'Sözlükten daha eksik',
    },
    'imported-more-complete': {
      en: 'More complete (complementary)',
      tr: 'Daha kapsamlı (tamamlayıcı)',
    },
    'conflicting-field-values': {
      en: 'Conflicting field values',
      tr: 'Çakışan alan değerleri',
    },
    'ambiguous-multi-concept-match': {
      en: 'Ambiguous multi-concept match',
      tr: 'Belirsiz çoklu kavram eşleşmesi',
    },
    'possible-homonym': {
      en: 'Possible homonym',
      tr: 'Olası eşadlı (homonim)',
    },
    'potentially-new': {
      en: 'Potentially new',
      tr: 'Potansiyel yeni kavram',
    },
    'invalid-or-incomplete': {
      en: 'Invalid or incomplete',
      tr: 'Geçersiz veya eksik',
    },
  };
  return map[classification][locale];
}

export function getClassificationTagClass(
  classification: StagingReconciliationClassification,
): string {
  switch (classification) {
    case 'exact-potential-overlap':
      return 'tag tag-indigo';
    case 'imported-less-complete':
      return 'tag';
    case 'imported-more-complete':
      return 'tag tag-accent';
    case 'conflicting-field-values':
      return 'tag tag-danger';
    case 'ambiguous-multi-concept-match':
    case 'possible-homonym':
      return 'tag tag-amber';
    case 'potentially-new':
      return 'tag tag-accent';
    case 'invalid-or-incomplete':
      return 'tag tag-danger';
  }
}

export function getDecisionKindLabel(
  kind: StagedReconciliationDecisionKind,
  locale: UiLocale,
): string {
  const map: Record<StagedReconciliationDecisionKind, { en: string; tr: string }> = {
    unresolved: {
      en: 'Unresolved (needs human decision)',
      tr: 'Kararsız (insan kararı gerekli)',
    },
    'keep-existing': {
      en: 'Keep existing canonical concept unchanged',
      tr: 'Mevcut kanonik kavramı değiştirmeden koru',
    },
    'skip-duplicate': {
      en: 'Skip duplicate / redundant row',
      tr: 'Yinelenen / gereksiz satırı atla',
    },
    'prepare-complementary-fields': {
      en: 'Stage complementary fields for promotion review',
      tr: 'Tamamlayıcı alanları aktarım incelemesine hazırla',
    },
    'retain-distinct-concept': {
      en: 'Retain as distinct concept (homonym / protected)',
      tr: 'Ayrı kavram olarak koru (eşadlı / korumalı)',
    },
    'resolve-conflict-keep-existing': {
      en: 'Conflict resolved: keep existing canonical value',
      tr: 'Çakışma çözüldü: mevcut kanonik değeri koru',
    },
    'resolve-conflict-prefer-staged': {
      en: 'Conflict resolved: stage imported value for promotion review',
      tr: 'Çakışma çözüldü: içe aktarılan değeri aktarım için hazırla',
    },
    'defer-conflict': {
      en: 'Defer conflict for further scientific review',
      tr: 'Çakışmayı ileri bilimsel incelemeye ertele',
    },
    'prepare-new-concept': {
      en: 'Stage as potentially new concept for promotion review',
      tr: 'Potansiyel yeni kavram olarak aktarım için hazırla',
    },
    defer: {
      en: 'Defer row for later review',
      tr: 'Satırı daha sonraki incelemeye ertele',
    },
  };
  return map[kind][locale];
}

export const ALL_STAGED_DECISION_KINDS: readonly StagedReconciliationDecisionKind[] = [
  'unresolved',
  'keep-existing',
  'skip-duplicate',
  'prepare-complementary-fields',
  'retain-distinct-concept',
  'resolve-conflict-keep-existing',
  'resolve-conflict-prefer-staged',
  'defer-conflict',
  'prepare-new-concept',
  'defer',
];

export const ALL_RECONCILIATION_CLASSIFICATIONS: readonly StagingReconciliationClassification[] = [
  'exact-potential-overlap',
  'imported-less-complete',
  'imported-more-complete',
  'conflicting-field-values',
  'ambiguous-multi-concept-match',
  'possible-homonym',
  'potentially-new',
  'invalid-or-incomplete',
];

export function formatBytesMiB(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function getReviewFieldLabel(
  fieldKind: string,
  locale: UiLocale,
): string {
  const map: Record<string, { en: string; tr: string }> = {
    'en-expression': { en: 'English (EN)', tr: 'İngilizce (EN)' },
    'tr-expression': { en: 'Turkish (TR)', tr: 'Türkçe (TR)' },
    abbreviation: { en: 'Abbreviation', tr: 'Kısaltma' },
    'subject-field': { en: 'Subject Field', tr: 'Konu Alanı' },
    definition: { en: 'Definition', tr: 'Tanım' },
    relation: { en: 'Relation', tr: 'İlişki' },
    'concept-link': { en: 'Concept Link', tr: 'Kavram Bağlantısı' },
    'concept-creation': { en: 'Concept Creation', tr: 'Kavram Oluşturma' },
    'duplicate-skip': { en: 'Duplicate Skip', tr: 'Yineleme Atlama' },
  };
  return map[fieldKind]?.[locale] ?? fieldKind;
}

export function getHumanDecisionLabel(
  decision: string,
  locale: UiLocale,
): string {
  const map: Record<string, { en: string; tr: string }> = {
    pending: { en: 'Pending', tr: 'Bekliyor' },
    accept: { en: 'Accepted', tr: 'Kabul' },
    edit: { en: 'Edited', tr: 'Düzenlendi' },
    'keep-original': { en: 'Kept Original Working', tr: 'Özgün Çalışma Değeri Korundu' },
    reject: { en: 'Rejected (Excluded)', tr: 'Reddedildi (Hariç Tutuldu)' },
    exclude: { en: 'Excluded (Omit Field)', tr: 'Hariç Tutuldu (Alanı Atla)' },
    defer: { en: 'Deferred', tr: 'Ertelendi' },
  };
  return map[decision]?.[locale] ?? decision;
}

export function getSuitabilityDecisionLabel(
  decision: string,
  locale: UiLocale,
): string {
  const map: Record<string, { en: string; tr: string }> = {
    pending: { en: 'Pending Suitability', tr: 'Uygunluk Bekliyor' },
    'keep-for-lexicon': { en: 'Keep for Lexicon', tr: 'Sözlük İçin Tut' },
    'route-phrasebank': { en: 'Route to Phrasebank', tr: 'İfade Bankasına Yönlendir' },
    'reject-session': { en: 'Reject (Session)', tr: 'Reddet (Oturum)' },
    'resolve-warning': { en: 'Resolve Warning', tr: 'Uyarıyı Çöz' },
    'retain-warning': { en: 'Retain Warning', tr: 'Uyarıyı Koru' },
    defer: { en: 'Defer', tr: 'Ertele' },
  };
  return map[decision]?.[locale] ?? decision;
}

export function getPromotionReadinessLabel(
  readiness: 'ready-create' | 'ready-enrich' | 'skip-duplicate' | 'already-promoted' | 'excluded',
  locale: UiLocale,
): string {
  const map: Record<string, { en: string; tr: string }> = {
    'ready-create': { en: 'Ready: Create Concept', tr: 'Hazır: Yeni Kavram' },
    'ready-enrich': { en: 'Ready: Enrich Existing', tr: 'Hazır: Mevcut Kavrama Ekle' },
    'skip-duplicate': { en: 'Skip Duplicate (No Op)', tr: 'Yineleneni Atla (İşlem Yok)' },
    'already-promoted': { en: 'Already Promoted', tr: 'Zaten Aktarıldı' },
    excluded: { en: 'Excluded from Promotion', tr: 'Aktarımdan Hariç' },
  };
  return map[readiness][locale];
}

export function getPromotionStatusLabel(
  status: string | undefined,
  locale: UiLocale,
): string {
  switch (status) {
    case 'promoted-new':
      return locale === 'tr' ? 'Aktarıldı (Yeni)' : 'Promoted (New)';
    case 'promoted-enriched':
      return locale === 'tr' ? 'Aktarıldı (Eklendi)' : 'Promoted (Enriched)';
    case 'skipped-duplicate':
      return locale === 'tr' ? 'Yinelenen Atlandı' : 'Skipped Duplicate';
    default:
      return locale === 'tr' ? 'Henüz Aktarılmadı' : 'Not Promoted';
  }
}

