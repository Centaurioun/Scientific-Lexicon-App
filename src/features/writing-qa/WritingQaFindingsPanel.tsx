'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentQaFindingRationale } from './qa-finding-copy';

import type { Dispatch, SetStateAction } from 'react';
import type { QaPassageFindingGroup } from '@/application/writing-qa-grouping';
import type { QaFinding, QaFindingCategory, QaFindingSeverity } from '@/domain/writing-qa';

function severityTagClass(severity: QaFindingSeverity): string {
  if (severity === 'warning') return 'tag tag-danger';
  if (severity === 'advisory') return 'tag tag-amber';
  return 'tag tag-indigo';
}

/** Render the reviewed result only; all result/filter/selection state remains owned by the workspace. */
export function WritingQaFindingsPanel({
  categoryFilter, severityFilter, setCategoryFilter, setSeverityFilter,
  findingsViewMode, setFindingsViewMode, setFindingsPage, groupedPageFindings,
  pageFindings, filteredFindingCount, safePage, totalPages, selectedFinding, onSelectFinding,
}: {
  categoryFilter: QaFindingCategory | 'all';
  severityFilter: QaFindingSeverity | 'all';
  setCategoryFilter: (value: QaFindingCategory | 'all') => void;
  setSeverityFilter: (value: QaFindingSeverity | 'all') => void;
  findingsViewMode: 'grouped' | 'table';
  setFindingsViewMode: (value: 'grouped' | 'table') => void;
  setFindingsPage: Dispatch<SetStateAction<number>>;
  groupedPageFindings: readonly QaPassageFindingGroup[];
  pageFindings: readonly QaFinding[];
  filteredFindingCount: number;
  safePage: number;
  totalPages: number;
  selectedFinding: QaFinding | null;
  onSelectFinding: (key: string) => void;
}) {
  const { t, locale } = useUiLocale();
  return (
    <div className="stack-sm" data-testid="qa-findings-panel">
      <div className="row-inline" style={{ justifyContent: 'space-between' }}>
        <div className="row-inline">
          <label className="small muted" htmlFor="qa-filter-cat">
            {t('qa.findings.category')}
          </label>
          <select
            id="qa-filter-cat"
            className="select"
            style={{ width: 'auto' }}
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value as QaFindingCategory | 'all');
              setFindingsPage(1);
            }}
          >
            <option value="all">{t('qa.findings.allCategories')}</option>
            <option value="terminology">{t('qa.category.terminology')}</option>
            <option value="editorial">{t('qa.category.editorial')}</option>
            <option value="phrasebank">{t('qa.category.phrasebank')}</option>
            <option value="bilingual">{t('qa.category.bilingual')}</option>
            <option value="surface">{t('qa.category.surface')}</option>
          </select>
          <label className="small muted" htmlFor="qa-filter-sev">
            {t('qa.findings.severity')}
          </label>
          <select
            id="qa-filter-sev"
            className="select"
            style={{ width: 'auto' }}
            value={severityFilter}
            onChange={(e) => {
              setSeverityFilter(e.target.value as QaFindingSeverity | 'all');
              setFindingsPage(1);
            }}
          >
            <option value="all">{t('qa.findings.allSeverities')}</option>
            <option value="warning">{t('qa.severityOption.warning')}</option>
            <option value="advisory">{t('qa.severityOption.advisory')}</option>
            <option value="info">{t('qa.severityOption.info')}</option>
          </select>
        </div>
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div className="tabs" role="tablist" aria-label={t('qa.findings.layout')}>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={findingsViewMode === 'grouped'}
              data-testid="qa-findings-grouped-toggle"
              onClick={() => setFindingsViewMode('grouped')}
            >
              {t('qa.findings.grouped')} ({groupedPageFindings.length})
            </button>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={findingsViewMode === 'table'}
              data-testid="qa-findings-table-toggle"
              onClick={() => setFindingsViewMode('table')}
            >
              {t('qa.findings.table')} ({pageFindings.length})
            </button>
          </div>
          <span className="small muted">
            {t('qa.findings.pageSummary').replace('{shown}', String(pageFindings.length)).replace('{total}', String(filteredFindingCount)).replace('{page}', String(safePage)).replace('{pages}', String(totalPages))}
          </span>
        </div>
      </div>
    
      {pageFindings.length === 0 ? (
        <div className="empty-state">
          <h3>{t('qa.findings.empty')}</h3>
          <p>{t('qa.findings.emptyBody')}</p>
        </div>
      ) : findingsViewMode === 'grouped' ? (
        <div className="stack-sm" data-testid="qa-passage-grouped-list">
          {groupedPageFindings.map((group) => (
            <article
              key={group.groupId}
              className="concept-card stack-xs"
              data-testid="qa-passage-group-card"
            >
              <div
                className="row-inline"
                style={{
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '0.5rem',
                  borderBottom: '1px solid var(--d-border)',
                  paddingBottom: '0.45rem',
                }}
              >
                <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  <span className={severityTagClass(group.highestSeverity)}>
                    {t(`qa.severity.${group.highestSeverity}`)}
                  </span>
                  <strong className="mono">{group.primarySurface}</strong>
                  <span className="tag">
                    {group.findings.length}{' '}
                    {group.findings.length === 1 ? t('qa.findings.one') : t('qa.findings.many')}
                  </span>
                  {group.hasProtectedOverlap && (
                    <span className="tag tag-amber">{t('qa.findings.protected')}</span>
                  )}
                  {group.hasAmbiguousHomonym && (
                    <span className="tag tag-amber">{t('qa.findings.homonym')}</span>
                  )}
                </div>
                <span className="mono small muted">
                  {group.segmentId ? `${group.segmentId} · ` : ''}
                  {group.sourceSpan
                    ? `${t('qa.findings.src')} [${group.sourceSpan.start}, ${group.sourceSpan.end})`
                    : ''}
                  {group.targetSpan
                    ? ` ${t('qa.findings.tgt')} [${group.targetSpan.start}, ${group.targetSpan.end})`
                    : ''}
                  {!group.sourceSpan && !group.targetSpan ? t('qa.findings.segment') : ''}
                </span>
              </div>
    
              <div className="stack-xs">
                {group.findings.map((f) => {
                  const isSelected = selectedFinding?.key === f.key;
                  return (
                    <div
                      key={f.key}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      data-testid={`qa-finding-row-${f.kind}`}
                      onClick={() => onSelectFinding(f.key)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectFinding(f.key);
                        }
                      }}
                      style={{
                        cursor: 'pointer',
                        padding: '0.55rem 0.7rem',
                        borderRadius: '6px',
                        border: `1px solid ${
                          isSelected ? 'var(--d-primary)' : 'var(--d-border)'
                        }`,
                        backgroundColor: isSelected ? 'var(--d-primary-soft)' : '#ffffff',
                      }}
                    >
                      <div
                        className="row-inline"
                        style={{
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '0.4rem',
                        }}
                      >
                        <div
                          className="row-inline"
                          style={{ flexWrap: 'wrap', gap: '0.4rem' }}
                        >
                          <span className={severityTagClass(f.severity)}>
                            {t(`qa.severity.${f.severity}`)}
                          </span>
                          <span className="mono small">{t(`qa.kind.${f.kind}`)}</span>
                          <strong className="mono small">
                            {f.observedSurface || '—'}
                          </strong>
                          {f.protectedOverlap && (
                            <span className="tag tag-amber">{t('qa.findings.protected')}</span>
                          )}
                        </div>
                        <div>
                          {f.suggestedForm ? (
                            <span className="tag tag-accent">
                              {t('qa.findings.suggestion')} {f.suggestedForm}
                            </span>
                          ) : (
                            <span className="small muted">
                              {t('qa.findings.suggestionNone')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="small" style={{ marginTop: '0.3rem' }}>
                        {presentQaFindingRationale(locale, f)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('qa.findings.severityKind')}</th>
                <th>{t('qa.findings.location')}</th>
                <th>{t('qa.findings.observed')}</th>
                <th>{t('qa.findings.suggestionHeader')}</th>
                <th>{t('qa.findings.rationale')}</th>
              </tr>
            </thead>
            <tbody>
              {pageFindings.map((f) => {
                const isSelected = selectedFinding?.key === f.key;
                return (
                  <tr
                    key={f.key}
                    className={isSelected ? 'row-selected' : undefined}
                    style={{ cursor: 'pointer' }}
                    data-testid={`qa-finding-row-${f.kind}`}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('button, a, input, select, textarea')) {
                        return;
                      }
                      onSelectFinding(f.key);
                    }}
                  >
                    <td>
                      <div
                        className="stack-sm"
                        style={{ gap: '0.25rem', alignItems: 'flex-start' }}
                      >
                        <span className={severityTagClass(f.severity)}>
                          {t(`qa.severity.${f.severity}`)}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle mono"
                          aria-pressed={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectFinding(f.key);
                          }}
                        >
                          {t(`qa.kind.${f.kind}`)}
                        </button>
                        <span className="small muted">{t(`qa.category.${f.category}`)}</span>
                      </div>
                    </td>
                    <td className="mono">
                      {f.segmentId ? <div>{f.segmentId}</div> : null}
                      {f.sourceSpan ? (
                        <div>
                          {t('qa.findings.src')} [{f.sourceSpan.start}, {f.sourceSpan.end})
                        </div>
                      ) : null}
                      {f.targetSpan ? (
                        <div>
                          {t('qa.findings.tgt')} [{f.targetSpan.start}, {f.targetSpan.end})
                        </div>
                      ) : null}
                      {!f.sourceSpan && !f.targetSpan ? (
                        <span className="muted">{t('qa.findings.segment')}</span>
                      ) : null}
                    </td>
                    <td>
                      <div
                        className="stack-sm"
                        style={{ gap: '0.25rem', alignItems: 'flex-start' }}
                      >
                        <span className="mono">{f.observedSurface || '—'}</span>
                        {f.protectedOverlap && (
                          <span className="tag tag-amber">{t('qa.findings.protected')}</span>
                        )}
                      </div>
                    </td>
                    <td>
                      {f.suggestedForm ? (
                        <span className="tag tag-accent">{f.suggestedForm}</span>
                      ) : (
                        <span className="small muted">
                          {t('qa.findings.none')}
                        </span>
                      )}
                    </td>
                    <td className="small">{presentQaFindingRationale(locale, f)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    
      {totalPages > 1 && (
        <div className="row-inline" style={{ justifyContent: 'flex-end' }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={safePage <= 1}
            onClick={() => setFindingsPage((p) => Math.max(1, p - 1))}
          >
            {t('qa.findings.previous')}
          </button>
          <span className="small muted">
            {t('qa.findings.page').replace('{page}', String(safePage)).replace('{pages}', String(totalPages))}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={safePage >= totalPages}
            onClick={() => setFindingsPage((p) => Math.min(totalPages, p + 1))}
          >
            {t('qa.findings.next')}
          </button>
        </div>
      )}
    </div>
  );
}
