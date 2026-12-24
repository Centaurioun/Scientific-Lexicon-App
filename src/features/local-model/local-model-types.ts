import type {
  LocalModelAssetEntry,
  LocalModelManifest,
} from '@/domain/local-model-manifest';

export type LocalDiskInstallSourceKind =
  | 'configured-local-dir'
  | 'portable-home-local-dir'
  | 'managed-local-dir';

export type LocalModelInstallSourceKind =
  | LocalDiskInstallSourceKind
  | 'browser-cache'
  | 'none';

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

export interface LocalHostActiveSourceSummary {
  readonly kind: LocalDiskInstallSourceKind;
  readonly label: string;
  readonly readOnly: boolean;
  readonly verifiedFiles: readonly string[];
  readonly verifiedBytes: number;
  readonly totalBytesRequired: number;
}

export interface LocalHostManagedSourceSummary {
  readonly exists: boolean;
  readonly complete: boolean;
  readonly verifiedFiles: readonly string[];
  readonly missingOrInvalidFiles: readonly string[];
  readonly verifiedBytes: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export interface LocalHostManagedInstallProgress {
  readonly status:
    | 'idle'
    | 'downloading'
    | 'validating'
    | 'installed'
    | 'repair-required'
    | 'cancelled'
    | 'error';
  readonly currentFilePath: string | null;
  readonly downloadedBytes: number;
  readonly verifiedBytes: number;
  readonly verifiedFiles: readonly string[];
  readonly missingOrInvalidFiles: readonly string[];
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export interface LocalHostBridgeStatus {
  readonly loopbackHostEnabled: boolean;
  readonly activeSource: LocalHostActiveSourceSummary | null;
  readonly managedSource: LocalHostManagedSourceSummary | null;
  readonly managedInstall: LocalHostManagedInstallProgress | null;
}

export type LocalHostAssetFetchResult =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly sourceKind: LocalDiskInstallSourceKind;
    }
  | {
      readonly ok: false;
      readonly errorCode: string;
      readonly errorMessage: string;
    };

export interface LocalHostProgressStreamOptions {
  readonly signal?: AbortSignal;
  readonly onProgress: (progress: LocalHostManagedInstallProgress) => void;
  readonly onError?: (error: Error) => void;
  readonly onClose?: () => void;
}

/**
 * Restricted client bridge communicating ONLY with same-origin 127.0.0.1
 * local-model API routes when explicitly launched in loopback mode.
 */
export interface LocalDirectorySourceBridge {
  isLoopbackContextSupported(): boolean;
  fetchStatus(options?: {
    readonly refresh?: boolean;
    readonly signal?: AbortSignal;
  }): Promise<LocalHostBridgeStatus | null>;
  fetchAssetBytes(
    relativePath: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<LocalHostAssetFetchResult>;
  manageManagedDisk?(
    action: 'install' | 'repair' | 'cancel' | 'clear',
    options?: { readonly confirmClear?: boolean; readonly signal?: AbortSignal },
  ): Promise<LocalHostBridgeStatus | null>;
  subscribeManagedProgress?(
    options: LocalHostProgressStreamOptions,
  ): () => void;
}

export interface LocalModelInstallState {
  readonly status: LocalModelInstallStatus;
  readonly statusLabel: string;
  readonly manifestAdmitted: boolean;
  readonly blockedReason: string | null;
  readonly storageSupported: boolean;
  readonly storageSupportReason: string | null;
  readonly browserCacheSupported: boolean;
  readonly browserCacheSupportReason: string | null;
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
  readonly installSourceKind: LocalModelInstallSourceKind;
  readonly sourceLabel: string;
  readonly sourceReadOnly: boolean;
  readonly sourceGeneration: number;
  readonly loopbackHostEnabled: boolean;
  readonly activeDownloadTarget: 'browser-cache' | 'managed-local-dir' | null;
  readonly managedDiskHasPartialOrInstalled: boolean;
  readonly browserCacheHasPartialOrInstalled: boolean;
  readonly inferenceImplemented: boolean;
}

export type LocalModelAssetReadResult =
  | {
      readonly ok: true;
      readonly entry: LocalModelAssetEntry;
      readonly bytes: Uint8Array;
      readonly sourceKind: 'local-directory' | 'browser-cache';
      readonly localSourceKind?: LocalDiskInstallSourceKind;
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
        | 'ASSET_CORRUPT'
        | 'SOURCE_STALE_OR_CHANGED';
      readonly errorMessage: string;
    };

/**
 * Minimal platform asset resolver abstraction (FC04 Part A & Part B).
 *
 * Serves validated assets sequentially across priority local directories and
 * origin-scoped Browser Cache Storage, consumed by FC-B05 Transformers.js
 * `customCache`/asset loader integration without a duplicate download pipeline.
 */
export interface LocalModelAssetResolver {
  getManifest(): LocalModelManifest;
  getInstallState(): LocalModelInstallState;
  hasValidatedAsset(relativePath: string): Promise<boolean>;
  readValidatedAssetBytes(relativePath: string): Promise<LocalModelAssetReadResult>;
}

export const LOCAL_EMBEDDING_TASK_PROFILES = [
  'retrieval-query',
  'retrieval-document',
  'sts-similarity',
  'clustering',
] as const;

export type LocalEmbeddingTaskProfile =
  (typeof LOCAL_EMBEDDING_TASK_PROFILES)[number];

export type LocalEmbeddingInput =
  | string
  | {
      readonly text: string;
      readonly title?: string | null;
    };

export type LocalInferenceBackend = 'webgpu' | 'wasm' | 'none';

export type LocalModelRuntimeStatus =
  | 'unloaded'
  | 'loading'
  | 'validating'
  | 'ready'
  | 'error'
  | 'cancelled'
  | 'disposed';

export interface LocalEmbeddingBatchMetadata {
  readonly modelId: string;
  readonly repoId: string;
  readonly revision: string;
  readonly quantization: 'q4';
  readonly modality: 'text-only';
  readonly backend: 'webgpu' | 'wasm';
  readonly taskProfile: LocalEmbeddingTaskProfile;
  readonly taskType:
    | 'RETRIEVAL_QUERY'
    | 'RETRIEVAL_DOCUMENT'
    | 'SEMANTIC_SIMILARITY'
    | 'CLUSTERING';
  readonly taskProfileVersion: 'embeddinggemma2-prompts-v1';
  readonly dimension: 768;
  readonly normalization: 'l2-unit-v1';
  readonly executionIsolation: 'main-thread-bounded-async';
  readonly sourceKind: 'local-directory' | 'browser-cache';
  readonly sourceGeneration: number;
  readonly durationMs: number;
  readonly tokenCounts: readonly number[];
  readonly totalPaddedTokensProcessed: number;
}

export interface LocalEmbeddingBatchResult {
  readonly vectors: readonly (readonly number[])[];
  readonly metadata: LocalEmbeddingBatchMetadata;
}

export interface LocalDiagnosticResult {
  readonly ranAtIso: string;
  readonly backend: 'webgpu' | 'wasm';
  readonly shape: readonly [number, number];
  readonly durationMs: number;
  readonly cosineSimilarity: number;
  readonly vectorNorms: readonly [number, number];
  readonly sourceKind: 'local-directory' | 'browser-cache';
  readonly sourceLabel: string;
  readonly reusedLoadedInstance: boolean;
  readonly executionIsolation: 'main-thread-bounded-async';
}

export interface LocalModelRuntimeState {
  readonly status: LocalModelRuntimeStatus;
  readonly statusLabel: string;
  readonly backend: LocalInferenceBackend;
  readonly backendReason: string | null;
  readonly executionIsolation: 'main-thread-bounded-async';
  readonly loadedSourceKind: LocalModelInstallSourceKind;
  readonly loadedSourceGeneration: number | null;
  readonly diagnostic: LocalDiagnosticResult | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export const DEFAULT_LOCAL_MODEL_STORAGE_SCOPE_NOTE =
  'Stored in origin-scoped Browser Cache Storage under TermForge’s dedicated namespace (may be evicted by browser/OS storage pressure; never stored in IndexedDB, canonical lexicon data, or Git).';

export const DEFAULT_LOCAL_MODEL_DISK_SCOPE_NOTE =
  'Served read-only from verified local filesystem assets on 127.0.0.1 loopback mode without copying into Browser Cache Storage. Browser cache clears never modify local disk folders.';

export const DEFAULT_LOCAL_MODEL_MEMORY_BOUND_NOTE =
  'Downloads and verifies assets sequentially using one bounded per-file WebCrypto digest buffer (max ~174.0 MB / 174,028,800 bytes for onnx/model_q4.onnx_data).';
