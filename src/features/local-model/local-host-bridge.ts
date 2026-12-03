import {
  LOCAL_MODEL_CUSTOM_HEADER,
  LOCAL_MODEL_CUSTOM_HEADER_VALUE,
} from '@/server/local-model/loopback-guard';
import type {
  LocalDirectorySourceBridge,
  LocalDiskInstallSourceKind,
  LocalHostAssetFetchResult,
  LocalHostBridgeStatus,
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

  const activeSource =
    rawActive && isValidDiskSourceKind(rawActive.kind)
      ? {
          kind: rawActive.kind,
          label: String(rawActive.label ?? 'Existing local model'),
          readOnly: Boolean(rawActive.readOnly),
          verifiedFiles: Array.isArray(rawActive.verifiedFiles)
            ? rawActive.verifiedFiles.map(String)
            : [],
          verifiedBytes: Number(rawActive.verifiedBytes ?? 0),
          totalBytesRequired: Number(rawActive.totalBytesRequired ?? 0),
        }
      : null;

  const rawManaged =
    report?.managedSource && typeof report.managedSource === 'object'
      ? (report.managedSource as Record<string, unknown>)
      : null;

  const managedSource = rawManaged
    ? {
        exists: Boolean(rawManaged.exists),
        complete: Boolean(rawManaged.complete),
        verifiedFiles: Array.isArray(rawManaged.verifiedFiles)
          ? rawManaged.verifiedFiles.map(String)
          : [],
        missingOrInvalidFiles: Array.isArray(rawManaged.missingOrInvalidFiles)
          ? rawManaged.missingOrInvalidFiles.map(String)
          : [],
        verifiedBytes: Number(rawManaged.verifiedBytes ?? 0),
        errorCode:
          typeof rawManaged.errorCode === 'string' ? rawManaged.errorCode : null,
        errorMessage:
          typeof rawManaged.errorMessage === 'string'
            ? rawManaged.errorMessage
            : null,
      }
    : null;

  const rawManagedInstall =
    obj.managedInstall && typeof obj.managedInstall === 'object'
      ? (obj.managedInstall as Record<string, unknown>)
      : null;

  const managedInstall = rawManagedInstall
    ? {
        status: (rawManagedInstall.status ?? 'idle') as NonNullable<
          LocalHostBridgeStatus['managedInstall']
        >['status'],
        currentFilePath:
          typeof rawManagedInstall.currentFilePath === 'string'
            ? rawManagedInstall.currentFilePath
            : null,
        downloadedBytes: Number(rawManagedInstall.downloadedBytes ?? 0),
        verifiedBytes: Number(rawManagedInstall.verifiedBytes ?? 0),
        verifiedFiles: Array.isArray(rawManagedInstall.verifiedFiles)
          ? rawManagedInstall.verifiedFiles.map(String)
          : [],
        missingOrInvalidFiles: Array.isArray(rawManagedInstall.missingOrInvalidFiles)
          ? rawManagedInstall.missingOrInvalidFiles.map(String)
          : [],
        errorCode:
          typeof rawManagedInstall.errorCode === 'string'
            ? rawManagedInstall.errorCode
            : null,
        errorMessage:
          typeof rawManagedInstall.errorMessage === 'string'
            ? rawManagedInstall.errorMessage
            : null,
      }
    : null;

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
  };
}
