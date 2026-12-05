'use client';

import { useEffect, useRef, useState } from 'react';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import type { DataManagementTask } from './ExportWorkspace';
import Link from 'next/link';
import {
  getBrowserLibraryRepository,
  inspectBrowserStorageStatus,
  type BrowserStorageStatus,
} from '@/adapters/storage/dexie-library';
import {
  createBackup,
  MAX_BACKUP_FILE_BYTES,
  parseBackupFileText,
  serializeBackupFile,
  type AnyBackupEnvelope,
} from '@/application/exchange';
import {
  approveReplaceLibrary,
  approveRestore,
  replaceNonEmptyLibrary,
  resetLibraryToEmpty,
  restoreEmptyLibrary,
} from '@/application/library';
import {
  captureConsistentWorkspaceBundle,
  serializeWorkspaceBundleEnvelope,
} from '@/application/workspace-bundle';
import { recoveryConfirmationPhrase, recoveryLossCounts } from '@/domain/backup';
import type { LibrarySnapshot } from '@/domain/schema';
import type { LibraryStorageInspection } from '@/domain/repository';
import { serializeBackupV1File } from '@/domain/schema-v1';
import { WorkspaceBundleInspectorCard } from './BackupRecoverySubPanels';

const MAX_BACKUP_FILE_MIB = (MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0);

interface BackupPanelProps {
  task: DataManagementTask;
  snapshot: LibrarySnapshot | null;
  disabled: boolean;
  onRestored: () => Promise<void>;
}

function triggerUtf8Download(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupPanel({ snapshot, disabled, onRestored, task }: BackupPanelProps) {
  const {t}=useUiLocale();
  const latestSnapshot=useRef(snapshot);latestSnapshot.current=snapshot;
  const [storageStatus, setStorageStatus] = useState<BrowserStorageStatus | null>(null);
  const [backupInfo, setBackupInfo] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [migrationInspection, setMigrationInspection] = useState<LibraryStorageInspection | null>(null);
  const [migrationBackupOffered, setMigrationBackupOffered] = useState(false);
  const [migrationConsentChecked, setMigrationConsentChecked] = useState(false);
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);

  const [validatedRestore, setValidatedRestore] = useState<AnyBackupEnvelope | null>(null);
  const [restoreFilename, setRestoreFilename] = useState<string>('');
  const restoreSelectionGeneration = useRef(0);
  const validatedRestoreGeneration = useRef<number | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [recoveryBackupProof, setCurrentRecoveryBackup] = useState<{
    readonly libraryGeneration: string;
    readonly libraryRevision: number;
    readonly digest: string;
    readonly confirmation: string;
    readonly resetConfirmation: string;
    readonly counts: ReturnType<typeof recoveryLossCounts>;
  } | null>(null);
  const [currentBackupAcknowledged, setCurrentBackupAcknowledged] = useState(false);
  const [typedRecoveryConfirmation, setTypedRecoveryConfirmation] = useState('');
  const currentRecoveryBackup=recoveryBackupProof && snapshot && recoveryBackupProof.libraryGeneration===snapshot.libraryGeneration && recoveryBackupProof.libraryRevision===snapshot.libraryRevision ? recoveryBackupProof : null;
  useEffect(()=>{if(recoveryBackupProof&&!currentRecoveryBackup){setCurrentRecoveryBackup(null);setCurrentBackupAcknowledged(false);setTypedRecoveryConfirmation('');}},[recoveryBackupProof,currentRecoveryBackup]);

  useEffect(() => {
    void inspectBrowserStorageStatus(false).then(setStorageStatus);
    void getBrowserLibraryRepository().inspectStorageState().then(setMigrationInspection);
    return () => {
      restoreSelectionGeneration.current += 1;
      validatedRestoreGeneration.current = null;
    };
  }, []);

  const handleOfferV1MigrationBackup = () => {
    if (migrationInspection?.status !== 'migration-required-v1') return;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `termforge-v1-migration-backup-${stamp}.json`;
    triggerUtf8Download(filename, serializeBackupV1File(migrationInspection.v1Backup), 'application/json');
    setMigrationBackupOffered(true);
    setMigrationConsentChecked(false);
    setMigrationError(null);
  };

  const handleMigrateV1 = async () => {
    if (migrationInspection?.status !== 'migration-required-v1' || !migrationBackupOffered || !migrationConsentChecked) return;
    setMigrationBusy(true);
    setMigrationError(null);
    try {
      const digest = migrationInspection.v1Backup.digest;
      const result = await getBrowserLibraryRepository().migrateV1ToV2({
        expectedV1Digest: digest,
        acknowledgedBackupDigest: digest,
        consentedAt: new Date().toISOString(),
      });
      if (result.status === 'applied' || result.status === 'replay') {
        setMigrationInspection(await getBrowserLibraryRepository().inspectStorageState());
        await onRestored();
      } else {
        setMigrationError(`${result.status.toUpperCase()}: ${result.reason}`);
      }
    } catch (error) {
      setMigrationError(error instanceof Error ? error.message : 'V1 migration failed safely.');
    } finally {
      setMigrationBusy(false);
    }
  };

  const handleRequestPersistence = async () => {
    const status = await inspectBrowserStorageStatus(true);
    setStorageStatus(status);
  };

  const handleDownloadBackup = async () => {
    if (!snapshot) return;
    setCreatingBackup(true);
    setBackupError(null);
    setBackupInfo(null);
    try {
      const envelope = await createBackup(snapshot);
      const serialized = serializeBackupFile(envelope);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `termforge-backup-rev${snapshot.libraryRevision}-${stamp}.json`;
      triggerUtf8Download(filename, serialized, 'application/json');
      setBackupInfo(
        `Backup file "${filename}" offered for download (Rev ${snapshot.libraryRevision}, SHA-256 ${envelope.digest.slice(0, 16)}…). Verify and store this file outside your browser.`,
      );
    } catch (error) {
      setBackupError(error instanceof Error ? error.message : 'Unable to generate portable backup.');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDownloadWorkspaceBundle = async () => {
    if (!snapshot) return;
    setCreatingBackup(true);
    setBackupError(null);
    setBackupInfo(null);
    try {
      const repo = getBrowserLibraryRepository();
      const { bundle, phrasebankState } = await captureConsistentWorkspaceBundle(repo);
      const serialized = serializeWorkspaceBundleEnvelope(bundle);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `termforge-workspace-bundle-rev${bundle.lexiconBackup.snapshot.libraryRevision}-${stamp}.json`;
      triggerUtf8Download(filename, serialized, 'application/json');
      setBackupInfo(
        `Workspace bundle "${filename}" offered for download (Lexicon Rev ${bundle.lexiconBackup.snapshot.libraryRevision}${
          phrasebankState === 'present'
            ? ' + saved Phrasebank'
            : ' · no saved local Phrasebank'
        }, Bundle SHA-256 ${bundle.bundleDigest.slice(0, 16)}…).`,
      );
    } catch (error) {
      setBackupError(
        error instanceof Error ? error.message : 'Unable to generate workspace bundle archive.',
      );
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleSelectBackupFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectionGeneration = ++restoreSelectionGeneration.current;
    const file = event.target.files?.[0];
    event.target.value = '';
    validatedRestoreGeneration.current = null;
    setRestoreError(null);
    setRestoreNotice(null);
    setValidatedRestore(null);
    setCurrentRecoveryBackup(null);
    setCurrentBackupAcknowledged(false);
    setTypedRecoveryConfirmation('');

    if (!file) {
      setRestoreFilename('');
      return;
    }
    setRestoreFilename(file.name);

    if (file.size > MAX_BACKUP_FILE_BYTES) {
      setRestoreError(
        `Selected backup exceeds the ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB maximum size and was rejected without reading.`,
      );
      return;
    }

    try {
      const text = await file.text();
      if (selectionGeneration !== restoreSelectionGeneration.current) return;
      const validated = await parseBackupFileText(text);
      if (selectionGeneration !== restoreSelectionGeneration.current) return;
      validatedRestoreGeneration.current = selectionGeneration;
      setValidatedRestore(validated);
    } catch (error) {
      if (selectionGeneration === restoreSelectionGeneration.current) {
        setRestoreError(
          error instanceof Error ? error.message : 'Selected file failed backup validation.',
        );
      }
    }
  };

  const handleClearBackupSelection = () => {
    restoreSelectionGeneration.current += 1;
    validatedRestoreGeneration.current = null;
    setValidatedRestore(null);
    setRestoreFilename('');
    setRestoreError(null);
    setRestoreNotice(null);
    setCurrentRecoveryBackup(null);
    setCurrentBackupAcknowledged(false);
    setTypedRecoveryConfirmation('');
  };

  const handleConfirmRestore = async () => {
    if (
      disabled || restoring || !snapshot || !validatedRestore ||
      validatedRestoreGeneration.current !== restoreSelectionGeneration.current
    ) return;
    const targetIsEmpty =
      snapshot !== null &&
      snapshot.libraryRevision === 0 &&
      Object.values(recoveryLossCounts(snapshot)).every((count) => count === 0);
    const restoringIntoEmptyLibrary = targetIsEmpty;
    if (
      !targetIsEmpty &&
      (!currentRecoveryBackup ||
        !currentBackupAcknowledged ||
        typedRecoveryConfirmation !== currentRecoveryBackup.confirmation)
    ) {
      setRestoreError('Offer and acknowledge a fresh current-library backup, then type the exact replacement confirmation.');
      return;
    }
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);

    try {
      const repo = getBrowserLibraryRepository();
      const result = targetIsEmpty
        ? await restoreEmptyLibrary(repo, validatedRestore, approveRestore(validatedRestore))
        : await replaceNonEmptyLibrary(
            repo,
            validatedRestore,
            approveReplaceLibrary({
              targetBackup: validatedRestore,
              targetKind: 'restore-backup',
              currentLibraryGeneration: currentRecoveryBackup?.libraryGeneration ?? '',
              currentLibraryRevision: currentRecoveryBackup?.libraryRevision ?? -1,
              currentBackupDigest: currentRecoveryBackup?.digest ?? '',
              acknowledgedCurrentBackupDownload: true,
              typedConfirmation: typedRecoveryConfirmation,
            }),
          );

      if (result.status === 'applied' || result.status === 'replay') {
        setValidatedRestore(null);
        setCurrentRecoveryBackup(null);
        setCurrentBackupAcknowledged(false);
        setTypedRecoveryConfirmation('');
        await onRestored();
        setRestoreNotice(
          `${restoringIntoEmptyLibrary ? 'Restored validated backup' : 'Replaced non-empty library'} atomically (library revision ${result.revision}).`,
        );
      } else {
        setRestoreError(`${result.status.toUpperCase()}: ${result.reason}`);
      }
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : 'Atomic restore failed.');
    } finally {
      setRestoring(false);
    }
  };

  const handleOfferCurrentBackup = async () => {
    if (!snapshot || disabled || restoring) return;
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);
    setCurrentRecoveryBackup(null);
    setCurrentBackupAcknowledged(false);
    setTypedRecoveryConfirmation('');
    try {
      const live = await getBrowserLibraryRepository().snapshot();
      if (
        live.libraryGeneration !== snapshot.libraryGeneration ||
        live.libraryRevision !== snapshot.libraryRevision
      ) {
        await onRestored();
        throw new Error('Library changed before the recovery backup was prepared. Review the refreshed state and try again.');
      }
      const backup = await createBackup(live);
      if(latestSnapshot.current?.libraryGeneration!==live.libraryGeneration || latestSnapshot.current?.libraryRevision!==live.libraryRevision)throw new Error('Library changed while preparing the recovery backup. Review the latest state and try again.');
      const serialized = serializeBackupFile(backup);
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const filename = `termforge-pre-recovery-rev${live.libraryRevision}-${stamp}.json`;
      triggerUtf8Download(filename, serialized, 'application/json');
      setCurrentRecoveryBackup({
        libraryGeneration: live.libraryGeneration,
        libraryRevision: live.libraryRevision,
        digest: backup.digest,
        confirmation: recoveryConfirmationPhrase('restore-backup', live),
        resetConfirmation: recoveryConfirmationPhrase('reset-empty', live),
        counts: recoveryLossCounts(live),
      });
      setRestoreNotice(
        `Exact current-library backup ${filename} was offered for download (Rev ${live.libraryRevision}, SHA-256 ${backup.digest}). The browser cannot confirm where the file was saved.`,
      );
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : 'Unable to create the current-library recovery backup.');
    } finally {
      setRestoring(false);
    }
  };

  const handleResetLibrary = async () => {
    if (
      disabled || restoring || !snapshot ||
      !currentRecoveryBackup ||
      !currentBackupAcknowledged ||
      typedRecoveryConfirmation !== currentRecoveryBackup.resetConfirmation
    ) return;
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);
    try {
      const result = await resetLibraryToEmpty(
        getBrowserLibraryRepository(),
        approveReplaceLibrary({
          targetBackup: null,
          targetKind: 'reset-empty',
          currentLibraryGeneration: currentRecoveryBackup.libraryGeneration,
          currentLibraryRevision: currentRecoveryBackup.libraryRevision,
          currentBackupDigest: currentRecoveryBackup.digest,
          acknowledgedCurrentBackupDownload: true,
          typedConfirmation: typedRecoveryConfirmation,
        }),
      );
      if (result.status === 'applied' || result.status === 'replay') {
        setCurrentRecoveryBackup(null);
        setCurrentBackupAcknowledged(false);
        setTypedRecoveryConfirmation('');
        await onRestored();
        setRestoreNotice(`Library reset atomically to a fresh generation (revision ${result.revision}).`);
      } else {
        setRestoreError(`${result.status.toUpperCase()}: ${result.reason}`);
      }
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : 'Atomic reset failed safely.');
    } finally {
      setRestoring(false);
    }
  };

  const targetIsEmpty =
    snapshot !== null &&
    snapshot.libraryRevision === 0 &&
    Object.values(recoveryLossCounts(snapshot)).every((count) => count === 0);

  return (
    <section className="panel stack-md" aria-labelledby="backup-recovery-heading" hidden={task!=='backup'&&task!=='restore'} inert={task!=='backup'&&task!=='restore'} style={task!=='backup'&&task!=='restore'?{display:'none'}:undefined}>
      <div>
        <p className="status-label">{t('backup.backupLabel')}</p>
        <h2 id="backup-recovery-heading">{task==='restore'?t('data.task.restore'):t('data.task.backup')}</h2>
        <p className="muted small">
          {t('backup.body')}
        </p>
      </div>

      {/* Browser storage & origin isolation warning */}
      <div className="banner banner-warning">
        <div className="stack-sm">
          <div>
            <strong>{t('backup.storageWarning')}</strong> {t('backup.storageBody')}
          </div>
          {storageStatus && (
            <div className="row-inline small" style={{ justifyContent: 'space-between' }}>
              <span>
                {t('backup.persistence')}{' '}
                <strong data-testid="storage-persisted">
                  {storageStatus.persisted === true
                    ? t('backup.granted')
                    : storageStatus.persisted === false
                      ? t('backup.notGranted')
                      : t('backup.unknownGrant')}
                </strong>
                {storageStatus.quotaBytes !== null && (
                  <>
                    {' '}
                    · Usage:{' '}
                    <span className="mono">
                      {storageStatus.usageBytes===null?t('qa.unavailable'):`${(storageStatus.usageBytes / 1024).toFixed(1)} KiB`}
                    </span>{' '}
                    / Quota:{' '}
                    <span className="mono">
                      {(storageStatus.quotaBytes / (1024 * 1024)).toFixed(0)} MiB
                    </span>
                  </>
                )}
              </span>
              {task==='backup' && storageStatus.persistenceSupported && storageStatus.persisted !== true && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleRequestPersistence()}
                >
                  {t('backup.requestPersistence')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {task==='backup' && migrationInspection?.status === 'migration-required-v1' && (
        <div className="setup-card stack-sm" data-testid="v1-migration-preview">
          <p className="status-label">EXPLICIT V1 → V2 MIGRATION</p>
          <h3>{t('backup.migrationTitle')}</h3>
          <p className="muted small">
            The populated v1 database remains read-only until you offer its verified backup and explicitly approve migration.
            The migration rechecks the exact v1 digest inside the atomic upgrade; stale or blocked requests leave v1 intact.
          </p>
          <p className="mono small">V1 digest: {migrationInspection.v1Backup.digest}</p>
          <p className="small">Backup {migrationInspection.v1SerializedBytes.toLocaleString()} bytes · projected v2 {migrationInspection.estimatedV2Bytes.toLocaleString()} bytes</p>
          {migrationInspection.blockReason && <p className="banner banner-error">{migrationInspection.blockReason}</p>}
          {migrationError && <p className="banner banner-error" role="alert">{migrationError}</p>}
          <div className="form-actions">
            <button type="button" className="btn" disabled={!migrationInspection.canSafelyMigrate || migrationBusy} onClick={handleOfferV1MigrationBackup}>
              {t('backup.v1Download')}
            </button>
          </div>
          {migrationBackupOffered && (
            <label className="row-inline small">
              <input type="checkbox" checked={migrationConsentChecked} onChange={(event) => setMigrationConsentChecked(event.target.checked)} />
              {t('backup.migrationConsent')}
            </label>
          )}
          <button type="button" className="btn btn-primary" disabled={!migrationBackupOffered || !migrationConsentChecked || !migrationInspection.canSafelyMigrate || migrationBusy} onClick={() => void handleMigrateV1()}>
            {migrationBusy?t('backup.migrating'):t('backup.migrate')}
          </button>
        </div>
      )}

      <div className="stack-md">
      {/* Generate Backup (Unified Design D Frame 16: Clear backup coverage) */}
      <div className="panel stack-sm" role="tabpanel" id="data-panel-backup" aria-labelledby="data-task-backup" hidden={task!=='backup'} inert={task!=='backup'} style={task!=='backup'?{display:'none'}:undefined} data-testid="backup-create-panel">
        <h3>{t('backup.backupTitle')}</h3>
        <div
          data-testid="backup-coverage-summary"
          style={{
            padding: '0.75rem',
            backgroundColor: '#f8faf7',
            border: '1px solid var(--d-border)',
            borderRadius: '6px',
            fontSize: '0.82rem',
          }}
          className="stack-xs"
        >
          <strong>{t('backup.coverage')}</strong>
          <div>
            &bull; <strong>Canonical Lexicon Backup (<code>termforge-backup</code>):</strong>{' '}
            Restorable JSON containing all concepts, expressions, relations, assertions, provenance,
            retained sources, and audit history.
          </div>
          <div>
            &bull; <strong>Versioned Workspace Bundle (<code>termforge-workspace-bundle</code> v1):</strong>{' '}
            Packages the Lexicon backup plus your locally saved Phrasebank snapshot (when present)
            with independent SHA-256 digests.
          </div>
          <div className="muted">
            &bull; <strong>Excluded by design:</strong> Temporary session documents, unapproved AI
            drafts, model files, derived semantic caches, session credentials and presentation exports (which are not restorable backups).
          </div>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          {t('backup.maxSizePrefix')} {MAX_BACKUP_FILE_MIB} MiB. {t('backup.maxSizeBody')}
        </p>
        {backupError && (
          <div className="banner banner-error" role="alert">
            {backupError}
          </div>
        )}
        {backupInfo && (
          <div className="banner banner-success" role="status">
            {backupInfo}
          </div>
        )}
        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled || !snapshot || creatingBackup}
            onClick={() => void handleDownloadBackup()}
          >
            {creatingBackup ? t('backup.creating') : t('backup.download')}
          </button>
          <button
            type="button"
            className="btn"
            data-testid="download-workspace-bundle-btn"
            disabled={disabled || !snapshot || creatingBackup}
            onClick={() => void handleDownloadWorkspaceBundle()}
          >
            {creatingBackup ? t('backup.packaging') : t('backup.bundle')}
          </button>
          {snapshot && (
            <span className="muted small">
              Includes Rev {snapshot.libraryRevision} · {snapshot.concepts.length} concepts ·{' '}
              {snapshot.expressions.length} expressions · {snapshot.documents.length} retained
              sources
            </span>
          )}
        </div>
        <div className="panel stack-xs"><strong>{t('nav.phrasebank')}</strong><p className="small muted">{t('backup.phrasebankBody')}</p><Link href="/phrasebank" className="btn btn-sm">{t('backup.phrasebankLink')}</Link></div>
      </div>

      {/* Validate & Restore */}
      <div className="panel stack-sm" role="tabpanel" id="data-panel-restore" aria-labelledby="data-task-restore" hidden={task!=='restore'} inert={task!=='restore'} style={task!=='restore'?{display:'none'}:undefined} data-testid="backup-recovery-panel">
        <WorkspaceBundleInspectorCard disabled={disabled || creatingBackup || restoring} />
        <h3 id="restore-section-heading">{t('backup.restoreTitle')}</h3>
        <div className="small muted" data-testid="backup-recovery-state">{restoring ? t('backup.inProgress') : validatedRestore ? t('backup.validated') : restoreFilename ? t('backup.unvalidated') : t('backup.noFile')}</div>
        <div className="banner banner-info small" data-testid="cross-store-restore-gate-disclosure">
          {t('backup.independent')}
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          {t('backup.restoreBody')}
        </p>
        <p className="muted small" style={{ margin: 0 }}>
          {t('backup.selectMaxPrefix')} {MAX_BACKUP_FILE_MIB} MiB {t('backup.selectMaxSuffix')} {t('backup.selectMaxBody')}
        </p>

        {!targetIsEmpty && snapshot && (
          <div className="banner banner-info">
            Current library is non-empty (Rev {snapshot.libraryRevision}, {snapshot.concepts.length}{' '}
            concepts). A validated target file does not overwrite it; replacement and reset remain
            blocked until the separate current-library backup and confirmation steps are complete.
          </div>
        )}

        <div className="field">
          <label htmlFor="backup-file-input">{t('backup.restoreSelect')}</label>
          <input
            id="backup-file-input"
            type="file"
            accept=".json,application/json"
            className="input"
            disabled={disabled || restoring}
            onChange={(event) => void handleSelectBackupFile(event)}
          />
          {restoreFilename && (
            <button
              type="button"
              className="btn btn-secondary"
              data-testid="clear-restore-selection"
              disabled={disabled || restoring}
              onClick={handleClearBackupSelection}
            >
              {t('backup.clearBackup')}
            </button>
          )}
        </div>

        {restoreError && (
          <div className="banner banner-error" role="alert">
            <strong>{t('backup.restoreError')}</strong> {restoreError}
          </div>
        )}

        {restoreNotice && (
          <div className="banner banner-success" role="status">
            {restoreNotice}
          </div>
        )}

        {validatedRestore && (
          <div className="setup-card" style={{ padding: '1rem' }} data-testid="restore-preview">
            <p className="status-label">{t('backup.preview')}</p>
            <h3 style={{ marginBottom: '0.4rem' }}>
              {restoreFilename || 'Portable backup'} — SHA-256 verified
            </h3>
            <div className="metrics-strip">
              <div className="metric-chip">
                <span>{t('backup.revision')}</span>
                <strong>Rev {validatedRestore.snapshot.libraryRevision}</strong>
              </div>
              <div className="metric-chip">
                <span>{t('backup.conceptCount')}</span>
                <strong>{validatedRestore.snapshot.concepts.length}</strong>
              </div>
              <div className="metric-chip">
                <span>{t('backup.expressionCount')}</span>
                <strong>{validatedRestore.snapshot.expressions.length}</strong>
              </div>
              <div className="metric-chip">
                <span>{t('backup.assertions')}</span>
                <strong>{validatedRestore.snapshot.assertions.length}</strong>
              </div>
              <div className="metric-chip">
                <span>{t('backup.sources')}</span>
                <strong>{validatedRestore.snapshot.documents.length}</strong>
              </div>
              <div className="metric-chip">
                <span>{t('backup.audit')}</span>
                <strong>{validatedRestore.snapshot.audit.length}</strong>
              </div>
            </div>
            <p className="mono small muted" style={{ wordBreak: 'break-all' }}>
              Digest: {validatedRestore.digest}
            </p>
            {!targetIsEmpty && snapshot && (
              <div className="stack-sm" data-testid="nonempty-recovery-preview">
                <h4>{t('backup.remove')}</h4>
                <p className="small muted">
                  {Object.entries(recoveryLossCounts(snapshot))
                    .map(([kind, count]) => `${count} ${kind}`)
                    .join(' · ')}
                </p>
                <h4>{t('backup.retain')}</h4>
                <p className="small muted">
                  {Object.entries(recoveryLossCounts(validatedRestore.snapshot))
                    .map(([kind, count]) => `${count} ${kind}`)
                    .join(' · ')}
                </p>
                <button
                  type="button"
                  className="btn"
                  disabled={restoring || disabled}
                  onClick={() => void handleOfferCurrentBackup()}
                  data-testid="offer-current-recovery-backup"
                >
                  {restoring ? t('backup.preparing') : t('backup.downloadCurrent')}
                </button>
                {currentRecoveryBackup && (
                  <>
                    <p className="mono small" data-testid="current-recovery-proof">
                      Current Rev {currentRecoveryBackup.libraryRevision} · SHA-256 {currentRecoveryBackup.digest}
                    </p>
                    <label className="checkbox-row small">
                      <input
                        type="checkbox"
                        data-testid="ack-current-backup-download"
                        checked={currentBackupAcknowledged}
                        onChange={(event) => setCurrentBackupAcknowledged(event.target.checked)}
                      />
                      {t('backup.ack')}
                    </label>
                    <p className="small">
                      {t('backup.typeReplace')} <span className="mono" data-testid="recovery-replace-phrase">{currentRecoveryBackup.confirmation}</span>.
                    </p>
                    <p className="small">
                      {t('backup.typeReset')} <span className="mono" data-testid="recovery-reset-phrase">{currentRecoveryBackup.resetConfirmation}</span>.
                    </p>
                    <label className="field">
                      <span>{t('backup.typed')}</span>
                      <input
                        className="input"
                        data-testid="typed-recovery-confirmation"
                        value={typedRecoveryConfirmation}
                        onChange={(event) => setTypedRecoveryConfirmation(event.target.value)}
                      />
                    </label>
                  </>
                )}
              </div>
            )}
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  restoring ||
                  disabled ||
                  (!targetIsEmpty &&
                    (!currentRecoveryBackup ||
                      !currentBackupAcknowledged ||
                      typedRecoveryConfirmation !== currentRecoveryBackup.confirmation))
                }
                data-testid={targetIsEmpty ? 'confirm-empty-restore' : 'confirm-nonempty-replacement'}
                onClick={() => void handleConfirmRestore()}
              >
                {restoring ? t('backup.recovering') : targetIsEmpty ? t('backup.empty') : t('backup.replace')}
              </button>
              <button
                type="button"
                className="btn"
                disabled={restoring}
                onClick={handleClearBackupSelection}
              >
                {t('backup.cancelRestore')}
              </button>
            </div>
          </div>
        )}
        {!targetIsEmpty && snapshot && (
          <div className="setup-card stack-sm" data-testid="reset-empty-preview">
            <p className="status-label">{t('backup.resetLabel')}</p>
            <p className="small muted">
              {t('backup.resetBody')}
            </p>
            <p className="small muted">{Object.entries(recoveryLossCounts(snapshot)).map(([kind,count])=>`${count} ${kind}`).join(' · ')}</p>
            <button
              type="button"
              className="btn"
              disabled={restoring || disabled}
              onClick={() => void handleOfferCurrentBackup()}
              data-testid="offer-reset-backup"
            >
              {restoring ? t('backup.preparing') : t('backup.downloadReset')}
            </button>
            {currentRecoveryBackup && (
              <>
                <p className="mono small" data-testid="reset-recovery-proof">
                  Current Rev {currentRecoveryBackup.libraryRevision} · SHA-256 {currentRecoveryBackup.digest}
                </p>
                <label className="checkbox-row small">
                  <input
                    type="checkbox"
                    data-testid="ack-reset-backup-download"
                    checked={currentBackupAcknowledged}
                    onChange={(event) => setCurrentBackupAcknowledged(event.target.checked)}
                  />
                  {t('backup.ack')}
                </label>
                <p className="small">
                  {t('backup.typeReset')} <span className="mono" data-testid="reset-panel-confirmation-phrase">{currentRecoveryBackup.resetConfirmation}</span>.
                </p>
                <label className="field">
                  <span>{t('backup.typedReset')}</span>
                  <input
                    className="input"
                    data-testid="typed-reset-confirmation"
                    value={typedRecoveryConfirmation}
                    onChange={(event) => setTypedRecoveryConfirmation(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={
                    restoring ||
                    disabled ||
                    !currentBackupAcknowledged ||
                    typedRecoveryConfirmation !== currentRecoveryBackup.resetConfirmation
                  }
                  onClick={() => void handleResetLibrary()}
                  data-testid="confirm-empty-reset"
                >
                  {t('backup.reset')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      </div>
    </section>
  );
}
