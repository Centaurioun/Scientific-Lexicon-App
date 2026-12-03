import type {
  LocalModelAssetEntry,
  LocalModelManifest,
} from '@/domain/local-model-manifest';

export type LocalModelInstallStatus =
  | 'checking'
  | 'not-installed'
  | 'downloading'
  | 'validating'
  | 'files-installed'
  | 'repair-required'
  | 'cancelled'
  | 'error'
  | 'unsupported-storage'
  | 'metadata-blocked';

export interface LocalModelQuotaEstimate {
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly availableBytes: number | null;
  readonly sufficient: boolean | null;
}

export interface LocalModelInstallState {
  readonly status: LocalModelInstallStatus;
  readonly statusLabel: string;
  readonly manifestAdmitted: boolean;
  readonly blockedReason: string | null;
  readonly storageSupported: boolean;
  readonly storageSupportReason: string | null;
  readonly storageScopeNote: string;
  readonly memoryBoundNote: string;
  readonly crossTabCoordinationNote: string;
  readonly quotaEstimate: LocalModelQuotaEstimate;
  readonly totalBytesRequired: number;
  readonly verifiedBytes: number;
  readonly downloadedBytes: number;
  readonly verifiedFiles: readonly string[];
  readonly missingOrInvalidFiles: readonly string[];
  readonly currentFilePath: string | null;
  readonly lastVerifiedIso: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly installSourceKind: 'browser-cache' | 'none';
  readonly inferenceImplemented: false;
}

export type LocalModelAssetReadResult =
  | {
      readonly ok: true;
      readonly entry: LocalModelAssetEntry;
      readonly bytes: Uint8Array;
      readonly sourceKind: 'browser-cache';
    }
  | {
      readonly ok: false;
      readonly errorCode:
        | 'ARTIFACT_METADATA_BLOCKED'
        | 'INVALID_ASSET_PATH'
        | 'UNLISTED_ASSET_PATH'
        | 'STORAGE_UNSUPPORTED'
        | 'NOT_INSTALLED'
        | 'ASSET_MISSING'
        | 'ASSET_CORRUPT';
      readonly errorMessage: string;
    };

/**
 * Minimal platform asset resolver abstraction (FC04 Part A).
 *
 * Designed so FC-B04 can add a trusted local filesystem/loopback asset source
 * behind this contract, and FC-B05 can serve Transformers.js `customCache` reads
 * directly from this validated resolver without creating a duplicate pipeline.
 */
export interface LocalModelAssetResolver {
  getManifest(): LocalModelManifest;
  getInstallState(): LocalModelInstallState;
  hasValidatedAsset(relativePath: string): Promise<boolean>;
  readValidatedAssetBytes(relativePath: string): Promise<LocalModelAssetReadResult>;
}

export const DEFAULT_LOCAL_MODEL_STORAGE_SCOPE_NOTE =
  'Stored in origin-scoped Browser Cache Storage under TermForge’s dedicated namespace (may be evicted by browser/OS storage pressure; never stored in IndexedDB, canonical lexicon data, or Git).';

export const DEFAULT_LOCAL_MODEL_MEMORY_BOUND_NOTE =
  'Downloads and verifies assets sequentially using one bounded per-file WebCrypto digest buffer (max ~174.0 MB / 174,028,800 bytes for onnx/model_q4.onnx_data).';
