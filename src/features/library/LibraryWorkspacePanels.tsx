'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentRetrievalRejection } from '@/features/ui-locale/retrieval-copy';
import { ContextualHelp } from '@/components/ContextualHelp';

import { useRef, type Dispatch, type SetStateAction } from 'react';
import type { LibraryLanguageFilter, LookupMode } from '@/application/library';
import type { TerminologyRetrievalReport } from '@/application/semantic-similarity';
import { EXPRESSION_ROLES, type ExpressionRole, type LibrarySnapshot } from '@/domain/schema';

export type LexiconPrimaryView = 'concepts' | 'expressions' | 'duplicates' | 'graph' | 'ai-review';

/** Display-only snapshot summary; never reads or mutates persistence. */
export function LibraryMetrics({ snapshot, duplicateClusterCount }: {
  snapshot: LibrarySnapshot;
  duplicateClusterCount: number;
}) {
  const { t } = useUiLocale();
  return (
    <div className="metrics-strip">
      <div className="metric-chip" data-testid="library-revision">
        <span>{t('lexicon.b03.revision')}</span>
        <strong>Rev {snapshot.libraryRevision}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('lexicon.b03.concepts')}</span>
        <strong>{snapshot.concepts.length}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('lexicon.b03.expressions')}</span>
        <strong>{snapshot.expressions.length}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('lexicon.b03.relations')}</span>
        <strong>{snapshot.relations.length}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('lexicon.b03.duplicateClusters')}</span>
        <strong data-testid="duplicate-cluster-count">
          {duplicateClusterCount}
        </strong>
      </div>
      <div className="metric-chip">
        <span>{t('lexicon.b03.userConfirmed')}</span>
        <strong>{snapshot.assertions.length}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('lexicon.b03.retainedSources')}</span>
        <strong>{snapshot.documents.length}</strong>
      </div>
    </div>
  );
}

/** Controlled lookup filters; the workspace retains query and selection state. */
export function LibrarySearchToolbar({
  lookupMode, setLookupMode, searchQuery, setSearchQuery,
  languageFilter, setLanguageFilter, roleFilter, setRoleFilter,
  viewMode, setViewMode, storageUnavailable, duplicateClusterCount, relationCount, inboxPendingCount = 0,
}: {
  lookupMode: LookupMode;
  setLookupMode: Dispatch<SetStateAction<LookupMode>>;
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  languageFilter: LibraryLanguageFilter;
  setLanguageFilter: (value: LibraryLanguageFilter) => void;
  roleFilter: ExpressionRole | 'all';
  setRoleFilter: (value: ExpressionRole | 'all') => void;
  viewMode: LexiconPrimaryView;
  setViewMode: (value: LexiconPrimaryView) => void;
  storageUnavailable: boolean;
  duplicateClusterCount: number;
  relationCount: number;
  inboxPendingCount?: number;
}) {
  const { t, locale } = useUiLocale();
  const searchInput = useRef<HTMLInputElement>(null);
  const hasFilters = searchQuery !== '' || languageFilter !== 'all' || roleFilter !== 'all';
  return (
    <div className="toolbar" style={{ alignItems: 'flex-end' }}>
      <div className="field field-grow">
        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
          <label htmlFor="library-search">
            {lookupMode === 'case-insensitive-view'
              ? (t('lexicon.b03.findATermOrdinaryWordSearch'))
              : (t('lexicon.b03.findATermCaseSymbolsPreserved'))}
          </label>
          <ContextualHelp label={t('lexicon.b03.aboutScientificLookup')}
            description={t('lexicon.b03.exactScientificLookupPreservesCaseAnd')}
            example={t('lexicon.b03.p53AndP53OrCd4And')}/>
          <button
            type="button"
            className="btn btn-sm btn-subtle"
            data-testid="lexicon-exact-scientific-match-toggle"
            disabled={storageUnavailable}
            onClick={() =>
              setLookupMode((prev) =>
                prev === 'case-insensitive-view' ? 'substring' : 'case-insensitive-view',
              )
            }
          >
            {lookupMode === 'case-insensitive-view'
              ? (t('lexicon.b03.switchToCaseSensitiveScientificLookup'))
              : (t('lexicon.b03.switchToOrdinaryWordSearchCase'))}
          </button>
        </div>
        <input
          ref={searchInput}
          id="library-search"
          type="search"
          className="input"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder={t('lexicon.b03.searchPreferredTermsAndVariantsE')}
          disabled={storageUnavailable}
        />
      </div>
    
      <div className="field">
        <label htmlFor="library-lookup-mode">{t('lexicon.b03.lookupMode')}</label>
        <select
          id="library-lookup-mode"
          className="select"
          value={lookupMode}
          onChange={(event) => setLookupMode(event.target.value as LookupMode)}
          disabled={storageUnavailable}
        >
          <option value="substring">{t('lexicon.b03.literalSubstringCaseSensitive')}</option>
          <option value="exact">{t('lexicon.b03.exactSurfaceCaseSensitive')}</option>
          <option value="prefix">{t('lexicon.b03.prefixCaseSensitive')}</option>
          <option value="case-insensitive-view">
            {t('lexicon.b03.caseInsensitiveViewSearchOnly')}
          </option>
        </select>
      </div>
    
      <div className="field">
        <label htmlFor="library-lang-filter">{t('lexicon.b03.languageFilter')}</label>
        <select
          id="library-lang-filter"
          className="select"
          value={languageFilter}
          onChange={(event) => setLanguageFilter(event.target.value as LibraryLanguageFilter)}
          disabled={storageUnavailable}
        >
          <option value="all">{t('lexicon.b03.allLanguages')}</option>
          <option value="en">{t('lexicon.b03.englishEnUsGb')}</option>
          <option value="tr">{t('lexicon.b03.turkishTr')}</option>
          <option value="shared">{t('lexicon.b03.shared')}</option>
          <option value="undetermined">{t('lexicon.b03.undetermined')}</option>
        </select>
      </div>
    
      <div className="field">
        <label htmlFor="library-role-filter">{t('lexicon.b03.roleFilter')}</label>
        <select
          id="library-role-filter"
          className="select"
          value={roleFilter}
          onChange={(event) => setRoleFilter(event.target.value as 'all' | ExpressionRole)}
          disabled={storageUnavailable}
        >
          <option value="all">{t('lexicon.b03.allRoles')}</option>
          {EXPRESSION_ROLES.map((role) => (
            <option key={role} value={role}>
              {t(`termRole.${role}`)}
            </option>
          ))}
        </select>
      </div>
    
      {hasFilters && (viewMode === 'concepts' || viewMode === 'expressions') && (
        <button
          type="button"
          className="btn btn-sm"
          disabled={storageUnavailable}
          data-testid="lexicon-reset-filters"
          onClick={() => {
            setSearchQuery('');
            setLanguageFilter('all');
            setRoleFilter('all');
            searchInput.current?.focus();
          }}
        >
          {locale === 'tr' ? 'Aramayı ve filtreleri temizle' : 'Clear search and filters'}
        </button>
      )}

      <div className="tabs" role="tablist" aria-label={t('lexicon.b03.libraryViewMode')}>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'concepts'}
          className="tab-btn"
          onClick={() => setViewMode('concepts')}
        >
          {t('lexicon.b03.concepts')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'expressions'}
          className="tab-btn"
          onClick={() => setViewMode('expressions')}
        >
          {t('lexicon.b03.expressions')}
        </button>
        <button
          type="button"
          role="tab"
          data-testid="lexicon-tab-duplicates"
          aria-selected={viewMode === 'duplicates'}
          className="tab-btn"
          onClick={() => setViewMode('duplicates')}
        >
          {t('lexicon.b03.duplicates')} ({duplicateClusterCount})
        </button>
        <button
          type="button"
          role="tab"
          data-testid="lexicon-tab-graph"
          aria-selected={viewMode === 'graph'}
          className="tab-btn"
          onClick={() => setViewMode('graph')}
        >
          {t('lexicon.b03.relations')} ({relationCount})
        </button>
        <button
          type="button"
          role="tab"
          data-testid="lexicon-tab-ai-review"
          aria-selected={viewMode === 'ai-review'}
          className="tab-btn"
          onClick={() => setViewMode('ai-review')}
        >
          {locale === 'tr' ? 'AI İnceleme & Gelen Kutusu' : 'Review with AI & Inbox'}
          {inboxPendingCount > 0 ? ` (${inboxPendingCount})` : ''}
        </button>
      </div>
    </div>
  );
}

/** Read-only retrieval report; inference and focus decisions remain in the workspace. */
export function LibraryContextualResults({
  contextualSearchReport, lookupMode, canEmbedFocusedQuery, hasSearchQuery,
  localRuntimeReady, searchQueryLoading, searchQueryError,
  hasEphemeralSearchQueryRecord, onRunSemanticSearch, onCancelSemanticSearch, onInspectConcept,
}: {
  contextualSearchReport: TerminologyRetrievalReport;
  lookupMode: LookupMode;
  canEmbedFocusedQuery: boolean;
  hasSearchQuery: boolean;
  localRuntimeReady: boolean;
  searchQueryLoading: boolean;
  searchQueryError: string | null;
  hasEphemeralSearchQueryRecord: boolean;
  onRunSemanticSearch: () => void;
  onCancelSemanticSearch: () => void;
  onInspectConcept: (conceptId: string, expressionId: string | null | undefined) => void;
}) {
  const { t, locale } = useUiLocale();
  return (
    <div
      className="collapsible-drawer stack-sm"
      data-testid="lexicon-contextual-retrieval-panel"
    >
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          gap: '0.5rem',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h3>{t('lexicon.b03.relatedConceptsAdvisory')}</h3>
          <p className="small muted">{searchQueryLoading ? t('retrieval.requestedComputing') : hasEphemeralSearchQueryRecord ? t('retrieval.requestedCombined') : t('retrieval.defaultContextual')}</p>
          {!localRuntimeReady && <p className="small muted">{t('retrieval.loadModelBody')}</p>}
          <p className="small muted">{t('retrieval.contextBody')}</p>
          <div
            className="muted small"
            data-testid="lexicon-contextual-retrieval-coverage"
          >
            {contextualSearchReport.mode === 'hybrid-rrf'
              ? t('retrieval.contextHybrid').replace('{indexed}', String(contextualSearchReport.coverage.denseIndexedCount)).replace('{total}', String(contextualSearchReport.coverage.totalEligibleCount)).replace('{missing}', String(contextualSearchReport.coverage.denseMissingCount))
              : t('retrieval.contextLexical').replace('{total}', String(contextualSearchReport.coverage.totalEligibleCount)).replace('{mode}', String(lookupMode))}
            {contextualSearchReport.denseRejectionReason && (
              <span style={{ color: 'var(--d-warning)', marginLeft: '0.35rem' }}>
                ({presentRetrievalRejection(locale, contextualSearchReport.denseRejectionReason)})
              </span>
            )}
          </div>
        </div>
        {searchQueryLoading && <button type="button" className="btn btn-sm" data-testid="lexicon-cancel-semantic-search-btn" onClick={onCancelSemanticSearch}>{t('retrieval.cancel')}</button>}
        {canEmbedFocusedQuery && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="lexicon-run-semantic-search-btn"
            disabled={
              !localRuntimeReady ||
              !hasSearchQuery ||
              searchQueryLoading
            }
            onClick={() => void onRunSemanticSearch()}
            title={
              localRuntimeReady
                ? t('retrieval.contextHelp')
                : t('retrieval.loadHelp')
            }
          >
            {searchQueryLoading
              ? t('retrieval.embedding')
              : hasEphemeralSearchQueryRecord
                ? t('retrieval.rerunSemantic')
                : t('retrieval.runSemantic')}
          </button>
        )}
      </div>
    
      {searchQueryError && (
        <p
          className="small"
          style={{ color: 'var(--danger)', margin: 0 }}
        >
          {searchQueryError === 'Local similarity request cancelled; contextual lexical results remain.' ? t('notice.search.cancelled') : t('retrieval.queryFailed')}
        </p>
      )}
    
      {contextualSearchReport.suggestions.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          {t('retrieval.noneFiltered')}
        </p>
      ) : (
        <div className="stack-xs">
          {contextualSearchReport.suggestions.map((sug) => {
            const isExactTier = sug.exactMatchTier !== 'none';
            return (
              <div
                key={sug.conceptId}
                data-testid={`lexicon-contextual-hit-${sug.conceptId}`}
                className="row-inline"
                style={{
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '0.5rem',
                  flexWrap: 'wrap',
                  padding: '0.45rem 0.6rem',
                  borderRadius: '4px',
                  backgroundColor: '#ffffff',
                  border: '1px solid var(--d-border)',
                  fontSize: '0.8rem',
                }}
              >
                <div className="stack-xs" style={{ flex: 1, minWidth: '220px' }}>
                  <div
                    className="row-inline"
                    style={{ gap: '0.35rem', flexWrap: 'wrap' }}
                  >
                    <strong>{sug.preferredLabel}</strong>
                    <span className="muted">({sug.domain})</span>
                    <span
                      className="tag"
                      style={
                        sug.exactCaseMatched
                          ? {
                              backgroundColor: '#dcfce7',
                              color: '#166534',
                              fontWeight: 600,
                            }
                          : isExactTier
                            ? {
                                backgroundColor: '#eff6ff',
                                color: '#1e40af',
                              }
                            : undefined
                      }
                    >
                      {sug.exactCaseMatched
                        ? t('retrieval.exact')
                        : isExactTier
                          ? t('retrieval.surfaceTier') + ' ' + t(`retrieval.tier.${sug.exactMatchTier}`)
                          : t('retrieval.contextAdvisory')}
                    </span>
                    {sug.matchedField && (
                      <span className="tag tag-mono">
                        {t('retrieval.field')} {t(`retrieval.fieldLabel.${sug.matchedField}`)}
                      </span>
                    )}
                    <span className="tag">
                      {sug.sourceKind === 'local-embeddinggemma2-hybrid-rrf'
                        ? `RRF ${sug.rrfScore.toFixed(4)} · ${t('retrieval.localModelLabel')}`
                        : `${t('retrieval.lexical')} ${sug.similarity.toFixed(3)} · ${t('retrieval.lexicalAdvisory')}`}
                    </span>
                  </div>
                  {sug.definitionText && (
                    <div className="small muted">
                      <strong>{t('lexicon.storedDefinition')}:</strong>{' '}
                      {sug.definitionText.length > 150
                        ? `${sug.definitionText.slice(0, 150)}…`
                        : sug.definitionText}
                    </div>
                  )}
                </div>
                <div className="row-inline" style={{ gap: '0.35rem' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid={`lexicon-contextual-inspect-${sug.conceptId}`}
                    onClick={() => onInspectConcept(sug.conceptId, sug.expressionId)}
                  >
                    {t('retrieval.inspect')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
