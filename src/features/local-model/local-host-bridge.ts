import {
  LOCAL_MODEL_CUSTOM_HEADER,
  LOCAL_MODEL_CUSTOM_HEADER_VALUE,
} from '@/server/local-model/loopback-guard';
import type {
  LocalDirectorySourceBridge,
  LocalDiskInstallSourceKind,
  LocalHostAssetFetchResult,
  LocalHostBridgeStatus,
  LocalHostManagedInstallProgress,
  LocalHostProgressStreamOptions,
} from './local-model-types';

export type LocalBridgeFetchFn = (
  input: string,
  init?: RequestInit,
) => Promise<Response>;

export function isBrowserLoopbackHostContext(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location?.hostname === '127.0.0.1';
}

function isValidDiskSourceKind(value: unknown): value is LocalDiskInstallSourceKind {
  return (
    value === 'configured-local-dir' ||
    value === 'portable-home-local-dir' ||
    value === 'managed-local-dir'
  );
}

const VALID_MANAGED_INSTALL_STATUSES = new Set<
  LocalHostManagedInstallProgress['status']
>([
  'idle',
  'downloading',
  'validating',
  'installed',
  'repair-required',
  'cancelled',
  'error',
]);

const MAX_SSE_FRAME_BUFFER_CHARS = 262_144 as const;

function parseNonNegativeSafeInt(value: unknown): number | null {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    return null;
  }
  return value;
}

function parseOptionalNullableString(
  value: unknown,
): { readonly ok: true; readonly value: string | null } | { readonly ok: false } {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value === 'string') {
    return { ok: true, value };
  }
  return { ok: false };
}

function parseStringArray(value: unknown): readonly string[] | null {
  if (!Array.isArray(value)) return null;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return null;
    result.push(item);
  }
  return result;
}

export function parseManagedInstallProgress(
  raw: unknown,
): LocalHostManagedInstallProgress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawStatus = obj.status;
  if (
    typeof rawStatus !== 'string' ||
    !VALID_MANAGED_INSTALL_STATUSES.has(
      rawStatus as LocalHostManagedInstallProgress['status'],
    )
  ) {
    return null;
  }

  const downloadedBytes = parseNonNegativeSafeInt(obj.downloadedBytes);
  const verifiedBytes = parseNonNegativeSafeInt(obj.verifiedBytes);
  if (downloadedBytes === null || verifiedBytes === null) {
    return null;
  }

  if (obj.totalBytesRequired !== undefined) {
    const totalBytesRequired = parseNonNegativeSafeInt(obj.totalBytesRequired);
    if (totalBytesRequired === null || verifiedBytes > totalBytesRequired) {
      return null;
    }
  }

  const verifiedFiles = parseStringArray(obj.verifiedFiles);
  const missingOrInvalidFiles = parseStringArray(obj.missingOrInvalidFiles);
  if (verifiedFiles === null || missingOrInvalidFiles === null) {
    return null;
  }

  const currentFilePath = parseOptionalNullableString(obj.currentFilePath);
  const errorCode = parseOptionalNullableString(obj.errorCode);
  const errorMessage = parseOptionalNullableString(obj.errorMessage);
  if (!currentFilePath.ok || !errorCode.ok || !errorMessage.ok) {
    return null;
  }

  return {
    status: rawStatus as LocalHostManagedInstallProgress['status'],
    currentFilePath: currentFilePath.value,
    downloadedBytes,
    verifiedBytes,
    verifiedFiles,
    missingOrInvalidFiles,
    errorCode: errorCode.value,
    errorMessage: errorMessage.value,
  };
}

type SseFrameParseResult =
  | { readonly kind: 'ignore' }
  | {
      readonly kind: 'progress';
      readonly progress: LocalHostManagedInstallProgress;
    }
  | { readonly kind: 'malformed' };

function parseSseDataFrame(rawFrame: string): SseFrameParseResult {
  const dataLines: string[] = [];
  for (const line of rawFrame.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('data:')) {
      const value = line.slice(5);
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
    }
  }
  if (dataLines.length === 0) return { kind: 'ignore' };
  try {
    const parsed = JSON.parse(dataLines.join('\n')) as unknown;
    const progress = parseManagedInstallProgress(parsed);
    return progress ? { kind: 'progress', progress } : { kind: 'malformed' };
  } catch {
    return { kind: 'malformed' };
  }
}

function parseHostStatusPayload(raw: unknown): LocalHostBridgeStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.loopbackHostEnabled !== true) {
    return {
      loopbackHostEnabled: false,
      activeSource: null,
      managedSource: null,
      managedInstall: null,
    };
  }

  const report =
    obj.report && typeof obj.report === 'object'
      ? (obj.report as Record<string, unknown>)
      : null;

  const rawActive =
    report?.activeSource && typeof report.activeSource === 'object'
      ? (report.activeSource as Record<string, unknown>)
      : null;

  const activeVerifiedBytes =
    rawActive && isValidDiskSourceKind(rawActive.kind)
      ? parseNonNegativeSafeInt(rawActive.verifiedBytes)
      : null;
  const activeTotalBytes =
    rawActive && isValidDiskSourceKind(rawActive.kind)
      ? parseNonNegativeSafeInt(rawActive.totalBytesRequired)
      : null;
  const activeVerifiedFiles =
    rawActive && isValidDiskSourceKind(rawActive.kind)
      ? parseStringArray(rawActive.verifiedFiles)
      : null;

  const activeSource =
    rawActive &&
    isValidDiskSourceKind(rawActive.kind) &&
    activeVerifiedBytes !== null &&
    activeTotalBytes !== null &&
    activeVerifiedFiles !== null
      ? {
          kind: rawActive.kind,
          label:
            typeof rawActive.label === 'string'
              ? rawActive.label
              : 'Existing local model',
          readOnly: Boolean(rawActive.readOnly),
          verifiedFiles: activeVerifiedFiles,
          verifiedBytes: activeVerifiedBytes,
          totalBytesRequired: activeTotalBytes,
        }
      : null;

  const rawManaged =
    report?.managedSource && typeof report.managedSource === 'object'
      ? (report.managedSource as Record<string, unknown>)
      : null;

  const managedVerifiedBytes = rawManaged
    ? parseNonNegativeSafeInt(rawManaged.verifiedBytes)
    : null;
  const managedVerifiedFiles = rawManaged
    ? parseStringArray(rawManaged.verifiedFiles)
    : null;
  const managedMissingFiles = rawManaged
    ? parseStringArray(rawManaged.missingOrInvalidFiles)
    : null;

  const managedSource =
    rawManaged &&
    managedVerifiedBytes !== null &&
    managedVerifiedFiles !== null &&
    managedMissingFiles !== null
      ? {
          exists: Boolean(rawManaged.exists),
          complete: Boolean(rawManaged.complete),
          verifiedFiles: managedVerifiedFiles,
          missingOrInvalidFiles: managedMissingFiles,
          verifiedBytes: managedVerifiedBytes,
          errorCode:
            typeof rawManaged.errorCode === 'string'
              ? rawManaged.errorCode
              : null,
          errorMessage:
            typeof rawManaged.errorMessage === 'string'
              ? rawManaged.errorMessage
              : null,
        }
      : null;

  const managedInstall = parseManagedInstallProgress(obj.managedInstall);

  return {
    loopbackHostEnabled: true,
    activeSource,
    managedSource,
    managedInstall,
  };
}

/**
 * Creates a strict same-origin loopback bridge. Never probes local API routes
 * when hosted on non-127.0.0.1 origins (e.g. AI Studio `.run.app` or SSR).
 */
export function createFetchLocalHostBridge(options?: {
  readonly fetchFn?: LocalBridgeFetchFn;
  readonly isLoopback?: () => boolean;
}): LocalDirectorySourceBridge {
  const isLoopback = options?.isLoopback ?? isBrowserLoopbackHostContext;
  const getFetch = (): LocalBridgeFetchFn => {
    if (options?.fetchFn) return options.fetchFn;
    return (input, init) => globalThis.fetch(input, init);
  };

  return {
    isLoopbackContextSupported: () => isLoopback(),

    async fetchStatus(fetchOptions) {
      if (!isLoopback()) return null;
      try {
        const suffix = fetchOptions?.refresh ? '?refresh=1' : '';
        const res = await getFetch()(`/api/local-model/status${suffix}`, {
          method: 'GET',
          credentials: 'same-origin',
          redirect: 'error',
          cache: 'no-store',
          signal: fetchOptions?.signal,
          headers: {
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          },
        });
        if (!res.ok) {
          return {
            loopbackHostEnabled: false,
            activeSource: null,
            managedSource: null,
            managedInstall: null,
          };
        }
        const json = (await res.json()) as unknown;
        return parseHostStatusPayload(json);
      } catch {
        return null;
      }
    },

    async fetchAssetBytes(
      relativePath: string,
      fetchOptions,
    ): Promise<LocalHostAssetFetchResult> {
      if (!isLoopback()) {
        return {
          ok: false,
          errorCode: 'LOCAL_MODEL_HOST_DISABLED',
          errorMessage: 'Loopback local host is unavailable on hosted origin.',
        };
      }

      try {
        const url = `/api/local-model/asset?path=${encodeURIComponent(relativePath)}`;
        const res = await getFetch()(url, {
          method: 'GET',
          credentials: 'same-origin',
          redirect: 'error',
          cache: 'no-store',
          signal: fetchOptions?.signal,
          headers: {
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          },
        });

        if (!res.ok) {
          let errorCode = 'LOCAL_ASSET_UNAVAILABLE';
          let errorMessage = `Failed loading local model asset "${relativePath}" (HTTP ${res.status}).`;
          try {
            const payload = (await res.json()) as {
              errorCode?: string;
              errorMessage?: string;
            };
            if (payload.errorCode) errorCode = payload.errorCode;
            if (payload.errorMessage) errorMessage = payload.errorMessage;
          } catch {
            // Keep safe generic message
          }
          return { ok: false, errorCode, errorMessage };
        }

        const headerKind = res.headers.get('x-termforge-local-source-kind');
        const sourceKind: LocalDiskInstallSourceKind = isValidDiskSourceKind(headerKind)
          ? headerKind
          : 'managed-local-dir';

        const ab = await res.arrayBuffer();
        return {
          ok: true,
          bytes: new Uint8Array(ab),
          sourceKind,
        };
      } catch (err) {
        return {
          ok: false,
          errorCode: 'LOCAL_ASSET_READ_FAILED',
          errorMessage:
            err instanceof Error
              ? err.message
              : `Failed reading local asset "${relativePath}".`,
        };
      }
    },

    async manageManagedDisk(action, manageOptions) {
      if (!isLoopback()) return null;
      try {
        const res = await getFetch()('/api/local-model/manage', {
          method: 'POST',
          credentials: 'same-origin',
          redirect: 'error',
          cache: 'no-store',
          signal: manageOptions?.signal,
          headers: {
            'content-type': 'application/json',
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          },
          body: JSON.stringify({
            action,
            ...(manageOptions?.confirmClear !== undefined
              ? { confirmClear: manageOptions.confirmClear }
              : {}),
          }),
        });
        const json = (await res.json()) as unknown;
        return parseHostStatusPayload(json);
      } catch {
        return null;
      }
    },

    subscribeManagedProgress(
      streamOptions: LocalHostProgressStreamOptions,
    ): () => void {
      if (!isLoopback()) {
        return () => {};
      }

      const controller = new AbortController();
      const externalSignal = streamOptions.signal;
      const onExternalAbort = () => {
        controller.abort(externalSignal?.reason ?? 'ABORTED');
      };

      if (externalSignal) {
        if (externalSignal.aborted) {
          controller.abort(externalSignal.reason ?? 'ABORTED');
          return () => {};
        }
        externalSignal.addEventListener('abort', onExternalAbort, {
          once: true,
        });
      }

      const cleanupExternalSignal = () => {
        externalSignal?.removeEventListener('abort', onExternalAbort);
      };

      void (async () => {
        let reportedError = false;
        let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
        try {
          const res = await getFetch()('/api/local-model/progress', {
            method: 'GET',
            credentials: 'same-origin',
            redirect: 'error',
            cache: 'no-store',
            signal: controller.signal,
            headers: {
              accept: 'text/event-stream',
              [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
            },
          });

          if (!res.ok) {
            throw new Error(
              `Local model progress stream rejected (HTTP ${res.status}).`,
            );
          }

          if (!res.body || typeof res.body.getReader !== 'function') {
            throw new Error(
              'Local model progress stream response does not expose a readable stream.',
            );
          }

          reader = res.body.getReader();
          const decoder = new TextDecoder('utf-8');
          let buffer = '';

          const flushFrames = (finalFlush: boolean) => {
            const normalized = buffer.replace(/\r\n/g, '\n');
            const parts = normalized.split('\n\n');
            buffer = finalFlush ? '' : (parts.pop() ?? '');
            if (!finalFlush && buffer.length > MAX_SSE_FRAME_BUFFER_CHARS) {
              throw new Error(
                'Local model progress SSE frame exceeded maximum buffer size.',
              );
            }
            for (const frame of parts) {
              if (controller.signal.aborted) return;
              const parsedFrame = parseSseDataFrame(frame);
              if (parsedFrame.kind === 'malformed') {
                throw new Error(
                  'Malformed local model progress SSE payload.',
                );
              }
              if (parsedFrame.kind === 'progress') {
                streamOptions.onProgress(parsedFrame.progress);
              }
            }
          };

          while (!controller.signal.aborted) {
            const { done, value } = await reader.read();
            if (done) {
              buffer += decoder.decode();
              flushFrames(true);
              break;
            }
            if (!value || value.byteLength === 0) continue;
            buffer += decoder.decode(value, { stream: true });
            flushFrames(false);
          }
        } catch (err) {
          if (!controller.signal.aborted) {
            reportedError = true;
            streamOptions.onError?.(
              err instanceof Error
                ? err
                : new Error('Local model progress stream disconnected.'),
            );
          }
        } finally {
          if (reader) {
            try {
              if (controller.signal.aborted || reportedError) {
                await reader
                  .cancel(
                    controller.signal.aborted ? 'UNSUBSCRIBED' : 'STREAM_ERROR',
                  )
                  .catch(() => {});
              }
            } finally {
              reader.releaseLock();
            }
          }
          cleanupExternalSignal();
          if (!controller.signal.aborted && !reportedError) {
            streamOptions.onClose?.();
          }
        }
      })();

      return () => {
        if (!controller.signal.aborted) {
          controller.abort('UNSUBSCRIBED');
        }
        cleanupExternalSignal();
      };
    },
  };
}
