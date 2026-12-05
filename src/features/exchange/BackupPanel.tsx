'use client';

import { useEffect, useRef, useState } from 'react';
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

export function BackupPanel({ snapshot, disabled, onRestored }: BackupPanelProps) {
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
  const [currentRecoveryBackup, setCurrentRecoveryBackup] = useState<{
    readonly libraryGeneration: string;
    readonly libraryRevision: number;
    readonly digest: string;
    readonly confirmation: string;
    readonly resetConfirmation: string;
    readonly counts: ReturnType<typeof recoveryLossCounts>;
  } | null>(null);
  const [currentBackupAcknowledged, setCurrentBackupAcknowledged] = useState(false);
  const [typedRecoveryConfirmation, setTypedRecoveryConfirmation] = useState('');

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
      !validatedRestore ||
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
    if (!snapshot) return;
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
      !snapshot ||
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
    <section className="panel stack-md" aria-labelledby="backup-recovery-heading">
      <div>
        <p className="status-label">PORTABLE BACKUP &amp; ATOMIC RECOVERY (C2 / C3)</p>
        <h2 id="backup-recovery-heading">Backup &amp; recovery</h2>
        <p className="muted small">
          Portable backups use format <span className="mono">termforge-backup</span> with a
          canonical SHA-256 digest over the complete persisted library snapshot (concepts,
          expressions, assertions, provenance, retained sources, runs, batches, and audit).
          Presentation exports are never accepted as backups.
        </p>
      </div>

      {/* Browser storage & origin isolation warning */}
      <div className="banner banner-warning">
        <div className="stack-sm">
          <div>
            <strong>Browser storage is not a permanent backup:</strong> IndexedDB data is isolated
            to this exact browser origin and may be evicted by the browser or lost when clearing
            site data or switching disposable preview origins. Download portable backups regularly.
          </div>
          {storageStatus && (
            <div className="row-inline small" style={{ justifyContent: 'space-between' }}>
              <span>
                Persistent storage grant:{' '}
                <strong data-testid="storage-persisted">
                  {storageStatus.persisted === true
                    ? 'granted (true)'
                    : storageStatus.persisted === false
                      ? 'not granted (false)'
                      : 'unknown / unsupported'}
                </strong>
                {storageStatus.quotaBytes !== null && (
                  <>
                    {' '}
                    · Usage:{' '}
                    <span className="mono">
                      {((storageStatus.usageBytes ?? 0) / 1024).toFixed(1)} KiB
                    </span>{' '}
                    / Quota:{' '}
                    <span className="mono">
                      {(storageStatus.quotaBytes / (1024 * 1024)).toFixed(0)} MiB
                    </span>
                  </>
                )}
              </span>
              {storageStatus.persistenceSupported && storageStatus.persisted !== true && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => void handleRequestPersistence()}
                >
                  Request browser persistence
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {migrationInspection?.status === 'migration-required-v1' && (
        <div className="setup-card stack-sm" data-testid="v1-migration-preview">
          <p className="status-label">EXPLICIT V1 → V2 MIGRATION</p>
          <h3>Review and back up the existing library first</h3>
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
              Download exact v1 backup
            </button>
          </div>
          {migrationBackupOffered && (
            <label className="row-inline small">
              <input type="checkbox" checked={migrationConsentChecked} onChange={(event) => setMigrationConsentChecked(event.target.checked)} />
              I saved this v1 backup outside the browser and approve migrating this library to schema v2.
            </label>
          )}
          <button type="button" className="btn btn-primary" disabled={!migrationBackupOffered || !migrationConsentChecked || !migrationInspection.canSafelyMigrate || migrationBusy} onClick={() => void handleMigrateV1()}>
            {migrationBusy ? 'Migrating atomically…' : 'Approve and migrate v1 library'}
          </button>
        </div>
      )}

      <div className="workbench-grid-equal backup-recovery-grid">
      {/* Generate Backup (Unified Design D Frame 16: Clear backup coverage) */}
      <div className="panel stack-sm" data-testid="backup-create-panel">
        <h3>1. Create complete portable backup</h3>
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
          <strong>What is included in backups (F10 coverage transparency):</strong>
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
          Recoverable backups are limited to {MAX_BACKUP_FILE_MIB} MiB. Larger libraries cannot be offered as a backup;
          the file is never truncated.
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
            {creatingBackup ? 'Generating backup…' : 'Download complete backup (.json)'}
          </button>
          <button
            type="button"
            className="btn"
            data-testid="download-workspace-bundle-btn"
            disabled={disabled || !snapshot || creatingBackup}
            onClick={() => void handleDownloadWorkspaceBundle()}
          >
            {creatingBackup ? 'Packaging bundle…' : 'Download workspace bundle (.json)'}
          </button>
          {snapshot && (
            <span className="muted small">
              Includes Rev {snapshot.libraryRevision} · {snapshot.concepts.length} concepts ·{' '}
              {snapshot.expressions.length} expressions · {snapshot.documents.length} retained
              sources
            </span>
          )}
        </div>
        <div className="panel stack-xs"><strong>Phrasebank</strong><p className="small muted">Independent phrase and editorial workspace. Save its portable file in Phrasebank; a workspace bundle includes the locally saved snapshot when present.</p><Link href="/phrasebank" className="btn btn-sm">Open Phrasebank backup controls</Link></div>
        <WorkspaceBundleInspectorCard disabled={disabled || creatingBackup} />
      </div>

      {/* Validate & Restore */}
      <div className="panel stack-sm" data-testid="backup-recovery-panel">
        <h3 id="restore-section-heading">2. Validate &amp; recover a canonical library backup</h3>
        <div className="small muted" data-testid="backup-recovery-state">{restoring ? 'Recovery operation in progress' : validatedRestore ? 'Backup validated — review impact and confirm before recovery' : restoreFilename ? 'Selected file is not yet validated' : 'No file selected — no restoration started'}</div>
        <div className="banner banner-info small" data-testid="cross-store-restore-gate-disclosure">
          <strong>Independent store safety boundary:</strong> Restoring a canonical Lexicon backup
          validates its SHA-256 digest and preserves your separate Phrasebank store untouched.
          Combined cross-store destructive restore remains safely gated until atomic cross-store
          rollback qualification is completed.
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Empty libraries can restore a verified backup directly. Replacing a non-empty library or
          resetting it requires an exact current-library backup offer, explicit acknowledgment,
          generation/revision/digest revalidation, and typed confirmation.
        </p>
        <p className="muted small" style={{ margin: 0 }}>
          Selected backup file must be {MAX_BACKUP_FILE_MIB} MiB or smaller. Oversized files are rejected before they are read.
        </p>

        {!targetIsEmpty && snapshot && (
          <div className="banner banner-info">
            Current library is non-empty (Rev {snapshot.libraryRevision}, {snapshot.concepts.length}{' '}
            concepts). A validated target file does not overwrite it; replacement and reset remain
            blocked until the separate current-library backup and confirmation steps are complete.
          </div>
        )}

        <div className="field">
          <label htmlFor="backup-file-input">Select portable backup file (.json)</label>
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
              Clear selected backup
            </button>
          )}
        </div>

        {restoreError && (
          <div className="banner banner-error" role="alert">
            <strong>Backup validation / restore error:</strong> {restoreError}
          </div>
        )}

        {restoreNotice && (
          <div className="banner banner-success" role="status">
            {restoreNotice}
          </div>
        )}

        {validatedRestore && (
          <div className="setup-card" style={{ padding: '1rem' }} data-testid="restore-preview">
            <p className="status-label">VALIDATED BACKUP PREVIEW</p>
            <h3 style={{ marginBottom: '0.4rem' }}>
              {restoreFilename || 'Portable backup'} — SHA-256 verified
            </h3>
            <div className="metrics-strip">
              <div className="metric-chip">
                <span>Revision</span>
                <strong>Rev {validatedRestore.snapshot.libraryRevision}</strong>
              </div>
              <div className="metric-chip">
                <span>Concepts</span>
                <strong>{validatedRestore.snapshot.concepts.length}</strong>
              </div>
              <div className="metric-chip">
                <span>Expressions</span>
                <strong>{validatedRestore.snapshot.expressions.length}</strong>
              </div>
              <div className="metric-chip">
                <span>Assertions</span>
                <strong>{validatedRestore.snapshot.assertions.length}</strong>
              </div>
              <div className="metric-chip">
                <span>Retained sources</span>
                <strong>{validatedRestore.snapshot.documents.length}</strong>
              </div>
              <div className="metric-chip">
                <span>Audit entries</span>
                <strong>{validatedRestore.snapshot.audit.length}</strong>
              </div>
            </div>
            <p className="mono small muted" style={{ wordBreak: 'break-all' }}>
              Digest: {validatedRestore.digest}
            </p>
            {!targetIsEmpty && snapshot && (
              <div className="stack-sm" data-testid="nonempty-recovery-preview">
                <h4>Current data that replacement will remove</h4>
                <p className="small muted">
                  {Object.entries(recoveryLossCounts(snapshot))
                    .map(([kind, count]) => `${count} ${kind}`)
                    .join(' · ')}
                </p>
                <h4>Incoming data that replacement will retain</h4>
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
                  {restoring ? 'Preparing verified backup…' : 'Download exact current-library backup'}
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
                      I acknowledge the exact current-library backup download opportunity. The browser cannot verify whether or where it was saved.
                    </label>
                    <p className="small">
                      To replace, type <span className="mono" data-testid="recovery-replace-phrase">{currentRecoveryBackup.confirmation}</span>.
                    </p>
                    <p className="small">
                      To reset, type <span className="mono" data-testid="recovery-reset-phrase">{currentRecoveryBackup.resetConfirmation}</span>.
                    </p>
                    <label className="field">
                      <span>Typed recovery confirmation</span>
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
                {restoring ? 'Recovering…' : targetIsEmpty ? 'Restore into empty library' : 'Replace non-empty library'}
              </button>
              <button
                type="button"
                className="btn"
                disabled={restoring}
                onClick={handleClearBackupSelection}
              >
                Cancel restore
              </button>
            </div>
          </div>
        )}
        {!targetIsEmpty && snapshot && (
          <div className="setup-card stack-sm" data-testid="reset-empty-preview">
            <p className="status-label">GUARDED EMPTY RESET</p>
            <p className="small muted">
              Reset removes canonical library records atomically, advances to a fresh generation,
              and preserves the independent Phrasebank workspace. The exact loss counts above apply.
            </p>
            <button
              type="button"
              className="btn"
              disabled={restoring || disabled}
              onClick={() => void handleOfferCurrentBackup()}
              data-testid="offer-reset-backup"
            >
              {restoring ? 'Preparing verified backup…' : 'Download exact current-library backup for reset'}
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
                  I acknowledge the current-library backup download opportunity; the browser cannot verify whether or where it was saved.
                </label>
                <p className="small">
                  Type <span className="mono" data-testid="reset-panel-confirmation-phrase">{currentRecoveryBackup.resetConfirmation}</span> to reset.
                </p>
                <label className="field">
                  <span>Typed reset confirmation</span>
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
                  Reset library to empty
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
