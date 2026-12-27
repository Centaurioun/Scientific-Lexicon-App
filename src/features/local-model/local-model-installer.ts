import {
  PINNED_EMBEDDING_GEMMA2_MANIFEST,
  formatBytesCompact,
  normalizeAndValidateRelativeAssetPath,
  resolvePinnedAssetUrl,
  validateLocalModelManifest,
  verifyAssetBytesAgainstEntry,
  type LocalModelAssetEntry,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  checkBrowserStorageSupport,
  clearTermforgeModelCacheNamespace,
  deleteInstallMarkerFromCache,
  describeCrossTabCoordination,
  inspectModelCacheInventory,
  readStorageQuotaEstimate,
  readValidatedAssetFromCache,
  resolveRuntimeBrowserCacheEnv,
  runWithOptionalCrossTabLock,
  writeInstallMarkerToCache,
  writeVerifiedAssetToCache,
  type BrowserModelCacheEnv,
  type CacheInspectionReport,
} from './browser-model-cache';
import { createFetchLocalHostBridge } from './local-host-bridge';
import {
  DEFAULT_LOCAL_MODEL_DISK_SCOPE_NOTE,
  DEFAULT_LOCAL_MODEL_MEMORY_BOUND_NOTE,
  DEFAULT_LOCAL_MODEL_STORAGE_SCOPE_NOTE,
  type LocalDirectorySourceBridge,
  type LocalHostBridgeStatus,
  type LocalModelAssetReadResult,
  type LocalModelAssetResolver,
  type LocalModelInstallSourceKind,
  type LocalModelInstallState,
  type LocalModelInstallStatus,
  type LocalModelQuotaEstimate,
} from './local-model-types';

export const DEFAULT_ASSET_FETCH_TIMEOUT_MS = 120_000 as const;
export const MANAGED_INSTALL_POLL_BASE_MS = 350 as const;
export const MANAGED_INSTALL_POLL_MAX_MS = 2_000 as const;

export type LocalModelFetchFn = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface LocalModelInstallerOptions {
  readonly manifest?: LocalModelManifest;
  readonly cacheEnv?: BrowserModelCacheEnv;
  readonly fetchFn?: LocalModelFetchFn;
  readonly localHostBridge?: LocalDirectorySourceBridge | null;
  readonly perFileTimeoutMs?: number;
  readonly verifyGitBlobSha1OnDownload?: boolean;
}

class LocalModelDownloadError extends Error {
  constructor(
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = 'LocalModelDownloadError';
  }
}

export function describeInstallStatusLabel(
  status: LocalModelInstallStatus,
  sourceKind: LocalModelInstallSourceKind = 'none',
): string {
  switch (status) {
    case 'checking':
      return 'Checking local sources & cache…';
    case 'not-installed':
      return 'Not installed';
    case 'downloading':
      return 'Downloading…';
    case 'validating':
      return 'Verifying integrity…';
    case 'files-installed':
      if (
        sourceKind === 'configured-local-dir' ||
        sourceKind === 'portable-home-local-dir' ||
        sourceKind === 'managed-local-dir'
      ) {
        return 'Files installed';
      }
      return 'Files installed';
    case 'repair-required':
      return 'Repair required';
    case 'cancelled':
      return 'Cancelled';
    case 'error':
      return 'Install failed';
    case 'unsupported-storage':
      return 'Storage unsupported';
    case 'metadata-blocked':
      return 'Manifest blocked';
  }
}

function buildBaseState(
  manifest: LocalModelManifest,
  env: BrowserModelCacheEnv,
  sourceGeneration: number,
  loopbackHostEnabled: boolean,
): LocalModelInstallState {
  const manifestCheck = validateLocalModelManifest(manifest);
  const support = checkBrowserStorageSupport(env);
  const coordination = describeCrossTabCoordination(env);

  let status: LocalModelInstallStatus = 'not-installed';
  if (!manifestCheck.valid) {
    status = 'metadata-blocked';
  } else if (!support.supported && !loopbackHostEnabled) {
    status = 'unsupported-storage';
  }

  return {
    status,
    statusLabel: describeInstallStatusLabel(status),
    manifestAdmitted: manifestCheck.valid,
    blockedReason: manifestCheck.valid
      ? null
      : (manifestCheck.errorMessage ?? 'ARTIFACT_METADATA_BLOCKED'),
    storageSupported: support.supported || loopbackHostEnabled,
    storageSupportReason: support.supported ? null : support.reason,
    browserCacheSupported: support.supported,
    browserCacheSupportReason: support.reason,
    storageScopeNote: DEFAULT_LOCAL_MODEL_STORAGE_SCOPE_NOTE,
    memoryBoundNote: DEFAULT_LOCAL_MODEL_MEMORY_BOUND_NOTE,
    crossTabCoordinationNote: coordination.note,
    quotaEstimate: {
      usageBytes: null,
      quotaBytes: null,
      availableBytes: null,
      sufficient: null,
    },
    totalBytesRequired: manifest.totalRequiredBytes,
    verifiedBytes: 0,
    downloadedBytes: 0,
    verifiedFiles: [],
    missingOrInvalidFiles: manifest.assets.map((a) => a.path),
    currentFilePath: null,
    lastVerifiedIso: null,
    errorCode: manifestCheck.valid
      ? support.supported || loopbackHostEnabled
        ? null
        : 'STORAGE_UNSUPPORTED'
      : 'ARTIFACT_METADATA_BLOCKED',
    errorMessage: manifestCheck.valid
      ? support.supported || loopbackHostEnabled
        ? null
        : support.reason
      : (manifestCheck.errorMessage ?? null),
    installSourceKind: 'none',
    sourceLabel: 'Not installed',
    sourceReadOnly: false,
    sourceGeneration,
    loopbackHostEnabled,
    activeDownloadTarget: null,
    managedDiskHasPartialOrInstalled: false,
    browserCacheHasPartialOrInstalled: false,
    inferenceImplemented: true,
  };
}

function createCombinedSignal(
  parentSignal: AbortSignal,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void; wasTimedOut: () => boolean } {
  const inner = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    inner.abort(parentSignal.reason ?? 'ABORTED');
  };

  if (parentSignal.aborted) {
    inner.abort(parentSignal.reason ?? 'ABORTED');
  } else {
    parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    inner.abort('TIMEOUT');
  }, timeoutMs);

  return {
    signal: inner.signal,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    },
  };
}

/**
 * Shared app-scoped local model installation controller (FC-B03 & FC-B04).
 *
 * Priority in trusted loopback mode:
 *   1. Verified local directory (`TERMFORGE_LOCAL_MODEL_DIR` -> `~/embeddinggemma-2-onnx` -> app-owned disk dir)
 *   2. Origin-scoped Browser Cache Storage
 * Hosted mode preserves zero localhost/filesystem probing and zero startup external fetches.
 */
export class LocalModelInstallationController implements LocalModelAssetResolver {
  private readonly manifest: LocalModelManifest;
  private readonly overrideEnv?: BrowserModelCacheEnv;
  private readonly fetchFn?: LocalModelFetchFn;
  private readonly localHostBridge: LocalDirectorySourceBridge | null;
  private readonly perFileTimeoutMs: number;
  private readonly verifyGitBlobSha1OnDownload: boolean;

  private state: LocalModelInstallState;
  private readonly listeners = new Set<(state: LocalModelInstallState) => void>();
  private operationToken = 0;
  private sourceGeneration = 0;
  private activeAbortController: AbortController | null = null;
  private activeOperation: Promise<LocalModelInstallState> | null = null;
  private lastHostStatus: LocalHostBridgeStatus | null = null;
  private managedPollTimer: ReturnType<typeof setTimeout> | null = null;
  private managedPollInFlight: Promise<LocalModelInstallState> | null = null;
  private managedPollUnchangedCount = 0;
  private visibilityChangeHandler: (() => void) | null = null;

  constructor(options?: LocalModelInstallerOptions) {
    this.manifest = options?.manifest ?? PINNED_EMBEDDING_GEMMA2_MANIFEST;
    this.overrideEnv = options?.cacheEnv;
    this.fetchFn = options?.fetchFn;
    this.localHostBridge =
      options?.localHostBridge === undefined
        ? createFetchLocalHostBridge()
        : options.localHostBridge;
    this.perFileTimeoutMs =
      options?.perFileTimeoutMs ?? DEFAULT_ASSET_FETCH_TIMEOUT_MS;
    this.verifyGitBlobSha1OnDownload =
      options?.verifyGitBlobSha1OnDownload ?? true;
    this.state = buildBaseState(
      this.manifest,
      resolveRuntimeBrowserCacheEnv(this.overrideEnv),
      this.sourceGeneration,
      false,
    );
  }

  private getEnv(): BrowserModelCacheEnv {
    return resolveRuntimeBrowserCacheEnv(this.overrideEnv);
  }

  private getFetchFn(): LocalModelFetchFn {
    if (this.fetchFn) return this.fetchFn;
    if (typeof globalThis.fetch === 'function') {
      return (input, init) => globalThis.fetch(input, init);
    }
    throw new LocalModelDownloadError(
      'FETCH_UNAVAILABLE',
      'Browser fetch API is unavailable in this environment.',
    );
  }

  private setState(next: LocalModelInstallState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  private isDocumentHidden(): boolean {
    return (
      typeof document !== 'undefined' && document.visibilityState === 'hidden'
    );
  }

  private ensureVisibilityListener(): void {
    if (
      this.visibilityChangeHandler !== null ||
      typeof document === 'undefined' ||
      typeof document.addEventListener !== 'function'
    ) {
      return;
    }
    const handler = () => {
      if (this.state.activeDownloadTarget !== 'managed-local-dir') {
        this.clearManagedPollTimer();
        return;
      }
      if (this.isDocumentHidden()) {
        if (this.managedPollTimer !== null) {
          clearTimeout(this.managedPollTimer);
          this.managedPollTimer = null;
        }
        return;
      }
      this.managedPollUnchangedCount = 0;
      if (this.managedPollTimer !== null) {
        clearTimeout(this.managedPollTimer);
        this.managedPollTimer = null;
      }
      void this.pollManagedDiskProgress();
    };
    this.visibilityChangeHandler = handler;
    document.addEventListener('visibilitychange', handler);
  }

  private removeVisibilityListener(): void {
    if (
      this.visibilityChangeHandler !== null &&
      typeof document !== 'undefined' &&
      typeof document.removeEventListener === 'function'
    ) {
      document.removeEventListener(
        'visibilitychange',
        this.visibilityChangeHandler,
      );
    }
    this.visibilityChangeHandler = null;
  }

  private clearManagedPollTimer(): void {
    if (this.managedPollTimer !== null) {
      clearTimeout(this.managedPollTimer);
      this.managedPollTimer = null;
    }
    this.managedPollUnchangedCount = 0;
    this.removeVisibilityListener();
  }

  dispose(): void {
    this.clearManagedPollTimer();
  }

  subscribe(listener: (state: LocalModelInstallState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getManifest(): LocalModelManifest {
    return this.manifest;
  }

  getInstallState(): LocalModelInstallState {
    return this.state;
  }

  async hasValidatedAsset(relativePath: string): Promise<boolean> {
    const res = await this.readValidatedAssetBytes(relativePath);
    return res.ok;
  }

  /**
   * Reads and verifies an asset from the highest-priority valid source:
   * verified local directory via loopback bridge first, else validated Browser Cache Storage.
   * Rejects stale reads if sourceGeneration or installSourceKind changes mid-read.
   */
  async readValidatedAssetBytes(
    relativePath: string,
  ): Promise<LocalModelAssetReadResult> {
    const manifestCheck = validateLocalModelManifest(this.manifest);
    if (!manifestCheck.valid) {
      return {
        ok: false,
        errorCode: 'ARTIFACT_METADATA_BLOCKED',
        errorMessage:
          manifestCheck.errorMessage ?? 'Local model manifest is not admitted.',
      };
    }

    const pathCheck = normalizeAndValidateRelativeAssetPath(relativePath);
    if (!pathCheck.ok) {
      return {
        ok: false,
        errorCode: 'INVALID_ASSET_PATH',
        errorMessage: pathCheck.error,
      };
    }

    const entry = this.manifest.assets.find(
      (item) => item.path === pathCheck.relativePath,
    );
    if (!entry) {
      return {
        ok: false,
        errorCode: 'UNLISTED_ASSET_PATH',
        errorMessage: `Asset "${pathCheck.relativePath}" is not in the pinned manifest allowlist.`,
      };
    }

    const genAtStart = this.sourceGeneration;
    const currentKind = this.state.installSourceKind;

    if (
      (currentKind === 'configured-local-dir' ||
        currentKind === 'portable-home-local-dir' ||
        currentKind === 'managed-local-dir') &&
      this.localHostBridge?.isLoopbackContextSupported()
    ) {
      const hostRes = await this.localHostBridge.fetchAssetBytes(entry.path);
      if (genAtStart !== this.sourceGeneration) {
        return {
          ok: false,
          errorCode: 'SOURCE_STALE_OR_CHANGED',
          errorMessage: 'Local model source changed while reading asset.',
        };
      }
      if (!hostRes.ok) {
        // Disk source disappeared or changed -> invalidate status without auto-downloading
        void this.initializeCheck({ refreshLocal: true });
        return {
          ok: false,
          errorCode:
            hostRes.errorCode === 'ASSET_MISSING' ? 'ASSET_MISSING' : 'ASSET_CORRUPT',
          errorMessage: hostRes.errorMessage,
        };
      }

      const env = this.getEnv();
      const verification = await verifyAssetBytesAgainstEntry(entry, hostRes.bytes, {
        subtle: env.subtle ?? undefined,
        verifyGitBlobSha1: false,
      });
      if (genAtStart !== this.sourceGeneration) {
        return {
          ok: false,
          errorCode: 'SOURCE_STALE_OR_CHANGED',
          errorMessage: 'Local model source changed during asset verification.',
        };
      }
      if (!verification.ok) {
        void this.initializeCheck({ refreshLocal: true });
        return {
          ok: false,
          errorCode: 'ASSET_CORRUPT',
          errorMessage:
            verification.errorMessage ??
            `Client integrity verification failed for local asset "${entry.path}".`,
        };
      }

      return {
        ok: true,
        entry,
        bytes: hostRes.bytes,
        sourceKind: 'local-directory',
        localSourceKind: hostRes.sourceKind,
      };
    }

    const cacheRes = await readValidatedAssetFromCache(
      this.manifest,
      entry.path,
      this.getEnv(),
    );
    if (genAtStart !== this.sourceGeneration) {
      return {
        ok: false,
        errorCode: 'SOURCE_STALE_OR_CHANGED',
        errorMessage: 'Model source changed while reading cached asset.',
      };
    }
    return cacheRes;
  }

  private mapCombinedStatusToState(params: {
    readonly cacheInspection: CacheInspectionReport;
    readonly quota: LocalModelQuotaEstimate;
    readonly hostStatus: LocalHostBridgeStatus | null;
    readonly env: BrowserModelCacheEnv;
    readonly errorOverride?: { code: string; message: string };
  }): LocalModelInstallState {
    const { cacheInspection, quota, hostStatus, env, errorOverride } = params;
    const loopbackEnabled = Boolean(hostStatus?.loopbackHostEnabled);
    const base = buildBaseState(
      this.manifest,
      env,
      this.sourceGeneration,
      loopbackEnabled,
    );

    if (!base.manifestAdmitted) {
      return base;
    }

    const browserCacheHasPartialOrInstalled =
      cacheInspection.verifiedFiles.length > 0 || cacheInspection.complete;
    const managedDiskHasPartialOrInstalled = Boolean(
      hostStatus?.managedSource?.exists &&
        (hostStatus.managedSource.verifiedFiles.length > 0 ||
          hostStatus.managedSource.complete),
    );

    // 1. Highest priority: Complete verified local directory (configured -> ~/embeddinggemma-2-onnx -> app-owned)
    if (loopbackEnabled && hostStatus?.activeSource) {
      const active = hostStatus.activeSource;
      return {
        ...base,
        status: 'files-installed',
        statusLabel: describeInstallStatusLabel('files-installed', active.kind),
        storageSupported: true,
        storageScopeNote: DEFAULT_LOCAL_MODEL_DISK_SCOPE_NOTE,
        quotaEstimate: quota,
        verifiedBytes: active.verifiedBytes,
        downloadedBytes: active.verifiedBytes,
        verifiedFiles: active.verifiedFiles,
        missingOrInvalidFiles: [],
        currentFilePath: null,
        lastVerifiedIso: env.nowIso?.() ?? new Date().toISOString(),
        errorCode: null,
        errorMessage: null,
        installSourceKind: active.kind,
        sourceLabel: active.label,
        sourceReadOnly: active.readOnly,
        loopbackHostEnabled: true,
        activeDownloadTarget: null,
        managedDiskHasPartialOrInstalled,
        browserCacheHasPartialOrInstalled,
        inferenceImplemented: true,
      };
    }

    // 2. Active managed disk install/validation progress on loopback host
    if (
      loopbackEnabled &&
      hostStatus?.managedInstall &&
      (hostStatus.managedInstall.status === 'downloading' ||
        hostStatus.managedInstall.status === 'validating')
    ) {
      const mi = hostStatus.managedInstall;
      const st: LocalModelInstallStatus =
        mi.status === 'validating' ? 'validating' : 'downloading';
      return {
        ...base,
        status: st,
        statusLabel: describeInstallStatusLabel(st),
        storageSupported: true,
        storageScopeNote: DEFAULT_LOCAL_MODEL_DISK_SCOPE_NOTE,
        quotaEstimate: quota,
        verifiedBytes: mi.verifiedBytes,
        downloadedBytes: mi.downloadedBytes,
        verifiedFiles: mi.verifiedFiles,
        missingOrInvalidFiles: mi.missingOrInvalidFiles,
        currentFilePath: mi.currentFilePath,
        lastVerifiedIso: null,
        errorCode: null,
        errorMessage: null,
        installSourceKind: 'none',
        sourceLabel: 'Managed local installation (TermForge app cache)',
        sourceReadOnly: false,
        loopbackHostEnabled: true,
        activeDownloadTarget: 'managed-local-dir',
        managedDiskHasPartialOrInstalled: true,
        browserCacheHasPartialOrInstalled,
        inferenceImplemented: true,
      };
    }

    // 3. Fallback to verified complete Browser Cache Storage
    if (cacheInspection.complete) {
      return {
        ...base,
        status: 'files-installed',
        statusLabel: describeInstallStatusLabel('files-installed', 'browser-cache'),
        quotaEstimate: quota,
        verifiedBytes: cacheInspection.verifiedBytes,
        downloadedBytes: cacheInspection.verifiedBytes,
        verifiedFiles: cacheInspection.verifiedFiles,
        missingOrInvalidFiles: [],
        currentFilePath: null,
        lastVerifiedIso:
          cacheInspection.markerCompletedAtIso ??
          env.nowIso?.() ??
          new Date().toISOString(),
        errorCode: null,
        errorMessage: null,
        installSourceKind: 'browser-cache',
        sourceLabel: 'Browser cache (origin-scoped)',
        sourceReadOnly: false,
        loopbackHostEnabled: loopbackEnabled,
        activeDownloadTarget: null,
        managedDiskHasPartialOrInstalled,
        browserCacheHasPartialOrInstalled: true,
        inferenceImplemented: true,
      };
    }

    // 4. Error / repair-required / unsupported / not-installed
    if (errorOverride) {
      return {
        ...base,
        status: 'error',
        statusLabel: describeInstallStatusLabel('error'),
        quotaEstimate: quota,
        verifiedBytes: cacheInspection.verifiedBytes,
        downloadedBytes: cacheInspection.verifiedBytes,
        verifiedFiles: cacheInspection.verifiedFiles,
        missingOrInvalidFiles: cacheInspection.missingOrInvalidFiles,
        errorCode: errorOverride.code,
        errorMessage: errorOverride.message,
        loopbackHostEnabled: loopbackEnabled,
        managedDiskHasPartialOrInstalled,
        browserCacheHasPartialOrInstalled,
      };
    }

    if (
      loopbackEnabled &&
      hostStatus?.managedInstall?.status === 'error' &&
      hostStatus.managedInstall.errorMessage
    ) {
      return {
        ...base,
        status: 'error',
        statusLabel: describeInstallStatusLabel('error'),
        quotaEstimate: quota,
        verifiedBytes: hostStatus.managedInstall.verifiedBytes,
        downloadedBytes: hostStatus.managedInstall.downloadedBytes,
        verifiedFiles: hostStatus.managedInstall.verifiedFiles,
        missingOrInvalidFiles: hostStatus.managedInstall.missingOrInvalidFiles,
        errorCode: hostStatus.managedInstall.errorCode,
        errorMessage: hostStatus.managedInstall.errorMessage,
        loopbackHostEnabled: true,
        managedDiskHasPartialOrInstalled,
        browserCacheHasPartialOrInstalled,
      };
    }

    if (
      loopbackEnabled &&
      hostStatus?.managedSource &&
      hostStatus.managedSource.verifiedFiles.length > 0 &&
      !hostStatus.managedSource.complete
    ) {
      return {
        ...base,
        status: 'repair-required',
        statusLabel: describeInstallStatusLabel('repair-required'),
        storageSupported: true,
        quotaEstimate: quota,
        verifiedBytes: hostStatus.managedSource.verifiedBytes,
        downloadedBytes: hostStatus.managedSource.verifiedBytes,
        verifiedFiles: hostStatus.managedSource.verifiedFiles,
        missingOrInvalidFiles: hostStatus.managedSource.missingOrInvalidFiles,
        installSourceKind: 'managed-local-dir',
        sourceLabel: 'Managed local installation (partial · repair required)',
        sourceReadOnly: false,
        loopbackHostEnabled: true,
        managedDiskHasPartialOrInstalled: true,
        browserCacheHasPartialOrInstalled,
      };
    }

    if (cacheInspection.repairRequired) {
      return {
        ...base,
        status: 'repair-required',
        statusLabel: describeInstallStatusLabel('repair-required'),
        quotaEstimate: quota,
        verifiedBytes: cacheInspection.verifiedBytes,
        downloadedBytes: cacheInspection.verifiedBytes,
        verifiedFiles: cacheInspection.verifiedFiles,
        missingOrInvalidFiles: cacheInspection.missingOrInvalidFiles,
        installSourceKind: 'none',
        sourceLabel: 'Browser cache (partial · repair required)',
        loopbackHostEnabled: loopbackEnabled,
        managedDiskHasPartialOrInstalled,
        browserCacheHasPartialOrInstalled,
      };
    }

    if (!cacheInspection.storageSupported && !loopbackEnabled) {
      return {
        ...base,
        status: 'unsupported-storage',
        statusLabel: describeInstallStatusLabel('unsupported-storage'),
        storageSupported: false,
        storageSupportReason: cacheInspection.storageSupportReason,
        quotaEstimate: quota,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: cacheInspection.storageSupportReason,
      };
    }

    return {
      ...base,
      status: 'not-installed',
      statusLabel: describeInstallStatusLabel('not-installed'),
      quotaEstimate: quota,
      loopbackHostEnabled: loopbackEnabled,
      managedDiskHasPartialOrInstalled,
      browserCacheHasPartialOrInstalled,
    };
  }

  /**
   * Inspects trusted local directories (only in loopback mode) and Browser Cache Storage
   * with zero external network calls.
   */
  async initializeCheck(options?: {
    readonly refreshLocal?: boolean;
  }): Promise<LocalModelInstallState> {
    if (this.activeOperation) {
      return this.state;
    }

    const env = this.getEnv();
    const manifestCheck = validateLocalModelManifest(this.manifest);
    if (!manifestCheck.valid) {
      const blocked = buildBaseState(
        this.manifest,
        env,
        ++this.sourceGeneration,
        false,
      );
      this.setState(blocked);
      return blocked;
    }

    if (this.managedPollTimer !== null) {
      clearTimeout(this.managedPollTimer);
      this.managedPollTimer = null;
    }
    const tokenAtStart = this.operationToken;
    const genAtStart = ++this.sourceGeneration;
    this.setState({
      ...this.state,
      status: 'checking',
      statusLabel: describeInstallStatusLabel('checking'),
      sourceGeneration: genAtStart,
      errorCode: null,
      errorMessage: null,
    });

    let hostStatus: LocalHostBridgeStatus | null = null;
    if (this.localHostBridge?.isLoopbackContextSupported()) {
      hostStatus = await this.localHostBridge.fetchStatus({
        refresh: options?.refreshLocal,
      });
      if (
        tokenAtStart !== this.operationToken ||
        genAtStart !== this.sourceGeneration ||
        this.activeOperation
      ) {
        return this.state;
      }
    }
    this.lastHostStatus = hostStatus;

    const cacheInspection = await inspectModelCacheInventory(this.manifest, env);
    if (
      tokenAtStart !== this.operationToken ||
      genAtStart !== this.sourceGeneration ||
      this.activeOperation
    ) {
      return this.state;
    }

    const remainingBytes = Math.max(
      0,
      this.manifest.totalRequiredBytes - cacheInspection.verifiedBytes,
    );
    const quota = await readStorageQuotaEstimate(env, remainingBytes);
    if (
      tokenAtStart !== this.operationToken ||
      genAtStart !== this.sourceGeneration ||
      this.activeOperation
    ) {
      return this.state;
    }

    const next = this.mapCombinedStatusToState({
      cacheInspection,
      quota,
      hostStatus,
      env,
    });
    this.setState(next);

    if (next.activeDownloadTarget === 'managed-local-dir') {
      this.managedPollUnchangedCount = 0;
      this.scheduleManagedInstallPoll();
    } else {
      this.clearManagedPollTimer();
    }

    return next;
  }

  async pollManagedDiskProgress(): Promise<LocalModelInstallState> {
    if (this.activeOperation) {
      return this.state;
    }
    if (this.state.activeDownloadTarget !== 'managed-local-dir') {
      this.clearManagedPollTimer();
      return this.state;
    }
    if (!this.localHostBridge?.isLoopbackContextSupported()) {
      this.clearManagedPollTimer();
      return this.state;
    }
    if (this.isDocumentHidden()) {
      this.ensureVisibilityListener();
      if (this.managedPollTimer !== null) {
        clearTimeout(this.managedPollTimer);
        this.managedPollTimer = null;
      }
      return this.state;
    }
    if (this.managedPollInFlight) {
      return this.managedPollInFlight;
    }

    const tokenAtStart = this.operationToken;
    const genAtStart = this.sourceGeneration;

    const runPoll = (async (): Promise<LocalModelInstallState> => {
      const hostStatus = await this.localHostBridge!.fetchStatus();
      if (
        tokenAtStart !== this.operationToken ||
        genAtStart !== this.sourceGeneration ||
        this.activeOperation ||
        this.state.activeDownloadTarget !== 'managed-local-dir'
      ) {
        return this.state;
      }

      if (!hostStatus) {
        this.managedPollUnchangedCount += 1;
        this.scheduleManagedInstallPoll();
        return this.state;
      }

      this.lastHostStatus = hostStatus;
      const mi = hostStatus.managedInstall;
      const stillActiveManagedInstall =
        hostStatus.loopbackHostEnabled &&
        !hostStatus.activeSource &&
        mi !== null &&
        (mi.status === 'downloading' || mi.status === 'validating');

      if (!stillActiveManagedInstall) {
        this.clearManagedPollTimer();
        return this.initializeCheck();
      }

      const nextStatus: LocalModelInstallStatus =
        mi.status === 'validating' ? 'validating' : 'downloading';
      const progressChanged =
        mi.downloadedBytes !== this.state.downloadedBytes ||
        mi.verifiedBytes !== this.state.verifiedBytes ||
        mi.currentFilePath !== this.state.currentFilePath ||
        nextStatus !== this.state.status ||
        mi.verifiedFiles.length !== this.state.verifiedFiles.length;

      if (progressChanged) {
        this.managedPollUnchangedCount = 0;
      } else {
        this.managedPollUnchangedCount += 1;
      }

      const next: LocalModelInstallState = {
        ...this.state,
        status: nextStatus,
        statusLabel: describeInstallStatusLabel(nextStatus),
        storageSupported: true,
        storageScopeNote: DEFAULT_LOCAL_MODEL_DISK_SCOPE_NOTE,
        verifiedBytes: mi.verifiedBytes,
        downloadedBytes: mi.downloadedBytes,
        verifiedFiles: mi.verifiedFiles,
        missingOrInvalidFiles: mi.missingOrInvalidFiles,
        currentFilePath: mi.currentFilePath,
        lastVerifiedIso: null,
        errorCode: null,
        errorMessage: null,
        installSourceKind: 'none',
        sourceLabel: 'Managed local installation (TermForge app cache)',
        sourceReadOnly: false,
        loopbackHostEnabled: true,
        activeDownloadTarget: 'managed-local-dir',
        managedDiskHasPartialOrInstalled: true,
        inferenceImplemented: true,
      };
      this.setState(next);
      this.scheduleManagedInstallPoll();
      return next;
    })();

    this.managedPollInFlight = runPoll;
    try {
      return await runPoll;
    } finally {
      if (this.managedPollInFlight === runPoll) {
        this.managedPollInFlight = null;
      }
    }
  }

  private scheduleManagedInstallPoll(): void {
    if (this.managedPollTimer !== null) {
      clearTimeout(this.managedPollTimer);
      this.managedPollTimer = null;
    }
    if (this.state.activeDownloadTarget !== 'managed-local-dir') {
      this.clearManagedPollTimer();
      return;
    }

    this.ensureVisibilityListener();
    if (this.isDocumentHidden()) {
      return;
    }

    const delayMs = Math.min(
      MANAGED_INSTALL_POLL_MAX_MS,
      MANAGED_INSTALL_POLL_BASE_MS * 2 ** this.managedPollUnchangedCount,
    );
    this.managedPollTimer = setTimeout(() => {
      this.managedPollTimer = null;
      void this.pollManagedDiskProgress();
    }, delayMs);
  }

  /**
   * Explicit user-triggered browser-cache install or repair.
   * Preserves FC-B03 behavior: only caches in origin-scoped Browser Cache Storage,
   * never downloads when a valid local directory is already active unless requested.
   */
  installOrRepair(
    _options?: { readonly mode?: 'install' | 'repair' },
  ): Promise<LocalModelInstallState> {
    if (this.activeOperation) {
      return this.activeOperation;
    }

    const env = this.getEnv();
    const manifestCheck = validateLocalModelManifest(this.manifest);
    if (!manifestCheck.valid) {
      const blocked = buildBaseState(
        this.manifest,
        env,
        ++this.sourceGeneration,
        Boolean(this.lastHostStatus?.loopbackHostEnabled),
      );
      this.setState(blocked);
      return Promise.resolve(blocked);
    }

    const support = checkBrowserStorageSupport(env);
    if (!support.supported) {
      const unsupported = buildBaseState(
        this.manifest,
        env,
        ++this.sourceGeneration,
        Boolean(this.lastHostStatus?.loopbackHostEnabled),
      );
      this.setState(unsupported);
      return Promise.resolve(unsupported);
    }

    const myToken = ++this.operationToken;
    const myGeneration = ++this.sourceGeneration;
    const abortController = new AbortController();
    this.activeAbortController = abortController;

    const runPromise = runWithOptionalCrossTabLock(
      env,
      `termforge-local-model-${this.manifest.modelId}`,
      async (): Promise<LocalModelInstallState> => {
        try {
          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          if (this.localHostBridge?.isLoopbackContextSupported()) {
            const hostStatus = await this.localHostBridge.fetchStatus();
            if (
              myToken !== this.operationToken ||
              myGeneration !== this.sourceGeneration ||
              abortController.signal.aborted
            ) {
              return this.state;
            }
            this.lastHostStatus = hostStatus;
            if (hostStatus?.loopbackHostEnabled && hostStatus.activeSource) {
              const cacheInspection = await inspectModelCacheInventory(
                this.manifest,
                env,
              );
              const quota = await readStorageQuotaEstimate(env, 0);
              const activeState = this.mapCombinedStatusToState({
                cacheInspection,
                quota,
                hostStatus,
                env,
              });
              this.setState(activeState);
              return activeState;
            }
          }

          const initialInspection = await inspectModelCacheInventory(
            this.manifest,
            env,
          );
          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          const remainingBytes = Math.max(
            0,
            this.manifest.totalRequiredBytes - initialInspection.verifiedBytes,
          );
          const quota = await readStorageQuotaEstimate(env, remainingBytes);

          if (initialInspection.complete) {
            const completeState = this.mapCombinedStatusToState({
              cacheInspection: initialInspection,
              quota,
              hostStatus: this.lastHostStatus,
              env,
            });
            this.setState(completeState);
            return completeState;
          }

          if (quota.sufficient === false) {
            const availLabel =
              quota.availableBytes !== null
                ? formatBytesCompact(quota.availableBytes)
                : 'unknown';
            const neededLabel = formatBytesCompact(remainingBytes);
            const quotaErrorState = this.mapCombinedStatusToState({
              cacheInspection: initialInspection,
              quota,
              hostStatus: this.lastHostStatus,
              env,
              errorOverride: {
                code: 'INSUFFICIENT_STORAGE_QUOTA',
                message: `Insufficient browser storage quota: approximately ${availLabel} available, need ${neededLabel} plus safety headroom.`,
              },
            });
            this.setState(quotaErrorState);
            return quotaErrorState;
          }

          await deleteInstallMarkerFromCache(this.manifest, env);
          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          const verifiedSet = new Set(initialInspection.verifiedFiles);
          const missingEntries = this.manifest.assets.filter(
            (entry) => !verifiedSet.has(entry.path),
          );

          let verifiedBytes = initialInspection.verifiedBytes;
          const verifiedFiles = [...initialInspection.verifiedFiles];
          const remainingMissing = new Set(missingEntries.map((e) => e.path));

          for (const entry of missingEntries) {
            if (
              myToken !== this.operationToken ||
              myGeneration !== this.sourceGeneration ||
              abortController.signal.aborted
            ) {
              break;
            }

            this.setState({
              ...buildBaseState(
                this.manifest,
                env,
                myGeneration,
                Boolean(this.lastHostStatus?.loopbackHostEnabled),
              ),
              status: 'downloading',
              statusLabel: describeInstallStatusLabel('downloading'),
              quotaEstimate: quota,
              verifiedBytes,
              downloadedBytes: verifiedBytes,
              verifiedFiles: [...verifiedFiles],
              missingOrInvalidFiles: Array.from(remainingMissing),
              currentFilePath: entry.path,
              sourceLabel: 'Browser cache (origin-scoped)',
              activeDownloadTarget: 'browser-cache',
            });

            const bytes = await this.downloadSingleEntry(
              entry,
              abortController.signal,
              (receivedForEntry) => {
                if (
                  myToken !== this.operationToken ||
                  myGeneration !== this.sourceGeneration ||
                  abortController.signal.aborted
                ) {
                  return;
                }
                this.setState({
                  ...buildBaseState(
                    this.manifest,
                    env,
                    myGeneration,
                    Boolean(this.lastHostStatus?.loopbackHostEnabled),
                  ),
                  status: 'downloading',
                  statusLabel: describeInstallStatusLabel('downloading'),
                  quotaEstimate: quota,
                  verifiedBytes,
                  downloadedBytes: verifiedBytes + receivedForEntry,
                  verifiedFiles: [...verifiedFiles],
                  missingOrInvalidFiles: Array.from(remainingMissing),
                  currentFilePath: entry.path,
                  sourceLabel: 'Browser cache (origin-scoped)',
                  activeDownloadTarget: 'browser-cache',
                });
              },
            );

            if (
              myToken !== this.operationToken ||
              myGeneration !== this.sourceGeneration ||
              abortController.signal.aborted
            ) {
              break;
            }

            this.setState({
              ...buildBaseState(
                this.manifest,
                env,
                myGeneration,
                Boolean(this.lastHostStatus?.loopbackHostEnabled),
              ),
              status: 'validating',
              statusLabel: describeInstallStatusLabel('validating'),
              quotaEstimate: quota,
              verifiedBytes,
              downloadedBytes: verifiedBytes + bytes.byteLength,
              verifiedFiles: [...verifiedFiles],
              missingOrInvalidFiles: Array.from(remainingMissing),
              currentFilePath: entry.path,
              sourceLabel: 'Browser cache (origin-scoped)',
              activeDownloadTarget: 'browser-cache',
            });

            const check = await verifyAssetBytesAgainstEntry(entry, bytes, {
              subtle: env.subtle ?? undefined,
              verifyGitBlobSha1: this.verifyGitBlobSha1OnDownload,
            });
            if (!check.ok) {
              throw new LocalModelDownloadError(
                check.reason ?? 'DIGEST_MISMATCH',
                check.errorMessage ?? `Verification failed for "${entry.path}".`,
              );
            }

            if (
              myToken !== this.operationToken ||
              myGeneration !== this.sourceGeneration ||
              abortController.signal.aborted
            ) {
              break;
            }

            await writeVerifiedAssetToCache(this.manifest, entry, bytes, env);
            verifiedFiles.push(entry.path);
            verifiedBytes += entry.sizeBytes;
            remainingMissing.delete(entry.path);
          }

          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          const finalPreMarker = await inspectModelCacheInventory(this.manifest, env);
          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          if (finalPreMarker.missingOrInvalidFiles.length > 0) {
            const failedState = this.mapCombinedStatusToState({
              cacheInspection: finalPreMarker,
              quota,
              hostStatus: this.lastHostStatus,
              env,
              errorOverride: {
                code: 'INCOMPLETE_INVENTORY',
                message: `Verification failed: ${finalPreMarker.missingOrInvalidFiles.length} file(s) missing or invalid after download.`,
              },
            });
            this.setState(failedState);
            return failedState;
          }

          const completedAtIso = env.nowIso?.() ?? new Date().toISOString();
          await writeInstallMarkerToCache(this.manifest, env, completedAtIso);
          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          const postMarker = await inspectModelCacheInventory(this.manifest, env);
          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          const updatedQuota = await readStorageQuotaEstimate(env, 0);
          const doneState = this.mapCombinedStatusToState({
            cacheInspection: postMarker,
            quota: updatedQuota,
            hostStatus: this.lastHostStatus,
            env,
          });
          this.setState(doneState);
          return doneState;
        } catch (err) {
          if (
            myToken !== this.operationToken ||
            myGeneration !== this.sourceGeneration ||
            abortController.signal.aborted
          ) {
            return this.state;
          }

          const inspectionAfterFailure = await inspectModelCacheInventory(
            this.manifest,
            env,
          ).catch(() => null);
          const quotaAfter = await readStorageQuotaEstimate(
            env,
            this.manifest.totalRequiredBytes,
          );

          const errorCode =
            err instanceof LocalModelDownloadError
              ? err.errorCode
              : 'DOWNLOAD_FAILED';
          const errorMessage =
            err instanceof Error ? err.message : 'Model installation failed.';

          if (inspectionAfterFailure) {
            const failedState = this.mapCombinedStatusToState({
              cacheInspection: inspectionAfterFailure,
              quota: quotaAfter,
              hostStatus: this.lastHostStatus,
              env,
              errorOverride: { code: errorCode, message: errorMessage },
            });
            this.setState(failedState);
            return failedState;
          }

          const fallbackError: LocalModelInstallState = {
            ...buildBaseState(
              this.manifest,
              env,
              myGeneration,
              Boolean(this.lastHostStatus?.loopbackHostEnabled),
            ),
            status: 'error',
            statusLabel: describeInstallStatusLabel('error'),
            quotaEstimate: quotaAfter,
            errorCode,
            errorMessage,
          };
          this.setState(fallbackError);
          return fallbackError;
        } finally {
          if (this.activeAbortController === abortController) {
            this.activeAbortController = null;
          }
          if (this.activeOperation === runPromise) {
            this.activeOperation = null;
          }
        }
      },
    );

    this.activeOperation = runPromise;
    return runPromise;
  }

  /**
   * Explicitly installs/repairs into the app-owned managed local disk directory
   * via restricted 127.0.0.1 API. Never touches user-configured or ~/embeddinggemma-2-onnx.
   */
  async installOrRepairManagedDisk(
    mode: 'install' | 'repair' = 'install',
  ): Promise<LocalModelInstallState> {
    if (!this.localHostBridge?.isLoopbackContextSupported() || !this.localHostBridge.manageManagedDisk) {
      return this.state;
    }

    this.operationToken++;
    const genAtStart = ++this.sourceGeneration;
    const hostStatus = await this.localHostBridge.manageManagedDisk(mode);
    if (genAtStart !== this.sourceGeneration) {
      return this.state;
    }
    this.lastHostStatus = hostStatus;
    const env = this.getEnv();
    const cacheInspection = await inspectModelCacheInventory(this.manifest, env);
    const quota = await readStorageQuotaEstimate(env, 0);
    const next = this.mapCombinedStatusToState({
      cacheInspection,
      quota,
      hostStatus,
      env,
    });
    this.setState(next);
    if (next.activeDownloadTarget === 'managed-local-dir') {
      this.managedPollUnchangedCount = 0;
      this.scheduleManagedInstallPoll();
    } else {
      this.clearManagedPollTimer();
    }
    return next;
  }

  private async downloadSingleEntry(
    entry: LocalModelAssetEntry,
    parentSignal: AbortSignal,
    onBytesProgress: (receivedBytes: number) => void,
  ): Promise<Uint8Array> {
    const resolved = resolvePinnedAssetUrl(this.manifest, entry.path);
    if (!resolved.ok) {
      throw new LocalModelDownloadError(resolved.errorCode, resolved.errorMessage);
    }

    const fetchFn = this.getFetchFn();
    const { signal, cleanup, wasTimedOut } = createCombinedSignal(
      parentSignal,
      this.perFileTimeoutMs,
    );

    try {
      const response = await fetchFn(resolved.url, {
        method: 'GET',
        credentials: 'omit',
        mode: 'cors',
        redirect: 'follow',
        cache: 'no-store',
        signal,
      });

      if (response.type === 'opaque') {
        throw new LocalModelDownloadError(
          'OPAQUE_RESPONSE',
          `Rejected opaque response for "${entry.path}".`,
        );
      }
      if (!response.ok) {
        throw new LocalModelDownloadError(
          'HTTP_ERROR',
          `Asset "${entry.path}" download failed with HTTP ${response.status}.`,
        );
      }

      const contentType = response.headers?.get('content-type') ?? '';
      if (contentType.toLowerCase().includes('text/html')) {
        throw new LocalModelDownloadError(
          'HTML_PORTAL_RESPONSE',
          `Rejected HTML response when fetching model asset "${entry.path}".`,
        );
      }

      const rawLength = response.headers?.get('content-length');
      if (rawLength !== null && rawLength !== undefined && rawLength.trim().length > 0) {
        const declared = Number(rawLength);
        if (!Number.isFinite(declared) || declared !== entry.sizeBytes) {
          throw new LocalModelDownloadError(
            'SIZE_MISMATCH',
            `Content-Length mismatch for "${entry.path}": expected ${entry.sizeBytes}, received ${rawLength}.`,
          );
        }
      }

      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        const buffer = new Uint8Array(entry.sizeBytes);
        let offset = 0;

        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;

            if (offset + value.byteLength > entry.sizeBytes) {
              await reader.cancel('PAYLOAD_SIZE_EXCEEDED').catch(() => {});
              throw new LocalModelDownloadError(
                'PAYLOAD_SIZE_EXCEEDED',
                `Stream for "${entry.path}" exceeded expected ${entry.sizeBytes} bytes.`,
              );
            }

            buffer.set(value, offset);
            offset += value.byteLength;
            onBytesProgress(offset);
          }
        } finally {
          reader.releaseLock();
        }

        if (offset !== entry.sizeBytes) {
          throw new LocalModelDownloadError(
            'SIZE_MISMATCH',
            `Incomplete stream for "${entry.path}": expected ${entry.sizeBytes} bytes, received ${offset} bytes.`,
          );
        }

        return buffer;
      }

      const ab = await response.arrayBuffer();
      const bytes = new Uint8Array(ab);
      if (bytes.byteLength !== entry.sizeBytes) {
        throw new LocalModelDownloadError(
          'SIZE_MISMATCH',
          `Payload size mismatch for "${entry.path}": expected ${entry.sizeBytes} bytes, received ${bytes.byteLength} bytes.`,
        );
      }
      onBytesProgress(bytes.byteLength);
      return bytes;
    } catch (err) {
      if (err instanceof LocalModelDownloadError) {
        throw err;
      }
      if (wasTimedOut()) {
        throw new LocalModelDownloadError(
          'DOWNLOAD_TIMEOUT',
          `Timed out downloading "${entry.path}" after ${this.perFileTimeoutMs} ms.`,
        );
      }
      throw err;
    } finally {
      cleanup();
    }
  }

  async cancelActiveOperation(): Promise<LocalModelInstallState> {
    this.clearManagedPollTimer();
    this.operationToken++;
    const genAtCancel = ++this.sourceGeneration;
    const previousTarget = this.state.activeDownloadTarget;
    const previousAbort = this.activeAbortController;
    const previousOp = this.activeOperation;
    this.activeAbortController = null;
    this.activeOperation = null;

    if (previousAbort) {
      previousAbort.abort('USER_CANCELLED');
    }
    if (previousOp) {
      await Promise.race([
        previousOp.catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 0)),
      ]);
    }

    if (
      previousTarget === 'managed-local-dir' &&
      this.localHostBridge?.isLoopbackContextSupported() &&
      this.localHostBridge.manageManagedDisk
    ) {
      this.lastHostStatus = await this.localHostBridge.manageManagedDisk('cancel');
    }

    const env = this.getEnv();
    const inspection = await inspectModelCacheInventory(this.manifest, env).catch(
      () => null,
    );
    const quota = await readStorageQuotaEstimate(
      env,
      this.manifest.totalRequiredBytes,
    );

    const cancelledState: LocalModelInstallState = {
      ...buildBaseState(
        this.manifest,
        env,
        genAtCancel,
        Boolean(this.lastHostStatus?.loopbackHostEnabled),
      ),
      status: 'cancelled',
      statusLabel: describeInstallStatusLabel('cancelled'),
      quotaEstimate: quota,
      verifiedBytes:
        previousTarget === 'managed-local-dir'
          ? (this.lastHostStatus?.managedInstall?.verifiedBytes ?? 0)
          : (inspection?.verifiedBytes ?? 0),
      downloadedBytes:
        previousTarget === 'managed-local-dir'
          ? (this.lastHostStatus?.managedInstall?.verifiedBytes ?? 0)
          : (inspection?.verifiedBytes ?? 0),
      verifiedFiles:
        previousTarget === 'managed-local-dir'
          ? (this.lastHostStatus?.managedInstall?.verifiedFiles ?? [])
          : (inspection?.verifiedFiles ?? []),
      missingOrInvalidFiles:
        previousTarget === 'managed-local-dir'
          ? (this.lastHostStatus?.managedInstall?.missingOrInvalidFiles ??
            this.manifest.assets.map((a) => a.path))
          : (inspection?.missingOrInvalidFiles ??
            this.manifest.assets.map((a) => a.path)),
      currentFilePath: null,
      errorCode: 'USER_CANCELLED',
      errorMessage:
        'Model installation was cancelled. Verified partial files remain cached for repair.',
      installSourceKind: 'none',
      sourceLabel: 'Cancelled',
      sourceReadOnly: false,
      loopbackHostEnabled: Boolean(this.lastHostStatus?.loopbackHostEnabled),
      activeDownloadTarget: null,
      managedDiskHasPartialOrInstalled: Boolean(
        this.lastHostStatus?.managedSource?.verifiedFiles.length,
      ),
      browserCacheHasPartialOrInstalled: Boolean(inspection?.verifiedFiles.length),
      inferenceImplemented: true,
    };
    this.setState(cancelledState);
    return cancelledState;
  }

  /**
   * Cancels active operations and removes ONLY TermForge's Browser Cache Storage
   * namespace. Never touches any disk model directory or unrelated caches.
   */
  async clearInstalledModel(): Promise<LocalModelInstallState> {
    this.clearManagedPollTimer();
    const myToken = ++this.operationToken;
    const myGeneration = ++this.sourceGeneration;
    const previousAbort = this.activeAbortController;
    const previousOp = this.activeOperation;
    this.activeAbortController = null;
    this.activeOperation = null;

    if (previousAbort) {
      previousAbort.abort('CLEAR_REQUESTED');
    }
    if (previousOp) {
      await Promise.race([
        previousOp.catch(() => {}),
        new Promise<void>((resolve) => setTimeout(resolve, 0)),
      ]);
    }

    const env = this.getEnv();
    return runWithOptionalCrossTabLock(
      env,
      `termforge-local-model-${this.manifest.modelId}`,
      async () => {
        if (myToken !== this.operationToken || myGeneration !== this.sourceGeneration) {
          return this.state;
        }
        await clearTermforgeModelCacheNamespace(this.manifest, env);
        let hostStatus = this.lastHostStatus;
        if (this.localHostBridge?.isLoopbackContextSupported()) {
          hostStatus = await this.localHostBridge.fetchStatus();
          this.lastHostStatus = hostStatus;
        }
        const inspection = await inspectModelCacheInventory(this.manifest, env);
        const quota = await readStorageQuotaEstimate(
          env,
          this.manifest.totalRequiredBytes,
        );
        const next = this.mapCombinedStatusToState({
          cacheInspection: inspection,
          quota,
          hostStatus,
          env,
        });
        this.setState(next);
        return next;
      },
    );
  }

  /**
   * Removes ONLY the app-owned revision-specific managed local directory after
   * explicit confirmation. Never touches user-configured or ~/embeddinggemma-2-onnx.
   */
  async clearManagedDiskModel(confirmClear: boolean): Promise<LocalModelInstallState> {
    if (
      !confirmClear ||
      !this.localHostBridge?.isLoopbackContextSupported() ||
      !this.localHostBridge.manageManagedDisk
    ) {
      return this.state;
    }

    this.clearManagedPollTimer();
    this.operationToken++;
    const genAtClear = ++this.sourceGeneration;
    const hostStatus = await this.localHostBridge.manageManagedDisk('clear', {
      confirmClear: true,
    });
    if (genAtClear !== this.sourceGeneration) {
      return this.state;
    }
    this.lastHostStatus = hostStatus;
    const env = this.getEnv();
    const inspection = await inspectModelCacheInventory(this.manifest, env);
    const quota = await readStorageQuotaEstimate(env, this.manifest.totalRequiredBytes);
    const next = this.mapCombinedStatusToState({
      cacheInspection: inspection,
      quota,
      hostStatus,
      env,
    });
    this.setState(next);
    return next;
  }
}
