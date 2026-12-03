import {
  parseReplaceLibraryApproval,
  parseRestoreApproval,
  validateAnyBackup,
  type AnyBackupEnvelope,
  type ReplaceLibraryApproval,
  type RestoreApproval,
} from '@/domain/backup';
import {
  buildChangePreview,
  cloneAndFreezeJson,
  digest,
  parseApproval,
  parseChangePayload,
  type Approval,
  type ApplyResult,
  type ChangePayload,
  type ProposedChange,
} from '@/domain/changes';
import {
  createHomonymOverrideDecisionOp,
  DUPLICATE_POLICY_VERSION,
  evaluateCandidateDuplicatePreflight,
  HOMONYM_OVERRIDE_DOMAIN_SCOPE,
  HOMONYM_OVERRIDE_POLICY_VERSION,
  projectLexiconDuplicateReview,
  verifyBatchDuplicatePolicy,
  type BatchDuplicateVerificationOptions,
  type DuplicateConceptMatch,
  type DuplicateExpressionMatch,
  type DuplicatePreflightResult,
  type DuplicatePreflightStatus,
  type HomonymOverrideIntent,
  type LexiconDuplicateCluster,
  type LexiconDuplicateClusterKind,
  type LexiconDuplicateReviewSummary,
} from '@/domain/duplicate-policy';
import type { LibraryRepository, RecoveryRepository } from '@/domain/repository';
import {
  parseLibrarySnapshot,
  type LibrarySnapshot,
} from '@/domain/schema';

export {
  findExpressions,
  findHomonymSiblings,
  listLibrary,
  lookupExpressions,
  type HomonymSibling,
  type LibraryLanguageFilter,
  type LookupMode,
  type LookupOptions,
} from './library-lookup';

export {
  createHomonymOverrideDecisionOp,
  DUPLICATE_POLICY_VERSION,
  evaluateCandidateDuplicatePreflight,
  HOMONYM_OVERRIDE_DOMAIN_SCOPE,
  HOMONYM_OVERRIDE_POLICY_VERSION,
  projectLexiconDuplicateReview,
  verifyBatchDuplicatePolicy,
  type BatchDuplicateVerificationOptions,
  type DuplicateConceptMatch,
  type DuplicateExpressionMatch,
  type DuplicatePreflightResult,
  type DuplicatePreflightStatus,
  type HomonymOverrideIntent,
  type LexiconDuplicateCluster,
  type LexiconDuplicateClusterKind,
  type LexiconDuplicateReviewSummary,
};

export async function proposeChange(
  snapshot: LibrarySnapshot,
  payload: ChangePayload,
  options: BatchDuplicateVerificationOptions = {},
): Promise<ProposedChange> {
  const validSnapshot = parseLibrarySnapshot(snapshot);
  const validPayload = parseChangePayload(payload);
  if (validPayload.libraryGeneration !== validSnapshot.libraryGeneration) {
    throw new Error(
      `Proposal libraryGeneration "${validPayload.libraryGeneration}" does not match snapshot generation "${validSnapshot.libraryGeneration}".`,
    );
  }
  const dupCheck = verifyBatchDuplicatePolicy(validSnapshot, validPayload, options);
  if (!dupCheck.ok) {
    throw new Error(dupCheck.reason);
  }
  const frozenPayload = cloneAndFreezeJson(validPayload);
  const payloadDigest = await digest(frozenPayload);
  const preview = Object.freeze(buildChangePreview(validSnapshot, frozenPayload));

  return Object.freeze({
    payload: frozenPayload,
    digest: payloadDigest,
    preview,
  });
}

export function approveChange(proposal: ProposedChange): Approval {
  if (!proposal || typeof proposal !== 'object') {
    throw new Error('Proposal is required for explicit user approval.');
  }
  const validPayload = parseChangePayload(proposal.payload);
  return Object.freeze({
    batchId: validPayload.batchId,
    libraryGeneration: validPayload.libraryGeneration,
    digest: proposal.digest,
    actor: 'local-user' as const,
    approvedAt: new Date().toISOString(),
  });
}

export async function applyChange(
  repo: LibraryRepository,
  proposal: ProposedChange,
  approval: Approval,
): Promise<ApplyResult> {
  let validPayload: ChangePayload;
  let validApproval: Approval;
  try {
    validPayload = parseChangePayload(proposal?.payload);
    validApproval = parseApproval(approval);
  } catch (error) {
    return {
      status: 'invalid',
      reason: error instanceof Error ? error.message : 'Invalid proposal or approval shape.',
    };
  }

  let recomputedDigest: string;
  try {
    recomputedDigest = await digest(validPayload);
  } catch (error) {
    return {
      status: 'invalid',
      reason: error instanceof Error ? error.message : 'Failed to digest proposal payload.',
    };
  }

  if (recomputedDigest !== proposal.digest) {
    return {
      status: 'invalid',
      reason: 'Proposal payload digest mismatch; payload appears modified after preview.',
    };
  }

  if (validApproval.batchId !== validPayload.batchId) {
    return {
      status: 'invalid',
      reason: `Approval batchId "${validApproval.batchId}" does not match payload batchId "${validPayload.batchId}".`,
    };
  }

  if (validApproval.libraryGeneration !== validPayload.libraryGeneration) {
    return {
      status: 'invalid',
      reason: `Approval libraryGeneration "${validApproval.libraryGeneration}" does not match payload libraryGeneration "${validPayload.libraryGeneration}".`,
    };
  }

  if (validApproval.digest !== recomputedDigest) {
    return {
      status: 'invalid',
      reason: 'Approval digest does not match canonical proposal digest.',
    };
  }

  const frozenProposal: ProposedChange = Object.freeze({
    payload: cloneAndFreezeJson(validPayload),
    digest: recomputedDigest,
    preview: Object.freeze([...proposal.preview]),
  });

  return repo.apply(frozenProposal, validApproval);
}

export function approveRestore(backup: AnyBackupEnvelope): RestoreApproval {
  if (!backup || typeof backup !== 'object' || typeof backup.digest !== 'string') {
    throw new Error('Validated BackupEnvelope is required before approving restore.');
  }
  return Object.freeze({
    digest: backup.digest,
    actor: 'local-user' as const,
    approvedAt: new Date().toISOString(),
  });
}

export async function restoreEmptyLibrary(
  repo: RecoveryRepository,
  backup: AnyBackupEnvelope,
  approval: RestoreApproval,
): Promise<ApplyResult> {
  let validatedBackup: AnyBackupEnvelope;
  let validApproval: RestoreApproval;
  try {
    validatedBackup = await validateAnyBackup(backup);
    validApproval = parseRestoreApproval(approval);
  } catch (error) {
    return {
      status: 'invalid',
      reason: error instanceof Error ? error.message : 'Invalid backup envelope or restore approval.',
    };
  }

  if (validApproval.digest !== validatedBackup.digest) {
    return {
      status: 'invalid',
      reason: 'Restore approval digest does not match validated backup digest.',
    };
  }

  return repo.restoreEmpty(validatedBackup, validApproval);
}

export function approveReplaceLibrary(params: {
  targetBackup: AnyBackupEnvelope | null;
  targetKind: 'restore-backup' | 'reset-empty';
  currentLibraryGeneration: string;
  currentLibraryRevision: number;
  currentBackupDigest: string;
  acknowledgedCurrentBackupDownload: true;
  typedConfirmation: string;
}): ReplaceLibraryApproval {
  if (params.targetKind === 'restore-backup' && !params.targetBackup) {
    throw new Error('Validated target backup is required for restore-backup replacement.');
  }
  return Object.freeze(
    parseReplaceLibraryApproval({
      targetBackupDigest: params.targetBackup ? params.targetBackup.digest : null,
      targetKind: params.targetKind,
      currentLibraryGeneration: params.currentLibraryGeneration,
      currentLibraryRevision: params.currentLibraryRevision,
      currentBackupDigest: params.currentBackupDigest,
      acknowledgedCurrentBackupDownload: params.acknowledgedCurrentBackupDownload,
      typedConfirmation: params.typedConfirmation,
      actor: 'local-user',
      approvedAt: new Date().toISOString(),
    }),
  );
}

export async function replaceNonEmptyLibrary(
  repo: RecoveryRepository,
  backup: AnyBackupEnvelope,
  approval: ReplaceLibraryApproval,
): Promise<ApplyResult> {
  if (!repo.replaceLibrary) {
    return { status: 'unavailable', reason: 'Repository does not support guarded non-empty replacement.' };
  }
  let validatedBackup: AnyBackupEnvelope;
  let validApproval: ReplaceLibraryApproval;
  try {
    validatedBackup = await validateAnyBackup(backup);
    validApproval = parseReplaceLibraryApproval(approval);
  } catch (error) {
    return {
      status: 'invalid',
      reason: error instanceof Error ? error.message : 'Invalid backup or replace approval.',
    };
  }

  if (validApproval.targetKind !== 'restore-backup' || validApproval.targetBackupDigest !== validatedBackup.digest) {
    return {
      status: 'invalid',
      reason: 'Replace approval does not match validated target backup digest.',
    };
  }

  return repo.replaceLibrary(validatedBackup, validApproval);
}

export async function resetLibraryToEmpty(
  repo: RecoveryRepository,
  approval: ReplaceLibraryApproval,
): Promise<ApplyResult> {
  if (!repo.resetLibraryToEmpty) {
    return { status: 'unavailable', reason: 'Repository does not support guarded empty reset.' };
  }
  let validApproval: ReplaceLibraryApproval;
  try {
    validApproval = parseReplaceLibraryApproval(approval);
  } catch (error) {
    return {
      status: 'invalid',
      reason: error instanceof Error ? error.message : 'Invalid reset approval.',
    };
  }
  if (validApproval.targetKind !== 'reset-empty' || validApproval.targetBackupDigest !== null) {
    return {
      status: 'invalid',
      reason: 'Reset approval must specify targetKind "reset-empty" with targetBackupDigest === null.',
    };
  }
  return repo.resetLibraryToEmpty(validApproval);
}
