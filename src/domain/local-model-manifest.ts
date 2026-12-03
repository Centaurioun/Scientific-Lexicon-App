import { z } from 'zod';

/**
 * FC-B03 (FC04 Part A) — Verified Pinned Local Embedding Model Manifest
 *
 * Metadata only — zero model binaries or weights are stored in Git.
 * Verified directly against Hugging Face Hub revision metadata and config/LFS
 * endpoints for `onnx-community/embeddinggemma-2-ONNX` at commit
 * `daa72c51243991dfcaf9f9137d2c573d8f7790c0`.
 */

export const PINNED_EMBEDDING_MODEL_ID = 'embeddinggemma-2-ONNX-q4-text' as const;
export const PINNED_EMBEDDING_REPO_ID = 'onnx-community/embeddinggemma-2-ONNX' as const;
export const PINNED_EMBEDDING_REVISION =
  'daa72c51243991dfcaf9f9137d2c573d8f7790c0' as const;
export const PINNED_EMBEDDING_QUANTIZATION = 'q4' as const;
export const PINNED_EMBEDDING_DIMENSION = 768 as const;
export const PINNED_HF_ORIGIN = 'https://huggingface.co' as const;
export const PINNED_HF_RESOLVE_BASE =
  `${PINNED_HF_ORIGIN}/${PINNED_EMBEDDING_REPO_ID}/resolve/${PINNED_EMBEDDING_REVISION}` as const;

export const LOCAL_MODEL_ASSET_ROLES = ['runtime', 'provenance'] as const;
export type LocalModelAssetRole = (typeof LOCAL_MODEL_ASSET_ROLES)[number];

export const LOCAL_MODEL_STORAGE_KINDS = ['git-blob', 'lfs'] as const;
export type LocalModelAssetStorageKind = (typeof LOCAL_MODEL_STORAGE_KINDS)[number];

export const LocalModelAssetEntrySchema = z
  .object({
    path: z.string().min(1),
    role: z.enum(LOCAL_MODEL_ASSET_ROLES),
    storageKind: z.enum(LOCAL_MODEL_STORAGE_KINDS),
    sizeBytes: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    gitBlobSha1: z.string().regex(/^[0-9a-f]{40}$/).optional(),
    contentType: z.string().min(1),
    externalDataFor: z.string().min(1).optional(),
    description: z.string().min(1),
  })
  .strict();

export type LocalModelAssetEntry = z.infer<typeof LocalModelAssetEntrySchema>;

export const LocalModelLicenseProvenanceSchema = z
  .object({
    spdxId: z.string().min(1),
    declaredInFiles: z.array(z.string().min(1)).min(1),
    licenseFileInPinnedRepo: z.boolean(),
    upstreamBaseModel: z.string().min(1),
    upstreamLicenseUrl: z.string().url(),
    note: z.string().min(1),
  })
  .strict();

export type LocalModelLicenseProvenance = z.infer<typeof LocalModelLicenseProvenanceSchema>;

export const LocalModelManifestSchema = z
  .object({
    manifestVersion: z.literal('fc04-local-model-v1'),
    modelId: z.string().min(1),
    displayName: z.string().min(1),
    repoId: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
    revision: z.string().regex(/^[0-9a-f]{40}$/),
    resolveBaseUrl: z.string().url(),
    quantization: z.string().min(1),
    modality: z.literal('text-only'),
    embeddingDimension: z.number().int().positive(),
    admitted: z.boolean(),
    blockedReason: z.string().min(1).optional(),
    totalRequiredBytes: z.number().int().positive(),
    runtimeBytes: z.number().int().positive(),
    provenanceBytes: z.number().int().nonnegative(),
    maxSingleAssetBytes: z.number().int().positive(),
    verificationMethod: z.string().min(1),
    provenanceVerifiedIso: z.string().min(1),
    license: LocalModelLicenseProvenanceSchema,
    assets: z.array(LocalModelAssetEntrySchema).min(1),
  })
  .strict();

export type LocalModelManifest = z.infer<typeof LocalModelManifestSchema>;

const SAFE_RELATIVE_ASSET_SEGMENT = /^[A-Za-z0-9._-]+$/;

/**
 * Validates and normalizes a relative model asset path. Rejects empty strings,
 * URL schemes, Windows separators, leading/trailing slashes, query/hash params,
 * `.` / `..` traversal segments, and whitespace/control characters.
 */
export function normalizeAndValidateRelativeAssetPath(
  rawPath: string,
): { ok: true; relativePath: string } | { ok: false; error: string } {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return { ok: false, error: 'Asset path must be a non-empty relative path.' };
  }
  if (
    rawPath.startsWith('/') ||
    rawPath.endsWith('/') ||
    rawPath.includes('\\') ||
    rawPath.includes('?') ||
    rawPath.includes('#') ||
    rawPath.includes('://') ||
    rawPath.includes('\0') ||
    rawPath.trim() !== rawPath
  ) {
    return { ok: false, error: `Rejected unsafe asset path "${rawPath}".` };
  }

  const segments = rawPath.split('/');
  for (const segment of segments) {
    if (
      segment.length === 0 ||
      segment === '.' ||
      segment === '..' ||
      !SAFE_RELATIVE_ASSET_SEGMENT.test(segment)
    ) {
      return { ok: false, error: `Rejected unsafe asset path segment in "${rawPath}".` };
    }
  }

  return { ok: true, relativePath: segments.join('/') };
}

export interface ManifestValidationResult {
  readonly valid: boolean;
  readonly errorCode?: 'ARTIFACT_METADATA_BLOCKED';
  readonly errorMessage?: string;
}

/**
 * Validates that a manifest is explicitly admitted, strictly revision-pinned
 * (no `main`/`latest`/arbitrary URLs), free of path traversal or duplicates,
 * matches exact byte sums, and satisfies ONNX external-data coupling invariants.
 */
export function validateLocalModelManifest(
  manifest: LocalModelManifest,
): ManifestValidationResult {
  const parsed = LocalModelManifestSchema.safeParse(manifest);
  if (!parsed.success) {
    return {
      valid: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage: `Local model manifest failed schema validation: ${parsed.error.issues[0]?.message ?? 'invalid structure'}`,
    };
  }

  if (!manifest.admitted) {
    return {
      valid: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage:
        manifest.blockedReason ??
        'Local model manifest is not admitted (ARTIFACT_METADATA_BLOCKED).',
    };
  }

  const expectedPrefix = `https://huggingface.co/${manifest.repoId}/resolve/${manifest.revision}`;
  const isLocalSyntheticTestOrigin =
    manifest.resolveBaseUrl.startsWith('https://termforge-test.invalid/') &&
    manifest.resolveBaseUrl.endsWith(`/resolve/${manifest.revision}`);

  if (manifest.resolveBaseUrl !== expectedPrefix && !isLocalSyntheticTestOrigin) {
    return {
      valid: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage:
        'Model resolveBaseUrl must be HTTPS and strictly pinned to the 40-character commit revision.',
    };
  }

  const seenPaths = new Set<string>();
  let totalBytes = 0;
  let runtimeBytes = 0;
  let provenanceBytes = 0;
  let maxSingleAssetBytes = 0;

  for (const asset of manifest.assets) {
    const pathCheck = normalizeAndValidateRelativeAssetPath(asset.path);
    if (!pathCheck.ok || pathCheck.relativePath !== asset.path) {
      return {
        valid: false,
        errorCode: 'ARTIFACT_METADATA_BLOCKED',
        errorMessage: pathCheck.ok
          ? `Non-canonical asset path "${asset.path}".`
          : pathCheck.error,
      };
    }

    if (seenPaths.has(asset.path)) {
      return {
        valid: false,
        errorCode: 'ARTIFACT_METADATA_BLOCKED',
        errorMessage: `Duplicate manifest asset path "${asset.path}".`,
      };
    }
    seenPaths.add(asset.path);

    totalBytes += asset.sizeBytes;
    if (asset.role === 'runtime') {
      runtimeBytes += asset.sizeBytes;
    } else {
      provenanceBytes += asset.sizeBytes;
    }
    if (asset.sizeBytes > maxSingleAssetBytes) {
      maxSingleAssetBytes = asset.sizeBytes;
    }

    if (asset.storageKind === 'git-blob' && !asset.gitBlobSha1) {
      return {
        valid: false,
        errorCode: 'ARTIFACT_METADATA_BLOCKED',
        errorMessage: `Git-blob asset "${asset.path}" is missing its verified gitBlobSha1.`,
      };
    }
  }

  if (
    totalBytes !== manifest.totalRequiredBytes ||
    runtimeBytes !== manifest.runtimeBytes ||
    provenanceBytes !== manifest.provenanceBytes ||
    maxSingleAssetBytes !== manifest.maxSingleAssetBytes
  ) {
    return {
      valid: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage: 'Manifest byte totals do not match the sum of enumerated assets.',
    };
  }

  if (seenPaths.has('onnx/model_q4.onnx') && !seenPaths.has('onnx/model_q4.onnx_data')) {
    return {
      valid: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
      errorMessage:
        'ONNX graph onnx/model_q4.onnx requires companion external data onnx/model_q4.onnx_data.',
    };
  }

  for (const asset of manifest.assets) {
    if (asset.externalDataFor && !seenPaths.has(asset.externalDataFor)) {
      return {
        valid: false,
        errorCode: 'ARTIFACT_METADATA_BLOCKED',
        errorMessage: `External data asset "${asset.path}" references missing graph "${asset.externalDataFor}".`,
      };
    }
  }

  return { valid: true };
}

/**
 * Resolves a manifest-allowlisted HTTPS pinned download URL. Fails closed for
 * unadmitted manifests, path traversal, or unknown relative paths.
 */
export function resolvePinnedAssetUrl(
  manifest: LocalModelManifest,
  rawRelativePath: string,
):
  | { ok: true; url: string; entry: LocalModelAssetEntry }
  | { ok: false; errorCode: string; errorMessage: string } {
  const manifestCheck = validateLocalModelManifest(manifest);
  if (!manifestCheck.valid) {
    return {
      ok: false,
      errorCode: manifestCheck.errorCode ?? 'ARTIFACT_METADATA_BLOCKED',
      errorMessage: manifestCheck.errorMessage ?? 'Manifest blocked.',
    };
  }

  const normalized = normalizeAndValidateRelativeAssetPath(rawRelativePath);
  if (!normalized.ok) {
    return {
      ok: false,
      errorCode: 'INVALID_ASSET_PATH',
      errorMessage: normalized.error,
    };
  }

  const entry = manifest.assets.find((item) => item.path === normalized.relativePath);
  if (!entry) {
    return {
      ok: false,
      errorCode: 'UNLISTED_ASSET_PATH',
      errorMessage: `Asset "${normalized.relativePath}" is not in the pinned manifest allowlist.`,
    };
  }

  const url = `${manifest.resolveBaseUrl}/${entry.path}`;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return {
      ok: false,
      errorCode: 'INVALID_ASSET_URL',
      errorMessage: 'Resolved asset URL is malformed.',
    };
  }

  if (parsedUrl.protocol !== 'https:' || !url.includes(manifest.revision)) {
    return {
      ok: false,
      errorCode: 'INVALID_ASSET_URL',
      errorMessage: 'Resolved asset URL must use HTTPS and include the pinned commit revision.',
    };
  }

  return { ok: true, url, entry };
}

export interface SubtleCryptoDigestLike {
  digest(algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer>;
}

function bytesToLowerHex(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function toExactBufferSource(bytes: Uint8Array): BufferSource {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  return bytes as unknown as BufferSource;
}

export async function computeSha256Hex(
  bytes: Uint8Array,
  subtle: SubtleCryptoDigestLike | undefined = globalThis.crypto?.subtle,
): Promise<string> {
  if (!subtle) {
    throw new Error('WebCrypto subtle.digest is unavailable in this environment.');
  }
  const digestBuffer = await subtle.digest('SHA-256', toExactBufferSource(bytes));
  return bytesToLowerHex(digestBuffer);
}

/**
 * Computes standard Git object SHA-1 digest (`"blob <byteLength>\0" + bytes`)
 * for regular Git blob assets (non-LFS files).
 */
export async function computeGitBlobSha1Hex(
  bytes: Uint8Array,
  subtle: SubtleCryptoDigestLike | undefined = globalThis.crypto?.subtle,
): Promise<string> {
  if (!subtle) {
    throw new Error('WebCrypto subtle.digest is unavailable in this environment.');
  }
  const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
  const combined = new Uint8Array(header.byteLength + bytes.byteLength);
  combined.set(header, 0);
  combined.set(bytes, header.byteLength);
  const digestBuffer = await subtle.digest('SHA-1', combined.buffer);
  return bytesToLowerHex(digestBuffer);
}

export interface AssetByteVerificationResult {
  readonly ok: boolean;
  readonly reason?:
    | 'SIZE_MISMATCH'
    | 'SHA256_MISMATCH'
    | 'GIT_BLOB_SHA1_MISMATCH'
    | 'WEBCRYPTO_UNAVAILABLE';
  readonly actualSizeBytes: number;
  readonly expectedSizeBytes: number;
  readonly actualSha256?: string;
  readonly actualGitBlobSha1?: string;
  readonly errorMessage?: string;
}

/**
 * Verifies exact byte size, SHA-256 digest, and (when `entry.storageKind === 'git-blob'`
 * and `verifyGitBlobSha1` is true) Git blob header+bytes SHA-1 before cache admission.
 */
export async function verifyAssetBytesAgainstEntry(
  entry: LocalModelAssetEntry,
  bytes: Uint8Array,
  options?: {
    readonly subtle?: SubtleCryptoDigestLike;
    readonly verifyGitBlobSha1?: boolean;
  },
): Promise<AssetByteVerificationResult> {
  if (bytes.byteLength !== entry.sizeBytes) {
    return {
      ok: false,
      reason: 'SIZE_MISMATCH',
      actualSizeBytes: bytes.byteLength,
      expectedSizeBytes: entry.sizeBytes,
      errorMessage: `Asset "${entry.path}" size mismatch: expected ${entry.sizeBytes} bytes, received ${bytes.byteLength} bytes.`,
    };
  }

  const subtle = options?.subtle ?? globalThis.crypto?.subtle;
  if (!subtle) {
    return {
      ok: false,
      reason: 'WEBCRYPTO_UNAVAILABLE',
      actualSizeBytes: bytes.byteLength,
      expectedSizeBytes: entry.sizeBytes,
      errorMessage: 'WebCrypto SHA-256 digest is unavailable in this browser context.',
    };
  }

  const actualSha256 = await computeSha256Hex(bytes, subtle);
  if (actualSha256 !== entry.sha256) {
    return {
      ok: false,
      reason: 'SHA256_MISMATCH',
      actualSizeBytes: bytes.byteLength,
      expectedSizeBytes: entry.sizeBytes,
      actualSha256,
      errorMessage: `Asset "${entry.path}" SHA-256 verification failed.`,
    };
  }

  let actualGitBlobSha1: string | undefined;
  if (
    options?.verifyGitBlobSha1 &&
    entry.storageKind === 'git-blob' &&
    entry.gitBlobSha1
  ) {
    actualGitBlobSha1 = await computeGitBlobSha1Hex(bytes, subtle);
    if (actualGitBlobSha1 !== entry.gitBlobSha1) {
      return {
        ok: false,
        reason: 'GIT_BLOB_SHA1_MISMATCH',
        actualSizeBytes: bytes.byteLength,
        expectedSizeBytes: entry.sizeBytes,
        actualSha256,
        actualGitBlobSha1,
        errorMessage: `Asset "${entry.path}" Git blob SHA-1 verification failed.`,
      };
    }
  }

  return {
    ok: true,
    actualSizeBytes: bytes.byteLength,
    expectedSizeBytes: entry.sizeBytes,
    actualSha256,
    actualGitBlobSha1,
  };
}

export function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(1)} KiB`;
  const mib = kib / 1024;
  return `${mib.toFixed(1)} MiB (${(bytes / 1_000_000).toFixed(1)} MB)`;
}

/**
 * Authoritative pinned manifest for `onnx-community/embeddinggemma-2-ONNX`
 * text-only Q4 quantized runtime assets + pinned README provenance.
 *
 * Verified live against Hugging Face Hub tree & blob endpoints at revision
 * `daa72c51243991dfcaf9f9137d2c573d8f7790c0`:
 * - Runtime assets: 8 files = 206,700,595 bytes (Q4 ONNX graph + companion external weights + tokenizer + configs)
 * - Provenance card (`README.md`): 1 file = 28,720 bytes
 * - Total downloaded & verified: 9 files = 206,729,315 bytes (~197.15 MiB / 206.73 MB)
 * - Note: A separate `LICENSE` file does NOT exist at this pinned HF revision (HTTP 404).
 *   License attribution (`Apache-2.0`) is carried in the pinned `README.md` YAML frontmatter,
 *   HF card metadata, and upstream base model `google/embeddinggemma-2`.
 */
export const PINNED_EMBEDDING_GEMMA2_MANIFEST: LocalModelManifest = {
  manifestVersion: 'fc04-local-model-v1',
  modelId: PINNED_EMBEDDING_MODEL_ID,
  displayName: 'EmbeddingGemma 2 (ONNX Q4 · Text-only)',
  repoId: PINNED_EMBEDDING_REPO_ID,
  revision: PINNED_EMBEDDING_REVISION,
  resolveBaseUrl: PINNED_HF_RESOLVE_BASE,
  quantization: PINNED_EMBEDDING_QUANTIZATION,
  modality: 'text-only',
  embeddingDimension: PINNED_EMBEDDING_DIMENSION,
  admitted: true,
  runtimeBytes: 206_700_595,
  provenanceBytes: 28_720,
  totalRequiredBytes: 206_729_315,
  maxSingleAssetBytes: 174_028_800,
  verificationMethod:
    'Hugging Face Hub pinned revision tree OIDs + live byte-verified SHA-256 and Git blob SHA-1 digests for regular assets + HF LFS SHA-256 pointers and verified onnx/model_q4.onnx -> model_q4.onnx_data external data reference',
  provenanceVerifiedIso: '2026-12-03T18:00:00Z',
  license: {
    spdxId: 'Apache-2.0',
    declaredInFiles: ['README.md'],
    licenseFileInPinnedRepo: false,
    upstreamBaseModel: 'google/embeddinggemma-2',
    upstreamLicenseUrl: 'https://ai.google.dev/gemma/docs/gemma_4_license',
    note: 'Declared as apache-2.0 in pinned README.md YAML frontmatter and HF cardData; a standalone LICENSE file is absent (HTTP 404) at this pinned revision.',
  },
  assets: [
    {
      path: 'config.json',
      role: 'runtime',
      storageKind: 'git-blob',
      sizeBytes: 5_031,
      sha256: '8d011bfe08b5e345bbe0b81e5c6fd02c381920b345b986047bc2a33ce7b90d1d',
      gitBlobSha1: 'b267dcb270ba41f67a8d14001bf470f23a9525fb',
      contentType: 'application/json',
      description: 'Model architecture config (EmbeddingGemma2Model, 768-dim text config, external data map)',
    },
    {
      path: 'config_sentence_transformers.json',
      role: 'runtime',
      storageKind: 'git-blob',
      sizeBytes: 1_565,
      sha256: '031e56a498d33c349ab489a21885bcfe25b4fcba841149dc99e1e90d4a7c28f5',
      gitBlobSha1: 'ba7dd4d5481cbaf271d5e8d1ad4271c5a45d2fd7',
      contentType: 'application/json',
      description: 'SentenceTransformers cosine similarity & task prompt prefixes',
    },
    {
      path: 'preprocessor_config.json',
      role: 'runtime',
      storageKind: 'git-blob',
      sizeBytes: 560,
      sha256: '9344893f8d0573a46ebb2ca54c03f56d044cea194c8dcfb1f4d652240ac21daa',
      gitBlobSha1: '97ebeb96191bcc96d5ea299ad16c2952eb9e36c9',
      contentType: 'application/json',
      description: 'Processor preprocessing descriptor',
    },
    {
      path: 'processor_config.json',
      role: 'runtime',
      storageKind: 'git-blob',
      sizeBytes: 1_788,
      sha256: '168f6a08522f3ce5dea596d94d003af2fd691742d4f41fe1f9d8cce76bfbf69c',
      gitBlobSha1: '63043a5a2fd2e25a2fc5336fcdaf24e515d12289',
      contentType: 'application/json',
      description: 'Model processor configuration',
    },
    {
      path: 'tokenizer_config.json',
      role: 'runtime',
      storageKind: 'git-blob',
      sizeBytes: 1_599,
      sha256: '17bd5d6e9364ca49a534e1502076593317c298d4a663623091ed45388f004874',
      gitBlobSha1: 'a9afd12fb3ca2c418fd405320ace85ad46748d03',
      contentType: 'application/json',
      description: 'Tokenizer configuration and special token settings',
    },
    {
      path: 'tokenizer.json',
      role: 'runtime',
      storageKind: 'lfs',
      sizeBytes: 32_170_510,
      sha256: '4d777ef5bdc1aa36227abdfb77c3e49e7b9c892d16e1b6bda41c393504828be4',
      gitBlobSha1: '8562f6c9ab4b722ecf89bf869e734560e54d3b85',
      contentType: 'application/json',
      description: 'Tokenizer vocabulary and BPE rules (32.17 MB)',
    },
    {
      path: 'onnx/model_q4.onnx',
      role: 'runtime',
      storageKind: 'lfs',
      sizeBytes: 490_742,
      sha256: 'f9eeba97acddf139b8ee2ddf04bc30dceafa88de93fadf74d7644e0d61a477a9',
      gitBlobSha1: 'b0a23124ab3039bb538dda8fb6384c0fb4883d98',
      contentType: 'application/octet-stream',
      description: 'Quantized Q4 ONNX graph referencing external weights onnx/model_q4.onnx_data',
    },
    {
      path: 'onnx/model_q4.onnx_data',
      role: 'runtime',
      storageKind: 'lfs',
      sizeBytes: 174_028_800,
      sha256: 'c3975f2d1ab7a1878ae31a7d7a9b7804a827aff3800b60dfceafce21cac3df49',
      gitBlobSha1: '3eba0312dfcdf819876c9185e487ae42c6d9d53e',
      contentType: 'application/octet-stream',
      externalDataFor: 'onnx/model_q4.onnx',
      description: 'Companion Q4 ONNX external tensor weights (174.03 MB)',
    },
    {
      path: 'README.md',
      role: 'provenance',
      storageKind: 'git-blob',
      sizeBytes: 28_720,
      sha256: '4fe21bf1b86938ac62c7cd2d1511822e4ea6e8654e015e00b06a72676b5420e6',
      gitBlobSha1: 'ddfe751d31ecbfe6c1ba691a5cb270ab2b5de28a',
      contentType: 'text/markdown; charset=utf-8',
      description: 'Pinned model card provenance and Apache-2.0 license attribution',
    },
  ],
};
