'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  inspectLibraryQuality,
  paginateQualityItems,
  QUALITY_INSPECTOR_PAGE_SIZE,
} from '@/application/quality-inspector';
import type { LibrarySnapshot } from '@/domain/schema';
import { matchesQualityFlagQuery } from './quality-inspector-copy';

type InspectorTab =
  | 'duplicates'
  | 'homonyms'
  | 'coverage'
  | 'advisories'
  | 'protected';

interface QualityInspectorPanelProps {
  snapshot: LibrarySnapshot | null;
}

export function QualityInspectorPanel({ snapshot }: QualityInspectorPanelProps) {
  const {t}=useUiLocale();
  const [activeTab, setActiveTab] = useState<InspectorTab>('duplicates');
  const [searchFilter, setSearchFilter] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [pageByTab, setPageByTab] = useState<Record<InspectorTab, number>>({
    duplicates: 1,
    homonyms: 1,
    coverage: 1,
    advisories: 1,
    protected: 1,
  });

  const report = useMemo(() => {
    if (!snapshot) return null;
    return inspectLibraryQuality(snapshot, { includeInactive });
  }, [snapshot, includeInactive]);

  const query = searchFilter.trim().toLowerCase();

  const filteredDuplicates = useMemo(() => {
    if (!report) return [];
    if (!query) return report.exactSameConceptDuplicates;
    return report.exactSameConceptDuplicates.filter(
      (item) =>
        item.text.toLowerCase().includes(query) ||
        item.conceptId.toLowerCase().includes(query)
    );
  }, [report, query]);

  const filteredHomonyms = useMemo(() => {
    if (!report) return [];
    if (!query) return report.homonymGroups;
    return report.homonymGroups.filter(
      (item) =>
        item.surface.toLowerCase().includes(query) ||
        item.conceptIds.some((id) => id.toLowerCase().includes(query))
    );
  }, [report, query]);

  const filteredCoverage = useMemo(() => {
    if (!report) return [];
    if (!query) return report.conceptCoverageItems;
    return report.conceptCoverageItems.filter(
      (item) =>
        item.conceptId.toLowerCase().includes(query) ||
        item.flags.some((f) => matchesQualityFlagQuery(f, searchFilter))
    );
  }, [report, query, searchFilter]);

  const filteredAdvisories = useMemo(() => {
    if (!report) return [];
    if (!query) return report.expressionAdvisoryItems;
    return report.expressionAdvisoryItems.filter(
      (item) =>
        item.text.toLowerCase().includes(query) ||
        item.conceptId.toLowerCase().includes(query) ||
        item.expressionId.toLowerCase().includes(query) ||
        item.flags.some((f) => matchesQualityFlagQuery(f, searchFilter))
    );
  }, [report, query, searchFilter]);

  const filteredProtected = useMemo(() => {
    if (!report) return [];
    if (!query) return report.protectedExpressionItems;
    return report.protectedExpressionItems.filter(
      (item) =>
        item.text.toLowerCase().includes(query) ||
        item.conceptId.toLowerCase().includes(query) ||
        item.expressionId.toLowerCase().includes(query)
    );
  }, [report, query]);

  const setCurrentTabPage = (nextPage: number) => {
    setPageByTab((prev) => ({
      ...prev,
      [activeTab]: nextPage,
    }));
  };

  const handleSelectTab = (tab: InspectorTab) => {
    setActiveTab(tab);
  };

  if (!snapshot || !report) {
    return (
      <section className="panel stack-md" aria-labelledby="quality-inspector-heading" data-testid="quality-inspector-panel">
        <div>
          <p className="status-label">{t('quality.label')}</p>
          <h2 id="quality-inspector-heading">{t('quality.title')}</h2>
          <p className="muted small">{t('quality.loading')}</p>
        </div>
      </section>
    );
  }

  const currentPageNumber = pageByTab[activeTab];
  const duplicatesPage = paginateQualityItems(filteredDuplicates, currentPageNumber, QUALITY_INSPECTOR_PAGE_SIZE);
  const homonymsPage = paginateQualityItems(filteredHomonyms, currentPageNumber, QUALITY_INSPECTOR_PAGE_SIZE);
  const coveragePage = paginateQualityItems(filteredCoverage, currentPageNumber, QUALITY_INSPECTOR_PAGE_SIZE);
  const advisoriesPage = paginateQualityItems(filteredAdvisories, currentPageNumber, QUALITY_INSPECTOR_PAGE_SIZE);
  const protectedPage = paginateQualityItems(filteredProtected, currentPageNumber, QUALITY_INSPECTOR_PAGE_SIZE);

  const activePageMeta =
    activeTab === 'duplicates'
      ? duplicatesPage
      : activeTab === 'homonyms'
        ? homonymsPage
        : activeTab === 'coverage'
          ? coveragePage
          : activeTab === 'advisories'
            ? advisoriesPage
            : protectedPage;

  return (
    <section
      className="panel stack-md"
      aria-labelledby="quality-inspector-heading"
      data-testid="quality-inspector-panel"
    >
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <p className="status-label">{t('quality.label')}</p>
          <h2 id="quality-inspector-heading">{t('quality.title')}</h2>
          <p className="muted small">
            {t('quality.body')}
          </p>
        </div>
        <span
          className={
            report.referentialIntegrity.status === 'valid' ? 'tag tag-teal' : 'tag tag-amber'
          }
          data-testid="quality-integrity-badge"
        >
          {t('quality.integrity')} {report.referentialIntegrity.status === 'valid' ? t('quality.valid') : t('quality.invalidClosed')}
        </span>
      </div>

      {report.referentialIntegrity.status === 'invalid-fail-closed' && (
        <div className="banner banner-error" role="alert">
          <strong>{t('quality.invalid')}</strong>{' '}
          {report.referentialIntegrity.errorMessage}
        </div>
      )}

      {report.referentialIntegrity.status === 'valid' && (
        <div
          className="row-inline"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.75rem' }}
        >
          <span className="muted small" data-testid="quality-scope-summary">
            {(includeInactive ? t('quality.scopeWithHistory') : t('quality.scopeActive'))
              .replace('{activeConcepts}', String(report.activeConcepts))
              .replace('{totalConcepts}', String(report.totalConcepts))
              .replace('{activeExpressions}', String(report.activeExpressions))
              .replace('{totalExpressions}', String(report.totalExpressions))}
          </span>
          <label
            htmlFor="quality-include-inactive"
            className="row-inline small"
            style={{ gap: '0.4rem', cursor: 'pointer' }}
          >
            <input
              id="quality-include-inactive"
              type="checkbox"
              checked={includeInactive}
              onChange={(event) => {
                setIncludeInactive(event.target.checked);
                setPageByTab({
                  duplicates: 1,
                  homonyms: 1,
                  coverage: 1,
                  advisories: 1,
                  protected: 1,
                });
              }}
              data-testid="quality-include-inactive-toggle"
            />
            {t('quality.includeInactive')}
          </label>
        </div>
      )}

      <div className="metrics-strip">
        <div className="metric-chip" data-testid="quality-count-duplicates">
          <span>{t('quality.duplicates')}</span>
          <strong>{report.exactSameConceptDuplicates.length}</strong>
        </div>
        <div className="metric-chip" data-testid="quality-count-homonyms">
          <span>{t('quality.homonyms')}</span>
          <strong>{report.homonymGroups.length}</strong>
        </div>
        <div className="metric-chip" data-testid="quality-count-coverage">
          <span>{t('quality.coverage')}</span>
          <strong>{report.conceptCoverageItems.length}</strong>
        </div>
        <div className="metric-chip" data-testid="quality-count-advisories">
          <span>{t('quality.advisory')}</span>
          <strong>{report.expressionAdvisoryItems.length}</strong>
        </div>
        <div className="metric-chip" data-testid="quality-count-protected">
          <span>{t('quality.protected')}</span>
          <strong>{report.protectedExpressionItems.length}</strong>
        </div>
      </div>

      <div className="toolbar" style={{ alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <div className="tabs" role="tablist" aria-label={t('quality.categories')}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'duplicates'}
            className="tab-btn"
            onClick={() => handleSelectTab('duplicates')}
            data-testid="quality-tab-duplicates"
          >
            {t('quality.duplicates')} ({filteredDuplicates.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'homonyms'}
            className="tab-btn"
            onClick={() => handleSelectTab('homonyms')}
            data-testid="quality-tab-homonyms"
          >
            {t('quality.homonyms')} ({filteredHomonyms.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'coverage'}
            className="tab-btn"
            onClick={() => handleSelectTab('coverage')}
            data-testid="quality-tab-coverage"
          >
            {t('quality.coverage')} ({filteredCoverage.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'advisories'}
            className="tab-btn"
            onClick={() => handleSelectTab('advisories')}
            data-testid="quality-tab-advisories"
          >
            {t('quality.advisory')} ({filteredAdvisories.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'protected'}
            className="tab-btn"
            onClick={() => handleSelectTab('protected')}
            data-testid="quality-tab-protected"
          >
            {t('quality.protected')} ({filteredProtected.length})
          </button>
        </div>

        <div className="field" style={{ minWidth: '240px' }}>
          <label htmlFor="quality-inspector-search">{t('quality.filter')}</label>
          <input
            id="quality-inspector-search"
            type="search"
            className="input"
            placeholder={t('quality.placeholder')}
            value={searchFilter}
            onChange={(event) => {
              setSearchFilter(event.target.value);
              setPageByTab({
                duplicates: 1,
                homonyms: 1,
                coverage: 1,
                advisories: 1,
                protected: 1,
              });
            }}
          />
        </div>
      </div>

      {activeTab === 'duplicates' && (
        <div className="table-wrap">
          {duplicatesPage.items.length === 0 ? (
            <div className="empty-state" data-testid="quality-empty-duplicates">
              <p>{t('quality.emptyDuplicates')}</p>
            </div>
          ) : (
            <table className="data-table" data-testid="quality-table-duplicates">
              <thead>
                <tr>
                  <th>{t('quality.conceptId')}</th>
                  <th>{t('quality.exactSurface')}</th>
                  <th>{t('quality.language')}</th>
                  <th>{t('quality.role')}</th>
                  <th>{t('quality.dupIds')}</th>
                  <th>{t('quality.action')}</th>
                </tr>
              </thead>
              <tbody>
                {duplicatesPage.items.map((item) => (
                  <tr key={`${item.conceptId}:${item.language}:${item.role}:${item.text}`}>
                    <td className="mono">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span>{item.conceptId.slice(0, 8)}</span>
                        {item.lifecycleStatus !== 'active' && (
                          <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                            {t(`lifecycle.${item.lifecycleStatus}`)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="mono">
                      <strong>{item.text}</strong>
                    </td>
                    <td>{item.language}</td>
                    <td>{t(`termRole.${item.role}`)}</td>
                    <td className="mono small">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        {item.expressionIds.map((id, idx) => {
                          const exprStatus = item.expressionLifecycleStatuses[id];
                          return (
                            <span key={id} className="row-inline" style={{ gap: '0.25rem' }}>
                              <span>
                                {id.slice(0, 8)}
                                {idx < item.expressionIds.length - 1 ? ',' : ''}
                              </span>
                              {exprStatus && exprStatus !== 'active' && (
                                <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                                  {t(`lifecycle.${exprStatus}`)}
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td>
                      <Link
                        href={`/library?concept=${encodeURIComponent(item.conceptId)}`}
                        className="btn btn-sm"
                      >
                        {t('quality.inspectLibrary')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {activeTab === 'homonyms' && (
        <div className="table-wrap">
          {homonymsPage.items.length === 0 ? (
            <div className="empty-state" data-testid="quality-empty-homonyms">
              <p>{t('quality.emptyHomonyms')}</p>
            </div>
          ) : (
            <table className="data-table" data-testid="quality-table-homonyms">
              <thead>
                <tr>
                  <th>{t('quality.sharedSurface')}</th>
                  <th>{t('quality.distinctConcepts')}</th>
                  <th>{t('quality.classification')}</th>
                  <th>{t('quality.inspectConcepts')}</th>
                </tr>
              </thead>
              <tbody>
                {homonymsPage.items.map((item) => {
                  const nonActiveExprStatuses = item.expressionLifecycleStatuses.filter(
                    (status) => status !== 'active'
                  );
                  return (
                    <tr key={item.surface}>
                      <td className="mono">
                        <strong>{item.surface}</strong>
                      </td>
                      <td>
                        {item.conceptIds.length} {t('bundle.concepts')} ({item.expressionCount} {t('qa.expressions')})
                      </td>
                      <td>
                        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.25rem' }}>
                          <span className="tag tag-teal">{t('quality.nonErrorHomonym')}</span>
                          {nonActiveExprStatuses.map((status) => (
                            <span key={status} className="tag tag-amber" data-testid="quality-lifecycle-badge">
                              {t(`lifecycle.${status}`)}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                          {item.conceptIds.map((cid) => {
                            const conceptStatus = item.conceptLifecycleStatuses[cid];
                            return (
                              <span key={cid} className="row-inline" style={{ gap: '0.25rem' }}>
                                <Link
                                  href={`/library?concept=${encodeURIComponent(cid)}`}
                                  className="btn btn-sm mono"
                                >
                                  {cid.slice(0, 8)} →
                                </Link>
                                {conceptStatus && conceptStatus !== 'active' && (
                                  <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                                    {t(`lifecycle.${conceptStatus}`)}
                                  </span>
                                )}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {activeTab === 'coverage' && (
        <div className="table-wrap">
          {coveragePage.items.length === 0 ? (
            <div className="empty-state" data-testid="quality-empty-coverage">
              <p>{t('quality.emptyCoverage')}</p>
            </div>
          ) : (
            <table className="data-table" data-testid="quality-table-coverage">
              <thead>
                <tr>
                  <th>{t('quality.conceptId')}</th>
                  <th>{t('quality.expressions')}</th>
                  <th>{t('quality.langCoverage')}</th>
                  <th>{t('quality.preferred')}</th>
                  <th>{t('quality.coverageFlags')}</th>
                  <th>{t('quality.action')}</th>
                </tr>
              </thead>
              <tbody>
                {coveragePage.items.map((item) => (
                  <tr key={item.conceptId}>
                    <td className="mono">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span>{item.conceptId.slice(0, 8)}</span>
                        {item.lifecycleStatus !== 'active' && (
                          <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                            {t(`lifecycle.${item.lifecycleStatus}`)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>{item.expressionCount}</td>
                    <td>
                      {item.enCount} EN / {item.trCount} TR / {item.undeterminedCount} und
                    </td>
                    <td>{item.preferredCount}</td>
                    <td>
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.25rem' }}>
                        {item.flags.map((flag) => (
                          <span key={flag} className="tag tag-amber mono">
                            {t(`quality.flag.${flag}`)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <Link
                        href={`/library?concept=${encodeURIComponent(item.conceptId)}`}
                        className="btn btn-sm"
                      >
                        {t('quality.inspectLibrary')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {activeTab === 'advisories' && (
        <div className="table-wrap">
          {advisoriesPage.items.length === 0 ? (
            <div className="empty-state" data-testid="quality-empty-advisories">
              <p>{t('quality.emptyAdvisories')}</p>
            </div>
          ) : (
            <table className="data-table" data-testid="quality-table-advisories">
              <thead>
                <tr>
                  <th>{t('quality.expressionId')}</th>
                  <th>{t('quality.conceptId')}</th>
                  <th>{t('quality.literalText')}</th>
                  <th>{t('quality.langRole')}</th>
                  <th>{t('quality.advisoryFlags')}</th>
                  <th>{t('quality.action')}</th>
                </tr>
              </thead>
              <tbody>
                {advisoriesPage.items.map((item) => (
                  <tr key={item.expressionId}>
                    <td className="mono">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span>{item.expressionId.slice(0, 8)}</span>
                        {item.lifecycleStatus !== 'active' && (
                          <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                            {t(`lifecycle.${item.lifecycleStatus}`)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="mono">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span>{item.conceptId.slice(0, 8)}</span>
                        {item.conceptLifecycleStatus !== 'active' && (
                          <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                            {t(`lifecycle.${item.conceptLifecycleStatus}`)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="mono">
                      <strong>{item.text}</strong>
                    </td>
                    <td>
                      {item.language} · {t(`termRole.${item.role}`)}
                    </td>
                    <td>
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.25rem' }}>
                        {item.flags.map((flag) => (
                          <span key={flag} className="tag tag-amber mono">
                            {t(`quality.flag.${flag}`)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      <Link
                        href={`/library?concept=${encodeURIComponent(item.conceptId)}`}
                        className="btn btn-sm"
                      >
                        {t('quality.inspectLibrary')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {activeTab === 'protected' && (
        <div className="table-wrap">
          {protectedPage.items.length === 0 ? (
            <div className="empty-state" data-testid="quality-empty-protected">
              <p>{t('quality.emptyProtected')}</p>
            </div>
          ) : (
            <table className="data-table" data-testid="quality-table-protected">
              <thead>
                <tr>
                  <th>{t('quality.expressionId')}</th>
                  <th>{t('quality.conceptId')}</th>
                  <th>{t('quality.protectedText')}</th>
                  <th>{t('quality.assertionId')}</th>
                  <th>{t('quality.assertedAt')}</th>
                  <th>{t('quality.action')}</th>
                </tr>
              </thead>
              <tbody>
                {protectedPage.items.map((item) => (
                  <tr key={`${item.expressionId}:${item.assertionId}`}>
                    <td className="mono">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span>{item.expressionId.slice(0, 8)}</span>
                        {item.lifecycleStatus !== 'active' && (
                          <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                            {t(`lifecycle.${item.lifecycleStatus}`)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="mono">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span>{item.conceptId.slice(0, 8)}</span>
                        {item.conceptLifecycleStatus !== 'active' && (
                          <span className="tag tag-amber" data-testid="quality-lifecycle-badge">
                            {t(`lifecycle.${item.conceptLifecycleStatus}`)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="mono">
                      <strong>{item.text}</strong>
                    </td>
                    <td className="mono">
                      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                        <span>{item.assertionId.slice(0, 8)}</span>
                        {item.assertionStatus === 'revoked' && (
                          <span className="tag tag-danger" data-testid="quality-assertion-status-badge">
                            {t('quality.assertionStatus.revoked')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="small muted">{item.assertedAt}</td>
                    <td>
                      <Link
                        href={`/library?concept=${encodeURIComponent(item.conceptId)}`}
                        className="btn btn-sm"
                      >
                        {t('quality.inspectLibrary')}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {activePageMeta.totalPages > 1 && (
        <div className="row-inline" style={{ justifyContent: 'space-between' }} data-testid="quality-pagination">
          <span className="muted small">
            {t('quality.page').replace('{page}', String(activePageMeta.currentPage)).replace('{pages}', String(activePageMeta.totalPages)).replace('{count}', String(activePageMeta.totalItems)).replace('{size}', String(QUALITY_INSPECTOR_PAGE_SIZE))}
          </span>
          <div className="row-inline">
            <button
              type="button"
              className="btn btn-sm"
              disabled={activePageMeta.currentPage <= 1}
              onClick={() => setCurrentTabPage(activePageMeta.currentPage - 1)}
            >
              {t('quality.prev')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={activePageMeta.currentPage >= activePageMeta.totalPages}
              onClick={() => setCurrentTabPage(activePageMeta.currentPage + 1)}
            >
              {t('quality.next')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
