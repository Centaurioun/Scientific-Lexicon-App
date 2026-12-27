'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import { useRef, useState } from 'react';
import { StatusBanner } from '@/components/StatusBanner';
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
  const {t,locale}=useUiLocale();
  const { runtimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const [confirmClearIndexOpen, setConfirmClearIndexOpen] = useState(false);
  const [checkingInventory, setCheckingInventory] = useState(false);
  const checkingRef = useRef(false);
  const [inventoryCheckFailed, setInventoryCheckFailed] = useState(false);
  if (!semanticIdx) return <p role="status">{t('index.unavailable')}</p>;
  const { status: inventoryStatus, label: inventoryLabel } = getInventoryPresentation(semanticIdx.state,locale);
  const indexBusy = ['building', 'checking', 'reconciling'].includes(semanticIdx.state.status);
  async function checkInventory() {
    if (!semanticIdx || indexBusy || checkingRef.current) return;
    checkingRef.current = true;
    setCheckingInventory(true);
    setInventoryCheckFailed(false);
    try { const result=await semanticIdx.reconcileNow();if(result.status==='error')setInventoryCheckFailed(true); }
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
              {t('index.title')}
            </span>
            <span
              className={resolveSemanticIndexStatusTagClass(semanticIdx.state.status)}
              data-testid="semantic-index-status-badge"
              role="status"
              aria-live="polite"
            >
              {semanticIdx.state.status==='ready'?t('index.readyCoverage'):t(`index.status.${semanticIdx.state.status}`)}
            </span>
          </div>

          <p className="small muted">{t('index.purpose')}</p>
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
              {t('index.persist')}
            </span>
          </label>

          <p className="small muted">{t('index.persistBody')}</p>
          <div className="settings-index-coverage stack-sm" data-testid="semantic-index-coverage">
            <p className="small muted" role="status" data-testid="semantic-index-inventory-status">
              {inventoryCheckFailed ? t('index.checkFailed') : inventoryLabel}
            </p>
            {inventoryStatus === 'known' && !inventoryCheckFailed && (
              <>
                <p className="small muted">{t('index.last')} {semanticIdx.state.lastReconciledIso}</p>
                {[
                  [t('backup.conceptCount'), semanticIdx.state.collections.lexiconConcepts],
                  [t('backup.expressionCount'), semanticIdx.state.collections.lexiconExpressions],
                  [t('index.phrases'), semanticIdx.state.collections.phrasebankEntries],
                  [t('index.rules'), semanticIdx.state.collections.phrasebankRules],
                ].map(([label, counts]) => {
                  const item = counts as SemanticCollectionCounts;
                  return (
                    <div className="settings-index-row" key={String(label)}>
                      <strong>{String(label)}</strong>
                      <span className="mono">{item.eligible>0?`${item.indexed}/${item.eligible}`:t('index.noEligible')}</span>
                      {item.eligible > 0 ? (
                        <progress aria-label={String(label) + ' · ' + t('settings.coverage')} value={item.indexed} max={item.eligible} />
                      ) : null}
                      <span className="muted small settings-index-detail">
                        {item.pending} {t('index.count.pending')} · {item.running} {t('index.count.running')} · {item.skipped} {t('index.count.skipped')} · {item.failed} {t('index.count.failed')} · {item.cancelled} {t('index.count.cancelled')}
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
                  {t('index.reused')} {semanticIdx.state.durableTotals.validReused} · {t('index.new')} {semanticIdx.state.durableTotals.newlyIndexed}
                </p>
              </>
            )}
            <p className="small muted">
              {t('index.discover')} {semanticIdx.state.discoverSessionContext?.sessionRunId
                ? semanticIdx.state.collections.discoverGroups.indexed + '/' + semanticIdx.state.collections.discoverGroups.eligible + t('index.tracked')
                : t('index.noRun')} · {t('index.queryRam')}
            </p>
            <StatusBanner variant="warning" compact persistRegion>
              {semanticIdx.state.status === 'partial' ? t('index.partial') : null}
            </StatusBanner>
          </div>

          <StatusBanner
            variant="warning"
            compact
            persistRegion
            style={{ marginBottom: 0 }}
            data-testid="semantic-index-storage-error"
          >
            {semanticIdx.state.storageError ? t('index.storageError') : null}
          </StatusBanner>

          <StatusBanner
            variant="error"
            compact
            persistRegion
            style={{ marginBottom: 0 }}
            data-testid="semantic-index-error"
          >
            {semanticIdx.state.errorMessage ? t('index.error') : null}
          </StatusBanner>

          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" data-testid="semantic-index-check-inventory-btn"
              disabled={indexBusy || confirmClearIndexOpen || checkingInventory}
              onClick={() => void checkInventory()}>
              {checkingInventory ? t('index.checking') : t('index.check')}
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
                  ? t('index.update')
                  : t('index.build')}
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="semantic-index-cancel-btn"
                onClick={() => semanticIdx.cancelJob()}
              >
                {t('index.cancel')}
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
                  {t('index.retry')}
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
                  {t('index.clear')}
                </button>
              )}

            {confirmClearIndexOpen && (
              <div
                className="row-inline"
                style={{ gap: '0.35rem', flexWrap: 'wrap' }}
                data-testid="semantic-index-clear-confirmation"
              >
                <span className="small" style={{ color: 'var(--danger)' }}>
                  {t('index.clearBody')}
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
                  {t('index.confirm')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  data-testid="semantic-index-cancel-clear-btn"
                  onClick={() => setConfirmClearIndexOpen(false)}
                >
                  {t('index.keep')}
                </button>
              </div>
            )}
          </div>

          <div className="muted" style={{ fontSize: '0.72rem' }}>
            {runtimeState.status!=='ready'?t('index.loadNeeded'):runtimeState.backend.toUpperCase()+' · '+t('index.reuseBody')}
          </div>
        </div>
  );
}
