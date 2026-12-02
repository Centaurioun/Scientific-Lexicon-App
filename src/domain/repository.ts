import type {
  AnyBackupEnvelope,
  BackupEnvelopeV1,
  ReplaceLibraryApproval,
  RestoreApproval,
} from './backup';
import type { Approval, ApplyResult, ProposedChange } from './changes';
import type { LibrarySnapshot } from './schema';

export interface LibraryCommitNotification {
  readonly revision: number;
  readonly generation: string;
}

/** Version values are logical Dexie schema versions; native IndexedDB versions are multiplied by ten. */
export type LibraryStorageInspection =
  | { status: 'ready-v2'; version: 2 }
  | { status: 'fresh-empty'; version: 0 | 1 | 2 }
  | {
      status: 'migration-required-v1';
      version: 1;
      v1Backup: BackupEnvelopeV1;
      v1SerializedBytes: number;
      estimatedV2Bytes: number;
      canSafelyMigrate: boolean;
      blockReason: string | null;
    }
  | { status: 'unsupported-future-version'; version: number; reason: string }
  | { status: 'corrupted-or-unavailable'; reason: string };

export interface MigrationConsent {
  readonly expectedV1Digest: string;
  readonly acknowledgedBackupDigest: string;
  readonly consentedAt: string;
}

export interface LibraryRepository {
  snapshot(): Promise<LibrarySnapshot>;
  apply(proposal: ProposedChange, approval: Approval): Promise<ApplyResult>;
}

export interface RecoveryRepository extends LibraryRepository {
  restoreEmpty(backup: AnyBackupEnvelope, approval: RestoreApproval): Promise<ApplyResult>;
  replaceLibrary?(
    backup: AnyBackupEnvelope,
    approval: ReplaceLibraryApproval,
  ): Promise<ApplyResult>;
  resetLibraryToEmpty?(approval: ReplaceLibraryApproval): Promise<ApplyResult>;
  inspectStorageState?(): Promise<LibraryStorageInspection>;
  migrateV1ToV2?(consent: MigrationConsent): Promise<ApplyResult>;
}
