'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { MAX_GLOBAL_SEARCH_QUERY_LENGTH } from './global-search-engine';
import type {
  GlobalSearchCategory,
  GlobalSearchResultCategory,
  GlobalSearchResultItem,
} from './global-search-types';
import { useOptionalGlobalSearch } from './GlobalSearchProvider';

const CATEGORY_TABS: ReadonlyArray<{
  readonly id: GlobalSearchCategory;
  readonly label: string;
}> = [
  { id: 'all', label: 'All' },
  { id: 'lexicon', label: 'Lexicon' },
  { id: 'phrasebank', label: 'Phrasebank' },
  { id: 'discover', label: 'Discover' },
  { id: 'documents', label: 'Documents' },
  { id: 'navigation', label: 'Navigation' },
];

function CategoryGlyph({ category }: { readonly category: GlobalSearchResultCategory }) {
  const code =
    category === 'lexicon'
      ? 'LX'
      : category === 'phrasebank'
        ? 'PB'
        : category === 'discover'
          ? 'DS'
          : category === 'documents'
            ? 'DOC'
            : 'GO';
  return (
    <span className="mono" style={{ fontSize: '0.68rem', fontWeight: 700 }} aria-hidden="true">
      {code}
    </span>
  );
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

function formatExactBadge(item: GlobalSearchResultItem): string | null {
  switch (item.exactMatchTier) {
    case 'exact-case-unicode':
      return 'Exact match';
    case 'case-insensitive-scientific':
      return 'Case variant';
    case 'exact-prefix':
      return 'Prefix';
    case 'exact-substring':
    case 'case-insensitive-substring':
      return 'Substring';
    case 'none':
      return null;
  }
}

export function GlobalSearchDialog() {
  const ctx = useOptionalGlobalSearch();
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const inputId = `${baseId}-input`;

  const dialogPanelRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef(false);
  const [activeIndex, setActiveIndex] = useState(0);

  const items = ctx?.response.items ?? [];
  const isOpen = ctx?.isOpen ?? false;
  const pendingConfirm = ctx?.pendingUnsavedConfirmation ?? null;

  // Reset active highlight when result set changes
  useEffect(() => {
    setActiveIndex(0);
  }, [ctx?.query, ctx?.category, ctx?.includeArchived, isOpen]);

  useEffect(() => {
    if (items.length > 0 && activeIndex >= items.length) {
      setActiveIndex(items.length - 1);
    }
  }, [activeIndex, items.length]);

  // Focus search input when dialog opens
  useEffect(() => {
    if (!isOpen) return;
    const focusInput = () => {
      inputRef.current?.focus();
    };
    if (typeof requestAnimationFrame === 'function') {
      const id = requestAnimationFrame(focusInput);
      return () => cancelAnimationFrame(id);
    }
    focusInput();
    return undefined;
  }, [isOpen]);

  // Keep active option visible inside scroll container
  useEffect(() => {
    if (!isOpen || items.length === 0) return;
    const optionId = `${baseId}-opt-${activeIndex}`;
    const el = document.getElementById(optionId);
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, baseId, isOpen, items.length]);

  const handleActivateIndex = useCallback(
    (index: number) => {
      if (!ctx) return;
      const target = items[index];
      if (!target) return;
      void ctx.selectIntent(target.intent);
    },
    [ctx, items],
  );

  // Strict modal focus trap and Escape handling
  const handleDialogKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (!ctx) return;
      if (event.nativeEvent.isComposing || isComposingRef.current) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (ctx.pendingUnsavedConfirmation) {
          ctx.cancelPendingUnsavedNavigation();
          inputRef.current?.focus();
        } else {
          ctx.closeSearch({ restoreFocus: true });
        }
        return;
      }

      if (event.key === 'Tab' && dialogPanelRef.current) {
        const focusables = getFocusableElements(dialogPanelRef.current);
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const current = document.activeElement as HTMLElement | null;
        if (event.shiftKey) {
          if (!current || current === first || !dialogPanelRef.current.contains(current)) {
            event.preventDefault();
            last.focus();
          }
        } else if (!current || current === last || !dialogPanelRef.current.contains(current)) {
          event.preventDefault();
          first.focus();
        }
      }
    },
    [ctx],
  );

  const handleInputKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (!ctx) return;
      if (event.nativeEvent.isComposing || isComposingRef.current) return;

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (items.length > 0) {
          setActiveIndex((prev) => (prev + 1) % items.length);
        }
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (items.length > 0) {
          setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
        }
      } else if (event.key === 'Enter') {
        if (pendingConfirm) return;
        event.preventDefault();
        handleActivateIndex(activeIndex);
      }
    },
    [activeIndex, ctx, handleActivateIndex, items.length, pendingConfirm],
  );

  const liveStatusMessage = useMemo(() => {
    if (!ctx || !isOpen) return '';
    if (ctx.unavailableNotice) {
      return `Target unavailable: ${ctx.unavailableNotice}`;
    }
    if (ctx.pendingUnsavedConfirmation) {
      return `Unsaved changes warning: ${ctx.pendingUnsavedConfirmation.summary}`;
    }
    if (ctx.loadingSources) {
      return 'Reading local Lexicon and Phrasebank collections.';
    }
    if (ctx.response.isEmptyQuery) {
      return `Showing ${ctx.response.items.length} workspace navigation actions. Type to search records locally.`;
    }
    const modeLabel =
      ctx.response.mode === 'hybrid-rrf'
        ? 'exact, lexical, and local semantic RRF'
        : 'exact and lexical only';
    return `Showing ${ctx.response.items.length} of ${ctx.response.totalMatchedCount} matches (${modeLabel}).`;
  }, [ctx, isOpen]);

  if (!ctx || !isOpen) {
    return null;
  }

  const activeOptionId =
    items.length > 0 && activeIndex >= 0 && activeIndex < items.length
      ? `${baseId}-opt-${activeIndex}`
      : undefined;

  const coverage = ctx.response.retrievalCoverage;
  const { availability } = ctx.response;

  return (
    <div
      className="global-search-backdrop"
      role="presentation"
      data-testid="global-search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          ctx.closeSearch({ restoreFocus: true });
        }
      }}
    >
      <div
        ref={dialogPanelRef}
        className="global-search-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Global Search and Quick Navigation"
        data-global-search-dialog="true"
        data-testid="global-search-dialog"
        onKeyDown={handleDialogKeyDown}
      >
        {/* Header & Search Input */}
        <div className="global-search-header">
          <div className="global-search-input-wrap">
            <span className="global-search-icon" aria-hidden="true">
              ⌕
            </span>
            <label htmlFor={inputId} className="sr-only">
              Search Lexicon, Phrasebank, Discover candidates, documents, or workspaces
            </label>
            <input
              ref={inputRef}
              id={inputId}
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls={listboxId}
              aria-activedescendant={activeOptionId}
              aria-autocomplete="list"
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_GLOBAL_SEARCH_QUERY_LENGTH}
              className="global-search-input"
              placeholder="Search concepts, expressions, phrases, rules, candidates, or workspaces..."
              value={ctx.query}
              data-testid="global-search-input"
              onChange={(event) => ctx.setQuery(event.target.value)}
              onCompositionStart={() => {
                isComposingRef.current = true;
              }}
              onCompositionEnd={() => {
                isComposingRef.current = false;
              }}
              onKeyDown={handleInputKeyDown}
            />
            {ctx.query.length > 0 && (
              <button
                type="button"
                className="global-search-icon-btn"
                aria-label="Clear search query"
                onClick={() => {
                  ctx.setQuery('');
                  inputRef.current?.focus();
                }}
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-label="Close Global Search"
            data-testid="global-search-close"
            onClick={() => ctx.closeSearch({ restoreFocus: true })}
          >
            Esc
          </button>
        </div>

        {/* Category Filter Strip */}
        <div
          className="global-search-filters"
          role="group"
          aria-label="Filter search categories"
        >
          <div className="global-search-tabs">
            {CATEGORY_TABS.map((tab) => {
              const count = ctx.response.categoryCounts[tab.id];
              const isSelected = ctx.category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  className={
                    isSelected
                      ? 'global-search-tab active'
                      : 'global-search-tab'
                  }
                  aria-pressed={isSelected}
                  data-testid={`global-search-category-${tab.id}`}
                  onClick={() => ctx.setCategory(tab.id)}
                >
                  <span>{tab.label}</span>
                  <span className="global-search-count">{count}</span>
                </button>
              );
            })}
          </div>

          <div className="global-search-toggles">
            <label className="global-search-toggle-label">
              <input
                type="checkbox"
                checked={ctx.includeArchived}
                data-testid="global-search-include-archived"
                onChange={(event) => ctx.setIncludeArchived(event.target.checked)}
              />
              <span>Include archived</span>
            </label>

            <label
              className={
                ctx.semanticStatus.available
                  ? 'global-search-toggle-label'
                  : 'global-search-toggle-label disabled'
              }
              title={
                ctx.semanticStatus.reason ??
                'Opt in to local EmbeddingGemma 2 asymmetric retrieval with Reciprocal Rank Fusion (advisory)'
              }
            >
              <input
                type="checkbox"
                checked={ctx.semanticStatus.enabled}
                disabled={!ctx.semanticStatus.available}
                data-testid="global-search-semantic-toggle"
                onChange={(event) => ctx.setSemanticOptIn(event.target.checked)}
              />
              <span>
                Combined search (local semantic RRF)
                {ctx.semanticStatus.embeddingInFlight ? ' (embedding...)' : ''}
              </span>
            </label>
          </div>
        </div>

        {/* Truthful Mode & Collection Availability Bar */}
        <div className="global-search-meta-bar" data-testid="global-search-mode-bar">
          <span>
            {ctx.response.isEmptyQuery
              ? 'Quick navigation · No search history stored'
              : ctx.response.mode === 'hybrid-rrf'
                ? `Hybrid RRF (${ctx.response.spaceIdentity?.backend?.toUpperCase() ?? 'LOCAL'} · advisory)`
                : 'Exact & lexical search (offline local)'}
          </span>
          {!ctx.response.isEmptyQuery && (
            <span className="muted" data-testid="global-search-requested-method">
              Requested: {ctx.semanticStatus.enabled ? 'Combined search' : 'Exact + lexical'}
            </span>
          )}
          {!ctx.response.isEmptyQuery && ctx.semanticStatus.enabled && ctx.response.mode !== 'hybrid-rrf' && (
            <span className="muted" data-testid="global-search-fallback-reason">
              {ctx.semanticStatus.embeddingInFlight ? 'Local query embedding in progress; current results are lexical.'
                : ctx.semanticStatus.error ? 'Local embedding failed; showing lexical results.'
                : 'No compatible query/vector contribution yet; current results are lexical.'}
            </span>
          )}
          {!ctx.response.isEmptyQuery && coverage && ctx.semanticStatus.enabled && (
            <span className="muted">
              Dense coverage: {coverage.denseIndexedCount}/{coverage.denseEligibleCount}
              {coverage.denseMissingCount > 0
                ? ` (${coverage.denseMissingCount} lexical-only)`
                : ''}
              {coverage.denseStaleCount > 0
                ? ` (${coverage.denseStaleCount} stale omitted)`
                : ''}
            </span>
          )}
          {!ctx.semanticStatus.available && ctx.semanticStatus.reason && (
            <span className="muted">{ctx.semanticStatus.reason} <button type="button" className="btn btn-sm" onClick={() => void ctx.selectIntent({ kind: 'settings-panel', route: '/settings', panel: 'search-preferences', label: 'Search Preferences' })}>Search setup</button></span>
          )}
        </div>

        {/* Collection Read Failure Notices (Fail-Closed) */}
        {(availability.lexicon === 'unavailable' ||
          availability.phrasebank === 'unavailable') && (
          <div
            className="global-search-notice warning"
            role="status"
            data-testid="global-search-availability-notice"
          >
            <span aria-hidden="true" style={{ fontWeight: 700 }}>!</span>
            <div>
              {availability.lexicon === 'unavailable' && (
                <div>
                  Lexicon &amp; retained metadata unavailable:{' '}
                  {availability.lexiconError ?? 'canonical read failed.'}
                </div>
              )}
              {availability.phrasebank === 'unavailable' && (
                <div>
                  Phrasebank unavailable:{' '}
                  {availability.phrasebankError ?? 'verified read failed.'}
                </div>
              )}
            </div>
          </div>
        )}

        {ctx.semanticStatus.error && (
          <div className="global-search-notice warning" role="status">
            <span aria-hidden="true" style={{ fontWeight: 700 }}>!</span>
            <span>{ctx.semanticStatus.error}</span>
          </div>
        )}

        {/* Target Unavailable Notice */}
        {ctx.unavailableNotice && (
          <div
            className="global-search-notice danger"
            role="alert"
            data-testid="global-search-unavailable-notice"
          >
            <span aria-hidden="true" style={{ fontWeight: 700 }}>!</span>
            <span style={{ flex: 1 }}>{ctx.unavailableNotice}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => ctx.clearUnavailableNotice()}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Inline Unsaved Changes Navigation Guard */}
        {pendingConfirm && (
          <div
            className="global-search-unsaved-confirm"
            role="region"
            aria-label="Confirm leaving unsaved workspace changes"
            data-testid="global-search-unsaved-confirm"
          >
            <div className="row-inline" style={{ alignItems: 'flex-start' }}>
              <span aria-hidden="true" style={{ fontWeight: 700, flexShrink: 0 }}>!</span>
              <div className="stack-xs" style={{ flex: 1 }}>
                <strong>Unsaved changes in current workspace</strong>
                <p className="small" style={{ margin: 0 }}>
                  {pendingConfirm.summary} Navigating away will leave these unsaved
                  changes without saving automatically.
                </p>
              </div>
            </div>
            <div className="row-inline" style={{ justifyContent: 'flex-end', marginTop: '0.6rem' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid="global-search-unsaved-stay"
                onClick={() => {
                  ctx.cancelPendingUnsavedNavigation();
                  inputRef.current?.focus();
                }}
              >
                Stay on current page
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                data-testid="global-search-unsaved-leave"
                onClick={() => {
                  void ctx.confirmPendingUnsavedNavigation();
                }}
              >
                Leave without saving
              </button>
            </div>
          </div>
        )}

        {/* Screen-Reader Polite Live Status */}
        <div
          className="sr-only"
          aria-live="polite"
          aria-atomic="true"
          data-testid="global-search-live-status"
        >
          {liveStatusMessage}
        </div>

        {/* Results Listbox */}
        <div
          id={listboxId}
          role="listbox"
          aria-label="Global search results"
          className="global-search-results"
          data-testid="global-search-results"
        >
          {ctx.loadingSources && items.length === 0 ? (
            <div className="global-search-empty">
              Reading local workspace records...
            </div>
          ) : items.length === 0 ? (
            <div className="global-search-empty" data-testid="global-search-empty">
              {ctx.response.isEmptyQuery
                ? 'No navigation entries available for this filter.'
                : `No matching records found for "${ctx.query.trim()}".`}
              {!ctx.includeArchived && ctx.response.archivedExcludedCount > 0 && (
                <div className="small muted" style={{ marginTop: '0.35rem' }}>
                  {ctx.response.archivedExcludedCount} archived or inactive item
                  {ctx.response.archivedExcludedCount === 1 ? '' : 's'} excluded — enable
                  &ldquo;Include archived&rdquo; to inspect them.
                </div>
              )}
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === activeIndex;
              const exactBadge = formatExactBadge(item);
              const optionId = `${baseId}-opt-${idx}`;
              return (
                <div
                  key={item.id}
                  id={optionId}
                  role="option"
                  aria-selected={isSelected}
                  className={
                    isSelected
                      ? 'global-search-option active'
                      : 'global-search-option'
                  }
                  data-testid="global-search-option"
                  data-result-kind={item.recordKind}
                  data-result-id={item.id}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => handleActivateIndex(idx)}
                >
                  <div className="global-search-option-icon">
                    <CategoryGlyph category={item.category} />
                  </div>
                  <div className="global-search-option-body">
                    <div className="global-search-option-top">
                      <span className="global-search-option-title">{item.title}</span>
                      <div className="global-search-option-badges">
                        <span className="tag">{item.badgeLabel}</span>
                        {item.language && item.language !== 'undetermined' && (
                          <span className="tag tag-mono">{item.language}</span>
                        )}
                        {item.protectedForm && (
                          <span className="tag">Protected</span>
                        )}
                        {exactBadge && (
                          <span className="tag tag-accent">{exactBadge}</span>
                        )}
                        {item.denseRank !== null && (
                          <span className="tag">Semantic RRF</span>
                        )}
                      </div>
                    </div>
                    <div className="global-search-option-sub">
                      {item.subtitle}
                    </div>
                    {item.matchedField === 'definition' || item.matchedField === 'domain' ? (
                      <div className="global-search-option-match-note">
                        Matched in {item.matchedField === 'domain' ? 'subject field' : 'definition'}
                      </div>
                    ) : null}
                  </div>
                  <div className="global-search-option-action" aria-hidden="true">
                    →
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer & Pagination */}
        <div className="global-search-footer">
          <div className="small muted">
            {ctx.response.isEmptyQuery
              ? `${ctx.response.totalMatchedCount} read-only destinations`
              : `Showing ${items.length} of ${ctx.response.totalMatchedCount} match${
                  ctx.response.totalMatchedCount === 1 ? '' : 'es'
                }`}
          </div>
          <div className="row-inline">
            {ctx.response.hasMore && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid="global-search-show-more"
                onClick={() => ctx.showMoreResults()}
              >
                Show more ({ctx.response.totalMatchedCount - items.length} remaining)
              </button>
            )}
            <span className="small muted global-search-hints">
              ↑↓ navigate · Enter open · Esc close
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
