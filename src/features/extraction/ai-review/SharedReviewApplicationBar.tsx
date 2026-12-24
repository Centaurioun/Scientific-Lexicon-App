'use client';

import type { SharedReviewCanonicalApplicationPlan } from '@/application/shared-terminology-review';
import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import { translate, type UiLocale } from '@/features/ui-locale/locale-catalog';
import { SHARED_REVIEW_FIELD_KIND_LABELS } from './SharedReviewTargetTable';

export interface SharedReviewApplicationBarProps {
  readonly sharedApplicationPlan: SharedReviewCanonicalApplicationPlan;
  readonly showDiffPreview: boolean;
  readonly locale: UiLocale;
  readonly onToggleDiffPreview: () => void;
  readonly onApplySharedDecisions: (commitMode: 'stage-cart' | 'propose-batches') => void;
}

export function SharedReviewApplicationBar({
  sharedApplicationPlan,
  showDiffPreview,
  locale,
  onToggleDiffPreview,
  onApplySharedDecisions,
}: SharedReviewApplicationBarProps) {
  const sharedPreviewRows = sharedApplicationPlan.previewRows;

  return (
    <div
      data-testid="shared-review-apply-bar"
      className="stack-xs"
      style={{
        padding: '0.7rem 0.85rem',
        backgroundColor: 'var(--d-primary-soft)',
        border: '1px solid #bfd6c8',
        borderRadius: '6px',
      }}
    >
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.5rem',
        }}
      >
        <div className="small">
          <strong>
            {locale === 'tr'
              ? 'Seçici Alan Uygulama Özeti:'
              : 'Selective Field Application Summary:'}
          </strong>{' '}
          {sharedPreviewRows.length}{' '}
          {locale === 'tr' ? 'kabul edilen alan' : 'accepted field proposal(s)'} &middot;{' '}
          {sharedApplicationPlan.phrasebankItems.length}{' '}
          {locale === 'tr' ? 'İfade Bankası yönlendirmesi' : 'Phrasebank route(s)'} &middot;{' '}
          {sharedApplicationPlan.rejectedTargetIds.length}{' '}
          {locale === 'tr' ? 'oturum reddi' : 'session rejection(s)'}
        </div>
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="shared-review-toggle-diff-btn"
            onClick={onToggleDiffPreview}
          >
            {showDiffPreview
              ? locale === 'tr'
                ? 'Alan Fark Önizlemesini Gizle'
                : 'Hide Before/After Diff Preview'
              : locale === 'tr'
                ? `Alan Fark Önizlemesi (${sharedPreviewRows.length})`
                : `Before/After Field Diff Preview (${sharedPreviewRows.length})`}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            data-testid="shared-review-stage-decisions-btn"
            onClick={() => onApplySharedDecisions('stage-cart')}
          >
            {locale === 'tr' ? 'Kabul Edilenleri Sepete Ekle' : 'Stage Accepted in Cart'}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="shared-review-apply-decisions-btn"
            onClick={() => onApplySharedDecisions('propose-batches')}
          >
            {locale === 'tr'
              ? `Kabul Edilen Alan Kararlarını İncele ve Uygula (${sharedPreviewRows.length})`
              : `Review & Apply Accepted Field Decisions (${sharedPreviewRows.length})`}
          </button>
        </div>
      </div>

      {showDiffPreview && (
        <div
          data-testid="shared-review-diff-preview"
          style={{
            marginTop: '0.45rem',
            padding: '0.55rem',
            backgroundColor: '#ffffff',
            border: '1px solid var(--d-border)',
            borderRadius: '4px',
            maxHeight: '220px',
            overflowY: 'auto',
            fontSize: '0.76rem',
          }}
        >
          {sharedApplicationPlan.skippedUnattachedProposals.length > 0 && (
            <div
              className="banner banner-info"
              data-testid="shared-review-skipped-unattached-notice"
              style={{ marginBottom: '0.45rem', fontSize: '0.75rem' }}
            >
              {locale === 'tr'
                ? `${sharedApplicationPlan.skippedUnattachedProposals.length} ikincil alan önerisi, karşılık gelen birincil ifade veya kavram bağlantısı kabul edilmediği için atlandı (onaysız kavram oluşturulmaz).`
                : `${sharedApplicationPlan.skippedUnattachedProposals.length} secondary field proposal(s) skipped because no primary expression or concept link was accepted for their target (no unapproved concept created).`}
            </div>
          )}
          {sharedPreviewRows.length === 0 ? (
            <span className="muted">
              {locale === 'tr'
                ? 'Henüz kabul edilmiş veya düzenlenmiş alan önerisi yok.'
                : 'No accepted or edited field proposals yet.'}
            </span>
          ) : (
            <DataTable
              caption={translate(locale, 'tableCaption.extractionSharedReviewPreview')}
              className=""
              style={{ width: '100%', borderCollapse: 'collapse' }}
            >
              <thead>
                <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--d-border)' }}>
                  <DataTableHeaderCell style={{ padding: '0.25rem 0.4rem' }}>Target</DataTableHeaderCell>
                  <DataTableHeaderCell style={{ padding: '0.25rem 0.4rem' }}>Field</DataTableHeaderCell>
                  <DataTableHeaderCell style={{ padding: '0.25rem 0.4rem' }}>Before</DataTableHeaderCell>
                  <DataTableHeaderCell style={{ padding: '0.25rem 0.4rem' }}>After</DataTableHeaderCell>
                  <DataTableHeaderCell style={{ padding: '0.25rem 0.4rem' }}>Operation</DataTableHeaderCell>
                </tr>
              </thead>
              <tbody>
                {sharedPreviewRows.map((row, idx) => (
                  <tr
                    key={`${row.targetId}:${row.proposalId}:${idx}`}
                    style={{ borderBottom: '1px solid #f1f5f9' }}
                  >
                    <td style={{ padding: '0.25rem 0.4rem' }}>
                      <strong>{row.displaySurface}</strong>
                    </td>
                    <td style={{ padding: '0.25rem 0.4rem' }}>
                      {SHARED_REVIEW_FIELD_KIND_LABELS[row.fieldKind].en}
                    </td>
                    <td style={{ padding: '0.25rem 0.4rem' }} className="muted">
                      {row.beforeValue ?? '∅'}
                    </td>
                    <td style={{ padding: '0.25rem 0.4rem' }}>
                      <strong>{row.afterValue}</strong>
                    </td>
                    <td style={{ padding: '0.25rem 0.4rem' }}>
                      <span className="tag tag-green">{row.operationSummary}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          )}
        </div>
      )}
    </div>
  );
}
