import { createBackup } from '@/application/exchange';
import type { BackupEnvelope } from '@/domain/backup';
import { digest } from '@/domain/changes';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import {
  serializePhraseEditorialPortableWorkspace,
  type PhraseEditorialPortableEnvelope,
} from '@/domain/phrasebank-portable';
import type { LibrarySnapshot } from '@/domain/schema';

export interface WorkspaceBundleEnvelopeV1 {
  readonly format: 'termforge-workspace-bundle';
  readonly version: 1;
  readonly exportedAt: string;
  readonly coverage: {
    readonly lexiconIncluded: true;
    readonly lexiconDigest: string;
    readonly phrasebankIncluded: boolean;
    readonly phrasebankDigest: string | null;
    readonly excludedSessionOnlyData: readonly [
      'temporary-document-session',
      'ai-review-drafts',
    ];
  };
  readonly restorePolicy: {
    readonly combinedCrossStoreDestructiveRestoreEnabled: false;
    readonly disclosure: string;
  };
  readonly lexiconBackup: BackupEnvelope;
  readonly phrasebankBackup: PhraseEditorialPortableEnvelope | null;
  readonly bundleDigest: string;
}

/**
 * OP07b / F10: Build a versioned workspace archive envelope combining the
 * validated canonical Lexicon backup and (when saved locally) the independent
 * Phrasebank portable snapshot, each retaining its own independent SHA-256
 * digest. Combined cross-store destructive restore remains safely gated.
 */
export async function createWorkspaceBundleEnvelope(params: {
  lexiconSnapshot: LibrarySnapshot;
  phrasebankSnapshot: PhraseEditorialWorkspaceSnapshot | null;
  exportedAt?: string;
}): Promise<WorkspaceBundleEnvelopeV1> {
  const exportedAt = params.exportedAt ?? new Date().toISOString();
  const lexiconBackup = await createBackup(params.lexiconSnapshot);
  const phrasebankSerialized = params.phrasebankSnapshot
    ? await serializePhraseEditorialPortableWorkspace(params.phrasebankSnapshot, exportedAt)
    : null;
  const phrasebankBackup = phrasebankSerialized ? phrasebankSerialized.envelope : null;

  const unsignedPayload = {
    format: 'termforge-workspace-bundle' as const,
    version: 1 as const,
    exportedAt,
    coverage: {
      lexiconIncluded: true as const,
      lexiconDigest: lexiconBackup.digest,
      phrasebankIncluded: phrasebankBackup !== null,
      phrasebankDigest: phrasebankBackup ? phrasebankBackup.digest : null,
      excludedSessionOnlyData: [
        'temporary-document-session',
        'ai-review-drafts',
      ] as const,
    },
    restorePolicy: {
      combinedCrossStoreDestructiveRestoreEnabled: false as const,
      disclosure:
        'Each store retains its independent validated backup digest. Combined cross-store destructive restore remains safely gated until atomic cross-store rollback qualification is completed; restore Lexicon backups in Data Management and reopen Phrasebank portable JSON in Phrasebank.',
    },
    lexiconBackup,
    phrasebankBackup,
  };

  const bundleDigest = await digest(unsignedPayload);
  return {
    ...unsignedPayload,
    bundleDigest,
  };
}

export function serializeWorkspaceBundleEnvelope(
  bundle: WorkspaceBundleEnvelopeV1,
): string {
  return JSON.stringify(bundle, null, 2);
}
