'use client';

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
  return (
    <div className="stack-sm" data-testid="qa-findings-panel">
      <div className="row-inline" style={{ justifyContent: 'space-between' }}>
        <div className="row-inline">
          <label className="small muted" htmlFor="qa-filter-cat">
            Category:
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
            <option value="all">All categories</option>
            <option value="terminology">Terminology</option>
            <option value="editorial">Editorial</option>
            <option value="phrasebank">Phrasebank</option>
            <option value="bilingual">Bilingual</option>
            <option value="surface">Surface</option>
          </select>
          <label className="small muted" htmlFor="qa-filter-sev">
            Severity:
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
            <option value="all">All severities</option>
            <option value="warning">Warning</option>
            <option value="advisory">Advisory</option>
            <option value="info">Info</option>
          </select>
        </div>
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div className="tabs" role="tablist" aria-label="Findings layout">
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={findingsViewMode === 'grouped'}
              data-testid="qa-findings-grouped-toggle"
              onClick={() => setFindingsViewMode('grouped')}
            >
              Grouped by passage ({groupedPageFindings.length})
            </button>
            <button
              type="button"
              role="tab"
              className="tab-btn"
              aria-selected={findingsViewMode === 'table'}
              data-testid="qa-findings-table-toggle"
              onClick={() => setFindingsViewMode('table')}
            >
              Flat table ({pageFindings.length})
            </button>
          </div>
          <span className="small muted">
            Showing {pageFindings.length} of {filteredFindingCount} filtered finding(s)
            (Page {safePage} / {totalPages})
          </span>
        </div>
      </div>
    
      {pageFindings.length === 0 ? (
        <div className="empty-state">
          <h3>No findings match the current filter</h3>
          <p>Adjust the category/severity filter or run checks with another input.</p>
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
                    {group.highestSeverity}
                  </span>
                  <strong className="mono">{group.primarySurface}</strong>
                  <span className="tag">
                    {group.findings.length}{' '}
                    {group.findings.length === 1 ? 'finding' : 'findings on this span'}
                  </span>
                  {group.hasProtectedOverlap && (
                    <span className="tag tag-amber">PROTECTED</span>
                  )}
                  {group.hasAmbiguousHomonym && (
                    <span className="tag tag-amber">Homonym — needs manual choice</span>
                  )}
                </div>
                <span className="mono small muted">
                  {group.segmentId ? `${group.segmentId} · ` : ''}
                  {group.sourceSpan
                    ? `src [${group.sourceSpan.start}, ${group.sourceSpan.end})`
                    : ''}
                  {group.targetSpan
                    ? ` tgt [${group.targetSpan.start}, ${group.targetSpan.end})`
                    : ''}
                  {!group.sourceSpan && !group.targetSpan ? 'segment-level' : ''}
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
                            {f.severity}
                          </span>
                          <span className="mono small">{f.kind}</span>
                          <strong className="mono small">
                            {f.observedSurface || '—'}
                          </strong>
                          {f.protectedOverlap && (
                            <span className="tag tag-amber">PROTECTED</span>
                          )}
                        </div>
                        <div>
                          {f.suggestedForm ? (
                            <span className="tag tag-accent">
                              Suggestion: {f.suggestedForm}
                            </span>
                          ) : (
                            <span className="small muted">
                              Suggestion: None (protected/disallowed/N/A)
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="small" style={{ marginTop: '0.3rem' }}>
                        {f.rationale}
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
                <th>Severity / Kind</th>
                <th>Location (UTF-16)</th>
                <th>Observed Surface</th>
                <th>Advisory Suggestion</th>
                <th>Rationale</th>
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
                    onClick={() => onSelectFinding(f.key)}
                  >
                    <td>
                      <div
                        className="stack-sm"
                        style={{ gap: '0.25rem', alignItems: 'flex-start' }}
                      >
                        <span className={severityTagClass(f.severity)}>
                          {f.severity}
                        </span>
                        <span className="mono">{f.kind}</span>
                        <span className="small muted">{f.category}</span>
                      </div>
                    </td>
                    <td className="mono">
                      {f.segmentId ? <div>{f.segmentId}</div> : null}
                      {f.sourceSpan ? (
                        <div>
                          src [{f.sourceSpan.start}, {f.sourceSpan.end})
                        </div>
                      ) : null}
                      {f.targetSpan ? (
                        <div>
                          tgt [{f.targetSpan.start}, {f.targetSpan.end})
                        </div>
                      ) : null}
                      {!f.sourceSpan && !f.targetSpan ? (
                        <span className="muted">segment-level</span>
                      ) : null}
                    </td>
                    <td>
                      <div
                        className="stack-sm"
                        style={{ gap: '0.25rem', alignItems: 'flex-start' }}
                      >
                        <span className="mono">{f.observedSurface || '—'}</span>
                        {f.protectedOverlap && (
                          <span className="tag tag-amber">PROTECTED</span>
                        )}
                      </div>
                    </td>
                    <td>
                      {f.suggestedForm ? (
                        <span className="tag tag-accent">{f.suggestedForm}</span>
                      ) : (
                        <span className="small muted">
                          None (protected/disallowed/N/A)
                        </span>
                      )}
                    </td>
                    <td className="small">{f.rationale}</td>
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
            Previous
          </button>
          <span className="small muted">
            Page {safePage} of {totalPages}
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={safePage >= totalPages}
            onClick={() => setFindingsPage((p) => Math.min(totalPages, p + 1))}
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
