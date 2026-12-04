'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import { applyChange, listLibrary } from '@/application/library';
import {
  APPROVED_SYNTHETIC_IMPORT_FIXTURES,
  DELIMITED_INTAKE_LIMITS,
  type BlankLinePolicy,
  type DelimitedDelimiter,
} from '@/domain/delimited-intake';
import {
  CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS,
  planReviewedAdditiveImportBatches,
} from '@/domain/general-delimited-intake';
import {
  formatLanguageUse,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  applyStagingMapping,
  type StagingMappingSpec,
} from '@/domain/staging-mapping';
import {
  buildSuggestedInitialDecisions,
  evaluateStagingReview,
  type StagedRowUserDecision,
} from '@/domain/staging-review';
import { RevisionReconciliationController } from '@/features/extraction/concurrency-controller';
import {
  DataOperationsSessionController,
  type DataOperationsViewState,
  type MultiBatchImportSlot,
} from './data-operations-controller';
import {
  ImportProposalCard,
  StagingMappingCard,
} from './DataOperationsSubPanels';

const STAGING_PAGE_SIZE = 50;

interface DataOperationsPanelProps {
  snapshot: LibrarySnapshot | null;
  disabled: boolean;
  onSnapshotChanged: (nextSnapshot?: LibrarySnapshot) => Promise<void>;
}

function triggerUtf8FileDownload(filename: string, content: string, mimeType: string): void {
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

function encodeLanguageUseOption(lang: LanguageUse): string {
  if (lang.kind === 'shared') return 'shared';
  if (lang.kind === 'undetermined') return 'undetermined';
  return lang.tag;
}

function decodeLanguageUseOption(value: string): LanguageUse {
  if (value === 'shared') return { kind: 'shared' };
  if (value === 'undetermined') return { kind: 'undetermined' };
  if (value === 'en' || value === 'en-US' || value === 'en-GB' || value === 'tr') {
    return { kind: 'language', tag: value };
  }
  return { kind: 'undetermined' };
}

const INITIAL_VIEW_STATE: DataOperationsViewState = {
  rawStage: null,
  mappingSpec: null,
  rowDecisions: {},
  plannedImport: null,
  reviewIntentDigest: null,
  backupProof: null,
  preCommitAckChecked: false,
  applyingImport: false,
  intakeError: null,
  intakeNotice: null,
  planningError: null,
  commitNotice: null,
  preCommitBackupNotice: null,
  intakeMode: null,
  formulaFindings: [],
  batchPlan: [],
  activeBatchIndex: 0,
  committedRowIds: [],
  committedOperationCount: 0,
  committedBatchCount: 0,
  multiBatchReReviewRequiredReason: null,
};

export function DataOperationsPanel({
  snapshot,
  disabled,
  onSnapshotChanged,
}: DataOperationsPanelProps) {
  const [selectedFixtureId, setSelectedFixtureId] = useState<string>(
    APPROVED_SYNTHETIC_IMPORT_FIXTURES[0].id
  );
  const [selectedQualificationPresetId, setSelectedQualificationPresetId] = useState<string>(
    CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS[0].id
  );
  const [explicitDelimiter, setExplicitDelimiter] = useState<DelimitedDelimiter>(',');
  const [blankLinePolicy, setBlankLinePolicy] = useState<BlankLinePolicy>('skip');
  const [viewState, setViewState] = useState<DataOperationsViewState>(INITIAL_VIEW_STATE);
  const [searchFilter, setSearchFilter] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [freshnessConfirmed, setFreshnessConfirmed] = useState(true);

  const snapshotRef = useRef<LibrarySnapshot | null>(snapshot);
  snapshotRef.current = snapshot;
  const viewStateRef = useRef<DataOperationsViewState>(viewState);
  viewStateRef.current = viewState;
  const onSnapshotChangedRef = useRef(onSnapshotChanged);
  onSnapshotChangedRef.current = onSnapshotChanged;

  const reconcilerRef = useRef<RevisionReconciliationController>(
    new RevisionReconciliationController()
  );

  const controllerRef = useRef<DataOperationsSessionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new DataOperationsSessionController({
      reconciler: reconcilerRef.current,
      getSnapshot: () => snapshotRef.current,
      getViewState: () => viewStateRef.current,
      patchViewState: (patch) => {
        const next = { ...viewStateRef.current, ...patch };
        viewStateRef.current = next;
        setViewState(next);
      },
      readAuthoritativeSnapshot: async () => {
        try {
          const repo = getBrowserLibraryRepository();
          return await listLibrary(repo);
        } catch {
          return null;
        }
      },
      onSnapshotChanged: async (nextSnapshot) => {
        await onSnapshotChangedRef.current(nextSnapshot);
      },
      downloadFile: triggerUtf8FileDownload,
      applyBatch: async (proposal, approval) => {
        const repo = getBrowserLibraryRepository();
        return applyChange(repo, proposal, approval);
      },
      onFreshnessChange: (confirmed) => setFreshnessConfirmed(confirmed),
    });
  }

  const {
    rawStage,
    mappingSpec,
    rowDecisions,
    plannedImport,
    reviewIntentDigest,
    backupProof,
    preCommitAckChecked,
    applyingImport,
    intakeError,
    intakeNotice,
    planningError,
    commitNotice,
    preCommitBackupNotice,
    intakeMode = null,
    formulaFindings = [],
    batchPlan = [],
    activeBatchIndex = 0,
    committedRowIds = [],
    committedOperationCount = 0,
    committedBatchCount = 0,
    multiBatchReReviewRequiredReason = null,
  } = viewState;

  const committedRowIdSet = useMemo(() => new Set(committedRowIds), [committedRowIds]);
  const hasCommittedBatches = committedRowIds.length > 0;

  const reloadFreshSnapshot = useCallback(async (): Promise<LibrarySnapshot | null> => {
    try {
      const repo = getBrowserLibraryRepository();
      const fresh = await listLibrary(repo);
      await onSnapshotChangedRef.current(fresh);
      return fresh;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    controllerRef.current?.remount();
    const controller = reconcilerRef.current;
    const repo = getBrowserLibraryRepository();
    const unsub = repo.subscribeRevision((notifiedRev) => {
      const decision = controller.observeRevisionNotification(notifiedRev);
      if (decision.action === 'handle-external-immediately') {
        void controller.confirmFreshnessWithSnapshot(reloadFreshSnapshot).then(() => {
          setFreshnessConfirmed(controller.isFreshnessConfirmed());
        });
      }
    });

    return () => {
      unsub();
      controllerRef.current?.unmount();
    };
  }, [reloadFreshSnapshot]);

  // Invalidate stale proposals/backup proofs whenever authoritative snapshot revision OR generation changes
  const prevRevisionRef = useRef<number | null>(snapshot?.libraryRevision ?? null);
  const prevGenerationRef = useRef<string | null>(snapshot?.libraryGeneration ?? null);
  useEffect(() => {
    const currentRev = snapshot?.libraryRevision ?? null;
    const currentGen = snapshot?.libraryGeneration ?? null;
    if (prevGenerationRef.current !== null && currentGen !== prevGenerationRef.current) {
      controllerRef.current?.notifyGenerationChanged();
    } else if (prevRevisionRef.current !== null && currentRev !== prevRevisionRef.current) {
      controllerRef.current?.notifyRevisionChanged();
    }
    prevRevisionRef.current = currentRev;
    prevGenerationRef.current = currentGen;
  }, [snapshot?.libraryRevision, snapshot?.libraryGeneration]);

  const stagedTable = useMemo(() => {
    if (!rawStage || !mappingSpec || !snapshot) return null;
    try {
      return applyStagingMapping(
        rawStage,
        mappingSpec,
        snapshot.libraryRevision,
        snapshot.libraryGeneration,
      );
    } catch {
      return null;
    }
  }, [rawStage, mappingSpec, snapshot]);

  const effectiveDecisionsForReview = useMemo(() => {
    if (committedRowIds.length === 0) return rowDecisions;
    const next: Record<string, StagedRowUserDecision> = { ...rowDecisions };
    for (const rowId of committedRowIds) {
      next[rowId] = { action: 'skip' };
    }
    return next;
  }, [rowDecisions, committedRowIds]);

  const reviewEvaluation = useMemo(() => {
    if (!stagedTable || !snapshot) return null;
    return evaluateStagingReview(stagedTable, snapshot, effectiveDecisionsForReview);
  }, [stagedTable, snapshot, effectiveDecisionsForReview]);

  const displayedBatchPlan = useMemo<readonly MultiBatchImportSlot[]>(() => {
    if (!reviewEvaluation) return batchPlan;
    if (batchPlan.length > 0 && (hasCommittedBatches || plannedImport)) {
      return batchPlan;
    }
    if (!reviewEvaluation.canBuildProposal) return batchPlan;
    try {
      const specs = planReviewedAdditiveImportBatches(reviewEvaluation, {
        excludeCommittedRowIds: committedRowIdSet,
      });
      return specs.map((spec) => ({
        batchIndex: spec.batchIndex,
        totalBatches: spec.totalBatches,
        rowIds: spec.rowIds,
        actualOperationCount: spec.actualOperationCount,
        estimatedOperationCount: spec.estimatedOperationCount,
        status: 'pending' as const,
        appliedRevision: null,
        committedBatchId: null,
        error: null,
      }));
    } catch {
      return batchPlan;
    }
  }, [reviewEvaluation, batchPlan, hasCommittedBatches, plannedImport, committedRowIdSet]);

  const isProposalCurrent = Boolean(
    plannedImport &&
      reviewIntentDigest &&
      rawStage &&
      stagedTable &&
      reviewEvaluation &&
      snapshot &&
      plannedImport.proposal.payload.baseLibraryRevision === snapshot.libraryRevision &&
      plannedImport.proposal.payload.libraryGeneration === snapshot.libraryGeneration &&
      rawStage.blankLinePolicy === blankLinePolicy &&
      rawStage.delimiter === explicitDelimiter
  );

  const isBackupProofCurrent = Boolean(
    isProposalCurrent &&
      plannedImport &&
      backupProof &&
      reviewIntentDigest &&
      snapshot &&
      backupProof.proposalDigest === plannedImport.proposal.digest &&
      backupProof.batchId === plannedImport.proposal.payload.batchId &&
      backupProof.reviewIntentDigest === reviewIntentDigest &&
      backupProof.snapshotRevision === snapshot.libraryRevision &&
      (!backupProof.snapshotGeneration ||
        backupProof.snapshotGeneration === snapshot.libraryGeneration)
  );

  const handleStageBuiltInFixture = async () => {
    const fixture = controllerRef.current?.getApprovedFixtureById(selectedFixtureId);
    if (fixture) {
      setExplicitDelimiter(fixture.delimiter);
    }
    setCurrentPage(1);
    await controllerRef.current?.stageBuiltInFixture(selectedFixtureId, blankLinePolicy);
  };

  const handleStageControlledQualificationPreset = async () => {
    const preset = controllerRef.current?.getControlledQualificationPresetById(
      selectedQualificationPresetId,
    );
    if (preset) {
      setExplicitDelimiter(preset.delimiter);
    }
    setCurrentPage(1);
    await controllerRef.current?.stageControlledGeneratedQualification(
      selectedQualificationPresetId,
      blankLinePolicy,
    );
  };

  const handleDownloadSelectedFixture = () => {
    const fixture = controllerRef.current?.getApprovedFixtureById(selectedFixtureId);
    if (!fixture) return;
    const mime = fixture.delimiter === '\t' ? 'text/tab-separated-values' : 'text/csv';
    triggerUtf8FileDownload(fixture.filename, fixture.rawText, mime);
    viewStateRef.current = {
      ...viewStateRef.current,
      intakeNotice: `Synthetic fixture "${fixture.filename}" offered for download (SHA-256 ${fixture.rawByteSha256.slice(0, 16)}…).`,
    };
    setViewState(viewStateRef.current);
  };

  const handleUploadSyntheticFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setCurrentPage(1);
    await controllerRef.current?.stageUploadedFile({
      file,
      name: file.name,
      size: file.size,
      delimiter: explicitDelimiter,
      blankLinePolicy,
    });
  };

  const handleUpdateMapping = (updater: (prev: StagingMappingSpec) => StagingMappingSpec) => {
    controllerRef.current?.updateMapping(updater);
  };

  const handleSetRowDecision = (rowId: string, decision: StagedRowUserDecision) => {
    controllerRef.current?.setRowDecision(rowId, decision);
  };

  const handleApplySuggestedDecisions = () => {
    if (!stagedTable || !snapshot) return;
    const suggested = buildSuggestedInitialDecisions(stagedTable, snapshot);
    controllerRef.current?.replaceRowDecisions(suggested);
  };

  const handleSkipUnresolvedAndInvalid = () => {
    if (!reviewEvaluation) return;
    const updated: Record<string, StagedRowUserDecision> = { ...rowDecisions };
    for (const r of reviewEvaluation.rows) {
      if (!r.row.isValidForPlanning || r.decision.action === 'unresolved' || r.hasBlockingConflict) {
        updated[r.row.rowId] = { action: 'skip' };
      }
    }
    controllerRef.current?.replaceRowDecisions(updated);
  };

  const handleResetDecisions = () => {
    if (!stagedTable) return;
    const reset: Record<string, StagedRowUserDecision> = {};
    for (const r of stagedTable.rows) {
      reset[r.rowId] = { action: 'unresolved' };
    }
    controllerRef.current?.replaceRowDecisions(reset);
  };

  const handleBuildProposal = async () => {
    await controllerRef.current?.buildProposal();
  };

  const handleOfferPreCommitBackup = async () => {
    await controllerRef.current?.offerPreCommitBackup();
  };

  const handleApproveAndApplyImport = async () => {
    await controllerRef.current?.approveAndApply();
  };

  const handleConfirmFreshnessManual = async () => {
    await reconcilerRef.current.confirmFreshnessWithSnapshot(reloadFreshSnapshot);
    setFreshnessConfirmed(reconcilerRef.current.isFreshnessConfirmed());
  };

  const filteredReviewedRows = useMemo(() => {
    if (!reviewEvaluation) return [];
    const q = searchFilter.trim().toLowerCase();
    if (!q) return reviewEvaluation.rows;
    return reviewEvaluation.rows.filter(
      (item) =>
        item.row.rawTermText.toLowerCase().includes(q) ||
        item.row.stagedTermText.toLowerCase().includes(q) ||
        (item.row.groupKey ?? '').toLowerCase().includes(q) ||
        item.classification.toLowerCase().includes(q) ||
        item.conflictFlags.some((f) => f.toLowerCase().includes(q))
    );
  }, [reviewEvaluation, searchFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredReviewedRows.length / STAGING_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const pageRows = filteredReviewedRows.slice(
    (safePage - 1) * STAGING_PAGE_SIZE,
    safePage * STAGING_PAGE_SIZE
  );

  return (
    <section
      className="panel stack-md"
      aria-labelledby="data-operations-heading"
      data-testid="data-operations-panel"
    >
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div>
          <p className="status-label">REVIEWED SYNTHETIC DATA OPERATIONS (WP03 E2–E6)</p>
          <h2 id="data-operations-heading">Bounded CSV/TSV Staging, Mapping &amp; Additive Import</h2>
          <p className="muted small">
            Session-only delimited staging with positional column mapping, explicit before/after
            transformation preview, indexed homonym &amp; duplicate detection, and atomic{' '}
            <span className="mono">&lt;= {DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations}</span>
            -operation additive change commits via the master write gateway.
          </p>
        </div>
        <span className="tag tag-amber" data-testid="g4-synthetic-gate-badge">
          G4 NOT READY · Synthetic Allowlist Enforced
        </span>
      </div>

      {/* Prominent G4 Synthetic-Only Gate & Bounded Safety Limits Banner (OP07a / F09) */}
      <div className="banner banner-warning" data-testid="wp03-synthetic-only-banner">
        <strong>Synthetic-only data boundary (G4 NOT READY — General untrusted import gated):</strong>{' '}
        Only SHA-256 allowlisted synthetic CSV/TSV fixtures (maximum 2 MiB,{' '}
        {DELIMITED_INTAKE_LIMITS.maxDataRows} rows, {DELIMITED_INTAKE_LIMITS.maxColumns} columns,{' '}
        {DELIMITED_INTAKE_LIMITS.maxCellUtf16CodeUnits} UTF-16 chars/cell, and{' '}
        {DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations} atomic operations per commit) may be
        staged or imported. Arbitrary or real user spreadsheets remain safely gated and are rejected
        fail-closed before staging. Spreadsheet formula prefixes (<code>=</code>, <code>+</code>,{' '}
        <code>-</code>, <code>@</code>, tab/CR) are neutralized on export and inspected during
        staging. Staged tables, unmapped columns, and skipped rows remain strictly in memory and are
        never persisted to IndexedDB, Web Storage, logs, or network requests.
      </div>

      {!freshnessConfirmed && (
        <div className="banner banner-error" role="alert" data-testid="freshness-unconfirmed-banner">
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <span>
              <strong>Revision freshness unconfirmed:</strong> Concurrent library updates exceeded
              automatic drain bounds. Proposal creation and approval are disabled fail-closed until
              you confirm the latest library snapshot.
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleConfirmFreshnessManual()}
            >
              Confirm latest revision
            </button>
          </div>
        </div>
      )}

      {/* Step 1: Synthetic Fixture / File Intake */}
      <div className="setup-card stack-sm" style={{ padding: '1rem' }}>
        <h3>1. Select or upload SHA-256 verified synthetic CSV/TSV fixture</h3>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="synthetic-fixture-select">Approved synthetic fixture</label>
            <select
              id="synthetic-fixture-select"
              className="select"
              value={selectedFixtureId}
              disabled={disabled || applyingImport}
              onChange={(event) => {
                const nextId = event.target.value;
                setSelectedFixtureId(nextId);
                const found = APPROVED_SYNTHETIC_IMPORT_FIXTURES.find((f) => f.id === nextId);
                if (found) {
                  setExplicitDelimiter(found.delimiter);
                }
              }}
            >
              {APPROVED_SYNTHETIC_IMPORT_FIXTURES.map((fixture) => (
                <option key={fixture.id} value={fixture.id}>
                  {fixture.name} ({fixture.filename})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="delimited-delimiter-select">Explicit delimiter (no auto-sniffing)</label>
            <select
              id="delimited-delimiter-select"
              className="select"
              value={explicitDelimiter}
              disabled={disabled || applyingImport}
              onChange={(event) => {
                setExplicitDelimiter(event.target.value as DelimitedDelimiter);
                controllerRef.current?.invalidateReviewAndProposal();
              }}
            >
              <option value=",">Comma (&quot;,&quot; — CSV)</option>
              <option value={'\t'}>Tab (&quot;\t&quot; — TSV)</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="blank-line-policy-select">Blank line policy</label>
            <select
              id="blank-line-policy-select"
              className="select"
              value={blankLinePolicy}
              disabled={disabled || applyingImport}
              onChange={(event) => {
                setBlankLinePolicy(event.target.value as BlankLinePolicy);
                controllerRef.current?.invalidateReviewAndProposal();
              }}
            >
              <option value="skip">Skip physical blank lines (record line numbers)</option>
              <option value="error-row">Flag blank lines as blocking row errors</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="synthetic-delimited-file-input">
              Upload allowlisted synthetic file (.csv / .tsv, &lt;= 2 MiB)
            </label>
            <input
              id="synthetic-delimited-file-input"
              type="file"
              accept=".csv,.tsv,text/csv,text/tab-separated-values"
              className="input"
              disabled={disabled || applyingImport}
              onChange={(event) => void handleUploadSyntheticFile(event)}
              data-testid="synthetic-delimited-file-input"
            />
          </div>
        </div>

        <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={disabled || applyingImport}
            onClick={() => void handleStageBuiltInFixture()}
            data-testid="stage-builtin-fixture-btn"
          >
            Stage selected synthetic fixture
          </button>
          <button
            type="button"
            className="btn"
            disabled={disabled || applyingImport}
            onClick={handleDownloadSelectedFixture}
            data-testid="download-synthetic-fixture-btn"
          >
            Download synthetic fixture file
          </button>
          {rawStage && (
            <button
              type="button"
              className="btn"
              disabled={applyingImport}
              onClick={() => controllerRef.current?.clearStagingSession()}
              data-testid="clear-staging-session-btn"
            >
              Discard in-memory staging session
            </button>
          )}
        </div>

        {/* Controlled application-generated synthetic qualification entry (FC-B09 §1) */}
        <div
          className="panel stack-sm"
          style={{ marginTop: '0.5rem' }}
          data-testid="controlled-synthetic-qualification-card"
        >
          <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div>
              <p className="status-label">CONTROLLED GENERATED SYNTHETIC QUALIFICATION (FC-B09)</p>
              <p className="muted small" style={{ margin: 0 }}>
                Application-generated deterministic synthetic CSV/TSV tables for multi-batch
                (&gt;250 ops) and formula-prefix qualification. Public file uploads remain strictly
                gated behind the SHA-256 fixture allowlist (
                <span className="mono">GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false</span>).
              </p>
            </div>
            {intakeMode === 'bounded-general-synthetic-qualification' && (
              <span className="tag tag-teal mono" data-testid="controlled-synthetic-active-badge">
                Generated synthetic qualification active
              </span>
            )}
          </div>

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem', alignItems: 'flex-end' }}>
            <div className="field" style={{ flex: '1 1 320px', marginBottom: 0 }}>
              <label htmlFor="controlled-synthetic-preset-select">
                Application-generated synthetic qualification table
              </label>
              <select
                id="controlled-synthetic-preset-select"
                className="select"
                value={selectedQualificationPresetId}
                disabled={disabled || applyingImport}
                data-testid="controlled-synthetic-preset-select"
                onChange={(event) => {
                  const nextId = event.target.value;
                  setSelectedQualificationPresetId(nextId);
                  const found = CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS.find(
                    (p) => p.id === nextId,
                  );
                  if (found) {
                    setExplicitDelimiter(found.delimiter);
                  }
                }}
              >
                {CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className="btn"
              disabled={disabled || applyingImport}
              onClick={() => void handleStageControlledQualificationPreset()}
              data-testid="stage-controlled-synthetic-preset-btn"
            >
              Stage generated synthetic table
            </button>
          </div>
        </div>

        {intakeError && (
          <div className="banner banner-error" role="alert" data-testid="delimited-intake-error">
            <strong>Intake rejected:</strong> {intakeError}
          </div>
        )}

        {intakeNotice && (
          <div className="banner banner-success" role="status" data-testid="delimited-intake-notice">
            {intakeNotice}
          </div>
        )}

        {commitNotice && (
          <div className="banner banner-success" role="status" data-testid="import-commit-notice">
            {commitNotice}
          </div>
        )}
      </div>

      {/* Step 2: Positional Column Mapping & Loss Summary */}
      {rawStage && mappingSpec && stagedTable && reviewEvaluation && snapshot && (
        <>
          {formulaFindings.length > 0 && (
            <div
              className="banner banner-warning stack-sm"
              role="status"
              data-testid="staged-formula-findings"
            >
              <div>
                <strong>
                  Spreadsheet formula-trigger inspection ({formulaFindings.length}{' '}
                  {formulaFindings.length === 1 ? 'cell' : 'cells'} flagged):
                </strong>{' '}
                Cells starting with <code>=</code>, <code>+</code>, <code>-</code>, <code>@</code>,
                tab, or CR are stored as inert literal text in canonical terminology (preserving
                scientific notation) and neutralized with a leading apostrophe on CSV/TSV export.
              </div>
              <div className="mono small">
                {formulaFindings
                  .slice(0, 5)
                  .map(
                    (f) =>
                      `Row #${f.rowNumber} [${f.headerName}]: ${JSON.stringify(f.rawPreview)}`,
                  )
                  .join(' · ')}
                {formulaFindings.length > 5 ? ` · (+${formulaFindings.length - 5} more)` : ''}
              </div>
            </div>
          )}

          <StagingMappingCard
            rawStage={rawStage}
            mappingSpec={mappingSpec}
            stagedTable={stagedTable}
            applyingImport={applyingImport}
            lockedByCommittedBatch={hasCommittedBatches}
            onUpdateMapping={handleUpdateMapping}
          />

          {/* Step 3: Row-by-Row Review & Duplicate/Homonym Resolution */}
          <div className="setup-card stack-sm" style={{ padding: '1rem' }} data-testid="staging-review-card">
            <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <h3>3. Review staged rows &amp; resolve duplicates, homonyms, and concept grouping</h3>
              <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingImport}
                  onClick={handleApplySuggestedDecisions}
                  data-testid="apply-suggested-decisions-btn"
                >
                  Apply suggested non-ambiguous decisions
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingImport}
                  onClick={handleSkipUnresolvedAndInvalid}
                  data-testid="skip-unresolved-rows-btn"
                >
                  Skip all unresolved &amp; invalid rows
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingImport}
                  onClick={handleResetDecisions}
                >
                  Reset all to unresolved
                </button>
              </div>
            </div>

            <div className="metrics-strip">
              <div className="metric-chip">
                <span>Total rows</span>
                <strong data-testid="staged-total-rows">{reviewEvaluation.counts.totalRows}</strong>
              </div>
              <div className="metric-chip">
                <span>New concepts</span>
                <strong data-testid="staged-create-concepts">
                  {reviewEvaluation.counts.createConceptCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>Link existing</span>
                <strong data-testid="staged-link-existing">
                  {reviewEvaluation.counts.addExpressionToExistingCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>Link staged group</span>
                <strong data-testid="staged-link-group">
                  {reviewEvaluation.counts.addExpressionToStagedGroupCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>Skipped</span>
                <strong data-testid="staged-skipped-rows">
                  {reviewEvaluation.counts.skippedRowCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>Unresolved / Conflicts</span>
                <strong data-testid="staged-unresolved-conflicts">
                  {reviewEvaluation.counts.unresolvedRowCount} /{' '}
                  {reviewEvaluation.counts.blockingConflictRowCount}
                </strong>
              </div>
            </div>

            {reviewEvaluation.blockingReasons.length > 0 && (
              <div className="banner banner-warning" data-testid="staging-blocking-reasons">
                <strong>Review items requiring explicit action before building proposal:</strong>
                <ul style={{ margin: '0.35rem 0 0 1.2rem', padding: 0 }}>
                  {reviewEvaluation.blockingReasons.map((reason) => (
                    <li key={reason} className="small">
                      {reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="field" style={{ maxWidth: '380px' }}>
              <label htmlFor="staging-row-search">Filter staged rows</label>
              <input
                id="staging-row-search"
                type="search"
                className="input"
                placeholder="Filter by term, group key, classification, or flag…"
                value={searchFilter}
                onChange={(e) => {
                  setSearchFilter(e.target.value);
                  setCurrentPage(1);
                }}
              />
            </div>

            <div className="table-wrap">
              <table className="data-table" data-testid="staging-review-table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Raw → Staged Term Text</th>
                    <th>Language &amp; Role</th>
                    <th>Group Key</th>
                    <th>Classification &amp; Flags</th>
                    <th>Explicit Row Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((item) => {
                    const { row } = item;
                    const isRowCommitted = committedRowIdSet.has(row.rowId);
                    return (
                      <tr key={row.rowId} data-testid={`staged-row-${row.rowNumber}`}>
                        <td className="mono small">
                          #{row.rowNumber}
                          <div className="muted">
                            L{row.startLine}
                            {row.endLine !== row.startLine ? `–${row.endLine}` : ''}
                          </div>
                          {isRowCommitted && (
                            <span
                              className="tag tag-teal mono"
                              data-testid={`staged-row-committed-badge-${row.rowNumber}`}
                            >
                              committed
                            </span>
                          )}
                        </td>
                        <td>
                          {row.wasTransformed ? (
                            <div className="stack-sm" style={{ gap: '0.15rem' }}>
                              <div className="mono small muted">
                                Raw: <code>{JSON.stringify(row.rawTermText)}</code>
                              </div>
                              <div className="mono">
                                <strong>{row.stagedTermText || '(empty)'}</strong>{' '}
                                <span className="tag tag-teal">transformed</span>
                              </div>
                            </div>
                          ) : (
                            <div className="mono">
                              <strong>{row.stagedTermText || '(empty)'}</strong>
                            </div>
                          )}
                          {row.issues.length > 0 && (
                            <div
                              className="row-inline"
                              style={{ flexWrap: 'wrap', gap: '0.25rem', marginTop: '0.25rem' }}
                            >
                              {row.issues.map((iss, idx) => (
                                <span
                                  key={`${iss.code}-${idx}`}
                                  className={
                                    iss.severity === 'error'
                                      ? 'tag tag-amber mono'
                                      : 'tag tag-mono'
                                  }
                                  title={iss.message}
                                >
                                  {iss.code}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="small">
                          <div>
                            Lang:{' '}
                            <strong>
                              {row.stagedLanguage
                                ? formatLanguageUse(row.stagedLanguage)
                                : 'INVALID'}
                            </strong>
                          </div>
                          <div>
                            Role: <strong>{row.stagedRole ?? 'INVALID'}</strong>
                          </div>
                        </td>
                        <td className="mono small">{row.groupKey ?? '—'}</td>
                        <td>
                          <div className="stack-sm" style={{ gap: '0.25rem' }}>
                            <span className="tag tag-mono">{item.classification}</span>
                            {item.matchingExistingConceptIds.length > 0 && (
                              <span className="small muted mono">
                                Existing:{' '}
                                {item.matchingExistingConceptIds
                                  .map((id) => id.slice(0, 8))
                                  .join(', ')}
                              </span>
                            )}
                            {item.conflictFlags.map((flag) => (
                              <span key={flag} className="tag tag-amber mono">
                                {flag}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div className="stack-sm" style={{ gap: '0.35rem' }}>
                            <select
                              aria-label={`Decision for row ${row.rowNumber}`}
                              className="select"
                              disabled={applyingImport || isRowCommitted}
                              value={item.decision.action}
                              data-testid={`decision-select-row-${row.rowNumber}`}
                              onChange={(e) => {
                                const act = e.target.value;
                                if (act === 'unresolved') {
                                  handleSetRowDecision(row.rowId, { action: 'unresolved' });
                                } else if (act === 'skip') {
                                  handleSetRowDecision(row.rowId, { action: 'skip' });
                                } else if (act === 'create-new-concept') {
                                  handleSetRowDecision(row.rowId, {
                                    action: 'create-new-concept',
                                  });
                                } else if (act === 'link-existing-concept') {
                                  const defaultConceptId =
                                    item.matchingExistingConceptIds[0] ??
                                    snapshot.concepts[0]?.id ??
                                    '';
                                  handleSetRowDecision(row.rowId, {
                                    action: 'link-existing-concept',
                                    targetConceptId: defaultConceptId,
                                  });
                                } else if (act === 'link-staged-group' && row.groupKey) {
                                  handleSetRowDecision(row.rowId, {
                                    action: 'link-staged-group',
                                    groupKey: row.groupKey,
                                  });
                                }
                              }}
                            >
                              <option value="unresolved">Unresolved (must choose)</option>
                              <option value="skip">Skip row (do not import)</option>
                              {row.isValidForPlanning && (
                                <>
                                  <option value="create-new-concept">Create new concept</option>
                                  {snapshot.concepts.length > 0 && (
                                    <option value="link-existing-concept">
                                      Add expression to existing concept
                                    </option>
                                  )}
                                  {row.groupKey && (
                                    <option value="link-staged-group">
                                      Link to staged group ({row.groupKey})
                                    </option>
                                  )}
                                </>
                              )}
                            </select>

                            {item.decision.action === 'link-existing-concept' && (
                              <select
                                aria-label={`Target concept for row ${row.rowNumber}`}
                                className="select"
                                disabled={applyingImport}
                                value={item.decision.targetConceptId}
                                data-testid={`target-concept-select-row-${row.rowNumber}`}
                                onChange={(e) =>
                                  handleSetRowDecision(row.rowId, {
                                    action: 'link-existing-concept',
                                    targetConceptId: e.target.value,
                                  })
                                }
                              >
                                <option value="">-- Select target concept --</option>
                                {snapshot.concepts.map((c) => {
                                  const exprPreview = snapshot.expressions
                                    .filter((ex) => ex.conceptId === c.id)
                                    .map((ex) => ex.text)
                                    .slice(0, 2)
                                    .join(' / ');
                                  return (
                                    <option key={c.id} value={c.id}>
                                      {c.id.slice(0, 8)} ({exprPreview || 'no expressions'})
                                    </option>
                                  );
                                })}
                              </select>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div
                className="row-inline"
                style={{ justifyContent: 'space-between' }}
                data-testid="staging-pagination"
              >
                <span className="muted small">
                  Page {safePage} of {totalPages} ({filteredReviewedRows.length} rows,{' '}
                  {STAGING_PAGE_SIZE} per page)
                </span>
                <div className="row-inline">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage(safePage - 1)}
                  >
                    Previous page
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage(safePage + 1)}
                  >
                    Next page
                  </button>
                </div>
              </div>
            )}
          </div>

          <ImportProposalCard
            snapshot={snapshot}
            reviewEvaluation={reviewEvaluation}
            plannedImport={plannedImport}
            isProposalCurrent={isProposalCurrent}
            isBackupProofCurrent={isBackupProofCurrent}
            preCommitAckChecked={preCommitAckChecked}
            preCommitBackupNotice={preCommitBackupNotice}
            planningError={planningError}
            freshnessConfirmed={freshnessConfirmed}
            applyingImport={applyingImport}
            disabled={disabled}
            batchPlan={displayedBatchPlan}
            activeBatchIndex={activeBatchIndex}
            committedRowIds={committedRowIds}
            committedOperationCount={committedOperationCount}
            committedBatchCount={committedBatchCount}
            multiBatchReReviewRequiredReason={multiBatchReReviewRequiredReason}
            onConfirmRemainingMultiBatchDecisions={() =>
              controllerRef.current?.confirmRemainingMultiBatchDecisions()
            }
            onBuildProposal={handleBuildProposal}
            onOfferPreCommitBackup={handleOfferPreCommitBackup}
            onSetPreCommitAck={(checked) => controllerRef.current?.setPreCommitAck(checked)}
            onApproveAndApply={handleApproveAndApplyImport}
            onCancelProposal={() => controllerRef.current?.cancelProposal()}
          />
        </>
      )}
    </section>
  );
}
