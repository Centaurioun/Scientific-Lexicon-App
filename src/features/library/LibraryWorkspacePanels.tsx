'use client';

import type { Dispatch, SetStateAction } from 'react';
import type { LibraryLanguageFilter, LookupMode } from '@/application/library';
import type { TerminologyRetrievalReport } from '@/application/semantic-similarity';
import { EXPRESSION_ROLES, type ExpressionRole, type LibrarySnapshot } from '@/domain/schema';

export type LexiconPrimaryView = 'concepts' | 'expressions' | 'duplicates' | 'graph';

/** Display-only snapshot summary; never reads or mutates persistence. */
export function LibraryMetrics({ snapshot, duplicateClusterCount }: {
  snapshot: LibrarySnapshot;
  duplicateClusterCount: number;
}) {
  return (
    <div className="metrics-strip">
      <div className="metric-chip" data-testid="library-revision">
        <span>Revision</span>
        <strong>Rev {snapshot.libraryRevision}</strong>
      </div>
      <div className="metric-chip">
        <span>Concepts</span>
        <strong>{snapshot.concepts.length}</strong>
      </div>
      <div className="metric-chip">
        <span>Expressions</span>
        <strong>{snapshot.expressions.length}</strong>
      </div>
      <div className="metric-chip">
        <span>Relations</span>
        <strong>{snapshot.relations.length}</strong>
      </div>
      <div className="metric-chip">
        <span>Duplicate clusters</span>
        <strong data-testid="duplicate-cluster-count">
          {duplicateClusterCount}
        </strong>
      </div>
      <div className="metric-chip">
        <span>User-confirmed</span>
        <strong>{snapshot.assertions.length}</strong>
      </div>
      <div className="metric-chip">
        <span>Retained sources</span>
        <strong>{snapshot.documents.length}</strong>
      </div>
    </div>
  );
}

/** Controlled lookup filters; the workspace retains query and selection state. */
export function LibrarySearchToolbar({
  lookupMode, setLookupMode, searchQuery, setSearchQuery,
  languageFilter, setLanguageFilter, roleFilter, setRoleFilter,
  viewMode, setViewMode, storageUnavailable, duplicateClusterCount, relationCount,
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
}) {
  return (
    <div className="toolbar" style={{ alignItems: 'flex-end' }}>
      <div className="field field-grow">
        <div className="row-inline" style={{ justifyContent: 'space-between' }}>
          <label htmlFor="library-search">
            {lookupMode === 'case-insensitive-view'
              ? 'Find a term (ordinary word search · case-insensitive)'
              : 'Find a term (case & symbols preserved)'}
          </label>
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
              ? 'Switch to case-sensitive scientific lookup'
              : 'Switch to Ordinary word search (case-insensitive)'}
          </button>
        </div>
        <input
          id="library-search"
          type="search"
          className="input"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Search preferred terms and variants, e.g., TNF-α, p53, PD..."
          disabled={storageUnavailable}
        />
      </div>
    
      <div className="field">
        <label htmlFor="library-lookup-mode">Lookup mode</label>
        <select
          id="library-lookup-mode"
          className="select"
          value={lookupMode}
          onChange={(event) => setLookupMode(event.target.value as LookupMode)}
          disabled={storageUnavailable}
        >
          <option value="substring">Literal substring (case-sensitive)</option>
          <option value="exact">Exact surface (case-sensitive)</option>
          <option value="prefix">Prefix (case-sensitive)</option>
          <option value="case-insensitive-view">
            Case-insensitive view (search-only)
          </option>
        </select>
      </div>
    
      <div className="field">
        <label htmlFor="library-lang-filter">Language filter</label>
        <select
          id="library-lang-filter"
          className="select"
          value={languageFilter}
          onChange={(event) => setLanguageFilter(event.target.value as LibraryLanguageFilter)}
          disabled={storageUnavailable}
        >
          <option value="all">All languages</option>
          <option value="en">English (en / US / GB)</option>
          <option value="tr">Turkish (tr)</option>
          <option value="shared">Shared</option>
          <option value="undetermined">Undetermined</option>
        </select>
      </div>
    
      <div className="field">
        <label htmlFor="library-role-filter">Role filter</label>
        <select
          id="library-role-filter"
          className="select"
          value={roleFilter}
          onChange={(event) => setRoleFilter(event.target.value as 'all' | ExpressionRole)}
          disabled={storageUnavailable}
        >
          <option value="all">All roles</option>
          {EXPRESSION_ROLES.map((role) => (
            <option key={role} value={role}>
              {role}
            </option>
          ))}
        </select>
      </div>
    
      <div className="tabs" role="tablist" aria-label="Library view mode">
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'concepts'}
          className="tab-btn"
          onClick={() => setViewMode('concepts')}
        >
          Concepts
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'expressions'}
          className="tab-btn"
          onClick={() => setViewMode('expressions')}
        >
          Expressions
        </button>
        <button
          type="button"
          role="tab"
          data-testid="lexicon-tab-duplicates"
          aria-selected={viewMode === 'duplicates'}
          className="tab-btn"
          onClick={() => setViewMode('duplicates')}
        >
          Duplicates ({duplicateClusterCount})
        </button>
        <button
          type="button"
          role="tab"
          data-testid="lexicon-tab-graph"
          aria-selected={viewMode === 'graph'}
          className="tab-btn"
          onClick={() => setViewMode('graph')}
        >
          Relations ({relationCount})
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
          <h3>Related concepts — advisory</h3>
          <p className="small muted">{searchQueryLoading ? 'Requested: combined search — computing local query vector.' : hasEphemeralSearchQueryRecord ? 'Requested: combined search.' : 'Contextual lexical search by default.'}</p>
          {!localRuntimeReady && <p className="small muted">Load the local model in Settings → Local Models to request similarity assistance.</p>}
          <p className="small muted">Contextual matches in domain, definition or local similarity; never included in direct-match counts or automatically linked.</p>
          <div
            className="muted small"
            data-testid="lexicon-contextual-retrieval-coverage"
          >
            {contextualSearchReport.mode === 'hybrid-rrf'
              ? `Actual: Hybrid RRF (k=60) active: ${contextualSearchReport.coverage.denseIndexedCount}/${contextualSearchReport.coverage.totalEligibleCount} filter-eligible active concepts dense-indexed (${contextualSearchReport.coverage.denseMissingCount} lexical-only).`
              : `Actual: Exact & deterministic contextual lexical retrieval active across ${contextualSearchReport.coverage.totalEligibleCount} filter-eligible active concepts (direct lookup mode "${lookupMode}" above remains strict).`}
            {contextualSearchReport.denseRejectionReason && (
              <span style={{ color: 'var(--d-warning)', marginLeft: '0.35rem' }}>
                ({contextualSearchReport.denseRejectionReason})
              </span>
            )}
          </div>
        </div>
        {searchQueryLoading && <button type="button" className="btn btn-sm" data-testid="lexicon-cancel-semantic-search-btn" onClick={onCancelSemanticSearch}>Cancel local similarity</button>}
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
                ? 'Compute an ephemeral local query vector for RRF hybrid retrieval over filter-eligible Lexicon concepts'
                : 'Load the local EmbeddingGemma 2 runtime in AI Settings first'
            }
          >
            {searchQueryLoading
              ? 'Embedding query…'
              : hasEphemeralSearchQueryRecord
                ? 'Re-run local semantic RRF'
                : 'Run local semantic RRF'}
          </button>
        )}
      </div>
    
      {searchQueryError && (
        <p
          className="small"
          style={{ color: 'var(--danger)', margin: 0 }}
        >
          {searchQueryError}
        </p>
      )}
    
      {contextualSearchReport.suggestions.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No contextual or semantic concept matches above threshold for active
          language/role filters.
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
                        ? 'Exact scientific match'
                        : isExactTier
                          ? `Surface tier: ${sug.exactMatchTier}`
                          : 'Contextual / related advisory'}
                    </span>
                    {sug.matchedField && (
                      <span className="tag tag-mono">
                        Matched field: {sug.matchedField}
                      </span>
                    )}
                    <span className="tag">
                      {sug.sourceKind === 'local-embeddinggemma2-hybrid-rrf'
                        ? `RRF ${sug.rrfScore.toFixed(4)} · Local EmbeddingGemma 2`
                        : `Lexical ${sug.similarity.toFixed(3)} · Advisory`}
                    </span>
                  </div>
                  {sug.definitionText && (
                    <div className="small muted">
                      <strong>Definition:</strong>{' '}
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
                    Inspect concept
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
