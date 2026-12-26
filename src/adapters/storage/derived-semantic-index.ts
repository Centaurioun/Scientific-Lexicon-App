import Dexie, { type Table } from 'dexie';
import {
  assertValidEmbeddingScope,
  formatEmbeddingRecordKey,
  formatEmbeddingScopeKey,
  formatEmbeddingSpaceKey,
  LOCAL_EMBEDDING_DIMENSION,
  LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
  SemanticEmbeddingContractError,
  validateAdmissibleUnitVector,
  type EmbeddingIndexScopeKey,
  type EmbeddingRecordKind,
  type EmbeddingTaskProfile,
  type ValidatedEmbeddingRecord,
} from '@/domain/semantic-embeddings';

/**
 * FC-B06B (FC06 Part B) — Separate Versioned Noncanonical Derived Semantic Index Store
 *
 * - Stored in its own Dexie IndexedDB database (`termforge-derived-semantic-index-v1`),
 *   strictly separate from canonical `termforge-library-v1` stores, backups, and Phrasebank.
 * - Stores ONLY approved durable identities (`lexicon-concept`, `lexicon-expression`,
 *   `phrasebank-entry`, `phrasebank-rule`), compact 3,072-byte Float32 `ArrayBuffer`
 *   payloads, content digests, and collection freshness metadata.
 * - NEVER stores raw manuscript text, evidence excerpts, labels, definitions,
 *   Discover `candidate-group` rows, `ephemeral-query` vectors, or credentials.
 * - Validates every untrusted read and enforces monotonic `cacheEpoch` CAS (plus
 *   optional `navigator.locks` cross-tab coordination) so concurrent clears,
 *   resets, or multi-tab edits never resurrect stale vectors.
 */

export const DEFAULT_DERIVED_SEMANTIC_DB_NAME =
  'termforge-derived-semantic-index-v1' as const;
export const DERIVED_SEMANTIC_SCHEMA_VERSION = 1 as const;
export const DERIVED_VECTOR_BYTE_LENGTH =
  LOCAL_EMBEDDING_DIMENSION * Float32Array.BYTES_PER_ELEMENT; // 768 * 4 = 3,072 bytes
export const DERIVED_SEMANTIC_LOCK_NAME =
  'termforge-derived-semantic-index-v1-lock' as const;

export type DurableSemanticRecordKind =
  | 'lexicon-concept'
  | 'lexicon-expression'
  | 'phrasebank-entry'
  | 'phrasebank-rule';

export type DerivedCollectionKind = 'lexicon' | 'phrasebank';

const DURABLE_RECORD_KINDS = new Set<string>([
  'lexicon-concept',
  'lexicon-expression',
  'phrasebank-entry',
  'phrasebank-rule',
]);

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export function isDurableSemanticRecordKind(
  kind: string,
): kind is DurableSemanticRecordKind {
  return DURABLE_RECORD_KINDS.has(kind);
}

export function resolveCollectionKindForRecord(
  kind: DurableSemanticRecordKind,
): DerivedCollectionKind {
  return kind === 'lexicon-concept' || kind === 'lexicon-expression'
    ? 'lexicon'
    : 'phrasebank';
}

export function formatDerivedStorageKey(
  scopeKey: string,
  recordKey: string,
): string {
  return JSON.stringify([scopeKey, recordKey]);
}

export interface DerivedCollectionWatermarks {
  readonly lexiconGeneration?: string | null;
  readonly lexiconRevision?: number | null;
  readonly phrasebankWorkspaceId?: string | null;
  readonly phrasebankGeneration?: string | null;
  readonly phrasebankRevision?: number | null;
  readonly phrasebankSnapshotDigest?: string | null;
}

export interface DerivedSemanticMetaRecord extends DerivedCollectionWatermarks {
  readonly key: 'derived-index-state';
  readonly schemaVersion: typeof DERIVED_SEMANTIC_SCHEMA_VERSION;
  readonly persistenceEnabled: boolean;
  readonly cacheEpoch: number;
  readonly updatedAtIso: string;
}

/**
 * Compact disk representation persisted in IndexedDB. Deliberately omits
 * labels/surfaces/definitions/manuscripts; labels are rehydrated from verified
 * canonical Lexicon/Phrasebank records during reconciliation.
 */
export interface PersistedDerivedVectorRow {
  readonly storageKey: string;
  readonly schemaVersion: typeof DERIVED_SEMANTIC_SCHEMA_VERSION;
  readonly scopeKey: string;
  readonly spaceKey: string;
  readonly taskProfile: EmbeddingTaskProfile;
  readonly collection: DerivedCollectionKind;
  readonly recordKey: string;
  readonly kind: DurableSemanticRecordKind;
  readonly itemId: string;
  readonly conceptId?: string;
  readonly language: string;
  readonly contentDigest: string;
  readonly inputSerializationVersion: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly collectionWorkspaceId?: string;
  readonly collectionSnapshotDigest?: string;
  readonly scope: EmbeddingIndexScopeKey;
  readonly sourceKind: 'local-directory' | 'browser-cache';
  readonly sourceGeneration: number;
  readonly vectorBuffer: ArrayBuffer;
  readonly computedAtIso: string;
}

export interface DecodedDerivedVectorRow {
  readonly row: PersistedDerivedVectorRow;
  readonly vector: Float32Array;
}

export type DerivedStorageErrorCode =
  | 'STORAGE_UNSUPPORTED'
  | 'QUOTA_EXCEEDED'
  | 'EPOCH_CONFLICT'
  | 'STALE_REVISION'
  | 'STORAGE_ERROR';

export type DerivedStoreReadResult =
  | {
      readonly ok: true;
      readonly meta: DerivedSemanticMetaRecord;
      readonly validRows: readonly DecodedDerivedVectorRow[];
      readonly corruptedStorageKeys: readonly string[];
      readonly corruptedRowCount: number;
    }
  | {
      readonly ok: false;
      readonly errorCode: DerivedStorageErrorCode;
      readonly errorMessage: string;
    };

export type DerivedStoreWriteResult =
  | {
      readonly ok: true;
      readonly writtenCount: number;
      readonly cacheEpoch: number;
    }
  | {
      readonly ok: false;
      readonly errorCode: DerivedStorageErrorCode;
      readonly errorMessage: string;
    };

export type DerivedStoreMetaResult =
  | {
      readonly ok: true;
      readonly meta: DerivedSemanticMetaRecord;
    }
  | {
      readonly ok: false;
      readonly errorCode: DerivedStorageErrorCode;
      readonly errorMessage: string;
    };

export interface UpdateCollectionMetaOptions {
  /** Optional storage keys to delete atomically in the same transaction as the watermark update. */
  readonly deleteStorageKeys?: readonly string[];
}

export interface DerivedSemanticIndexStore {
  isSupported(): boolean;
  readMeta(): Promise<DerivedStoreMetaResult>;
  setPersistenceEnabled(
    enabled: boolean,
    nowIso?: string,
  ): Promise<DerivedStoreMetaResult>;
  readAllValidatedRows(): Promise<DerivedStoreReadResult>;
  putValidatedRecords(
    records: readonly ValidatedEmbeddingRecord[],
    expectedEpoch: number,
  ): Promise<DerivedStoreWriteResult>;
  deleteStorageKeys(
    storageKeys: readonly string[],
    expectedEpoch: number,
  ): Promise<DerivedStoreWriteResult>;
  updateCollectionMeta(
    watermarks: DerivedCollectionWatermarks,
    expectedEpoch: number,
    nowIso?: string,
    options?: UpdateCollectionMetaOptions,
  ): Promise<DerivedStoreMetaResult>;
  clearAllVectors(nowIso?: string): Promise<DerivedStoreMetaResult>;
  close?(): void;
}

/**
 * Encodes a validated 768-d Float32Array into an exact, standalone 3,072-byte
 * `ArrayBuffer` (copying only the active byte view, never leaking larger slabs).
 */
export function encodeFloat32VectorBuffer(vector: Float32Array): ArrayBuffer {
  const check = validateAdmissibleUnitVector(vector, LOCAL_EMBEDDING_DIMENSION);
  if (!check.ok) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_VECTOR',
      `Cannot serialize invalid vector: ${check.error}`,
    );
  }
  const copy = new Float32Array(LOCAL_EMBEDDING_DIMENSION);
  copy.set(check.vector);
  return copy.buffer;
}

/**
 * Decodes an untrusted persisted `ArrayBuffer` (or typed array view) strictly
 * enforcing exact 3,072-byte Float32 length, finite values, and unit L2 norm.
 */
export function decodeAndValidateFloat32VectorBuffer(
  raw: unknown,
): { readonly ok: true; readonly vector: Float32Array } | { readonly ok: false; readonly error: string } {
  let bytes: Uint8Array;
  if (raw instanceof ArrayBuffer) {
    if (raw.byteLength !== DERIVED_VECTOR_BYTE_LENGTH) {
      return {
        ok: false,
        error: `Unexpected vector byteLength ${raw.byteLength} (expected ${DERIVED_VECTOR_BYTE_LENGTH}).`,
      };
    }
    bytes = new Uint8Array(raw);
  } else if (ArrayBuffer.isView(raw)) {
    if (raw.byteLength !== DERIVED_VECTOR_BYTE_LENGTH) {
      return {
        ok: false,
        error: `Unexpected vector view byteLength ${raw.byteLength} (expected ${DERIVED_VECTOR_BYTE_LENGTH}).`,
      };
    }
    bytes = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  } else {
    return {
      ok: false,
      error: 'Persisted vector payload is not an ArrayBuffer.',
    };
  }

  const aligned = new ArrayBuffer(DERIVED_VECTOR_BYTE_LENGTH);
  new Uint8Array(aligned).set(bytes);
  const f32 = new Float32Array(aligned);
  const check = validateAdmissibleUnitVector(f32, LOCAL_EMBEDDING_DIMENSION);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  return { ok: true, vector: check.vector };
}

/**
 * Converts a validated runtime record into a compact, stripped disk row.
 * Strictly blocks transient kinds (`candidate-group`, `ephemeral-query`) and
 * requires explicit canonical collection generation/revision metadata.
 */
export function serializeValidatedRecordToDerivedRow(
  record: ValidatedEmbeddingRecord,
): PersistedDerivedVectorRow {
  if (!isDurableSemanticRecordKind(record.kind)) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Record kind "${record.kind}" is transient (RAM-only) and cannot be persisted in derived IndexedDB storage.`,
    );
  }
  assertValidEmbeddingScope(record.scope);
  if (
    record.scope.taskProfile !== 'retrieval-document' &&
    record.scope.taskProfile !== 'sts-similarity' &&
    record.scope.taskProfile !== 'clustering'
  ) {
    throw new SemanticEmbeddingContractError(
      'INVALID_TASK_PROFILE',
      `Task profile "${record.scope.taskProfile}" cannot be persisted in derived storage.`,
    );
  }

  const collection = resolveCollectionKindForRecord(record.kind);
  let collectionGeneration = '';
  let collectionRevision = -1;
  let collectionWorkspaceId: string | undefined;
  let collectionSnapshotDigest: string | undefined;

  if (collection === 'lexicon') {
    if (
      typeof record.freshness.libraryGeneration !== 'string' ||
      record.freshness.libraryGeneration.trim().length === 0 ||
      typeof record.freshness.libraryRevision !== 'number' ||
      !Number.isSafeInteger(record.freshness.libraryRevision) ||
      record.freshness.libraryRevision < 0
    ) {
      throw new SemanticEmbeddingContractError(
        'INVALID_EMBEDDING_RECORD',
        `Durable Lexicon record ${record.recordKey} requires valid libraryGeneration and libraryRevision before persistence.`,
      );
    }
    collectionGeneration = record.freshness.libraryGeneration;
    collectionRevision = record.freshness.libraryRevision;
  } else {
    if (
      typeof record.freshness.phrasebankWorkspaceId !== 'string' ||
      record.freshness.phrasebankWorkspaceId.trim().length === 0 ||
      typeof record.freshness.phrasebankWorkspaceGeneration !== 'string' ||
      record.freshness.phrasebankWorkspaceGeneration.trim().length === 0 ||
      typeof record.freshness.phrasebankRevision !== 'number' ||
      !Number.isSafeInteger(record.freshness.phrasebankRevision) ||
      record.freshness.phrasebankRevision < 0 ||
      typeof record.freshness.phrasebankSnapshotDigest !== 'string' ||
      !SHA256_HEX_RE.test(record.freshness.phrasebankSnapshotDigest)
    ) {
      throw new SemanticEmbeddingContractError(
        'INVALID_EMBEDDING_RECORD',
        `Durable Phrasebank record ${record.recordKey} requires verified workspaceId, workspaceGeneration, workspaceRevision, and snapshotDigest before persistence.`,
      );
    }
    collectionGeneration = record.freshness.phrasebankWorkspaceGeneration;
    collectionRevision = record.freshness.phrasebankRevision;
    collectionWorkspaceId = record.freshness.phrasebankWorkspaceId;
    collectionSnapshotDigest = record.freshness.phrasebankSnapshotDigest;
  }

  const scopeKey = formatEmbeddingScopeKey(record.scope);
  const spaceKey = formatEmbeddingSpaceKey(record.scope.space);
  const recordKey = formatEmbeddingRecordKey(record.kind, record.itemId);
  if (recordKey !== record.recordKey) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Mismatched recordKey "${record.recordKey}" vs canonical ${recordKey}.`,
    );
  }
  if (!SHA256_HEX_RE.test(record.contentDigest)) {
    throw new SemanticEmbeddingContractError(
      'INVALID_EMBEDDING_RECORD',
      `Invalid contentDigest on ${recordKey}.`,
    );
  }

  return {
    storageKey: formatDerivedStorageKey(scopeKey, recordKey),
    schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
    scopeKey,
    spaceKey,
    taskProfile: record.scope.taskProfile,
    collection,
    recordKey,
    kind: record.kind,
    itemId: record.itemId,
    ...(record.conceptId ? { conceptId: record.conceptId } : {}),
    language: record.language,
    contentDigest: record.contentDigest,
    inputSerializationVersion:
      record.inputSerializationVersion ??
      LOCAL_EMBEDDING_INPUT_SERIALIZATION_VERSION,
    collectionGeneration,
    collectionRevision,
    ...(collectionWorkspaceId ? { collectionWorkspaceId } : {}),
    ...(collectionSnapshotDigest ? { collectionSnapshotDigest } : {}),
    scope: record.scope,
    sourceKind: record.freshness.sourceKind,
    sourceGeneration: record.freshness.sourceGeneration,
    vectorBuffer: encodeFloat32VectorBuffer(record.vector),
    computedAtIso: record.computedAtIso,
  };
}

/**
 * Validates an untrusted row read from IndexedDB. Rejects legacy Gemini rows,
 * transient kinds, corrupted keys, wrong schema versions, invalid digests, or
 * non-unit / non-finite / wrong-length binary buffers.
 */
export function validateUntrustedDerivedRow(
  raw: unknown,
): { readonly ok: true; readonly decoded: DecodedDerivedVectorRow } | { readonly ok: false; readonly storageKey: string | null; readonly reason: string } {
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, storageKey: null, reason: 'Row is not an object.' };
  }
  const r = raw as Partial<PersistedDerivedVectorRow> & Record<string, unknown>;
  const rawStorageKey = typeof r.storageKey === 'string' ? r.storageKey : null;

  if (r.schemaVersion !== DERIVED_SEMANTIC_SCHEMA_VERSION) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: `Unsupported derived schemaVersion ${String(r.schemaVersion)}.`,
    };
  }
  if (typeof r.kind !== 'string' || !isDurableSemanticRecordKind(r.kind)) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: `Inadmissible or non-durable record kind "${String(r.kind)}".`,
    };
  }
  if (typeof r.itemId !== 'string' || r.itemId.trim().length === 0) {
    return { ok: false, storageKey: rawStorageKey, reason: 'Missing itemId.' };
  }

  try {
    assertValidEmbeddingScope(r.scope);
  } catch (err) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: err instanceof Error ? err.message : 'Invalid scope.',
    };
  }

  const scope = r.scope as EmbeddingIndexScopeKey;
  if (scope.taskProfile === 'retrieval-query') {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Ephemeral retrieval-query vectors are inadmissible in persistent storage.',
    };
  }

  const expectedScopeKey = formatEmbeddingScopeKey(scope);
  const expectedSpaceKey = formatEmbeddingSpaceKey(scope.space);
  const expectedRecordKey = formatEmbeddingRecordKey(r.kind, r.itemId);
  const expectedStorageKey = formatDerivedStorageKey(
    expectedScopeKey,
    expectedRecordKey,
  );

  if (
    r.scopeKey !== expectedScopeKey ||
    r.spaceKey !== expectedSpaceKey ||
    r.recordKey !== expectedRecordKey ||
    r.storageKey !== expectedStorageKey ||
    r.taskProfile !== scope.taskProfile
  ) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Key or taskProfile integrity mismatch.',
    };
  }

  const expectedCollection = resolveCollectionKindForRecord(r.kind);
  if (r.collection !== expectedCollection) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Collection kind mismatch.',
    };
  }

  if (typeof r.contentDigest !== 'string' || !SHA256_HEX_RE.test(r.contentDigest)) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Invalid SHA-256 contentDigest.',
    };
  }
  if (
    typeof r.inputSerializationVersion !== 'string' ||
    r.inputSerializationVersion.trim().length === 0
  ) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Missing inputSerializationVersion.',
    };
  }
  if (
    typeof r.collectionGeneration !== 'string' ||
    r.collectionGeneration.trim().length === 0 ||
    typeof r.collectionRevision !== 'number' ||
    !Number.isSafeInteger(r.collectionRevision) ||
    r.collectionRevision < 0
  ) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Invalid collection generation/revision metadata.',
    };
  }
  if (
    expectedCollection === 'phrasebank' &&
    (typeof r.collectionWorkspaceId !== 'string' ||
      r.collectionWorkspaceId.trim().length === 0 ||
      typeof r.collectionSnapshotDigest !== 'string' ||
      !SHA256_HEX_RE.test(r.collectionSnapshotDigest))
  ) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Missing verified Phrasebank workspace identity metadata.',
    };
  }
  if (
    (r.sourceKind !== 'local-directory' && r.sourceKind !== 'browser-cache') ||
    typeof r.sourceGeneration !== 'number' ||
    !Number.isSafeInteger(r.sourceGeneration) ||
    r.sourceGeneration < 0
  ) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: 'Invalid source provenance metadata.',
    };
  }

  const decodedVec = decodeAndValidateFloat32VectorBuffer(r.vectorBuffer);
  if (!decodedVec.ok) {
    return {
      ok: false,
      storageKey: rawStorageKey,
      reason: decodedVec.error,
    };
  }

  // Strip any unexpected extra keys (e.g. accidental text/surface fields).
  const sanitizedRow: PersistedDerivedVectorRow = {
    storageKey: expectedStorageKey,
    schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
    scopeKey: expectedScopeKey,
    spaceKey: expectedSpaceKey,
    taskProfile: scope.taskProfile,
    collection: expectedCollection,
    recordKey: expectedRecordKey,
    kind: r.kind,
    itemId: r.itemId,
    ...(typeof r.conceptId === 'string' && r.conceptId.length > 0
      ? { conceptId: r.conceptId }
      : {}),
    language:
      typeof r.language === 'string' && r.language.trim().length > 0
        ? r.language
        : 'undetermined',
    contentDigest: r.contentDigest,
    inputSerializationVersion: r.inputSerializationVersion,
    collectionGeneration: r.collectionGeneration,
    collectionRevision: r.collectionRevision,
    ...(typeof r.collectionWorkspaceId === 'string'
      ? { collectionWorkspaceId: r.collectionWorkspaceId }
      : {}),
    ...(typeof r.collectionSnapshotDigest === 'string'
      ? { collectionSnapshotDigest: r.collectionSnapshotDigest }
      : {}),
    scope,
    sourceKind: r.sourceKind,
    sourceGeneration: r.sourceGeneration,
    vectorBuffer: encodeFloat32VectorBuffer(decodedVec.vector),
    computedAtIso:
      typeof r.computedAtIso === 'string' && r.computedAtIso.length > 0
        ? r.computedAtIso
        : new Date(0).toISOString(),
  };

  return {
    ok: true,
    decoded: {
      row: sanitizedRow,
      vector: decodedVec.vector,
    },
  };
}

function defaultMetaRecord(nowIso = new Date().toISOString()): DerivedSemanticMetaRecord {
  return {
    key: 'derived-index-state',
    schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
    persistenceEnabled: false,
    cacheEpoch: 1,
    updatedAtIso: nowIso,
  };
}

function detectWatermarkRegression(
  current: DerivedSemanticMetaRecord,
  next: DerivedCollectionWatermarks,
): string | null {
  if (
    typeof current.lexiconGeneration === 'string' &&
    current.lexiconGeneration.length > 0 &&
    typeof current.lexiconRevision === 'number' &&
    Number.isSafeInteger(current.lexiconRevision)
  ) {
    if (
      next.lexiconGeneration === current.lexiconGeneration &&
      typeof next.lexiconRevision === 'number' &&
      Number.isSafeInteger(next.lexiconRevision) &&
      next.lexiconRevision < current.lexiconRevision
    ) {
      return `Refused out-of-order Lexicon watermark regression (rev ${next.lexiconRevision} < ${current.lexiconRevision}).`;
    }
    if (next.lexiconGeneration == null) {
      return 'Refused clearing Lexicon watermark without cacheEpoch invalidation.';
    }
  }

  if (
    typeof current.phrasebankGeneration === 'string' &&
    current.phrasebankGeneration.length > 0 &&
    typeof current.phrasebankRevision === 'number' &&
    Number.isSafeInteger(current.phrasebankRevision) &&
    next.phrasebankGeneration === current.phrasebankGeneration &&
    typeof next.phrasebankRevision === 'number' &&
    Number.isSafeInteger(next.phrasebankRevision) &&
    next.phrasebankRevision < current.phrasebankRevision
  ) {
    return `Refused out-of-order Phrasebank watermark regression (rev ${next.phrasebankRevision} < ${current.phrasebankRevision}).`;
  }

  return null;
}

function classifyDerivedStorageError(error: unknown): {
  readonly errorCode: DerivedStorageErrorCode;
  readonly errorMessage: string;
} {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  if (name === 'QuotaExceededError' || /quota/i.test(message)) {
    return {
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage:
        'Browser IndexedDB quota exceeded while saving derived semantic vectors. Lexical retrieval remains active.',
    };
  }
  if (
    name === 'MissingAPIError' ||
    name === 'SecurityError' ||
    name === 'OpenFailedError' ||
    /indexeddb|storage denied|unsupported/i.test(message)
  ) {
    return {
      errorCode: 'STORAGE_UNSUPPORTED',
      errorMessage: `Derived IndexedDB storage unavailable: ${message}`,
    };
  }
  return {
    errorCode: 'STORAGE_ERROR',
    errorMessage: `Derived semantic cache error: ${message}`,
  };
}

async function withOptionalCrossTabLock<T>(
  lockName: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.locks &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request(lockName, { mode: 'exclusive' }, () => fn());
  }
  return fn();
}

class DerivedSemanticIndexDatabase extends Dexie {
  meta!: Table<DerivedSemanticMetaRecord, 'derived-index-state'>;
  vectors!: Table<PersistedDerivedVectorRow, string>;

  constructor(name: string) {
    super(name);
    this.version(DERIVED_SEMANTIC_SCHEMA_VERSION).stores({
      meta: 'key',
      vectors: 'storageKey, scopeKey, spaceKey, taskProfile, collection, recordKey',
    });
  }
}

export class DexieDerivedSemanticIndexStore implements DerivedSemanticIndexStore {
  private readonly dbName: string;
  private db: DerivedSemanticIndexDatabase | null = null;

  constructor(dbName: string = DEFAULT_DERIVED_SEMANTIC_DB_NAME) {
    this.dbName = dbName;
  }

  public isSupported(): boolean {
    try {
      return typeof indexedDB !== 'undefined' && indexedDB !== null;
    } catch {
      return false;
    }
  }

  private ensureDb(): DerivedSemanticIndexDatabase {
    if (!this.isSupported()) {
      throw new Error('IndexedDB is unavailable in this environment.');
    }
    if (!this.db) {
      this.db = new DerivedSemanticIndexDatabase(this.dbName);
    }
    return this.db;
  }

  public close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  public async readMeta(): Promise<DerivedStoreMetaResult> {
    if (!this.isSupported()) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Browser IndexedDB is unavailable; derived cache disabled.',
      };
    }
    try {
      const db = this.ensureDb();
      const existing = await db.meta.get('derived-index-state');
      if (
        existing &&
        existing.schemaVersion === DERIVED_SEMANTIC_SCHEMA_VERSION &&
        typeof existing.persistenceEnabled === 'boolean' &&
        Number.isSafeInteger(existing.cacheEpoch) &&
        existing.cacheEpoch >= 1
      ) {
        return { ok: true, meta: existing };
      }
      return { ok: true, meta: defaultMetaRecord() };
    } catch (err) {
      const c = classifyDerivedStorageError(err);
      return { ok: false, ...c };
    }
  }

  public async setPersistenceEnabled(
    enabled: boolean,
    nowIso = new Date().toISOString(),
  ): Promise<DerivedStoreMetaResult> {
    if (!this.isSupported()) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Browser IndexedDB is unavailable; cannot persist derived index.',
      };
    }
    try {
      return await withOptionalCrossTabLock(DERIVED_SEMANTIC_LOCK_NAME, async () => {
        const db = this.ensureDb();
        const meta = await db.transaction('rw', [db.meta, db.vectors], async () => {
          const current = (await db.meta.get('derived-index-state')) ?? defaultMetaRecord(nowIso);
          const nextEpoch = current.cacheEpoch + 1;
          const next: DerivedSemanticMetaRecord = {
            key: 'derived-index-state',
            schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
            persistenceEnabled: Boolean(enabled),
            cacheEpoch: nextEpoch,
            updatedAtIso: nowIso,
          };
          await db.meta.put(next);
          if (!enabled) {
            await db.vectors.clear();
          }
          return next;
        });
        return { ok: true as const, meta };
      });
    } catch (err) {
      const c = classifyDerivedStorageError(err);
      return { ok: false, ...c };
    }
  }

  public async readAllValidatedRows(): Promise<DerivedStoreReadResult> {
    if (!this.isSupported()) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Browser IndexedDB is unavailable; lexical retrieval remains active.',
      };
    }
    try {
      const db = this.ensureDb();
      const { meta, rawRows } = await db.transaction('r', [db.meta, db.vectors], async () => {
        const m = (await db.meta.get('derived-index-state')) ?? defaultMetaRecord();
        const rows = await db.vectors.toArray();
        return { meta: m, rawRows: rows };
      });

      const validRows: DecodedDerivedVectorRow[] = [];
      const corruptedStorageKeys: string[] = [];
      let corruptedRowCount = 0;

      for (const raw of rawRows) {
        const res = validateUntrustedDerivedRow(raw);
        if (res.ok) {
          validRows.push(res.decoded);
        } else {
          corruptedRowCount++;
          if (res.storageKey) corruptedStorageKeys.push(res.storageKey);
        }
      }

      return {
        ok: true,
        meta,
        validRows,
        corruptedStorageKeys,
        corruptedRowCount,
      };
    } catch (err) {
      const c = classifyDerivedStorageError(err);
      return { ok: false, ...c };
    }
  }

  public async putValidatedRecords(
    records: readonly ValidatedEmbeddingRecord[],
    expectedEpoch: number,
  ): Promise<DerivedStoreWriteResult> {
    // Always validate and block transient kinds BEFORE touching IndexedDB.
    const serialized = records.map(serializeValidatedRecordToDerivedRow);
    if (!this.isSupported()) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Browser IndexedDB is unavailable.',
      };
    }
    try {
      return await withOptionalCrossTabLock(DERIVED_SEMANTIC_LOCK_NAME, async () => {
        const db = this.ensureDb();
        return db.transaction('rw', [db.meta, db.vectors], async () => {
          const current = (await db.meta.get('derived-index-state')) ?? defaultMetaRecord();
          if (current.cacheEpoch !== expectedEpoch || !current.persistenceEnabled) {
            return {
              ok: false as const,
              errorCode: 'EPOCH_CONFLICT' as const,
              errorMessage:
                'Derived cache epoch changed or persistence was disabled during write; stale batch discarded.',
            };
          }
          if (serialized.length > 0) {
            await db.vectors.bulkPut(serialized);
          }
          return {
            ok: true as const,
            writtenCount: serialized.length,
            cacheEpoch: current.cacheEpoch,
          };
        });
      });
    } catch (err) {
      const c = classifyDerivedStorageError(err);
      return { ok: false, ...c };
    }
  }

  public async deleteStorageKeys(
    storageKeys: readonly string[],
    expectedEpoch: number,
  ): Promise<DerivedStoreWriteResult> {
    if (!this.isSupported()) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Browser IndexedDB is unavailable.',
      };
    }
    if (storageKeys.length === 0) {
      return { ok: true, writtenCount: 0, cacheEpoch: expectedEpoch };
    }
    try {
      return await withOptionalCrossTabLock(DERIVED_SEMANTIC_LOCK_NAME, async () => {
        const db = this.ensureDb();
        return db.transaction('rw', [db.meta, db.vectors], async () => {
          const current = (await db.meta.get('derived-index-state')) ?? defaultMetaRecord();
          if (current.cacheEpoch !== expectedEpoch) {
            return {
              ok: false as const,
              errorCode: 'EPOCH_CONFLICT' as const,
              errorMessage: 'Derived cache epoch changed during deletion.',
            };
          }
          await db.vectors.bulkDelete([...storageKeys]);
          return {
            ok: true as const,
            writtenCount: storageKeys.length,
            cacheEpoch: current.cacheEpoch,
          };
        });
      });
    } catch (err) {
      const c = classifyDerivedStorageError(err);
      return { ok: false, ...c };
    }
  }

  public async updateCollectionMeta(
    watermarks: DerivedCollectionWatermarks,
    expectedEpoch: number,
    nowIso = new Date().toISOString(),
    options?: UpdateCollectionMetaOptions,
  ): Promise<DerivedStoreMetaResult> {
    if (!this.isSupported()) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Browser IndexedDB is unavailable.',
      };
    }
    const keysToDelete = options?.deleteStorageKeys ?? [];
    try {
      return await withOptionalCrossTabLock(DERIVED_SEMANTIC_LOCK_NAME, async () => {
        const db = this.ensureDb();
        const tables = keysToDelete.length > 0 ? [db.meta, db.vectors] : [db.meta];
        return db.transaction('rw', tables, async () => {
          const current = (await db.meta.get('derived-index-state')) ?? defaultMetaRecord(nowIso);
          if (current.cacheEpoch !== expectedEpoch || !current.persistenceEnabled) {
            return {
              ok: false as const,
              errorCode: 'EPOCH_CONFLICT' as const,
              errorMessage:
                'Derived cache epoch changed or persistence was disabled during metadata update; stale update discarded.',
            };
          }
          const regressionError = detectWatermarkRegression(current, watermarks);
          if (regressionError) {
            return {
              ok: false as const,
              errorCode: 'STALE_REVISION' as const,
              errorMessage: regressionError,
            };
          }
          if (keysToDelete.length > 0) {
            await db.vectors.bulkDelete([...keysToDelete]);
          }
          const next: DerivedSemanticMetaRecord = {
            key: 'derived-index-state',
            schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
            persistenceEnabled: current.persistenceEnabled,
            cacheEpoch: current.cacheEpoch,
            updatedAtIso: nowIso,
            lexiconGeneration: watermarks.lexiconGeneration ?? null,
            lexiconRevision: watermarks.lexiconRevision ?? null,
            phrasebankWorkspaceId: watermarks.phrasebankWorkspaceId ?? null,
            phrasebankGeneration: watermarks.phrasebankGeneration ?? null,
            phrasebankRevision: watermarks.phrasebankRevision ?? null,
            phrasebankSnapshotDigest: watermarks.phrasebankSnapshotDigest ?? null,
          };
          await db.meta.put(next);
          return { ok: true as const, meta: next };
        });
      });
    } catch (err) {
      const c = classifyDerivedStorageError(err);
      return { ok: false, ...c };
    }
  }

  public async clearAllVectors(
    nowIso = new Date().toISOString(),
  ): Promise<DerivedStoreMetaResult> {
    if (!this.isSupported()) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Browser IndexedDB is unavailable.',
      };
    }
    try {
      return await withOptionalCrossTabLock(DERIVED_SEMANTIC_LOCK_NAME, async () => {
        const db = this.ensureDb();
        const meta = await db.transaction('rw', [db.meta, db.vectors], async () => {
          const current = (await db.meta.get('derived-index-state')) ?? defaultMetaRecord(nowIso);
          const next: DerivedSemanticMetaRecord = {
            key: 'derived-index-state',
            schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
            persistenceEnabled: current.persistenceEnabled,
            cacheEpoch: current.cacheEpoch + 1,
            updatedAtIso: nowIso,
          };
          await db.vectors.clear();
          await db.meta.put(next);
          return next;
        });
        return { ok: true as const, meta };
      });
    } catch (err) {
      const c = classifyDerivedStorageError(err);
      return { ok: false, ...c };
    }
  }
}

/**
 * Deterministic in-memory storage adapter sharing the EXACT serialization,
 * Float32 binary payload (3,072 bytes), untrusted read validation, epoch CAS,
 * and persistence boundary guards of `DexieDerivedSemanticIndexStore`.
 * Used for unit/integration tests without adding external test DB dependencies.
 */
export class InMemoryDerivedSemanticIndexStore
  implements DerivedSemanticIndexStore
{
  private supported: boolean;
  private quotaFailureNextWrite = false;
  private deleteFailureNextWrite = false;
  private meta: DerivedSemanticMetaRecord;
  private readonly rawRows = new Map<string, unknown>();

  constructor(options?: {
    readonly supported?: boolean;
    readonly persistenceEnabled?: boolean;
  }) {
    this.supported = options?.supported ?? true;
    this.meta = {
      ...defaultMetaRecord(),
      persistenceEnabled: options?.persistenceEnabled ?? false,
    };
  }

  public setSupported(supported: boolean): void {
    this.supported = supported;
  }

  public injectQuotaFailureOnNextWrite(fail: boolean): void {
    this.quotaFailureNextWrite = fail;
  }

  public injectDeleteFailureOnNextWrite(fail: boolean): void {
    this.deleteFailureNextWrite = fail;
  }

  /** Test helper to inject raw/corrupt/legacy rows into untrusted storage. */
  public injectRawRowForTest(storageKey: string, rawRow: unknown): void {
    this.rawRows.set(storageKey, rawRow);
  }

  /** Test helper to inspect exact persisted disk rows (verifying no raw text/transient data). */
  public inspectRawRowsForTest(): Map<string, unknown> {
    return new Map(this.rawRows);
  }

  public isSupported(): boolean {
    return this.supported;
  }

  public async readMeta(): Promise<DerivedStoreMetaResult> {
    if (!this.supported) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Derived storage unsupported.',
      };
    }
    return { ok: true, meta: { ...this.meta } };
  }

  public async setPersistenceEnabled(
    enabled: boolean,
    nowIso = new Date().toISOString(),
  ): Promise<DerivedStoreMetaResult> {
    if (!this.supported) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Derived storage unsupported.',
      };
    }
    this.meta = {
      key: 'derived-index-state',
      schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
      persistenceEnabled: Boolean(enabled),
      cacheEpoch: this.meta.cacheEpoch + 1,
      updatedAtIso: nowIso,
    };
    if (!enabled) {
      this.rawRows.clear();
    }
    return { ok: true, meta: { ...this.meta } };
  }

  public async readAllValidatedRows(): Promise<DerivedStoreReadResult> {
    if (!this.supported) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Derived storage unsupported.',
      };
    }
    const validRows: DecodedDerivedVectorRow[] = [];
    const corruptedStorageKeys: string[] = [];
    let corruptedRowCount = 0;
    for (const [key, raw] of this.rawRows.entries()) {
      const res = validateUntrustedDerivedRow(raw);
      if (res.ok) {
        validRows.push(res.decoded);
      } else {
        corruptedRowCount++;
        corruptedStorageKeys.push(res.storageKey ?? key);
      }
    }
    return {
      ok: true,
      meta: { ...this.meta },
      validRows,
      corruptedStorageKeys,
      corruptedRowCount,
    };
  }

  public async putValidatedRecords(
    records: readonly ValidatedEmbeddingRecord[],
    expectedEpoch: number,
  ): Promise<DerivedStoreWriteResult> {
    const serialized = records.map(serializeValidatedRecordToDerivedRow);
    if (!this.supported) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Derived storage unsupported.',
      };
    }
    if (this.quotaFailureNextWrite) {
      this.quotaFailureNextWrite = false;
      return {
        ok: false,
        errorCode: 'QUOTA_EXCEEDED',
        errorMessage:
          'Simulated QuotaExceededError while persisting derived semantic vectors.',
      };
    }
    if (this.meta.cacheEpoch !== expectedEpoch || !this.meta.persistenceEnabled) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage:
          'Derived cache epoch changed or persistence was disabled during write.',
      };
    }
    for (const row of serialized) {
      // Simulate structured-clone isolation by copying ArrayBuffer
      const clonedBuffer = row.vectorBuffer.slice(0);
      this.rawRows.set(row.storageKey, {
        ...row,
        vectorBuffer: clonedBuffer,
      });
    }
    return {
      ok: true,
      writtenCount: serialized.length,
      cacheEpoch: this.meta.cacheEpoch,
    };
  }

  public async deleteStorageKeys(
    storageKeys: readonly string[],
    expectedEpoch: number,
  ): Promise<DerivedStoreWriteResult> {
    if (!this.supported) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Derived storage unsupported.',
      };
    }
    if (this.meta.cacheEpoch !== expectedEpoch) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage: 'Derived cache epoch changed during deletion.',
      };
    }
    for (const key of storageKeys) {
      this.rawRows.delete(key);
    }
    return {
      ok: true,
      writtenCount: storageKeys.length,
      cacheEpoch: this.meta.cacheEpoch,
    };
  }

  public async updateCollectionMeta(
    watermarks: DerivedCollectionWatermarks,
    expectedEpoch: number,
    nowIso = new Date().toISOString(),
    options?: UpdateCollectionMetaOptions,
  ): Promise<DerivedStoreMetaResult> {
    if (!this.supported) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Derived storage unsupported.',
      };
    }
    if (this.meta.cacheEpoch !== expectedEpoch || !this.meta.persistenceEnabled) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage:
          'Derived cache epoch changed or persistence was disabled during metadata update; stale update discarded.',
      };
    }
    const regressionError = detectWatermarkRegression(this.meta, watermarks);
    if (regressionError) {
      return {
        ok: false,
        errorCode: 'STALE_REVISION',
        errorMessage: regressionError,
      };
    }
    const keysToDelete = options?.deleteStorageKeys ?? [];
    if (keysToDelete.length > 0) {
      if (this.deleteFailureNextWrite) {
        this.deleteFailureNextWrite = false;
        return {
          ok: false,
          errorCode: 'STORAGE_ERROR',
          errorMessage: 'Simulated non-epoch storage failure during atomic deletion; watermark update aborted.',
        };
      }
      for (const key of keysToDelete) {
        this.rawRows.delete(key);
      }
    }
    this.meta = {
      key: 'derived-index-state',
      schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
      persistenceEnabled: this.meta.persistenceEnabled,
      cacheEpoch: this.meta.cacheEpoch,
      updatedAtIso: nowIso,
      lexiconGeneration: watermarks.lexiconGeneration ?? null,
      lexiconRevision: watermarks.lexiconRevision ?? null,
      phrasebankWorkspaceId: watermarks.phrasebankWorkspaceId ?? null,
      phrasebankGeneration: watermarks.phrasebankGeneration ?? null,
      phrasebankRevision: watermarks.phrasebankRevision ?? null,
      phrasebankSnapshotDigest: watermarks.phrasebankSnapshotDigest ?? null,
    };
    return { ok: true, meta: { ...this.meta } };
  }

  public async clearAllVectors(
    nowIso = new Date().toISOString(),
  ): Promise<DerivedStoreMetaResult> {
    if (!this.supported) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'Derived storage unsupported.',
      };
    }
    this.rawRows.clear();
    this.meta = {
      key: 'derived-index-state',
      schemaVersion: DERIVED_SEMANTIC_SCHEMA_VERSION,
      persistenceEnabled: this.meta.persistenceEnabled,
      cacheEpoch: this.meta.cacheEpoch + 1,
      updatedAtIso: nowIso,
    };
    return { ok: true, meta: { ...this.meta } };
  }
}

let singletonDerivedStore: DexieDerivedSemanticIndexStore | null = null;

export function getBrowserDerivedSemanticIndexStore(): DexieDerivedSemanticIndexStore {
  if (!singletonDerivedStore) {
    singletonDerivedStore = new DexieDerivedSemanticIndexStore(
      DEFAULT_DERIVED_SEMANTIC_DB_NAME,
    );
  }
  return singletonDerivedStore;
}
