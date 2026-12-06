'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { formatRecoveryNotice, recoveryValidationNotice, type RecoveryNotice } from './recovery-copy';

import { useEffect, useRef, useState } from 'react';
import {
  MAX_WORKSPACE_BUNDLE_BYTES,
  extractIndependentlyRestorableFiles,
  parseAndValidateWorkspaceBundle,
  type ExtractedWorkspaceBackupFiles,
} from '@/application/workspace-bundle';

function triggerDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * H01 / F10 / FC-B09 — Non-destructive Workspace Bundle Inspector & Independent Component Extractor
 *
 * Verifies the outer bundle SHA-256 digest and nested Lexicon + Phrasebank digests before
 * offering the two independently restorable component files (`termforge-backup` and
 * `termforge-phrasebank`). Guards against stale async file-read races with a monotonic
 * selection generation counter. Keeps `combinedCrossStoreDestructiveRestoreEnabled: false`.
 */
export function WorkspaceBundleInspectorCard({ disabled }: { readonly disabled: boolean }) {
  const {t}=useUiLocale();
  const [bundleFileName, setBundleFileName] = useState('');
  const [bundleError, setBundleError] = useState<RecoveryNotice | null>(null);
  const [extracted, setExtracted] = useState<{
    readonly bundleDigest: string;
    readonly lexiconRevision: number;
    readonly lexiconConceptCount: number;
    readonly phrasebankPresent: boolean;
    readonly files: ExtractedWorkspaceBackupFiles;
  } | null>(null);
  const selectionGenRef = useRef(0);

  useEffect(() => {
    const genRef = selectionGenRef;
    return () => {
      genRef.current += 1;
    };
  }, []);

  const handleClearBundleSelection = () => {
    selectionGenRef.current += 1;
    setBundleFileName('');
    setBundleError(null);
    setExtracted(null);
  };

  const handleSelectBundleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const capturedGen = ++selectionGenRef.current;
    const file = e.target.files?.[0];
    e.target.value = '';
    setBundleError(null);
    setExtracted(null);
    if (!file) {
      setBundleFileName('');
      return;
    }
    setBundleFileName(file.name);
    if (file.size > MAX_WORKSPACE_BUNDLE_BYTES) {
      setBundleError(
        { key: 'recovery.bundleOversize', params: { bytes: file.size.toLocaleString('en-US'), limit: (MAX_WORKSPACE_BUNDLE_BYTES / (1024 * 1024)).toFixed(0) } },
      );
      return;
    }
    try {
      const text = await file.text();
      if (capturedGen !== selectionGenRef.current) return;
      const validated = await parseAndValidateWorkspaceBundle(text);
      if (capturedGen !== selectionGenRef.current) return;
      const files = extractIndependentlyRestorableFiles(validated);
      setExtracted({
        bundleDigest: validated.bundleDigest,
        lexiconRevision: validated.lexiconBackup.snapshot.libraryRevision,
        lexiconConceptCount: validated.lexiconBackup.snapshot.concepts.length,
        phrasebankPresent: validated.phrasebankBackup !== null,
        files,
      });
    } catch (err) {
      if (capturedGen !== selectionGenRef.current) return;
      setBundleError(
        recoveryValidationNotice(err, 'bundle'),
      );
    }
  };

  return (
    <div
      className="setup-card stack-sm"
      style={{ padding: '1rem' }}
      data-testid="workspace-bundle-inspector-card"
    >
      <p className="status-label">{t('bundle.label')}</p>
      <h4 style={{ margin: 0 }}>
        {t('bundle.title')}
      </h4>
      <p className="muted small" style={{ margin: 0 }}>
        {t('bundle.body')}
      </p>

      <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem', alignItems: 'flex-end' }}>
        <div className="field" style={{ flex: '1 1 280px', marginBottom: 0 }}>
          <label htmlFor="workspace-bundle-file-input">
            {t('bundle.select')}
          </label>
          <input
            id="workspace-bundle-file-input"
            type="file"
            accept=".json,application/json"
            className="input"
            disabled={disabled}
            data-testid="workspace-bundle-file-input"
            onChange={(e) => void handleSelectBundleFile(e)}
          />
        </div>
        {(bundleFileName || bundleError || extracted) && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={disabled}
            onClick={handleClearBundleSelection}
            data-testid="clear-bundle-selection-btn"
          >
            {t('bundle.clear')}
          </button>
        )}
      </div>

      {bundleError && (
        <div className="banner banner-error small" role="alert" data-testid="workspace-bundle-error">
          <strong>{t('bundle.error')}</strong> {formatRecoveryNotice(t, bundleError)}
        </div>
      )}

      {extracted && (
        <div className="stack-xs" data-testid="workspace-bundle-verified-preview">
          <p className="mono small" style={{ margin: 0 }}>
            {t('bundle.verified')} <strong>{bundleFileName}</strong> · {t('bundle.sha')}{' '}
            {extracted.bundleDigest.slice(0, 16)}… · {t('bundle.lexRev')} {extracted.lexiconRevision} (
            {extracted.lexiconConceptCount} {t('bundle.concepts')}) · {t('bundle.phrasebankLabel')}{' '}
            {extracted.phrasebankPresent ? t('bundle.included') : t('bundle.none')}
          </p>
          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="extract-bundle-lexicon-btn"
              onClick={() =>
                triggerDownload(
                  extracted.files.lexiconFilename,
                  extracted.files.lexiconBackupJson,
                )
              }
            >
              {t('bundle.lexicon')}
            </button>
            {extracted.files.phrasebankBackupJson && extracted.files.phrasebankFilename && (
              <button
                type="button"
                className="btn btn-sm"
                data-testid="extract-bundle-phrasebank-btn"
                onClick={() =>
                  triggerDownload(
                    extracted.files.phrasebankFilename!,
                    extracted.files.phrasebankBackupJson!,
                  )
                }
              >
                {t('bundle.phrasebank')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
