import type { ReactNode } from 'react';
import {
  formatCanonicalSummaryLabel,
  type StagedRowReconciliationResult,
} from '@/application/staging-reconciliation';
import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import type { StagingFieldValues } from '@/domain/staging-collections';
import { translate } from '@/features/ui-locale/locale-catalog';
import type { UiLocale } from '../staging-collections-i18n';

export interface StagingRowEvidenceViewProps {
  readonly locale: UiLocale;
  readonly originalValues: StagingFieldValues;
  readonly result: StagedRowReconciliationResult;
  readonly children: ReactNode;
}

export function StagingRowEvidenceView({
  locale,
  originalValues,
  result,
  children,
}: StagingRowEvidenceViewProps) {
  const tr = locale === 'tr';

  return (
    <>
      {/* Immutable Original Imported Values */}
      <div
        className="stack-sm"
        data-testid="staging-original-values-box"
        style={{
          padding: '0.7rem 0.8rem',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--surface-subtle)',
          border: '1px solid var(--line)',
        }}
      >
        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
          <strong className="small">
            {tr ? 'Özgün İçe Aktarılan Değerler' : 'Original Imported Values'}
          </strong>
          <span className="tag tag-mono">
            {tr ? 'Değişmez' : 'Immutable'}
          </span>
        </div>
        <dl
          style={{
            margin: 0,
            display: 'grid',
            gridTemplateColumns: 'auto 1fr',
            gap: '0.2rem 0.6rem',
            fontSize: '0.82rem',
          }}
        >
          <dt className="muted">EN:</dt>
          <dd style={{ margin: 0 }} data-testid="staging-orig-en">
            {originalValues.enExpression ?? '—'}
          </dd>
          <dt className="muted">TR:</dt>
          <dd style={{ margin: 0 }} data-testid="staging-orig-tr">
            {originalValues.trExpression ?? '—'}
          </dd>
          <dt className="muted">{tr ? 'Kısaltma:' : 'Abbr:'}</dt>
          <dd style={{ margin: 0 }}>
            {originalValues.abbreviation ?? '—'}
          </dd>
          <dt className="muted">{tr ? 'Alan:' : 'Subject:'}</dt>
          <dd style={{ margin: 0 }}>
            {originalValues.subjectField ?? '—'}
          </dd>
          <dt className="muted">{tr ? 'Tanım:' : 'Def:'}</dt>
          <dd style={{ margin: 0 }}>
            {originalValues.definition ?? '—'}
          </dd>
        </dl>
      </div>

      {children}

      {/* Canonical Lexicon Matches & Field-by-Field Diffs */}
      <div className="stack-sm" data-testid="staging-canonical-matches-box">
        <strong className="small">
          {tr ? 'Kanonik Sözlük Eşleşmeleri' : 'Canonical Lexicon Matches'} (
          {result.canonicalMatches.length})
        </strong>
        {result.canonicalMatches.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>
            {tr
              ? 'Kanonik Sözlükte doğrudan eşleşme bulunamadı.'
              : 'No grounded canonical Lexicon match found.'}
          </p>
        ) : (
          <div className="stack-sm">
            {result.canonicalMatches.map((m) => (
              <div
                key={m.conceptId}
                className="concept-card"
                style={{ padding: '0.6rem 0.75rem' }}
              >
                <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <strong className="small">
                    {formatCanonicalSummaryLabel(m)}
                  </strong>
                  <span
                    className={
                      m.isInactiveTarget
                        ? 'tag tag-danger'
                        : m.matchStrength === 'advisory-semantic'
                          ? 'tag tag-amber'
                          : 'tag tag-indigo'
                    }
                  >
                    {m.matchStrength === 'advisory-semantic'
                      ? tr
                        ? 'Öneri (Anlamsal)'
                        : 'Advisory Semantic'
                      : m.conceptLifecycleStatus}
                  </span>
                </div>
                <p className="muted small" style={{ margin: '0.25rem 0 0' }}>
                  {m.rationale}
                </p>
              </div>
            ))}
          </div>
        )}

        {result.fieldDiffs.length > 0 && (
          <DataTable
            wrapped
            caption={translate(locale, 'tableCaption.stagingFieldDiffs')}
            data-testid="staging-field-diffs-table"
          >
            <thead>
              <tr>
                <DataTableHeaderCell>{tr ? 'Alan' : 'Field'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'Sözlükte' : 'Canonical'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'Hazırlıkta' : 'Staged'}</DataTableHeaderCell>
                <DataTableHeaderCell>{tr ? 'Durum' : 'Status'}</DataTableHeaderCell>
              </tr>
            </thead>
            <tbody>
              {result.fieldDiffs.map((diff) => (
                <tr key={diff.fieldKind}>
                  <td style={{ fontWeight: 600 }}>{diff.fieldLabel}</td>
                  <td>{diff.existingValue ?? '—'}</td>
                  <td>{diff.stagedValue ?? '—'}</td>
                  <td>
                    <span
                      className={
                        diff.status === 'conflict'
                          ? 'tag tag-danger'
                          : diff.status === 'complementary'
                            ? 'tag tag-accent'
                            : diff.status === 'missing-in-staged'
                              ? 'tag tag-amber'
                              : 'tag'
                      }
                    >
                      {diff.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        )}
      </div>

      {/* Intra-collection & Cross-collection Match Evidence */}
      {(result.intraCollectionMatches.length > 0 ||
        result.crossCollectionMatches.length > 0) && (
        <div className="stack-sm">
          <strong className="small">
            {tr
              ? 'Koleksiyon İçi ve Çapraz Koleksiyon Eşleşmeleri'
              : 'Intra-Collection & Cross-Collection Matches'}
          </strong>
          {result.intraCollectionMatches.map((im) => (
            <div key={im.peerRowId} className="banner banner-warning" style={{ marginBottom: 0, padding: '0.45rem 0.65rem' }}>
              <span className="small">{im.detail}</span>
            </div>
          ))}
          {result.crossCollectionMatches.map((cm) => (
            <div
              key={`${cm.collectionId}-${cm.rowId}`}
              className={cm.hasFieldConflict ? 'banner banner-error' : 'banner banner-info'}
              style={{ marginBottom: 0, padding: '0.45rem 0.65rem' }}
            >
              <span className="small">
                <strong>{cm.collectionName}</strong> #{cm.rowNumber}: {cm.displaySurface}{' '}
                {cm.hasFieldConflict
                  ? tr
                    ? '(çakışan alan değeri)'
                    : '(conflicting field value)'
                  : tr
                    ? '(örtüşme)'
                    : '(overlap)'}
              </span>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
