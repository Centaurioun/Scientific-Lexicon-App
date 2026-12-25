'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { LangText } from '@/components/LangText';

import { useEffect, useMemo, useState } from 'react';
import { formatLanguageUse, isExpressionProtected, type Expression, type LibrarySnapshot } from '@/domain/schema';

const PAGE_SIZE = 25;

/** Display projection only: concepts are eligible exclusively through the existing strict lookup result. */
export function projectConceptRegister(snapshot: LibrarySnapshot, matchedExpressions: readonly Expression[]) {
  const matchedByConcept = new Map<string, Expression[]>();
  const confirmed = new Map<string, typeof snapshot.assertions>();
  for (const expression of matchedExpressions) {
    const bucket = matchedByConcept.get(expression.conceptId) ?? [];
    bucket.push(expression);
    matchedByConcept.set(expression.conceptId, bucket);
  }
  for (const assertion of snapshot.assertions) {
    const bucket = confirmed.get(assertion.expressionId) ?? [];
    bucket.push(assertion);
    confirmed.set(assertion.expressionId, bucket);
  }
  return snapshot.concepts.flatMap(concept => {
    const matches = matchedByConcept.get(concept.id);
    if (!matches?.length) return [];
    const representative = matches.find(e => e.role === 'preferred' && e.language.kind === 'language' && e.language.tag.startsWith('en'))
      ?? matches.find(e => e.role === 'preferred') ?? matches[0]!;
    const protectedCount = matches.filter(e => isExpressionProtected(e, confirmed.get(e.id) ?? [])).length;
    return [{
      concept, representative, matches,
      languages: [...new Set(matches.map(e => formatLanguageUse(e.language)))],
      roles: [...new Set(matches.map(e => e.role))],
      protectedCount,
    }];
  });
}

export function ConceptRegister({
  snapshot,
  matchedExpressions,
  selectedConceptId,
  onSelectConcept,
  selectedConceptIds,
  onToggleConceptSelection,
  onSelectConceptIds,
  onClearConceptSelection,
  onOpenAiReview,
  onVisiblePageConceptIdsChange,
}: {
  snapshot: LibrarySnapshot;
  matchedExpressions: readonly Expression[];
  selectedConceptId: string | null;
  onSelectConcept: (id: string) => void;
  selectedConceptIds?: ReadonlySet<string>;
  onToggleConceptSelection?: (id: string) => void;
  onSelectConceptIds?: (ids: readonly string[]) => void;
  onClearConceptSelection?: () => void;
  onOpenAiReview?: (mode: 'selected-ids' | 'current-page' | 'current-filter') => void;
  onVisiblePageConceptIdsChange?: (ids: readonly string[]) => void;
}) {
  const { t, locale } = useUiLocale();
  const rows = useMemo(() => projectConceptRegister(snapshot, matchedExpressions), [snapshot, matchedExpressions]);
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (!selectedConceptId) return;
    const index = rows.findIndex(row => row.concept.id === selectedConceptId);
    if (index >= 0) setPage(Math.floor(index / PAGE_SIZE));
  }, [rows, selectedConceptId]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const visible = useMemo(
    () => rows.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [rows, safePage],
  );
  const visibleIdsKey = useMemo(
    () => visible.map((r) => r.concept.id).join('|'),
    [visible],
  );
  useEffect(() => {
    if (!onVisiblePageConceptIdsChange) return;
    onVisiblePageConceptIdsChange(visible.map((r) => r.concept.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleIdsKey]);

  const multiSelectEnabled = Boolean(onToggleConceptSelection && selectedConceptIds);
  const selectedCount = selectedConceptIds?.size ?? 0;
  const allVisibleSelected =
    multiSelectEnabled &&
    visible.length > 0 &&
    visible.every((r) => selectedConceptIds!.has(r.concept.id));

  if (!rows.length) return <div className="empty-state"><h3>{t('lexicon.b03.noMatchingExpressions')}</h3><p>{t('lexicon.b03.adjustTheDirectLookupModeOr')}</p></div>;
  return (
    <div className="stack-sm" data-testid="lexicon-concept-register">
      {multiSelectEnabled && (
        <div
          className="row-inline"
          data-testid="lexicon-selection-bar"
          style={{
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.45rem',
            padding: '0.45rem 0.65rem',
            border: '1px solid var(--d-border)',
            borderRadius: '4px',
            backgroundColor: selectedCount > 0 ? '#eff6ff' : 'var(--d-surface-subtle, #f8fafc)',
          }}
        >
          <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
            <span className="small" data-testid="lexicon-selected-count">
              <strong>{selectedCount}</strong>{' '}
              {locale === 'tr'
                ? `kavram seçili (sayfalar arası korunur · toplam ${rows.length} filtrelenen)`
                : `concept(s) selected (stable across pages · ${rows.length} in current filter)`}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="lexicon-select-page-btn"
              onClick={() => onSelectConceptIds?.(visible.map((r) => r.concept.id))}
            >
              {locale === 'tr' ? `Bu sayfayı seç (${visible.length})` : `Select page (${visible.length})`}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="lexicon-select-filter-btn"
              onClick={() => onSelectConceptIds?.(rows.map((r) => r.concept.id))}
            >
              {locale === 'tr' ? `Filtrelenen tümünü seç (${rows.length})` : `Select all filtered (${rows.length})`}
            </button>
            {selectedCount > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-subtle"
                data-testid="lexicon-clear-selection-btn"
                onClick={() => onClearConceptSelection?.()}
              >
                {locale === 'tr' ? 'Seçimi temizle' : 'Clear selection'}
              </button>
            )}
          </div>
          {onOpenAiReview && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="lexicon-review-selected-ai-btn"
              onClick={() =>
                onOpenAiReview(selectedCount > 0 ? 'selected-ids' : 'current-filter')
              }
            >
              {selectedCount > 0
                ? locale === 'tr'
                  ? `Seçili ${selectedCount} terimi AI ile İncele`
                  : `Review ${selectedCount} Selected with AI`
                : locale === 'tr'
                  ? 'AI ile İncele'
                  : 'Review with AI'}
            </button>
          )}
        </div>
      )}
      <div className="table-wrap lexicon-register-wrap">
        <table className="data-table lexicon-register">
          <caption className="sr-only">{t('lexicon.b03.conceptsWithMatchingExpressionsUnderThe')}</caption>
          <thead>
            <tr>
              {multiSelectEnabled && (
                <th scope="col" style={{ width: '2.2rem' }}>
                  <input
                    type="checkbox"
                    aria-label={locale === 'tr' ? 'Sayfadaki tüm kavramları seç' : 'Select all concepts on this page'}
                    checked={allVisibleSelected}
                    onChange={() => {
                      if (allVisibleSelected) {
                        for (const r of visible) {
                          if (selectedConceptIds!.has(r.concept.id)) {
                            onToggleConceptSelection!(r.concept.id);
                          }
                        }
                      } else {
                        onSelectConceptIds?.(visible.map((r) => r.concept.id));
                      }
                    }}
                  />
                </th>
              )}
              <th scope="col">{t('lexicon.b03.scientificTerm')}</th>
              <th scope="col">{t('discover.b03.language')}</th>
              <th scope="col">{t('lexicon.b03.role')}</th>
              <th scope="col">{t('lexicon.b03.reviewStatus')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(row => (
              <tr key={row.concept.id} data-testid="lexicon-concept-row" data-selected={selectedConceptId === row.concept.id}>
                {multiSelectEnabled && (
                  <td>
                    <input
                      type="checkbox"
                      data-testid={`lexicon-concept-checkbox-${row.concept.id}`}
                      aria-label={`${locale === 'tr' ? 'Seç' : 'Select'} ${row.representative.text}`}
                      checked={selectedConceptIds!.has(row.concept.id)}
                      onChange={() => onToggleConceptSelection!(row.concept.id)}
                    />
                  </td>
                )}
                <td>
                  <LangText
                    as="button"
                    language={row.representative.language}
                    type="button"
                    className="lexicon-register-select"
                    aria-pressed={selectedConceptId === row.concept.id}
                    onClick={() => onSelectConcept(row.concept.id)}
                  >
                    {row.representative.text}
                  </LangText>
                  {row.matches.length > 1 && <div className="small muted">{row.matches.length} {t('lexicon.b03.matchingExpressions')}</div>}
                </td>
                <td>{row.languages.join(' / ')}</td><td>{row.roles.map(role => t(`termRole.${role}`)).join(' / ')}</td>
                <td>{row.protectedCount === row.matches.length ? (t('lexicon.b03.userConfirmed')) : row.protectedCount > 0 ? (t('lexicon.b03.partlyUserConfirmed')) : (t('lexicon.b03.unasserted'))}
                  {row.concept.lifecycleStatus !== 'active' && <div className="small muted">{t(`lifecycle.${row.concept.lifecycleStatus}`)}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row-inline lexicon-register-footer">
        <span className="small muted" data-testid="lexicon-direct-match-count">{t('lexicon.b03.showing')} {safePage * PAGE_SIZE + 1}–{safePage * PAGE_SIZE + visible.length} {t('lexicon.b03.of')} {rows.length} {t('lexicon.b03.matchingConcepts')} · {matchedExpressions.length} {t('lexicon.b03.matchingExpressions')}</span>
        {pageCount > 1 && <div className="row-inline">
          <button type="button" className="btn btn-sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>{t('lexicon.b03.previous')}</button>
          <span className="small">{t('lexicon.b03.page')} {safePage + 1} / {pageCount}</span>
          <button type="button" className="btn btn-sm" disabled={safePage + 1 >= pageCount} onClick={() => setPage(safePage + 1)}>{t('lexicon.b03.next')}</button>
        </div>}
      </div>
    </div>
  );
}
