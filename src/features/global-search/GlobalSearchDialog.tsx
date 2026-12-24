'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { MAX_GLOBAL_SEARCH_QUERY_LENGTH } from './global-search-engine';
import type {
  GlobalSearchResultItem,
} from './global-search-types';
import { useOptionalGlobalSearchSelector } from './GlobalSearchProvider';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { SEARCH_COPY, readinessMessage } from './terminology-search-copy';
import { ContextualHelp } from '@/components/ContextualHelp';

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

function formatExactBadge(item: GlobalSearchResultItem, copy: typeof SEARCH_COPY.en): string | null {
  switch (item.exactMatchTier) {
    case 'exact-case-unicode':
      return copy.exact;
    case 'case-insensitive-scientific':
      return copy.caseVariant;
    case 'exact-prefix':
      return copy.prefix;
    case 'exact-substring':
    case 'case-insensitive-substring':
      return copy.substring;
    case 'none':
      return null;
  }
}

export const GlobalSearchDialog = React.memo(function GlobalSearchDialog() {
  const isOpen = useOptionalGlobalSearchSelector((s) => s.isOpen) ?? false;
  if (!isOpen) {
    return null;
  }
  return <GlobalSearchDialogContent />;
});

function GlobalSearchDialogContent() {
  const ctx = useOptionalGlobalSearchSelector((s) => ({
    isOpen: s.isOpen,
    query: s.query,
    category: s.category,
    includeArchived: s.includeArchived,
    loadingSources: s.loadingSources,
    response: s.response,
    semanticStatus: s.semanticStatus,
    unavailableNotice: s.unavailableNotice,
    pendingUnsavedConfirmation: s.pendingUnsavedConfirmation,
    closeSearch: s.closeSearch,
    setQuery: s.setQuery,
    setIncludeArchived: s.setIncludeArchived,
    setSemanticOptIn: s.setSemanticOptIn,
    showMoreResults: s.showMoreResults,
    selectIntent: s.selectIntent,
    confirmPendingUnsavedNavigation: s.confirmPendingUnsavedNavigation,
    cancelPendingUnsavedNavigation: s.cancelPendingUnsavedNavigation,
    clearUnavailableNotice: s.clearUnavailableNotice,
  }));
  const { locale } = useUiLocale();
  const copy = SEARCH_COPY[locale];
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
    if (ctx.unavailableNotice) return copy.targetUnavailable;
    if (ctx.pendingUnsavedConfirmation) return copy.unsaved;
    if (ctx.loadingSources) return copy.loading;
    if (ctx.response.isEmptyQuery) return copy.prompt;
    const actualMethod = ctx.response.mode === 'hybrid-rrf' ? copy.combined : copy.lexical;
    return copy.count(ctx.response.items.length,ctx.response.totalMatchedCount) + ' — ' + actualMethod;
  }, [ctx,isOpen,copy]);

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
        aria-label={copy.title}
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
              {copy.title}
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
              placeholder={copy.placeholder}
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
                aria-label={copy.clear}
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
            aria-label={copy.close}
            data-testid="global-search-close"
            onClick={() => ctx.closeSearch({ restoreFocus: true })}
          >
            Esc
          </button>
        </div>

        <div className="global-search-filters" role="group" aria-label={copy.options}>
          <div className="global-search-toggles">
            <label className="global-search-toggle-label">
              <input type="checkbox" checked={ctx.includeArchived} data-testid="global-search-include-archived"
                onChange={event=>ctx.setIncludeArchived(event.target.checked)} />
              <span>{copy.archived}</span>
            </label>
            <label className={ctx.semanticStatus.available?'global-search-toggle-label':'global-search-toggle-label disabled'}>
              <input type="checkbox" checked={ctx.semanticStatus.enabled} disabled={!ctx.semanticStatus.available}
                data-testid="global-search-semantic-toggle" onChange={event=>ctx.setSemanticOptIn(event.target.checked)} />
              <span>{copy.semantic}</span>
            </label>
            <ContextualHelp label={copy.semanticHelpLabel} description={copy.semanticHelp} example={copy.semanticExample}/>
          </div>
        </div>
        <div className="global-search-meta-bar" data-testid="global-search-mode-bar">
          <span>{ctx.response.isEmptyQuery ? copy.noHistory : ctx.response.mode==='hybrid-rrf' ? copy.combined : copy.lexical}</span>
          {!ctx.response.isEmptyQuery && <span className="muted" data-testid="global-search-requested-method">
            {copy.requested}: {ctx.semanticStatus.enabled ? copy.semantic : copy.lexicalShort}
          </span>}
          {!ctx.response.isEmptyQuery && ctx.semanticStatus.enabled && ctx.response.mode!=='hybrid-rrf' && (
            <span className="muted" data-testid="global-search-fallback-reason">{ctx.semanticStatus.embeddingInFlight ? copy.pending : ctx.semanticStatus.error ? copy.failed : copy.fallback}</span>
          )}
          <span className="muted" data-testid="global-search-readiness" data-readiness={ctx.semanticStatus.readiness.reason}>
            {readinessMessage(locale,ctx.semanticStatus.readiness.reason)}
            {ctx.semanticStatus.readiness.eligible!==null&&ctx.semanticStatus.readiness.indexed!==null ?
              ` · ${ctx.semanticStatus.readiness.indexed}/${ctx.semanticStatus.readiness.eligible}` : ''}
          </span>
          {!ctx.response.isEmptyQuery && coverage && ctx.semanticStatus.enabled && <span className="muted">
            {copy.coverage}: {coverage.denseIndexedCount}/{coverage.denseEligibleCount}
          </span>}
        </div>
        {!ctx.loadingSources&&availability.lexicon==='unavailable' && (
          <div className="global-search-notice warning" role="status" data-testid="global-search-availability-notice">{copy.unavailable}</div>
        )}
        {ctx.semanticStatus.error && <div className="global-search-notice warning" role="status">{copy.failed}</div>}

        {/* Target Unavailable Notice */}
        {ctx.unavailableNotice && (
          <div
            className="global-search-notice danger"
            role="alert"
            data-testid="global-search-unavailable-notice"
          >
            <span aria-hidden="true" style={{ fontWeight: 700 }}>!</span>
            <span style={{ flex: 1 }}>{copy.targetUnavailable}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => ctx.clearUnavailableNotice()}
            >
              {copy.dismiss}
            </button>
          </div>
        )}

        {/* Inline Unsaved Changes Navigation Guard */}
        {pendingConfirm && (
          <div
            className="global-search-unsaved-confirm"
            role="region"
            aria-label={copy.unsaved}
            data-testid="global-search-unsaved-confirm"
          >
            <div className="row-inline" style={{ alignItems: 'flex-start' }}>
              <span aria-hidden="true" style={{ fontWeight: 700, flexShrink: 0 }}>!</span>
              <div className="stack-xs" style={{ flex: 1 }}>
                <strong>{copy.unsaved}</strong>
                <p className="small" style={{ margin: 0 }}>
                  {pendingConfirm.summary} {copy.unsavedBody}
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
                {copy.stay}
              </button>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                data-testid="global-search-unsaved-leave"
                onClick={() => {
                  void ctx.confirmPendingUnsavedNavigation();
                }}
              >
                {copy.leave}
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
          aria-label={copy.results}
          className="global-search-results"
          data-testid="global-search-results"
        >
          {ctx.loadingSources && items.length === 0 ? (
            <div className="global-search-empty">
              {copy.loading}
            </div>
          ) : items.length === 0 ? (
            <div className="global-search-empty" data-testid="global-search-empty">
              {ctx.response.isEmptyQuery ? copy.prompt : availability.lexicon==='unavailable' ? copy.unavailable : availability.lexicon==='empty' ? copy.empty : copy.noMatch}
              {!ctx.includeArchived && ctx.response.archivedExcludedCount > 0 && (
                <div className="small muted" style={{ marginTop: '0.35rem' }}>
                  {copy.archivedExcluded(ctx.response.archivedExcludedCount)}
                </div>
              )}
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === activeIndex;
              const exactBadge = formatExactBadge(item,copy);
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
                    <span aria-hidden="true">{item.recordKind==='lexicon-concept'?'C':'E'}</span>
                  </div>
                  <div className="global-search-option-body">
                    <div className="global-search-option-top">
                      <span className="global-search-option-title">{item.title}</span>
                      <div className="global-search-option-badges">
                        <span className="tag">{item.recordKind==='lexicon-concept'?copy.concept:copy.expression}{item.archived?' · '+copy.archivedLabel:''}</span>
                        {item.language && item.language !== 'undetermined' && (
                          <span className="tag tag-mono">{item.language}</span>
                        )}
                        {item.protectedForm && (
                          <span className="tag">{copy.protected}</span>
                        )}
                        {exactBadge && (
                          <span className="tag tag-accent">{exactBadge}</span>
                        )}
                        {item.denseRank !== null && (
                          <span className="tag">{item.lexicalRank===null&&item.exactMatchTier==='none'?copy.related:copy.semanticContribution}</span>
                        )}
                      </div>
                    </div>
                    <div className="global-search-option-sub">
                      {item.recordKind==='lexicon-expression' ? copy.expressionIn+': ' : ''}{item.subtitle}
                    </div>
                    {item.matchedField === 'definition' || item.matchedField === 'domain' ? (
                      <div className="global-search-option-match-note">
                        {item.matchedField === 'domain' ? copy.matchedDomain : copy.matchedDefinition}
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
            {ctx.response.isEmptyQuery ? copy.noHistory : copy.count(items.length,ctx.response.totalMatchedCount)}
          </div>
          <div className="row-inline">
            {ctx.response.hasMore && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid="global-search-show-more"
                onClick={() => ctx.showMoreResults()}
              >
                {copy.more(ctx.response.totalMatchedCount-items.length)}
              </button>
            )}
            <span className="small muted global-search-hints">
              {copy.hints}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
