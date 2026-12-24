import { constants as fsConstants, promises as fsPromises } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PINNED_EMBEDDING_GEMMA2_MANIFEST,
  normalizeAndValidateRelativeAssetPath,
  validateLocalModelManifest,
  verifyAssetBytesAgainstEntry,
  type LocalModelAssetEntry,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';

export type LocalDiskSourceKind =
  | 'configured-local-dir'
  | 'portable-home-local-dir'
  | 'managed-local-dir';

export interface LocalDiskSourceDescriptor {
  readonly kind: LocalDiskSourceKind;
  readonly label: string;
  readonly readOnly: boolean;
  readonly rootPath: string;
  readonly configuredByEnv: boolean;
}

export interface LocalModelFsOptions {
  readonly manifest?: LocalModelManifest;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homedir?: string;
  readonly platform?: NodeJS.Platform;
  readonly forceRehash?: boolean;
}

export interface SanitizedLocalSourceSummary {
  readonly kind: LocalDiskSourceKind;
  readonly label: string;
  readonly readOnly: boolean;
  readonly exists: boolean;
  readonly complete: boolean;
  readonly verifiedFiles: readonly string[];
  readonly missingOrInvalidFiles: readonly string[];
  readonly verifiedBytes: number;
  readonly totalBytesRequired: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export interface LocalModelDirectoryStatusReport {
  readonly manifestModelId: string;
  readonly manifestRevision: string;
  readonly activeSource: SanitizedLocalSourceSummary | null;
  readonly managedSource: SanitizedLocalSourceSummary;
  readonly candidates: readonly SanitizedLocalSourceSummary[];
}

export type LocalAssetReadOutcome =
  | {
      readonly ok: true;
      readonly sourceKind: LocalDiskSourceKind;
      readonly sourceLabel: string;
      readonly readOnly: boolean;
      readonly entry: LocalModelAssetEntry;
      readonly bytes: Uint8Array;
    }
  | {
      readonly ok: false;
      readonly status: 400 | 403 | 404 | 409 | 500;
      readonly errorCode: string;
      readonly errorMessage: string;
    };

interface MemoizedRootVerification {
  readonly fingerprint: string;
  readonly verifiedFiles: readonly string[];
  readonly missingOrInvalidFiles: readonly string[];
  readonly verifiedBytes: number;
  readonly complete: boolean;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

interface MemoizedFileVerification {
  readonly statFingerprint: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly gitBlobSha1: string;
}

export const MAX_ROOT_VERIFICATION_MEMO_ENTRIES = 32 as const;
export const MAX_FILE_VERIFICATION_MEMO_ENTRIES = 256 as const;

const rootVerificationMemo = new Map<string, MemoizedRootVerification>();
const fileVerificationMemo = new Map<string, MemoizedFileVerification>();
let memoEpoch = 0;

function buildStatFingerprint(stat: import('node:fs').Stats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${stat.mode}`;
}

function getBoundedMemoEntry<T>(
  map: Map<string, T>,
  key: string,
): T | undefined {
  const value = map.get(key);
  if (value === undefined) {
    return undefined;
  }
  map.delete(key);
  map.set(key, value);
  return value;
}

function setBoundedMemoEntry<T>(
  map: Map<string, T>,
  key: string,
  value: T,
  maxEntries: number,
): void {
  if (map.has(key)) {
    map.delete(key);
  }
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    map.delete(oldestKey);
  }
}

function buildFileVerificationMemoKey(
  rootRealPath: string,
  manifestRevision: string,
  assetPath: string,
): string {
  return `${rootRealPath}|${manifestRevision}|${assetPath}`;
}

function evictFileVerificationMemoForRoot(rootPath: string): void {
  const prefix = `${rootPath}|`;
  for (const key of fileVerificationMemo.keys()) {
    if (key.startsWith(prefix)) {
      fileVerificationMemo.delete(key);
    }
  }
}

export function clearLocalModelFsMemoForTests(): void {
  memoEpoch += 1;
  rootVerificationMemo.clear();
  fileVerificationMemo.clear();
}

export function getLocalModelFsMemoStatsForTests(): {
  readonly rootEntries: number;
  readonly fileEntries: number;
} {
  return {
    rootEntries: rootVerificationMemo.size,
    fileEntries: fileVerificationMemo.size,
  };
}

/**
 * Resolves the OS-portable app-owned revision-specific cache directory
 * (`<cacheRoot>/TermForge/local-models/<modelId>/<revision>`), never hardcoding
 * a user literal home path.
 */
export function resolveDefaultAppOwnedModelDir(
  manifest: LocalModelManifest = PINNED_EMBEDDING_GEMMA2_MANIFEST,
  options?: {
    readonly homedir?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly platform?: NodeJS.Platform;
  },
): string {
  const homedir = options?.homedir ?? os.homedir();
  const env = options?.env ?? process.env;
  const platform = options?.platform ?? process.platform;

  const customAppCache = env.TERMFORGE_APP_MODEL_CACHE_ROOT?.trim();
  if (customAppCache) {
    if (!path.isAbsolute(customAppCache)) {
      throw new Error('TERMFORGE_APP_MODEL_CACHE_ROOT must be an absolute path.');
    }
    return path.resolve(
      customAppCache,
      'local-models',
      manifest.modelId,
      manifest.revision,
    );
  }

  let cacheBase: string;
  if (platform === 'darwin') {
    cacheBase = path.join(homedir, 'Library', 'Caches', 'TermForge');
  } else if (platform === 'win32') {
    const localAppData =
      env.LOCALAPPDATA?.trim() || path.join(homedir, 'AppData', 'Local');
    cacheBase = path.join(localAppData, 'TermForge');
  } else {
    const xdgCache = env.XDG_CACHE_HOME?.trim() || path.join(homedir, '.cache');
    cacheBase = path.join(xdgCache, 'termforge');
  }

  return path.join(cacheBase, 'local-models', manifest.modelId, manifest.revision);
}

/**
 * Ensures we NEVER scan, read, copy, or modify the VIP SafeTensors folder
 * (`~/embeddinggemma-2`).
 */
export function isForbiddenVipDirectory(
  candidatePath: string,
  homedir: string = os.homedir(),
): boolean {
  const resolved = path.resolve(candidatePath);
  const vipHomeDir = path.resolve(homedir, 'embeddinggemma-2');
  const baseName = path.basename(resolved);
  return resolved === vipHomeDir || baseName === 'embeddinggemma-2';
}

export function resolveLocalModelSourceCandidates(
  options?: LocalModelFsOptions,
): {
  readonly candidates: LocalDiskSourceDescriptor[];
  readonly blockedConfigError: string | null;
} {
  const manifest = options?.manifest ?? PINNED_EMBEDDING_GEMMA2_MANIFEST;
  const env = options?.env ?? process.env;
  const homedir = options?.homedir ?? os.homedir();
  const platform = options?.platform ?? process.platform;

  const candidates: LocalDiskSourceDescriptor[] = [];
  let blockedConfigError: string | null = null;

  const configuredRaw = env.TERMFORGE_LOCAL_MODEL_DIR?.trim();
  if (configuredRaw) {
    if (!path.isAbsolute(configuredRaw)) {
      blockedConfigError =
        'Configured TERMFORGE_LOCAL_MODEL_DIR must be an absolute path.';
    } else if (isForbiddenVipDirectory(configuredRaw, homedir)) {
      blockedConfigError =
        'Configured local model directory points to the protected SafeTensors directory and was blocked.';
    } else {
      candidates.push({
        kind: 'configured-local-dir',
        label: 'Existing local model (TERMFORGE_LOCAL_MODEL_DIR)',
        readOnly: true,
        rootPath: path.resolve(configuredRaw),
        configuredByEnv: true,
      });
    }
  }

  const portableHomeDir = path.resolve(homedir, 'embeddinggemma-2-onnx');
  if (!candidates.some((c) => c.rootPath === portableHomeDir)) {
    candidates.push({
      kind: 'portable-home-local-dir',
      label: 'Existing local model (~/embeddinggemma-2-onnx)',
      readOnly: true,
      rootPath: portableHomeDir,
      configuredByEnv: false,
    });
  }

  const managedDir = resolveDefaultAppOwnedModelDir(manifest, {
    homedir,
    env,
    platform,
  });
  if (!candidates.some((c) => c.rootPath === managedDir)) {
    candidates.push({
      kind: 'managed-local-dir',
      label: 'Managed local installation (TermForge app cache)',
      readOnly: false,
      rootPath: managedDir,
      configuredByEnv: false,
    });
  }

  return { candidates, blockedConfigError };
}

/**
 * Validates raw asset key from HTTP query/caller BEFORE joining to any filesystem path.
 * Rejects path traversal, URL-encoded dots/slashes, backslashes, and unlisted assets.
 */
export function resolveManifestEntryForAssetKey(
  manifest: LocalModelManifest,
  rawKey: string,
):
  | { ok: true; entry: LocalModelAssetEntry }
  | { ok: false; errorCode: string; errorMessage: string } {
  const manifestCheck = validateLocalModelManifest(manifest);
  if (!manifestCheck.valid) {
    return {
      ok: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage: manifestCheck.errorMessage ?? 'Manifest is not admitted.',
    };
  }

  if (typeof rawKey !== 'string' || rawKey.includes('%')) {
    return {
      ok: false,
      errorCode: 'INVALID_ASSET_KEY',
      errorMessage: 'Rejected malformed or encoded model asset key.',
    };
  }

  const normalized = normalizeAndValidateRelativeAssetPath(rawKey);
  if (!normalized.ok) {
    return {
      ok: false,
      errorCode: 'INVALID_ASSET_KEY',
      errorMessage: normalized.error,
    };
  }

  const entry = manifest.assets.find((item) => item.path === normalized.relativePath);
  if (!entry) {
    return {
      ok: false,
      errorCode: 'UNLISTED_ASSET_KEY',
      errorMessage: `Asset "${normalized.relativePath}" is not in the pinned manifest allowlist.`,
    };
  }

  return { ok: true, entry };
}

async function resolveVerifiedRootDirectory(
  rootPath: string,
  homedir: string,
): Promise<
  | { ok: true; rootRealPath: string }
  | { ok: false; errorCode: string; errorMessage: string }
> {
  if (isForbiddenVipDirectory(rootPath, homedir)) {
    return {
      ok: false,
      errorCode: 'FORBIDDEN_VIP_DIRECTORY',
      errorMessage: 'Protected SafeTensors folder cannot be inspected.',
    };
  }

  try {
    const rootStat = await fsPromises.lstat(rootPath);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      return {
        ok: false,
        errorCode: 'INVALID_MODEL_DIRECTORY',
        errorMessage: 'Configured local model root must be a real directory.',
      };
    }
    const rootRealPath = await fsPromises.realpath(rootPath);
    if (isForbiddenVipDirectory(rootRealPath, homedir)) {
      return {
        ok: false,
        errorCode: 'FORBIDDEN_VIP_DIRECTORY',
        errorMessage: 'Protected SafeTensors folder cannot be inspected.',
      };
    }
    return { ok: true, rootRealPath };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return {
        ok: false,
        errorCode: 'DIRECTORY_NOT_FOUND',
        errorMessage: 'Local model directory is not present.',
      };
    }
    return {
      ok: false,
      errorCode: 'DIRECTORY_INACCESSIBLE',
      errorMessage: 'Local model directory could not be inspected.',
    };
  }
}

async function resolveSafeLeafTarget(
  rootRealPath: string,
  relativePath: string,
): Promise<
  | { ok: true; leafRealPath: string; stat: import('node:fs').Stats }
  | { ok: false; errorCode: string; errorMessage: string }
> {
  const segments = relativePath.split('/');
  let current = rootRealPath;

  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i]!;
    current = path.join(current, segment);
    let st: import('node:fs').Stats;
    try {
      st = await fsPromises.lstat(current);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      return {
        ok: false,
        errorCode: code === 'ENOENT' ? 'ASSET_MISSING' : 'ASSET_INACCESSIBLE',
        errorMessage:
          code === 'ENOENT'
            ? `Model asset "${relativePath}" is missing.`
            : `Model asset "${relativePath}" cannot be accessed.`,
      };
    }

    if (st.isSymbolicLink()) {
      return {
        ok: false,
        errorCode: 'SYMLINK_REJECTED',
        errorMessage: `Symbolic links are not permitted for "${relativePath}".`,
      };
    }

    const isLast = i === segments.length - 1;
    if (!isLast && !st.isDirectory()) {
      return {
        ok: false,
        errorCode: 'INVALID_ASSET_PARENT',
        errorMessage: `Parent path for "${relativePath}" is not a directory.`,
      };
    }
    if (isLast && !st.isFile()) {
      return {
        ok: false,
        errorCode: 'NON_REGULAR_FILE',
        errorMessage: `Model asset "${relativePath}" is not a regular file.`,
      };
    }
  }

  const leafRealPath = await fsPromises.realpath(current);
  const expectedPath = path.join(rootRealPath, ...segments);
  if (
    leafRealPath !== expectedPath ||
    !leafRealPath.startsWith(rootRealPath + path.sep)
  ) {
    return {
      ok: false,
      errorCode: 'PATH_ESCAPE_BLOCKED',
      errorMessage: `Model asset "${relativePath}" escapes canonical root containment.`,
    };
  }

  const finalStat = await fsPromises.lstat(leafRealPath);
  return { ok: true, leafRealPath, stat: finalStat };
}

/**
 * Safely opens a single manifest asset descriptor (`O_RDONLY | O_NOFOLLOW`),
 * enforces exact expected size before allocating, detects check/read substitution,
 * and validates SHA-256 + Git blob SHA-1 digests.
 */
export async function readAndVerifyLocalAssetFromRoot(
  rootPath: string,
  entry: LocalModelAssetEntry,
  options?: { readonly homedir?: string },
): Promise<
  | { ok: true; bytes: Uint8Array; statFingerprint: string }
  | { ok: false; errorCode: string; errorMessage: string }
> {
  const homedir = options?.homedir ?? os.homedir();
  const rootCheck = await resolveVerifiedRootDirectory(rootPath, homedir);
  if (!rootCheck.ok) {
    return rootCheck;
  }

  const targetCheck = await resolveSafeLeafTarget(
    rootCheck.rootRealPath,
    entry.path,
  );
  if (!targetCheck.ok) {
    return targetCheck;
  }

  const openFlags =
    fsConstants.O_RDONLY |
    (typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0);

  let handle: fsPromises.FileHandle | null = null;
  try {
    handle = await fsPromises.open(targetCheck.leafRealPath, openFlags);
    const statBefore = await handle.stat();

    if (!statBefore.isFile()) {
      return {
        ok: false,
        errorCode: 'NON_REGULAR_FILE',
        errorMessage: `Model asset "${entry.path}" is not a regular file.`,
      };
    }

    if (statBefore.size !== entry.sizeBytes) {
      return {
        ok: false,
        errorCode: 'SIZE_MISMATCH',
        errorMessage: `Model asset "${entry.path}" size mismatch: expected ${entry.sizeBytes} bytes, found ${statBefore.size} bytes.`,
      };
    }

    const buffer = new Uint8Array(entry.sizeBytes);
    let offset = 0;
    while (offset < entry.sizeBytes) {
      const { bytesRead } = await handle.read(
        buffer,
        offset,
        entry.sizeBytes - offset,
        offset,
      );
      if (bytesRead === 0) {
        return {
          ok: false,
          errorCode: 'SIZE_MISMATCH',
          errorMessage: `Model asset "${entry.path}" truncated during read.`,
        };
      }
      offset += bytesRead;
    }

    const eofProbe = new Uint8Array(1);
    const extraRead = await handle.read(eofProbe, 0, 1, entry.sizeBytes);
    if (extraRead.bytesRead > 0) {
      return {
        ok: false,
        errorCode: 'FILE_CHANGED_DURING_READ',
        errorMessage: `Model asset "${entry.path}" grew while reading.`,
      };
    }

    const statAfter = await handle.stat();
    const statFingerprint = buildStatFingerprint(statAfter);
    if (statFingerprint !== buildStatFingerprint(statBefore)) {
      return {
        ok: false,
        errorCode: 'FILE_CHANGED_DURING_READ',
        errorMessage: `Model asset "${entry.path}" changed on disk during verification.`,
      };
    }

    let pathStatAfter: import('node:fs').Stats;
    try {
      pathStatAfter = await fsPromises.lstat(targetCheck.leafRealPath);
    } catch {
      return {
        ok: false,
        errorCode: 'FILE_CHANGED_DURING_READ',
        errorMessage: `Model asset "${entry.path}" disappeared on disk during verification.`,
      };
    }
    if (pathStatAfter.isSymbolicLink()) {
      return {
        ok: false,
        errorCode: 'SYMLINK_REJECTED',
        errorMessage: `Symbolic links are not permitted for "${entry.path}".`,
      };
    }
    if (
      !pathStatAfter.isFile() ||
      buildStatFingerprint(pathStatAfter) !== statFingerprint
    ) {
      return {
        ok: false,
        errorCode: 'FILE_CHANGED_DURING_READ',
        errorMessage: `Model asset "${entry.path}" was replaced on disk during verification.`,
      };
    }

    const digestResult = await verifyAssetBytesAgainstEntry(entry, buffer, {
      verifyGitBlobSha1: entry.storageKind === 'git-blob',
    });
    if (!digestResult.ok) {
      return {
        ok: false,
        errorCode: digestResult.reason ?? 'DIGEST_MISMATCH',
        errorMessage:
          digestResult.errorMessage ?? `Integrity verification failed for "${entry.path}".`,
      };
    }

    return { ok: true, bytes: buffer, statFingerprint };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ELOOP') {
      return {
        ok: false,
        errorCode: 'SYMLINK_REJECTED',
        errorMessage: `Symbolic links are not permitted for "${entry.path}".`,
      };
    }
    return {
      ok: false,
      errorCode: 'ASSET_READ_FAILED',
      errorMessage: `Failed reading model asset "${entry.path}".`,
    };
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function inspectSingleLocalSourceDirectory(
  descriptor: LocalDiskSourceDescriptor,
  options?: LocalModelFsOptions,
): Promise<SanitizedLocalSourceSummary> {
  const manifest = options?.manifest ?? PINNED_EMBEDDING_GEMMA2_MANIFEST;
  const homedir = options?.homedir ?? os.homedir();
  const epochAtStart = memoEpoch;
  const rootCheck = await resolveVerifiedRootDirectory(descriptor.rootPath, homedir);

  if (!rootCheck.ok) {
    const resolvedRoot = path.resolve(descriptor.rootPath);
    rootVerificationMemo.delete(resolvedRoot);
    evictFileVerificationMemoForRoot(resolvedRoot);
    return {
      kind: descriptor.kind,
      label: descriptor.label,
      readOnly: descriptor.readOnly,
      exists: rootCheck.errorCode !== 'DIRECTORY_NOT_FOUND',
      complete: false,
      verifiedFiles: [],
      missingOrInvalidFiles: manifest.assets.map((a) => a.path),
      verifiedBytes: 0,
      totalBytesRequired: manifest.totalRequiredBytes,
      errorCode:
        rootCheck.errorCode === 'DIRECTORY_NOT_FOUND' ? null : rootCheck.errorCode,
      errorMessage:
        rootCheck.errorCode === 'DIRECTORY_NOT_FOUND'
          ? null
          : rootCheck.errorMessage,
    };
  }

  // First pass: non-recursive exact-allowlist stat fingerprint to avoid re-hashing
  // 174 MB weights on every UI render unless the filesystem changed or forceRehash=true.
  const statTokens: string[] = [];
  const leafChecks: Array<
    | { readonly ok: true; readonly statFingerprint: string }
    | { readonly ok: false; readonly errorCode: string; readonly errorMessage: string }
  > = [];
  let allSizesExact = true;
  for (const entry of manifest.assets) {
    const target = await resolveSafeLeafTarget(rootCheck.rootRealPath, entry.path);
    if (!target.ok) {
      allSizesExact = false;
      statTokens.push(`${entry.path}:missing:${target.errorCode}`);
      leafChecks.push({
        ok: false,
        errorCode: target.errorCode,
        errorMessage: target.errorMessage,
      });
    } else if (target.stat.size !== entry.sizeBytes) {
      allSizesExact = false;
      statTokens.push(`${entry.path}:size:${target.stat.size}`);
      leafChecks.push({
        ok: false,
        errorCode: 'SIZE_MISMATCH',
        errorMessage: `Model asset "${entry.path}" size mismatch: expected ${entry.sizeBytes} bytes, found ${target.stat.size} bytes.`,
      });
    } else {
      const statFingerprint = buildStatFingerprint(target.stat);
      statTokens.push(`${entry.path}:${statFingerprint}`);
      leafChecks.push({
        ok: true,
        statFingerprint,
      });
    }
  }

  const fingerprint = `${rootCheck.rootRealPath}|${manifest.revision}|${statTokens.join('|')}`;
  if (!options?.forceRehash && allSizesExact) {
    const cached = getBoundedMemoEntry(
      rootVerificationMemo,
      rootCheck.rootRealPath,
    );
    if (cached && cached.fingerprint === fingerprint && cached.complete) {
      return {
        kind: descriptor.kind,
        label: descriptor.label,
        readOnly: descriptor.readOnly,
        exists: true,
        complete: cached.complete,
        verifiedFiles: cached.verifiedFiles,
        missingOrInvalidFiles: cached.missingOrInvalidFiles,
        verifiedBytes: cached.verifiedBytes,
        totalBytesRequired: manifest.totalRequiredBytes,
        errorCode: cached.errorCode,
        errorMessage: cached.errorMessage,
      };
    }
  }

  if (options?.forceRehash) {
    rootVerificationMemo.delete(rootCheck.rootRealPath);
  }

  // Sequential full descriptor + SHA-256 (+ Git blob SHA-1) verification (no unbounded RAM),
  // reusing per-file verified memo entries when stat fingerprints are unchanged and forceRehash is false.
  const verifiedFiles: string[] = [];
  const missingOrInvalidFiles: string[] = [];
  const verifiedStatTokens = [...statTokens];
  let verifiedBytes = 0;
  let firstErrorCode: string | null = null;
  let firstErrorMessage: string | null = null;

  for (let i = 0; i < manifest.assets.length; i += 1) {
    const entry = manifest.assets[i]!;
    const leafCheck = leafChecks[i]!;
    const fileMemoKey = buildFileVerificationMemoKey(
      rootCheck.rootRealPath,
      manifest.revision,
      entry.path,
    );

    if (options?.forceRehash) {
      fileVerificationMemo.delete(fileMemoKey);
    }

    if (!leafCheck.ok) {
      fileVerificationMemo.delete(fileMemoKey);
      missingOrInvalidFiles.push(entry.path);
      if (!firstErrorCode && leafCheck.errorCode !== 'ASSET_MISSING') {
        firstErrorCode = leafCheck.errorCode;
        firstErrorMessage = leafCheck.errorMessage;
      }
      continue;
    }

    if (!options?.forceRehash) {
      const cachedFile = getBoundedMemoEntry(fileVerificationMemo, fileMemoKey);
      if (
        cachedFile &&
        cachedFile.statFingerprint === leafCheck.statFingerprint &&
        cachedFile.sizeBytes === entry.sizeBytes &&
        cachedFile.sha256 === entry.sha256 &&
        cachedFile.gitBlobSha1 === (entry.gitBlobSha1 ?? '')
      ) {
        verifiedFiles.push(entry.path);
        verifiedBytes += entry.sizeBytes;
        continue;
      }
      if (cachedFile) {
        fileVerificationMemo.delete(fileMemoKey);
      }
    }

    const readRes = await readAndVerifyLocalAssetFromRoot(
      descriptor.rootPath,
      entry,
      { homedir },
    );
    if (readRes.ok) {
      verifiedStatTokens[i] = `${entry.path}:${readRes.statFingerprint}`;
      if (memoEpoch === epochAtStart) {
        setBoundedMemoEntry(
          fileVerificationMemo,
          fileMemoKey,
          {
            statFingerprint: readRes.statFingerprint,
            sizeBytes: entry.sizeBytes,
            sha256: entry.sha256,
            gitBlobSha1: entry.gitBlobSha1 ?? '',
          },
          MAX_FILE_VERIFICATION_MEMO_ENTRIES,
        );
      }
      verifiedFiles.push(entry.path);
      verifiedBytes += entry.sizeBytes;
    } else {
      fileVerificationMemo.delete(fileMemoKey);
      missingOrInvalidFiles.push(entry.path);
      if (!firstErrorCode && readRes.errorCode !== 'ASSET_MISSING') {
        firstErrorCode = readRes.errorCode;
        firstErrorMessage = readRes.errorMessage;
      }
    }
  }

  const complete = missingOrInvalidFiles.length === 0;
  if (complete && memoEpoch === epochAtStart) {
    const verifiedFingerprint = `${rootCheck.rootRealPath}|${manifest.revision}|${verifiedStatTokens.join('|')}`;
    setBoundedMemoEntry(
      rootVerificationMemo,
      rootCheck.rootRealPath,
      {
        fingerprint: verifiedFingerprint,
        verifiedFiles,
        missingOrInvalidFiles,
        verifiedBytes,
        complete: true,
        errorCode: null,
        errorMessage: null,
      },
      MAX_ROOT_VERIFICATION_MEMO_ENTRIES,
    );
  } else {
    rootVerificationMemo.delete(rootCheck.rootRealPath);
  }

  return {
    kind: descriptor.kind,
    label: descriptor.label,
    readOnly: descriptor.readOnly,
    exists: true,
    complete,
    verifiedFiles,
    missingOrInvalidFiles,
    verifiedBytes,
    totalBytesRequired: manifest.totalRequiredBytes,
    errorCode: firstErrorCode,
    errorMessage: firstErrorMessage,
  };
}

/**
 * Inspects local model directories in priority order:
 * 1. TERMFORGE_LOCAL_MODEL_DIR (read-only)
 * 2. ~/embeddinggemma-2-onnx (read-only)
 * 3. App-owned revision-specific directory (managed/writable)
 */
export async function inspectAllLocalModelSources(
  options?: LocalModelFsOptions,
): Promise<LocalModelDirectoryStatusReport> {
  const manifest = options?.manifest ?? PINNED_EMBEDDING_GEMMA2_MANIFEST;
  const manifestCheck = validateLocalModelManifest(manifest);
  const { candidates, blockedConfigError } =
    resolveLocalModelSourceCandidates(options);

  const summaries: SanitizedLocalSourceSummary[] = [];
  let activeSource: SanitizedLocalSourceSummary | null = null;
  let managedSource: SanitizedLocalSourceSummary | null = null;

  if (!manifestCheck.valid) {
    const fallbackManaged: SanitizedLocalSourceSummary = {
      kind: 'managed-local-dir',
      label: 'Managed local installation (TermForge app cache)',
      readOnly: false,
      exists: false,
      complete: false,
      verifiedFiles: [],
      missingOrInvalidFiles: manifest.assets.map((a) => a.path),
      verifiedBytes: 0,
      totalBytesRequired: manifest.totalRequiredBytes,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage: manifestCheck.errorMessage ?? 'Manifest is not admitted.',
    };
    return {
      manifestModelId: manifest.modelId,
      manifestRevision: manifest.revision,
      activeSource: null,
      managedSource: fallbackManaged,
      candidates: [fallbackManaged],
    };
  }

  if (blockedConfigError) {
    summaries.push({
      kind: 'configured-local-dir',
      label: 'Existing local model (TERMFORGE_LOCAL_MODEL_DIR)',
      readOnly: true,
      exists: false,
      complete: false,
      verifiedFiles: [],
      missingOrInvalidFiles: manifest.assets.map((a) => a.path),
      verifiedBytes: 0,
      totalBytesRequired: manifest.totalRequiredBytes,
      errorCode: 'INVALID_CONFIGURED_LOCAL_DIR',
      errorMessage: blockedConfigError,
    });
  }

  for (const candidate of candidates) {
    const summary = await inspectSingleLocalSourceDirectory(candidate, options);
    summaries.push(summary);
    if (candidate.kind === 'managed-local-dir') {
      managedSource = summary;
    }
    if (!activeSource && summary.complete) {
      activeSource = summary;
    }
  }

  return {
    manifestModelId: manifest.modelId,
    manifestRevision: manifest.revision,
    activeSource,
    managedSource:
      managedSource ??
      summaries.find((s) => s.kind === 'managed-local-dir') ??
      summaries[summaries.length - 1]!,
    candidates: summaries,
  };
}

/**
 * Resolves and reads one verified asset from the highest-priority complete local
 * source without trusting cached markers and without falling back to unverified files.
 */
export async function readAssetFromPriorityLocalSource(
  rawAssetKey: string,
  options?: LocalModelFsOptions,
): Promise<LocalAssetReadOutcome> {
  const manifest = options?.manifest ?? PINNED_EMBEDDING_GEMMA2_MANIFEST;
  const keyCheck = resolveManifestEntryForAssetKey(manifest, rawAssetKey);
  if (!keyCheck.ok) {
    return {
      ok: false,
      status: keyCheck.errorCode === 'UNLISTED_ASSET_KEY' ? 404 : 400,
      errorCode: keyCheck.errorCode,
      errorMessage: keyCheck.errorMessage,
    };
  }

  const report = await inspectAllLocalModelSources(options);
  if (!report.activeSource) {
    return {
      ok: false,
      status: 404,
      errorCode: 'NO_COMPLETE_LOCAL_SOURCE',
      errorMessage:
        'No complete, verified local model directory is currently available.',
    };
  }

  const { candidates } = resolveLocalModelSourceCandidates(options);
  const activeDescriptor = candidates.find(
    (c) => c.kind === report.activeSource!.kind,
  );
  if (!activeDescriptor) {
    return {
      ok: false,
      status: 404,
      errorCode: 'NO_COMPLETE_LOCAL_SOURCE',
      errorMessage: 'Active local model source is no longer available.',
    };
  }

  const readRes = await readAndVerifyLocalAssetFromRoot(
    activeDescriptor.rootPath,
    keyCheck.entry,
    { homedir: options?.homedir },
  );
  if (!readRes.ok) {
    memoEpoch += 1;
    rootVerificationMemo.clear();
    fileVerificationMemo.clear();
    return {
      ok: false,
      status: readRes.errorCode === 'ASSET_MISSING' ? 404 : 409,
      errorCode: readRes.errorCode,
      errorMessage: readRes.errorMessage,
    };
  }

  return {
    ok: true,
    sourceKind: activeDescriptor.kind,
    sourceLabel: activeDescriptor.label,
    readOnly: activeDescriptor.readOnly,
    entry: keyCheck.entry,
    bytes: readRes.bytes,
  };
}
