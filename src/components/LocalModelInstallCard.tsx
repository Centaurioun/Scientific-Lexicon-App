'use client';

import React, { useState } from 'react';
import { formatBytesCompact } from '@/domain/local-model-manifest';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import type {
  LocalModelInstallStatus,
  LocalModelRuntimeStatus,
} from '@/features/local-model/local-model-types';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import type { SemanticIndexStatus } from '@/features/semantic-index/semantic-index-types';

function resolveStatusTagClass(status: LocalModelInstallStatus): string {
  switch (status) {
    case 'files-installed':
      return 'tag tag-accent';
    case 'downloading':
    case 'validating':
    case 'repair-required':
    case 'checking':
      return 'tag tag-amber';
    case 'error':
    case 'metadata-blocked':
    case 'unsupported-storage':
      return 'tag tag-danger';
    case 'cancelled':
    case 'not-installed':
    default:
      return 'tag';
  }
}

function resolveRuntimeStatusTagClass(status: LocalModelRuntimeStatus): string {
  switch (status) {
    case 'ready':
      return 'tag tag-green';
    case 'loading':
    case 'validating':
      return 'tag tag-amber';
    case 'error':
      return 'tag tag-danger';
    case 'cancelled':
    case 'disposed':
    case 'unloaded':
    default:
      return 'tag';
  }
}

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

export function LocalModelInstallCard() {
  const {
    manifest,
    state,
    runtimeState,
    installModel,
    repairModel,
    installManagedDisk,
    repairManagedDisk,
    cancelInstall,
    clearModel,
    clearManagedDisk,
    refreshStatus,
    loadAndTestModel,
    unloadModel,
    cancelModelLoad,
  } = useLocalModel();

  const semanticIdx = useOptionalSemanticIndex();

  const [confirmClearBrowserOpen, setConfirmClearBrowserOpen] = useState(false);
  const [confirmClearManagedOpen, setConfirmClearManagedOpen] = useState(false);
  const [confirmClearIndexOpen, setConfirmClearIndexOpen] = useState(false);

  const totalRequired = Math.max(1, state.totalBytesRequired);
  const progressBytes = Math.min(state.downloadedBytes, totalRequired);
  const progressPercent = Math.round((progressBytes / totalRequired) * 100);
  const isBusy =
    state.status === 'downloading' ||
    state.status === 'validating' ||
    state.status === 'checking';

  const isLocalDirActive =
    state.installSourceKind === 'configured-local-dir' ||
    state.installSourceKind === 'portable-home-local-dir' ||
    state.installSourceKind === 'managed-local-dir';

  const canInstallBrowser =
    state.manifestAdmitted &&
    state.browserCacheSupported &&
    (state.status === 'not-installed' ||
      state.status === 'cancelled' ||
      state.status === 'error');

  const canInstallManagedDisk =
    state.manifestAdmitted &&
    state.loopbackHostEnabled &&
    (state.status === 'not-installed' ||
      state.status === 'cancelled' ||
      state.status === 'error');

  const canRepair =
    state.manifestAdmitted &&
    state.storageSupported &&
    state.status === 'repair-required';

  const isManagedRepair =
    canRepair && state.installSourceKind === 'managed-local-dir';

  const canCancel =
    state.status === 'downloading' || state.status === 'validating';

  const isRuntimeBusy =
    runtimeState.status === 'loading' || runtimeState.status === 'validating';

  const showClearBrowserCache =
    (state.installSourceKind === 'browser-cache' ||
      state.browserCacheHasPartialOrInstalled) &&
    !canCancel &&
    !isRuntimeBusy &&
    !confirmClearBrowserOpen;

  const showClearManagedDisk =
    state.loopbackHostEnabled &&
    (state.installSourceKind === 'managed-local-dir' ||
      state.managedDiskHasPartialOrInstalled) &&
    !canCancel &&
    !isRuntimeBusy &&
    !confirmClearManagedOpen;

  const handleConfirmClearBrowser = async () => {
    setConfirmClearBrowserOpen(false);
    await clearModel();
  };

  const handleConfirmClearManaged = async () => {
    setConfirmClearManagedOpen(false);
    await clearManagedDisk(true);
  };

  return (
    <div
      data-testid="local-model-install-card"
      style={{
        padding: '0.65rem 0.75rem',
        backgroundColor: '#ffffff',
        border: '1px solid var(--d-border)',
        borderRadius: '6px',
        fontSize: '0.8rem',
      }}
      className="stack-xs"
    >
      <div
        className="row-inline"
        style={{
          justifyContent: 'space-between',
          gap: '0.35rem',
          flexWrap: 'wrap',
        }}
      >
        <strong>Local EmbeddingGemma 2 (ONNX Q4 · Text-only)</strong>
        <div className="row-inline" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
          <span
            className={resolveStatusTagClass(state.status)}
            data-testid="local-model-status-badge"
            role="status"
            aria-live="polite"
          >
            {state.statusLabel}
          </span>
          {state.status === 'files-installed' && (
            <span
              className={resolveRuntimeStatusTagClass(runtimeState.status)}
              data-testid="local-model-runtime-status-badge"
              role="status"
              aria-live="polite"
            >
              {runtimeState.statusLabel}
            </span>
          )}
        </div>
      </div>

      <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
        <span className="tag" data-testid="local-model-source-badge">
          Source: {state.sourceLabel}
        </span>
        {state.sourceReadOnly && isLocalDirActive && (
          <span className="tag">Read-only user directory</span>
        )}
        {state.loopbackHostEnabled && (
          <span className="tag tag-accent">127.0.0.1 loopback mode</span>
        )}
        {runtimeState.backend !== 'none' && (
          <span className="tag" data-testid="local-model-backend-badge">
            Backend: {runtimeState.backend.toUpperCase()}
          </span>
        )}
      </div>

      <div className="muted">
        Pinned repo <span className="mono">{manifest.repoId}</span> @{' '}
        <span className="mono">{manifest.revision.slice(0, 8)}</span> ·{' '}
        {formatBytesCompact(manifest.totalRequiredBytes)} ({manifest.assets.length}{' '}
        verified files: 8 runtime + README) · License:{' '}
        <strong>{manifest.license.spdxId}</strong> (declared in pinned README; no
        standalone LICENSE file in repo).
      </div>

      <div className="muted" style={{ fontSize: '0.75rem' }}>
        {state.storageScopeNote}
        {state.quotaEstimate.availableBytes !== null &&
          !isLocalDirActive && (
            <>
              {' '}
              Available browser quota:{' '}
              <span className="mono">
                {formatBytesCompact(state.quotaEstimate.availableBytes)}
              </span>
              .
            </>
          )}
      </div>

      {(isBusy ||
        state.verifiedFiles.length > 0 ||
        state.status === 'files-installed') && (
        <div className="stack-xs" style={{ marginTop: '0.15rem' }}>
          <div
            role="progressbar"
            aria-label="Local model installation progress"
            aria-valuemin={0}
            aria-valuemax={totalRequired}
            aria-valuenow={progressBytes}
            style={{
              width: '100%',
              height: '0.45rem',
              backgroundColor: 'var(--surface-subtle)',
              border: '1px solid var(--line)',
              borderRadius: '0.2rem',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                width: `${progressPercent}%`,
                height: '100%',
                backgroundColor:
                  state.status === 'files-installed'
                    ? 'var(--accent)'
                    : 'var(--amber)',
                transition: 'width 0.15s ease',
              }}
            />
          </div>
          <div
            className="row-inline muted"
            style={{
              justifyContent: 'space-between',
              fontSize: '0.75rem',
              gap: '0.4rem',
            }}
          >
            <span className="mono">
              {formatBytesCompact(progressBytes)} /{' '}
              {formatBytesCompact(manifest.totalRequiredBytes)} ({progressPercent}%)
            </span>
            <span>
              {state.verifiedFiles.length}/{manifest.assets.length} verified
            </span>
          </div>
          {state.currentFilePath && (
            <div
              className="mono muted"
              style={{ fontSize: '0.73rem' }}
              data-testid="local-model-current-file"
            >
              Active file: {state.currentFilePath}
            </div>
          )}
        </div>
      )}

      {state.status === 'files-installed' && (
        <div
          className="stack-xs"
          style={{
            padding: '0.5rem 0.6rem',
            backgroundColor: '#f8faf7',
            border: '1px solid var(--d-border)',
            borderRadius: '5px',
          }}
          data-testid="local-model-runtime-panel"
        >
          <div
            className="row-inline"
            style={{ justifyContent: 'space-between', gap: '0.35rem', flexWrap: 'wrap' }}
          >
            <span className="small" style={{ fontWeight: 600 }}>
              Local ONNX inference runtime (on-demand ·{' '}
              <span className="mono">{runtimeState.executionIsolation}</span>)
            </span>
            {runtimeState.status === 'unloaded' && (
              <span
                className="small muted"
                data-testid="local-model-files-installed-note"
              >
                Files verified; model not loaded into memory until requested.
              </span>
            )}
          </div>

          {runtimeState.backendReason && (
            <div
              className="small muted"
              data-testid="local-model-runtime-reason"
            >
              {runtimeState.backendReason}
            </div>
          )}

          {runtimeState.diagnostic && (
            <div
              className="small"
              data-testid="local-model-diagnostic-result"
              style={{
                padding: '0.4rem 0.5rem',
                backgroundColor: '#ffffff',
                border: '1px solid var(--d-border)',
                borderRadius: '4px',
              }}
            >
              <div>
                <strong>Synthetic EN/TR diagnostic passed:</strong> shape{' '}
                <span className="mono">
                  [{runtimeState.diagnostic.shape[0]}, {runtimeState.diagnostic.shape[1]}]
                </span>{' '}
                · backend{' '}
                <span className="mono">
                  {runtimeState.diagnostic.backend.toUpperCase()}
                </span>{' '}
                · {runtimeState.diagnostic.durationMs} ms · norms{' '}
                <span className="mono">
                  {runtimeState.diagnostic.vectorNorms[0].toFixed(3)},{' '}
                  {runtimeState.diagnostic.vectorNorms[1].toFixed(3)}
                </span>{' '}
                · pair cosine{' '}
                <span className="mono">
                  {runtimeState.diagnostic.cosineSimilarity.toFixed(4)}
                </span>
              </div>
              <div className="muted" style={{ fontSize: '0.73rem', marginTop: '0.15rem' }}>
                Source: {runtimeState.diagnostic.sourceLabel} ·{' '}
                {runtimeState.diagnostic.reusedLoadedInstance
                  ? 'Reused single loaded model instance'
                  : 'Initialized fresh single model instance'}{' '}
                · Global search remains pending FC07.
              </div>
            </div>
          )}

          {(runtimeState.status === 'error' ||
            runtimeState.status === 'cancelled') &&
            runtimeState.errorMessage && (
              <div
                className="small"
                style={{
                  color:
                    runtimeState.status === 'cancelled'
                      ? 'var(--muted)'
                      : 'var(--danger)',
                }}
                data-testid="local-model-runtime-error"
              >
                {runtimeState.errorMessage} Deterministic lexical similarity remains
                available offline.
              </div>
            )}

          <div className="row-inline" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            {!isRuntimeBusy && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="local-model-load-test-btn"
                onClick={() => void loadAndTestModel()}
              >
                {runtimeState.status === 'ready'
                  ? 'Re-run synthetic diagnostic'
                  : runtimeState.status === 'error' ||
                      runtimeState.status === 'cancelled'
                    ? 'Retry load & test'
                    : 'Load & test local model'}
              </button>
            )}

            {isRuntimeBusy && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="local-model-cancel-load-btn"
                onClick={() => void cancelModelLoad()}
              >
                Cancel load
              </button>
            )}

            {runtimeState.status === 'ready' && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="local-model-unload-btn"
                onClick={() => void unloadModel()}
              >
                Unload from memory
              </button>
            )}
          </div>

          <div className="muted" style={{ fontSize: '0.72rem' }}>
            Unloading frees in-memory ONNX sessions only; verified browser cache and
            local disk folders stay intact.
          </div>
        </div>
      )}

      {semanticIdx && (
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
                semanticIdx.state.status === 'building'
              }
              onChange={(e) => void semanticIdx.setPersistenceEnabled(e.target.checked)}
            />
            <span>
              Persist approved Lexicon &amp; Phrasebank vectors locally (separate
              IndexedDB cache · Discover candidates &amp; queries stay RAM-only)
            </span>
          </label>

          <div
            className="small muted"
            data-testid="semantic-index-coverage"
            style={{ fontSize: '0.74rem' }}
          >
            <span>
              Concepts:{' '}
              <span className="mono">
                {semanticIdx.state.collections.lexiconConcepts.indexed}/
                {semanticIdx.state.collections.lexiconConcepts.eligible}
              </span>
            </span>{' '}
            ·{' '}
            <span>
              Expressions:{' '}
              <span className="mono">
                {semanticIdx.state.collections.lexiconExpressions.indexed}/
                {semanticIdx.state.collections.lexiconExpressions.eligible}
              </span>
            </span>{' '}
            ·{' '}
            <span>
              Phrases:{' '}
              <span className="mono">
                {semanticIdx.state.collections.phrasebankEntries.indexed}/
                {semanticIdx.state.collections.phrasebankEntries.eligible}
              </span>
            </span>{' '}
            ·{' '}
            <span>
              Rules:{' '}
              <span className="mono">
                {semanticIdx.state.collections.phrasebankRules.indexed}/
                {semanticIdx.state.collections.phrasebankRules.eligible}
              </span>
            </span>
            {semanticIdx.state.collections.discoverGroups.eligible > 0 && (
              <>
                {' '}
                ·{' '}
                <span>
                  Discover (RAM):{' '}
                  <span className="mono">
                    {semanticIdx.state.collections.discoverGroups.indexed}/
                    {semanticIdx.state.collections.discoverGroups.eligible}
                  </span>
                </span>
              </>
            )}
            {semanticIdx.state.durableTotals.validReused > 0 && (
              <>
                {' '}
                · Reused:{' '}
                <span className="mono">
                  {semanticIdx.state.durableTotals.validReused}
                </span>
              </>
            )}
            {semanticIdx.state.durableTotals.skipped > 0 && (
              <>
                {' '}
                · Skipped:{' '}
                <span className="mono">
                  {semanticIdx.state.durableTotals.skipped}
                </span>
              </>
            )}
            {semanticIdx.state.durableTotals.failed > 0 && (
              <>
                {' '}
                · Failed:{' '}
                <span className="mono">
                  {semanticIdx.state.durableTotals.failed}
                </span>
              </>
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
            {semanticIdx.state.status !== 'building' ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                data-testid="semantic-index-build-btn"
                disabled={runtimeState.status !== 'ready'}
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

            {semanticIdx.state.status !== 'building' &&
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

            {semanticIdx.state.status !== 'building' &&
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
                  Clear derived vectors only (model files &amp; canonical Lexicon untouched)?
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
              ? 'Load the local runtime above to build/update vectors. Deterministic exact & lexical retrieval remains active offline.'
              : `Ready on ${runtimeState.backend.toUpperCase()} · Indexed vectors reuse unchanged content digests across reloads without recomputation.`}
          </div>
        </div>
      )}

      {state.status === 'repair-required' && (
        <div
          className="small"
          style={{ color: 'var(--amber)' }}
          data-testid="local-model-repair-note"
        >
          {state.missingOrInvalidFiles.length} file(s) missing, evicted, or invalid.
          Repair reuses {state.verifiedFiles.length} already-verified file(s) and
          fetches only missing assets.
        </div>
      )}

      {(state.status === 'error' ||
        state.status === 'metadata-blocked' ||
        state.status === 'unsupported-storage' ||
        state.status === 'cancelled') &&
        state.errorMessage && (
          <div
            className="small"
            style={{
              color:
                state.status === 'cancelled' ? 'var(--muted)' : 'var(--danger)',
            }}
            data-testid="local-model-error-note"
          >
            {state.errorMessage} Deterministic lexical similarity remains unaffected.
          </div>
        )}

      <div
        className="row-inline"
        style={{ gap: '0.4rem', flexWrap: 'wrap', marginTop: '0.2rem' }}
      >
        {(canInstallBrowser || !state.manifestAdmitted || !state.storageSupported) &&
          !canRepair &&
          state.status !== 'files-installed' &&
          !canCancel && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="local-model-install-btn"
              disabled={!canInstallBrowser}
              onClick={() => void installModel()}
            >
              {state.status === 'error' || state.status === 'cancelled'
                ? 'Retry browser install'
                : state.loopbackHostEnabled
                  ? 'Install to browser cache'
                  : 'Install local model'}
            </button>
          )}

        {canInstallManagedDisk && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-install-disk-btn"
            onClick={() => void installManagedDisk()}
          >
            Install to app disk cache
          </button>
        )}

        {canRepair && (
          <button
            type="button"
            className="btn btn-sm btn-primary"
            data-testid="local-model-repair-btn"
            onClick={() =>
              void (isManagedRepair ? repairManagedDisk() : repairModel())
            }
          >
            Repair / Resume ({state.missingOrInvalidFiles.length})
          </button>
        )}

        {canCancel && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-cancel-btn"
            onClick={() => void cancelInstall()}
          >
            Cancel download
          </button>
        )}

        {(state.status === 'files-installed' || state.loopbackHostEnabled) &&
          !canCancel &&
          !isRuntimeBusy && (
            <button
              type="button"
              className="btn btn-sm"
              data-testid="local-model-refresh-btn"
              onClick={() => void refreshStatus(true)}
            >
              Re-verify / Refresh
            </button>
          )}

        {showClearBrowserCache && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-clear-btn"
            onClick={() => setConfirmClearBrowserOpen(true)}
          >
            Remove browser cache
          </button>
        )}

        {showClearManagedDisk && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-clear-managed-btn"
            onClick={() => setConfirmClearManagedOpen(true)}
          >
            Remove managed disk cache
          </button>
        )}

        {confirmClearBrowserOpen && (
          <div
            className="row-inline"
            style={{ gap: '0.35rem', flexWrap: 'wrap' }}
            data-testid="local-model-clear-confirmation"
          >
            <span className="small" style={{ color: 'var(--danger)' }}>
              Remove browser cache namespace (local disk untouched)?
            </span>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              data-testid="local-model-confirm-clear-btn"
              onClick={() => void handleConfirmClearBrowser()}
            >
              Confirm removal
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="local-model-cancel-clear-btn"
              onClick={() => setConfirmClearBrowserOpen(false)}
            >
              Keep files
            </button>
          </div>
        )}

        {confirmClearManagedOpen && (
          <div
            className="row-inline"
            style={{ gap: '0.35rem', flexWrap: 'wrap' }}
            data-testid="local-model-clear-managed-confirmation"
          >
            <span className="small" style={{ color: 'var(--danger)' }}>
              Remove TermForge app disk cache (user folders untouched)?
            </span>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              data-testid="local-model-confirm-clear-managed-btn"
              onClick={() => void handleConfirmClearManaged()}
            >
              Confirm disk removal
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="local-model-cancel-clear-managed-btn"
              onClick={() => setConfirmClearManagedOpen(false)}
            >
              Keep disk cache
            </button>
          </div>
        )}
      </div>

      <div className="muted" style={{ fontSize: '0.72rem' }}>
        To reuse an existing local directory (<span className="mono">~/embeddinggemma-2-onnx</span>{' '}
        or <span className="mono">TERMFORGE_LOCAL_MODEL_DIR</span>), launch locally with{' '}
        <span className="mono">node scripts/local-model-dev.mjs</span> on{' '}
        <span className="mono">127.0.0.1</span>.
      </div>
      <div className="muted" style={{ fontSize: '0.72rem' }}>
        {state.memoryBoundNote} {state.crossTabCoordinationNote}
      </div>
    </div>
  );
}
