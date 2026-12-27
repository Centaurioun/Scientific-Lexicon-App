import type { StagedRowReconciliationResult } from '@/application/staging-reconciliation';
import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import type { StagedCollectionRow } from '@/domain/staging-collections';
import { translate } from '@/features/ui-locale/locale-catalog';
import {
  getClassificationLabel,
  getClassificationTagClass,
  getDecisionKindLabel,
  getPromotionStatusLabel,
  type UiLocale,
} from '../staging-collections-i18n';

export interface StagingCollectionReconciliationTableViewProps {
  readonly locale: UiLocale;
  readonly hasCollectionRows: boolean;
  readonly pageRows: readonly {
    readonly row: StagedCollectionRow;
    readonly result: StagedRowReconciliationResult;
  }[];
  readonly selectedRowId: string | null;
  readonly checkedRowIds: ReadonlySet<string>;
  readonly verifiedPromotedRowIds: ReadonlySet<string> | null;
  readonly safePage: number;
  readonly totalPages: number;
  readonly filteredRowCount: number;
  readonly onToggleRowChecked: (rowId: string) => void;
  readonly onSelectRow: (rowId: string) => void;
  readonly onPrevPage: () => void;
  readonly onNextPage: () => void;
}

export function StagingCollectionReconciliationTableView({
  locale,
  hasCollectionRows,
  pageRows,
  selectedRowId,
  checkedRowIds,
  verifiedPromotedRowIds,
  safePage,
  totalPages,
  filteredRowCount,
  onToggleRowChecked,
  onSelectRow,
  onPrevPage,
  onNextPage,
}: StagingCollectionReconciliationTableViewProps) {
  const tr = locale === 'tr';

  if (pageRows.length === 0) {
    return (
      <div className="empty-state">
        <p style={{ margin: 0 }}>
          {!hasCollectionRows
            ? tr
              ? 'Bu koleksiyona henüz satır eklenmedi. Yukarıdan sınırlı bir CSV/TSV kaynağı önizleyip ekleyin.'
              : 'No rows in this collection yet. Preview and append a bounded CSV/TSV source above.'
            : tr
              ? 'Mevcut filtrelerle eşleşen satır bulunamadı.'
              : 'No staged rows match the active filters.'}
        </p>
      </div>
    );
  }

  return (
    <>
      <DataTable
        wrapped
        caption={translate(locale, 'tableCaption.stagingReconciliation')}
        data-testid="staging-reconciliation-table"
      >
        <thead>
          <tr>
            <DataTableHeaderCell style={{ width: '2.2rem' }}>
              <span className="sr-only">{tr ? 'Seç' : 'Select'}</span>
            </DataTableHeaderCell>
            <DataTableHeaderCell>{tr ? 'Satır / Kaynak' : 'Row / Source'}</DataTableHeaderCell>
            <DataTableHeaderCell>{tr ? 'Çalışma Değerleri' : 'Working Values'}</DataTableHeaderCell>
            <DataTableHeaderCell>{tr ? 'Uzlaştırma Durumu' : 'Reconciliation'}</DataTableHeaderCell>
            <DataTableHeaderCell>{tr ? 'Hazırlık Kararı' : 'Staged Decision'}</DataTableHeaderCell>
          </tr>
        </thead>
          <tbody>
            {pageRows.map(({ row, result }) => {
              const isSelected = row.rowId === selectedRowId;
              const isChecked = checkedRowIds.has(row.rowId);
              const isEdited =
                JSON.stringify(row.originalValues) !==
                JSON.stringify(row.workingValues);
              return (
                <tr
                  key={row.rowId}
                  data-testid={`staging-row-${row.rowNumber}`}
                  className={isSelected ? 'row-selected' : undefined}
                >
                  <td>
                    <input
                      type="checkbox"
                      aria-label={
                        tr
                          ? `Satır #${row.rowNumber} seç`
                          : `Select row #${row.rowNumber}`
                      }
                      checked={isChecked}
                      onChange={() => onToggleRowChecked(row.rowId)}
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm btn-subtle"
                      data-testid={`staging-inspect-row-${row.rowNumber}`}
                      onClick={() => onSelectRow(row.rowId)}
                    >
                      #{row.rowNumber}
                    </button>
                    {row.groupKey && (
                      <div className="muted small" style={{ marginTop: '0.2rem' }}>
                        <code>{row.groupKey}</code>
                      </div>
                    )}
                  </td>
                  <td>
                    <div style={{ fontWeight: 600 }}>
                      {row.workingValues.enExpression || (
                        <span className="muted">—</span>
                      )}
                    </div>
                    {row.workingValues.trExpression && (
                      <div className="small" style={{ color: 'var(--ink-secondary)' }}>
                        TR: {row.workingValues.trExpression}
                      </div>
                    )}
                    <div
                      className="row-inline"
                      style={{ flexWrap: 'wrap', gap: '0.25rem', marginTop: '0.25rem' }}
                    >
                      {row.workingValues.abbreviation && (
                        <span className="tag tag-mono">
                          {row.workingValues.abbreviation}
                        </span>
                      )}
                      {row.workingValues.subjectField && (
                        <span className="tag">{row.workingValues.subjectField}</span>
                      )}
                      {isEdited && (
                        <span className="tag tag-indigo">
                          {tr ? 'Düzenlendi' : 'Edited'}
                        </span>
                      )}
                    </div>
                  </td>
                  <td>
                    <div className="stack-sm" style={{ gap: '0.25rem' }}>
                      <span
                        className={getClassificationTagClass(result.classification)}
                        data-testid={`staging-row-class-${row.rowNumber}`}
                      >
                        {getClassificationLabel(result.classification, locale)}
                      </span>
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.25rem' }}>
                        {result.protectedNotation && (
                          <span className="tag tag-amber">
                            {tr ? 'Korumalı' : 'Protected'}
                          </span>
                        )}
                        {result.inactiveCanonicalTarget && (
                          <span className="tag tag-danger">
                            {tr ? 'Pasif Hedef' : 'Inactive Target'}
                          </span>
                        )}
                        {result.hasIntraCollectionDuplicate && (
                          <span className="tag tag-amber">
                            {tr ? 'İç Yineleme' : 'Intra-Dup'}
                          </span>
                        )}
                        {result.hasConflictingGroup && (
                          <span className="tag tag-danger">
                            {tr ? 'Çakışan Grup' : 'Conflicting Group'}
                          </span>
                        )}
                        {result.hasCrossCollectionOverlap && (
                          <span className="tag tag-indigo">
                            {tr ? 'Çapraz Örtüşme' : 'Cross-Col'}
                          </span>
                        )}
                        {result.hasFormulaWarning && (
                          <span className="tag tag-amber">
                            {tr ? 'Formül Uyarısı' : 'Formula Guard'}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span
                      className={
                        row.reconciliationDecision.kind === 'unresolved'
                          ? 'tag'
                          : result.isDecisionStale
                            ? 'tag tag-amber'
                            : 'tag tag-accent'
                      }
                      style={{ whiteSpace: 'normal', lineHeight: 1.25 }}
                    >
                      {getDecisionKindLabel(row.reconciliationDecision.kind, locale)}
                    </span>
                    {result.isDecisionStale && (
                      <div className="small" style={{ color: 'var(--amber)', marginTop: '0.2rem' }}>
                        {tr ? 'Eski karar — yeniden inceleyin' : 'Stale — re-verify'}
                      </div>
                    )}
                    {row.reconciliationDecision.promotionStatus &&
                      row.reconciliationDecision.promotionStatus !== 'not-promoted' && (() => {
                        const st = row.reconciliationDecision.promotionStatus!;
                        const isSkip = st === 'skipped-duplicate';
                        const isVerifiedPromoted =
                          !isSkip &&
                          Boolean(verifiedPromotedRowIds?.has(row.rowId));
                        return (
                          <div style={{ marginTop: '0.25rem' }}>
                            <span
                              className={
                                isSkip
                                  ? 'tag'
                                  : isVerifiedPromoted
                                    ? 'tag tag-accent'
                                    : 'tag tag-amber'
                              }
                              data-testid={`staging-row-promotion-badge-${row.rowNumber}`}
                            >
                              {isSkip || isVerifiedPromoted
                                ? getPromotionStatusLabel(st, locale)
                                : tr
                                  ? 'Doğrulanmamış aktarım iddiası (yalnızca geçmiş)'
                                  : 'Unverified promotion claim (history only)'}
                            </span>
                          </div>
                        );
                      })()}
                  </td>
                </tr>
              );
            })}
          </tbody>
      </DataTable>

      {/* Pagination controls */}
      {totalPages > 1 && (
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
        >
          <span className="muted small">
            {tr
              ? `Sayfa ${safePage} / ${totalPages} (${filteredRowCount.toLocaleString('en-US')} satır)`
              : `Page ${safePage} of ${totalPages} (${filteredRowCount.toLocaleString('en-US')} rows)`}
          </span>
          <div className="row-inline" style={{ gap: '0.4rem' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={safePage <= 1}
              onClick={onPrevPage}
            >
              {tr ? 'Önceki' : 'Previous'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={safePage >= totalPages}
              onClick={onNextPage}
            >
              {tr ? 'Sonraki' : 'Next'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
