'use client';

import type { StagingPromotionPlan } from '@/application/staging-promotion';
import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import { translate } from '@/features/ui-locale/locale-catalog';
import { getReviewFieldLabel } from '../staging-collections-i18n';

export interface StagingPromotionPreviewViewProps {
  readonly locale: 'en' | 'tr';
  readonly previewRows: StagingPromotionPlan['previewRows'];
  readonly excludedRows: StagingPromotionPlan['excludedRows'];
  readonly showExcludedDetails: boolean;
  readonly onToggleExcludedDetails: () => void;
  readonly onNavigateToRow?: (rowId: string) => void;
}

export function StagingPromotionPreviewView({
  locale,
  previewRows,
  excludedRows,
  showExcludedDetails,
  onToggleExcludedDetails,
  onNavigateToRow,
}: StagingPromotionPreviewViewProps) {
  const tr = locale === 'tr';

  return (
    <>
      {previewRows.length > 0 ? (
        <div className="stack-sm">
          <strong className="small">
            {tr
              ? `Önizlenen Kanonik Değişiklikler (${previewRows.length})`
              : `Previewed Canonical Operations (${previewRows.length})`}
          </strong>
          <DataTable
            wrapped
            wrapperStyle={{ maxHeight: '22rem', overflowY: 'auto' }}
            caption={translate(locale, 'tableCaption.stagingPromotionPreview')}
            data-testid="staging-promotion-diff-table"
          >
            <thead>
              <tr>
                <DataTableHeaderCell>{tr ? 'Satır' : 'Row'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'İfade' : 'Surface'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'İşlem' : 'Action'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'Alan' : 'Field'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'Önce (Sözlük)' : 'Before (Lexicon)'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'Sonra (Onaylı Seçim)' : 'After (Human Final)'}</DataTableHeaderCell>
              </tr>
            </thead>
              <tbody>
                {previewRows.slice(0, 120).map((pr, idx) => (
                  <tr key={`${pr.rowId}-${pr.fieldKind}-${idx}`}>
                    <td>
                      {onNavigateToRow ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle"
                          onClick={() => onNavigateToRow(pr.rowId)}
                        >
                          #{pr.rowNumber}
                        </button>
                      ) : (
                        `#${pr.rowNumber}`
                      )}
                    </td>
                    <td style={{ fontWeight: 600 }}>{pr.displaySurface}</td>
                    <td>
                      <span
                        className={
                          pr.actionKind === 'create-new-concept'
                            ? 'tag tag-accent'
                            : pr.actionKind === 'enrich-existing-concept'
                              ? 'tag tag-indigo'
                              : 'tag'
                        }
                      >
                        {pr.actionKind === 'create-new-concept'
                          ? tr
                            ? 'Yeni Kavram'
                            : 'Create Concept'
                          : pr.actionKind === 'enrich-existing-concept'
                            ? tr
                              ? 'Zenginleştir'
                              : 'Enrich'
                            : tr
                              ? 'Atla'
                              : 'Skip'}
                      </span>
                    </td>
                    <td>{getReviewFieldLabel(pr.fieldKind, locale)}</td>
                    <td className="muted">{pr.beforeValue ?? '—'}</td>
                    <td style={{ fontWeight: 600 }}>{pr.afterValue ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
          </DataTable>
          {previewRows.length > 120 && (
            <p className="muted small" style={{ margin: 0 }}>
              {tr
                ? `İlk 120 önizleme satırı gösteriliyor (toplam ${previewRows.length} operasyon).`
                : `Showing first 120 preview rows of ${previewRows.length} total planned field operations.`}
            </p>
          )}
        </div>
      ) : (
        <div className="empty-state" style={{ padding: '1rem' }}>
          <p style={{ margin: 0 }}>
            {tr
              ? 'Aktarıma hazır kanonik değişiklik yok. Yukarıdaki uzlaştırma tablosunda satırları inceleyip "Potansiyel Yeni Kavram" veya "Tamamlayıcı Alanları G05 için Hazırla" kararlarını kaydedin.'
              : 'No canonical changes ready for promotion yet. Review staged rows above and record human decisions such as "Stage as potentially new concept" or "Stage complementary fields".'}
          </p>
        </div>
      )}

      {excludedRows.length > 0 && (
        <div className="stack-xs">
          <button
            type="button"
            className="btn btn-sm"
            data-testid="staging-promotion-toggle-excluded-btn"
            onClick={onToggleExcludedDetails}
          >
            {showExcludedDetails
              ? tr
                ? `Hariç Tutulan Satırları Gizle (${excludedRows.length})`
                : `Hide Excluded Rows (${excludedRows.length})`
              : tr
                ? `Hariç Tutulan Satırları Göster (${excludedRows.length})`
                : `Show Excluded Rows (${excludedRows.length})`}
          </button>
          {showExcludedDetails && (
            <ul
              className="small stack-xs"
              data-testid="staging-promotion-excluded-list"
              style={{ margin: 0, paddingLeft: '1.2rem' }}
            >
              {excludedRows.slice(0, 50).map((ex) => (
                <li key={ex.rowId}>
                  <strong>
                    #{ex.rowNumber} {ex.displaySurface}
                  </strong>
                  : <span className="muted">{ex.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
