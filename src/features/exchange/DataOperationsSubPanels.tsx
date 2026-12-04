'use client';

import { PROVENANCE_LIMITATION_DISCLOSURE } from '@/application/import-planner';
import type { PlannedAdditiveImport } from '@/application/import-planner';
import { DELIMITED_INTAKE_LIMITS, type RawDelimitedStage } from '@/domain/delimited-intake';
import {
  EXPRESSION_ROLES,
   type ExpressionRole,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';
import type {
  MissingLanguagePolicy,
  MissingRolePolicy,
  StagingMappingSpec,
  StagingTextTransform,
  StagedMappedTable,
} from '@/domain/staging-mapping';
import type { StagedReviewEvaluation } from '@/domain/staging-review';
import type { MultiBatchImportSlot } from './data-operations-controller';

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

export interface StagingMappingCardProps {
  readonly rawStage: RawDelimitedStage;
  readonly mappingSpec: StagingMappingSpec;
  readonly stagedTable: StagedMappedTable;
  readonly applyingImport: boolean;
  readonly lockedByCommittedBatch?: boolean;
  readonly onUpdateMapping: (updater: (prev: StagingMappingSpec) => StagingMappingSpec) => void;
}

export function StagingMappingCard({
  rawStage,
  mappingSpec,
  stagedTable,
  applyingImport,
  lockedByCommittedBatch = false,
  onUpdateMapping,
}: StagingMappingCardProps) {
  const controlsDisabled = applyingImport || lockedByCommittedBatch;
  return (
    <div className="setup-card stack-sm" style={{ padding: '1rem' }} data-testid="staging-mapping-card">
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h3>2. Positional column mapping &amp; transformation preview</h3>
        <span className="mono small muted">
          Source SHA-256: {rawStage.rawByteSha256.slice(0, 16)}… · Base Rev{' '}
          {stagedTable.baseLibraryRevision}
          {stagedTable.baseLibraryGeneration
            ? ` · Gen ${stagedTable.baseLibraryGeneration.slice(0, 12)}…`
            : ''}
        </span>
      </div>
      {lockedByCommittedBatch && (
        <div className="banner banner-info" data-testid="mapping-locked-multibatch-notice">
          Column mapping is locked while a sequential multi-batch import is in progress so remaining
          batches stay aligned with already-committed rows.
        </div>
      )}

      {stagedTable.duplicateHeaderColumns.length > 0 && (
        <div className="banner banner-info" data-testid="duplicate-headers-warning">
          <strong>Duplicate header names detected:</strong> Columns{' '}
          {stagedTable.duplicateHeaderColumns
            .map((c) => `#${c.columnIndex} ("${c.rawName}")`)
            .join(', ')}{' '}
          share identical header names. Mapping is strictly bound by positional column index (
          <span className="mono">0..{stagedTable.headers.length - 1}</span>) so duplicate names
          never collide or overwrite one another.
        </div>
      )}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="mapping-term-col">Term text column (required)</label>
          <select
            id="mapping-term-col"
            className="select"
            value={mappingSpec.termColumnIndex}
            disabled={controlsDisabled}
            onChange={(e) =>
              onUpdateMapping((prev) => ({
                ...prev,
                termColumnIndex: Number(e.target.value),
              }))
            }
          >
            {rawStage.headers.map((col) => (
              <option key={col.columnIndex} value={col.columnIndex}>
                Col #{col.columnIndex}: {col.rawName || '(empty header)'}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="mapping-text-transform">Explicit text transformation</label>
          <select
            id="mapping-text-transform"
            className="select"
            value={mappingSpec.textTransform}
            disabled={controlsDisabled}
            onChange={(e) =>
              onUpdateMapping((prev) => ({
                ...prev,
                textTransform: e.target.value as StagingTextTransform,
              }))
            }
          >
            <option value="none">None (preserve exact raw exterior whitespace)</option>
            <option value="trim-exterior">Trim exterior whitespace only</option>
            <option value="trim-collapse-spaces">
              Trim exterior &amp; collapse repeated ASCII spaces
            </option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="mapping-lang-mode">Language designation source</label>
          <select
            id="mapping-lang-mode"
            className="select"
            value={
              mappingSpec.languageSource.kind === 'column'
                ? `col:${mappingSpec.languageSource.columnIndex}`
                : `fixed:${encodeLanguageUseOption(mappingSpec.languageSource.value)}`
            }
            disabled={controlsDisabled}
            onChange={(e) => {
              const val = e.target.value;
              if (val.startsWith('col:')) {
                const colIdx = Number(val.slice(4));
                onUpdateMapping((prev) => ({
                  ...prev,
                  languageSource: {
                    kind: 'column',
                    columnIndex: colIdx,
                    missingPolicy:
                      prev.languageSource.kind === 'column'
                        ? prev.languageSource.missingPolicy
                        : 'error',
                  },
                }));
              } else {
                const fixedLang = decodeLanguageUseOption(val.slice(6));
                onUpdateMapping((prev) => ({
                  ...prev,
                  languageSource: {
                    kind: 'fixed',
                    value: fixedLang,
                  },
                }));
              }
            }}
          >
            {rawStage.headers.map((col) => (
              <option key={`col:${col.columnIndex}`} value={`col:${col.columnIndex}`}>
                From Col #{col.columnIndex} ({col.rawName || 'unnamed'})
              </option>
            ))}
            <option value="fixed:en">Fixed for all rows: en (English)</option>
            <option value="fixed:tr">Fixed for all rows: tr (Turkish)</option>
            <option value="fixed:shared">Fixed for all rows: shared</option>
            <option value="fixed:undetermined">Fixed for all rows: undetermined</option>
          </select>
        </div>

        {mappingSpec.languageSource.kind === 'column' && (
          <div className="field">
            <label htmlFor="mapping-lang-missing-policy">Empty language cell policy</label>
            <select
              id="mapping-lang-missing-policy"
              className="select"
              value={mappingSpec.languageSource.missingPolicy}
              disabled={controlsDisabled}
              onChange={(e) => {
                const policy = e.target.value as MissingLanguagePolicy;
                onUpdateMapping((prev) =>
                  prev.languageSource.kind === 'column'
                    ? {
                        ...prev,
                        languageSource: {
                          ...prev.languageSource,
                          missingPolicy: policy,
                        },
                      }
                    : prev,
                );
              }}
            >
              <option value="error">Flag row as blocking error (MISSING_LANGUAGE)</option>
              <option value="undetermined">
                Map empty cell to explicit &quot;undetermined&quot;
              </option>
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor="mapping-role-mode">Expression role source</label>
          <select
            id="mapping-role-mode"
            className="select"
            value={
              mappingSpec.roleSource.kind === 'column'
                ? `col:${mappingSpec.roleSource.columnIndex}`
                : `fixed:${mappingSpec.roleSource.value}`
            }
            disabled={controlsDisabled}
            onChange={(e) => {
              const val = e.target.value;
              if (val.startsWith('col:')) {
                const colIdx = Number(val.slice(4));
                onUpdateMapping((prev) => ({
                  ...prev,
                  roleSource: {
                    kind: 'column',
                    columnIndex: colIdx,
                    missingPolicy:
                      prev.roleSource.kind === 'column'
                        ? prev.roleSource.missingPolicy
                        : 'unspecified',
                  },
                }));
              } else {
                const fixedRole = val.slice(6) as ExpressionRole;
                onUpdateMapping((prev) => ({
                  ...prev,
                  roleSource: {
                    kind: 'fixed',
                    value: fixedRole,
                  },
                }));
              }
            }}
          >
            {rawStage.headers.map((col) => (
              <option key={`col:${col.columnIndex}`} value={`col:${col.columnIndex}`}>
                From Col #{col.columnIndex} ({col.rawName || 'unnamed'})
              </option>
            ))}
            {EXPRESSION_ROLES.map((role) => (
              <option key={`fixed:${role}`} value={`fixed:${role}`}>
                Fixed for all rows: {role}
              </option>
            ))}
          </select>
        </div>

        {mappingSpec.roleSource.kind === 'column' && (
          <div className="field">
            <label htmlFor="mapping-role-missing-policy">Empty role cell policy</label>
            <select
              id="mapping-role-missing-policy"
              className="select"
              value={mappingSpec.roleSource.missingPolicy}
              disabled={controlsDisabled}
              onChange={(e) => {
                const policy = e.target.value as MissingRolePolicy;
                onUpdateMapping((prev) =>
                  prev.roleSource.kind === 'column'
                    ? {
                        ...prev,
                        roleSource: {
                          ...prev.roleSource,
                          missingPolicy: policy,
                        },
                      }
                    : prev,
                );
              }}
            >
              <option value="unspecified">
                Map empty cell to explicit &quot;unspecified&quot;
              </option>
              <option value="error">Flag row as blocking error (MISSING_ROLE)</option>
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor="mapping-group-col">
            Optional concept group key column (explicit bilingual / synonym grouping)
          </label>
          <select
            id="mapping-group-col"
            className="select"
            value={
              mappingSpec.groupKeyColumnIndex === null
                ? 'none'
                : String(mappingSpec.groupKeyColumnIndex)
            }
            disabled={controlsDisabled}
            onChange={(e) => {
              const val = e.target.value;
              onUpdateMapping((prev) => ({
                ...prev,
                groupKeyColumnIndex: val === 'none' ? null : Number(val),
              }));
            }}
          >
            <option value="none">None — treat each row independently</option>
            {rawStage.headers.map((col) => (
              <option key={col.columnIndex} value={col.columnIndex}>
                Col #{col.columnIndex}: {col.rawName || '(empty header)'}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="banner banner-info stack-sm" data-testid="unmapped-loss-summary">
        <div>
          <strong>
            Unmapped column loss summary ({stagedTable.unmappedColumns.length} unmapped columns):
          </strong>{' '}
          {stagedTable.unmappedColumns.length === 0 ? (
            <span>All columns in the staged table are mapped.</span>
          ) : (
            <span>
              {stagedTable.unmappedColumns
                .map(
                  (col) =>
                    `Col #${col.columnIndex} ("${col.rawName}", ${col.nonEmptyRowCount} non-empty cells)`,
                )
                .join(' · ')}{' '}
              will be discarded on commit and never written to IndexedDB.
            </span>
          )}
        </div>
        <div className="small muted">{PROVENANCE_LIMITATION_DISCLOSURE}</div>
      </div>
    </div>
  );
}

export interface ImportProposalCardProps {
  readonly snapshot: LibrarySnapshot;
  readonly reviewEvaluation: StagedReviewEvaluation;
  readonly plannedImport: PlannedAdditiveImport | null;
  readonly isProposalCurrent: boolean;
  readonly isBackupProofCurrent: boolean;
  readonly preCommitAckChecked: boolean;
  readonly preCommitBackupNotice: string | null;
  readonly planningError: string | null;
  readonly freshnessConfirmed: boolean;
  readonly applyingImport: boolean;
  readonly disabled: boolean;
  readonly batchPlan?: readonly MultiBatchImportSlot[];
  readonly activeBatchIndex?: number;
  readonly committedRowIds?: readonly string[];
  readonly committedOperationCount?: number;
  readonly committedBatchCount?: number;
  readonly multiBatchReReviewRequiredReason?: string | null;
  readonly onConfirmRemainingMultiBatchDecisions?: () => void;
  readonly onBuildProposal: () => Promise<void>;
  readonly onOfferPreCommitBackup: () => Promise<void>;
  readonly onSetPreCommitAck: (checked: boolean) => void;
  readonly onApproveAndApply: () => Promise<void>;
  readonly onCancelProposal: () => void;
}

export function ImportProposalCard({
  snapshot,
  reviewEvaluation,
  plannedImport,
  isProposalCurrent,
  isBackupProofCurrent,
  preCommitAckChecked,
  preCommitBackupNotice,
  planningError,
  freshnessConfirmed,
  applyingImport,
  disabled,
  batchPlan = [],
  activeBatchIndex = 0,
  committedRowIds = [],
  committedOperationCount = 0,
  committedBatchCount = 0,
  multiBatchReReviewRequiredReason = null,
  onConfirmRemainingMultiBatchDecisions,
  onBuildProposal,
  onOfferPreCommitBackup,
  onSetPreCommitAck,
  onApproveAndApply,
  onCancelProposal,
}: ImportProposalCardProps) {
  const remainingActionableOps =
    reviewEvaluation.counts.createConceptCount +
    reviewEvaluation.counts.addExpressionToExistingCount +
    reviewEvaluation.counts.addExpressionToStagedGroupCount;
  const isMultiBatch = batchPlan.length > 1 || committedBatchCount > 0;
  const pendingSlot = batchPlan.find((slot) => slot.status !== 'committed') ?? null;
  const totalBatchesCount = batchPlan.length > 0 ? batchPlan.length : 1;
  const nextBatchNumber = pendingSlot ? pendingSlot.batchIndex + 1 : activeBatchIndex + 1;

  return (
    <div className="setup-card stack-sm" style={{ padding: '1rem' }} data-testid="import-proposal-card">
      <h3>4. Build immutable proposal, offer pre-commit backup &amp; commit atomically</h3>
      <p className="muted small">
        Proposals are bound to the exact staging session fingerprint, library generation{' '}
        <span className="mono">{snapshot.libraryGeneration.slice(0, 12)}…</span>, and library
        revision <strong>Rev {snapshot.libraryRevision}</strong>. Maximum{' '}
        {DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations} additive operations per atomic commit.
      </p>

      {isMultiBatch && (
        <div
          className="banner banner-info stack-sm"
          data-testid="multi-batch-plan-summary"
        >
          <div>
            <strong>
              Reviewed Sequential Multi-Batch Plan ({totalBatchesCount} atomic batches — not
              globally atomic across batches):
            </strong>{' '}
            This reviewed table exceeds{' '}
            {DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations} operations. Each batch is
            individually previewed, backed up, acknowledged, and committed atomically (&lt;={' '}
            {DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations} actual ChangeOps) without splitting
            any concept group. If a later batch fails or is cancelled, already-committed batches
            remain preserved.
          </div>

          <div className="metrics-strip">
            <div className="metric-chip">
              <span>Committed Batches</span>
              <strong data-testid="multibatch-committed-batches">
                {committedBatchCount} / {totalBatchesCount}
              </strong>
            </div>
            <div className="metric-chip">
              <span>Committed Rows / Ops</span>
              <strong data-testid="multibatch-committed-rows">
                {committedRowIds.length} rows ({committedOperationCount} ops)
              </strong>
            </div>
            <div className="metric-chip">
              <span>Remaining Actionable Rows</span>
              <strong data-testid="multibatch-remaining-rows">{remainingActionableOps}</strong>
            </div>
            {pendingSlot && (
              <div className="metric-chip">
                <span>Next Batch Size</span>
                <strong data-testid="multibatch-next-batch-ops">
                  Batch {pendingSlot.batchIndex + 1}: {pendingSlot.actualOperationCount} ops
                </strong>
              </div>
            )}
          </div>

          <div
            className="row-inline"
            style={{ flexWrap: 'wrap', gap: '0.4rem' }}
            data-testid="multi-batch-status-list"
          >
            {batchPlan.map((slot) => {
              const badgeClass =
                slot.status === 'committed'
                  ? 'tag tag-teal mono'
                  : slot.status === 'failed'
                    ? 'tag tag-amber mono'
                    : 'tag tag-mono mono';
              return (
                <span
                  key={slot.batchIndex}
                  className={badgeClass}
                  data-testid={`multibatch-slot-${slot.batchIndex + 1}`}
                  title={slot.error ?? undefined}
                >
                  Batch {slot.batchIndex + 1}/{slot.totalBatches}: {slot.status} (
                  {slot.actualOperationCount} ops
                  {slot.appliedRevision !== null ? ` · Rev ${slot.appliedRevision}` : ''})
                </span>
              );
            })}
          </div>
        </div>
      )}

      {multiBatchReReviewRequiredReason && (
        <div
          className="banner banner-warning stack-sm"
          role="alert"
          data-testid="multibatch-rereview-required-banner"
        >
          <div>
            <strong>Re-review required for remaining rows:</strong>{' '}
            {multiBatchReReviewRequiredReason}
          </div>
          {onConfirmRemainingMultiBatchDecisions && (
            <div>
              <button
                type="button"
                className="btn btn-sm"
                disabled={applyingImport || disabled}
                onClick={onConfirmRemainingMultiBatchDecisions}
                data-testid="confirm-remaining-multibatch-btn"
              >
                Confirm remaining row decisions for Rev {snapshot.libraryRevision}
              </button>
            </div>
          )}
        </div>
      )}

      {planningError && (
        <div className="banner banner-error" role="alert" data-testid="import-planning-error">
          <strong>Import proposal / commit error:</strong> {planningError}
        </div>
      )}

      <div className="row-inline">
        <button
          type="button"
          className="btn btn-primary"
          disabled={
            !reviewEvaluation.canBuildProposal ||
            !freshnessConfirmed ||
            applyingImport ||
            disabled
          }
          onClick={() => void onBuildProposal()}
          data-testid="build-import-proposal-btn"
        >
          {isMultiBatch
            ? `Build immutable proposal for Batch ${nextBatchNumber} of ${totalBatchesCount}`
            : 'Build immutable import proposal'}
        </button>
      </div>

      {plannedImport && isProposalCurrent && (
        <div
          className="panel stack-sm"
          style={{ marginTop: '0.5rem' }}
          data-testid="planned-import-preview"
        >
          <p className="status-label">
            {plannedImport.summary.totalBatches > 1
              ? `IMMUTABLE ADDITIVE CHANGE PROPOSAL — BATCH ${plannedImport.summary.batchIndex + 1} OF ${plannedImport.summary.totalBatches}`
              : 'IMMUTABLE ADDITIVE CHANGE PROPOSAL'}
          </p>
          <div className="metrics-strip">
            <div className="metric-chip">
              <span>Base Revision</span>
              <strong>Rev {plannedImport.summary.baseLibraryRevision}</strong>
            </div>
            <div className="metric-chip">
              <span>Total Atomic Ops</span>
              <strong data-testid="proposal-total-ops">
                {plannedImport.summary.totalOperations}
              </strong>
            </div>
            <div className="metric-chip">
              <span>createConcept</span>
              <strong>{plannedImport.summary.createConceptCount}</strong>
            </div>
            <div className="metric-chip">
              <span>addExpression</span>
              <strong>{plannedImport.summary.addExpressionCount}</strong>
            </div>
            <div className="metric-chip">
              <span>Skipped Rows</span>
              <strong>{plannedImport.summary.skippedRowCount}</strong>
            </div>
            <div className="metric-chip">
              <span>Unmapped Cells Excluded</span>
              <strong>{plannedImport.summary.unmappedNonEmptyCellCount}</strong>
            </div>
          </div>

          <p className="mono small muted" style={{ wordBreak: 'break-all', margin: 0 }}>
            Batch ID: {plannedImport.proposal.payload.batchId} · Proposal SHA-256:{' '}
            {plannedImport.proposal.digest}
          </p>

          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
            <button
              type="button"
              className="btn"
              disabled={applyingImport || !isProposalCurrent}
              onClick={() => void onOfferPreCommitBackup()}
              data-testid="offer-precommit-backup-btn"
            >
              Offer &amp; download pre-commit backup (.json)
            </button>
          </div>

          {!isBackupProofCurrent && (
            <div
              className="banner banner-warning"
              role="status"
              data-testid="precommit-backup-required-banner"
            >
              <strong>Pre-commit backup required first:</strong> Offer and validate a
              current-snapshot portable backup bound to this exact proposal and library revision{' '}
              <span className="mono">Rev {snapshot.libraryRevision}</span> before acknowledgment
              and commit become enabled.
            </div>
          )}

          {preCommitBackupNotice && isBackupProofCurrent && (
            <div
              className="banner banner-info"
              role="status"
              data-testid="precommit-backup-notice"
            >
              {preCommitBackupNotice}
            </div>
          )}

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={isBackupProofCurrent ? preCommitAckChecked : false}
              disabled={
                applyingImport ||
                !isProposalCurrent ||
                !isBackupProofCurrent ||
                !freshnessConfirmed
              }
              onChange={(e) => onSetPreCommitAck(e.target.checked)}
              data-testid="precommit-ack-checkbox"
            />
            <span className="small">
              I have downloaded or verified my proposal-bound pre-commit backup (knowing browser
              download initiation cannot prove external disk storage) and acknowledge the unmapped
              column loss summary and v1 manual provenance (
              <span className="mono">kind: &quot;manual&quot;, source: null</span>).
            </span>
          </label>

          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                !isProposalCurrent ||
                !isBackupProofCurrent ||
                !preCommitAckChecked ||
                applyingImport ||
                !freshnessConfirmed
              }
              onClick={() => void onApproveAndApply()}
              data-testid="approve-apply-import-btn"
            >
              {applyingImport
                ? 'Committing atomic batch…'
                : plannedImport.summary.totalBatches > 1
                  ? `Approve and apply Batch ${plannedImport.summary.batchIndex + 1} of ${plannedImport.summary.totalBatches}`
                  : 'Approve and apply import batch'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={applyingImport}
              onClick={onCancelProposal}
              data-testid="cancel-import-proposal-btn"
            >
              Cancel proposal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
