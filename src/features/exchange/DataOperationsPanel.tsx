'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentDataIntakeError, presentDataNotice, presentStagingBlockingReason, presentStagingClassification, presentStagingFlag, presentStagingIssue, presentStagingIssueLabel, presentFixtureName } from './data-intake-copy';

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

export interface ConceptTargetOption {
  id: string;
  label: string;
}

/**
 * Precomputes target-concept dropdown options in O(C + E) time by indexing
 * up to two expression previews per conceptId in a single pass over
 * snapshot.expressions before mapping snapshot.concepts once.
 */
export function buildConceptTargetOptions(
  snapshot: Pick<LibrarySnapshot, 'concepts' | 'expressions'> | null | undefined,
  noExpressionsLabel: string,
): ConceptTargetOption[] {
  if (!snapshot || snapshot.concepts.length === 0) {
    return [];
  }

  const previewsByConcept = new Map<string, string[]>();
  for (const expr of snapshot.expressions) {
    const existing = previewsByConcept.get(expr.conceptId);
    if (!existing) {
      previewsByConcept.set(expr.conceptId, [expr.text]);
    } else if (existing.length < 2) {
      existing.push(expr.text);
    }
  }

  return snapshot.concepts.map((c) => {
    const preview = previewsByConcept.get(c.id)?.join(' / ') ?? '';
    return {
      id: c.id,
      label: `${c.id.slice(0, 8)} (${preview || noExpressionsLabel})`,
    };
  });
}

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
  const {t,locale}=useUiLocale();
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

  const noExpressionsLabel = t('intake.dynamic.row.noExpressions');
  const conceptTargetOptions = useMemo(
    () =>
      snapshot?.concepts && snapshot?.expressions
        ? buildConceptTargetOptions(
            { concepts: snapshot.concepts, expressions: snapshot.expressions },
            noExpressionsLabel,
          )
        : [],
    [snapshot?.concepts, snapshot?.expressions, noExpressionsLabel],
  );
  const conceptOptionElements = useMemo(
    () =>
      conceptTargetOptions.map((option) => (
        <option key={option.id} value={option.id}>
          {option.label}
        </option>
      )),
    [conceptTargetOptions],
  );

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
          <p className="status-label">{t('import.label')}</p>
          <h2 id="data-operations-heading">{t('import.title')}</h2>
          <p className="muted small">
            {t('import.body')}
          </p>
        </div>
        <span className="tag tag-amber" data-testid="g4-synthetic-gate-badge">
          {t('import.gate')}
        </span>
      </div>

      {/* Prominent G4 Synthetic-Only Gate & Bounded Safety Limits Banner (OP07a / F09) */}
      <div className="banner banner-warning" data-testid="wp03-synthetic-only-banner">
        <strong>{t('import.boundary')}</strong>{' '}
        {t('import.boundaryBody')}
        <details><summary>{t('shell.details')}</summary>
          G4 NOT READY · SHA-256 · 2 MiB · {DELIMITED_INTAKE_LIMITS.maxDataRows} {t('import.rows')} · {DELIMITED_INTAKE_LIMITS.maxColumns} {t('import.columns')} · {DELIMITED_INTAKE_LIMITS.maxCellUtf16CodeUnits} UTF-16 · {DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations} {t('import.atomic')}
          <p>{t('import.formula')}</p>
        </details>
      </div>

      {!freshnessConfirmed && (
        <div className="banner banner-error" role="alert" data-testid="freshness-unconfirmed-banner">
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <span>
              <strong>{t('intake.audit.freshness')}</strong> {t('intake.audit.freshnessBody')}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void handleConfirmFreshnessManual()}
            >
              {t('import.freshness')}
            </button>
          </div>
        </div>
      )}

      {/* Step 1: Synthetic Fixture / File Intake */}
      <div className="setup-card stack-sm" style={{ padding: '1rem' }}>
        <h3>{t('import.select')}</h3>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="synthetic-fixture-select">{t('import.example')}</label>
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
                  {presentFixtureName(locale, fixture.id, fixture.name)} ({fixture.filename})
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="delimited-delimiter-select">{t('import.delimiter')}</label>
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
              <option value=",">{t('intake.audit.comma')}</option>
              <option value={'\t'}>{t('intake.audit.tab')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="blank-line-policy-select">{t('import.blank')}</label>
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
              <option value="skip">{t('intake.audit.skipBlank')}</option>
              <option value="error-row">{t('intake.audit.errorBlank')}</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="synthetic-delimited-file-input">
              {t('import.upload')}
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
            {t('import.stage')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={disabled || applyingImport}
            onClick={handleDownloadSelectedFixture}
            data-testid="download-synthetic-fixture-btn"
          >
            {t('import.download')}
          </button>
          {rawStage && (
            <button
              type="button"
              className="btn"
              disabled={applyingImport}
              onClick={() => controllerRef.current?.clearStagingSession()}
              data-testid="clear-staging-session-btn"
            >
              {t('import.discard')}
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
              <p className="status-label">{t('import.generated')}</p>
              <p className="muted small" style={{ margin: 0 }} data-testid="generated-test-data-description">
                {t('import.generatedBody')}
              </p>
              <details className="muted small" data-testid="generated-test-data-details">
                <summary>{t('shell.details')}</summary>
                <p>{t('import.generatedTechnical')}</p>
                <code>FC-B09 · GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false</code>
              </details>
            </div>
            {intakeMode === 'bounded-general-synthetic-qualification' && (
              <span className="tag tag-teal mono" data-testid="controlled-synthetic-active-badge">
                {t('import.generatedActive')}
              </span>
            )}
          </div>

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem', alignItems: 'flex-end' }}>
            <div className="field" style={{ flex: '1 1 320px', marginBottom: 0 }}>
              <label htmlFor="controlled-synthetic-preset-select">
                {t('import.generatedSelect')}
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
                    {presentFixtureName(locale, preset.id, preset.name)}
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
              {t('import.stageGenerated')}
            </button>
          </div>
        </div>

        {intakeError && (
          <div className="banner banner-error" role="alert" data-testid="delimited-intake-error">
            <strong>{t('intake.audit.rejected')}</strong> {presentDataIntakeError(locale, intakeError)}
          </div>
        )}

        {intakeNotice && (
          <div className="banner banner-success" role="status" data-testid="delimited-intake-notice">
            {presentDataNotice(locale, intakeNotice)}
          </div>
        )}

        {commitNotice && (
          <div className="banner banner-success" role="status" data-testid="import-commit-notice">
            {presentDataNotice(locale, commitNotice)}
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
                  {t('intake.audit.formulaTitle').replace('{count}', String(formulaFindings.length))}
                </strong>{' '}
                {t('intake.audit.formulaBody')}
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
              <h3>{t('import.review')}</h3>
              <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingImport}
                  onClick={handleApplySuggestedDecisions}
                  data-testid="apply-suggested-decisions-btn"
                >
                  {t('import.suggest')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingImport}
                  onClick={handleSkipUnresolvedAndInvalid}
                  data-testid="skip-unresolved-rows-btn"
                >
                  {t('import.skip')}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={applyingImport}
                  onClick={handleResetDecisions}
                >
                  {t('import.reset')}
                </button>
              </div>
            </div>

            <div className="metrics-strip">
              <div className="metric-chip">
                <span>{t('intake.audit.total')}</span>
                <strong data-testid="staged-total-rows">{reviewEvaluation.counts.totalRows}</strong>
              </div>
              <div className="metric-chip">
                <span>{t('intake.audit.new')}</span>
                <strong data-testid="staged-create-concepts">
                  {reviewEvaluation.counts.createConceptCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>{t('intake.audit.existing')}</span>
                <strong data-testid="staged-link-existing">
                  {reviewEvaluation.counts.addExpressionToExistingCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>{t('intake.audit.group')}</span>
                <strong data-testid="staged-link-group">
                  {reviewEvaluation.counts.addExpressionToStagedGroupCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>{t('intake.audit.skipped')}</span>
                <strong data-testid="staged-skipped-rows">
                  {reviewEvaluation.counts.skippedRowCount}
                </strong>
              </div>
              <div className="metric-chip">
                <span>{t('intake.audit.conflicts')}</span>
                <strong data-testid="staged-unresolved-conflicts">
                  {reviewEvaluation.counts.unresolvedRowCount} /{' '}
                  {reviewEvaluation.counts.blockingConflictRowCount}
                </strong>
              </div>
            </div>

            {reviewEvaluation.blockingReasons.length > 0 && (
              <div className="banner banner-warning" data-testid="staging-blocking-reasons">
                <strong>{t('intake.audit.review')}</strong>
                <ul style={{ margin: '0.35rem 0 0 1.2rem', padding: 0 }}>
                  {reviewEvaluation.blockingReasons.map((reason) => (
                    <li key={reason} className="small">
                      {presentStagingBlockingReason(locale, reason)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="field" style={{ maxWidth: '380px' }}>
              <label htmlFor="staging-row-search">{t('import.filter')}</label>
              <input
                id="staging-row-search"
                type="search"
                className="input"
                placeholder={t('intake.audit.filter')}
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
                    <th>{t('import.row')}</th>
                    <th>{t('import.raw')}</th>
                    <th>{t('import.langRole')}</th>
                    <th>{t('import.group')}</th>
                    <th>{t('import.flags')}</th>
                    <th>{t('import.decision')}</th>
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
                              {t('intake.statusCommitted')}
                            </span>
                          )}
                        </td>
                        <td>
                          {row.wasTransformed ? (
                            <div className="stack-sm" style={{ gap: '0.15rem' }}>
                              <div className="mono small muted">
                                {t('intake.dynamic.row.raw')} <code>{JSON.stringify(row.rawTermText)}</code>
                              </div>
                              <div className="mono">
                                <strong>{row.stagedTermText || t('intake.dynamic.row.empty')}</strong>{' '}
                                <span className="tag tag-teal">{t('intake.dynamic.row.transformed')}</span>
                              </div>
                            </div>
                          ) : (
                            <div className="mono">
                              <strong>{row.stagedTermText || t('intake.dynamic.row.empty')}</strong>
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
                                  title={presentStagingIssue(locale, iss)}
                                >
                                  {presentStagingIssueLabel(locale, iss.code)}
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="small">
                          <div>
                            {t('intake.dynamic.row.lang')}{' '}
                            <strong>
                              {row.stagedLanguage
                                ? formatLanguageUse(row.stagedLanguage)
                                : t('intake.dynamic.row.invalid')}
                            </strong>
                          </div>
                          <div>
                            {t('intake.dynamic.row.role')} <strong>{row.stagedRole ?? t('intake.dynamic.row.invalid')}</strong>
                          </div>
                        </td>
                        <td className="mono small">{row.groupKey ?? '—'}</td>
                        <td>
                          <div className="stack-sm" style={{ gap: '0.25rem' }}>
                            <span className="tag tag-mono">{presentStagingClassification(locale, item.classification)}</span>
                            {item.matchingExistingConceptIds.length > 0 && (
                              <span className="small muted mono">
                                {t('intake.dynamic.row.existing')}{' '}
                                {item.matchingExistingConceptIds
                                  .map((id) => id.slice(0, 8))
                                  .join(', ')}
                              </span>
                            )}
                            {item.conflictFlags.map((flag) => (
                              <span key={flag} className="tag tag-amber mono">
                                {presentStagingFlag(locale, flag)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td>
                          <div className="stack-sm" style={{ gap: '0.35rem' }}>
                            <select
                              aria-label={t('intake.dynamic.row.decision').replace('{row}', String(row.rowNumber))}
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
                              <option value="unresolved">{t('intake.audit.unresolved')}</option>
                              <option value="skip">{t('intake.audit.skip')}</option>
                              {row.isValidForPlanning && (
                                <>
                                  <option value="create-new-concept">{t('intake.audit.create')}</option>
                                  {snapshot.concepts.length > 0 && (
                                    <option value="link-existing-concept">
                                      {t('intake.audit.linkExisting')}
                                    </option>
                                  )}
                                  {row.groupKey && (
                                    <option value="link-staged-group">
                                      {t('intake.audit.linkGroup')} ({row.groupKey})
                                    </option>
                                  )}
                                </>
                              )}
                            </select>

                            {item.decision.action === 'link-existing-concept' && (
                              <select
                                aria-label={t('intake.dynamic.row.target').replace('{row}', String(row.rowNumber))}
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
                                <option value="">{t('intake.dynamic.row.selectTarget')}</option>
                                {conceptOptionElements}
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
                  {t('intake.dynamic.row.page').replace('{page}', String(safePage)).replace('{total}', String(totalPages)).replace('{rows}', String(filteredReviewedRows.length)).replace('{size}', String(STAGING_PAGE_SIZE))}
                </span>
                <div className="row-inline">
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage(safePage - 1)}
                  >
                    {t('import.prev')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage(safePage + 1)}
                  >
                    {t('import.next')}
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
