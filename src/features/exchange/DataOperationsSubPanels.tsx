'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { StatusBanner } from '@/components/StatusBanner';
import { presentDataPlanningError, presentDataNotice, presentBatchStatus } from './data-intake-copy';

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
  const {t}=useUiLocale();
  const controlsDisabled = applyingImport || lockedByCommittedBatch;
  return (
    <div className="setup-card stack-sm" style={{ padding: '1rem' }} data-testid="staging-mapping-card">
      <div className="row-inline" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <h3>{t('intake.mapping')}</h3>
        <span className="mono small muted">
          Source SHA-256: {rawStage.rawByteSha256.slice(0, 16)}… · Base Rev{' '}
          {stagedTable.baseLibraryRevision}
          {stagedTable.baseLibraryGeneration
            ? ` · Gen ${stagedTable.baseLibraryGeneration.slice(0, 12)}…`
            : ''}
        </span>
      </div>
      {lockedByCommittedBatch && (
        <StatusBanner variant="info" data-testid="mapping-locked-multibatch-notice">
          {t('intake.mappingLocked')}
        </StatusBanner>
      )}

      {stagedTable.duplicateHeaderColumns.length > 0 && (
        <StatusBanner variant="info" data-testid="duplicate-headers-warning">
          <strong>{t('intake.duplicateHeaders')}</strong> {t('intake.columns')}{' '}
          {stagedTable.duplicateHeaderColumns
            .map((c) => `#${c.columnIndex} ("${c.rawName}")`)
            .join(', ')}{' '}
          {t('intake.duplicateExplanation')}
          <span className="mono">0..{stagedTable.headers.length - 1}</span>) {t('intake.duplicateEnd')}
        </StatusBanner>
      )}

      <div className="form-grid">
        <div className="field">
          <label htmlFor="mapping-term-col">{t('intake.termCol')}</label>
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
                {t('intake.col')} #{col.columnIndex}: {col.rawName || t('intake.emptyHeader')}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="mapping-text-transform">{t('intake.transform')}</label>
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
            <option value="none">{t('intake.transformNone')}</option>
            <option value="trim-exterior">{t('intake.transformTrim')}</option>
            <option value="trim-collapse-spaces">
              {t('intake.transformCollapse')}
            </option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="mapping-lang-mode">{t('intake.langMode')}</label>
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
                {t('intake.fromCol')} #{col.columnIndex} ({col.rawName || t('intake.unnamed')})
              </option>
            ))}
            <option value="fixed:en">{t('intake.fixedEn')}</option>
            <option value="fixed:tr">{t('intake.fixedTr')}</option>
            <option value="fixed:shared">{t('intake.fixedShared')}</option>
            <option value="fixed:undetermined">{t('intake.fixedUnknown')}</option>
          </select>
        </div>

        {mappingSpec.languageSource.kind === 'column' && (
          <div className="field">
            <label htmlFor="mapping-lang-missing-policy">{t('intake.missingLang')}</label>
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
              <option value="error">{t('intake.missingLangError')}</option>
              <option value="undetermined">
                {t('intake.missingLangUnknown')}
              </option>
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor="mapping-role-mode">{t('intake.roleMode')}</label>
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
                {t('intake.fromCol')} #{col.columnIndex} ({col.rawName || t('intake.unnamed')})
              </option>
            ))}
            {EXPRESSION_ROLES.map((role) => (
              <option key={`fixed:${role}`} value={`fixed:${role}`}>
                {t('intake.fixedRole')} {t(`termRole.${role}`)}
              </option>
            ))}
          </select>
        </div>

        {mappingSpec.roleSource.kind === 'column' && (
          <div className="field">
            <label htmlFor="mapping-role-missing-policy">{t('intake.missingRole')}</label>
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
                {t('intake.missingRoleUnknown')}
              </option>
              <option value="error">{t('intake.missingRoleError')}</option>
            </select>
          </div>
        )}

        <div className="field">
          <label htmlFor="mapping-group-col">
            {t('intake.groupKey')}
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
            <option value="none">{t('intake.noGroup')}</option>
            {rawStage.headers.map((col) => (
              <option key={col.columnIndex} value={col.columnIndex}>
                {t('intake.col')} #{col.columnIndex}: {col.rawName || t('intake.emptyHeader')}
              </option>
            ))}
          </select>
        </div>
      </div>

      <StatusBanner variant="info" live="off" className="stack-sm" data-testid="unmapped-loss-summary">
        <div>
          <strong>
            {t('intake.lossSummary').replace('{count}', String(stagedTable.unmappedColumns.length))}
          </strong>{' '}
          {stagedTable.unmappedColumns.length === 0 ? (
            <span>{t('intake.allMapped')}</span>
          ) : (
            <span>
              {stagedTable.unmappedColumns
                .map(
                  (col) =>
                    `${t('intake.col')} #${col.columnIndex} ("${col.rawName}", ${col.nonEmptyRowCount} ${t('intake.nonempty')})`,
                )
                .join(' · ')}{' '}
              {t('intake.discardColumns')}
            </span>
          )}
        </div>
        <div className="small muted">{PROVENANCE_LIMITATION_DISCLOSURE}</div>
      </StatusBanner>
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
  const {t,locale}=useUiLocale();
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
      <h3>{t('intake.proposal')}</h3>
      <p className="muted small">{t('intake.proposalBody')}</p>
      <details className="muted small"><summary>{t('shell.details')}</summary>{snapshot.libraryGeneration.slice(0,12)}… · Rev {snapshot.libraryRevision} · {DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations} {t('import.atomic')}</details>

      {isMultiBatch && (
        <StatusBanner
          variant="info"
          live="off"
          className="stack-sm"
          data-testid="multi-batch-plan-summary"
        >
          <div>
            <strong>
              {t('intake.batchPlan').replace('{count}', String(totalBatchesCount))}
            </strong>{' '}
            {t('intake.batchBody').replaceAll('{limit}', String(DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations))}
          </div>

          <div className="metrics-strip">
            <div className="metric-chip">
              <span>{t('intake.committedBatches')}</span>
              <strong data-testid="multibatch-committed-batches">
                {committedBatchCount} / {totalBatchesCount}
              </strong>
            </div>
            <div className="metric-chip">
              <span>{t('intake.committedRows')}</span>
              <strong data-testid="multibatch-committed-rows">
                {committedRowIds.length} {t('intake.rows')} ({committedOperationCount} {t('intake.operations')})
              </strong>
            </div>
            <div className="metric-chip">
              <span>{t('intake.remaining')}</span>
              <strong data-testid="multibatch-remaining-rows">{remainingActionableOps}</strong>
            </div>
            {pendingSlot && (
              <div className="metric-chip">
                <span>{t('intake.nextSize')}</span>
                <strong data-testid="multibatch-next-batch-ops">
                  {t('intake.batch')} {pendingSlot.batchIndex + 1}: {pendingSlot.actualOperationCount} {t('intake.operations')}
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
                  title={slot.error ? presentDataPlanningError(locale, slot.error) : undefined}
                >
                  {t('intake.batch')} {slot.batchIndex + 1}/{slot.totalBatches}: {presentBatchStatus(locale, slot.status)} (
                  {slot.actualOperationCount} {t('intake.operations')}
                  {slot.appliedRevision !== null ? ` · Rev ${slot.appliedRevision}` : ''})
                </span>
              );
            })}
          </div>
        </StatusBanner>
      )}

      {multiBatchReReviewRequiredReason && (
        <div
          className="banner banner-warning stack-sm"
          role="alert"
          data-testid="multibatch-rereview-required-banner"
        >
          <div>
            <strong>{t('intake.rereview')}</strong>{' '}
            {presentDataPlanningError(locale, multiBatchReReviewRequiredReason)}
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
                {t('intake.confirmRemaining')} {snapshot.libraryRevision}
              </button>
            </div>
          )}
        </div>
      )}

      {planningError && (
        <div className="banner banner-error" role="alert" data-testid="import-planning-error">
          <strong>{t('intake.proposalError')}</strong> {presentDataPlanningError(locale, planningError)}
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
            ? (locale==='tr'?`Öneriyi önizle (${nextBatchNumber}/${totalBatchesCount})`:`Build immutable proposal for Batch ${nextBatchNumber} of ${totalBatchesCount}`)
            : t('intake.build')}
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
              ? `${t('intake.immutableBatch')} ${plannedImport.summary.batchIndex + 1} ${locale === 'tr' ? '/' : 'OF'} ${plannedImport.summary.totalBatches}`
              : t('intake.immutable')}
          </p>
          <div className="metrics-strip">
            <div className="metric-chip">
              <span>{t('intake.base')}</span>
              <strong>Rev {plannedImport.summary.baseLibraryRevision}</strong>
            </div>
            <div className="metric-chip">
              <span>{t('intake.ops')}</span>
              <strong data-testid="proposal-total-ops">
                {plannedImport.summary.totalOperations}
              </strong>
            </div>
            <div className="metric-chip">
              <span>{t('intake.create')}</span>
              <strong>{plannedImport.summary.createConceptCount}</strong>
            </div>
            <div className="metric-chip">
              <span>{t('intake.expression')}</span>
              <strong>{plannedImport.summary.addExpressionCount}</strong>
            </div>
            <div className="metric-chip">
              <span>{t('intake.skipped')}</span>
              <strong>{plannedImport.summary.skippedRowCount}</strong>
            </div>
            <div className="metric-chip">
              <span>{t('intake.unmapped')}</span>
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
              disabled={disabled || applyingImport || !isProposalCurrent}
              onClick={() => void onOfferPreCommitBackup()}
              data-testid="offer-precommit-backup-btn"
            >
              {t('intake.offer')}
            </button>
          </div>

          {!isBackupProofCurrent && (
            <div
              className="banner banner-warning"
              role="status"
              data-testid="precommit-backup-required-banner"
            >
              <strong>{t('intake.required')}</strong> {t('intake.backupBody')}{' '}
              <span className="mono">Rev {snapshot.libraryRevision}</span> {t('intake.backupEnd')}
            </div>
          )}

          {preCommitBackupNotice && isBackupProofCurrent && (
            <div
              className="banner banner-info"
              role="status"
              data-testid="precommit-backup-notice"
            >
              {presentDataNotice(locale, preCommitBackupNotice)}
            </div>
          )}

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={isBackupProofCurrent ? preCommitAckChecked : false}
              disabled={
                disabled ||
                applyingImport ||
                !isProposalCurrent ||
                !isBackupProofCurrent ||
                !freshnessConfirmed
              }
              onChange={(e) => onSetPreCommitAck(e.target.checked)}
              data-testid="precommit-ack-checkbox"
            />
            <span className="small">
              {t('intake.ack')} (<code>kind: "manual", source: null</code>).
            </span>
          </label>

          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                disabled ||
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
                ? t('intake.committing')
                : plannedImport.summary.totalBatches > 1
                  ? (locale==='tr'?`Grubu onayla ve uygula (${plannedImport.summary.batchIndex+1}/${plannedImport.summary.totalBatches})`:`Approve and apply Batch ${plannedImport.summary.batchIndex + 1} of ${plannedImport.summary.totalBatches}`)
                  : t('intake.approve')}
            </button>
            <button
              type="button"
              className="btn"
              disabled={applyingImport}
              onClick={onCancelProposal}
              data-testid="cancel-import-proposal-btn"
            >
              {t('intake.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
