/**
 * PR11 — Gemini Embedding 2 Domain Contract & Vector Index Validation
 *
 * Enforces strict vector compatibility, dimension consistency, finite values,
 * L2 normalization, and explicit provenance metadata so vectors from different
 * models, task types, or dimensions are never silently mixed.
 */

export const DEFAULT_GEMINI_EMBEDDING_MODEL = 'gemini-embedding-2-preview';
export const DEFAULT_GEMINI_EMBEDDING_DIMENSION = 768;

export type EmbeddingTaskType =
  | 'SEMANTIC_SIMILARITY'
  | 'RETRIEVAL_QUERY'
  | 'RETRIEVAL_DOCUMENT'
  | 'CLUSTERING';

export interface EmbeddingIndexScopeKey {
  modelId: string;
  modelVersion: string;
  taskType: EmbeddingTaskType;
  dimension: number;
  normalization: 'l2-unit-v1';
}

export interface ValidatedEmbeddingRecord {
  itemId: string;
  surface: string;
  language: string;
  kind: 'candidate-group' | 'lexicon-concept' | 'lexicon-expression';
  conceptId?: string;
  vector: readonly number[];
  scope: EmbeddingIndexScopeKey;
  computedAtIso: string;
}

export type EmbeddingVectorEntry = ValidatedEmbeddingRecord;

export interface EmbeddingBatchRequestItem {
  itemId: string;
  surface: string;
  language: string;
  kind: 'candidate-group' | 'lexicon-concept' | 'lexicon-expression';
  conceptId?: string;
  contextHint?: string;
}

export interface GeminiEmbeddingBatchRequest {
  modelId?: string;
  taskType?: EmbeddingTaskType;
  outputDimensionality?: number;
  userConsented: boolean;
  items: EmbeddingBatchRequestItem[];
}

export interface GeminiEmbeddingBatchResponse {
  ok: boolean;
  configured: boolean;
  modelId: string;
  modelVersion: string;
  taskType: EmbeddingTaskType;
  dimension: number;
  normalization: 'l2-unit-v1';
  records: ValidatedEmbeddingRecord[];
  errorCode?: string;
  errorMessage?: string;
}

/**
 * Formats a deterministic scope key string. Vector comparisons are ONLY legal
 * when two records share the exact same formatted scope string.
 */
export function formatEmbeddingScopeKey(scope: EmbeddingIndexScopeKey): string {
  return `${scope.modelId}::${scope.modelVersion}::${scope.taskType}::dim=${scope.dimension}::${scope.normalization}`;
}

export function areEmbeddingScopesCompatible(
  a: EmbeddingIndexScopeKey,
  b: EmbeddingIndexScopeKey,
): boolean {
  return (
    a.modelId === b.modelId &&
    a.modelVersion === b.modelVersion &&
    a.taskType === b.taskType &&
    a.dimension === b.dimension &&
    a.normalization === b.normalization
  );
}

/**
 * Validates that a raw numeric vector is non-empty, contains only finite numbers,
 * and normalizes it to unit L2 length ('l2-unit-v1'). Fails closed on zero or NaN vectors.
 */
export function validateAndNormalizeEmbeddingVector(
  rawVector: unknown,
  expectedDimension?: number,
): { ok: true; vector: number[]; dimension: number } | { ok: false; error: string } {
  if (!Array.isArray(rawVector) || rawVector.length === 0) {
    return { ok: false, error: 'Embedding vector must be a non-empty numeric array.' };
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
 * Computes cosine similarity between two L2-normalized vectors after verifying
 * that their scopes and dimensions match.
 */
export function computeScopedCosineSimilarity(
  a: ValidatedEmbeddingRecord,
  b: ValidatedEmbeddingRecord,
): number {
  if (!areEmbeddingScopesCompatible(a.scope, b.scope)) {
    throw new Error(
      `Incompatible embedding scopes: ${formatEmbeddingScopeKey(a.scope)} vs ${formatEmbeddingScopeKey(b.scope)}`,
    );
  }
  if (a.vector.length !== b.vector.length) {
    throw new Error(
      `Embedding dimension mismatch: ${a.vector.length} vs ${b.vector.length}`,
    );
  }
  let dot = 0;
  for (let i = 0; i < a.vector.length; i++) {
    dot += a.vector[i] * b.vector[i];
  }
  return Math.max(-1, Math.min(1, dot));
}
