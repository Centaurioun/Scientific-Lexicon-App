import { promises as fsPromises } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PINNED_EMBEDDING_GEMMA2_MANIFEST,
  resolvePinnedAssetUrl,
  validateLocalModelManifest,
  verifyAssetBytesAgainstEntry,
  type LocalModelAssetEntry,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  clearLocalModelFsMemoForTests,
  inspectSingleLocalSourceDirectory,
  isForbiddenVipDirectory,
  resolveDefaultAppOwnedModelDir,
  type LocalDiskSourceDescriptor,
  type SanitizedLocalSourceSummary,
} from './local-model-filesystem';

export const MAX_MANAGED_REDIRECT_HOPS = 5 as const;
export const DEFAULT_MANAGED_ASSET_TIMEOUT_MS = 120_000 as const;

export type ManagedDiskInstallStatus =
  | 'idle'
  | 'downloading'
  | 'validating'
  | 'installed'
  | 'repair-required'
  | 'cancelled'
  | 'error';

export interface ManagedDiskInstallState {
  readonly status: ManagedDiskInstallStatus;
  readonly currentFilePath: string | null;
  readonly downloadedBytes: number;
  readonly verifiedBytes: number;
  readonly totalBytesRequired: number;
  readonly verifiedFiles: readonly string[];
  readonly missingOrInvalidFiles: readonly string[];
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export type ManagedFetchFn = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export interface ManagedInstallerOptions {
  readonly manifest?: LocalModelManifest;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homedir?: string;
  readonly platform?: NodeJS.Platform;
  readonly fetchFn?: ManagedFetchFn;
  readonly perFileTimeoutMs?: number;
}

export class ManagedDiskInstallError extends Error {
  constructor(
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = 'ManagedDiskInstallError';
  }
}

export function isAllowedHubOrCdnRedirectUrl(
  candidateUrl: string,
  manifest: LocalModelManifest,
): { ok: true; url: URL } | { ok: false; errorMessage: string } {
  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    return { ok: false, errorMessage: 'Malformed redirect URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      errorMessage: 'Refused non-HTTPS redirect URL for model asset.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  const isOfficialHf =
    host === 'huggingface.co' ||
    host.endsWith('.huggingface.co') ||
    host === 'hf.co' ||
    host.endsWith('.hf.co');
  const isSyntheticTestHost =
    host === 'termforge-test.invalid' &&
    manifest.resolveBaseUrl.startsWith('https://termforge-test.invalid/');

  if (!isOfficialHf && !isSyntheticTestHost) {
    return {
      ok: false,
      errorMessage: `Refused redirect to unapproved host "${host}".`,
    };
  }

  return { ok: true, url: parsed };
}

async function fetchWithValidatedRedirects(
  initialUrl: string,
  manifest: LocalModelManifest,
  fetchFn: ManagedFetchFn,
  signal: AbortSignal,
): Promise<Response> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= MAX_MANAGED_REDIRECT_HOPS; hop += 1) {
    const hostCheck = isAllowedHubOrCdnRedirectUrl(currentUrl, manifest);
    if (!hostCheck.ok) {
      throw new ManagedDiskInstallError(
        'UNAPPROVED_REDIRECT_HOST',
        hostCheck.errorMessage,
      );
    }

    const res = await fetchFn(currentUrl, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      cache: 'no-store',
      signal,
    });

    if (res.type === 'opaque') {
      throw new ManagedDiskInstallError(
        'OPAQUE_RESPONSE',
        'Rejected opaque network response for model asset.',
      );
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get('location');
      if (!location) {
        throw new ManagedDiskInstallError(
          'INVALID_REDIRECT',
          `Model asset redirect (${res.status}) omitted Location header.`,
        );
      }
      const nextAbsolute = new URL(location, currentUrl).toString();
      currentUrl = nextAbsolute;
      continue;
    }

    return res;
  }

  throw new ManagedDiskInstallError(
    'TOO_MANY_REDIRECTS',
    `Exceeded maximum ${MAX_MANAGED_REDIRECT_HOPS} Hub/CDN redirects.`,
  );
}

function createBoundedSignal(
  parentSignal: AbortSignal,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void; wasTimedOut: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;
  const onParent = () => controller.abort(parentSignal.reason ?? 'ABORTED');
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason ?? 'ABORTED');
  } else {
    parentSignal.addEventListener('abort', onParent, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort('TIMEOUT');
  }, timeoutMs);

  return {
    signal: controller.signal,
    wasTimedOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParent);
    },
  };
}

/**
 * Isolated per-instance or singleton controller for explicit app-owned
 * managed local disk installation. Never writes outside the app-owned
 * revision directory and never modifies user or VIP directories.
 */
export class ManagedLocalDiskInstaller {
  private readonly manifest: LocalModelManifest;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly homedir: string;
  private readonly platform: NodeJS.Platform;
  private readonly fetchFn: ManagedFetchFn;
  private readonly perFileTimeoutMs: number;

  private operationToken = 0;
  private activeAbortController: AbortController | null = null;
  private activePromise: Promise<ManagedDiskInstallState> | null = null;
  private activeStagingDir: string | null = null;
  private state: ManagedDiskInstallState;

  constructor(options?: ManagedInstallerOptions) {
    this.manifest = options?.manifest ?? PINNED_EMBEDDING_GEMMA2_MANIFEST;
    this.env = options?.env ?? process.env;
    this.homedir = options?.homedir ?? os.homedir();
    this.platform = options?.platform ?? process.platform;
    this.fetchFn =
      options?.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.perFileTimeoutMs =
      options?.perFileTimeoutMs ?? DEFAULT_MANAGED_ASSET_TIMEOUT_MS;

    this.state = {
      status: 'idle',
      currentFilePath: null,
      downloadedBytes: 0,
      verifiedBytes: 0,
      totalBytesRequired: this.manifest.totalRequiredBytes,
      verifiedFiles: [],
      missingOrInvalidFiles: this.manifest.assets.map((a) => a.path),
      errorCode: null,
      errorMessage: null,
    };
  }

  getState(): ManagedDiskInstallState {
    return this.state;
  }

  private getManagedDescriptor(): LocalDiskSourceDescriptor {
    const rootPath = resolveDefaultAppOwnedModelDir(this.manifest, {
      homedir: this.homedir,
      env: this.env,
      platform: this.platform,
    });
    if (
      isForbiddenVipDirectory(rootPath, this.homedir) ||
      rootPath === path.resolve(this.homedir, 'embeddinggemma-2-onnx')
    ) {
      throw new ManagedDiskInstallError(
        'UNSAFE_DESTINATION',
        'Managed local installation destination cannot point to a shared/user directory.',
      );
    }
    const configured = this.env.TERMFORGE_LOCAL_MODEL_DIR?.trim();
    if (configured && path.resolve(configured) === path.resolve(rootPath)) {
      throw new ManagedDiskInstallError(
        'UNSAFE_DESTINATION',
        'Managed local installation refuses to overwrite configured TERMFORGE_LOCAL_MODEL_DIR.',
      );
    }
    return {
      kind: 'managed-local-dir',
      label: 'Managed local installation (TermForge app cache)',
      readOnly: false,
      rootPath,
      configuredByEnv: false,
    };
  }

  syncStateFromSummary(
    summary: SanitizedLocalSourceSummary,
  ): ManagedDiskInstallState {
    if (this.activePromise) {
      return this.state;
    }

    const nextStatus: ManagedDiskInstallStatus = summary.complete
      ? 'installed'
      : summary.verifiedFiles.length > 0
        ? 'repair-required'
        : 'idle';

    this.state = {
      status: nextStatus,
      currentFilePath: null,
      downloadedBytes: summary.verifiedBytes,
      verifiedBytes: summary.verifiedBytes,
      totalBytesRequired: summary.totalBytesRequired,
      verifiedFiles: summary.verifiedFiles,
      missingOrInvalidFiles: summary.missingOrInvalidFiles,
      errorCode: summary.errorCode,
      errorMessage: summary.errorMessage,
    };
    return this.state;
  }

  async refreshStateFromDisk(): Promise<ManagedDiskInstallState> {
    if (this.activePromise) {
      return this.state;
    }
    const descriptor = this.getManagedDescriptor();
    const summary = await inspectSingleLocalSourceDirectory(descriptor, {
      manifest: this.manifest,
      env: this.env,
      homedir: this.homedir,
      platform: this.platform,
    });

    return this.syncStateFromSummary(summary);
  }

  startInstallOrRepair(): Promise<ManagedDiskInstallState> {
    if (this.activePromise) {
      return this.activePromise;
    }

    const manifestCheck = validateLocalModelManifest(this.manifest);
    if (!manifestCheck.valid) {
      this.state = {
        ...this.state,
        status: 'error',
        errorCode: 'ARTIFACT_METADATA_BLOCKED',
        errorMessage:
          manifestCheck.errorMessage ?? 'Local model manifest is blocked.',
      };
      return Promise.resolve(this.state);
    }

    let descriptor: LocalDiskSourceDescriptor;
    try {
      descriptor = this.getManagedDescriptor();
    } catch (err) {
      this.state = {
        ...this.state,
        status: 'error',
        errorCode:
          err instanceof ManagedDiskInstallError
            ? err.errorCode
            : 'UNSAFE_DESTINATION',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Managed install destination blocked.',
      };
      return Promise.resolve(this.state);
    }

    const myToken = ++this.operationToken;
    const abortController = new AbortController();
    this.activeAbortController = abortController;
    const stagingDir = path.join(descriptor.rootPath, `.staging-${myToken}`);
    this.activeStagingDir = stagingDir;

    const promise = (async (): Promise<ManagedDiskInstallState> => {
      try {
        await fsPromises.mkdir(descriptor.rootPath, { recursive: true });
        const initialSummary = await inspectSingleLocalSourceDirectory(
          descriptor,
          {
            manifest: this.manifest,
            env: this.env,
            homedir: this.homedir,
            platform: this.platform,
            forceRehash: true,
          },
        );
        if (myToken !== this.operationToken || abortController.signal.aborted) {
          return this.state;
        }

        if (initialSummary.complete) {
          this.state = {
            status: 'installed',
            currentFilePath: null,
            downloadedBytes: initialSummary.verifiedBytes,
            verifiedBytes: initialSummary.verifiedBytes,
            totalBytesRequired: this.manifest.totalRequiredBytes,
            verifiedFiles: initialSummary.verifiedFiles,
            missingOrInvalidFiles: [],
            errorCode: null,
            errorMessage: null,
          };
          return this.state;
        }

        await fsPromises.mkdir(stagingDir, { recursive: true });

        const verifiedSet = new Set(initialSummary.verifiedFiles);
        const missingEntries = this.manifest.assets.filter(
          (entry) => !verifiedSet.has(entry.path),
        );

        let verifiedBytes = initialSummary.verifiedBytes;
        const verifiedFiles = [...initialSummary.verifiedFiles];
        const remainingMissing = new Set(missingEntries.map((e) => e.path));

        for (const entry of missingEntries) {
          if (myToken !== this.operationToken || abortController.signal.aborted) {
            break;
          }

          this.state = {
            status: 'downloading',
            currentFilePath: entry.path,
            downloadedBytes: verifiedBytes,
            verifiedBytes,
            totalBytesRequired: this.manifest.totalRequiredBytes,
            verifiedFiles: [...verifiedFiles],
            missingOrInvalidFiles: Array.from(remainingMissing),
            errorCode: null,
            errorMessage: null,
          };

          const stagedFilePath = path.join(
            stagingDir,
            entry.path.replaceAll('/', '__') + '.part',
          );
          const verifiedAssetBytes = await this.downloadAndStageAsset(
            entry,
            stagedFilePath,
            abortController.signal,
            (received) => {
              if (myToken !== this.operationToken || abortController.signal.aborted) {
                return;
              }
              this.state = {
                ...this.state,
                status: 'downloading',
                downloadedBytes: verifiedBytes + received,
                currentFilePath: entry.path,
              };
            },
          );

          if (myToken !== this.operationToken || abortController.signal.aborted) {
            break;
          }

          this.state = {
            ...this.state,
            status: 'validating',
            downloadedBytes: verifiedBytes + verifiedAssetBytes.byteLength,
            currentFilePath: entry.path,
          };

          const check = await verifyAssetBytesAgainstEntry(
            entry,
            verifiedAssetBytes,
            { verifyGitBlobSha1: entry.storageKind === 'git-blob' },
          );
          if (!check.ok) {
            throw new ManagedDiskInstallError(
              check.reason ?? 'DIGEST_MISMATCH',
              check.errorMessage ?? `Integrity check failed for "${entry.path}".`,
            );
          }

          if (myToken !== this.operationToken || abortController.signal.aborted) {
            break;
          }

          const finalPath = path.join(
            descriptor.rootPath,
            ...entry.path.split('/'),
          );
          await fsPromises.mkdir(path.dirname(finalPath), { recursive: true });
          await fsPromises.rename(stagedFilePath, finalPath);

          verifiedFiles.push(entry.path);
          verifiedBytes += entry.sizeBytes;
          remainingMissing.delete(entry.path);
        }

        if (myToken !== this.operationToken || abortController.signal.aborted) {
          return this.state;
        }

        clearLocalModelFsMemoForTests();
        const finalSummary = await inspectSingleLocalSourceDirectory(descriptor, {
          manifest: this.manifest,
          env: this.env,
          homedir: this.homedir,
          platform: this.platform,
          forceRehash: true,
        });
        if (myToken !== this.operationToken || abortController.signal.aborted) {
          return this.state;
        }

        this.state = {
          status: finalSummary.complete ? 'installed' : 'error',
          currentFilePath: null,
          downloadedBytes: finalSummary.verifiedBytes,
          verifiedBytes: finalSummary.verifiedBytes,
          totalBytesRequired: this.manifest.totalRequiredBytes,
          verifiedFiles: finalSummary.verifiedFiles,
          missingOrInvalidFiles: finalSummary.missingOrInvalidFiles,
          errorCode: finalSummary.complete ? null : 'INCOMPLETE_LOCAL_INSTALL',
          errorMessage: finalSummary.complete
            ? null
            : 'Managed disk installation finished with missing or invalid files.',
        };
        return this.state;
      } catch (err) {
        if (myToken !== this.operationToken || abortController.signal.aborted) {
          return this.state;
        }
        clearLocalModelFsMemoForTests();
        const afterFailure = await inspectSingleLocalSourceDirectory(
          descriptor,
          {
            manifest: this.manifest,
            env: this.env,
            homedir: this.homedir,
            platform: this.platform,
          },
        ).catch(() => null);

        const code =
          err instanceof ManagedDiskInstallError
            ? err.errorCode
            : 'MANAGED_INSTALL_FAILED';
        const message =
          err instanceof Error
            ? err.message
            : 'Managed local model installation failed.';

        this.state = {
          status: 'error',
          currentFilePath: null,
          downloadedBytes: afterFailure?.verifiedBytes ?? 0,
          verifiedBytes: afterFailure?.verifiedBytes ?? 0,
          totalBytesRequired: this.manifest.totalRequiredBytes,
          verifiedFiles: afterFailure?.verifiedFiles ?? [],
          missingOrInvalidFiles:
            afterFailure?.missingOrInvalidFiles ??
            this.manifest.assets.map((a) => a.path),
          errorCode: code,
          errorMessage: message,
        };
        return this.state;
      } finally {
        await fsPromises
          .rm(stagingDir, { recursive: true, force: true })
          .catch(() => {});
        if (this.activeStagingDir === stagingDir) {
          this.activeStagingDir = null;
        }
        if (this.activeAbortController === abortController) {
          this.activeAbortController = null;
        }
        if (this.operationToken === myToken) {
          this.activePromise = null;
        }
      }
    })();

    this.activePromise = promise;
    return promise;
  }

  private async downloadAndStageAsset(
    entry: LocalModelAssetEntry,
    stagedFilePath: string,
    parentSignal: AbortSignal,
    onProgress: (receivedBytes: number) => void,
  ): Promise<Uint8Array> {
    const resolved = resolvePinnedAssetUrl(this.manifest, entry.path);
    if (!resolved.ok) {
      throw new ManagedDiskInstallError(resolved.errorCode, resolved.errorMessage);
    }

    const { signal, cleanup, wasTimedOut } = createBoundedSignal(
      parentSignal,
      this.perFileTimeoutMs,
    );

    let fh: fsPromises.FileHandle | null = null;
    try {
      const response = await fetchWithValidatedRedirects(
        resolved.url,
        this.manifest,
        this.fetchFn,
        signal,
      );

      if (!response.ok) {
        throw new ManagedDiskInstallError(
          'HTTP_ERROR',
          `Model asset "${entry.path}" download returned HTTP ${response.status}.`,
        );
      }

      const contentType = response.headers?.get('content-type') ?? '';
      if (contentType.toLowerCase().includes('text/html')) {
        throw new ManagedDiskInstallError(
          'HTML_PORTAL_RESPONSE',
          `Rejected unexpected HTML response for "${entry.path}".`,
        );
      }

      const rawLength = response.headers?.get('content-length');
      if (rawLength && rawLength.trim().length > 0) {
        const declared = Number(rawLength);
        if (!Number.isFinite(declared) || declared !== entry.sizeBytes) {
          throw new ManagedDiskInstallError(
            'SIZE_MISMATCH',
            `Content-Length mismatch for "${entry.path}".`,
          );
        }
      }

      fh = await fsPromises.open(stagedFilePath, 'w');
      const buffer = new Uint8Array(entry.sizeBytes);
      let offset = 0;

      if (response.body && typeof response.body.getReader === 'function') {
        const reader = response.body.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            if (offset + value.byteLength > entry.sizeBytes) {
              await reader.cancel('PAYLOAD_SIZE_EXCEEDED').catch(() => {});
              throw new ManagedDiskInstallError(
                'PAYLOAD_SIZE_EXCEEDED',
                `Stream for "${entry.path}" exceeded expected ${entry.sizeBytes} bytes.`,
              );
            }
            await fh.write(value, 0, value.byteLength, offset);
            buffer.set(value, offset);
            offset += value.byteLength;
            onProgress(offset);
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const ab = await response.arrayBuffer();
        const bytes = new Uint8Array(ab);
        if (bytes.byteLength !== entry.sizeBytes) {
          throw new ManagedDiskInstallError(
            'SIZE_MISMATCH',
            `Payload size mismatch for "${entry.path}".`,
          );
        }
        await fh.write(bytes, 0, bytes.byteLength, 0);
        buffer.set(bytes, 0);
        offset = bytes.byteLength;
        onProgress(offset);
      }

      if (offset !== entry.sizeBytes) {
        throw new ManagedDiskInstallError(
          'SIZE_MISMATCH',
          `Incomplete payload for "${entry.path}": expected ${entry.sizeBytes} bytes, received ${offset} bytes.`,
        );
      }

      return buffer;
    } catch (err) {
      if (err instanceof ManagedDiskInstallError) {
        throw err;
      }
      if (wasTimedOut()) {
        throw new ManagedDiskInstallError(
          'DOWNLOAD_TIMEOUT',
          `Timed out downloading "${entry.path}".`,
        );
      }
      throw err;
    } finally {
      await fh?.close().catch(() => {});
      cleanup();
    }
  }

  async cancel(): Promise<ManagedDiskInstallState> {
    this.operationToken++;
    const abort = this.activeAbortController;
    const prevPromise = this.activePromise;
    const prevStaging = this.activeStagingDir;
    this.activeAbortController = null;
    this.activePromise = null;
    this.activeStagingDir = null;

    if (abort) {
      abort.abort('USER_CANCELLED');
    }
    if (prevPromise) {
      await Promise.race([
        prevPromise.catch(() => {}),
        new Promise<void>((r) => setTimeout(r, 0)),
      ]);
    }
    if (prevStaging) {
      await fsPromises
        .rm(prevStaging, { recursive: true, force: true })
        .catch(() => {});
    }

    const descriptor = this.getManagedDescriptor();
    clearLocalModelFsMemoForTests();
    const after = await inspectSingleLocalSourceDirectory(descriptor, {
      manifest: this.manifest,
      env: this.env,
      homedir: this.homedir,
      platform: this.platform,
    }).catch(() => null);

    this.state = {
      status: 'cancelled',
      currentFilePath: null,
      downloadedBytes: after?.verifiedBytes ?? 0,
      verifiedBytes: after?.verifiedBytes ?? 0,
      totalBytesRequired: this.manifest.totalRequiredBytes,
      verifiedFiles: after?.verifiedFiles ?? [],
      missingOrInvalidFiles:
        after?.missingOrInvalidFiles ?? this.manifest.assets.map((a) => a.path),
      errorCode: 'USER_CANCELLED',
      errorMessage:
        'Managed local disk install cancelled. Staging cleaned; verified files kept for repair.',
    };
    return this.state;
  }

  async clearManagedDirectory(confirmClear: boolean): Promise<ManagedDiskInstallState> {
    if (!confirmClear) {
      throw new ManagedDiskInstallError(
        'CLEAR_CONFIRMATION_REQUIRED',
        'Explicit confirmation is required before removing TermForge managed local model files.',
      );
    }

    await this.cancel();
    const descriptor = this.getManagedDescriptor();
    await fsPromises.rm(descriptor.rootPath, { recursive: true, force: true });
    clearLocalModelFsMemoForTests();

    this.state = {
      status: 'idle',
      currentFilePath: null,
      downloadedBytes: 0,
      verifiedBytes: 0,
      totalBytesRequired: this.manifest.totalRequiredBytes,
      verifiedFiles: [],
      missingOrInvalidFiles: this.manifest.assets.map((a) => a.path),
      errorCode: null,
      errorMessage: null,
    };
    return this.state;
  }
}

let sharedManagedInstaller: ManagedLocalDiskInstaller | null = null;

export function getSharedManagedLocalInstaller(): ManagedLocalDiskInstaller {
  if (!sharedManagedInstaller) {
    sharedManagedInstaller = new ManagedLocalDiskInstaller();
  }
  return sharedManagedInstaller;
}
