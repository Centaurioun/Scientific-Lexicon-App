'use client';

import type {
  SharedReviewInboxCounts,
  SharedReviewInboxFilter,
} from '@/application/review-inbox';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type ReviewFieldKind,
} from '@/domain/shared-terminology-review';

const FILTER_FIELD_LABELS: Record<ReviewFieldKind, { en: string; tr: string }> = {
  'en-expression': { en: 'English (EN)', tr: 'İngilizce (EN)' },
  'tr-expression': { en: 'Turkish (TR)', tr: 'Türkçe (TR)' },
  abbreviation: { en: 'Abbreviation', tr: 'Kısaltma' },
  'subject-field': { en: 'Subject Field', tr: 'Konu Alanı' },
  definition: { en: 'Definition', tr: 'Tanım' },
  relation: { en: 'Relation', tr: 'İlişki' },
  'concept-link': { en: 'Concept Link', tr: 'Kavram Bağlantısı' },
};

export interface SavedReviewInboxFiltersViewProps {
  readonly locale: 'en' | 'tr';
  readonly counts: SharedReviewInboxCounts;
  readonly inboxFilter: SharedReviewInboxFilter;
  readonly onUpdateFilter: (
    patch: Partial<SharedReviewInboxFilter>,
    resetPage: boolean,
  ) => void;
}

export function SavedReviewInboxFiltersView({
  locale,
  counts,
  inboxFilter,
  onUpdateFilter,
}: SavedReviewInboxFiltersViewProps) {
  return (
    <>
      <div className="metrics-strip" data-testid="shared-review-inbox-counts">
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'Hazır' : 'Ready'}</span>
          <strong>{counts.ready}</strong>
        </div>
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'Sırada/İşleniyor' : 'Queued/Running'}</span>
          <strong>{counts.queuedOrRunning}</strong>
        </div>
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'İnsan Onayı Bekliyor' : 'Awaiting Human'}</span>
          <strong>{counts.awaitingHuman}</strong>
        </div>
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'AI Tamamlandı' : 'AI Completed'}</span>
          <strong>{counts.completed}</strong>
        </div>
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'Başarısız/Kısmi' : 'Failed/Partial'}</span>
          <strong>{counts.failedOrPartial}</strong>
        </div>
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'Belirsiz/İptal' : 'Unknown/Cancelled'}</span>
          <strong>{counts.unknownOrCancelled}</strong>
        </div>
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'Eski/Güncel Değil' : 'Outdated'}</span>
          <strong>{counts.outdated}</strong>
        </div>
        <div className="metric-chip">
          <span>{locale === 'tr' ? 'Kanonik Kaydedildi' : 'Committed'}</span>
          <strong>{counts.committed}</strong>
        </div>
      </div>

      {/* Orthogonal Inbox Filters */}
      <div className="toolbar" style={{ flexWrap: 'wrap', gap: '0.5rem', alignItems: 'flex-end' }}>
        <div className="field">
          <label htmlFor="inbox-source-filter">{locale === 'tr' ? 'Kaynak' : 'Source'}</label>
          <select
            id="inbox-source-filter"
            data-testid="inbox-source-filter"
            className="select"
            value={inboxFilter.sourceKind ?? 'all'}
            onChange={(e) =>
              onUpdateFilter(
                { sourceKind: e.target.value as SharedReviewInboxFilter['sourceKind'] },
                true,
              )
            }
          >
            <option value="all">{locale === 'tr' ? 'Tümü (Sözlük + Keşfet)' : 'All Sources (Lexicon + Discover)'}</option>
            <option value="saved-lexicon">{locale === 'tr' ? 'Kayıtlı Sözlük' : 'Saved Lexicon'}</option>
            <option value="discover-run">{locale === 'tr' ? 'Keşfet (Discover)' : 'Discover Run'}</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="inbox-bucket-filter">{locale === 'tr' ? 'Durum' : 'Queue / Status'}</label>
          <select
            id="inbox-bucket-filter"
            data-testid="inbox-bucket-filter"
            className="select"
            value={inboxFilter.queueBucket ?? 'all'}
            onChange={(e) =>
              onUpdateFilter(
                { queueBucket: e.target.value as SharedReviewInboxFilter['queueBucket'] },
                true,
              )
            }
          >
            <option value="all">{locale === 'tr' ? 'Tüm Durumlar' : 'All Statuses'}</option>
            <option value="ready">{locale === 'tr' ? 'AI İçin Hazır' : 'Ready for AI'}</option>
            <option value="queued-running">{locale === 'tr' ? 'Sırada / İşleniyor' : 'Queued / Running'}</option>
            <option value="awaiting-human">{locale === 'tr' ? 'İnsan İncelemesi Bekliyor' : 'Awaiting Human'}</option>
            <option value="completed">{locale === 'tr' ? 'AI Tamamlandı' : 'Completed'}</option>
            <option value="failed-partial">{locale === 'tr' ? 'Başarısız / Kısmi' : 'Failed / Partial'}</option>
            <option value="unknown-cancelled">{locale === 'tr' ? 'Belirsiz / İptal' : 'Unknown / Cancelled'}</option>
            <option value="outdated">{locale === 'tr' ? 'Güncel Değil (Outdated)' : 'Outdated'}</option>
            <option value="result-not-retained">
              {locale === 'tr' ? 'Sonuç Saklanmadı (Yalnızca Makbuz)' : 'Result Not Retained (Receipt Only)'}
            </option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="inbox-missing-filter">{locale === 'tr' ? 'Eksik Alan' : 'Missing Field'}</label>
          <select
            id="inbox-missing-filter"
            data-testid="inbox-missing-filter"
            className="select"
            value={inboxFilter.missingField ?? 'all'}
            onChange={(e) =>
              onUpdateFilter(
                { missingField: e.target.value as SharedReviewInboxFilter['missingField'] },
                true,
              )
            }
          >
            <option value="all">{locale === 'tr' ? 'Tümü' : 'Any'}</option>
            <option value="any-missing">{locale === 'tr' ? 'Herhangi bir eksik alan' : 'Any missing field'}</option>
            {STANDARD_ENRICHMENT_FIELD_KINDS.map((fk) => (
              <option key={fk} value={fk}>
                {FILTER_FIELD_LABELS[fk][locale]}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="inbox-flag-filter">{locale === 'tr' ? 'Uygunluk Uyarısı' : 'Suitability Flags'}</label>
          <select
            id="inbox-flag-filter"
            className="select"
            value={inboxFilter.flagFilter ?? 'all'}
            onChange={(e) =>
              onUpdateFilter(
                { flagFilter: e.target.value as SharedReviewInboxFilter['flagFilter'] },
                true,
              )
            }
          >
            <option value="all">{locale === 'tr' ? 'Tümü' : 'All'}</option>
            <option value="flagged-only">{locale === 'tr' ? 'Yalnızca Uyarı İşaretliler' : 'Flagged Only'}</option>
            <option value="unresolved-flags">{locale === 'tr' ? 'Çözülmemiş Uyarılar' : 'Unresolved Flags'}</option>
          </select>
        </div>

        <div className="field field-grow">
          <label htmlFor="inbox-search-query">{locale === 'tr' ? 'Gelen Kutusunda Ara' : 'Filter Inbox'}</label>
          <input
            id="inbox-search-query"
            type="search"
            className="input"
            value={inboxFilter.query ?? ''}
            onChange={(e) => onUpdateFilter({ query: e.target.value }, true)}
            placeholder={locale === 'tr' ? 'Terim veya kimlik...' : 'Term surface or ID...'}
          />
        </div>
      </div>

      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.6rem' }}>
        <label className="row-inline small" style={{ gap: '0.25rem' }}>
          <input
            type="checkbox"
            checked={Boolean(inboxFilter.onlyConflicts)}
            onChange={(e) => onUpdateFilter({ onlyConflicts: e.target.checked }, false)}
          />
          {locale === 'tr' ? `Çakışma/Korunan (${counts.conflicts})` : `Conflicts/Protected (${counts.conflicts})`}
        </label>
        <label className="row-inline small" style={{ gap: '0.25rem' }}>
          <input
            type="checkbox"
            checked={Boolean(inboxFilter.onlyPartialCoverage)}
            onChange={(e) =>
              onUpdateFilter({ onlyPartialCoverage: e.target.checked }, false)
            }
          />
          {locale === 'tr' ? `Eksik Kapsam (${counts.partialCoverage})` : `Partial Coverage (${counts.partialCoverage})`}
        </label>
        <label className="row-inline small" style={{ gap: '0.25rem' }}>
          <input
            type="checkbox"
            checked={Boolean(inboxFilter.onlyUnappliedApproved)}
            onChange={(e) =>
              onUpdateFilter({ onlyUnappliedApproved: e.target.checked }, false)
            }
          />
          {locale === 'tr' ? `Onaylı Uygulanmamış (${counts.unappliedApproved})` : `Approved Unapplied (${counts.unappliedApproved})`}
        </label>
      </div>
    </>
  );
}
