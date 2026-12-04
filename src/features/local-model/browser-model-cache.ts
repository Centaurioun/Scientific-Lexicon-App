import { z } from 'zod';
import {
  normalizeAndValidateRelativeAssetPath,
  validateLocalModelManifest,
  verifyAssetBytesAgainstEntry,
  type LocalModelAssetEntry,
  type LocalModelManifest,
  type SubtleCryptoDigestLike,
} from '@/domain/local-model-manifest';
import type {
  LocalModelAssetReadResult,
  LocalModelQuotaEstimate,
} from './local-model-types';

export const TERMFORGE_MODEL_CACHE_PREFIX = 'termforge-local-model-' as const;
export const TERMFORGE_CACHE_KEY_ORIGIN = 'https://termforge.local' as const;
export const INSTALL_MARKER_FILENAME = '__termforge_install_marker__.json' as const;
export const QUOTA_SAFETY_MARGIN_BYTES = 16 * 1024 * 1024; // 16 MiB headroom

export const LocalModelInstallMarkerSchema = z
  .object({
    markerVersion: z.literal('fc04-install-marker-v1'),
    manifestVersion: z.literal('fc04-local-model-v1'),
    modelId: z.string().min(1),
    repoId: z.string().min(1),
    revision: z.string().regex(/^[0-9a-f]{40}$/),
    totalRequiredBytes: z.number().int().positive(),
    assetCount: z.number().int().positive(),
    assetPaths: z.array(z.string().min(1)).min(1),
    completedAtIso: z.string().min(1),
  })
  .strict();

export type LocalModelInstallMarker = z.infer<typeof LocalModelInstallMarkerSchema>;

export interface CacheResponseLike {
  readonly ok: boolean;
  readonly headers?: {
    get(name: string): string | null;
  };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface CacheInstanceLike {
  match(request: string): Promise<CacheResponseLike | undefined>;
  put(request: string, response: Response | CacheResponseLike): Promise<void>;
  delete(request: string): Promise<boolean>;
}

export interface CacheStorageLike {
  open(cacheName: string): Promise<CacheInstanceLike>;
  delete(cacheName: string): Promise<boolean>;
  keys?(): Promise<string[]>;
  has?(cacheName: string): Promise<boolean>;
}

export interface StorageManagerLike {
  estimate?(): Promise<{ usage?: number; quota?: number }>;
}

export interface NavigatorLocksLike {
  request?<T>(
    name: string,
    optionsOrCallback: { mode?: 'exclusive' | 'shared' } | (() => Promise<T>),
    maybeCallback?: () => Promise<T>,
  ): Promise<T>;
}

export interface BrowserModelCacheEnv {
  readonly isSecureContext?: boolean;
  readonly cacheStorage?: CacheStorageLike | null;
  readonly subtle?: SubtleCryptoDigestLike | null;
  readonly storageManager?: StorageManagerLike | null;
  readonly locks?: NavigatorLocksLike | null;
  readonly nowIso?: () => string;
}

export function resolveRuntimeBrowserCacheEnv(
  override?: BrowserModelCacheEnv,
): BrowserModelCacheEnv {
  if (override) {
    return override;
  }
  const hasWindow = typeof window !== 'undefined';
  const hasNavigator = typeof navigator !== 'undefined';
  let cacheStorage: CacheStorageLike | null = null;
  try {
    if (hasWindow && typeof caches !== 'undefined' && caches) {
      cacheStorage = caches as unknown as CacheStorageLike;
    }
  } catch {
    cacheStorage = null;
  }
  let subtle: SubtleCryptoDigestLike | null = null;
  try {
    if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto?.subtle) {
      subtle = globalThis.crypto.subtle;
    }
  } catch {
    subtle = null;
  }
  let storageManager: StorageManagerLike | null = null;
  try {
    if (hasNavigator && navigator.storage) {
      storageManager = navigator.storage as StorageManagerLike;
    }
  } catch {
    storageManager = null;
  }
  let locks: NavigatorLocksLike | null = null;
  try {
    if (hasNavigator && 'locks' in navigator && navigator.locks) {
      locks = navigator.locks as unknown as NavigatorLocksLike;
    }
  } catch {
    locks = null;
  }
  return {
    isSecureContext: hasWindow ? Boolean(window.isSecureContext) : false,
    cacheStorage,
    subtle,
    storageManager,
    locks,
    nowIso: () => new Date().toISOString(),
  };
}

export function getModelCacheName(manifest: LocalModelManifest): string {
  return `${TERMFORGE_MODEL_CACHE_PREFIX}${manifest.modelId}-${manifest.revision.slice(0, 12)}`;
}

export function buildAssetCacheKey(
  manifest: LocalModelManifest,
  relativePath: string,
): string {
  return `${TERMFORGE_CACHE_KEY_ORIGIN}/local-models/${manifest.modelId}/${manifest.revision}/${relativePath}`;
}

export function buildInstallMarkerCacheKey(manifest: LocalModelManifest): string {
  return `${TERMFORGE_CACHE_KEY_ORIGIN}/local-models/${manifest.modelId}/${manifest.revision}/${INSTALL_MARKER_FILENAME}`;
}

export interface StorageSupportCheck {
  readonly supported: boolean;
  readonly reason: string | null;
}

export function checkBrowserStorageSupport(
  env: BrowserModelCacheEnv,
): StorageSupportCheck {
  if (!env.isSecureContext) {
    return {
      supported: false,
      reason:
        'Browser Cache Storage and WebCrypto model verification require a secure HTTPS or localhost context.',
    };
  }
  if (!env.cacheStorage) {
    return {
      supported: false,
      reason:
        'Browser Cache Storage (window.caches) is unavailable in this browser or privacy mode.',
    };
  }
  if (!env.subtle || typeof env.subtle.digest !== 'function') {
    return {
      supported: false,
      reason:
        'WebCrypto SHA-256 digest verification (crypto.subtle.digest) is unavailable in this environment.',
    };
  }
  return { supported: true, reason: null };
}

export function describeCrossTabCoordination(env: BrowserModelCacheEnv): {
  readonly supportedLocks: boolean;
  readonly note: string;
} {
  if (env.locks && typeof env.locks.request === 'function') {
    return {
      supportedLocks: true,
      note: 'Cross-tab installs/clears coordinate via Web Locks (navigator.locks) plus revision-scoped completion marker verification.',
    };
  }
  return {
    supportedLocks: false,
    note: 'Single in-flight controller active in this tab; Web Locks unavailable here, so cache completeness always requires full asset digest + marker verification.',
  };
}

export async function runWithOptionalCrossTabLock<T>(
  env: BrowserModelCacheEnv,
  lockName: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (env.locks && typeof env.locks.request === 'function') {
    return env.locks.request(lockName, { mode: 'exclusive' }, fn);
  }
  return fn();
}

export async function readStorageQuotaEstimate(
  env: BrowserModelCacheEnv,
  remainingBytesNeeded: number,
): Promise<LocalModelQuotaEstimate> {
  if (!env.storageManager || typeof env.storageManager.estimate !== 'function') {
    return {
      usageBytes: null,
      quotaBytes: null,
      availableBytes: null,
      sufficient: null,
    };
  }

  try {
    const est = await env.storageManager.estimate();
    const quota =
      typeof est?.quota === 'number' && Number.isFinite(est.quota) ? est.quota : null;
    const usage =
      typeof est?.usage === 'number' && Number.isFinite(est.usage) ? est.usage : null;
    const available =
      quota !== null && usage !== null ? Math.max(0, quota - usage) : null;
    const neededWithMargin =
      remainingBytesNeeded > 0 ? remainingBytesNeeded + QUOTA_SAFETY_MARGIN_BYTES : 0;
    const sufficient =
      available !== null ? available >= neededWithMargin : null;

    return {
      usageBytes: usage,
      quotaBytes: quota,
      availableBytes: available,
      sufficient,
    };
  } catch {
    return {
      usageBytes: null,
      quotaBytes: null,
      availableBytes: null,
      sufficient: null,
    };
  }
}

export interface CacheInspectionReport {
  readonly storageSupported: boolean;
  readonly storageSupportReason: string | null;
  readonly cacheExists: boolean;
  readonly complete: boolean;
  readonly repairRequired: boolean;
  readonly markerPresent: boolean;
  readonly markerValid: boolean;
  readonly markerCompletedAtIso: string | null;
  readonly verifiedFiles: readonly string[];
  readonly verifiedBytes: number;
  readonly missingOrInvalidFiles: readonly string[];
  readonly corruptFiles: readonly string[];
}

async function checkCacheExists(
  cacheStorage: CacheStorageLike,
  cacheName: string,
): Promise<boolean> {
  if (typeof cacheStorage.has === 'function') {
    return cacheStorage.has(cacheName);
  }
  if (typeof cacheStorage.keys === 'function') {
    const names = await cacheStorage.keys();
    return names.includes(cacheName);
  }
  return true;
}

export function isInstallMarkerValidForManifest(
  raw: unknown,
  manifest: LocalModelManifest,
): raw is LocalModelInstallMarker {
  const parsed = LocalModelInstallMarkerSchema.safeParse(raw);
  if (!parsed.success) return false;
  const m = parsed.data;
  if (
    m.modelId !== manifest.modelId ||
    m.repoId !== manifest.repoId ||
    m.revision !== manifest.revision ||
    m.totalRequiredBytes !== manifest.totalRequiredBytes ||
    m.assetCount !== manifest.assets.length
  ) {
    return false;
  }
  const expectedPaths = manifest.assets.map((a) => a.path);
  if (m.assetPaths.length !== expectedPaths.length) return false;
  return expectedPaths.every((p, idx) => m.assetPaths[idx] === p);
}

/**
 * Inspects TermForge's model cache namespace without performing any network calls.
 * Verifies every manifest asset (size + SHA-256) and validates the revision-scoped
 * completion marker. Never trusts the marker alone.
 */
export async function inspectModelCacheInventory(
  manifest: LocalModelManifest,
  env: BrowserModelCacheEnv,
): Promise<CacheInspectionReport> {
  const support = checkBrowserStorageSupport(env);
  if (!support.supported || !env.cacheStorage || !env.subtle) {
    return {
      storageSupported: false,
      storageSupportReason: support.reason,
      cacheExists: false,
      complete: false,
      repairRequired: false,
      markerPresent: false,
      markerValid: false,
      markerCompletedAtIso: null,
      verifiedFiles: [],
      verifiedBytes: 0,
      missingOrInvalidFiles: manifest.assets.map((a) => a.path),
      corruptFiles: [],
    };
  }

  const cacheName = getModelCacheName(manifest);
  const cacheExists = await checkCacheExists(env.cacheStorage, cacheName);
  if (!cacheExists) {
    return {
      storageSupported: true,
      storageSupportReason: null,
      cacheExists: false,
      complete: false,
      repairRequired: false,
      markerPresent: false,
      markerValid: false,
      markerCompletedAtIso: null,
      verifiedFiles: [],
      verifiedBytes: 0,
      missingOrInvalidFiles: manifest.assets.map((a) => a.path),
      corruptFiles: [],
    };
  }

  const cache = await env.cacheStorage.open(cacheName);
  const verifiedFiles: string[] = [];
  const missingOrInvalidFiles: string[] = [];
  const corruptFiles: string[] = [];
  let verifiedBytes = 0;

  for (const entry of manifest.assets) {
    const key = buildAssetCacheKey(manifest, entry.path);
    const cachedResponse = await cache.match(key);
    if (!cachedResponse) {
      missingOrInvalidFiles.push(entry.path);
      continue;
    }

    try {
      const arrayBuffer = await cachedResponse.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);
      const check = await verifyAssetBytesAgainstEntry(entry, bytes, {
        subtle: env.subtle,
        verifyGitBlobSha1: false,
      });
      if (!check.ok) {
        corruptFiles.push(entry.path);
        missingOrInvalidFiles.push(entry.path);
        await cache.delete(key);
      } else {
        verifiedFiles.push(entry.path);
        verifiedBytes += entry.sizeBytes;
      }
    } catch {
      corruptFiles.push(entry.path);
      missingOrInvalidFiles.push(entry.path);
      await cache.delete(key);
    }
  }

  let markerPresent = false;
  let markerValid = false;
  let markerCompletedAtIso: string | null = null;

  const markerResponse = await cache.match(buildInstallMarkerCacheKey(manifest));
  if (markerResponse) {
    markerPresent = true;
    try {
      const text = new TextDecoder().decode(await markerResponse.arrayBuffer());
      const parsedJson = JSON.parse(text) as unknown;
      if (isInstallMarkerValidForManifest(parsedJson, manifest)) {
        markerValid = true;
        markerCompletedAtIso = parsedJson.completedAtIso;
      }
    } catch {
      markerValid = false;
    }
  }

  const allAssetsVerified = missingOrInvalidFiles.length === 0;
  const complete = allAssetsVerified && markerValid;
  const repairRequired =
    !complete &&
    (verifiedFiles.length > 0 || corruptFiles.length > 0 || markerPresent);

  return {
    storageSupported: true,
    storageSupportReason: null,
    cacheExists: true,
    complete,
    repairRequired,
    markerPresent,
    markerValid,
    markerCompletedAtIso,
    verifiedFiles,
    verifiedBytes,
    missingOrInvalidFiles,
    corruptFiles,
  };
}

export async function writeVerifiedAssetToCache(
  manifest: LocalModelManifest,
  entry: LocalModelAssetEntry,
  bytes: Uint8Array,
  env: BrowserModelCacheEnv,
): Promise<void> {
  const support = checkBrowserStorageSupport(env);
  if (!support.supported || !env.cacheStorage || !env.subtle) {
    throw new Error(support.reason ?? 'Browser Cache Storage is unavailable.');
  }
  const check = await verifyAssetBytesAgainstEntry(entry, bytes, {
    subtle: env.subtle,
    verifyGitBlobSha1: false,
  });
  if (!check.ok) {
    throw new Error(
      check.errorMessage ?? `Refused to cache unverified asset "${entry.path}".`,
    );
  }

  const cache = await env.cacheStorage.open(getModelCacheName(manifest));
  const payloadCopy =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
      ? bytes.buffer
      : bytes.slice().buffer;

  const response = new Response(payloadCopy, {
    status: 200,
    headers: {
      'content-type': entry.contentType,
      'content-length': String(entry.sizeBytes),
      'x-termforge-model-revision': manifest.revision,
      'x-termforge-asset-path': entry.path,
      'x-termforge-asset-sha256': entry.sha256,
    },
  });
  await cache.put(buildAssetCacheKey(manifest, entry.path), response);
}

export async function writeInstallMarkerToCache(
  manifest: LocalModelManifest,
  env: BrowserModelCacheEnv,
  completedAtIso: string,
): Promise<LocalModelInstallMarker> {
  const support = checkBrowserStorageSupport(env);
  if (!support.supported || !env.cacheStorage) {
    throw new Error(support.reason ?? 'Browser Cache Storage is unavailable.');
  }

  const marker: LocalModelInstallMarker = {
    markerVersion: 'fc04-install-marker-v1',
    manifestVersion: manifest.manifestVersion,
    modelId: manifest.modelId,
    repoId: manifest.repoId,
    revision: manifest.revision,
    totalRequiredBytes: manifest.totalRequiredBytes,
    assetCount: manifest.assets.length,
    assetPaths: manifest.assets.map((a) => a.path),
    completedAtIso,
  };

  const cache = await env.cacheStorage.open(getModelCacheName(manifest));
  const body = JSON.stringify(marker);
  const response = new Response(body, {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'content-length': String(new TextEncoder().encode(body).byteLength),
      'x-termforge-model-revision': manifest.revision,
    },
  });
  await cache.put(buildInstallMarkerCacheKey(manifest), response);
  return marker;
}

export async function deleteInstallMarkerFromCache(
  manifest: LocalModelManifest,
  env: BrowserModelCacheEnv,
): Promise<void> {
  const support = checkBrowserStorageSupport(env);
  if (!support.supported || !env.cacheStorage) return;
  const cacheName = getModelCacheName(manifest);
  const exists = await checkCacheExists(env.cacheStorage, cacheName);
  if (!exists) return;
  const cache = await env.cacheStorage.open(cacheName);
  await cache.delete(buildInstallMarkerCacheKey(manifest));
}

/**
 * Deletes ONLY TermForge's dedicated model Cache Storage namespace.
 * Never deletes unrelated browser caches or canonical IndexedDB data.
 */
export async function clearTermforgeModelCacheNamespace(
  manifest: LocalModelManifest,
  env: BrowserModelCacheEnv,
): Promise<{ deletedCaches: string[] }> {
  if (!env.cacheStorage) {
    return { deletedCaches: [] };
  }
  const targetName = getModelCacheName(manifest);
  const deletedCaches: string[] = [];

  if (typeof env.cacheStorage.keys === 'function') {
    const names = await env.cacheStorage.keys();
    for (const name of names) {
      if (name.startsWith(TERMFORGE_MODEL_CACHE_PREFIX)) {
        const deleted = await env.cacheStorage.delete(name);
        if (deleted) {
          deletedCaches.push(name);
        }
      }
    }
  } else {
    const deleted = await env.cacheStorage.delete(targetName);
    if (deleted) {
      deletedCaches.push(targetName);
    }
  }

  return { deletedCaches };
}

/**
 * Reads and re-verifies a cached asset against the pinned manifest before
 * returning bytes to any caller or future inference runtime.
 */
export async function readValidatedAssetFromCache(
  manifest: LocalModelManifest,
  rawRelativePath: string,
  env: BrowserModelCacheEnv,
): Promise<LocalModelAssetReadResult> {
  const manifestCheck = validateLocalModelManifest(manifest);
  if (!manifestCheck.valid) {
    return {
      ok: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage:
        manifestCheck.errorMessage ?? 'Local model manifest is not admitted.',
    };
  }

  const pathCheck = normalizeAndValidateRelativeAssetPath(rawRelativePath);
  if (!pathCheck.ok) {
    return {
      ok: false,
      errorCode: 'INVALID_ASSET_PATH',
      errorMessage: pathCheck.error,
    };
  }

  const entry = manifest.assets.find((item) => item.path === pathCheck.relativePath);
  if (!entry) {
    return {
      ok: false,
      errorCode: 'UNLISTED_ASSET_PATH',
      errorMessage: `Asset "${pathCheck.relativePath}" is not listed in the pinned manifest.`,
    };
  }

  const support = checkBrowserStorageSupport(env);
  if (!support.supported || !env.cacheStorage || !env.subtle) {
    return {
      ok: false,
      errorCode: 'STORAGE_UNSUPPORTED',
      errorMessage:
        support.reason ?? 'Browser Cache Storage is unavailable in this environment.',
    };
  }

  const cacheName = getModelCacheName(manifest);
  const cacheExists = await checkCacheExists(env.cacheStorage, cacheName);
  if (!cacheExists) {
    return {
      ok: false,
      errorCode: 'NOT_INSTALLED',
      errorMessage: 'Local model files are not installed in browser cache.',
    };
  }

  const cache = await env.cacheStorage.open(cacheName);
  const key = buildAssetCacheKey(manifest, entry.path);
  const cachedResponse = await cache.match(key);
  if (!cachedResponse) {
    return {
      ok: false,
      errorCode: 'ASSET_MISSING',
      errorMessage: `Cached asset "${entry.path}" is missing or was evicted.`,
    };
  }

  try {
    const bytes = new Uint8Array(await cachedResponse.arrayBuffer());
    const verification = await verifyAssetBytesAgainstEntry(entry, bytes, {
      subtle: env.subtle,
      verifyGitBlobSha1: false,
    });
    if (!verification.ok) {
      await cache.delete(key);
      return {
        ok: false,
        errorCode: 'ASSET_CORRUPT',
        errorMessage:
          verification.errorMessage ?? `Cached asset "${entry.path}" failed verification.`,
      };
    }

    return {
      ok: true,
      entry,
      bytes,
      sourceKind: 'browser-cache',
    };
  } catch (err) {
    await cache.delete(key);
    return {
      ok: false,
      errorCode: 'ASSET_CORRUPT',
      errorMessage:
        err instanceof Error
          ? err.message
          : `Failed reading cached asset "${entry.path}".`,
    };
  }
}
