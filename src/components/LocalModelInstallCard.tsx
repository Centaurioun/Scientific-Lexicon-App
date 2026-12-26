'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

import React, { useEffect, useRef, useState } from 'react';
import { useLiveAnnouncer } from '@/components/LiveAnnouncerProvider';
import { formatBytesCompact } from '@/domain/local-model-manifest';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import type {
  LocalModelInstallStatus,
  LocalModelRuntimeStatus,
} from '@/features/local-model/local-model-types';
import { SemanticIndexSettingsPanel } from '@/features/settings/SemanticIndexSettingsPanel';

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

export function LocalModelInstallCard({ includeSemanticIndex = true }: { includeSemanticIndex?: boolean } = {}) {
  const {t}=useUiLocale();
  const { announcePolite } = useLiveAnnouncer();
  const lastDiagnosticRef = useRef<unknown>(null);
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

  const [confirmClearBrowserOpen, setConfirmClearBrowserOpen] = useState(false);
  const [confirmClearManagedOpen, setConfirmClearManagedOpen] = useState(false);

  useEffect(() => {
    if (runtimeState.diagnostic && runtimeState.diagnostic !== lastDiagnosticRef.current) {
      lastDiagnosticRef.current = runtimeState.diagnostic;
      announcePolite(
        `${t('model.testPassed')} ${t('settings.backend')}: ${runtimeState.diagnostic.backend.toUpperCase()} · ${runtimeState.diagnostic.durationMs} ms`,
      );
    } else if (!runtimeState.diagnostic) {
      lastDiagnosticRef.current = null;
    }
  }, [runtimeState.diagnostic, announcePolite, t]);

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
        <strong>{t('model.title')}</strong>
        <div className="row-inline" style={{ gap: '0.3rem', flexWrap: 'wrap' }}>
          <span
            className={resolveStatusTagClass(state.status)}
            data-testid="local-model-status-badge"
            role="status"
            aria-live="polite"
          >
            {t(`install.${state.status}`)}
          </span>
          {state.status === 'files-installed' && (
            <span
              className={resolveRuntimeStatusTagClass(runtimeState.status)}
              data-testid="local-model-runtime-status-badge"
              role="status"
              aria-live="polite"
            >
              {t(`runtime.${runtimeState.status}`)}
            </span>
          )}
        </div>
      </div>

      <div className="row-inline" style={{ gap: '0.35rem', flexWrap: 'wrap' }}>
        <span className="tag" data-testid="local-model-source-badge">
          {t('settings.source')}: {t(`model.source.${state.installSourceKind}`)}
        </span>
        {state.sourceReadOnly && isLocalDirActive && (
          <span className="tag">{t('model.readOnly')}</span>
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

      <p className="small">{t('model.size')} {formatBytesCompact(manifest.totalRequiredBytes)} · {manifest.assets.length} {t('model.files')}</p>
      <details><summary>{t('shell.details')}</summary>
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
              {t('closure.model.quota')}{' '}
              <span className="mono">
                {formatBytesCompact(state.quotaEstimate.availableBytes)}
              </span>
              .
            </>
          )}
      </div>

      </details>
      {(isBusy ||
        state.verifiedFiles.length > 0 ||
        state.status === 'files-installed') && (
        <div className="stack-xs" style={{ marginTop: '0.15rem' }}>
          <div
            role="progressbar"
            aria-label={t('model.progress')}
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
              {state.verifiedFiles.length}/{manifest.assets.length} {t('model.verified')}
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
              {t('model.runtimeTitle')}
            </span>
            {runtimeState.status === 'unloaded' && (
              <span
                className="small muted"
                data-testid="local-model-files-installed-note"
              >
                {t('model.installedNote')}
              </span>
            )}
          </div>

          {runtimeState.backendReason && (
            <div
              className="small muted"
              data-testid="local-model-runtime-reason"
            >
              {runtimeState.backend==='none'?t(`runtime.${runtimeState.status}`):t('settings.backend')+': '+runtimeState.backend.toUpperCase()}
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
                <strong>{t('model.testPassed')}</strong>
                <p>{t('settings.noScience')}</p>
                <details><summary>{t('shell.details')}</summary> shape{' '}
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
                </details>
              </div>
              <div className="muted" style={{ fontSize: '0.73rem', marginTop: '0.15rem' }}>
                {t('settings.backend')}: {runtimeState.diagnostic.backend.toUpperCase()} · {runtimeState.diagnostic.durationMs} ms
              </div>
            </div>
          )}

          {(runtimeState.status === 'error' ||
            runtimeState.status === 'cancelled') &&
            runtimeState.errorMessage && (
              <div
                className="small"
                role={runtimeState.status === 'cancelled' ? 'status' : 'alert'}
                style={{
                  color:
                    runtimeState.status === 'cancelled'
                      ? 'var(--muted)'
                      : 'var(--danger)',
                }}
                data-testid="local-model-runtime-error"
              >
                {runtimeState.status==='cancelled'?t('runtime.cancelled'):t('runtime.error')}. {t('model.retryBody')}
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
                  ? t('model.retest')
                  : runtimeState.status === 'error' ||
                      runtimeState.status === 'cancelled'
                    ? t('model.retryLoad')
                    : t('model.load')}
              </button>
            )}

            {isRuntimeBusy && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="local-model-cancel-load-btn"
                onClick={() => void cancelModelLoad()}
              >
                {t('model.cancelLoad')}
              </button>
            )}

            {runtimeState.status === 'ready' && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="local-model-unload-btn"
                onClick={() => void unloadModel()}
              >
                {t('model.unload')}
              </button>
            )}
          </div>

          <div className="muted" style={{ fontSize: '0.72rem' }}>
            {t('model.unloadBody')}
          </div>
        </div>
      )}

      {includeSemanticIndex && <SemanticIndexSettingsPanel />}

      {state.status === 'repair-required' && (
        <div
          className="small"
          role="status"
          style={{ color: 'var(--amber)' }}
          data-testid="local-model-repair-note"
        >
          {state.missingOrInvalidFiles.length} {t('model.missing')}
        </div>
      )}

      {(state.status === 'error' ||
        state.status === 'metadata-blocked' ||
        state.status === 'unsupported-storage' ||
        state.status === 'cancelled') &&
        state.errorMessage && (
          <div
            className="small"
            role={state.status === 'cancelled' ? 'status' : 'alert'}
            style={{
              color:
                state.status === 'cancelled' ? 'var(--muted)' : 'var(--danger)',
            }}
            data-testid="local-model-error-note"
          >
            {t(`install.${state.status}`)}. {t('model.retryBody')}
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
                ? t('model.retryInstall')
                : state.loopbackHostEnabled
                  ? t('model.installBrowser')
                  : t('model.install')}
            </button>
          )}

        {canInstallManagedDisk && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-install-disk-btn"
            onClick={() => void installManagedDisk()}
          >
            {t('model.disk')}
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
            {t('model.repair')} ({state.missingOrInvalidFiles.length})
          </button>
        )}

        {canCancel && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-cancel-btn"
            onClick={() => void cancelInstall()}
          >
            {t('model.cancelDownload')}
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
              {t('model.refresh')}
            </button>
          )}

        {showClearBrowserCache && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-clear-btn"
            onClick={() => setConfirmClearBrowserOpen(true)}
          >
            {t('model.clearBrowser')}
          </button>
        )}

        {showClearManagedDisk && (
          <button
            type="button"
            className="btn btn-sm"
            data-testid="local-model-clear-managed-btn"
            onClick={() => setConfirmClearManagedOpen(true)}
          >
            {t('model.clearDisk')}
          </button>
        )}

        {confirmClearBrowserOpen && (
          <div
            className="row-inline"
            style={{ gap: '0.35rem', flexWrap: 'wrap' }}
            data-testid="local-model-clear-confirmation"
          >
            <span className="small" role="alert" style={{ color: 'var(--danger)' }}>
              {t('model.clearBrowserBody')}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              data-testid="local-model-confirm-clear-btn"
              onClick={() => void handleConfirmClearBrowser()}
            >
              {t('model.confirmRemove')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="local-model-cancel-clear-btn"
              onClick={() => setConfirmClearBrowserOpen(false)}
            >
              {t('model.keepFiles')}
            </button>
          </div>
        )}

        {confirmClearManagedOpen && (
          <div
            className="row-inline"
            style={{ gap: '0.35rem', flexWrap: 'wrap' }}
            data-testid="local-model-clear-managed-confirmation"
          >
            <span className="small" role="alert" style={{ color: 'var(--danger)' }}>
              {t('model.clearDiskBody')}
            </span>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              data-testid="local-model-confirm-clear-managed-btn"
              onClick={() => void handleConfirmClearManaged()}
            >
              {t('model.confirmDisk')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="local-model-cancel-clear-managed-btn"
              onClick={() => setConfirmClearManagedOpen(false)}
            >
              {t('model.keepDisk')}
            </button>
          </div>
        )}
      </div>

      <details><summary>{t('shell.details')}</summary><div className="muted" style={{ fontSize: '0.72rem' }}>
        {t('closure.model.localGuide')}
      </div>
      <div className="muted" style={{ fontSize: '0.72rem' }}>
        {state.memoryBoundNote} {state.crossTabCoordinationNote}
      </div></details>
    </div>
  );
}
