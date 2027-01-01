import { adaptPinnedQ4GraphForWasm, WASM_Q4_GRAPH_SHA256 } from './wasm-q4-graph';
import {
  PINNED_EMBEDDING_DIMENSION,
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_QUANTIZATION,
  PINNED_EMBEDDING_REVISION,
  type LocalModelAssetEntry,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  validateAndNormalizeEmbeddingVector,
  type EmbeddingTaskType,
} from '@/domain/semantic-embeddings';
import {
  LOCAL_EMBEDDING_TASK_PROFILES,
  type LocalDiagnosticResult,
  type LocalEmbeddingBatchMetadata,
  type LocalEmbeddingBatchResult,
  type LocalEmbeddingInput,
  type LocalEmbeddingTaskProfile,
  type LocalInferenceBackend,
  type LocalModelAssetResolver,
  type LocalModelInstallSourceKind,
  type LocalModelRuntimeState,
  type LocalModelRuntimeStatus,
} from './local-model-types';

export const LOCAL_EMBEDDING_PROMPT_VERSION =
  'embeddinggemma2-prompts-v1' as const;
export const LOCAL_EMBEDDING_MAX_CALL_ITEMS = 64 as const;
export const LOCAL_EMBEDDING_MAX_SUB_BATCH_ITEMS = 8 as const;
export const LOCAL_EMBEDDING_WEBGPU_TOKEN_LIMIT = 2700 as const;
export const LOCAL_EMBEDDING_SAFE_BATCH_TOKEN_BUDGET = 2560 as const;
export const LOCAL_EMBEDDING_MAX_SINGLE_INPUT_TOKENS = 2048 as const;

export const SYNTHETIC_EN_TR_DIAGNOSTIC_PAIR: readonly [string, string] = [
  'Mitochondrial oxidative phosphorylation drives ATP synthesis.',
  'Mitokondriyal oksidatif fosforilasyon ATP sentezini yönlendirir.',
];

export class LocalEmbeddingInferenceError extends Error {
  constructor(
    public readonly errorCode: string,
    message: string,
    public readonly causeDetail?: unknown,
  ) {
    super(message);
    this.name = 'LocalEmbeddingInferenceError';
  }
}

export interface DisposableTensorLike {
  readonly dims?: readonly number[];
  readonly data?: ArrayLike<number> | ArrayLike<bigint>;
  dispose?: () => void;
}

export interface TokenizerCallResultLike {
  readonly input_ids: DisposableTensorLike | number[] | number[][];
  readonly attention_mask?: DisposableTensorLike | number[] | number[][];
  readonly [key: string]: unknown;
}

export interface LoadedTokenizerLike {
  (
    text: string | string[],
    options?: {
      padding?: boolean;
      truncation?: boolean;
      return_tensor?: boolean;
    },
  ): TokenizerCallResultLike;
}

export interface LoadedConfigLike {
  model_type?: string;
  architectures?: string[];
  vision_config?: unknown;
  audio_config?: unknown;
  text_config?: {
    hidden_size?: number;
    embedding_dim?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface LoadedModelOutputLike {
  readonly sentence_embedding?: DisposableTensorLike;
  readonly last_hidden_state?: DisposableTensorLike;
  readonly [key: string]: unknown;
}

export interface LoadedModelLike {
  (inputs: Record<string, unknown>): Promise<LoadedModelOutputLike>;
  forward?: (inputs: Record<string, unknown>) => Promise<LoadedModelOutputLike>;
  dispose?: () => Promise<unknown> | unknown;
  sessions?: Record<string, unknown>;
}

export interface TransformersCustomCacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
}

export interface TransformersRuntimeModuleLike {
  readonly env: {
    allowRemoteModels: boolean;
    allowLocalModels: boolean;
    localModelPath: string;
    useFS: boolean;
    useFSCache: boolean;
    useBrowserCache: boolean;
    useCustomCache: boolean;
    customCache: TransformersCustomCacheLike | null;
    useWasmCache: boolean;
    fetch?: (input: string | URL, init?: RequestInit) => Promise<Response>;
    backends: {
      onnx: {
        wasm?: {
          wasmPaths?: string | { mjs?: string; wasm?: string };
          proxy?: boolean;
          numThreads?: number;
        };
      };
    };
  };
  readonly AutoConfig: {
    from_pretrained(
      modelId: string,
      options?: Record<string, unknown>,
    ): Promise<LoadedConfigLike>;
  };
  readonly AutoTokenizer: {
    from_pretrained(
      modelId: string,
      options?: Record<string, unknown>,
    ): Promise<LoadedTokenizerLike>;
  };
  readonly AutoModel: {
    from_pretrained(
      modelId: string,
      options?: Record<string, unknown>,
    ): Promise<LoadedModelLike>;
  };
}

export interface LocalModelInferenceOptions {
  readonly loadRuntime?: () => Promise<TransformersRuntimeModuleLike>;
  readonly getOrigin?: () => string | null;
  readonly probeWebGpu?: () => Promise<boolean>;
  readonly isWasmSupported?: () => boolean;
  readonly preferredBackends?: readonly ('webgpu' | 'wasm')[];
  readonly userAgent?: string;
  readonly nowIso?: () => string;
  readonly nowMs?: () => number;
  readonly onDeviceLostCallback?: (subscribe: (cb: (reason: string) => void) => () => void) => void;
}

const TASK_PROFILE_TO_SEMANTIC_TASK: Readonly<
  Record<LocalEmbeddingTaskProfile, EmbeddingTaskType>
> = {
  'retrieval-query': 'RETRIEVAL_QUERY',
  'retrieval-document': 'RETRIEVAL_DOCUMENT',
  'sts-similarity': 'SEMANTIC_SIMILARITY',
  clustering: 'CLUSTERING',
};

export function mapTaskProfileToEmbeddingTaskType(
  profile: LocalEmbeddingTaskProfile,
): EmbeddingTaskType {
  if (!Object.hasOwn(TASK_PROFILE_TO_SEMANTIC_TASK, profile)) {
    throw new LocalEmbeddingInferenceError(
      'UNSUPPORTED_TASK_PROFILE',
      `Unsupported local embedding task profile "${String(profile)}".`,
    );
  }
  return TASK_PROFILE_TO_SEMANTIC_TASK[profile];
}

/**
 * Formats an exact EmbeddingGemma 2 task prompt from the pinned model card
 * (`onnx-community/embeddinggemma-2-ONNX@daa72c51243991dfcaf9f9137d2c573d8f7790c0`)
 * while preserving the user/scientific text verbatim (no normalization/case folding).
 */
export function formatEmbeddingPrompt(
  input: LocalEmbeddingInput,
  taskProfile: LocalEmbeddingTaskProfile,
): { readonly rawText: string; readonly prompt: string; readonly title: string | null } {
  if (!LOCAL_EMBEDDING_TASK_PROFILES.includes(taskProfile)) {
    throw new LocalEmbeddingInferenceError(
      'UNSUPPORTED_TASK_PROFILE',
      `Unsupported task profile "${String(taskProfile)}".`,
    );
  }

  const rawText = typeof input === 'string' ? input : input?.text;
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    throw new LocalEmbeddingInferenceError(
      'INVALID_EMBEDDING_INPUT',
      'Embedding input text must be a non-empty, non-whitespace string.',
    );
  }

  switch (taskProfile) {
    case 'retrieval-query':
      return {
        rawText,
        prompt: `task: search result | query: ${rawText}`,
        title: null,
      };
    case 'retrieval-document': {
      const rawTitle =
        typeof input === 'object' && input !== null ? input.title : null;
      const sanitizedTitle =
        typeof rawTitle === 'string'
          ? rawTitle.replace(/[\r\n|]+/g, ' ').trim()
          : '';
      const effectiveTitle = sanitizedTitle.length > 0 ? sanitizedTitle : 'none';
      return {
        rawText,
        prompt: `title: ${effectiveTitle} | text: ${rawText}`,
        title: effectiveTitle,
      };
    }
    case 'sts-similarity':
      return {
        rawText,
        prompt: `task: sentence similarity | query: ${rawText}`,
        title: null,
      };
    case 'clustering':
      return {
        rawText,
        prompt: `task: clustering | query: ${rawText}`,
        title: null,
      };
  }
}

export interface TokenSafeBatchPartition {
  readonly indices: readonly number[];
  readonly maxSequenceTokens: number;
  readonly paddedTokenBudget: number;
}

/**
 * Partitions ordered prompts into sub-batches whose padded token tensor size
 * (`batchSize * maxSeqLen`) strictly stays below the ~2700 WebGPU kernel bound.
 * Never silently truncates long inputs; rejects items exceeding `maxSingleInputTokens`.
 */
export function partitionPromptsIntoTokenSafeBatches(
  tokenCounts: readonly number[],
  options?: {
    readonly maxSubBatchItems?: number;
    readonly safeBatchTokenBudget?: number;
    readonly maxSingleInputTokens?: number;
  },
): TokenSafeBatchPartition[] {
  const maxSubBatchItems =
    options?.maxSubBatchItems ?? LOCAL_EMBEDDING_MAX_SUB_BATCH_ITEMS;
  const safeBudget = Math.min(
    options?.safeBatchTokenBudget ?? LOCAL_EMBEDDING_SAFE_BATCH_TOKEN_BUDGET,
    LOCAL_EMBEDDING_WEBGPU_TOKEN_LIMIT - 1,
  );
  const maxSingle = Math.min(
    options?.maxSingleInputTokens ?? LOCAL_EMBEDDING_MAX_SINGLE_INPUT_TOKENS,
    safeBudget,
  );

  if (tokenCounts.length === 0) {
    throw new LocalEmbeddingInferenceError(
      'EMPTY_EMBEDDING_BATCH',
      'Embedding batch must contain at least one input.',
    );
  }
  if (tokenCounts.length > LOCAL_EMBEDDING_MAX_CALL_ITEMS) {
    throw new LocalEmbeddingInferenceError(
      'BATCH_ITEM_LIMIT_EXCEEDED',
      `Batch contains ${tokenCounts.length} items, exceeding conservative maximum of ${LOCAL_EMBEDDING_MAX_CALL_ITEMS} items per call.`,
    );
  }

  for (let i = 0; i < tokenCounts.length; i++) {
    const count = tokenCounts[i]!;
    if (!Number.isInteger(count) || count <= 0) {
      throw new LocalEmbeddingInferenceError(
        'INVALID_TOKENIZATION_LENGTH',
        `Tokenization produced invalid length ${String(count)} for batch index ${i}.`,
      );
    }
    if (count > maxSingle) {
      throw new LocalEmbeddingInferenceError(
        'INPUT_TOKEN_LIMIT_EXCEEDED',
        `Input at index ${i} requires ${count} tokens, exceeding safe single-input bound of ${maxSingle} tokens (no silent truncation).`,
      );
    }
  }

  const partitions: TokenSafeBatchPartition[] = [];
  let currentIndices: number[] = [];
  let currentMaxLen = 0;

  for (let i = 0; i < tokenCounts.length; i++) {
    const len = tokenCounts[i]!;
    const nextCount = currentIndices.length + 1;
    const nextMaxLen = Math.max(currentMaxLen, len);
    const nextBudget = nextCount * nextMaxLen;

    if (
      currentIndices.length > 0 &&
      (nextCount > maxSubBatchItems || nextBudget > safeBudget)
    ) {
      partitions.push({
        indices: currentIndices,
        maxSequenceTokens: currentMaxLen,
        paddedTokenBudget: currentIndices.length * currentMaxLen,
      });
      currentIndices = [i];
      currentMaxLen = len;
    } else {
      currentIndices.push(i);
      currentMaxLen = nextMaxLen;
    }
  }

  if (currentIndices.length > 0) {
    partitions.push({
      indices: currentIndices,
      maxSequenceTokens: currentMaxLen,
      paddedTokenBudget: currentIndices.length * currentMaxLen,
    });
  }

  return partitions;
}

/**
 * Extracts and validates `[batch, 768]` embeddings from `sentence_embedding`,
 * enforcing finite values, nonzero norm, and exact `'l2-unit-v1'` normalization.
 * Fails the entire batch atomically on any malformed shape or invalid vector.
 */
export function extractValidatedEmbeddingsFromSentenceTensor(
  sentenceTensor: DisposableTensorLike | undefined | null,
  expectedBatchSize: number,
  expectedDim = PINNED_EMBEDDING_DIMENSION,
): number[][] {
  if (!sentenceTensor || !Array.isArray(sentenceTensor.dims)) {
    throw new LocalEmbeddingInferenceError(
      'INVALID_MODEL_OUTPUT',
      'Model output is missing sentence_embedding tensor dimensions.',
    );
  }
  if (
    sentenceTensor.dims.length !== 2 ||
    sentenceTensor.dims[0] !== expectedBatchSize ||
    sentenceTensor.dims[1] !== expectedDim
  ) {
    throw new LocalEmbeddingInferenceError(
      'INVALID_MODEL_OUTPUT_SHAPE',
      `Expected sentence_embedding shape [${expectedBatchSize}, ${expectedDim}], received [${sentenceTensor.dims.join(', ')}].`,
    );
  }

  const data = sentenceTensor.data;
  const expectedTotal = expectedBatchSize * expectedDim;
  if (!data || data.length !== expectedTotal) {
    throw new LocalEmbeddingInferenceError(
      'INVALID_MODEL_OUTPUT_DATA',
      `Expected ${expectedTotal} embedding scalars, received ${data ? data.length : 0}.`,
    );
  }

  const vectors: number[][] = [];
  for (let row = 0; row < expectedBatchSize; row++) {
    const start = row * expectedDim;
    const rawRow = new Array<number>(expectedDim);
    for (let col = 0; col < expectedDim; col++) {
      const value = Number(data[start + col]);
      rawRow[col] = value;
    }
    const normalized = validateAndNormalizeEmbeddingVector(rawRow, expectedDim);
    if (!normalized.ok) {
      throw new LocalEmbeddingInferenceError(
        'INVALID_EMBEDDING_VECTOR',
        `Row ${row} failed vector validation: ${normalized.error}`,
      );
    }
    vectors.push(normalized.vector);
  }

  return vectors;
}

function isSafariBelow26(userAgent: string | undefined): boolean {
  if (!userAgent) return false;
  const looksSafari =
    userAgent.includes('Safari') &&
    !/Chrome|Chromium|CriOS|FxiOS|EdgiOS|OPiOS|Android/i.test(userAgent);
  if (!looksSafari) return false;
  const match = userAgent.match(/Version\/(\d+)/);
  return match ? parseInt(match[1]!, 10) < 26 : false;
}

export function buildSameOriginOrtWasmPaths(
  origin: string,
  options?: { readonly userAgent?: string; readonly hasWebGpu?: boolean },
): { readonly mjs: string; readonly wasm: string } {
  const normalizedOrigin = origin.replace(/\/+$/, '');
  const prefix = `${normalizedOrigin}/api/local-model/ort-runtime/`;
  const disableAsyncify =
    isSafariBelow26(options?.userAgent) && !options?.hasWebGpu;
  const suffix = disableAsyncify ? '' : '.asyncify';
  return {
    mjs: `${prefix}ort-wasm-simd-threaded${suffix}.mjs`,
    wasm: `${prefix}ort-wasm-simd-threaded${suffix}.wasm`,
  };
}

export function buildScopedLocalModelPrefix(manifest: LocalModelManifest): string {
  return `/__termforge_pinned__/${manifest.revision}/`;
}

/**
 * Maps a Transformers.js cache lookup URL/path strictly to an allowlisted
 * runtime asset in the pinned manifest. Rejects unknown files, multimodal
 * vision/audio encoders, traversal, and mismatched revisions.
 */
export function resolveScopedManifestAssetPath(
  manifest: LocalModelManifest,
  rawKey: string,
): LocalModelAssetEntry | null {
  if (typeof rawKey !== 'string' || rawKey.length === 0) return null;

  const remotePrefix = `https://huggingface.co/${manifest.repoId}/resolve/${manifest.revision}/`;
  const localPrefix = `${buildScopedLocalModelPrefix(manifest)}${manifest.repoId}/`;

  let relativePath: string | null = null;
  if (rawKey.startsWith(remotePrefix)) {
    relativePath = rawKey.slice(remotePrefix.length);
  } else if (rawKey.startsWith(localPrefix)) {
    relativePath = rawKey.slice(localPrefix.length);
  }

  if (!relativePath) {
    return null;
  }

  const entry = manifest.assets.find(
    (item) => item.role === 'runtime' && item.path === relativePath,
  );
  return entry ?? null;
}

export function createScopedManifestCache(params: {
  readonly backend?: 'webgpu' | 'wasm';
  readonly resolver: LocalModelAssetResolver;
  readonly expectedSourceGeneration: number;
  readonly expectedSourceKind: LocalModelInstallSourceKind;
  readonly isAborted: () => boolean;
}): TransformersCustomCacheLike {
  const { resolver, expectedSourceGeneration, expectedSourceKind, isAborted } =
    params;

  return {
    async match(requestKey: string): Promise<Response | undefined> {
      if (isAborted()) {
        throw new LocalEmbeddingInferenceError(
          'LOAD_CANCELLED',
          'Model load was cancelled before resolving asset.',
        );
      }

      const currentBefore = resolver.getInstallState();
      if (
        currentBefore.sourceGeneration !== expectedSourceGeneration ||
        currentBefore.installSourceKind !== expectedSourceKind ||
        currentBefore.status !== 'files-installed'
      ) {
        throw new LocalEmbeddingInferenceError(
          'SOURCE_STALE_OR_CHANGED',
          'Installed model source changed while loading assets.',
        );
      }

      const manifest = resolver.getManifest();
      const entry = resolveScopedManifestAssetPath(manifest, requestKey);
      if (!entry) {
        return undefined;
      }

      const readRes = await resolver.readValidatedAssetBytes(entry.path);
      if (isAborted()) {
        throw new LocalEmbeddingInferenceError(
          'LOAD_CANCELLED',
          'Model load was cancelled while reading asset.',
        );
      }

      const currentAfter = resolver.getInstallState();
      if (
        currentAfter.sourceGeneration !== expectedSourceGeneration ||
        currentAfter.installSourceKind !== expectedSourceKind
      ) {
        throw new LocalEmbeddingInferenceError(
          'SOURCE_STALE_OR_CHANGED',
          'Installed model source changed during asset read.',
        );
      }

      if (!readRes.ok) {
        throw new LocalEmbeddingInferenceError(
          readRes.errorCode,
          readRes.errorMessage,
        );
      }

      const bytes = params.backend === 'wasm' &&
        entry.path === 'onnx/model_q4.onnx' && entry.sha256 === WASM_Q4_GRAPH_SHA256
        ? adaptPinnedQ4GraphForWasm(readRes.bytes)
        : readRes.bytes.slice();
      return new Response(bytes, {
        status: 200,
        headers: {
          'content-type': entry.contentType,
          'content-length': String(bytes.byteLength),
        },
      });
    },
    async put(): Promise<void> {
      // Never write duplicate copies of validated model binaries into secondary caches.
    },
  };
}

export function createFailClosedOfflineEnvFetch(params: {
  readonly allowedOrigin: string | null;
  readonly baseFetch?: (input: string | URL, init?: RequestInit) => Promise<Response>;
}): (input: string | URL, init?: RequestInit) => Promise<Response> {
  const { allowedOrigin, baseFetch } = params;
  const ortPrefix = allowedOrigin
    ? `${allowedOrigin.replace(/\/+$/, '')}/api/local-model/ort-runtime/`
    : null;

  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input.toString();

    if (rawUrl.startsWith('blob:')) {
      const fn =
        baseFetch ??
        (typeof globalThis.fetch === 'function'
          ? globalThis.fetch.bind(globalThis)
          : null);
      if (!fn) {
        throw new LocalEmbeddingInferenceError(
          'FETCH_UNAVAILABLE',
          'Browser fetch API unavailable for ORT blob read.',
        );
      }
      return fn(rawUrl, init);
    }

    let absoluteUrl: string;
    try {
      absoluteUrl = allowedOrigin
        ? new URL(rawUrl, allowedOrigin).toString()
        : new URL(rawUrl).toString();
    } catch {
      throw new LocalEmbeddingInferenceError(
        'OFFLINE_NETWORK_BLOCKED',
        `Blocked invalid or non-same-origin URL "${rawUrl}" during offline inference.`,
      );
    }

    if (ortPrefix && absoluteUrl.startsWith(ortPrefix)) {
      const fn =
        baseFetch ??
        (typeof globalThis.fetch === 'function'
          ? globalThis.fetch.bind(globalThis)
          : null);
      if (!fn) {
        throw new LocalEmbeddingInferenceError(
          'FETCH_UNAVAILABLE',
          'Browser fetch API unavailable for same-origin ORT runtime asset.',
        );
      }
      return fn(absoluteUrl, { ...init, credentials: 'omit' });
    }

    throw new LocalEmbeddingInferenceError(
      'OFFLINE_NETWORK_BLOCKED',
      `Blocked outbound network request "${absoluteUrl}" during offline inference (CDN and direct Hub fetches are forbidden).`,
    );
  };
}

export function describeRuntimeStatusLabel(
  status: LocalModelRuntimeStatus,
  backend: LocalInferenceBackend = 'none',
): string {
  switch (status) {
    case 'unloaded':
      return 'Not loaded';
    case 'loading':
      return 'Loading runtime…';
    case 'validating':
      return 'Validating synthetic inference…';
    case 'ready':
      if (backend === 'webgpu') return 'Inference ready (WebGPU)';
      if (backend === 'wasm') return 'Inference ready (WASM)';
      return 'Inference ready';
    case 'error':
      return 'Inference failed';
    case 'cancelled':
      return 'Load cancelled';
    case 'disposed':
      return 'Unloaded / disposed';
  }
}

function disposeTensorSafely(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  const candidate = value as { dispose?: () => void };
  if (typeof candidate.dispose === 'function') {
    try {
      candidate.dispose();
    } catch {
      // Best-effort tensor release
    }
  }
}

function disposeTokenizerResultSafely(encoded: TokenizerCallResultLike | null | undefined): void {
  if (!encoded || typeof encoded !== 'object') return;
  for (const val of Object.values(encoded)) {
    disposeTensorSafely(val);
  }
}

function disposeModelOutputSafely(output: LoadedModelOutputLike | null | undefined): void {
  if (!output || typeof output !== 'object') return;
  for (const val of Object.values(output)) {
    disposeTensorSafely(val);
  }
}

function computeUnitVectorNorm(vector: readonly number[]): number {
  let sumSq = 0;
  for (let i = 0; i < vector.length; i++) {
    sumSq += vector[i]! * vector[i]!;
  }
  return Math.sqrt(sumSq);
}

function computeCosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
  }
  return Math.max(-1, Math.min(1, dot));
}

function extractRawTokenLength(
  encoded: TokenizerCallResultLike,
  batchIndex: number,
): number {
  const inputIds = encoded.input_ids;
  if (Array.isArray(inputIds)) {
    const first = inputIds[0];
    if (Array.isArray(first)) {
      const row = inputIds[batchIndex];
      return Array.isArray(row) ? row.length : 0;
    }
    return inputIds.length;
  }
  if (
    inputIds &&
    typeof inputIds === 'object' &&
    'dims' in inputIds &&
    Array.isArray(inputIds.dims)
  ) {
    return Number(inputIds.dims[inputIds.dims.length - 1] ?? 0);
  }
  return 0;
}

async function defaultLoadTransformersRuntime(): Promise<TransformersRuntimeModuleLike> {
  if (typeof window === 'undefined') {
    throw new LocalEmbeddingInferenceError(
      'SSR_MODEL_LOAD_FORBIDDEN',
      'Local ONNX embedding inference can only initialize lazily in the browser, never during SSR.',
    );
  }
  const mod = await import('@huggingface/transformers');
  return mod as unknown as TransformersRuntimeModuleLike;
}

async function defaultProbeWebGpu(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) {
    return false;
  }
  try {
    const gpu = navigator.gpu as { requestAdapter?: () => Promise<unknown | null> };
    if (typeof gpu.requestAdapter !== 'function') {
      return false;
    }
    const adapter = await gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function defaultIsWasmSupported(): boolean {
  return (
    typeof WebAssembly === 'object' &&
    typeof WebAssembly.instantiate === 'function'
  );
}

function defaultGetOrigin(): string | null {
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return null;
}

function buildUnloadedRuntimeState(
  overrides?: Partial<LocalModelRuntimeState>,
): LocalModelRuntimeState {
  const status: LocalModelRuntimeStatus = overrides?.status ?? 'unloaded';
  const backend: LocalInferenceBackend = overrides?.backend ?? 'none';
  return {
    status,
    statusLabel:
      overrides?.statusLabel ?? describeRuntimeStatusLabel(status, backend),
    backend,
    backendReason: overrides?.backendReason ?? null,
    executionIsolation: 'main-thread-bounded-async',
    loadedSourceKind: overrides?.loadedSourceKind ?? 'none',
    loadedSourceGeneration: overrides?.loadedSourceGeneration ?? null,
    diagnostic: overrides?.diagnostic ?? null,
    errorCode: overrides?.errorCode ?? null,
    errorMessage: overrides?.errorMessage ?? null,
  };
}

/**
 * Lazy single-instance EmbeddingGemma 2 (ONNX Q4 · text-only) runtime controller.
 *
 * - Consumes ONLY validated bytes from `LocalModelAssetResolver.readValidatedAssetBytes`
 *   tied to a coherent `sourceGeneration` and single source identity.
 * - Explicitly nulls `vision_config` & `audio_config` BEFORE model creation.
 * - Routes ORT WASM/MJS binaries strictly to same-origin `/api/local-model/ort-runtime/...`.
 * - Prefers WebGPU after actual adapter + real synthetic inference validation,
 *   cleanly disposes failed/partial sessions, and falls back to Q4 WASM when supported.
 * - Never auto-downloads weights, never loads during SSR/startup, and handles
 *   non-interruptible cancellation with delayed safe disposal.
 */
export class LocalModelInferenceController {
  private readonly resolver: LocalModelAssetResolver;
  private readonly loadRuntimeFn: () => Promise<TransformersRuntimeModuleLike>;
  private readonly getOriginFn: () => string | null;
  private readonly probeWebGpuFn: () => Promise<boolean>;
  private readonly isWasmSupportedFn: () => boolean;
  private readonly preferredBackends: readonly ('webgpu' | 'wasm')[];
  private readonly userAgent?: string;
  private readonly nowIso: () => string;
  private readonly nowMs: () => number;

  private state: LocalModelRuntimeState = buildUnloadedRuntimeState();
  private readonly listeners = new Set<(state: LocalModelRuntimeState) => void>();

  private runtimeEpoch = 0;
  private activeLoadPromise: Promise<LocalModelRuntimeState> | null = null;
  private activeLoadAbortController: AbortController | null = null;
  private inferenceChain: Promise<void> = Promise.resolve();

  private loadedModel: LoadedModelLike | null = null;
  private loadedTokenizer: LoadedTokenizerLike | null = null;
  private loadedBackend: 'webgpu' | 'wasm' | null = null;
  private loadedSourceGen: number | null = null;
  private loadedSourceKind: 'local-directory' | 'browser-cache' | null = null;
  private loadedInstallSourceKind: LocalModelInstallSourceKind = 'none';
  private activeInFlightRuntimeCalls = 0;
  private readonly pendingDisposeModels = new Set<LoadedModelLike>();
  private readonly disposedModels = new WeakSet<object>();
  private isDisposed = false;

  constructor(
    resolver: LocalModelAssetResolver,
    options?: LocalModelInferenceOptions,
  ) {
    this.resolver = resolver;
    this.loadRuntimeFn = options?.loadRuntime ?? defaultLoadTransformersRuntime;
    this.getOriginFn = options?.getOrigin ?? defaultGetOrigin;
    this.probeWebGpuFn = options?.probeWebGpu ?? defaultProbeWebGpu;
    this.isWasmSupportedFn =
      options?.isWasmSupported ?? defaultIsWasmSupported;
    this.preferredBackends = options?.preferredBackends ?? ['webgpu', 'wasm'];
    this.userAgent =
      options?.userAgent ??
      (typeof navigator !== 'undefined' ? navigator.userAgent : undefined);
    this.nowIso = options?.nowIso ?? (() => new Date().toISOString());
    this.nowMs =
      options?.nowMs ??
      (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  }

  private setState(next: LocalModelRuntimeState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  subscribe(listener: (state: LocalModelRuntimeState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getRuntimeState(): LocalModelRuntimeState {
    return this.state;
  }

  private async safeDisposeModelInstance(
    model: LoadedModelLike | null | undefined,
  ): Promise<void> {
    if (!model || (typeof model !== 'object' && typeof model !== 'function')) {
      return;
    }
    if (this.disposedModels.has(model)) return;

    if (this.activeInFlightRuntimeCalls > 0) {
      this.pendingDisposeModels.add(model);
      return;
    }

    this.disposedModels.add(model);
    this.pendingDisposeModels.delete(model);
    if (typeof model.dispose === 'function') {
      try {
        await model.dispose();
      } catch {
        // Best-effort ONNX session disposal
      }
    }
  }

  private async flushPendingDisposals(): Promise<void> {
    if (this.activeInFlightRuntimeCalls > 0) return;
    const toDispose = Array.from(this.pendingDisposeModels);
    this.pendingDisposeModels.clear();
    for (const model of toDispose) {
      await this.safeDisposeModelInstance(model);
    }
  }

  private async runTrackedForward(
    model: LoadedModelLike,
    encoded: TokenizerCallResultLike,
  ): Promise<LoadedModelOutputLike> {
    this.activeInFlightRuntimeCalls++;
    try {
      const feed: Record<string, unknown> = {
        input_ids: encoded.input_ids,
      };
      if (encoded.attention_mask !== undefined) {
        feed.attention_mask = encoded.attention_mask;
      }
      if (typeof model.forward === 'function') {
        return await model.forward(feed);
      }
      return await model(feed);
    } finally {
      this.activeInFlightRuntimeCalls = Math.max(
        0,
        this.activeInFlightRuntimeCalls - 1,
      );
      if (this.activeInFlightRuntimeCalls === 0 && this.pendingDisposeModels.size > 0) {
        await this.flushPendingDisposals();
      }
    }
  }

  private async releaseLoadedModel(
    nextStatus: LocalModelRuntimeStatus,
    overrides?: Partial<LocalModelRuntimeState>,
  ): Promise<LocalModelRuntimeState> {
    this.runtimeEpoch++;
    if (this.activeLoadAbortController) {
      this.activeLoadAbortController.abort('MODEL_UNLOADED');
      this.activeLoadAbortController = null;
    }
    this.activeLoadPromise = null;

    const prevModel = this.loadedModel;
    this.loadedModel = null;
    this.loadedTokenizer = null;
    this.loadedBackend = null;
    this.loadedSourceGen = null;
    this.loadedSourceKind = null;
    this.loadedInstallSourceKind = 'none';

    await this.safeDisposeModelInstance(prevModel);

    const nextState = buildUnloadedRuntimeState({
      status: nextStatus,
      ...overrides,
    });
    this.setState(nextState);
    return nextState;
  }

  /**
   * Called when `LocalModelAssetResolver` source/status/generation changes
   * (e.g., cache cleared, disk source disappeared, repair triggered).
   * Releases RAM model cleanly without touching cache or disk.
   */
  async handleSourceChanged(): Promise<LocalModelRuntimeState> {
    if (this.isDisposed) return this.state;
    const installState = this.resolver.getInstallState();
    const stillMatches =
      this.loadedModel !== null &&
      installState.status === 'files-installed' &&
      installState.sourceGeneration === this.loadedSourceGen &&
      installState.installSourceKind === this.loadedInstallSourceKind;

    if (stillMatches) {
      return this.state;
    }

    if (
      this.loadedModel === null &&
      this.activeLoadPromise === null &&
      this.state.status === 'unloaded'
    ) {
      return this.state;
    }

    return await this.releaseLoadedModel('unloaded', {
      backendReason:
        installState.status === 'files-installed'
          ? 'Installed model source changed; reload runtime on demand.'
          : 'Installed model files unavailable; runtime unloaded from memory.',
    });
  }

  async unloadModel(): Promise<LocalModelRuntimeState> {
    if (this.isDisposed) return this.state;
    return await this.releaseLoadedModel('unloaded', {
      backendReason:
        'Model unloaded from memory (cached/local model files untouched).',
    });
  }

  async cancelLoad(): Promise<LocalModelRuntimeState> {
    if (this.isDisposed) return this.state;
    if (!this.activeLoadPromise && this.state.status !== 'loading' && this.state.status !== 'validating') {
      return this.state;
    }
    return await this.releaseLoadedModel('cancelled', {
      errorCode: 'USER_CANCELLED',
      errorMessage: 'Local model load was cancelled by user.',
    });
  }

  async dispose(): Promise<void> {
    if (this.isDisposed) return;
    this.isDisposed = true;
    await this.releaseLoadedModel('disposed', {
      backendReason: 'Runtime controller disposed.',
    });
  }

  private async validateModelInstanceWithProbe(params: {
    readonly model: LoadedModelLike;
    readonly tokenizer: LoadedTokenizerLike;
    readonly backend: 'webgpu' | 'wasm';
    readonly sourceKind: 'local-directory' | 'browser-cache';
    readonly sourceLabel: string;
    readonly sourceGeneration: number;
    readonly epochAtStart: number;
    readonly signal?: AbortSignal;
  }): Promise<{
    readonly diagnostic: LocalDiagnosticResult;
  }> {
    const {
      model,
      tokenizer,
      backend,
      sourceKind,
      sourceLabel,
      epochAtStart,
      signal,
    } = params;

    if (
      this.isDisposed ||
      epochAtStart !== this.runtimeEpoch ||
      signal?.aborted
    ) {
      throw new LocalEmbeddingInferenceError(
        'LOAD_CANCELLED',
        'Load cancelled before backend validation.',
      );
    }

    const startMs = this.nowMs();
    const prompts = SYNTHETIC_EN_TR_DIAGNOSTIC_PAIR.map(
      (text) => formatEmbeddingPrompt(text, 'sts-similarity').prompt,
    );
    const encoded = tokenizer(prompts, {
      padding: true,
      truncation: false,
      return_tensor: true,
    });

    let output: LoadedModelOutputLike | undefined;
    try {
      output = await this.runTrackedForward(model, encoded);
      if (
        this.isDisposed ||
        epochAtStart !== this.runtimeEpoch ||
        signal?.aborted
      ) {
        throw new LocalEmbeddingInferenceError(
          'LOAD_CANCELLED',
          'Load cancelled during backend validation.',
        );
      }

      const vectors = extractValidatedEmbeddingsFromSentenceTensor(
        output.sentence_embedding,
        2,
        PINNED_EMBEDDING_DIMENSION,
      );
      const durationMs = Math.max(0, Math.round(this.nowMs() - startMs));
      const norm0 = computeUnitVectorNorm(vectors[0]!);
      const norm1 = computeUnitVectorNorm(vectors[1]!);
      const cosineSimilarity = computeCosine(vectors[0]!, vectors[1]!);

      return {
        diagnostic: {
          ranAtIso: this.nowIso(),
          backend,
          shape: [2, PINNED_EMBEDDING_DIMENSION],
          durationMs,
          cosineSimilarity,
          vectorNorms: [norm0, norm1],
          sourceKind,
          sourceLabel,
          reusedLoadedInstance: false,
          executionIsolation: 'main-thread-bounded-async',
        },
      };
    } finally {
      disposeTokenizerResultSafely(encoded);
      disposeModelOutputSafely(output);
    }
  }

  /**
   * Explicitly loads the local EmbeddingGemma 2 Q4 text-only model on demand
   * from already-installed & verified assets. Never triggers downloads or SSR load.
   */
  ensureLoaded(signal?: AbortSignal): Promise<LocalModelRuntimeState> {
    if (this.isDisposed) {
      return Promise.resolve(this.state);
    }

    const installAtStart = this.resolver.getInstallState();
    if (
      installAtStart.status !== 'files-installed' ||
      !installAtStart.manifestAdmitted ||
      installAtStart.installSourceKind === 'none'
    ) {
      const notInstalled = buildUnloadedRuntimeState({
        status: 'error',
        errorCode: 'MODEL_FILES_NOT_INSTALLED',
        errorMessage:
          'Local model files must be installed and verified before loading inference runtime.',
      });
      this.setState(notInstalled);
      return Promise.resolve(notInstalled);
    }

    // Reuse existing single loaded instance when source generation & kind still match
    if (
      this.loadedModel &&
      this.loadedTokenizer &&
      this.loadedBackend &&
      this.state.status === 'ready' &&
      this.loadedSourceGen === installAtStart.sourceGeneration &&
      this.loadedInstallSourceKind === installAtStart.installSourceKind
    ) {
      return Promise.resolve(this.state);
    }

    if (
      this.activeLoadPromise &&
      this.loadedSourceGen === null &&
      this.state.loadedSourceGeneration === installAtStart.sourceGeneration
    ) {
      return this.activeLoadPromise;
    }

    const myEpoch = ++this.runtimeEpoch;
    const expectedSourceGen = installAtStart.sourceGeneration;
    const expectedInstallSourceKind = installAtStart.installSourceKind;
    const expectedSourceKind: 'local-directory' | 'browser-cache' =
      expectedInstallSourceKind === 'browser-cache'
        ? 'browser-cache'
        : 'local-directory';

    const abortController = new AbortController();
    this.activeLoadAbortController = abortController;

    const onExternalAbort = () => {
      abortController.abort(signal?.reason ?? 'USER_CANCELLED');
    };
    if (signal) {
      if (signal.aborted) {
        abortController.abort(signal.reason ?? 'USER_CANCELLED');
      } else {
        signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const isAbortedOrStale = (): boolean =>
      this.isDisposed ||
      myEpoch !== this.runtimeEpoch ||
      abortController.signal.aborted ||
      this.resolver.getInstallState().sourceGeneration !== expectedSourceGen ||
      this.resolver.getInstallState().installSourceKind !==
        expectedInstallSourceKind;

    this.setState(
      buildUnloadedRuntimeState({
        status: 'loading',
        backend: 'none',
        loadedSourceKind: expectedInstallSourceKind,
        loadedSourceGeneration: expectedSourceGen,
        backendReason: 'Loading validated text-only model assets…',
      }),
    );

    let loadPromise: Promise<LocalModelRuntimeState> | null = null;
    loadPromise = (async (): Promise<LocalModelRuntimeState> => {
      let candidateModel: LoadedModelLike | null = null;

      try {
        if (isAbortedOrStale()) {
          throw new LocalEmbeddingInferenceError(
            'LOAD_CANCELLED',
            'Model load cancelled before initialization.',
          );
        }

        const manifest = this.resolver.getManifest();
        const runtime = await this.loadRuntimeFn();
        if (isAbortedOrStale()) {
          throw new LocalEmbeddingInferenceError(
            'LOAD_CANCELLED',
            'Model load cancelled after runtime import.',
          );
        }

        const origin = this.getOriginFn();
        const webGpuCandidateAvailable = this.preferredBackends.includes('webgpu')
          ? await this.probeWebGpuFn()
          : false;
        const wasmSupported = this.preferredBackends.includes('wasm')
          ? this.isWasmSupportedFn()
          : false;

        if (isAbortedOrStale()) {
          throw new LocalEmbeddingInferenceError(
            'LOAD_CANCELLED',
            'Model load cancelled during capability check.',
          );
        }

        const cacheOptions = {
          resolver: this.resolver,
          expectedSourceGeneration: expectedSourceGen,
          expectedSourceKind: expectedInstallSourceKind,
          isAborted: isAbortedOrStale,
        };

        runtime.env.allowRemoteModels = false;
        runtime.env.allowLocalModels = true;
        runtime.env.localModelPath = buildScopedLocalModelPrefix(manifest);
        runtime.env.useFS = false;
        runtime.env.useFSCache = false;
        runtime.env.useBrowserCache = false;
        runtime.env.useCustomCache = true;
        runtime.env.customCache = createScopedManifestCache(cacheOptions);
        runtime.env.useWasmCache = false;
        runtime.env.fetch = createFailClosedOfflineEnvFetch({
          allowedOrigin: origin,
        });

        if (runtime.env.backends?.onnx?.wasm) {
          runtime.env.backends.onnx.wasm.proxy = false;
          if (
            typeof globalThis.crossOriginIsolated === 'boolean' &&
            !globalThis.crossOriginIsolated
          ) {
            runtime.env.backends.onnx.wasm.numThreads = 1;
          }
          if (origin) {
            runtime.env.backends.onnx.wasm.wasmPaths =
              buildSameOriginOrtWasmPaths(origin, {
                userAgent: this.userAgent,
                hasWebGpu: webGpuCandidateAvailable,
              });
          }
        }

        // Transformers 4.3.2 keys concurrent reads by cache_dir. Scope even
        // config/tokenizer reads to this load so retries skip cancelled work.
        const baseLoadOptions = {
          cache_dir: `termforge-${expectedSourceGen}-${myEpoch}`,
          revision: manifest.revision,
          local_files_only: true,
          progress_callback: null,
        };

        const config = await runtime.AutoConfig.from_pretrained(
          manifest.repoId,
          baseLoadOptions,
        );
        if (isAbortedOrStale()) {
          throw new LocalEmbeddingInferenceError(
            'LOAD_CANCELLED',
            'Model load cancelled after loading config.json.',
          );
        }

        // Strict text-only mandate: null BOTH vision_config and audio_config BEFORE model creation
        config.vision_config = null;
        config.audio_config = null;

        const tokenizer = await runtime.AutoTokenizer.from_pretrained(
          manifest.repoId,
          baseLoadOptions,
        );
        if (isAbortedOrStale()) {
          throw new LocalEmbeddingInferenceError(
            'LOAD_CANCELLED',
            'Model load cancelled after loading tokenizer.',
          );
        }

        const attemptOrder: ('webgpu' | 'wasm')[] = [];
        if (
          this.preferredBackends.includes('webgpu') &&
          webGpuCandidateAvailable
        ) {
          attemptOrder.push('webgpu');
        }
        if (this.preferredBackends.includes('wasm') && wasmSupported) {
          attemptOrder.push('wasm');
        }

        if (attemptOrder.length === 0) {
          throw new LocalEmbeddingInferenceError(
            'NO_SUPPORTED_BACKEND',
            'Neither WebGPU nor WebAssembly is supported in this environment. Deterministic lexical similarity remains available.',
          );
        }

        const failureReasons: string[] = [];
        if (
          this.preferredBackends.includes('webgpu') &&
          !webGpuCandidateAvailable
        ) {
          failureReasons.push('WebGPU adapter unavailable');
        }
        if (this.preferredBackends.includes('wasm') && !wasmSupported) {
          failureReasons.push('WebAssembly unsupported');
        }

        for (const device of attemptOrder) {
          if (isAbortedOrStale()) {
            throw new LocalEmbeddingInferenceError(
              'LOAD_CANCELLED',
              'Model load cancelled before backend session creation.',
            );
          }

          candidateModel = null;
          try {
            runtime.env.customCache = createScopedManifestCache({ ...cacheOptions, backend: device });
            candidateModel = await runtime.AutoModel.from_pretrained(
              manifest.repoId,
              {
                ...baseLoadOptions,
                // The same graph URL yields different bytes on each backend.
                cache_dir: `${baseLoadOptions.cache_dir}-${device}`,
                config,
                dtype: PINNED_EMBEDDING_QUANTIZATION,
                device,
              },
            );

            if (isAbortedOrStale()) {
              await this.safeDisposeModelInstance(candidateModel);
              candidateModel = null;
              throw new LocalEmbeddingInferenceError(
                'LOAD_CANCELLED',
                'Model load cancelled after session creation.',
              );
            }

            this.setState(
              buildUnloadedRuntimeState({
                status: 'validating',
                backend: device,
                loadedSourceKind: expectedInstallSourceKind,
                loadedSourceGeneration: expectedSourceGen,
                backendReason: `Validating ${device.toUpperCase()} runtime with synthetic EN/TR probe…`,
              }),
            );

            const { diagnostic } = await this.validateModelInstanceWithProbe({
              model: candidateModel,
              tokenizer,
              backend: device,
              sourceKind: expectedSourceKind,
              sourceLabel: installAtStart.sourceLabel,
              sourceGeneration: expectedSourceGen,
              epochAtStart: myEpoch,
              signal: abortController.signal,
            });

            if (isAbortedOrStale()) {
              await this.safeDisposeModelInstance(candidateModel);
              candidateModel = null;
              throw new LocalEmbeddingInferenceError(
                'LOAD_CANCELLED',
                'Model load cancelled after validation.',
              );
            }

            this.loadedModel = candidateModel;
            this.loadedTokenizer = tokenizer;
            this.loadedBackend = device;
            this.loadedSourceGen = expectedSourceGen;
            this.loadedSourceKind = expectedSourceKind;
            this.loadedInstallSourceKind = expectedInstallSourceKind;
            candidateModel = null;

            const reasonParts =
              failureReasons.length > 0
                ? `${device.toUpperCase()} active (${failureReasons.join('; ')}).`
                : `${device.toUpperCase()} active and verified.`;

            const readyState = buildUnloadedRuntimeState({
              status: 'ready',
              backend: device,
              backendReason: reasonParts,
              loadedSourceKind: expectedInstallSourceKind,
              loadedSourceGeneration: expectedSourceGen,
              diagnostic,
            });
            this.setState(readyState);
            return readyState;
          } catch (backendErr) {
            await this.safeDisposeModelInstance(candidateModel);
            candidateModel = null;

            if (
              isAbortedOrStale() ||
              (backendErr instanceof LocalEmbeddingInferenceError &&
                (backendErr.errorCode === 'LOAD_CANCELLED' ||
                  backendErr.errorCode === 'SOURCE_STALE_OR_CHANGED'))
            ) {
              throw backendErr;
            }

            const msg =
              backendErr instanceof Error
                ? backendErr.message
                : String(backendErr);
            failureReasons.push(`${device.toUpperCase()} failed: ${msg}`);
          }
        }

        throw new LocalEmbeddingInferenceError(
          'ALL_BACKENDS_FAILED',
          `Local inference initialization failed (${failureReasons.join('; ')}). Deterministic lexical similarity remains unaffected.`,
        );
      } catch (err) {
        if (candidateModel) {
          await this.safeDisposeModelInstance(candidateModel);
          candidateModel = null;
        }

        const installNow = this.resolver.getInstallState();
        const cancelled =
          abortController.signal.aborted ||
          (err instanceof LocalEmbeddingInferenceError &&
            err.errorCode === 'LOAD_CANCELLED');

        if (this.isDisposed) {
          return this.state;
        }

        if (cancelled) {
          const cancelledState = buildUnloadedRuntimeState({
            status: 'cancelled',
            errorCode: 'USER_CANCELLED',
            errorMessage: 'Local model load was cancelled.',
          });
          if (myEpoch === this.runtimeEpoch) {
            this.setState(cancelledState);
          }
          return cancelledState;
        }

        if (
          myEpoch !== this.runtimeEpoch ||
          installNow.sourceGeneration !== expectedSourceGen
        ) {
          return this.state;
        }

        const errorCode =
          err instanceof LocalEmbeddingInferenceError
            ? err.errorCode
            : 'MODEL_LOAD_FAILED';
        const errorMessage =
          err instanceof Error
            ? err.message
            : 'Failed to load local EmbeddingGemma 2 model.';

        const errorState = buildUnloadedRuntimeState({
          status: 'error',
          backend: 'none',
          backendReason: errorMessage,
          errorCode,
          errorMessage,
        });
        this.setState(errorState);
        return errorState;
      } finally {
        signal?.removeEventListener('abort', onExternalAbort);
        if (this.activeLoadAbortController === abortController) {
          this.activeLoadAbortController = null;
        }
        if (loadPromise && this.activeLoadPromise === loadPromise) {
          this.activeLoadPromise = null;
        }
      }
    })();

    this.activeLoadPromise = loadPromise;
    return loadPromise;
  }

  /**
   * Runs bounded text embedding inference across ordered inputs for a single
   * explicit EmbeddingGemma 2 task profile (`retrieval-query`, `retrieval-document`,
   * `sts-similarity`, `clustering`).
   */
  async embedTextBatch(
    inputs: readonly LocalEmbeddingInput[],
    taskProfile: LocalEmbeddingTaskProfile,
    signal?: AbortSignal,
  ): Promise<LocalEmbeddingBatchResult> {
    if (this.isDisposed) {
      throw new LocalEmbeddingInferenceError(
        'CONTROLLER_DISPOSED',
        'Local model inference controller has been disposed.',
      );
    }
    if (signal?.aborted) {
      throw new LocalEmbeddingInferenceError(
        'INFERENCE_CANCELLED',
        'Embedding inference was cancelled before execution.',
      );
    }
    if (!Array.isArray(inputs) || inputs.length === 0) {
      throw new LocalEmbeddingInferenceError(
        'EMPTY_EMBEDDING_BATCH',
        'Embedding batch must contain at least one input.',
      );
    }
    if (inputs.length > LOCAL_EMBEDDING_MAX_CALL_ITEMS) {
      throw new LocalEmbeddingInferenceError(
        'BATCH_ITEM_LIMIT_EXCEEDED',
        `Batch size ${inputs.length} exceeds safe limit of ${LOCAL_EMBEDDING_MAX_CALL_ITEMS} inputs.`,
      );
    }

    // Validate and format prompts up front (fails closed on blank/bad task profile)
    const formatted = inputs.map((item) =>
      formatEmbeddingPrompt(item, taskProfile),
    );

    const readyState = await this.ensureLoaded(signal);
    if (readyState.status !== 'ready' || !this.loadedModel || !this.loadedTokenizer) {
      throw new LocalEmbeddingInferenceError(
        readyState.errorCode ?? 'MODEL_NOT_READY',
        readyState.errorMessage ?? 'Local embedding model is not ready.',
      );
    }

    const myEpoch = this.runtimeEpoch;
    const expectedSourceGen = this.loadedSourceGen;
    const expectedBackend = this.loadedBackend;
    const expectedSourceKind = this.loadedSourceKind;
    const model = this.loadedModel;
    const tokenizer = this.loadedTokenizer;
    const manifest = this.resolver.getManifest();
    const taskType = mapTaskProfileToEmbeddingTaskType(taskProfile);

    if (
      !expectedBackend ||
      expectedSourceGen === null ||
      !expectedSourceKind
    ) {
      throw new LocalEmbeddingInferenceError(
        'MODEL_NOT_READY',
        'Loaded model provenance metadata is incomplete.',
      );
    }

    const executeBatch = async (): Promise<LocalEmbeddingBatchResult> => {
      const checkValidExecutionContext = (): void => {
        if (this.isDisposed) {
          throw new LocalEmbeddingInferenceError(
            'CONTROLLER_DISPOSED',
            'Runtime controller was disposed during batch inference.',
          );
        }
        if (signal?.aborted) {
          throw new LocalEmbeddingInferenceError(
            'INFERENCE_CANCELLED',
            'Embedding inference cancelled by caller.',
          );
        }
        const installNow = this.resolver.getInstallState();
        if (
          myEpoch !== this.runtimeEpoch ||
          installNow.sourceGeneration !== expectedSourceGen ||
          installNow.status !== 'files-installed'
        ) {
          throw new LocalEmbeddingInferenceError(
            'SOURCE_STALE_OR_CHANGED',
            'Model source or runtime epoch changed during inference.',
          );
        }
      };

      checkValidExecutionContext();
      const startMs = this.nowMs();

      // Tokenize individually first (truncation: false) to enforce true token bounds
      const prompts = formatted.map((f) => f.prompt);
      const tokenCounts: number[] = [];
      for (let i = 0; i < prompts.length; i++) {
        const single = tokenizer(prompts[i]!, {
          padding: false,
          truncation: false,
          return_tensor: false,
        });
        const count = extractRawTokenLength(single, 0);
        tokenCounts.push(count);
      }

      const partitions = partitionPromptsIntoTokenSafeBatches(tokenCounts);
      const orderedVectors: number[][] = new Array(prompts.length);
      let totalPaddedTokensProcessed = 0;

      for (let pIdx = 0; pIdx < partitions.length; pIdx++) {
        checkValidExecutionContext();
        const part = partitions[pIdx]!;
        const subPrompts = part.indices.map((idx) => prompts[idx]!);

        const encoded = tokenizer(subPrompts, {
          padding: true,
          truncation: false,
          return_tensor: true,
        });

        let output: LoadedModelOutputLike | undefined;
        try {
          const seqDim = extractRawTokenLength(encoded, 0);
          if (
            part.indices.length * seqDim >=
            LOCAL_EMBEDDING_WEBGPU_TOKEN_LIMIT
          ) {
            throw new LocalEmbeddingInferenceError(
              'BATCH_TOKEN_BUDGET_EXCEEDED',
              `Padded sub-batch tensor tokens (${part.indices.length * seqDim}) exceeded safe < ${LOCAL_EMBEDDING_WEBGPU_TOKEN_LIMIT} bound.`,
            );
          }

          output = await this.runTrackedForward(model, encoded);
          checkValidExecutionContext();

          const subVectors = extractValidatedEmbeddingsFromSentenceTensor(
            output.sentence_embedding,
            part.indices.length,
            PINNED_EMBEDDING_DIMENSION,
          );

          for (let j = 0; j < part.indices.length; j++) {
            orderedVectors[part.indices[j]!] = subVectors[j]!;
          }
          totalPaddedTokensProcessed += part.indices.length * seqDim;
        } catch (err) {
          // If the GPU/runtime session failed (e.g. WebGPU device lost), mark runtime error safely
          if (
            err instanceof Error &&
            /device lost|session already released|webgpu/i.test(err.message) &&
            myEpoch === this.runtimeEpoch
          ) {
            await this.releaseLoadedModel('error', {
              errorCode: 'RUNTIME_DEVICE_LOST',
              errorMessage: `Runtime backend error (${err.message}). Deterministic lexical similarity remains unaffected.`,
            });
          }
          throw err;
        } finally {
          disposeTokenizerResultSafely(encoded);
          disposeModelOutputSafely(output);
        }

        if (pIdx + 1 < partitions.length) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      const durationMs = Math.max(0, Math.round(this.nowMs() - startMs));
      const metadata: LocalEmbeddingBatchMetadata = {
        modelId: manifest.modelId || PINNED_EMBEDDING_MODEL_ID,
        repoId: manifest.repoId,
        revision: manifest.revision || PINNED_EMBEDDING_REVISION,
        quantization: 'q4',
        modality: 'text-only',
        backend: expectedBackend,
        taskProfile,
        taskType,
        taskProfileVersion: LOCAL_EMBEDDING_PROMPT_VERSION,
        dimension: PINNED_EMBEDDING_DIMENSION,
        normalization: 'l2-unit-v1',
        executionIsolation: 'main-thread-bounded-async',
        sourceKind: expectedSourceKind,
        sourceGeneration: expectedSourceGen,
        durationMs,
        tokenCounts,
        totalPaddedTokensProcessed,
      };

      return {
        vectors: orderedVectors,
        metadata,
      };
    };

    const nextInChain = this.inferenceChain.then(executeBatch, executeBatch);
    this.inferenceChain = nextInChain.then(
      () => undefined,
      () => undefined,
    );
    return nextInChain;
  }

  /**
   * Runs the built-in synthetic EN/TR diagnostic (2 scientific sentences)
   * on demand. Reuses the already-loaded instance when active; never initiates
   * model file downloads when files are absent.
   */
  async runSyntheticDiagnostic(
    signal?: AbortSignal,
  ): Promise<LocalModelRuntimeState> {
    if (this.isDisposed) return this.state;

    const installState = this.resolver.getInstallState();
    if (
      installState.status !== 'files-installed' ||
      installState.installSourceKind === 'none'
    ) {
      const notInstalled = buildUnloadedRuntimeState({
        status: 'error',
        errorCode: 'MODEL_FILES_NOT_INSTALLED',
        errorMessage:
          'Install or connect verified local model files before running the inference diagnostic.',
      });
      this.setState(notInstalled);
      return notInstalled;
    }

    const wasAlreadyReady =
      this.loadedModel !== null &&
      this.state.status === 'ready' &&
      this.loadedSourceGen === installState.sourceGeneration;

    try {
      const res = await this.embedTextBatch(
        SYNTHETIC_EN_TR_DIAGNOSTIC_PAIR,
        'sts-similarity',
        signal,
      );

      const diagnostic: LocalDiagnosticResult = {
        ranAtIso: this.nowIso(),
        backend: res.metadata.backend,
        shape: [
          res.vectors.length,
          res.vectors[0]?.length ?? PINNED_EMBEDDING_DIMENSION,
        ],
        durationMs: res.metadata.durationMs,
        cosineSimilarity: computeCosine(res.vectors[0]!, res.vectors[1]!),
        vectorNorms: [
          computeUnitVectorNorm(res.vectors[0]!),
          computeUnitVectorNorm(res.vectors[1]!),
        ],
        sourceKind: res.metadata.sourceKind,
        sourceLabel: installState.sourceLabel,
        reusedLoadedInstance: wasAlreadyReady,
        executionIsolation: 'main-thread-bounded-async',
      };

      const readyState = buildUnloadedRuntimeState({
        status: 'ready',
        backend: res.metadata.backend,
        backendReason: this.state.backendReason,
        loadedSourceKind: installState.installSourceKind,
        loadedSourceGeneration: installState.sourceGeneration,
        diagnostic,
      });
      this.setState(readyState);
      return readyState;
    } catch (err) {
      if (this.state.status === 'cancelled' || signal?.aborted) {
        return this.state;
      }
      const errorCode =
        err instanceof LocalEmbeddingInferenceError
          ? err.errorCode
          : 'DIAGNOSTIC_FAILED';
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Synthetic inference diagnostic failed.';
      const errorState = buildUnloadedRuntimeState({
        status: 'error',
        backend: 'none',
        backendReason: errorMessage,
        errorCode,
        errorMessage,
      });
      this.setState(errorState);
      return errorState;
    }
  }
}
