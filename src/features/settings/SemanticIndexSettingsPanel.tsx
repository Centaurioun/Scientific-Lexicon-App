'use client';

import { useRef, useState } from 'react';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import type { SemanticCollectionCounts, SemanticIndexStatus } from '@/features/semantic-index/semantic-index-types';
import { getInventoryPresentation } from './settings-index-presentation';

function resolveSemanticIndexStatusTagClass(status: SemanticIndexStatus): string {
  switch (status) {
    case 'ready':
      return 'tag tag-green';
    case 'building':
    case 'checking':
    case 'reconciling':
    case 'partial':
      return 'tag tag-amber';
    case 'error':
      return 'tag tag-danger';
    case 'cancelled':
    case 'disabled':
    default:
      return 'tag';
  }
}

/** Existing coordinator actions, shared across Settings and legacy in-workspace controls. */
export function SemanticIndexSettingsPanel() {
  const { runtimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const [confirmClearIndexOpen, setConfirmClearIndexOpen] = useState(false);
  const [checkingInventory, setCheckingInventory] = useState(false);
  const checkingRef = useRef(false);
  const [inventoryCheckFailed, setInventoryCheckFailed] = useState(false);
  if (!semanticIdx) return <p role="status">Semantic index provider unavailable; exact and lexical retrieval remain available.</p>;
  const { status: inventoryStatus, label: inventoryLabel } = getInventoryPresentation(semanticIdx.state);
  const indexBusy = ['building', 'checking', 'reconciling'].includes(semanticIdx.state.status);
  async function checkInventory() {
    if (!semanticIdx || indexBusy || checkingRef.current) return;
    checkingRef.current = true;
    setCheckingInventory(true);
    setInventoryCheckFailed(false);
    try { await semanticIdx.reconcileNow(); }
    catch { setInventoryCheckFailed(true); }
    finally { checkingRef.current = false; setCheckingInventory(false); }
  }
  return (
        <div
          className="stack-xs"
          style={{
            padding: '0.5rem 0.6rem',
            backgroundColor: '#f8f9fb',
            border: '1px solid var(--d-border)',
            borderRadius: '5px',
          }}
          data-testid="semantic-index-panel"
        >
          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', gap: '0.35rem', flexWrap: 'wrap' }}
          >
            <span className="small" style={{ fontWeight: 600 }}>
              Local Semantic Index (Rebuildable Derived Cache)
            </span>
            <span
              className={resolveSemanticIndexStatusTagClass(semanticIdx.state.status)}
              data-testid="semantic-index-status-badge"
              role="status"
              aria-live="polite"
            >
              {semanticIdx.state.statusLabel}
            </span>
          </div>

          <label className="checkbox-row small">
            <input
              type="checkbox"
              data-testid="semantic-index-persist-checkbox"
              checked={semanticIdx.state.persistenceEnabled}
              disabled={
                !semanticIdx.state.storageSupported ||
                indexBusy || checkingInventory || confirmClearIndexOpen
              }
              onChange={(e) => void semanticIdx.setPersistenceEnabled(e.target.checked)}
            />
            <span>
              Persist approved Lexicon &amp; Phrasebank vectors locally (separate
              IndexedDB cache · Discover candidates &amp; queries stay RAM-only)
            </span>
          </label>

          <div className="settings-index-coverage stack-sm" data-testid="semantic-index-coverage">
            <p className="small muted" role="status" data-testid="semantic-index-inventory-status">
              {inventoryCheckFailed ? 'Inventory check failed; retry before relying on counts.' : inventoryLabel}
            </p>
            {inventoryStatus === 'known' && !inventoryCheckFailed && (
              <>
                <p className="small muted">Last inventory reconciliation: {semanticIdx.state.lastReconciledIso}</p>
                {[
                  ['Concepts', semanticIdx.state.collections.lexiconConcepts],
                  ['Expressions', semanticIdx.state.collections.lexiconExpressions],
                  ['Phrases', semanticIdx.state.collections.phrasebankEntries],
                  ['Editorial rules', semanticIdx.state.collections.phrasebankRules],
                ].map(([label, counts]) => {
                  const item = counts as SemanticCollectionCounts;
                  return (
                    <div className="settings-index-row" key={String(label)}>
                      <strong>{String(label)}</strong>
                      <span className="mono">{item.indexed}/{item.eligible}</span>
                      {item.eligible > 0 ? (
                        <progress aria-label={String(label) + ' index coverage'} value={item.indexed} max={item.eligible} />
                      ) : <span className="muted small">No eligible records</span>}
                      <span className="muted small settings-index-detail">
                        {item.pending} pending · {item.running} running · {item.skipped} skipped · {item.failed} failed · {item.cancelled} cancelled
                      </span>
                      {Object.keys(item.skippedReasons).length > 0 && (
                        <span className="muted small settings-index-detail">
                          {Object.entries(item.skippedReasons).map(([reason, count]) => reason + ': ' + count).join(' · ')}
                        </span>
                      )}
                    </div>
                  );
                })}
                <p className="small muted">
                  Reused: {semanticIdx.state.durableTotals.validReused} · Newly indexed: {semanticIdx.state.durableTotals.newlyIndexed}
                </p>
              </>
            )}
            <p className="small muted">
              Discover (RAM): {semanticIdx.state.discoverSessionContext?.sessionRunId
                ? semanticIdx.state.collections.discoverGroups.indexed + '/' + semanticIdx.state.collections.discoverGroups.eligible + ' tracked groups (index accounting only)'
                : 'No active indexed run'} · Query vectors remain in memory only.
            </p>
            {semanticIdx.state.status === 'partial' && (
              <div className="banner banner-warning small">Partial index — only compatible valid vectors contribute to combined search.</div>
            )}
          </div>

          {semanticIdx.state.storageError && (
            <div
              className="small"
              style={{ color: 'var(--amber)' }}
              data-testid="semantic-index-storage-error"
            >
              {semanticIdx.state.storageError}
            </div>
          )}

          {semanticIdx.state.errorMessage && (
            <div
              className="small"
              style={{ color: 'var(--danger)' }}
              data-testid="semantic-index-error"
            >
              {semanticIdx.state.errorMessage}
            </div>
          )}

          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" data-testid="semantic-index-check-inventory-btn"
              disabled={indexBusy || confirmClearIndexOpen || checkingInventory}
              onClick={() => void checkInventory()}>
              {checkingInventory ? 'Checking inventory…' : 'Check eligible records'}
            </button>
            {semanticIdx.state.status !== 'building' ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="semantic-index-build-btn"
                disabled={runtimeState.status !== 'ready' || indexBusy || checkingInventory || confirmClearIndexOpen}
                onClick={() => void semanticIdx.buildOrUpdateIndex()}
              >
                {semanticIdx.state.durableTotals.indexed > 0
                  ? 'Update semantic index'
                  : 'Build semantic index'}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="semantic-index-cancel-btn"
                onClick={() => semanticIdx.cancelJob()}
              >
                Cancel indexing
              </button>
            )}

            {!indexBusy && !checkingInventory && !confirmClearIndexOpen &&
              runtimeState.status === 'ready' &&
              (semanticIdx.state.durableTotals.failed > 0 ||
                semanticIdx.state.durableTotals.cancelled > 0 ||
                semanticIdx.state.status === 'partial') && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="semantic-index-retry-btn"
                  onClick={() => void semanticIdx.retryFailedOrMissing()}
                >
                  Retry missing / failed
                </button>
              )}

            {!indexBusy && !checkingInventory &&
              !confirmClearIndexOpen &&
              (semanticIdx.state.durableTotals.indexed > 0 ||
                semanticIdx.state.persistenceEnabled ||
                semanticIdx.state.collections.discoverGroups.indexed > 0) && (
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="semantic-index-clear-btn"
                  onClick={() => setConfirmClearIndexOpen(true)}
                >
                  Clear derived index
                </button>
              )}

            {confirmClearIndexOpen && (
              <div
                className="row-inline"
                style={{ gap: '0.35rem', flexWrap: 'wrap' }}
                data-testid="semantic-index-clear-confirmation"
              >
                <span className="small" style={{ color: 'var(--danger)' }}>
                  Clear derived vectors only (model files &amp; canonical Lexicon/Phrasebank untouched)?
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  data-testid="semantic-index-confirm-clear-btn"
                  onClick={async () => {
                    setConfirmClearIndexOpen(false);
                    await semanticIdx.clearDerivedIndex(true);
                  }}
                >
                  Confirm clear
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="semantic-index-cancel-clear-btn"
                  onClick={() => setConfirmClearIndexOpen(false)}
                >
                  Keep index
                </button>
              </div>
            )}
          </div>

          <div className="muted" style={{ fontSize: '0.72rem' }}>
            {runtimeState.status !== 'ready'
              ? 'Load the local runtime in Local Models to build/update vectors. Deterministic exact & lexical retrieval remains active offline.'
              : `Ready on ${runtimeState.backend.toUpperCase()} · Unchanged valid vectors can be reused; cross-reload reuse requires opted-in persistence.`}
          </div>
        </div>
  );
}
