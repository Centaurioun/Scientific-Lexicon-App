import { digest } from './changes';
import {
  PINNED_EMBEDDING_DIMENSION,
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_QUANTIZATION,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
} from './local-model-manifest';
import { compareCodeUnits } from './schema';

/**
 * FC-B06A (FC06 Part A) — Unified Local EmbeddingGemma 2 Contract & Validation
 *
 * Replaces the retired Gemini-specific active embedding space with one strict
 * model-, revision-, runtime-, backend-, prompt-profile-, preprocessing-,
 * dimension-, and normalization-scoped contract bound to local EmbeddingGemma 2
 * ONNX Q4 text-only (`onnx-community/embeddinggemma-2-ONNX@daa72c51243991dfcaf9f9137d2c573d8f7790c0`).
 *
 * - Storage identity uses the exact task profile (`retrieval-query`,
 *   `retrieval-document`, `sts-similarity`, `clustering`).
 * - Comparison compatibility distinguishes asymmetric retrieval (`retrieval-query`
 *   -> `retrieval-document`), symmetric similarity (`sts-similarity` <->
 *   `sts-similarity`), and clustering (`clustering` <-> `clustering`, never
 *   for relation inference).
 * - Admissible vectors are stored as bounded Float32Array (768 dims = 3,072 bytes)
 *   and strictly verified at ingestion for finite values, nonzero norm, and unit
 *   L2 length within documented Float32 tolerance (`1e-3`).
 */

export const LOCAL_EMBEDDING_ENGINE_KIND = 'local-embeddinggemma-2' as const;
export const LOCAL_EMBEDDING_MODEL_ID = PINNED_EMBEDDING_MODEL_ID;
export const LOCAL_EMBEDDING_REPO_ID = PINNED_EMBEDDING_REPO_ID;
export const LOCAL_EMBEDDING_ARTIFACT_REVISION = PINNED_EMBEDDING_REVISION;
export const LOCAL_EMBEDDING_QUANTIZATION = PINNED_EMBEDDING_QUANTIZATION;
export const LOCAL_EMBEDDING_MODALITY = 'text-only' as const;
export const LOCAL_EMBEDDING_DIMENSION = PINNED_EMBEDDING_DIMENSION; // 768
export const LOCAL_EMBEDDING_NORMALIZATION = 'l2-unit-v1' as const;
export const LOCAL_EMBEDDING_PROMPT_PROFILE_VERSION =
  'embeddinggemma2-prompts-v1' as const;
export const LOCAL_EMBEDDING_RUNTIME_LIBRARY = '@huggingface/transformers' as const;
export const LOCAL_EMBEDDING_RUNTIME_VERSION = '4.3.2' as const;
export const LOCAL_EMBEDDING_ORT_WEB_ENGINE = 'onnxruntime-web' as const;
export const LOCAL_EMBEDDING_ORT_WEB_VERSION =
  '1.31.0-dev.20260914-8d85527a0' as const;
export const LOCAL_EMBEDDING_PREPROCESSING_VERSION =
  'tokenizer-q4-text-v1' as const;
export const LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION =
  'embeddinggemma2-input-v2' as const;
export const MAX_EMBEDDING_INPUT_RENDERED_CHARS = 4_096 as const;
export const MAX_EMBEDDING_PRIMARY_SURFACE_CHARS = 3_200 as const;

/**
 * Documented unit L2 norm tolerance covering IEEE 754 float32 rounding of a
 * 768-dimensional unit vector (empirically < 1e-4; bounded at 1e-3 to allow
 * Float32Array storage while rejecting unnormalized or corrupted vectors).
 */
export const LOCAL_EMBEDDING_UNIT_NORM_TOLERANCE = 1e-3 as const;

export const DEFAULT_LOCAL_EMBEDDING_DIMENSION = LOCAL_EMBEDDING_DIMENSION;

export type LocalEmbeddingBackend = 'webgpu' | 'wasm';

export type EmbeddingTaskProfile =
  | 'retrieval-query'
  | 'retrieval-document'
  | 'sts-similarity'
  | 'clustering';

export type EmbeddingTaskType =
  | 'SEMANTIC_SIMILARITY'
  | 'RETRIEVAL_QUERY'
  | 'RETRIEVAL_DOCUMENT'
  | 'CLUSTERING';

export type EmbeddingComparisonPurpose =
  | 'asymmetric-retrieval'
  | 'symmetric-similarity'
  | 'clustering';

export type EmbeddingRecordKind =
  | 'lexicon-concept'
  | 'lexicon-expression'
  | 'candidate-group'
  | 'phrasebank-entry'
  | 'phrasebank-rule'
  | 'ephemeral-query';

export type SemanticEmbeddingContractErrorCode =
  | 'LEGACY_GEMINI_VECTOR_REJECTED'
  | 'INVALID_EMBEDDING_SPACE'
  | 'INVALID_TASK_PROFILE'
  | 'INCOMPATIBLE_EMBEDDING_SPACE'
  | 'INCOMPATIBLE_TASK_PURPOSE'
  | 'INVALID_EMBEDDING_VECTOR'
  | 'INVALID_EMBEDDING_RECORD'
  | 'BATCH_COUNT_MISMATCH'
  | 'DUPLICATE_BATCH_ITEM'
  | 'STALE_SOURCE_GENERATION'
  | 'INDEX_SCOPE_MISMATCH'
  | 'INDEX_SPACE_MISMATCH';

export class SemanticEmbeddingContractError extends Error {
  constructor(
    public readonly errorCode: SemanticEmbeddingContractErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SemanticEmbeddingContractError';
  }
}

export interface LocalEmbeddingSpaceIdentity {
  readonly engineKind: typeof LOCAL_EMBEDDING_ENGINE_KIND;
  readonly modelId: string;
  readonly repoId: string;
  readonly artifactRevision: string;
  readonly quantization: 'q4';
  readonly modality: 'text-only';
  readonly runtimeLibrary: typeof LOCAL_EMBEDDING_RUNTIME_LIBRARY;
  readonly runtimeVersion: string;
  readonly backendEngine: typeof LOCAL_EMBEDDING_ORT_WEB_ENGINE;
  readonly backendEngineVersion: string;
  readonly backend: LocalEmbeddingBackend;
  readonly promptProfileVersion: typeof LOCAL_EMBEDDING_PROMPT_PROFILE_VERSION;
  readonly preprocessingVersion: string;
  readonly dimension: 768;
  readonly normalization: 'l2-unit-v1';
}

export interface EmbeddingIndexScopeKey {
  readonly space: LocalEmbeddingSpaceIdentity;
  readonly taskProfile: EmbeddingTaskProfile;
  readonly taskType: EmbeddingTaskType;
}

export interface EmbeddingSourceFreshness {
  readonly sourceKind: 'local-directory' | 'browser-cache';
  readonly sourceGeneration: number;
  readonly libraryGeneration?: string;
  readonly libraryRevision?: number;
  readonly phrasebankWorkspaceId?: string;
  readonly phrasebankWorkspaceGeneration?: string;
  readonly phrasebankRevision?: number;
  readonly phrasebankSnapshotDigest?: string;
  readonly sessionRunId?: string;
  readonly sessionEpoch?: number;
  readonly sessionDocumentId?: string;
  readonly sessionPolicyIdentity?: string;
}

export interface RenderedEmbeddingRuntimeInput {
  readonly text: string;
  readonly title: string | null;
  readonly aliasesUsed: readonly string[];
  readonly inputSerializationVersion: typeof LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION;
  readonly compacted: boolean;
  readonly skippedReason: 'oversized-primary-surface' | 'empty-surface' | null;
}

export interface StructuredEmbeddingInputItem {
  readonly itemId: string;
  readonly kind: EmbeddingRecordKind;
  readonly surface: string;
  readonly aliases?: readonly string[];
  readonly language: string;
  readonly conceptId?: string;
  readonly title?: string | null;
  readonly domainContext?: string;
  readonly definitionText?: string;
  readonly taskProfile?: EmbeddingTaskProfile;
  readonly inputSerializationVersion?: string;
  readonly renderedText?: string;
  readonly renderedTitle?: string | null;
  readonly compacted?: boolean;
  readonly oversizedReason?: 'oversized-primary-surface' | 'empty-surface' | null;
  readonly contentDigest: string;
  readonly freshness: EmbeddingSourceFreshness;
}

export interface ValidatedEmbeddingRecord {
  readonly recordKey: string;
  readonly itemId: string;
  readonly kind: EmbeddingRecordKind;
  readonly surface: string;
  readonly language: string;
  readonly conceptId?: string;
  readonly title?: string | null;
  readonly contentDigest: string;
  readonly inputSerializationVersion?: string;
  readonly vector: Float32Array;
  readonly scope: EmbeddingIndexScopeKey;
  readonly freshness: EmbeddingSourceFreshness;
  readonly computedAtIso: string;
}

export type EmbeddingVectorEntry = ValidatedEmbeddingRecord;

export interface LocalBatchMetadataLike {
  readonly modelId: string;
  readonly repoId: string;
  readonly revision: string;
  readonly quantization: 'q4';
  readonly modality: 'text-only';
  readonly backend: 'webgpu' | 'wasm';
  readonly taskProfile: EmbeddingTaskProfile;
  readonly taskType: EmbeddingTaskType;
  readonly taskProfileVersion: 'embeddinggemma2-prompts-v1';
  readonly dimension: 768;
  readonly normalization: 'l2-unit-v1';
  readonly sourceKind: 'local-directory' | 'browser-cache';
  readonly sourceGeneration: number;
}

export interface LocalBatchResultLike {
  readonly vectors: readonly (readonly number[])[];
  readonly metadata: LocalBatchMetadataLike;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const GIT_SHA1_HEX_RE = /^[0-9a-f]{40}$/;

const TASK_PROFILE_TO_TYPE: Readonly<Record<EmbeddingTaskProfile, EmbeddingTaskType>> = {
  'retrieval-query': 'RETRIEVAL_QUERY',
  'retrieval-document': 'RETRIEVAL_DOCUMENT',
  'sts-similarity': 'SEMANTIC_SIMILARITY',
  clustering: 'CLUSTERING',
};

const TASK_TYPE_TO_PROFILE: Readonly<Record<EmbeddingTaskType, EmbeddingTaskProfile>> = {
  RETRIEVAL_QUERY: 'retrieval-query',
  RETRIEVAL_DOCUMENT: 'retrieval-document',
  SEMANTIC_SIMILARITY: 'sts-similarity',
  CLUSTERING: 'clustering',
};

export function mapTaskProfileToEmbeddingTaskType(
  profile: EmbeddingTaskProfile,
): EmbeddingTaskType {
  if (!Object.hasOwn(TASK_PROFILE_TO_TYPE, profile)) {
    throw new SemanticEmbeddingContractError(
      'INVALID_TASK_PROFILE',
      `Unsupported local embedding task profile "${String(profile)}".`,
    );
  }
  return TASK_PROFILE_TO_TYPE[profile];
}

export function mapEmbeddingTaskTypeToTaskProfile(
  taskType: EmbeddingTaskType,
): EmbeddingTaskProfile {
  if (!Object.hasOwn(TASK_TYPE_TO_PROFILE, taskType)) {
    throw new SemanticEmbeddingContractError(
      'INVALID_TASK_PROFILE',
      `Unsupported embedding taskType "${String(taskType)}".`,
    );
  }
  return TASK_TYPE_TO_PROFILE[taskType];
}

export function createLocalEmbeddingSpaceIdentity(params: {
  readonly backend: LocalEmbeddingBackend;
  readonly modelId?: string;
  readonly repoId?: string;
  readonly artifactRevision?: string;
  readonly runtimeVersion?: string;
  readonly backendEngineVersion?: string;
  readonly preprocessingVersion?: string;
}): LocalEmbeddingSpaceIdentity {
  const space: LocalEmbeddingSpaceIdentity = {
    engineKind: LOCAL_EMBEDDING_ENGINE_KIND,
    modelId: params.modelId ?? LOCAL_EMBEDDING_MODEL_ID,
    repoId: params.repoId ?? LOCAL_EMBEDDING_REPO_ID,
    artifactRevision: params.artifactRevision ?? LOCAL_EMBEDDING_ARTIFACT_REVISION,
    quantization: LOCAL_EMBEDDING_QUANTIZATION,
    modality: LOCAL_EMBEDDING_MODALITY,
    runtimeLibrary: LOCAL_EMBEDDING_RUNTIME_LIBRARY,
    runtimeVersion: params.runtimeVersion ?? LOCAL_EMBEDDING_RUNTIME_VERSION,
    backendEngine: LOCAL_EMBEDDING_ORT_WEB_ENGINE,
    backendEngineVersion:
      params.backendEngineVersion ?? LOCAL_EMBEDDING_ORT_WEB_VERSION,
    backend: params.backend,
    promptProfileVersion: LOCAL_EMBEDDING_PROMPT_PROFILE_VERSION,
    preprocessingVersion:
      params.preprocessingVersion ?? LOCAL_EMBEDDING_PREPROCESSING_VERSION,
    dimension: LOCAL_EMBEDDING_DIMENSION,
    normalization: LOCAL_EMBEDDING_NORMALIZATION,
  };
  assertValidLocalEmbeddingSpace(space);
  return space;
}

export function createLocalEmbeddingScopeKey(params: {
  readonly space: LocalEmbeddingSpaceIdentity;
  readonly taskProfile: EmbeddingTaskProfile;
}): EmbeddingIndexScopeKey {
  assertValidLocalEmbeddingSpace(params.space);
  const taskType = mapTaskProfileToEmbeddingTaskType(params.taskProfile);
  return {
    space: params.space,
    taskProfile: params.taskProfile,
    taskType,
  };
}

export function createScopeKeyFromBatchMetadata(
  metadata: LocalBatchMetadataLike,
  overrides?: {
    readonly runtimeVersion?: string;
    readonly backendEngineVersion?: string;
    readonly preprocessingVersion?: string;
  },
): EmbeddingIndexScopeKey {
  if (
    metadata.repoId !== LOCAL_EMBEDDING_REPO_ID ||
    metadata.revision !== LOCAL_EMBEDDING_ARTIFACT_REVISION ||
    metadata.quantization !== LOCAL_EMBEDDING_QUANTIZATION ||
    metadata.modality !== LOCAL_EMBEDDING_MODALITY ||
    metadata.dimension !== LOCAL_EMBEDDING_DIMENSION ||
    metadata.normalization !== LOCAL_EMBEDDING_NORMALIZATION ||
    metadata.taskProfileVersion !== LOCAL_EMBEDDING_PROMPT_PROFILE_VERSION
  ) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_SPACE',
      `Batch metadata does not match pinned local EmbeddingGemma 2 ONNX Q4 contract (${metadata.repoId}@${metadata.revision}).`,
    );
  }
  const expectedTaskType = mapTaskProfileToEmbeddingTaskType(metadata.taskProfile);
  if (metadata.taskType !== expectedTaskType) {
    throw new SemanticEmbeddingContractError(
      'INVALID_TASK_PROFILE',
      `Batch metadata taskProfile "${metadata.taskProfile}" disagrees with taskType "${metadata.taskType}".`,
    );
  }

  const space = createLocalEmbeddingSpaceIdentity({
    backend: metadata.backend,
    modelId: metadata.modelId,
    repoId: metadata.repoId,
    artifactRevision: metadata.revision,
    runtimeVersion: overrides?.runtimeVersion,
    backendEngineVersion: overrides?.backendEngineVersion,
    preprocessingVersion: overrides?.preprocessingVersion,
  });

  return {
    space,
    taskProfile: metadata.taskProfile,
    taskType: metadata.taskType,
  };
}

function isLegacyGeminiObject(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.modelId === 'string' && obj.modelId.toLowerCase().includes('gemini')) {
    return true;
  }
  if (typeof obj.modelVersion === 'string' && !obj.space) {
    return true;
  }
  const space = obj.space;
  if (
    typeof space === 'object' &&
    space !== null &&
    typeof (space as Record<string, unknown>).modelId === 'string' &&
    String((space as Record<string, unknown>).modelId)
      .toLowerCase()
      .includes('gemini')
  ) {
    return true;
  }
  return false;
}

export function isValidLocalEmbeddingSpace(
  space: unknown,
): space is LocalEmbeddingSpaceIdentity {
  if (typeof space !== 'object' || space === null) return false;
  if (isLegacyGeminiObject(space)) return false;
  const s = space as Partial<LocalEmbeddingSpaceIdentity>;
  return (
    s.engineKind === LOCAL_EMBEDDING_ENGINE_KIND &&
    typeof s.modelId === 'string' &&
    s.modelId === LOCAL_EMBEDDING_MODEL_ID &&
    typeof s.repoId === 'string' &&
    s.repoId === LOCAL_EMBEDDING_REPO_ID &&
    typeof s.artifactRevision === 'string' &&
    GIT_SHA1_HEX_RE.test(s.artifactRevision) &&
    s.artifactRevision === LOCAL_EMBEDDING_ARTIFACT_REVISION &&
    s.quantization === LOCAL_EMBEDDING_QUANTIZATION &&
    s.modality === LOCAL_EMBEDDING_MODALITY &&
    s.runtimeLibrary === LOCAL_EMBEDDING_RUNTIME_LIBRARY &&
    typeof s.runtimeVersion === 'string' &&
    s.runtimeVersion.trim().length > 0 &&
    s.backendEngine === LOCAL_EMBEDDING_ORT_WEB_ENGINE &&
    typeof s.backendEngineVersion === 'string' &&
    s.backendEngineVersion.trim().length > 0 &&
    (s.backend === 'webgpu' || s.backend === 'wasm') &&
    s.promptProfileVersion === LOCAL_EMBEDDING_PROMPT_PROFILE_VERSION &&
    typeof s.preprocessingVersion === 'string' &&
    s.preprocessingVersion.trim().length > 0 &&
    s.dimension === LOCAL_EMBEDDING_DIMENSION &&
    s.normalization === LOCAL_EMBEDDING_NORMALIZATION
  );
}

export function assertValidLocalEmbeddingSpace(
  space: unknown,
): asserts space is LocalEmbeddingSpaceIdentity {
  if (isLegacyGeminiObject(space)) {
    throw new SemanticEmbeddingContractError(
      'LEGACY_GEMINI_VECTOR_REJECTED',
      'Legacy paid Gemini embedding records or scopes are retired and cannot enter the local EmbeddingGemma 2 contract.',
    );
  }
  if (!isValidLocalEmbeddingSpace(space)) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_SPACE',
      'Invalid or unpinned local EmbeddingGemma 2 space identity.',
    );
  }
}

export function assertValidEmbeddingScope(
  scope: unknown,
): asserts scope is EmbeddingIndexScopeKey {
  if (isLegacyGeminiObject(scope)) {
    throw new SemanticEmbeddingContractError(
      'LEGACY_GEMINI_VECTOR_REJECTED',
      'Legacy paid Gemini embedding scope is retired and inadmissible.',
    );
  }
  if (typeof scope !== 'object' || scope === null) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_SPACE',
      'Embedding scope must be an object.',
    );
  }
  const s = scope as Partial<EmbeddingIndexScopeKey>;
  assertValidLocalEmbeddingSpace(s.space);
  const expectedType = mapTaskProfileToEmbeddingTaskType(
    s.taskProfile as EmbeddingTaskProfile,
  );
  if (s.taskType !== expectedType) {
    throw new SemanticEmbeddingContractError(
      'INVALID_TASK_PROFILE',
      `Scope taskProfile "${String(s.taskProfile)}" does not match taskType "${String(s.taskType)}".`,
    );
  }
}

/**
 * Unambiguous JSON-tuple canonical space identity key (immune to delimiter collision).
 */
export function formatEmbeddingSpaceKey(space: LocalEmbeddingSpaceIdentity): string {
  assertValidLocalEmbeddingSpace(space);
  return JSON.stringify([
    'local-embeddinggemma-2-space-v1',
    space.engineKind,
    space.modelId,
    space.repoId,
    space.artifactRevision,
    space.quantization,
    space.modality,
    space.runtimeLibrary,
    space.runtimeVersion,
    space.backendEngine,
    space.backendEngineVersion,
    space.backend,
    space.promptProfileVersion,
    space.preprocessingVersion,
    space.dimension,
    space.normalization,
  ]);
}

/**
 * Unambiguous JSON-tuple canonical storage scope key (space + exact task profile).
 */
export function formatEmbeddingScopeKey(scope: EmbeddingIndexScopeKey): string {
  assertValidEmbeddingScope(scope);
  return JSON.stringify([
    'local-embeddinggemma-2-scope-v1',
    formatEmbeddingSpaceKey(scope.space),
    scope.taskProfile,
    scope.taskType,
  ]);
}

/**
 * Unambiguous canonical record identity key (`kind` + `itemId`, zero delimiter collision).
 */
export function formatEmbeddingRecordKey(
  kind: EmbeddingRecordKind,
  itemId: string,
): string {
  if (typeof itemId !== 'string' || itemId.trim().length === 0) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      'Embedding record itemId must be a non-empty string.',
    );
  }
  return JSON.stringify([kind, itemId]);
}

export function areEmbeddingSpacesCompatible(
  a: LocalEmbeddingSpaceIdentity,
  b: LocalEmbeddingSpaceIdentity,
): boolean {
  if (!isValidLocalEmbeddingSpace(a) || !isValidLocalEmbeddingSpace(b)) {
    return false;
  }
  return (
    a.engineKind === b.engineKind &&
    a.modelId === b.modelId &&
    a.repoId === b.repoId &&
    a.artifactRevision === b.artifactRevision &&
    a.quantization === b.quantization &&
    a.modality === b.modality &&
    a.runtimeLibrary === b.runtimeLibrary &&
    a.runtimeVersion === b.runtimeVersion &&
    a.backendEngine === b.backendEngine &&
    a.backendEngineVersion === b.backendEngineVersion &&
    a.backend === b.backend &&
    a.promptProfileVersion === b.promptProfileVersion &&
    a.preprocessingVersion === b.preprocessingVersion &&
    a.dimension === b.dimension &&
    a.normalization === b.normalization
  );
}

/**
 * Checks whether two storage scopes share the exact same verified model space AND
 * exact same task profile (required for inserting into the same index partition).
 */
export function areStorageScopesIdentical(
  a: EmbeddingIndexScopeKey,
  b: EmbeddingIndexScopeKey,
): boolean {
  if (!areEmbeddingSpacesCompatible(a.space, b.space)) return false;
  if (a.taskProfile !== b.taskProfile || a.taskType !== b.taskType) return false;
  return (
    Object.hasOwn(TASK_PROFILE_TO_TYPE, a.taskProfile) &&
    TASK_PROFILE_TO_TYPE[a.taskProfile] === a.taskType
  );
}

/**
 * Alias for strict identical storage-scope equality.
 */
export const areEmbeddingScopesCompatible = areStorageScopesIdentical;

export type EmbeddingCompatibilityCheckResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly errorCode: SemanticEmbeddingContractErrorCode;
      readonly errorMessage: string;
    };

/**
 * Validates whether two scoped vectors may legally be compared for the declared
 * `purpose`:
 * - `asymmetric-retrieval`: directional `left = retrieval-query`, `right = retrieval-document`
 * - `symmetric-similarity`: `left = sts-similarity`, `right = sts-similarity`
 * - `clustering`: `left = clustering`, `right = clustering` (separate from retrieval/relation inference)
 */
export function validateEmbeddingComparisonCompatibility(
  left: EmbeddingIndexScopeKey,
  right: EmbeddingIndexScopeKey,
  purpose: EmbeddingComparisonPurpose,
): EmbeddingCompatibilityCheckResult {
  try {
    assertValidEmbeddingScope(left);
    assertValidEmbeddingScope(right);
  } catch (err) {
    if (err instanceof SemanticEmbeddingContractError) {
      return {
        ok: false,
        errorCode: err.errorCode,
        errorMessage: err.message,
      };
    }
    return {
      ok: false,
      errorCode: 'INVALID_EMBEDDING_SPACE',
      errorMessage: 'Invalid embedding scope.',
    };
  }

  if (!areEmbeddingSpacesCompatible(left.space, right.space)) {
    const mismatches: string[] = [];
    if (left.space.modelId !== right.space.modelId) mismatches.push('modelId');
    if (left.space.repoId !== right.space.repoId) mismatches.push('repoId');
    if (left.space.artifactRevision !== right.space.artifactRevision)
      mismatches.push('artifactRevision');
    if (left.space.quantization !== right.space.quantization)
      mismatches.push('quantization');
    if (left.space.modality !== right.space.modality) mismatches.push('modality');
    if (left.space.runtimeVersion !== right.space.runtimeVersion)
      mismatches.push('runtimeVersion');
    if (left.space.backendEngineVersion !== right.space.backendEngineVersion)
      mismatches.push('backendEngineVersion');
    if (left.space.backend !== right.space.backend) mismatches.push('backend');
    if (left.space.promptProfileVersion !== right.space.promptProfileVersion)
      mismatches.push('promptProfileVersion');
    if (left.space.preprocessingVersion !== right.space.preprocessingVersion)
      mismatches.push('preprocessingVersion');
    if (left.space.dimension !== right.space.dimension) mismatches.push('dimension');
    if (left.space.normalization !== right.space.normalization)
      mismatches.push('normalization');

    return {
      ok: false,
      errorCode: 'INCOMPATIBLE_EMBEDDING_SPACE',
      errorMessage: `Incompatible embedding spaces (${mismatches.join(', ') || 'space identity mismatch'}).`,
    };
  }

  switch (purpose) {
    case 'asymmetric-retrieval': {
      if (
        left.taskProfile !== 'retrieval-query' ||
        right.taskProfile !== 'retrieval-document'
      ) {
        return {
          ok: false,
          errorCode: 'INCOMPATIBLE_TASK_PURPOSE',
          errorMessage: `Asymmetric retrieval requires directional (retrieval-query -> retrieval-document), received (${left.taskProfile} -> ${right.taskProfile}).`,
        };
      }
      return { ok: true };
    }
    case 'symmetric-similarity': {
      if (
        left.taskProfile !== 'sts-similarity' ||
        right.taskProfile !== 'sts-similarity'
      ) {
        return {
          ok: false,
          errorCode: 'INCOMPATIBLE_TASK_PURPOSE',
          errorMessage: `Symmetric similarity requires (sts-similarity <-> sts-similarity), received (${left.taskProfile} <-> ${right.taskProfile}).`,
        };
      }
      return { ok: true };
    }
    case 'clustering': {
      if (
        left.taskProfile !== 'clustering' ||
        right.taskProfile !== 'clustering'
      ) {
        return {
          ok: false,
          errorCode: 'INCOMPATIBLE_TASK_PURPOSE',
          errorMessage: `Clustering requires (clustering <-> clustering), received (${left.taskProfile} <-> ${right.taskProfile}).`,
        };
      }
      return { ok: true };
    }
    default:
      return {
        ok: false,
        errorCode: 'INVALID_TASK_PROFILE',
        errorMessage: `Unsupported comparison purpose "${String(purpose)}".`,
      };
  }
}

/**
 * Validates that a raw numeric vector is non-empty, contains only finite numbers,
 * and normalizes it to unit L2 length ('l2-unit-v1'). Used by the inference
 * adapter to normalize raw ONNX sentence_embedding outputs.
 */
export function validateAndNormalizeEmbeddingVector(
  rawVector: unknown,
  expectedDimension: number = LOCAL_EMBEDDING_DIMENSION,
): { ok: true; vector: number[]; dimension: number } | { ok: false; error: string } {
  const isFloat32 = rawVector instanceof Float32Array;
  if ((!Array.isArray(rawVector) && !isFloat32) || rawVector.length === 0) {
    return { ok: false, error: 'Embedding vector must be a non-empty numeric vector.' };
  }

  if (expectedDimension !== undefined && rawVector.length !== expectedDimension) {
    return {
      ok: false,
      error: `Embedding vector dimension mismatch: expected ${expectedDimension}, received ${rawVector.length}.`,
    };
  }

  let sumSq = 0;
  const numeric: number[] = new Array(rawVector.length);
  for (let i = 0; i < rawVector.length; i++) {
    const val = rawVector[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return {
        ok: false,
        error: `Embedding vector contains non-finite value at index ${i}.`,
      };
    }
    numeric[i] = val;
    sumSq += val * val;
  }

  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm <= 1e-12) {
    return {
      ok: false,
      error: 'Embedding vector has zero or near-zero magnitude and cannot be L2-normalized.',
    };
  }

  const normalized = numeric.map((v) => v / norm);
  return {
    ok: true,
    vector: normalized,
    dimension: normalized.length,
  };
}

/**
 * Strictly validates an already-normalized vector at record/index ingestion:
 * rejects wrong dimension, non-finite values, zero vectors, and non-unit vectors
 * outside `LOCAL_EMBEDDING_UNIT_NORM_TOLERANCE` (`1e-3`), converting into a
 * bounded Float32Array.
 */
export function validateAdmissibleUnitVector(
  rawVector: unknown,
  expectedDimension: number = LOCAL_EMBEDDING_DIMENSION,
  normTolerance: number = LOCAL_EMBEDDING_UNIT_NORM_TOLERANCE,
): { ok: true; vector: Float32Array; norm: number } | { ok: false; error: string } {
  const isFloat32 = rawVector instanceof Float32Array;
  if ((!Array.isArray(rawVector) && !isFloat32) || rawVector.length === 0) {
    return {
      ok: false,
      error: 'Admissible embedding vector must be an Array or Float32Array.',
    };
  }
  if (rawVector.length !== expectedDimension) {
    return {
      ok: false,
      error: `Admissible embedding vector dimension mismatch: expected ${expectedDimension}, got ${rawVector.length}.`,
    };
  }

  let sumSq = 0;
  const f32 = new Float32Array(expectedDimension);
  for (let i = 0; i < expectedDimension; i++) {
    const v = rawVector[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      return {
        ok: false,
        error: `Admissible embedding vector contains non-finite value at index ${i}.`,
      };
    }
    f32[i] = v;
    const stored = f32[i]!;
    if (!Number.isFinite(stored)) {
      return {
        ok: false,
        error: `Embedding vector overflows Float32 at index ${i}.`,
      };
    }
    sumSq += stored * stored;
  }

  const norm = Math.sqrt(sumSq);
  if (!Number.isFinite(norm) || norm <= 1e-12) {
    return {
      ok: false,
      error: 'Admissible embedding vector has zero or near-zero norm.',
    };
  }
  if (Math.abs(norm - 1) > normTolerance) {
    return {
      ok: false,
      error: `Admissible embedding vector is not unit L2-normalized (norm=${norm.toFixed(6)}, tolerance=${normTolerance}).`,
    };
  }

  return { ok: true, vector: f32, norm };
}

export function assertValidValidatedEmbeddingRecord(
  record: unknown,
): asserts record is ValidatedEmbeddingRecord {
  if (typeof record !== 'object' || record === null) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      'Embedding record must be an object.',
    );
  }
  if (isLegacyGeminiObject(record)) {
    throw new SemanticEmbeddingContractError(
      'LEGACY_GEMINI_VECTOR_REJECTED',
      'Legacy Gemini embedding record is retired and cannot be admitted.',
    );
  }

  const rec = record as Partial<ValidatedEmbeddingRecord>;
  assertValidEmbeddingScope(rec.scope);

  if (typeof rec.itemId !== 'string' || rec.itemId.trim().length === 0) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      'Embedding record itemId must be non-empty.',
    );
  }
  if (
    rec.kind !== 'lexicon-concept' &&
    rec.kind !== 'lexicon-expression' &&
    rec.kind !== 'candidate-group' &&
    rec.kind !== 'phrasebank-entry' &&
    rec.kind !== 'phrasebank-rule' &&
    rec.kind !== 'ephemeral-query'
  ) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Unsupported embedding record kind "${String(rec.kind)}".`,
    );
  }

  const expectedRecordKey = formatEmbeddingRecordKey(rec.kind, rec.itemId);
  if (rec.recordKey !== expectedRecordKey) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Embedding recordKey "${String(rec.recordKey)}" does not match canonical identity ${expectedRecordKey}.`,
    );
  }

  if (typeof rec.surface !== 'string' || rec.surface.trim().length === 0) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Embedding record ${expectedRecordKey} must preserve a non-empty surface.`,
    );
  }
  if (typeof rec.language !== 'string' || rec.language.trim().length === 0) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Embedding record ${expectedRecordKey} must carry explicit language metadata.`,
    );
  }
  if (typeof rec.contentDigest !== 'string' || !SHA256_HEX_RE.test(rec.contentDigest)) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Embedding record ${expectedRecordKey} must carry a valid 64-hex SHA-256 contentDigest.`,
    );
  }

  if (
    typeof rec.freshness !== 'object' ||
    rec.freshness === null ||
    (rec.freshness.sourceKind !== 'local-directory' &&
      rec.freshness.sourceKind !== 'browser-cache') ||
    typeof rec.freshness.sourceGeneration !== 'number' ||
    !Number.isSafeInteger(rec.freshness.sourceGeneration) ||
    rec.freshness.sourceGeneration < 0
  ) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Embedding record ${expectedRecordKey} has invalid freshness/sourceGeneration metadata.`,
    );
  }

  const vecCheck = validateAdmissibleUnitVector(
    rec.vector,
    rec.scope.space.dimension,
  );
  if (!vecCheck.ok) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_VECTOR',
      `Embedding record ${expectedRecordKey} failed vector validation: ${vecCheck.error}`,
    );
  }
}

/**
 * Computes cosine similarity between two admissible local EmbeddingGemma 2
 * records after enforcing explicit purpose compatibility, space identity, and
 * unit vector integrity on both operands.
 */
export function computeScopedCosineSimilarity(
  a: ValidatedEmbeddingRecord,
  b: ValidatedEmbeddingRecord,
  purpose: EmbeddingComparisonPurpose,
): number {
  assertValidValidatedEmbeddingRecord(a);
  assertValidValidatedEmbeddingRecord(b);

  const compat = validateEmbeddingComparisonCompatibility(a.scope, b.scope, purpose);
  if (!compat.ok) {
    throw new SemanticEmbeddingContractError(compat.errorCode, compat.errorMessage);
  }

  let dot = 0;
  for (let i = 0; i < a.vector.length; i++) {
    dot += a.vector[i]! * b.vector[i]!;
  }
  return Math.max(-1, Math.min(1, dot));
}

export function computeAsymmetricRetrievalCosine(
  queryRecord: ValidatedEmbeddingRecord,
  documentRecord: ValidatedEmbeddingRecord,
): number {
  return computeScopedCosineSimilarity(
    queryRecord,
    documentRecord,
    'asymmetric-retrieval',
  );
}

export function computeSymmetricStsCosine(
  a: ValidatedEmbeddingRecord,
  b: ValidatedEmbeddingRecord,
): number {
  return computeScopedCosineSimilarity(a, b, 'symmetric-similarity');
}

function canonicalizeAliasesForEmbedding(
  surface: string,
  aliases?: readonly string[],
): string[] {
  if (!aliases || aliases.length === 0) return [];
  const trimmedSurface = surface.trim();
  const seen = new Set<string>([trimmedSurface]);
  const cleaned: string[] = [];
  for (const raw of aliases) {
    const t = raw.trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    cleaned.push(t);
  }
  cleaned.sort(compareCodeUnits);
  return cleaned;
}

function sanitizeTitleForPrompt(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : null;
}

/**
 * Single canonical mapping from a structured TermForge item to the exact
 * runtime text/title passed to EmbeddingGemma 2 (`embedTextBatch`).
 *
 * - Preserves exact scientific forms verbatim (no case-folding, no translation).
 * - Includes canonicalized active aliases, domain/section context, language tag,
 *   and approved definition/rule notes (never raw manuscript excerpts or unapproved evidence).
 * - Bounds secondary context deterministically so inputs stay safely under the
 *   runtime 2,048-token limit; refuses pathological oversized primary surfaces
 *   with an explicit `skippedReason` instead of silently truncating them.
 */
export function renderStructuredEmbeddingRuntimeInput(params: {
  readonly kind: EmbeddingRecordKind;
  readonly surface: string;
  readonly aliases?: readonly string[];
  readonly language: string;
  readonly title?: string | null;
  readonly domainContext?: string;
  readonly definitionText?: string;
  readonly taskProfile: EmbeddingTaskProfile;
}): RenderedEmbeddingRuntimeInput {
  const primary = params.surface.trim();
  if (!primary) {
    return {
      text: '',
      title: null,
      aliasesUsed: [],
      inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
      compacted: false,
      skippedReason: 'empty-surface',
    };
  }
  if (primary.length > MAX_EMBEDDING_PRIMARY_SURFACE_CHARS) {
    return {
      text: '',
      title: null,
      aliasesUsed: [],
      inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
      compacted: false,
      skippedReason: 'oversized-primary-surface',
    };
  }

  const orderedAliases = canonicalizeAliasesForEmbedding(primary, params.aliases);
  const lang = params.language.trim() || 'undetermined';
  const domain = (params.domainContext ?? '').replace(/\s+/g, ' ').trim();
  const definition = (params.definitionText ?? '').replace(/\s+/g, ' ').trim();

  const kindTitleMap: Record<EmbeddingRecordKind, string> = {
    'lexicon-concept': 'Lexicon Concept',
    'lexicon-expression': 'Lexicon Expression',
    'phrasebank-entry': 'Academic Phrase',
    'phrasebank-rule': 'Editorial Rule',
    'candidate-group': 'Discover Candidate',
    'ephemeral-query': 'Query',
  };

  const renderedTitle =
    params.taskProfile === 'retrieval-document'
      ? sanitizeTitleForPrompt(
          params.title ?? (domain ? `${kindTitleMap[params.kind]}: ${domain}` : kindTitleMap[params.kind]),
        )
      : null;

  const baseParts: string[] = [primary];
  if (domain) {
    baseParts.push(`Domain: ${domain}`);
  }
  baseParts.push(`Language: ${lang}`);

  let compacted = false;
  const aliasesUsed: string[] = [];

  const baseHeader = baseParts.join(' | ');
  let remainingBudget = Math.max(
    0,
    MAX_EMBEDDING_INPUT_RENDERED_CHARS - baseHeader.length,
  );

  // Add aliases deterministically within remaining budget
  const aliasPrefix = ' | Aliases: ';
  if (orderedAliases.length > 0 && remainingBudget > aliasPrefix.length + 12) {
    let aliasBudget = remainingBudget - aliasPrefix.length;
    for (const alias of orderedAliases) {
      const sepLen = aliasesUsed.length > 0 ? 2 : 0;
      if (alias.length + sepLen <= aliasBudget) {
        aliasesUsed.push(alias);
        aliasBudget -= alias.length + sepLen;
      } else {
        compacted = true;
        break;
      }
    }
    if (aliasesUsed.length > 0) {
      remainingBudget -=
        aliasPrefix.length + aliasesUsed.join(', ').length;
    }
  } else if (orderedAliases.length > 0) {
    compacted = true;
  }

  // Add approved definition/usage context within remaining budget
  let usedDefinition = '';
  const defPrefix = ' | Context: ';
  if (definition.length > 0 && remainingBudget > defPrefix.length + 16) {
    const allowedDefChars = remainingBudget - defPrefix.length;
    if (definition.length <= allowedDefChars) {
      usedDefinition = definition;
    } else {
      usedDefinition = definition.slice(0, allowedDefChars).trimEnd();
      compacted = true;
    }
  } else if (definition.length > 0) {
    compacted = true;
  }

  const finalSegments: string[] = [baseHeader];
  if (aliasesUsed.length > 0) {
    finalSegments.push(`Aliases: ${aliasesUsed.join(', ')}`);
  }
  if (usedDefinition.length > 0) {
    finalSegments.push(`Context: ${usedDefinition}`);
  }

  return {
    text: finalSegments.join(' | '),
    title: renderedTitle,
    aliasesUsed,
    inputSerializationVersion: LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
    compacted,
    skippedReason: null,
  };
}

/**
 * Computes a deterministic SHA-256 content digest over EVERY effective
 * inference input (kind, itemId, verbatim surface, ordered aliases as rendered,
 * language, taskProfile, title, domainContext, definitionText, rendered text &
 * inputSerializationVersion) so any effective input change invalidates cached
 * vectors cleanly while preserving exact scientific forms.
 */
export async function computeEmbeddingContentDigest(params: {
  readonly kind: EmbeddingRecordKind;
  readonly itemId: string;
  readonly surface: string;
  readonly aliases?: readonly string[];
  readonly language: string;
  readonly title?: string | null;
  readonly domainContext?: string;
  readonly definitionText?: string;
  readonly taskProfile?: EmbeddingTaskProfile;
  readonly inputSerializationVersion?: string;
  readonly renderedText?: string;
  readonly renderedTitle?: string | null;
}): Promise<string> {
  const effectiveTaskProfile = params.taskProfile ?? 'retrieval-document';
  const rendered =
    params.renderedText !== undefined
      ? {
          text: params.renderedText,
          title: params.renderedTitle ?? params.title ?? null,
          aliasesUsed: canonicalizeAliasesForEmbedding(
            params.surface,
            params.aliases,
          ),
          inputSerializationVersion:
            params.inputSerializationVersion ??
            LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
        }
      : renderStructuredEmbeddingRuntimeInput({
          kind: params.kind,
          surface: params.surface,
          aliases: params.aliases,
          language: params.language,
          title: params.title,
          domainContext: params.domainContext,
          definitionText: params.definitionText,
          taskProfile: effectiveTaskProfile,
        });

  return digest({
    schema: 'termforge-embedding-content-v2',
    inputSerializationVersion: rendered.inputSerializationVersion,
    taskProfile: effectiveTaskProfile,
    kind: params.kind,
    itemId: params.itemId,
    surface: params.surface,
    aliases: rendered.aliasesUsed,
    language: params.language,
    title: rendered.title,
    domainContext: params.domainContext ?? '',
    definitionText: params.definitionText ?? '',
    renderedText: rendered.text,
  });
}

/**
 * Atomically converts an ordered `LocalEmbeddingBatchResult` from the FC05
 * adapter together with its structured input descriptors into validated
 * Float32 `ValidatedEmbeddingRecord` instances. Rejects stale generations,
 * duplicates, count/order mismatches, non-finite/zero/non-unit vectors, or
 * metadata mismatches with zero partial output.
 */
export function convertLocalBatchResultToValidatedRecords(params: {
  readonly items: readonly StructuredEmbeddingInputItem[];
  readonly batchResult: LocalBatchResultLike;
  readonly expectedTaskProfile: EmbeddingTaskProfile;
  readonly expectedSourceGeneration?: number;
  readonly runtimeVersion?: string;
  readonly backendEngineVersion?: string;
  readonly preprocessingVersion?: string;
  readonly computedAtIso?: string;
}): {
  readonly scope: EmbeddingIndexScopeKey;
  readonly records: readonly ValidatedEmbeddingRecord[];
} {
  const { items, batchResult, expectedTaskProfile } = params;
  if (!Array.isArray(items) || items.length === 0) {
    throw new SemanticEmbeddingContractError(
      'BATCH_COUNT_MISMATCH',
      'Cannot convert empty embedding batch.',
    );
  }
  if (!batchResult || !Array.isArray(batchResult.vectors)) {
    throw new SemanticEmbeddingContractError(
      'BATCH_COUNT_MISMATCH',
      'Batch result vectors array is missing.',
    );
  }
  if (batchResult.vectors.length !== items.length) {
    throw new SemanticEmbeddingContractError(
      'BATCH_COUNT_MISMATCH',
      `Batch vector count mismatch: expected ${items.length}, received ${batchResult.vectors.length}.`,
    );
  }

  const meta = batchResult.metadata;
  if (meta.taskProfile !== expectedTaskProfile) {
    throw new SemanticEmbeddingContractError(
      'INVALID_TASK_PROFILE',
      `Expected taskProfile "${expectedTaskProfile}" but batch produced "${meta.taskProfile}".`,
    );
  }
  if (
    params.expectedSourceGeneration !== undefined &&
    meta.sourceGeneration !== params.expectedSourceGeneration
  ) {
    throw new SemanticEmbeddingContractError(
      'STALE_SOURCE_GENERATION',
      `Stale embedding batch: expected sourceGeneration ${params.expectedSourceGeneration}, got ${meta.sourceGeneration}.`,
    );
  }

  const scope = createScopeKeyFromBatchMetadata(meta, {
    runtimeVersion: params.runtimeVersion,
    backendEngineVersion: params.backendEngineVersion,
    preprocessingVersion: params.preprocessingVersion,
  });

  const computedAtIso = params.computedAtIso ?? new Date().toISOString();
  const seenKeys = new Set<string>();
  const validated: ValidatedEmbeddingRecord[] = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    const rawVec = batchResult.vectors[i];
    const recordKey = formatEmbeddingRecordKey(item.kind, item.itemId);

    if (seenKeys.has(recordKey)) {
      throw new SemanticEmbeddingContractError(
        'DUPLICATE_BATCH_ITEM',
        `Duplicate item ${recordKey} in embedding batch.`,
      );
    }
    seenKeys.add(recordKey);

    if (
      item.freshness.sourceGeneration !== meta.sourceGeneration ||
      item.freshness.sourceKind !== meta.sourceKind
    ) {
      throw new SemanticEmbeddingContractError(
        'STALE_SOURCE_GENERATION',
        `Item ${recordKey} freshness (${item.freshness.sourceKind}@${item.freshness.sourceGeneration}) disagrees with batch (${meta.sourceKind}@${meta.sourceGeneration}).`,
      );
    }

    const vecCheck = validateAdmissibleUnitVector(rawVec, scope.space.dimension);
    if (!vecCheck.ok) {
      throw new SemanticEmbeddingContractError(
        'INVALID_EMBEDDING_VECTOR',
        `Item ${recordKey} vector invalid: ${vecCheck.error}`,
      );
    }

    const record: ValidatedEmbeddingRecord = {
      recordKey,
      itemId: item.itemId,
      kind: item.kind,
      surface: item.surface,
      language: item.language,
      conceptId: item.conceptId,
      title: item.renderedTitle ?? item.title ?? null,
      contentDigest: item.contentDigest,
      inputSerializationVersion:
        item.inputSerializationVersion ?? LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
      vector: vecCheck.vector,
      scope,
      freshness: item.freshness,
      computedAtIso,
    };

    assertValidValidatedEmbeddingRecord(record);
    validated.push(record);
  }

  return { scope, records: validated };
}

/**
 * Deterministic comparator over EmbeddingRecord identity keys.
 */
export function compareEmbeddingRecordKeys(a: string, b: string): number {
  return compareCodeUnits(a, b);
}

/* -------------------------------------------------------------------------- */
/* Isolated Retired Legacy Gemini Wire Types (Fail-Closed 410 Security Tests) */
/* -------------------------------------------------------------------------- */

/** @deprecated Paid remote Gemini embedding API is permanently retired (TF-FC-ADR-001). */
export const RETIRED_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2-preview' as const;

/** @deprecated Retained solely for fail-closed 410 route & security regression tests. */
export const DEFAULT_GEMINI_EMBEDDING_MODEL = RETIRED_GEMINI_EMBEDDING_MODEL;

/** @deprecated Retained solely for fail-closed 410 route & transport schema tests. */
export interface EmbeddingBatchRequestItem {
  itemId: string;
  surface: string;
  language: string;
  kind: 'candidate-group' | 'lexicon-concept' | 'lexicon-expression';
  conceptId?: string;
  contextHint?: string;
}

/** @deprecated Retained solely for fail-closed 410 route & transport schema tests. */
export interface GeminiEmbeddingBatchRequest {
  modelId?: string;
  taskType?: EmbeddingTaskType;
  outputDimensionality?: number;
  userConsented: boolean;
  items: EmbeddingBatchRequestItem[];
}

/** @deprecated Retained solely for fail-closed 410 route & transport schema tests. */
export interface GeminiEmbeddingBatchResponse {
  ok: boolean;
  configured: boolean;
  modelId: string;
  modelVersion: string;
  taskType: EmbeddingTaskType;
  dimension: number;
  normalization: 'l2-unit-v1';
  records: readonly never[];
  errorCode?: string;
  errorMessage?: string;
}
