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
  getBrowserReviewInboxStore,
  type ReviewInboxStorePort,
} from '@/adapters/storage/review-inbox-store';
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
import { formatRecoveryNotice, recoveryResultNotice, recoveryValidationNotice, recoveryPreparationNotice, type RecoveryNotice } from './recovery-copy';

const MAX_BACKUP_FILE_MIB = (MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0);

const RECOVERY_COUNT_KEYS = {
  concepts: 'recovery.count.concepts',
  expressions: 'recovery.count.expressions',
  assertions: 'recovery.count.assertions',
  sources: 'recovery.count.sources',
  runs: 'recovery.count.runs',
  provenance: 'recovery.count.provenance',
  evidence: 'recovery.count.evidence',
  relations: 'recovery.count.relations',
  domainProfiles: 'recovery.count.domainProfiles',
  decisions: 'recovery.count.decisions',
  batches: 'recovery.count.batches',
  audit: 'recovery.count.audit',
  recoveryHistory: 'recovery.count.recoveryHistory',
} as const satisfies Record<keyof ReturnType<typeof recoveryLossCounts>, import('@/features/ui-locale/locale-catalog').UiMessageKey>;

function formatRecoveryCounts(t: (key: import('@/features/ui-locale/locale-catalog').UiMessageKey) => string, counts: ReturnType<typeof recoveryLossCounts>): string {
  return (Object.keys(counts) as (keyof typeof counts)[]).map(kind => `${counts[kind]} ${t(RECOVERY_COUNT_KEYS[kind])}`).join(' · ');
}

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

export interface PurgeStaleReviewInboxOptions {
  readonly replacedLibraryGeneration: string;
  readonly expectedActiveGeneration: string;
  readonly getAuthoritativeGeneration?: () => Promise<string | null>;
  readonly getStore?: () => Pick<ReviewInboxStorePort, 'purgeGeneration'>;
}

/**
 * Non-blocking post-commit hygiene step executed outside the canonical Lexicon
 * transaction AFTER recovery UI reporting completes. Acquires both the
 * authoritative Lexicon repository and the Review Inbox store inside `try`,
 * verifies against the live canonical Lexicon generation that
 * `replacedLibraryGeneration` has been superseded, and deletes strictly rows
 * tagged with `replacedLibraryGeneration` so concurrent-tab newer generations
 * can never be deleted. Never blocks or rolls back canonical Lexicon recovery
 * and never touches `termforge-staging-v1`.
 */
export async function purgeStaleReviewInboxForGeneration(
  options: PurgeStaleReviewInboxOptions,
): Promise<void> {
  try {
    const replacedGen = options.replacedLibraryGeneration.trim();
    const expectedActiveGen = options.expectedActiveGeneration.trim();
    if (!replacedGen || !expectedActiveGen || replacedGen === expectedActiveGen) {
      return;
    }

    const readAuthoritativeGeneration =
      options.getAuthoritativeGeneration ??
      (async () => (await getBrowserLibraryRepository().snapshot()).libraryGeneration);
    const liveGeneration = await readAuthoritativeGeneration();
    if (!liveGeneration || liveGeneration.trim() === replacedGen) {
      return;
    }

    const store = (options.getStore ?? getBrowserReviewInboxStore)();
    const purgeResult = await store.purgeGeneration(replacedGen);
    if (!purgeResult.ok) {
      console.warn(
        `[TermForge] Non-blocking Review Inbox generation purge returned ${purgeResult.errorCode}: ${purgeResult.errorMessage}`,
      );
    }
  } catch (error) {
    console.warn(
      '[TermForge] Non-blocking Review Inbox generation purge threw unexpectedly:',
      error,
    );
  }
}

export function BackupPanel({ snapshot, disabled, onRestored, task }: BackupPanelProps) {
  const {t}=useUiLocale();
  const latestSnapshot=useRef(snapshot);latestSnapshot.current=snapshot;
  const [storageStatus, setStorageStatus] = useState<BrowserStorageStatus | null>(null);
  const [backupInfo, setBackupInfo] = useState<RecoveryNotice | null>(null);
  const [backupError, setBackupError] = useState<RecoveryNotice | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [migrationInspection, setMigrationInspection] = useState<LibraryStorageInspection | null>(null);
  const [migrationBackupOffered, setMigrationBackupOffered] = useState(false);
  const [migrationConsentChecked, setMigrationConsentChecked] = useState(false);
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [migrationError, setMigrationError] = useState<RecoveryNotice | null>(null);

  const [validatedRestore, setValidatedRestore] = useState<AnyBackupEnvelope | null>(null);
  const [restoreFilename, setRestoreFilename] = useState<string>('');
  const restoreSelectionGeneration = useRef(0);
  const validatedRestoreGeneration = useRef<number | null>(null);
  const [restoreError, setRestoreError] = useState<RecoveryNotice | null>(null);
  const [restoreNotice, setRestoreNotice] = useState<RecoveryNotice | null>(null);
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
        setMigrationError(recoveryResultNotice(result));
      }
    } catch (error) {
      setMigrationError({ key: 'recovery.migrationUnconfirmed' });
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
        { key: 'recovery.backupOffered', params: { filename, revision: snapshot.libraryRevision, digest: envelope.digest.slice(0, 16) } },
      );
    } catch (error) {
      setBackupError({ key: 'recovery.backupFailed' });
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
        { key: phrasebankState === 'present' ? 'recovery.bundleOfferedPresent' : 'recovery.bundleOfferedAbsent', params: { filename, revision: bundle.lexiconBackup.snapshot.libraryRevision, digest: bundle.bundleDigest.slice(0, 16) } },
      );
    } catch (error) {
      setBackupError(
        { key: 'recovery.bundleFailed' },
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
        { key: 'recovery.backupOversize', params: { limit: MAX_BACKUP_FILE_MIB } },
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
          recoveryValidationNotice(error, 'backup'),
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
      setRestoreError({ key: 'recovery.freshApproval' });
      return;
    }
    setRestoring(true);
    setRestoreError(null);
    setRestoreNotice(null);

    try {
      const priorLibraryGeneration =
        currentRecoveryBackup?.libraryGeneration ?? snapshot.libraryGeneration;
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
          { key: restoringIntoEmptyLibrary ? 'recovery.restored' : 'recovery.replaced', params: { revision: result.revision } },
        );
        void purgeStaleReviewInboxForGeneration({
          replacedLibraryGeneration: priorLibraryGeneration,
          expectedActiveGeneration: result.generation,
        });
      } else {
        setRestoreError(recoveryResultNotice(result));
      }
    } catch (error) {
      setRestoreError({ key: 'recovery.restoreUnconfirmed' });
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
        { key: 'recovery.currentOffered', params: { filename, revision: live.libraryRevision, digest: backup.digest } },
      );
    } catch (error) {
      setRestoreError(recoveryPreparationNotice(error));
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
      const priorLibraryGeneration = currentRecoveryBackup.libraryGeneration;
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
        setRestoreNotice({ key: 'recovery.reset', params: { revision: result.revision } });
        void purgeStaleReviewInboxForGeneration({
          replacedLibraryGeneration: priorLibraryGeneration,
          expectedActiveGeneration: result.generation,
        });
      } else {
        setRestoreError(recoveryResultNotice(result));
      }
    } catch (error) {
      setRestoreError({ key: 'recovery.resetUnconfirmed' });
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
                    · {t('recovery.usage')}{' '}
                    <span className="mono">
                      {storageStatus.usageBytes===null?t('qa.unavailable'):`${(storageStatus.usageBytes / 1024).toFixed(1)} KiB`}
                    </span>{' '}
                    / {t('recovery.quota')}{' '}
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
          <p className="status-label">{t('closure.backup.migration')}</p>
          <h3>{t('backup.migrationTitle')}</h3>
          <p className="muted small">
            {t('closure.backup.migrationBody')}
          </p>
          <p className="mono small">{t('closure.backup.v1Digest')} {migrationInspection.v1Backup.digest}</p>
          <p className="small">{t('closure.backup.bytes').replace('{backup}', () => String(migrationInspection.v1SerializedBytes.toLocaleString())).replace('{projected}', () => String(migrationInspection.estimatedV2Bytes.toLocaleString()))}</p>
          {migrationInspection.blockReason && <p className="banner banner-error">{formatRecoveryNotice(t, migrationInspection.blockReason === `Migration backups exceed the ${MAX_BACKUP_FILE_BYTES}-byte file limit.` ? { key: 'recovery.migrationLimit', params: { limit: MAX_BACKUP_FILE_BYTES } } : { key: 'recovery.migrationBlocked' })}</p>}
          {migrationError && <p className="banner banner-error" role="alert">{formatRecoveryNotice(t, migrationError)}</p>}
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
            &bull; <strong>{t('closure.backup.lexicon')}<code>termforge-backup</code>):</strong>{' '}
            {t('closure.backup.lexiconBody')}
          </div>
          <div>
            &bull; <strong>{t('closure.backup.bundle')}<code>termforge-workspace-bundle</code> v1):</strong>{' '}
            {t('closure.backup.bundleBody')}
          </div>
          <div>
            &bull; <strong>{t('closure.backup.separateStores')}</strong>{' '}
            {t('closure.backup.separateStoresBody')}
          </div>
          <div className="muted">
            &bull; <strong>{t('closure.backup.excluded')}</strong> {t('closure.backup.excludedBody')}
          </div>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          {t('backup.maxSizePrefix')} {MAX_BACKUP_FILE_MIB} MiB. {t('backup.maxSizeBody')}
        </p>
        {backupError && (
          <div className="banner banner-error" role="alert">
            {formatRecoveryNotice(t, backupError)}
          </div>
        )}
        {backupInfo && (
          <div className="banner banner-success" role="status">
            {formatRecoveryNotice(t, backupInfo)}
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
              {formatRecoveryNotice(t, { key: 'recovery.includes', params: { revision: snapshot.libraryRevision, concepts: snapshot.concepts.length, expressions: snapshot.expressions.length, sources: snapshot.documents.length } })}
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
            {t('closure.backup.nonempty').replace('{revision}', () => String(snapshot.libraryRevision)).replace('{count}', () => String(snapshot.concepts.length))}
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
            <strong>{t('backup.restoreError')}</strong> {formatRecoveryNotice(t, restoreError)}
          </div>
        )}

        {restoreNotice && (
          <div className="banner banner-success" role="status">
            {formatRecoveryNotice(t, restoreNotice)}
          </div>
        )}

        {validatedRestore && (
          <div className="setup-card" style={{ padding: '1rem' }} data-testid="restore-preview">
            <p className="status-label">{t('backup.preview')}</p>
            <h3 style={{ marginBottom: '0.4rem' }}>
              {restoreFilename || t('recovery.portable')} — {t('recovery.verified')}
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
              {t('recovery.digest')} {validatedRestore.digest}
            </p>
            {!targetIsEmpty && snapshot && (
              <div className="stack-sm" data-testid="nonempty-recovery-preview">
                <h4>{t('backup.remove')}</h4>
                <p className="small muted">
                  {formatRecoveryCounts(t, recoveryLossCounts(snapshot))}
                </p>
                <h4>{t('backup.retain')}</h4>
                <p className="small muted">
                  {formatRecoveryCounts(t, recoveryLossCounts(validatedRestore.snapshot))}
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
                      {t('recovery.currentRevision')} {currentRecoveryBackup.libraryRevision} · SHA-256 {currentRecoveryBackup.digest}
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
            <p className="small muted">{formatRecoveryCounts(t, recoveryLossCounts(snapshot))}</p>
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
                  {t('recovery.currentRevision')} {currentRecoveryBackup.libraryRevision} · SHA-256 {currentRecoveryBackup.digest}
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
