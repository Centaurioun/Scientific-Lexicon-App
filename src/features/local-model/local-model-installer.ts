import {
  PINNED_EMBEDDING_GEMMA2_MANIFEST,
  formatBytesCompact,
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
import {
  DEFAULT_LOCAL_MODEL_MEMORY_BOUND_NOTE,
  DEFAULT_LOCAL_MODEL_STORAGE_SCOPE_NOTE,
  type LocalModelAssetReadResult,
  type LocalModelAssetResolver,
  type LocalModelInstallState,
  type LocalModelInstallStatus,
  type LocalModelQuotaEstimate,
} from './local-model-types';

export const DEFAULT_ASSET_FETCH_TIMEOUT_MS = 120_000 as const;

export type LocalModelFetchFn = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface LocalModelInstallerOptions {
  readonly manifest?: LocalModelManifest;
  readonly cacheEnv?: BrowserModelCacheEnv;
  readonly fetchFn?: LocalModelFetchFn;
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
): string {
  switch (status) {
    case 'checking':
      return 'Checking cache…';
    case 'not-installed':
      return 'Not installed';
    case 'downloading':
      return 'Downloading…';
    case 'validating':
      return 'Verifying integrity…';
    case 'files-installed':
      return 'Files installed · inference not yet available';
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
): LocalModelInstallState {
  const manifestCheck = validateLocalModelManifest(manifest);
  const support = checkBrowserStorageSupport(env);
  const coordination = describeCrossTabCoordination(env);

  let status: LocalModelInstallStatus = 'not-installed';
  if (!manifestCheck.valid) {
    status = 'metadata-blocked';
  } else if (!support.supported) {
    status = 'unsupported-storage';
  }

  return {
    status,
    statusLabel: describeInstallStatusLabel(status),
    manifestAdmitted: manifestCheck.valid,
    blockedReason: manifestCheck.valid
      ? null
      : (manifestCheck.errorMessage ?? 'ARTIFACT_METADATA_BLOCKED'),
    storageSupported: support.supported,
    storageSupportReason: support.reason,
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
      ? support.supported
        ? null
        : 'STORAGE_UNSUPPORTED'
      : 'ARTIFACT_METADATA_BLOCKED',
    errorMessage: manifestCheck.valid ? support.reason : (manifestCheck.errorMessage ?? null),
    installSourceKind: 'none',
    inferenceImplemented: false,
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
 * Shared app-scoped local model installation controller (FC-B03 / FC04 Part A).
 *
 * Manages explicit user-triggered download, streamed byte-size + SHA-256 verification,
 * Browser Cache Storage admission, repair reuse, cancellation, and namespace-only clear.
 * Zero network calls are ever made during startup inspection or cache reads.
 */
export class LocalModelInstallationController implements LocalModelAssetResolver {
  private readonly manifest: LocalModelManifest;
  private readonly overrideEnv?: BrowserModelCacheEnv;
  private readonly fetchFn?: LocalModelFetchFn;
  private readonly perFileTimeoutMs: number;
  private readonly verifyGitBlobSha1OnDownload: boolean;

  private state: LocalModelInstallState;
  private readonly listeners = new Set<(state: LocalModelInstallState) => void>();
  private operationToken = 0;
  private activeAbortController: AbortController | null = null;
  private activeOperation: Promise<LocalModelInstallState> | null = null;

  constructor(options?: LocalModelInstallerOptions) {
    this.manifest = options?.manifest ?? PINNED_EMBEDDING_GEMMA2_MANIFEST;
    this.overrideEnv = options?.cacheEnv;
    this.fetchFn = options?.fetchFn;
    this.perFileTimeoutMs =
      options?.perFileTimeoutMs ?? DEFAULT_ASSET_FETCH_TIMEOUT_MS;
    this.verifyGitBlobSha1OnDownload =
      options?.verifyGitBlobSha1OnDownload ?? true;
    this.state = buildBaseState(
      this.manifest,
      resolveRuntimeBrowserCacheEnv(this.overrideEnv),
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

  async readValidatedAssetBytes(
    relativePath: string,
  ): Promise<LocalModelAssetReadResult> {
    return readValidatedAssetFromCache(this.manifest, relativePath, this.getEnv());
  }

  private mapInspectionToState(
    inspection: CacheInspectionReport,
    quota: LocalModelQuotaEstimate,
    env: BrowserModelCacheEnv,
    errorOverride?: { code: string; message: string },
  ): LocalModelInstallState {
    const base = buildBaseState(this.manifest, env);
    if (!base.manifestAdmitted) {
      return base;
    }
    if (!inspection.storageSupported) {
      return {
        ...base,
        status: 'unsupported-storage',
        statusLabel: describeInstallStatusLabel('unsupported-storage'),
        storageSupported: false,
        storageSupportReason: inspection.storageSupportReason,
        quotaEstimate: quota,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: inspection.storageSupportReason,
      };
    }

    let status: LocalModelInstallStatus;
    if (inspection.complete) {
      status = 'files-installed';
    } else if (errorOverride) {
      status = 'error';
    } else if (inspection.repairRequired) {
      status = 'repair-required';
    } else {
      status = 'not-installed';
    }

    return {
      ...base,
      status,
      statusLabel: describeInstallStatusLabel(status),
      quotaEstimate: quota,
      verifiedBytes: inspection.verifiedBytes,
      downloadedBytes: inspection.verifiedBytes,
      verifiedFiles: inspection.verifiedFiles,
      missingOrInvalidFiles: inspection.missingOrInvalidFiles,
      currentFilePath: null,
      lastVerifiedIso: inspection.complete
        ? (inspection.markerCompletedAtIso ?? env.nowIso?.() ?? new Date().toISOString())
        : null,
      errorCode: errorOverride?.code ?? null,
      errorMessage: errorOverride?.message ?? null,
      installSourceKind: inspection.complete ? 'browser-cache' : 'none',
      inferenceImplemented: false,
    };
  }

  /**
   * Inspects local Browser Cache Storage with zero network calls. Safe to call on
   * mount/startup and reload.
   */
  async initializeCheck(): Promise<LocalModelInstallState> {
    if (this.activeOperation) {
      return this.state;
    }

    const env = this.getEnv();
    const manifestCheck = validateLocalModelManifest(this.manifest);
    if (!manifestCheck.valid) {
      const blocked = buildBaseState(this.manifest, env);
      this.setState(blocked);
      return blocked;
    }

    const support = checkBrowserStorageSupport(env);
    if (!support.supported) {
      const unsupported = buildBaseState(this.manifest, env);
      this.setState(unsupported);
      return unsupported;
    }

    const tokenAtStart = this.operationToken;
    this.setState({
      ...this.state,
      status: 'checking',
      statusLabel: describeInstallStatusLabel('checking'),
      errorCode: null,
      errorMessage: null,
    });

    const inspection = await inspectModelCacheInventory(this.manifest, env);
    if (tokenAtStart !== this.operationToken || this.activeOperation) {
      return this.state;
    }

    const remainingBytes = Math.max(
      0,
      this.manifest.totalRequiredBytes - inspection.verifiedBytes,
    );
    const quota = await readStorageQuotaEstimate(env, remainingBytes);
    if (tokenAtStart !== this.operationToken || this.activeOperation) {
      return this.state;
    }

    const next = this.mapInspectionToState(inspection, quota, env);
    this.setState(next);
    return next;
  }

  /**
   * Explicit user-triggered install or repair. Reuses already-verified files in
   * cache and downloads only missing or corrupt assets from pinned HTTPS URLs.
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
      const blocked = buildBaseState(this.manifest, env);
      this.setState(blocked);
      return Promise.resolve(blocked);
    }

    const support = checkBrowserStorageSupport(env);
    if (!support.supported) {
      const unsupported = buildBaseState(this.manifest, env);
      this.setState(unsupported);
      return Promise.resolve(unsupported);
    }

    const myToken = ++this.operationToken;
    const abortController = new AbortController();
    this.activeAbortController = abortController;

    const runPromise = runWithOptionalCrossTabLock(
      env,
      `termforge-local-model-${this.manifest.modelId}`,
      async (): Promise<LocalModelInstallState> => {
        try {
          if (myToken !== this.operationToken || abortController.signal.aborted) {
            return this.state;
          }

          const initialInspection = await inspectModelCacheInventory(
            this.manifest,
            env,
          );
          if (myToken !== this.operationToken || abortController.signal.aborted) {
            return this.state;
          }

          const remainingBytes = Math.max(
            0,
            this.manifest.totalRequiredBytes - initialInspection.verifiedBytes,
          );
          const quota = await readStorageQuotaEstimate(env, remainingBytes);

          if (initialInspection.complete) {
            const completeState = this.mapInspectionToState(
              initialInspection,
              quota,
              env,
            );
            this.setState(completeState);
            return completeState;
          }

          if (quota.sufficient === false) {
            const availLabel =
              quota.availableBytes !== null
                ? formatBytesCompact(quota.availableBytes)
                : 'unknown';
            const neededLabel = formatBytesCompact(remainingBytes);
            const quotaErrorState: LocalModelInstallState = {
              ...this.mapInspectionToState(initialInspection, quota, env),
              status: 'error',
              statusLabel: describeInstallStatusLabel('error'),
              errorCode: 'INSUFFICIENT_STORAGE_QUOTA',
              errorMessage: `Insufficient browser storage quota: approximately ${availLabel} available, need ${neededLabel} plus safety headroom.`,
            };
            this.setState(quotaErrorState);
            return quotaErrorState;
          }

          // Invalidate any stale/incomplete completion marker before staging assets.
          await deleteInstallMarkerFromCache(this.manifest, env);
          if (myToken !== this.operationToken || abortController.signal.aborted) {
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
            if (myToken !== this.operationToken || abortController.signal.aborted) {
              break;
            }

            this.setState({
              ...buildBaseState(this.manifest, env),
              status: 'downloading',
              statusLabel: describeInstallStatusLabel('downloading'),
              quotaEstimate: quota,
              verifiedBytes,
              downloadedBytes: verifiedBytes,
              verifiedFiles: [...verifiedFiles],
              missingOrInvalidFiles: Array.from(remainingMissing),
              currentFilePath: entry.path,
            });

            const bytes = await this.downloadSingleEntry(
              entry,
              abortController.signal,
              (receivedForEntry) => {
                if (myToken !== this.operationToken || abortController.signal.aborted) {
                  return;
                }
                this.setState({
                  ...buildBaseState(this.manifest, env),
                  status: 'downloading',
                  statusLabel: describeInstallStatusLabel('downloading'),
                  quotaEstimate: quota,
                  verifiedBytes,
                  downloadedBytes: verifiedBytes + receivedForEntry,
                  verifiedFiles: [...verifiedFiles],
                  missingOrInvalidFiles: Array.from(remainingMissing),
                  currentFilePath: entry.path,
                });
              },
            );

            if (myToken !== this.operationToken || abortController.signal.aborted) {
              break;
            }

            this.setState({
              ...buildBaseState(this.manifest, env),
              status: 'validating',
              statusLabel: describeInstallStatusLabel('validating'),
              quotaEstimate: quota,
              verifiedBytes,
              downloadedBytes: verifiedBytes + bytes.byteLength,
              verifiedFiles: [...verifiedFiles],
              missingOrInvalidFiles: Array.from(remainingMissing),
              currentFilePath: entry.path,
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

            if (myToken !== this.operationToken || abortController.signal.aborted) {
              break;
            }

            await writeVerifiedAssetToCache(this.manifest, entry, bytes, env);
            verifiedFiles.push(entry.path);
            verifiedBytes += entry.sizeBytes;
            remainingMissing.delete(entry.path);
          }

          if (myToken !== this.operationToken || abortController.signal.aborted) {
            return this.state;
          }

          const finalPreMarker = await inspectModelCacheInventory(this.manifest, env);
          if (myToken !== this.operationToken || abortController.signal.aborted) {
            return this.state;
          }

          if (finalPreMarker.missingOrInvalidFiles.length > 0) {
            const failedState = this.mapInspectionToState(
              finalPreMarker,
              quota,
              env,
              {
                code: 'INCOMPLETE_INVENTORY',
                message: `Verification failed: ${finalPreMarker.missingOrInvalidFiles.length} file(s) missing or invalid after download.`,
              },
            );
            this.setState(failedState);
            return failedState;
          }

          const completedAtIso = env.nowIso?.() ?? new Date().toISOString();
          await writeInstallMarkerToCache(this.manifest, env, completedAtIso);
          if (myToken !== this.operationToken || abortController.signal.aborted) {
            return this.state;
          }

          const postMarker = await inspectModelCacheInventory(this.manifest, env);
          if (myToken !== this.operationToken || abortController.signal.aborted) {
            return this.state;
          }

          const updatedQuota = await readStorageQuotaEstimate(env, 0);
          const doneState = this.mapInspectionToState(postMarker, updatedQuota, env);
          this.setState(doneState);
          return doneState;
        } catch (err) {
          if (myToken !== this.operationToken || abortController.signal.aborted) {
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
            const failedState = this.mapInspectionToState(
              inspectionAfterFailure,
              quotaAfter,
              env,
              { code: errorCode, message: errorMessage },
            );
            this.setState(failedState);
            return failedState;
          }

          const fallbackError: LocalModelInstallState = {
            ...buildBaseState(this.manifest, env),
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

  /**
   * Cancels any active download/verification and invalidates its execution token
   * so late-resolving network promises can never mutate cache or status.
   */
  async cancelActiveOperation(): Promise<LocalModelInstallState> {
    this.operationToken++;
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

    const env = this.getEnv();
    const inspection = await inspectModelCacheInventory(this.manifest, env).catch(
      () => null,
    );
    const quota = await readStorageQuotaEstimate(
      env,
      this.manifest.totalRequiredBytes,
    );

    const cancelledState: LocalModelInstallState = {
      ...buildBaseState(this.manifest, env),
      status: 'cancelled',
      statusLabel: describeInstallStatusLabel('cancelled'),
      quotaEstimate: quota,
      verifiedBytes: inspection?.verifiedBytes ?? 0,
      downloadedBytes: inspection?.verifiedBytes ?? 0,
      verifiedFiles: inspection?.verifiedFiles ?? [],
      missingOrInvalidFiles:
        inspection?.missingOrInvalidFiles ?? this.manifest.assets.map((a) => a.path),
      currentFilePath: null,
      errorCode: 'USER_CANCELLED',
      errorMessage: 'Model installation was cancelled. Verified partial files remain cached for repair.',
      installSourceKind: 'none',
      inferenceImplemented: false,
    };
    this.setState(cancelledState);
    return cancelledState;
  }

  /**
   * Cancels active operations, removes ONLY TermForge's model cache namespace,
   * and resets status cleanly without touching unrelated caches or IndexedDB.
   */
  async clearInstalledModel(): Promise<LocalModelInstallState> {
    const myToken = ++this.operationToken;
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
        if (myToken !== this.operationToken) {
          return this.state;
        }
        await clearTermforgeModelCacheNamespace(this.manifest, env);
        const inspection = await inspectModelCacheInventory(this.manifest, env);
        const quota = await readStorageQuotaEstimate(
          env,
          this.manifest.totalRequiredBytes,
        );
        const next = this.mapInspectionToState(inspection, quota, env);
        this.setState(next);
        return next;
      },
    );
  }
}
