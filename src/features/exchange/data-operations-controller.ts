import {
  readSyntheticDelimitedFile,
  stageApprovedBuiltInSyntheticFixture,
} from '@/application/delimited-file';
import {
  buildAdditiveImportPlan,
  type PlannedAdditiveImport,
} from '@/application/import-planner';
import { approveChange } from '@/application/library';
import type { Approval, ApplyResult, ProposedChange } from '@/domain/changes';
import {
  APPROVED_SYNTHETIC_IMPORT_FIXTURES,
  DELIMITED_INTAKE_LIMITS,
  DelimitedParseError,
  parseDelimitedText,
  verifyApprovedSyntheticImportBytes,
  type BlankLinePolicy,
  type DelimitedDelimiter,
  type RawDelimitedStage,
} from '@/domain/delimited-intake';
import {
  CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS,
  inspectFormulaPrefixedCells,
  planReviewedAdditiveImportBatches,
  stageControlledSyntheticQualificationPreset,
  type FormulaPrefixedCellFinding,
  type ReviewedAdditiveImportBatchSpec,
} from '@/domain/general-delimited-intake';
import {
  computeDelimitedReviewIntentCanonical,
  computeDelimitedReviewIntentDigest,
  createValidatedPreCommitBackupOffer,
  verifyPreCommitCommitAuthorization,
  type PreCommitBackupProof,
} from '@/domain/review-guard';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  applyStagingMapping,
  STAGING_MAPPING_SCHEMA_VERSION,
  type StagingMappingSpec,
} from '@/domain/staging-mapping';
import {
  buildSuggestedInitialDecisions,
  evaluateStagingReview,
  type StagedReviewEvaluation,
  type StagedRowUserDecision,
} from '@/domain/staging-review';
import { RevisionReconciliationController } from '@/features/extraction/concurrency-controller';

export type MultiBatchSlotStatus =
  | 'pending'
  | 'previewed'
  | 'committed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface MultiBatchImportSlot {
  readonly batchIndex: number;
  readonly totalBatches: number;
  readonly rowIds: readonly string[];
  readonly actualOperationCount: number;
  readonly estimatedOperationCount: number;
  readonly status: MultiBatchSlotStatus;
  readonly appliedRevision: number | null;
  readonly committedBatchId: string | null;
  readonly error: string | null;
}

export interface DataOperationsViewState {
  readonly rawStage: RawDelimitedStage | null;
  readonly mappingSpec: StagingMappingSpec | null;
  readonly rowDecisions: Record<string, StagedRowUserDecision>;
  readonly plannedImport: PlannedAdditiveImport | null;
  readonly reviewIntentDigest: string | null;
  readonly backupProof: PreCommitBackupProof | null;
  readonly preCommitAckChecked: boolean;
  readonly applyingImport: boolean;
  readonly intakeError: string | null;
  readonly intakeNotice: string | null;
  readonly planningError: string | null;
  readonly commitNotice: string | null;
  readonly preCommitBackupNotice: string | null;
  readonly intakeMode?:
    | 'sha256-allowlisted-fixture'
    | 'bounded-general-synthetic-qualification'
    | null;
  readonly formulaFindings?: readonly FormulaPrefixedCellFinding[];
  readonly batchPlan?: readonly MultiBatchImportSlot[];
  readonly activeBatchIndex?: number;
  readonly committedRowIds?: readonly string[];
  readonly committedOperationCount?: number;
  readonly committedBatchCount?: number;
  readonly multiBatchReReviewRequiredReason?: string | null;
}

export interface StagedUploadedFileInput {
  readonly file?: File;
  readonly name: string;
  readonly size: number;
  readonly delimiter: DelimitedDelimiter;
  readonly blankLinePolicy: BlankLinePolicy;
  readonly rawText?: string;
}

export interface DataOperationsControllerDeps {
  readonly getSnapshot: () => LibrarySnapshot | null;
  readonly getViewState: () => DataOperationsViewState;
  readonly patchViewState: (patch: Partial<DataOperationsViewState>) => void;
  readonly readAuthoritativeSnapshot: () => Promise<LibrarySnapshot | null>;
  readonly onSnapshotChanged: (nextSnapshot?: LibrarySnapshot) => Promise<void>;
  readonly downloadFile: (filename: string, content: string, mimeType: string) => void;
  readonly applyBatch: (proposal: ProposedChange, approval: Approval) => Promise<ApplyResult>;
  readonly reconciler?: RevisionReconciliationController;
  readonly onFreshnessChange?: (confirmed: boolean) => void;
  readonly beforeBuildPlanHook?: () => Promise<void>;
  readonly readFileTextHook?: (input: StagedUploadedFileInput) => Promise<string>;
}

export function createDefaultMappingForStage(stage: RawDelimitedStage): StagingMappingSpec {
  const colCount = stage.headers.length;
  if (colCount >= 4) {
    return {
      mappingVersion: STAGING_MAPPING_SCHEMA_VERSION,
      termColumnIndex: 1,
      languageSource: { kind: 'column', columnIndex: 2, missingPolicy: 'error' },
      roleSource: { kind: 'column', columnIndex: 3, missingPolicy: 'unspecified' },
      groupKeyColumnIndex: 0,
      textTransform: 'trim-collapse-spaces',
    };
  }
  return {
    mappingVersion: STAGING_MAPPING_SCHEMA_VERSION,
    termColumnIndex: 0,
    languageSource:
      colCount > 1
        ? { kind: 'column', columnIndex: 1, missingPolicy: 'error' }
        : { kind: 'fixed', value: { kind: 'language', tag: 'en' } },
    roleSource:
      colCount > 2
        ? { kind: 'column', columnIndex: 2, missingPolicy: 'unspecified' }
        : { kind: 'fixed', value: 'preferred' },
    groupKeyColumnIndex: null,
    textTransform: 'trim-collapse-spaces',
  };
}

function applyCommittedRowSkips(
  rowDecisions: Record<string, StagedRowUserDecision>,
  committedRowIds: readonly string[],
): Record<string, StagedRowUserDecision> {
  if (committedRowIds.length === 0) return rowDecisions;
  const effective: Record<string, StagedRowUserDecision> = { ...rowDecisions };
  for (const rowId of committedRowIds) {
    effective[rowId] = { action: 'skip' };
  }
  return effective;
}

function buildRowClassificationSignature(
  item: StagedReviewEvaluation['rows'][number],
): string {
  return `${item.classification}|${item.matchingExistingConceptIds.join(',')}|${item.conflictFlags.join(',')}`;
}

function captureUncommittedClassificationBaseline(
  review: StagedReviewEvaluation,
  committedSet: ReadonlySet<string>,
): Map<string, string> {
  const baseline = new Map<string, string>();
  for (const item of review.rows) {
    if (committedSet.has(item.row.rowId)) continue;
    if (!item.isActionableOperation) continue;
    baseline.set(item.row.rowId, buildRowClassificationSignature(item));
  }
  return baseline;
}

function detectUncommittedClassificationDrift(
  review: StagedReviewEvaluation,
  committedSet: ReadonlySet<string>,
  baseline: ReadonlyMap<string, string>,
): string[] {
  const driftedRows: string[] = [];
  for (const item of review.rows) {
    if (committedSet.has(item.row.rowId)) continue;
    if (!item.isActionableOperation) continue;
    const prevSig = baseline.get(item.row.rowId);
    const nextSig = buildRowClassificationSignature(item);
    if (prevSig !== undefined && prevSig !== nextSig) {
      driftedRows.push(`row #${item.row.rowNumber} ("${item.row.stagedTermText}")`);
    }
  }
  return driftedRows;
}

function mergeBatchSlots(
  existingSlots: readonly MultiBatchImportSlot[],
  remainingSpecs: readonly ReviewedAdditiveImportBatchSpec[],
  activeStatus: MultiBatchSlotStatus = 'pending',
  activeError: string | null = null,
): readonly MultiBatchImportSlot[] {
  const committedSlots = existingSlots.filter((slot) => slot.status === 'committed');
  const totalBatches = committedSlots.length + remainingSpecs.length;
  const merged: MultiBatchImportSlot[] = [];

  for (let i = 0; i < committedSlots.length; i += 1) {
    const slot = committedSlots[i]!;
    merged.push({
      ...slot,
      batchIndex: i,
      totalBatches,
    });
  }

  for (let j = 0; j < remainingSpecs.length; j += 1) {
    const spec = remainingSpecs[j]!;
    const idx = committedSlots.length + j;
    merged.push({
      batchIndex: idx,
      totalBatches,
      rowIds: spec.rowIds,
      actualOperationCount: spec.actualOperationCount,
      estimatedOperationCount: spec.estimatedOperationCount,
      status: j === 0 ? activeStatus : 'pending',
      appliedRevision: null,
      committedBatchId: null,
      error: j === 0 ? activeError : null,
    });
  }

  return merged;
}

/**
 * Race-safe session lifecycle controller for WP03 / FC-B09 Data Operations (`H1 + H2 + multi-batch`).
 *
 * Enforces:
 * - Monotonic generation counters (`intakeGen`, `reviewGen`, `proposalGen`, `backupGen`) so any
 *   change to staged source, parse policy, mapping, row/target decisions, library revision/generation,
 *   clear, cancel, or unmount immediately invalidates active proposals, backup proofs, and acknowledgments.
 * - Late-resolving or failed async file reads, built-in fixture loads, controlled generated synthetic
 *   qualification presets, proposal builds, or backup offers never reinstall stale proposals or enable
 *   stale approvals.
 * - Reviewed sequential multi-batch additive import when actionable rows exceed 250 ChangeOps:
 *   each batch is individually previewed, backed up, acknowledged, and committed at `<= 250` actual
 *   ChangeOps against the latest authoritative snapshot without splitting staged concept groups or
 *   reapplying already-committed row IDs.
 * - Synchronous commit re-entry lock + `RevisionReconciliationController` settlement so duplicate
 *   clicks are blocked, already-committed transactions are never hidden, and conflicts trigger
 *   authoritative snapshot reload.
 */
export class DataOperationsSessionController {
  private readonly deps: DataOperationsControllerDeps;
  readonly reconciler: RevisionReconciliationController;

  private mounted = true;
  private intakeGen = 0;
  private reviewGen = 0;
  private proposalGen = 0;
  private backupGen = 0;
  private commitInFlightLock = false;
  private uncommittedClassificationBaseline: Map<string, string> | null = null;

  constructor(deps: DataOperationsControllerDeps) {
    this.deps = deps;
    this.reconciler = deps.reconciler ?? new RevisionReconciliationController();
  }

  isMounted(): boolean {
    return this.mounted;
  }

  remount(): void {
    this.mounted = true;
  }

  unmount(): void {
    this.mounted = false;
    this.intakeGen += 1;
    this.reviewGen += 1;
    this.proposalGen += 1;
    this.backupGen += 1;
  }

  invalidateReviewAndProposal(extraPatch: Partial<DataOperationsViewState> = {}): void {
    this.reviewGen += 1;
    this.proposalGen += 1;
    this.backupGen += 1;
    if (!this.mounted) return;
    const prevSlots = this.deps.getViewState().batchPlan ?? [];
    const updatedSlots =
      prevSlots.length > 0
        ? prevSlots.map((slot) =>
            slot.status === 'previewed' ? { ...slot, status: 'pending' as const } : slot,
          )
        : prevSlots;
    this.deps.patchViewState({
      plannedImport: null,
      reviewIntentDigest: null,
      backupProof: null,
      preCommitBackupNotice: null,
      preCommitAckChecked: false,
      planningError: null,
      ...(prevSlots.length > 0 ? { batchPlan: updatedSlots } : {}),
      ...extraPatch,
    });
  }

  cancelProposal(): void {
    this.proposalGen += 1;
    this.backupGen += 1;
    if (!this.mounted) return;
    const state = this.deps.getViewState();
    const prevSlots = state.batchPlan ?? [];
    const activeIdx = state.activeBatchIndex ?? 0;
    const updatedSlots =
      prevSlots.length > 0
        ? prevSlots.map((slot, idx) =>
            idx === activeIdx && slot.status !== 'committed'
              ? { ...slot, status: 'cancelled' as const }
              : slot,
          )
        : prevSlots;
    this.deps.patchViewState({
      plannedImport: null,
      reviewIntentDigest: null,
      backupProof: null,
      preCommitBackupNotice: null,
      preCommitAckChecked: false,
      planningError: null,
      ...(prevSlots.length > 0 ? { batchPlan: updatedSlots } : {}),
    });
  }

  clearStagingSession(): void {
    this.intakeGen += 1;
    this.reviewGen += 1;
    this.proposalGen += 1;
    this.backupGen += 1;
    this.uncommittedClassificationBaseline = null;
    if (!this.mounted) return;
    const prev = this.deps.getViewState();
    const committedBatches = prev.committedBatchCount ?? 0;
    const committedOps = prev.committedOperationCount ?? 0;
    const partialDiscardNotice =
      committedBatches > 0
        ? `Staging session discarded after ${committedBatches} committed ${committedBatches === 1 ? 'batch' : 'batches'} (${committedOps} operations). Earlier committed batches remain persisted; remaining uncommitted rows were discarded and not imported.`
        : null;
    this.deps.patchViewState({
      rawStage: null,
      mappingSpec: null,
      rowDecisions: {},
      plannedImport: null,
      reviewIntentDigest: null,
      backupProof: null,
      preCommitBackupNotice: null,
      preCommitAckChecked: false,
      intakeError: null,
      intakeNotice: null,
      planningError: null,
      intakeMode: null,
      formulaFindings: [],
      batchPlan: [],
      activeBatchIndex: 0,
      committedRowIds: [],
      committedOperationCount: 0,
      committedBatchCount: 0,
      multiBatchReReviewRequiredReason: null,
      ...(partialDiscardNotice ? { commitNotice: partialDiscardNotice } : {}),
    });
  }

  notifyRevisionChanged(): void {
    this.invalidateReviewAndProposal();
  }

  notifyGenerationChanged(): void {
    this.uncommittedClassificationBaseline = null;
    this.invalidateReviewAndProposal({
      batchPlan: [],
      activeBatchIndex: 0,
      committedRowIds: [],
      committedOperationCount: 0,
      committedBatchCount: 0,
      multiBatchReReviewRequiredReason:
        'Library generation changed (reset or restore occurred). Re-review staged rows against the new library generation before building a proposal.',
    });
  }

  confirmRemainingMultiBatchDecisions(): void {
    if (!this.mounted) return;
    const evaluated = this.evaluateCurrentReview();
    if (!evaluated) return;
    const committedSet = new Set(this.deps.getViewState().committedRowIds ?? []);
    this.uncommittedClassificationBaseline = captureUncommittedClassificationBaseline(
      evaluated.review,
      committedSet,
    );
    this.deps.patchViewState({
      multiBatchReReviewRequiredReason: null,
      planningError: null,
    });
  }

  private applyNewStage(
    stage: RawDelimitedStage,
    notice: string,
    resolvedSnapshot?: LibrarySnapshot | null,
    intakeMode: 'sha256-allowlisted-fixture' | 'bounded-general-synthetic-qualification' = 'sha256-allowlisted-fixture',
    formulaFindings?: readonly FormulaPrefixedCellFinding[],
  ): void {
    const snapshot = resolvedSnapshot ?? this.deps.getSnapshot();
    const defaultMapping = createDefaultMappingForStage(stage);
    let suggested: Record<string, StagedRowUserDecision> = {};
    let initialBatchPlan: readonly MultiBatchImportSlot[] = [];

    if (snapshot) {
      const mapped = applyStagingMapping(
        stage,
        defaultMapping,
        snapshot.libraryRevision,
        snapshot.libraryGeneration,
      );
      suggested = buildSuggestedInitialDecisions(mapped, snapshot);
      const initialReview = evaluateStagingReview(mapped, snapshot, suggested);
      if (initialReview.canBuildProposal) {
        try {
          const specs = planReviewedAdditiveImportBatches(initialReview);
          initialBatchPlan = mergeBatchSlots([], specs, 'pending', null);
        } catch {
          initialBatchPlan = [];
        }
      }
    }

    this.reviewGen += 1;
    this.proposalGen += 1;
    this.backupGen += 1;
    this.uncommittedClassificationBaseline = null;

    this.deps.patchViewState({
      rawStage: stage,
      mappingSpec: defaultMapping,
      rowDecisions: suggested,
      plannedImport: null,
      reviewIntentDigest: null,
      backupProof: null,
      preCommitBackupNotice: null,
      preCommitAckChecked: false,
      intakeError: null,
      intakeNotice: notice,
      planningError: null,
      commitNotice: null,
      intakeMode,
      formulaFindings: formulaFindings ?? inspectFormulaPrefixedCells(stage),
      batchPlan: initialBatchPlan,
      activeBatchIndex: 0,
      committedRowIds: [],
      committedOperationCount: 0,
      committedBatchCount: 0,
      multiBatchReReviewRequiredReason: null,
    });
  }

  private async resolveSnapshotForStage(capturedIntakeGen: number): Promise<LibrarySnapshot | null> {
    let snapshot = this.deps.getSnapshot();
    if (snapshot) return snapshot;
    snapshot = await this.deps.readAuthoritativeSnapshot();
    if (!this.mounted || capturedIntakeGen !== this.intakeGen) return null;
    if (snapshot) {
      await this.deps.onSnapshotChanged(snapshot);
    }
    return snapshot;
  }

  async stageBuiltInFixture(
    fixtureId: string,
    blankLinePolicy: BlankLinePolicy,
  ): Promise<void> {
    if (!this.mounted) return;
    const capturedIntakeGen = ++this.intakeGen;
    this.invalidateReviewAndProposal({
      intakeError: null,
      intakeNotice: null,
      commitNotice: null,
    });

    try {
      const stage = await stageApprovedBuiltInSyntheticFixture(fixtureId, blankLinePolicy);
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      const snapshot = await this.resolveSnapshotForStage(capturedIntakeGen);
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      this.applyNewStage(
        stage,
        `Staged approved synthetic fixture "${stage.sourceName}" (${stage.rows.length} rows, SHA-256 ${stage.rawByteSha256.slice(0, 16)}…).`,
        snapshot,
        'sha256-allowlisted-fixture',
      );
    } catch (error) {
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      this.invalidateReviewAndProposal({
        intakeError:
          error instanceof Error ? error.message : 'Unable to stage built-in synthetic fixture.',
      });
    }
  }

  /**
   * Controlled generated-only synthetic qualification intake (FC-B09 §1).
   * Accepts ONLY closed application-owned preset IDs; public user uploads can never reach
   * `allowGeneralSyntheticQualification: true` and remain gated behind the SHA-256 allowlist.
   */
  async stageControlledGeneratedQualification(
    presetId: string,
    blankLinePolicy: BlankLinePolicy,
  ): Promise<void> {
    if (!this.mounted) return;
    const capturedIntakeGen = ++this.intakeGen;
    this.invalidateReviewAndProposal({
      intakeError: null,
      intakeNotice: null,
      commitNotice: null,
    });

    try {
      const report = await stageControlledSyntheticQualificationPreset(presetId, {
        blankLinePolicy,
      });
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      const snapshot = await this.resolveSnapshotForStage(capturedIntakeGen);
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      this.applyNewStage(
        report.stage,
        `Staged controlled application-generated synthetic qualification table "${report.preset.filename}" (${report.stage.rows.length} rows, SHA-256 ${report.stage.rawByteSha256.slice(0, 16)}…). Public uploads remain gated behind the SHA-256 allowlist.`,
        snapshot,
        report.mode,
        report.formulaFindings,
      );
    } catch (error) {
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      this.invalidateReviewAndProposal({
        intakeError:
          error instanceof Error
            ? error.message
            : 'Unable to stage controlled synthetic qualification preset.',
      });
    }
  }

  async stageUploadedFile(input: StagedUploadedFileInput): Promise<void> {
    if (!this.mounted) return;
    const capturedIntakeGen = ++this.intakeGen;
    this.invalidateReviewAndProposal({
      intakeError: null,
      intakeNotice: null,
      commitNotice: null,
    });

    try {
      let stage: RawDelimitedStage;
      if (this.deps.readFileTextHook) {
        if (input.size > DELIMITED_INTAKE_LIMITS.maxFileBytes) {
          throw new DelimitedParseError(
            `File "${input.name}" exceeds the 2 MiB maximum limit and was rejected before reading.`,
          );
        }
        const text = await this.deps.readFileTextHook(input);
        if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
        const bytes = new TextEncoder().encode(text);
        const { fixture, rawByteSha256 } = await verifyApprovedSyntheticImportBytes(bytes);
        if (input.delimiter !== fixture.delimiter) {
          throw new DelimitedParseError(
            `Approved synthetic fixture "${fixture.name}" requires explicit delimiter "${fixture.delimiter}".`,
          );
        }
        stage = await parseDelimitedText(text, {
          delimiter: input.delimiter,
          blankLinePolicy: input.blankLinePolicy,
          sourceName: input.name || fixture.filename,
          rawByteLength: bytes.byteLength,
          rawByteSha256,
          approvedFixtureId: fixture.id,
        });
      } else if (input.file) {
        stage = await readSyntheticDelimitedFile(input.file, {
          delimiter: input.delimiter,
          blankLinePolicy: input.blankLinePolicy,
        });
      } else {
        throw new DelimitedParseError('No file supplied for delimited synthetic intake.');
      }

      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      const snapshot = await this.resolveSnapshotForStage(capturedIntakeGen);
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      this.applyNewStage(
        stage,
        `Verified and staged uploaded synthetic file "${stage.sourceName}" (${stage.rows.length} rows, SHA-256 ${stage.rawByteSha256.slice(0, 16)}…).`,
        snapshot,
        'sha256-allowlisted-fixture',
      );
    } catch (error) {
      if (!this.mounted || capturedIntakeGen !== this.intakeGen) return;
      this.invalidateReviewAndProposal({
        intakeError:
          error instanceof Error
            ? error.message
            : 'Uploaded file failed synthetic allowlist or delimited parser validation.',
      });
    }
  }

  updateMapping(updater: (prev: StagingMappingSpec) => StagingMappingSpec): void {
    const state = this.deps.getViewState();
    const prevMapping = state.mappingSpec;
    if (!prevMapping) return;
    if ((state.committedRowIds?.length ?? 0) > 0) {
      this.deps.patchViewState({
        planningError:
          'Column mapping cannot be changed mid-sequence after batches have already been committed. Complete remaining batches or discard the staging session.',
      });
      return;
    }
    const nextMapping = updater(prevMapping);
    this.uncommittedClassificationBaseline = null;
    this.invalidateReviewAndProposal({
      mappingSpec: nextMapping,
      multiBatchReReviewRequiredReason: null,
    });
  }

  setRowDecision(rowId: string, decision: StagedRowUserDecision): void {
    const state = this.deps.getViewState();
    const committedSet = new Set(state.committedRowIds ?? []);
    if (committedSet.has(rowId)) {
      this.deps.patchViewState({
        planningError: `Row "${rowId}" was already committed in an earlier batch and cannot be modified or re-imported.`,
      });
      return;
    }
    const prevDecisions = state.rowDecisions;
    const nextDecisions = {
      ...prevDecisions,
      [rowId]: decision,
    };
    this.uncommittedClassificationBaseline = null;
    this.invalidateReviewAndProposal({
      rowDecisions: nextDecisions,
      multiBatchReReviewRequiredReason: null,
    });
  }

  replaceRowDecisions(decisions: Record<string, StagedRowUserDecision>): void {
    const state = this.deps.getViewState();
    const committedRowIds = state.committedRowIds ?? [];
    const safeDecisions = { ...decisions };
    for (const rowId of committedRowIds) {
      if (state.rowDecisions[rowId]) {
        safeDecisions[rowId] = state.rowDecisions[rowId]!;
      }
    }
    this.uncommittedClassificationBaseline = null;
    this.invalidateReviewAndProposal({
      rowDecisions: safeDecisions,
      multiBatchReReviewRequiredReason: null,
    });
  }

  setPreCommitAck(checked: boolean): void {
    const state = this.deps.getViewState();
    const snapshot = this.deps.getSnapshot();
    if (!this.mounted) return;
    if (!checked) {
      this.deps.patchViewState({ preCommitAckChecked: false });
      return;
    }

    // Require a valid current proposal AND matching validated backup proof before ack can stick
    if (
      !state.plannedImport ||
      !state.backupProof ||
      !state.reviewIntentDigest ||
      !snapshot ||
      state.backupProof.proposalDigest !== state.plannedImport.proposal.digest ||
      state.backupProof.batchId !== state.plannedImport.proposal.payload.batchId ||
      state.backupProof.reviewIntentDigest !== state.reviewIntentDigest ||
      state.backupProof.snapshotRevision !== snapshot.libraryRevision ||
      (state.backupProof.snapshotGeneration &&
        state.backupProof.snapshotGeneration !== snapshot.libraryGeneration)
    ) {
      this.deps.patchViewState({
        preCommitAckChecked: false,
        planningError:
          'Offer and validate a pre-commit portable backup for the current reviewed proposal before acknowledging commit.',
      });
      return;
    }

    this.deps.patchViewState({
      preCommitAckChecked: true,
      planningError: null,
    });
  }

  private evaluateCurrentReview(
    overrideSnapshot?: LibrarySnapshot | null,
    batchRowIds?: readonly string[],
  ) {
    const state = this.deps.getViewState();
    const snapshot = overrideSnapshot ?? this.deps.getSnapshot();
    if (!state.rawStage || !state.mappingSpec || !snapshot) return null;
    try {
      const committedRowIds = state.committedRowIds ?? [];
      const effectiveDecisions = applyCommittedRowSkips(state.rowDecisions, committedRowIds);
      const table = applyStagingMapping(
        state.rawStage,
        state.mappingSpec,
        snapshot.libraryRevision,
        snapshot.libraryGeneration,
      );
      const review = evaluateStagingReview(table, snapshot, effectiveDecisions);
      const intentCanonical = computeDelimitedReviewIntentCanonical(
        state.rawStage,
        review,
        batchRowIds ? { batchRowIds } : undefined,
      );
      return {
        rawStage: state.rawStage,
        snapshot,
        table,
        review,
        intentCanonical,
        committedRowIds,
      };
    } catch {
      return null;
    }
  }

  async buildProposal(): Promise<void> {
    if (!this.mounted) return;
    const initialState = this.deps.getViewState();
    const hasCommittedBatches = (initialState.committedRowIds?.length ?? 0) > 0;

    const capturedProposalGen = ++this.proposalGen;
    const capturedReviewGen = this.reviewGen;
    this.backupGen += 1;

    this.deps.patchViewState({
      plannedImport: null,
      reviewIntentDigest: null,
      backupProof: null,
      preCommitBackupNotice: null,
      preCommitAckChecked: false,
      planningError: null,
      commitNotice: hasCommittedBatches ? initialState.commitNotice : null,
    });

    if (!this.reconciler.isFreshnessConfirmed()) {
      this.deps.patchViewState({
        planningError:
          'Library revision freshness is unconfirmed after concurrent background updates. Click "Confirm latest revision" before building a proposal.',
      });
      return;
    }

    // For sequential multi-batch progression (Batch 2..N), always re-read the authoritative snapshot
    // before evaluating remaining rows so external edits or conflicts are caught before preview.
    let targetSnapshot = this.deps.getSnapshot();
    if (hasCommittedBatches) {
      const authoritative = await this.deps.readAuthoritativeSnapshot();
      if (
        !this.mounted ||
        capturedProposalGen !== this.proposalGen ||
        capturedReviewGen !== this.reviewGen
      ) {
        return;
      }
      if (!authoritative) {
        this.deps.patchViewState({
          planningError:
            'Unable to read authoritative library snapshot before building next batch proposal.',
        });
        return;
      }
      if (
        targetSnapshot &&
        authoritative.libraryGeneration !== targetSnapshot.libraryGeneration
      ) {
        await this.deps.onSnapshotChanged(authoritative);
        if (!this.mounted) return;
        this.notifyGenerationChanged();
        this.deps.patchViewState({
          planningError: `Authoritative library generation changed ("${targetSnapshot.libraryGeneration}" → "${authoritative.libraryGeneration}"). Remaining multi-batch execution stopped; re-review staged rows against the new generation.`,
        });
        return;
      }
      if (
        !targetSnapshot ||
        authoritative.libraryRevision !== targetSnapshot.libraryRevision
      ) {
        await this.deps.onSnapshotChanged(authoritative);
        if (
          !this.mounted ||
          capturedProposalGen !== this.proposalGen ||
          capturedReviewGen !== this.reviewGen
        ) {
          return;
        }
      }
      targetSnapshot = authoritative;
    }

    const baseEvaluated = this.evaluateCurrentReview(targetSnapshot);
    if (!baseEvaluated) return;

    const committedSet = new Set(baseEvaluated.committedRowIds);
    const prevSlots = this.deps.getViewState().batchPlan ?? [];

    // Fail closed if remaining rows have blocking conflicts or unresolved items
    if (!baseEvaluated.review.canBuildProposal) {
      const reason = `Cannot build import proposal while blocking review issues remain: ${baseEvaluated.review.blockingReasons.join(' ')}`;
      const failedSlots =
        prevSlots.length > 0
          ? prevSlots.map((slot, idx) =>
              idx === (this.deps.getViewState().activeBatchIndex ?? 0) &&
              slot.status !== 'committed'
                ? { ...slot, status: 'failed' as const, error: reason }
                : slot,
            )
          : prevSlots;
      this.deps.patchViewState({
        planningError: reason,
        ...(prevSlots.length > 0 ? { batchPlan: failedSlots } : {}),
      });
      return;
    }

    // Detect external classification/conflict drift on remaining rows in a multi-batch sequence
    if (hasCommittedBatches && this.uncommittedClassificationBaseline) {
      const drifted = detectUncommittedClassificationDrift(
        baseEvaluated.review,
        committedSet,
        this.uncommittedClassificationBaseline,
      );
      if (drifted.length > 0) {
        const previewList = drifted.slice(0, 4).join(', ');
        const suffix = drifted.length > 4 ? ` (+${drifted.length - 4} more)` : '';
        const driftReason = `Library changes after previous batch altered duplicate/homonym classification for remaining uncommitted row(s): ${previewList}${suffix}. Review remaining decisions or confirm them against Rev ${baseEvaluated.snapshot.libraryRevision} before building the next batch.`;
        const failedSlots =
          prevSlots.length > 0
            ? prevSlots.map((slot, idx) =>
                idx === (this.deps.getViewState().activeBatchIndex ?? 0) &&
                slot.status !== 'committed'
                  ? { ...slot, status: 'failed' as const, error: driftReason }
                  : slot,
              )
            : prevSlots;
        this.deps.patchViewState({
          planningError: driftReason,
          multiBatchReReviewRequiredReason: driftReason,
          ...(prevSlots.length > 0 ? { batchPlan: failedSlots } : {}),
        });
        return;
      }
    }

    try {
      const remainingBatches = planReviewedAdditiveImportBatches(baseEvaluated.review, {
        excludeCommittedRowIds: committedSet,
      });

      if (remainingBatches.length === 0) {
        this.deps.patchViewState({
          planningError: 'No remaining uncommitted actionable rows are available to plan.',
        });
        return;
      }

      const mergedSlots = mergeBatchSlots(prevSlots, remainingBatches, 'previewed', null);
      const committedSlotCount = mergedSlots.filter((s) => s.status === 'committed').length;
      const currentBatchSlot = mergedSlots[committedSlotCount]!;
      const isMultiBatch = mergedSlots.length > 1 || hasCommittedBatches;
      const batchRowIdsForIntent = isMultiBatch ? currentBatchSlot.rowIds : undefined;

      const evaluated = this.evaluateCurrentReview(targetSnapshot, batchRowIdsForIntent);
      if (!evaluated) return;

      if (this.deps.beforeBuildPlanHook) {
        await this.deps.beforeBuildPlanHook();
      }
      if (
        !this.mounted ||
        capturedProposalGen !== this.proposalGen ||
        capturedReviewGen !== this.reviewGen
      ) {
        return;
      }

      const [planned, intentDigest] = await Promise.all([
        buildAdditiveImportPlan(evaluated.review, evaluated.snapshot, {
          importFormat: evaluated.rawStage.delimiter === '\t' ? 'tsv' : 'csv',
          ...(isMultiBatch
            ? {
                batchRowIds: currentBatchSlot.rowIds,
                batchIndex: currentBatchSlot.batchIndex,
                totalBatches: currentBatchSlot.totalBatches,
              }
            : {}),
        }),
        computeDelimitedReviewIntentDigest(
          evaluated.rawStage,
          evaluated.review,
          batchRowIdsForIntent ? { batchRowIds: batchRowIdsForIntent } : undefined,
        ),
      ]);

      // Verify exact post-await context & review-intent equivalence (H2)
      const latestEvaluated = this.evaluateCurrentReview(
        hasCommittedBatches ? targetSnapshot : undefined,
        batchRowIdsForIntent,
      );
      if (
        !this.mounted ||
        capturedProposalGen !== this.proposalGen ||
        capturedReviewGen !== this.reviewGen ||
        !latestEvaluated ||
        latestEvaluated.intentCanonical !== evaluated.intentCanonical ||
        latestEvaluated.snapshot.libraryRevision !== evaluated.snapshot.libraryRevision ||
        latestEvaluated.snapshot.libraryGeneration !== evaluated.snapshot.libraryGeneration
      ) {
        return;
      }

      // Capture baseline classification of remaining uncommitted rows for multi-batch drift detection
      if (isMultiBatch && !this.uncommittedClassificationBaseline) {
        this.uncommittedClassificationBaseline = captureUncommittedClassificationBaseline(
          evaluated.review,
          committedSet,
        );
      }

      // Verify actual ChangeOp count from built proposal matches batch slot (reconcile actual ops)
      const verifiedSlots = mergedSlots.map((slot, idx) =>
        idx === currentBatchSlot.batchIndex
          ? {
              ...slot,
              actualOperationCount: planned.summary.totalOperations,
              status: 'previewed' as const,
              error: null,
            }
          : slot,
      );

      this.deps.patchViewState({
        plannedImport: planned,
        reviewIntentDigest: intentDigest,
        backupProof: null,
        preCommitBackupNotice: null,
        preCommitAckChecked: false,
        planningError: null,
        multiBatchReReviewRequiredReason: null,
        batchPlan: verifiedSlots,
        activeBatchIndex: currentBatchSlot.batchIndex,
      });
    } catch (error) {
      if (
        !this.mounted ||
        capturedProposalGen !== this.proposalGen ||
        capturedReviewGen !== this.reviewGen
      ) {
        return;
      }
      const errMsg =
        error instanceof Error ? error.message : 'Unable to build additive import proposal.';
      const failedSlots =
        prevSlots.length > 0
          ? prevSlots.map((slot, idx) =>
              idx === (this.deps.getViewState().activeBatchIndex ?? 0) &&
              slot.status !== 'committed'
                ? { ...slot, status: 'failed' as const, error: errMsg }
                : slot,
            )
          : prevSlots;
      this.deps.patchViewState({
        plannedImport: null,
        reviewIntentDigest: null,
        backupProof: null,
        preCommitBackupNotice: null,
        preCommitAckChecked: false,
        planningError: errMsg,
        ...(prevSlots.length > 0 ? { batchPlan: failedSlots } : {}),
      });
    }
  }

  async offerPreCommitBackup(): Promise<void> {
    if (!this.mounted) return;
    const state = this.deps.getViewState();
    const batchRowIdsForIntent =
      state.plannedImport &&
      (state.plannedImport.summary.totalBatches > 1 || (state.committedRowIds?.length ?? 0) > 0)
        ? state.plannedImport.summary.batchRowIds
        : undefined;
    const evaluated = this.evaluateCurrentReview(undefined, batchRowIdsForIntent);
    if (!state.plannedImport || !state.reviewIntentDigest || !evaluated) {
      this.deps.patchViewState({
        backupProof: null,
        preCommitAckChecked: false,
        planningError:
          'Build a current additive import proposal before offering a pre-commit portable backup.',
      });
      return;
    }

    const capturedBackupGen = ++this.backupGen;
    const capturedProposalGen = this.proposalGen;
    const capturedReviewGen = this.reviewGen;
    const capturedPlanned = state.plannedImport;
    const capturedIntentDigest = state.reviewIntentDigest;
    const capturedIntentCanonical = evaluated.intentCanonical;

    this.deps.patchViewState({
      backupProof: null,
      preCommitBackupNotice: null,
      preCommitAckChecked: false,
      planningError: null,
    });

    try {
      const authoritativeSnapshot = await this.deps.readAuthoritativeSnapshot();
      if (
        !this.mounted ||
        capturedBackupGen !== this.backupGen ||
        capturedProposalGen !== this.proposalGen ||
        capturedReviewGen !== this.reviewGen
      ) {
        return;
      }

      if (!authoritativeSnapshot) {
        this.deps.patchViewState({
          backupProof: null,
          preCommitAckChecked: false,
          planningError: 'Unable to read authoritative library snapshot for pre-commit backup.',
        });
        return;
      }

      if (
        authoritativeSnapshot.libraryGeneration !==
        capturedPlanned.proposal.payload.libraryGeneration
      ) {
        await this.deps.onSnapshotChanged(authoritativeSnapshot);
        if (!this.mounted) return;
        this.notifyGenerationChanged();
        this.deps.patchViewState({
          planningError: `Authoritative library generation changed to "${authoritativeSnapshot.libraryGeneration}" (stale proposal targeted "${capturedPlanned.proposal.payload.libraryGeneration}"). Rebuild the proposal before offering a backup.`,
        });
        return;
      }

      if (
        authoritativeSnapshot.libraryRevision !==
        capturedPlanned.proposal.payload.baseLibraryRevision
      ) {
        await this.deps.onSnapshotChanged(authoritativeSnapshot);
        if (!this.mounted) return;
        this.invalidateReviewAndProposal({
          planningError: `Authoritative library revision advanced to Rev ${authoritativeSnapshot.libraryRevision} (stale proposal targeted Rev ${capturedPlanned.proposal.payload.baseLibraryRevision}). Rebuild the proposal before offering a backup.`,
        });
        return;
      }

      const offer = await createValidatedPreCommitBackupOffer({
        snapshot: authoritativeSnapshot,
        proposalDigest: capturedPlanned.proposal.digest,
        batchId: capturedPlanned.proposal.payload.batchId,
        reviewIntentDigest: capturedIntentDigest,
        filenamePrefix: 'termforge-pre-import-backup',
      });

      const latestEvaluated = this.evaluateCurrentReview(undefined, batchRowIdsForIntent);
      if (
        !this.mounted ||
        capturedBackupGen !== this.backupGen ||
        capturedProposalGen !== this.proposalGen ||
        capturedReviewGen !== this.reviewGen ||
        !latestEvaluated ||
        latestEvaluated.intentCanonical !== capturedIntentCanonical ||
        latestEvaluated.snapshot.libraryRevision !== authoritativeSnapshot.libraryRevision ||
        latestEvaluated.snapshot.libraryGeneration !== authoritativeSnapshot.libraryGeneration
      ) {
        return;
      }

      this.deps.downloadFile(offer.filename, offer.serializedBackup, 'application/json');
      const batchLabel =
        capturedPlanned.summary.totalBatches > 1
          ? `Batch ${capturedPlanned.summary.batchIndex + 1} of ${capturedPlanned.summary.totalBatches} (${offer.proof.batchId.slice(0, 8)}…)`
          : `Batch ${offer.proof.batchId.slice(0, 8)}…`;
      this.deps.patchViewState({
        backupProof: offer.proof,
        preCommitAckChecked: false,
        preCommitBackupNotice:
          `Pre-commit backup "${offer.filename}" (Rev ${offer.proof.snapshotRevision}, Backup SHA-256 ${offer.proof.backupDigest.slice(0, 16)}…, bound to ${batchLabel}) offered for browser download. Note: browser download initiation cannot verify external disk storage.`,
        planningError: null,
      });
    } catch (error) {
      if (
        !this.mounted ||
        capturedBackupGen !== this.backupGen ||
        capturedProposalGen !== this.proposalGen ||
        capturedReviewGen !== this.reviewGen
      ) {
        return;
      }
      this.deps.patchViewState({
        backupProof: null,
        preCommitBackupNotice: null,
        preCommitAckChecked: false,
        planningError:
          error instanceof Error ? error.message : 'Unable to generate pre-commit portable backup.',
      });
    }
  }

  async approveAndApply(): Promise<void> {
    if (this.commitInFlightLock || !this.mounted || this.reconciler.isCommitInFlight()) {
      return;
    }

    // Acquire synchronous re-entry lock and capture initiation context BEFORE ANY `await`
    // so duplicate clicks and mid-validation invalidations cannot slip through to gateway dispatch.
    this.commitInFlightLock = true;
    const initiatedState = this.deps.getViewState();
    const initiatedPlanned = initiatedState.plannedImport;
    const initiatedIntentDigest = initiatedState.reviewIntentDigest;
    const initiatedBackupProof = initiatedState.backupProof;
    const capturedIntakeGen = this.intakeGen;
    const capturedReviewGen = this.reviewGen;
    const capturedProposalGen = this.proposalGen;
    const capturedBackupGen = this.backupGen;

    const generationsMatch = (): boolean =>
      this.mounted &&
      capturedIntakeGen === this.intakeGen &&
      capturedReviewGen === this.reviewGen &&
      capturedProposalGen === this.proposalGen &&
      capturedBackupGen === this.backupGen;

    this.deps.patchViewState({ applyingImport: true, planningError: null });

    try {
      if (!initiatedPlanned || !initiatedIntentDigest) {
        if (this.mounted) {
          this.deps.patchViewState({
            applyingImport: false,
            preCommitAckChecked: false,
            planningError: 'No active reviewed proposal is available to commit.',
          });
        }
        return;
      }

      const isMultiBatchProposal =
        initiatedPlanned.summary.totalBatches > 1 ||
        (initiatedState.committedRowIds?.length ?? 0) > 0;
      const batchRowIdsForIntent = isMultiBatchProposal
        ? initiatedPlanned.summary.batchRowIds
        : undefined;

      const authoritativeSnapshot = await this.deps.readAuthoritativeSnapshot();
      if (!generationsMatch()) {
        return;
      }

      const evaluated = this.evaluateCurrentReview(authoritativeSnapshot, batchRowIdsForIntent);
      const actualReviewIntentDigest = evaluated
        ? await computeDelimitedReviewIntentDigest(
            evaluated.rawStage,
            evaluated.review,
            batchRowIdsForIntent ? { batchRowIds: batchRowIdsForIntent } : undefined,
          )
        : null;

      // Final synchronous live-state verification helper with ZERO intervening await before dispatch
      const verifyLiveDispatchGate = ():
        | { readonly ok: true; readonly commitProposal: PlannedAdditiveImport }
        | { readonly ok: false; readonly contextChanged: boolean; readonly reason: string } => {
        if (!generationsMatch()) {
          return {
            ok: false,
            contextChanged: true,
            reason: 'Staging session, proposal, or component lifecycle changed before dispatch.',
          };
        }

        const liveState = this.deps.getViewState();
        if (
          !liveState.plannedImport ||
          liveState.plannedImport.proposal.digest !== initiatedPlanned.proposal.digest ||
          liveState.plannedImport.proposal.payload.batchId !==
            initiatedPlanned.proposal.payload.batchId ||
          liveState.reviewIntentDigest !== initiatedIntentDigest
        ) {
          return {
            ok: false,
            contextChanged: true,
            reason: 'Reviewed import proposal was canceled or replaced before gateway dispatch.',
          };
        }

        // Prevent re-importing any row ID already committed in an earlier batch
        const alreadyCommitted = new Set(liveState.committedRowIds ?? []);
        for (const rowId of liveState.plannedImport.summary.batchRowIds) {
          if (alreadyCommitted.has(rowId)) {
            return {
              ok: false,
              contextChanged: false,
              reason: `Batch contains row "${rowId}", which was already committed in an earlier batch. Rebuild the remaining batch plan before committing.`,
            };
          }
        }

        if (
          !liveState.backupProof ||
          !initiatedBackupProof ||
          liveState.backupProof.backupDigest !== initiatedBackupProof.backupDigest ||
          liveState.backupProof.proposalDigest !== initiatedPlanned.proposal.digest ||
          liveState.backupProof.batchId !== initiatedPlanned.proposal.payload.batchId
        ) {
          return {
            ok: false,
            contextChanged: false,
            reason:
              'A validated pre-commit portable backup offer bound to this exact proposal and library revision is required before acknowledgment or commit.',
          };
        }

        const auth = verifyPreCommitCommitAuthorization({
          plannedProposal: {
            digest: liveState.plannedImport.proposal.digest,
            batchId: liveState.plannedImport.proposal.payload.batchId,
            baseLibraryRevision: liveState.plannedImport.proposal.payload.baseLibraryRevision,
            libraryGeneration: liveState.plannedImport.proposal.payload.libraryGeneration,
          },
          expectedReviewIntentDigest: liveState.reviewIntentDigest,
          actualReviewIntentDigest,
          authoritativeSnapshot,
          backupProof: liveState.backupProof,
          preCommitAckChecked: liveState.preCommitAckChecked,
          freshnessConfirmed: this.reconciler.isFreshnessConfirmed(),
        });

        if (!auth.ok) {
          return { ok: false, contextChanged: false, reason: auth.reason };
        }

        return { ok: true, commitProposal: liveState.plannedImport };
      };

      const preDispatch = verifyLiveDispatchGate();
      if (!preDispatch.ok) {
        if (!preDispatch.contextChanged && this.mounted) {
          if (
            authoritativeSnapshot &&
            (authoritativeSnapshot.libraryRevision !==
              initiatedPlanned.proposal.payload.baseLibraryRevision ||
              authoritativeSnapshot.libraryGeneration !==
                initiatedPlanned.proposal.payload.libraryGeneration)
          ) {
            await this.deps.onSnapshotChanged(authoritativeSnapshot);
          }
          if (this.mounted) {
            this.deps.patchViewState({
              applyingImport: false,
              preCommitAckChecked: false,
              planningError: preDispatch.reason,
            });
          }
        }
        return;
      }

      const commitProposal = preDispatch.commitProposal;
      const capturedContextSeq = capturedReviewGen;

      let commitOutcomeNotice: string | null = null;
      let commitOutcomeError: string | null = null;
      let appliedResultRevision: number | null = null;
      let commitSucceeded = false;

      await this.reconciler.runCommit({
        proposal: commitProposal.proposal,
        retainMeta: null,
        capturedContextSeq,
        getCurrentContextSeq: () => this.reviewGen,
        getActiveRunId: () => null,
        getActivePendingEntry: () => {
          const active = this.deps.getViewState().plannedImport;
          return active ? { proposal: active.proposal, retainMeta: null } : null;
        },
        isMounted: () => this.mounted,
        applyProposal: async () => {
          // Synchronous live-state re-verification immediately prior to gateway dispatch
          const liveGate = verifyLiveDispatchGate();
          if (!liveGate.ok) {
            return { status: 'invalid', reason: liveGate.reason };
          }
          const approval = approveChange(liveGate.commitProposal.proposal);
          const result = await this.deps.applyBatch(liveGate.commitProposal.proposal, approval);
          if (result.status === 'applied') {
            commitSucceeded = true;
            appliedResultRevision = result.revision;
            if (isMultiBatchProposal) {
              const curNum = liveGate.commitProposal.summary.batchIndex + 1;
              const totNum = liveGate.commitProposal.summary.totalBatches;
              const remBatches = Math.max(0, totNum - curNum);
              commitOutcomeNotice =
                remBatches > 0
                  ? `Committed reviewed additive import batch ${curNum} of ${totNum} (${liveGate.commitProposal.summary.totalOperations} operations) atomically at library revision ${result.revision}. ${remBatches} pending ${remBatches === 1 ? 'batch remains' : 'batches remain'} — build, back up, and approve the next batch explicitly.`
                  : `Committed final reviewed additive import batch ${curNum} of ${totNum} (${liveGate.commitProposal.summary.totalOperations} operations) atomically at library revision ${result.revision}. All reviewed batches are complete.`;
            } else {
              commitOutcomeNotice = `Committed reviewed additive import batch (${liveGate.commitProposal.summary.totalOperations} operations) atomically at library revision ${result.revision}.`;
            }
          } else if (result.status === 'replay') {
            commitSucceeded = true;
            appliedResultRevision = result.revision;
            commitOutcomeNotice = `Import batch already recorded at library revision ${result.revision} (idempotent replay).`;
          }
          return result;
        },
        loadSnapshot: async () => {
          const fresh = await this.deps.readAuthoritativeSnapshot();
          if (fresh && this.mounted) {
            await this.deps.onSnapshotChanged(fresh);
          }
          return fresh;
        },
        invalidateMatcher: () => {},
        abortActiveAnalysis: () => {},
        setApplying: (applying) => {
          if (this.mounted) {
            this.deps.patchViewState({ applyingImport: applying });
          }
        },
        clearPendingIfBatchMatches: (batchId) => {
          if (!this.mounted) return;
          const liveState = this.deps.getViewState();
          const active = liveState.plannedImport;
          if (!active || active.proposal.payload.batchId !== batchId) return;

          if (!commitSucceeded) {
            // Failed or non-applied terminal outcome: preserve any prior committed batches
            this.proposalGen += 1;
            this.backupGen += 1;
            const prevSlots = liveState.batchPlan ?? [];
            const activeIdx = active.summary.batchIndex;
            const failedSlots =
              prevSlots.length > 0
                ? prevSlots.map((slot, idx) =>
                    idx === activeIdx && slot.status !== 'committed'
                      ? {
                          ...slot,
                          status: 'failed' as const,
                          error: commitOutcomeError ?? 'Batch commit did not complete.',
                        }
                      : slot,
                  )
                : prevSlots;
            this.deps.patchViewState({
              plannedImport: null,
              reviewIntentDigest: null,
              backupProof: null,
              preCommitBackupNotice: null,
              preCommitAckChecked: false,
              ...(prevSlots.length > 0 ? { batchPlan: failedSlots } : {}),
            });
            return;
          }

          const nextCommittedRowIds = Array.from(
            new Set([
              ...(liveState.committedRowIds ?? []),
              ...active.summary.batchRowIds,
            ]),
          );
          const nextCommittedOps =
            (liveState.committedOperationCount ?? 0) + active.summary.totalOperations;
          const nextCommittedBatches = (liveState.committedBatchCount ?? 0) + 1;

          const prevSlots = liveState.batchPlan ?? [];
          const updatedSlots =
            prevSlots.length > 0
              ? prevSlots.map((slot, idx) =>
                  idx === active.summary.batchIndex
                    ? {
                        ...slot,
                        status: 'committed' as const,
                        appliedRevision: appliedResultRevision,
                        committedBatchId: batchId,
                        error: null,
                      }
                    : slot,
                )
              : prevSlots;

          const nextPendingIndex = updatedSlots.findIndex((slot) => slot.status !== 'committed');
          const hasMorePendingBatches = isMultiBatchProposal && nextPendingIndex !== -1;

          if (hasMorePendingBatches) {
            // Sequential multi-batch progression: keep staging session open for remaining uncommitted rows,
            // advance to next pending batch, and require fresh preview + backup + acknowledgment.
            this.reviewGen += 1;
            this.proposalGen += 1;
            this.backupGen += 1;
            this.deps.patchViewState({
              plannedImport: null,
              reviewIntentDigest: null,
              backupProof: null,
              preCommitBackupNotice: null,
              preCommitAckChecked: false,
              planningError: null,
              batchPlan: updatedSlots,
              activeBatchIndex: nextPendingIndex,
              committedRowIds: nextCommittedRowIds,
              committedOperationCount: nextCommittedOps,
              committedBatchCount: nextCommittedBatches,
            });
          } else {
            // Single-batch OR final batch of multi-batch sequence completed: clear staging session
            this.intakeGen += 1;
            this.reviewGen += 1;
            this.proposalGen += 1;
            this.backupGen += 1;
            this.uncommittedClassificationBaseline = null;
            this.deps.patchViewState({
              plannedImport: null,
              reviewIntentDigest: null,
              backupProof: null,
              preCommitBackupNotice: null,
              preCommitAckChecked: false,
              rawStage: null,
              mappingSpec: null,
              rowDecisions: {},
              intakeMode: null,
              formulaFindings: [],
              batchPlan: [],
              activeBatchIndex: 0,
              committedRowIds: [],
              committedOperationCount: 0,
              committedBatchCount: 0,
              multiBatchReReviewRequiredReason: null,
            });
          }
        },
        invalidateStalePendingProposal: (reason) => {
          if (!this.mounted) return;
          const liveState = this.deps.getViewState();
          const prevSlots = liveState.batchPlan ?? [];
          const activeIdx = liveState.activeBatchIndex ?? 0;
          const failedSlots =
            prevSlots.length > 0
              ? prevSlots.map((slot, idx) =>
                  idx === activeIdx && slot.status !== 'committed'
                    ? { ...slot, status: 'failed' as const, error: reason }
                    : slot,
                )
              : prevSlots;
          this.invalidateReviewAndProposal({
            planningError: reason,
            ...(prevSlots.length > 0 ? { batchPlan: failedSlots } : {}),
          });
        },
        attachRetainedRunLink: () => {},
        setStatusNotice: (msg) => {
          if (!this.mounted) return;
          if (commitOutcomeNotice) {
            this.deps.patchViewState({ commitNotice: commitOutcomeNotice });
          } else if (msg) {
            this.deps.patchViewState({ commitNotice: msg });
          }
        },
        setAnalysisError: (msg) => {
          if (!this.mounted) return;
          commitOutcomeError = msg;
          const liveState = this.deps.getViewState();
          const prevSlots = liveState.batchPlan ?? [];
          const activeIdx = liveState.activeBatchIndex ?? 0;
          const failedSlots =
            prevSlots.length > 0
              ? prevSlots.map((slot, idx) =>
                  idx === activeIdx && slot.status !== 'committed'
                    ? { ...slot, status: 'failed' as const, error: msg }
                    : slot,
                )
              : prevSlots;
          this.deps.patchViewState({
            planningError: msg,
            ...(prevSlots.length > 0 ? { batchPlan: failedSlots } : {}),
          });
        },
      });

      if (this.mounted) {
        this.deps.onFreshnessChange?.(this.reconciler.isFreshnessConfirmed());
        if (!commitOutcomeNotice && commitOutcomeError) {
          this.deps.patchViewState({
            plannedImport: null,
            reviewIntentDigest: null,
            backupProof: null,
            preCommitBackupNotice: null,
            preCommitAckChecked: false,
          });
        }
      }
    } finally {
      this.commitInFlightLock = false;
      if (this.mounted && !this.reconciler.isCommitInFlight()) {
        const cur = this.deps.getViewState();
        if (cur.applyingImport) {
          this.deps.patchViewState({ applyingImport: false });
        }
      }
    }
  }

  getApprovedFixtureById(id: string) {
    return APPROVED_SYNTHETIC_IMPORT_FIXTURES.find((f) => f.id === id) ?? null;
  }

  getControlledQualificationPresetById(id: string) {
    return CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS.find((p) => p.id === id) ?? null;
  }
}
