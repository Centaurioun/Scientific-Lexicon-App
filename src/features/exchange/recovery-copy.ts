import type { ApplyResult } from '@/domain/changes';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export interface RecoveryNotice {
  readonly key: UiMessageKey;
  readonly params?: Readonly<Record<string, string | number>>;
}
export function formatRecoveryNotice(t: (key: UiMessageKey) => string, notice: RecoveryNotice): string {
  return t(notice.key).replace(/\{([a-zA-Z]+)\}/g, (match, name: string) =>
    notice.params && Object.prototype.hasOwnProperty.call(notice.params, name) ? String(notice.params[name]) : match);
}
export function recoveryResultNotice(result: Extract<ApplyResult, { reason: string }>): RecoveryNotice {
  // Recognise only known producer reasons. Do not interpolate raw diagnostics.
  switch (result.reason) {
    case 'Current library generation, revision, or verified backup digest changed after the recovery review.':
    case 'The acknowledged current backup no longer matches the live library.':
      return { key: 'recovery.staleProof' };
    case 'Typed confirmation does not match the current recovery loss preview.':
      return { key: 'recovery.confirmMismatch' };
    case 'Target library is not empty (records or metadata already exist). Restore refuses to overwrite an existing library.':
      return { key: 'recovery.nonemptyTarget' };
    case 'The current library is already empty; destructive recovery is unnecessary.':
      return { key: 'recovery.alreadyEmpty' };
    case 'Current library metadata is missing or invalid; recovery refused.':
    case 'Target library metadata is malformed or corrupted; restore refuses to overwrite it.':
      return { key: 'recovery.invalidMetadata' };
    case 'Restore approval digest does not match validated backup digest.':
    case 'Replace approval does not match validated target backup digest.':
    case 'Recovery approval does not match the validated target backup.':
      return { key: 'recovery.approvalMismatch' };
  }
  switch (result.status) {
    case 'stale': return { key: 'recovery.result.stale' };
    case 'conflict': return { key: 'recovery.result.conflict' };
    case 'invalid': return { key: 'recovery.result.invalid' };
    case 'protected': return { key: 'recovery.result.protected' };
    case 'aborted': return { key: 'recovery.result.aborted' };
    case 'unavailable': return { key: 'recovery.result.unavailable' };
  }
}
export function recoveryValidationNotice(error: unknown, kind: 'backup' | 'bundle'): RecoveryNotice {
  const message = error instanceof Error ? error.message : '';
  if (kind === 'backup' && message.startsWith('Backup file is not valid JSON: ')) return { key: 'recovery.invalidJson' };
  if (kind === 'bundle' && message === 'Workspace bundle is not valid JSON.') return { key: 'recovery.bundleInvalidJson' };
  if (message === 'Workspace bundle file is empty.') return { key: 'recovery.bundleEmpty' };
  if (/^Backup v[12] SHA-256 digest mismatch: expected [a-f0-9]{64}, computed [a-f0-9]{64}\.$/.test(message)
    || /^Workspace bundle SHA-256 digest mismatch \(expected [a-f0-9]{12}…, received [a-f0-9]{12}…\)\.$/.test(message)) return { key: 'recovery.digestMismatch' };
  if (message.startsWith('Unsupported backup format: ') || message.startsWith('Unsupported backup version: ')) return { key: 'recovery.unsupportedBackup' };
  if (message.startsWith('Unsupported workspace bundle format/version (')) return { key: 'recovery.unsupportedBundle' };
  if (message === 'Workspace bundle restorePolicy is invalid or attempts to enable unsupported combined cross-store destructive restore.') return { key: 'recovery.bundlePolicy' };
  return { key: kind === 'backup' ? 'recovery.validationFailed' : 'recovery.bundleValidationFailed' };
}
export function recoveryPreparationNotice(error: unknown): RecoveryNotice {
  const message = error instanceof Error ? error.message : '';
  if (message === 'Library changed before the recovery backup was prepared. Review the refreshed state and try again.'
    || message === 'Library changed while preparing the recovery backup. Review the latest state and try again.') return { key: 'recovery.preparationStale' };
  return { key: 'recovery.preparationFailed' };
}
