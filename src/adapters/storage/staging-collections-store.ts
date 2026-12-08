import Dexie, { type Table } from 'dexie';
import { digest } from '@/domain/changes';
import {
  computeStagingCollectionContentDigest,
  estimateSerializedBytes,
  STAGING_COLLECTION_MAPPING_VERSION,
  STAGING_DB_NAME,
  STAGING_EXPORT_FORMAT_VERSION,
  STAGING_LIMITS,
  STAGING_SCHEMA_VERSION,
  STAGING_SYNC_CHANNEL,
  type StagedCollectionRow,
  type StagedReconciliationDecision,
  type StagedReconciliationDecisionKind,
  type StagingCollectionColumnMapping,
  type StagingCollectionExportEnvelopeV1,
  type StagingCollectionRecord,
  type StagingFieldValues,
  type StagingPersistenceMode,
  type StagingSourceReceipt,
  type StagingStoreErrorCode,
  type StagingStoreMeta,
  type StagingStoreSyncEvent,
} from '@/domain/staging-collections';
import type { ReviewFieldKind } from '@/domain/shared-terminology-review';
import type { StagingRowIssue } from '@/domain/staging-mapping';

/**
 * TF-AI-01 G04 — Dedicated Opt-In Local Staging Collections Store (`termforge-staging-v1`)
 *
 * Strictly isolated from:
 * - Canonical Lexicon (`termforge-library-v1`)
 * - Phrasebank store
 * - AI Review Inbox (`termforge-review-inbox-v1`)
 *
 * Guarantees:
 * - RAM-only by default (`persistenceMode = 'ram-only'`): zero durable writes until opt-in.
 * - No automatic destructive expiry; saved collections remain until explicitly deleted.
 * - Never silently truncates scientific values (`OVERSIZED_VALUE` on excess length).
 * - Never silently evicts collections on quota breach (`QUOTA_EXCEEDED` with options).
 * - Strict recursive forbidden-key rejection (no raw files, secrets, prompts, raw AI responses, vectors).
 * - Monotonic `storeEpoch` + per-collection `collectionRevision` CAS with `BroadcastChannel` sync.
 * - Independent SHA-256 verified export and recovery envelope (`termforge-staging-export-v1`).
 */

export type StagingStoreResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly errorCode: StagingStoreErrorCode;
      readonly errorMessage: string;
    };

export interface StagingStoreUsageStats {
  readonly retainedCollectionCount: number;
  readonly retainedRowCount: number;
  readonly serializedByteLength: number;
}

export interface StagingStoreReadSnapshot {
  readonly meta: StagingStoreMeta;
  readonly collections: readonly StagingCollectionRecord[];
  readonly discardedCorruptedCount: number;
  readonly usage: StagingStoreUsageStats;
}

export type StagingStoreSyncListener = (event: StagingStoreSyncEvent) => void;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type StagingStoreSyncPayload = DistributiveOmit<
  StagingStoreSyncEvent,
  'senderTabId' | 'emittedAtIso'
>;

export interface StagingCollectionsStorePort {
  readAll(): Promise<StagingStoreResult<StagingStoreReadSnapshot>>;
  setPersistenceMode(params: {
    readonly mode: StagingPersistenceMode;
    readonly nowIso?: string;
  }): Promise<StagingStoreResult<StagingStoreMeta>>;
  saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  >;
  deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>>;
  clearAll(nowIso?: string): Promise<StagingStoreResult<StagingStoreMeta>>;
  restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  >;
  subscribe?(listener: StagingStoreSyncListener): () => void;
}

const FORBIDDEN_STAGING_KEYS = new Set<string>([
  'apikey',
  'api_key',
  'authorization',
  'bearer',
  'token',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'cookie',
  'secret',
  'password',
  'credential',
  'credentials',
  'rawfiletext',
  'raw_file_text',
  'rawbytes',
  'raw_bytes',
  'rawtext',
  'raw_text',
  'manuscripttext',
  'manuscript_text',
  'sourcetext',
  'source_text',
  'prompt',
  'prompttext',
  'systemprompt',
  'rawresponse',
  'rawresponsejson',
  'raw_response',
  'embedding',
  'embeddings',
  'vector',
  'vectors',
]);

const VALID_MODES = new Set<StagingPersistenceMode>(['ram-only', 'saved-local-collections']);

const VALID_DECISION_KINDS = new Set<StagedReconciliationDecisionKind>([
  'unresolved',
  'keep-existing',
  'skip-duplicate',
  'prepare-complementary-fields',
  'retain-distinct-concept',
  'resolve-conflict-keep-existing',
  'resolve-conflict-prefer-staged',
  'defer-conflict',
  'prepare-new-concept',
  'defer',
]);

const VALID_FIELD_KINDS = new Set<ReviewFieldKind>([
  'en-expression',
  'tr-expression',
  'abbreviation',
  'subject-field',
  'definition',
  'relation',
  'concept-link',
]);

export function findForbiddenStagingKeyRecursive(value: unknown, depth = 0): string | null {
  if (depth > 12 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenStagingKeyRecursive(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_STAGING_KEYS.has(k.toLowerCase())) {
      return k;
    }
    const hit = findForbiddenStagingKeyRecursive(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function isNonEmptyString(v: unknown, maxLen: number): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen;
}

function validateNullableScientificString(
  value: unknown,
  fieldLabel: string,
  maxLen: number,
): { readonly ok: true; readonly value: string | null } | {
  readonly ok: false;
  readonly errorCode: StagingStoreErrorCode;
  readonly errorMessage: string;
} {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== 'string') {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Field "${fieldLabel}" must be a string or null.`,
    };
  }
  if (value.length > maxLen) {
    return {
      ok: false,
      errorCode: 'OVERSIZED_VALUE',
      errorMessage: `Scientific value in "${fieldLabel}" (${value.length} chars) exceeds the ${maxLen}-character staging bound and was rejected without truncation.`,
    };
  }
  return { ok: true, value };
}

function validateFieldValuesAllowlist(
  raw: unknown,
  prefix: string,
): StagingStoreResult<StagingFieldValues> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `${prefix} must be an object.`,
    };
  }
  const forbidden = findForbiddenStagingKeyRecursive(raw);
  if (forbidden) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Forbidden field "${forbidden}" is not permitted in termforge-staging-v1.`,
    };
  }
  const obj = raw as Record<string, unknown>;
  const en = validateNullableScientificString(obj.enExpression, `${prefix}.enExpression`, STAGING_LIMITS.maxCellValueLength);
  if (!en.ok) return en;
  const tr = validateNullableScientificString(obj.trExpression, `${prefix}.trExpression`, STAGING_LIMITS.maxCellValueLength);
  if (!tr.ok) return tr;
  const abbr = validateNullableScientificString(obj.abbreviation, `${prefix}.abbreviation`, STAGING_LIMITS.maxCellValueLength);
  if (!abbr.ok) return abbr;
  const subj = validateNullableScientificString(obj.subjectField, `${prefix}.subjectField`, STAGING_LIMITS.maxCellValueLength);
  if (!subj.ok) return subj;
  const def = validateNullableScientificString(obj.definition, `${prefix}.definition`, STAGING_LIMITS.maxCellValueLength);
  if (!def.ok) return def;
  const grp = validateNullableScientificString(obj.groupKey, `${prefix}.groupKey`, 256);
  if (!grp.ok) return grp;
  const notes = validateNullableScientificString(obj.notes, `${prefix}.notes`, STAGING_LIMITS.maxNoteLength);
  if (!notes.ok) return notes;
  const srcRef = validateNullableScientificString(obj.sourceReference, `${prefix}.sourceReference`, 512);
  if (!srcRef.ok) return srcRef;

  const langVal =
    obj.languageTag === null || obj.languageTag === undefined
      ? null
      : typeof obj.languageTag === 'string' &&
          ['en', 'en-US', 'en-GB', 'tr', 'shared', 'undetermined'].includes(obj.languageTag)
        ? (obj.languageTag as StagingFieldValues['languageTag'])
        : null;

  const roleVal =
    obj.expressionRole === null || obj.expressionRole === undefined
      ? null
      : typeof obj.expressionRole === 'string' && obj.expressionRole.length <= 32
        ? (obj.expressionRole as StagingFieldValues['expressionRole'])
        : null;

  return {
    ok: true,
    data: {
      enExpression: en.value,
      trExpression: tr.value,
      abbreviation: abbr.value,
      subjectField: subj.value,
      definition: def.value,
      languageTag: langVal,
      expressionRole: roleVal,
      groupKey: grp.value,
      notes: notes.value,
      sourceReference: srcRef.value,
    },
  };
}

function validateDecisionAllowlist(raw: unknown): StagingStoreResult<StagedReconciliationDecision> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'reconciliationDecision must be an object.',
    };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.kind !== 'string' || !VALID_DECISION_KINDS.has(obj.kind as StagedReconciliationDecisionKind)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Invalid reconciliation decision kind "${String(obj.kind)}".`,
    };
  }
  const note = validateNullableScientificString(obj.decisionNote ?? '', 'decisionNote', STAGING_LIMITS.maxNoteLength);
  if (!note.ok) return note;

  const selectedFields: ReviewFieldKind[] = [];
  if (Array.isArray(obj.selectedComplementaryFields)) {
    for (const f of obj.selectedComplementaryFields) {
      if (typeof f === 'string' && VALID_FIELD_KINDS.has(f as ReviewFieldKind)) {
        selectedFields.push(f as ReviewFieldKind);
      }
    }
  }

  return {
    ok: true,
    data: {
      kind: obj.kind as StagedReconciliationDecisionKind,
      selectedTargetConceptId:
        typeof obj.selectedTargetConceptId === 'string' && obj.selectedTargetConceptId.length <= 128
          ? obj.selectedTargetConceptId
          : null,
      selectedComplementaryFields: selectedFields,
      decisionNote: note.value ?? '',
      decidedAtIso: typeof obj.decidedAtIso === 'string' ? obj.decidedAtIso : null,
      decidedAgainstLibraryGeneration:
        typeof obj.decidedAgainstLibraryGeneration === 'string'
          ? obj.decidedAgainstLibraryGeneration
          : null,
      decidedAgainstLibraryRevision:
        typeof obj.decidedAgainstLibraryRevision === 'number' &&
        Number.isInteger(obj.decidedAgainstLibraryRevision) &&
        obj.decidedAgainstLibraryRevision >= 0
          ? obj.decidedAgainstLibraryRevision
          : null,
      decidedAgainstRowDigest:
        typeof obj.decidedAgainstRowDigest === 'string' ? obj.decidedAgainstRowDigest : null,
    },
  };
}

export function validateAndBuildAllowlistedRow(
  raw: unknown,
  expectedCollectionId: string,
): StagingStoreResult<StagedCollectionRow> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errorCode: 'VALIDATION_ERROR', errorMessage: 'Staged row must be an object.' };
  }
  const forbidden = findForbiddenStagingKeyRecursive(raw);
  if (forbidden) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Forbidden key "${forbidden}" rejected in staged row.`,
    };
  }
  const obj = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(obj.rowId, 160) ||
    !isNonEmptyString(obj.sourceId, 128) ||
    !isNonEmptyString(obj.sourceName, STAGING_LIMITS.maxSourceNameLength) ||
    typeof obj.rowNumber !== 'number' ||
    !Number.isInteger(obj.rowNumber) ||
    obj.rowNumber < 1
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staged row is missing required identity coordinates.',
    };
  }

  const orig = validateFieldValuesAllowlist(obj.originalValues, 'originalValues');
  if (!orig.ok) return orig;
  const work = validateFieldValuesAllowlist(obj.workingValues, 'workingValues');
  if (!work.ok) return work;
  const dec = validateDecisionAllowlist(obj.reconciliationDecision);
  if (!dec.ok) return dec;

  const issues: StagingRowIssue[] = [];
  if (Array.isArray(obj.issues)) {
    for (const iss of obj.issues.slice(0, STAGING_LIMITS.maxIssuesPerRow)) {
      if (
        iss &&
        typeof iss === 'object' &&
        typeof (iss as Record<string, unknown>).code === 'string' &&
        typeof (iss as Record<string, unknown>).severity === 'string' &&
        typeof (iss as Record<string, unknown>).message === 'string'
      ) {
        const iObj = iss as Record<string, unknown>;
        if ((iObj.message as string).length > 512) {
          return {
            ok: false,
            errorCode: 'OVERSIZED_VALUE',
            errorMessage: 'Row issue message exceeds 512 characters.',
          };
        }
        issues.push({
          code: iObj.code as StagingRowIssue['code'],
          severity: iObj.severity as StagingRowIssue['severity'],
          message: iObj.message as string,
        });
      }
    }
  }

  return {
    ok: true,
    data: {
      rowId: obj.rowId,
      collectionId: expectedCollectionId,
      sourceId: obj.sourceId,
      sourceName: obj.sourceName,
      rowNumber: obj.rowNumber,
      startLine: typeof obj.startLine === 'number' ? obj.startLine : obj.rowNumber + 1,
      endLine: typeof obj.endLine === 'number' ? obj.endLine : obj.rowNumber + 1,
      groupKey: work.data.groupKey,
      originalValues: orig.data,
      workingValues: work.data,
      wasTransformedOnImport: Boolean(obj.wasTransformedOnImport),
      hasFormulaWarning: Boolean(obj.hasFormulaWarning),
      isProtectedNotation: Boolean(obj.isProtectedNotation),
      unmappedCellCount:
        typeof obj.unmappedCellCount === 'number' && obj.unmappedCellCount >= 0
          ? Math.floor(obj.unmappedCellCount)
          : 0,
      issues,
      isValid: Boolean(obj.isValid),
      reconciliationDecision: dec.data,
      updatedAtIso:
        typeof obj.updatedAtIso === 'string' ? obj.updatedAtIso : new Date().toISOString(),
    },
  };
}

function validateSourceReceiptAllowlist(raw: unknown): StagingStoreResult<StagingSourceReceipt> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Source receipt must be an object.',
    };
  }
  const forbidden = findForbiddenStagingKeyRecursive(raw);
  if (forbidden) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Forbidden key "${forbidden}" rejected in source receipt.`,
    };
  }
  const obj = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(obj.sourceId, 128) ||
    !isNonEmptyString(obj.sourceName, STAGING_LIMITS.maxSourceNameLength) ||
    (obj.delimiter !== ',' && obj.delimiter !== '\t') ||
    !isNonEmptyString(obj.rawByteSha256, 128) ||
    !isNonEmptyString(obj.mappingDigest, 128) ||
    typeof obj.rawByteLength !== 'number' ||
    typeof obj.rowCount !== 'number'
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Source receipt is missing required metadata.',
    };
  }

  const mRaw = obj.mapping as Record<string, unknown> | undefined;
  if (!mRaw || typeof mRaw !== 'object') {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Source receipt mapping is missing.',
    };
  }
  const toOptCol = (v: unknown): number | null =>
    typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 32 ? v : null;

  const mapping: StagingCollectionColumnMapping = {
    mappingVersion: STAGING_COLLECTION_MAPPING_VERSION,
    layout: mRaw.layout === 'expression-long' ? 'expression-long' : 'bilingual-wide',
    textTransform:
      mRaw.textTransform === 'trim-exterior' || mRaw.textTransform === 'trim-collapse-spaces'
        ? mRaw.textTransform
        : 'none',
    enExpressionColumnIndex: toOptCol(mRaw.enExpressionColumnIndex),
    trExpressionColumnIndex: toOptCol(mRaw.trExpressionColumnIndex),
    abbreviationColumnIndex: toOptCol(mRaw.abbreviationColumnIndex),
    subjectFieldColumnIndex: toOptCol(mRaw.subjectFieldColumnIndex),
    definitionColumnIndex: toOptCol(mRaw.definitionColumnIndex),
    termColumnIndex: toOptCol(mRaw.termColumnIndex),
    languageColumnIndex: toOptCol(mRaw.languageColumnIndex),
    roleColumnIndex: toOptCol(mRaw.roleColumnIndex),
    groupKeyColumnIndex: toOptCol(mRaw.groupKeyColumnIndex),
    notesColumnIndex: toOptCol(mRaw.notesColumnIndex),
    sourceRefColumnIndex: toOptCol(mRaw.sourceRefColumnIndex),
  };

  const unmappedColumns: StagingSourceReceipt['unmappedColumns'] = Array.isArray(obj.unmappedColumns)
    ? obj.unmappedColumns
        .slice(0, STAGING_LIMITS.maxUnmappedColumnsPerSource)
        .filter(
          (u): u is { columnIndex: number; rawName: string; nonEmptyRowCount: number } =>
            Boolean(u) &&
            typeof u === 'object' &&
            typeof (u as Record<string, unknown>).columnIndex === 'number' &&
            typeof (u as Record<string, unknown>).rawName === 'string' &&
            typeof (u as Record<string, unknown>).nonEmptyRowCount === 'number',
        )
        .map((u) => ({
          columnIndex: u.columnIndex,
          rawName: u.rawName.slice(0, 128),
          nonEmptyRowCount: u.nonEmptyRowCount,
        }))
    : [];

  return {
    ok: true,
    data: {
      sourceId: obj.sourceId,
      sourceName: obj.sourceName,
      delimiter: obj.delimiter,
      rawByteLength: obj.rawByteLength,
      rawByteSha256: obj.rawByteSha256,
      rowCount: obj.rowCount,
      validRowCount: typeof obj.validRowCount === 'number' ? obj.validRowCount : obj.rowCount,
      invalidRowCount: typeof obj.invalidRowCount === 'number' ? obj.invalidRowCount : 0,
      formulaWarningCount: typeof obj.formulaWarningCount === 'number' ? obj.formulaWarningCount : 0,
      mappingDigest: obj.mappingDigest,
      mapping,
      unmappedColumns,
      intakeMode:
        obj.intakeMode === 'sha256-allowlisted-fixture'
          ? 'sha256-allowlisted-fixture'
          : 'bounded-general-synthetic-qualification',
      approvedFixtureId: typeof obj.approvedFixtureId === 'string' ? obj.approvedFixtureId : null,
      importedAtIso:
        typeof obj.importedAtIso === 'string' ? obj.importedAtIso : new Date().toISOString(),
    },
  };
}

export function validateAndBuildAllowlistedCollection(
  raw: unknown,
): StagingStoreResult<StagingCollectionRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging collection must be an object.',
    };
  }
  const forbidden = findForbiddenStagingKeyRecursive(raw);
  if (forbidden) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Forbidden key "${forbidden}" is not permitted in staging storage.`,
    };
  }
  const obj = raw as Record<string, unknown>;
  if (
    !isNonEmptyString(obj.collectionId, 128) ||
    !isNonEmptyString(obj.collectionGeneration, 128) ||
    !isNonEmptyString(obj.contentDigest, 128) ||
    typeof obj.collectionRevision !== 'number' ||
    !Number.isInteger(obj.collectionRevision) ||
    obj.collectionRevision < 0
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging collection is missing required identity or revision metadata.',
    };
  }
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging collection name must be non-empty.',
    };
  }
  if (obj.name.length > STAGING_LIMITS.maxCollectionNameLength) {
    return {
      ok: false,
      errorCode: 'OVERSIZED_VALUE',
      errorMessage: `Collection name exceeds ${STAGING_LIMITS.maxCollectionNameLength} characters.`,
    };
  }
  const desc = validateNullableScientificString(
    obj.description ?? '',
    'description',
    STAGING_LIMITS.maxNoteLength,
  );
  if (!desc.ok) return desc;

  if (!Array.isArray(obj.sources) || obj.sources.length > STAGING_LIMITS.maxSourcesPerCollection) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Collection exceeds maximum of ${STAGING_LIMITS.maxSourcesPerCollection} sources.`,
    };
  }
  const sources: StagingSourceReceipt[] = [];
  for (const s of obj.sources) {
    const validated = validateSourceReceiptAllowlist(s);
    if (!validated.ok) return validated;
    sources.push(validated.data);
  }

  if (!Array.isArray(obj.rows)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Collection rows must be an array.',
    };
  }
  if (obj.rows.length > STAGING_LIMITS.maxRowsPerCollection) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Collection "${obj.name}" has ${obj.rows.length} rows, exceeding the ${STAGING_LIMITS.maxRowsPerCollection}-row per-collection limit. Export or split into another collection.`,
    };
  }

  const rows: StagedCollectionRow[] = [];
  for (const r of obj.rows) {
    const validatedRow = validateAndBuildAllowlistedRow(r, obj.collectionId);
    if (!validatedRow.ok) return validatedRow;
    rows.push(validatedRow.data);
  }

  return {
    ok: true,
    data: {
      collectionId: obj.collectionId,
      name: obj.name,
      description: desc.value ?? '',
      collectionGeneration: obj.collectionGeneration,
      collectionRevision: obj.collectionRevision,
      contentDigest: obj.contentDigest,
      createdAtIso: typeof obj.createdAtIso === 'string' ? obj.createdAtIso : new Date().toISOString(),
      updatedAtIso: typeof obj.updatedAtIso === 'string' ? obj.updatedAtIso : new Date().toISOString(),
      sources,
      rows,
    },
  };
}

export function computeUsageStats(
  collections: readonly StagingCollectionRecord[],
): StagingStoreUsageStats {
  let retainedRowCount = 0;
  for (const c of collections) {
    retainedRowCount += c.rows.length;
  }
  const serializedByteLength = estimateSerializedBytes(collections);
  return {
    retainedCollectionCount: collections.length,
    retainedRowCount,
    serializedByteLength,
  };
}

export function verifyAggregateStagingQuotas(
  nextCollections: readonly StagingCollectionRecord[],
): StagingStoreResult<StagingStoreUsageStats> {
  if (nextCollections.length > STAGING_LIMITS.maxRetainedCollections) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Staging storage limit reached: ${nextCollections.length} collections exceeds the maximum of ${STAGING_LIMITS.maxRetainedCollections} retained collections. Delete an unused collection, export it to JSON first, or keep working in RAM-only mode.`,
    };
  }
  for (const col of nextCollections) {
    if (col.rows.length > STAGING_LIMITS.maxRowsPerCollection) {
      return {
        ok: false,
        errorCode: 'QUOTA_EXCEEDED',
        errorMessage: `Collection "${col.name}" has ${col.rows.length} rows, exceeding the ${STAGING_LIMITS.maxRowsPerCollection}-row per-collection bound.`,
      };
    }
  }
  const usage = computeUsageStats(nextCollections);
  if (usage.retainedRowCount > STAGING_LIMITS.maxAggregateRetainedRows) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Aggregate staging row limit reached (${usage.retainedRowCount.toLocaleString('en-US')} / ${STAGING_LIMITS.maxAggregateRetainedRows.toLocaleString('en-US')} rows). Delete an older collection, export JSON, or continue in RAM-only mode; existing data was NOT evicted.`,
    };
  }
  if (usage.serializedByteLength > STAGING_LIMITS.maxAggregateSerializedBytes) {
    const mb = (usage.serializedByteLength / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Aggregate staging storage budget exceeded (${mb} MiB / 16.00 MiB). Delete an older collection, export JSON, or continue in RAM-only mode; existing data was NOT evicted.`,
    };
  }
  return { ok: true, data: usage };
}

/**
 * Creates an independently signed JSON export envelope for Staging Collections
 * (strictly separate from canonical Lexicon backups).
 */
export async function buildStagingCollectionExportEnvelope(params: {
  readonly collections: readonly StagingCollectionRecord[];
  readonly nowIso?: string;
}): Promise<StagingStoreResult<StagingCollectionExportEnvelopeV1>> {
  const validatedCols: StagingCollectionRecord[] = [];
  for (const col of params.collections) {
    const v = validateAndBuildAllowlistedCollection(col);
    if (!v.ok) return v;
    validatedCols.push(v.data);
  }
  const exportedAtIso = params.nowIso ?? new Date().toISOString();
  const payload = {
    formatVersion: STAGING_EXPORT_FORMAT_VERSION,
    schemaVersion: STAGING_SCHEMA_VERSION,
    exportedAtIso,
    collections: validatedCols,
  };
  const envelopeDigest = await digest(payload);
  return {
    ok: true,
    data: {
      ...payload,
      digest: envelopeDigest,
    },
  };
}

/**
 * Independently validates a serialized Staging Collections export JSON before recovery.
 * Enforces format version, SHA-256 integrity digest, forbidden keys, non-truncation, and quotas.
 */
export async function parseAndValidateStagingRecoveryBundle(
  rawJson: string,
): Promise<StagingStoreResult<StagingCollectionExportEnvelopeV1>> {
  const rawBytes = new TextEncoder().encode(rawJson).byteLength;
  if (rawBytes > STAGING_LIMITS.maxAggregateSerializedBytes + 1024 * 1024) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: 'Staging recovery file exceeds maximum allowed structured bundle size.',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging recovery file is not valid JSON.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging recovery envelope must be a JSON object.',
    };
  }
  const forbidden = findForbiddenStagingKeyRecursive(parsed);
  if (forbidden) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staging recovery file contains forbidden field "${forbidden}" and was rejected.`,
    };
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.formatVersion !== STAGING_EXPORT_FORMAT_VERSION ||
    obj.schemaVersion !== STAGING_SCHEMA_VERSION ||
    typeof obj.exportedAtIso !== 'string' ||
    typeof obj.digest !== 'string' ||
    !Array.isArray(obj.collections)
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage:
        'File is not a valid TermForge Staging Collections export (termforge-staging-export-v1). Canonical Lexicon backups cannot be restored here.',
    };
  }

  const expectedDigest = await digest({
    formatVersion: obj.formatVersion,
    schemaVersion: obj.schemaVersion,
    exportedAtIso: obj.exportedAtIso,
    collections: obj.collections,
  });

  if (expectedDigest !== obj.digest) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage:
        'Staging recovery file integrity check failed (SHA-256 digest mismatch — file may be corrupted or tampered).',
    };
  }

  const validatedCols: StagingCollectionRecord[] = [];
  for (const col of obj.collections) {
    const v = validateAndBuildAllowlistedCollection(col);
    if (!v.ok) return v;
    const recomputedContentDigest = await computeStagingCollectionContentDigest(v.data);
    validatedCols.push({
      ...v.data,
      contentDigest: recomputedContentDigest,
    });
  }

  const quotaCheck = verifyAggregateStagingQuotas(validatedCols);
  if (!quotaCheck.ok) return quotaCheck;

  return {
    ok: true,
    data: {
      formatVersion: STAGING_EXPORT_FORMAT_VERSION,
      schemaVersion: STAGING_SCHEMA_VERSION,
      exportedAtIso: obj.exportedAtIso,
      collections: validatedCols,
      digest: obj.digest,
    },
  };
}

// --- Dexie Database Definition (`termforge-staging-v1`) ---

interface StoredCollectionHeaderRow {
  readonly collectionId: string;
  readonly name: string;
  readonly description: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly contentDigest: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly sources: readonly StagingSourceReceipt[];
  readonly rowCount: number;
}

interface StoredStagedRowRecord {
  readonly storageRowKey: string; // `${collectionId}::${rowId}`
  readonly collectionId: string;
  readonly sourceId: string;
  readonly rowNumber: number;
  readonly row: StagedCollectionRow;
}

class TermForgeStagingDexie extends Dexie {
  meta!: Table<StagingStoreMeta, string>;
  collections!: Table<StoredCollectionHeaderRow, string>;
  rows!: Table<StoredStagedRowRecord, string>;

  constructor(dbName: string = STAGING_DB_NAME) {
    super(dbName);
    this.version(STAGING_SCHEMA_VERSION).stores({
      meta: 'key',
      collections: 'collectionId, updatedAtIso',
      rows: 'storageRowKey, collectionId, sourceId, rowNumber',
    });
  }
}

function defaultMeta(nowIso?: string): StagingStoreMeta {
  return {
    key: 'staging-store-meta',
    schemaVersion: STAGING_SCHEMA_VERSION,
    persistenceMode: 'ram-only',
    storeEpoch: 0,
    updatedAtIso: nowIso ?? new Date().toISOString(),
  };
}

export class DexieStagingCollectionsStore implements StagingCollectionsStorePort {
  private readonly db: TermForgeStagingDexie;
  private readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private readonly listeners = new Set<StagingStoreSyncListener>();

  constructor(dbName: string = STAGING_DB_NAME) {
    this.db = new TermForgeStagingDexie(dbName);
    this.tabId =
      typeof globalThis.crypto?.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `tab-${Math.random().toString(36).slice(2, 10)}`;

    if (typeof globalThis.BroadcastChannel === 'function') {
      try {
        this.channel = new BroadcastChannel(STAGING_SYNC_CHANNEL);
        this.channel.onmessage = (ev: MessageEvent) => {
          const data = ev.data as StagingStoreSyncEvent | undefined;
          if (!data || data.senderTabId === this.tabId) return;
          for (const listener of this.listeners) {
            listener(data);
          }
        };
      } catch {
        this.channel = null;
      }
    }
  }

  private emitSync(event: StagingStoreSyncPayload): void {
    const full = {
      ...event,
      senderTabId: this.tabId,
      emittedAtIso: new Date().toISOString(),
    } as StagingStoreSyncEvent;
    try {
      this.channel?.postMessage(full);
    } catch {
      // Ignore broadcast channel delivery failure
    }
  }

  subscribe(listener: StagingStoreSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async ensureMetaInTx(): Promise<StagingStoreMeta> {
    const existing = await this.db.meta.get('staging-store-meta');
    if (
      existing &&
      existing.schemaVersion === STAGING_SCHEMA_VERSION &&
      VALID_MODES.has(existing.persistenceMode) &&
      typeof existing.storeEpoch === 'number' &&
      Number.isInteger(existing.storeEpoch) &&
      existing.storeEpoch >= 0
    ) {
      return existing;
    }
    return defaultMeta();
  }

  async readAll(): Promise<StagingStoreResult<StagingStoreReadSnapshot>> {
    try {
      let discardedCorruptedCount = 0;
      const metaRow = await this.db.meta.get('staging-store-meta');
      const meta: StagingStoreMeta =
        metaRow &&
        metaRow.schemaVersion === STAGING_SCHEMA_VERSION &&
        VALID_MODES.has(metaRow.persistenceMode) &&
        typeof metaRow.storeEpoch === 'number'
          ? metaRow
          : defaultMeta();

      if (meta.persistenceMode === 'ram-only') {
        return {
          ok: true,
          data: {
            meta,
            collections: [],
            discardedCorruptedCount: 0,
            usage: { retainedCollectionCount: 0, retainedRowCount: 0, serializedByteLength: 0 },
          },
        };
      }

      const rawHeaders = await this.db.collections.toArray();
      const rawRowRecords = await this.db.rows.toArray();

      const rowsByCollection = new Map<string, StagedCollectionRow[]>();
      const corruptedRowKeys: string[] = [];

      for (const rec of rawRowRecords) {
        if (
          !rec ||
          typeof rec !== 'object' ||
          typeof rec.storageRowKey !== 'string' ||
          typeof rec.collectionId !== 'string' ||
          findForbiddenStagingKeyRecursive(rec) !== null
        ) {
          discardedCorruptedCount += 1;
          if (rec && typeof rec.storageRowKey === 'string') {
            corruptedRowKeys.push(rec.storageRowKey);
          }
          continue;
        }
        const validated = validateAndBuildAllowlistedRow(rec.row, rec.collectionId);
        if (!validated.ok) {
          discardedCorruptedCount += 1;
          corruptedRowKeys.push(rec.storageRowKey);
          continue;
        }
        const list = rowsByCollection.get(rec.collectionId) ?? [];
        list.push(validated.data);
        rowsByCollection.set(rec.collectionId, list);
      }

      const validCollections: StagingCollectionRecord[] = [];
      const corruptedCollectionIds: string[] = [];

      for (const header of rawHeaders) {
        if (!header || typeof header !== 'object' || findForbiddenStagingKeyRecursive(header) !== null) {
          discardedCorruptedCount += 1;
          if (header && typeof header.collectionId === 'string') {
            corruptedCollectionIds.push(header.collectionId);
          }
          continue;
        }
        const colRows = (rowsByCollection.get(header.collectionId) ?? []).sort((a, b) => {
          if (a.sourceId !== b.sourceId) return a.sourceId < b.sourceId ? -1 : 1;
          return a.rowNumber - b.rowNumber;
        });
        const assembled = validateAndBuildAllowlistedCollection({
          ...header,
          rows: colRows,
        });
        if (!assembled.ok) {
          discardedCorruptedCount += 1;
          corruptedCollectionIds.push(header.collectionId);
          continue;
        }
        validCollections.push(assembled.data);
      }

      // Purge corrupted rows/headers fail-closed on read
      if (corruptedRowKeys.length > 0 || corruptedCollectionIds.length > 0) {
        await this.db.transaction('rw', this.db.collections, this.db.rows, async () => {
          if (corruptedRowKeys.length > 0) {
            await this.db.rows.bulkDelete(corruptedRowKeys);
          }
          for (const cid of corruptedCollectionIds) {
            await this.db.collections.delete(cid);
            await this.db.rows.where('collectionId').equals(cid).delete();
          }
        });
      }

      validCollections.sort((a, b) => (b.updatedAtIso < a.updatedAtIso ? -1 : 1));
      const usage = computeUsageStats(validCollections);

      return {
        ok: true,
        data: {
          meta,
          collections: validCollections,
          discardedCorruptedCount,
          usage,
        },
      };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error
            ? `Unable to read termforge-staging-v1: ${err.message}`
            : 'Unable to read termforge-staging-v1.',
      };
    }
  }

  async setPersistenceMode(params: {
    readonly mode: StagingPersistenceMode;
    readonly nowIso?: string;
  }): Promise<StagingStoreResult<StagingStoreMeta>> {
    if (!VALID_MODES.has(params.mode)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported staging persistence mode "${String(params.mode)}".`,
      };
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const nextMeta = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async () => {
          const current = await this.ensureMetaInTx();
          const updated: StagingStoreMeta = {
            key: 'staging-store-meta',
            schemaVersion: STAGING_SCHEMA_VERSION,
            persistenceMode: params.mode,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          if (params.mode === 'ram-only') {
            await this.db.collections.clear();
            await this.db.rows.clear();
          }
          await this.db.meta.put(updated);
          return updated;
        },
      );
      this.emitSync({
        kind: 'mode-changed',
        persistenceMode: nextMeta.persistenceMode,
        storeEpoch: nextMeta.storeEpoch,
      });
      return { ok: true, data: nextMeta };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to update staging persistence mode.',
      };
    }
  }

  async saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    const validated = validateAndBuildAllowlistedCollection(params.collection);
    if (!validated.ok) return validated;
    const col = validated.data;
    const nowIso = params.nowIso ?? new Date().toISOString();

    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<
          StagingStoreResult<{
            readonly storeEpoch: number;
            readonly collectionRevision: number;
            readonly usage: StagingStoreUsageStats;
          }>
        > => {
          const meta = await this.ensureMetaInTx();
          if (meta.persistenceMode !== 'saved-local-collections') {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage:
                'Staging store is in RAM-only mode. Opt in to local saved collections before persisting.',
            };
          }
          if (meta.storeEpoch !== params.expectedStoreEpoch) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${meta.storeEpoch}). Reload latest staging state before saving.`,
            };
          }
          const existingHeader = await this.db.collections.get(col.collectionId);
          if (
            params.expectedCollectionRevision !== null &&
            existingHeader &&
            existingHeader.collectionRevision !== params.expectedCollectionRevision
          ) {
            return {
              ok: false,
              errorCode: 'REVISION_CONFLICT',
              errorMessage: `Collection "${col.name}" was modified concurrently (expected rev ${params.expectedCollectionRevision}, stored rev ${existingHeader.collectionRevision}).`,
            };
          }

          // Compute exact aggregate quota BEFORE writing (never evict)
          const existingHeaders = await this.db.collections.toArray();
          const existingRows = await this.db.rows.toArray();
          const otherCollections: StagingCollectionRecord[] = [];
          for (const h of existingHeaders) {
            if (h.collectionId === col.collectionId) continue;
            const hRows = existingRows
              .filter((r) => r.collectionId === h.collectionId)
              .map((r) => r.row);
            otherCollections.push({
              collectionId: h.collectionId,
              name: h.name,
              description: h.description,
              collectionGeneration: h.collectionGeneration,
              collectionRevision: h.collectionRevision,
              contentDigest: h.contentDigest,
              createdAtIso: h.createdAtIso,
              updatedAtIso: h.updatedAtIso,
              sources: h.sources,
              rows: hRows,
            });
          }

          const quotaCheck = verifyAggregateStagingQuotas([...otherCollections, col]);
          if (!quotaCheck.ok) return quotaCheck;

          const nextEpoch = meta.storeEpoch + 1;
          await this.db.rows.where('collectionId').equals(col.collectionId).delete();

          const headerToStore: StoredCollectionHeaderRow = {
            collectionId: col.collectionId,
            name: col.name,
            description: col.description,
            collectionGeneration: col.collectionGeneration,
            collectionRevision: col.collectionRevision,
            contentDigest: col.contentDigest,
            createdAtIso: col.createdAtIso,
            updatedAtIso: nowIso,
            sources: col.sources,
            rowCount: col.rows.length,
          };
          await this.db.collections.put(headerToStore);

          if (col.rows.length > 0) {
            const storedRows: StoredStagedRowRecord[] = col.rows.map((r) => ({
              storageRowKey: `${col.collectionId}::${r.rowId}`,
              collectionId: col.collectionId,
              sourceId: r.sourceId,
              rowNumber: r.rowNumber,
              row: r,
            }));
            await this.db.rows.bulkPut(storedRows);
          }

          await this.db.meta.put({
            ...meta,
            storeEpoch: nextEpoch,
            updatedAtIso: nowIso,
          });

          return {
            ok: true,
            data: {
              storeEpoch: nextEpoch,
              collectionRevision: col.collectionRevision,
              usage: quotaCheck.data,
            },
          };
        },
      );

      if (outcome.ok) {
        this.emitSync({
          kind: 'collection-saved',
          collectionId: col.collectionId,
          collectionRevision: col.collectionRevision,
          storeEpoch: outcome.data.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to save staging collection to IndexedDB.',
      };
    }
  }

  async deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<
          StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>
        > => {
          const meta = await this.ensureMetaInTx();
          if (meta.storeEpoch !== params.expectedStoreEpoch) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${meta.storeEpoch}).`,
            };
          }
          const existing = await this.db.collections.get(params.collectionId);
          await this.db.collections.delete(params.collectionId);
          await this.db.rows.where('collectionId').equals(params.collectionId).delete();
          const nextEpoch = meta.storeEpoch + 1;
          await this.db.meta.put({
            ...meta,
            storeEpoch: nextEpoch,
            updatedAtIso: nowIso,
          });
          return {
            ok: true,
            data: { storeEpoch: nextEpoch, deleted: Boolean(existing) },
          };
        },
      );
      if (outcome.ok) {
        this.emitSync({
          kind: 'collection-deleted',
          collectionId: params.collectionId,
          storeEpoch: outcome.data.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to delete staging collection.',
      };
    }
  }

  async clearAll(nowIso?: string): Promise<StagingStoreResult<StagingStoreMeta>> {
    const ts = nowIso ?? new Date().toISOString();
    try {
      const nextMeta = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async () => {
          const meta = await this.ensureMetaInTx();
          await this.db.collections.clear();
          await this.db.rows.clear();
          const updated: StagingStoreMeta = {
            ...meta,
            storeEpoch: meta.storeEpoch + 1,
            updatedAtIso: ts,
          };
          await this.db.meta.put(updated);
          return updated;
        },
      );
      this.emitSync({
        kind: 'cleared-all',
        storeEpoch: nextMeta.storeEpoch,
      });
      return { ok: true, data: nextMeta };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage: err instanceof Error ? err.message : 'Unable to clear staging store.',
      };
    }
  }

  async restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    const validated: StagingCollectionRecord[] = [];
    for (const c of params.collections) {
      const v = validateAndBuildAllowlistedCollection(c);
      if (!v.ok) return v;
      validated.push(v.data);
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<
          StagingStoreResult<{
            readonly storeEpoch: number;
            readonly restoredCount: number;
            readonly usage: StagingStoreUsageStats;
          }>
        > => {
          const meta = await this.ensureMetaInTx();
          if (meta.persistenceMode !== 'saved-local-collections') {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage: 'Enable local saved collections before restoring into IndexedDB.',
            };
          }
          if (meta.storeEpoch !== params.expectedStoreEpoch) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${meta.storeEpoch}).`,
            };
          }

          let finalSet: StagingCollectionRecord[];
          if (params.mode === 'replace-all') {
            finalSet = validated;
          } else {
            const existingHeaders = await this.db.collections.toArray();
            const existingRows = await this.db.rows.toArray();
            const incomingIds = new Set(validated.map((c) => c.collectionId));
            const kept: StagingCollectionRecord[] = [];
            for (const h of existingHeaders) {
              if (incomingIds.has(h.collectionId)) continue;
              kept.push({
                ...h,
                rows: existingRows.filter((r) => r.collectionId === h.collectionId).map((r) => r.row),
              });
            }
            finalSet = [...kept, ...validated];
          }

          const quotaCheck = verifyAggregateStagingQuotas(finalSet);
          if (!quotaCheck.ok) return quotaCheck;

          if (params.mode === 'replace-all') {
            await this.db.collections.clear();
            await this.db.rows.clear();
          }

          for (const col of validated) {
            await this.db.rows.where('collectionId').equals(col.collectionId).delete();
            await this.db.collections.put({
              collectionId: col.collectionId,
              name: col.name,
              description: col.description,
              collectionGeneration: col.collectionGeneration,
              collectionRevision: col.collectionRevision,
              contentDigest: col.contentDigest,
              createdAtIso: col.createdAtIso,
              updatedAtIso: nowIso,
              sources: col.sources,
              rowCount: col.rows.length,
            });
            if (col.rows.length > 0) {
              await this.db.rows.bulkPut(
                col.rows.map((r) => ({
                  storageRowKey: `${col.collectionId}::${r.rowId}`,
                  collectionId: col.collectionId,
                  sourceId: r.sourceId,
                  rowNumber: r.rowNumber,
                  row: r,
                })),
              );
            }
          }

          const nextEpoch = meta.storeEpoch + 1;
          await this.db.meta.put({
            ...meta,
            storeEpoch: nextEpoch,
            updatedAtIso: nowIso,
          });
          return {
            ok: true,
            data: {
              storeEpoch: nextEpoch,
              restoredCount: validated.length,
              usage: quotaCheck.data,
            },
          };
        },
      );
      if (outcome.ok) {
        this.emitSync({
          kind: 'restored',
          storeEpoch: outcome.data.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to restore staging collections.',
      };
    }
  }
}

/**
 * Deterministic in-memory adapter for unit tests (mirrors DexieStagingCollectionsStore semantics,
 * including epoch CAS, revision CAS, non-truncation, quota rejection, corruption purge, and sync).
 */
export class InMemoryStagingCollectionsStore implements StagingCollectionsStorePort {
  private meta: StagingStoreMeta = defaultMeta();
  private readonly storedCollections = new Map<string, unknown>();
  private readonly listeners = new Set<StagingStoreSyncListener>();

  subscribe(listener: StagingStoreSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcast(event: StagingStoreSyncPayload): void {
    const full = {
      ...event,
      senderTabId: 'in-memory-tab',
      emittedAtIso: new Date().toISOString(),
    } as StagingStoreSyncEvent;
    for (const l of this.listeners) l(full);
  }

  /** Test-only helper to inject a corrupted/tampered collection record directly into storage. */
  injectCorruptedCollectionForTest(collectionId: string, rawCorrupted: unknown): void {
    this.storedCollections.set(collectionId, rawCorrupted);
  }

  async readAll(): Promise<StagingStoreResult<StagingStoreReadSnapshot>> {
    if (this.meta.persistenceMode === 'ram-only') {
      return {
        ok: true,
        data: {
          meta: this.meta,
          collections: [],
          discardedCorruptedCount: 0,
          usage: { retainedCollectionCount: 0, retainedRowCount: 0, serializedByteLength: 0 },
        },
      };
    }

    let discardedCorruptedCount = 0;
    const validCollections: StagingCollectionRecord[] = [];
    const corruptedKeys: string[] = [];

    for (const [key, raw] of this.storedCollections.entries()) {
      const v = validateAndBuildAllowlistedCollection(raw);
      if (!v.ok) {
        discardedCorruptedCount += 1;
        corruptedKeys.push(key);
      } else {
        validCollections.push(v.data);
      }
    }
    for (const k of corruptedKeys) {
      this.storedCollections.delete(k);
    }

    validCollections.sort((a, b) => (b.updatedAtIso < a.updatedAtIso ? -1 : 1));
    return {
      ok: true,
      data: {
        meta: this.meta,
        collections: validCollections,
        discardedCorruptedCount,
        usage: computeUsageStats(validCollections),
      },
    };
  }

  async setPersistenceMode(params: {
    readonly mode: StagingPersistenceMode;
    readonly nowIso?: string;
  }): Promise<StagingStoreResult<StagingStoreMeta>> {
    if (!VALID_MODES.has(params.mode)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported mode "${String(params.mode)}".`,
      };
    }
    if (params.mode === 'ram-only') {
      this.storedCollections.clear();
    }
    this.meta = {
      key: 'staging-store-meta',
      schemaVersion: STAGING_SCHEMA_VERSION,
      persistenceMode: params.mode,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: params.nowIso ?? new Date().toISOString(),
    };
    this.broadcast({
      kind: 'mode-changed',
      persistenceMode: this.meta.persistenceMode,
      storeEpoch: this.meta.storeEpoch,
    });
    return { ok: true, data: this.meta };
  }

  async saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    const validated = validateAndBuildAllowlistedCollection(params.collection);
    if (!validated.ok) return validated;
    const col = validated.data;

    if (this.meta.persistenceMode !== 'saved-local-collections') {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Staging store is in RAM-only mode.',
      };
    }
    if (this.meta.storeEpoch !== params.expectedStoreEpoch) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
      };
    }
    const existing = this.storedCollections.get(col.collectionId) as
      | StagingCollectionRecord
      | undefined;
    if (
      params.expectedCollectionRevision !== null &&
      existing &&
      existing.collectionRevision !== params.expectedCollectionRevision
    ) {
      return {
        ok: false,
        errorCode: 'REVISION_CONFLICT',
        errorMessage: `Expected collection revision ${params.expectedCollectionRevision}, found ${existing.collectionRevision}.`,
      };
    }

    const nextList: StagingCollectionRecord[] = [];
    for (const [k, raw] of this.storedCollections.entries()) {
      if (k === col.collectionId) continue;
      const v = validateAndBuildAllowlistedCollection(raw);
      if (v.ok) nextList.push(v.data);
    }
    nextList.push(col);
    const quota = verifyAggregateStagingQuotas(nextList);
    if (!quota.ok) return quota;

    this.storedCollections.set(col.collectionId, col);
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: params.nowIso ?? new Date().toISOString(),
    };
    this.broadcast({
      kind: 'collection-saved',
      collectionId: col.collectionId,
      collectionRevision: col.collectionRevision,
      storeEpoch: this.meta.storeEpoch,
    });
    return {
      ok: true,
      data: {
        storeEpoch: this.meta.storeEpoch,
        collectionRevision: col.collectionRevision,
        usage: quota.data,
      },
    };
  }

  async deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>> {
    if (this.meta.storeEpoch !== params.expectedStoreEpoch) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
      };
    }
    const existed = this.storedCollections.delete(params.collectionId);
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: params.nowIso ?? new Date().toISOString(),
    };
    this.broadcast({
      kind: 'collection-deleted',
      collectionId: params.collectionId,
      storeEpoch: this.meta.storeEpoch,
    });
    return { ok: true, data: { storeEpoch: this.meta.storeEpoch, deleted: existed } };
  }

  async clearAll(nowIso?: string): Promise<StagingStoreResult<StagingStoreMeta>> {
    this.storedCollections.clear();
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: nowIso ?? new Date().toISOString(),
    };
    this.broadcast({ kind: 'cleared-all', storeEpoch: this.meta.storeEpoch });
    return { ok: true, data: this.meta };
  }

  async restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    if (this.meta.persistenceMode !== 'saved-local-collections') {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Staging store is in RAM-only mode.',
      };
    }
    if (this.meta.storeEpoch !== params.expectedStoreEpoch) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
      };
    }
    const validated: StagingCollectionRecord[] = [];
    for (const c of params.collections) {
      const v = validateAndBuildAllowlistedCollection(c);
      if (!v.ok) return v;
      validated.push(v.data);
    }
    let combined: StagingCollectionRecord[];
    if (params.mode === 'replace-all') {
      combined = validated;
    } else {
      const incomingIds = new Set(validated.map((c) => c.collectionId));
      const kept: StagingCollectionRecord[] = [];
      for (const [k, raw] of this.storedCollections.entries()) {
        if (incomingIds.has(k)) continue;
        const v = validateAndBuildAllowlistedCollection(raw);
        if (v.ok) kept.push(v.data);
      }
      combined = [...kept, ...validated];
    }
    const quota = verifyAggregateStagingQuotas(combined);
    if (!quota.ok) return quota;

    if (params.mode === 'replace-all') {
      this.storedCollections.clear();
    }
    for (const c of validated) {
      this.storedCollections.set(c.collectionId, c);
    }
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: params.nowIso ?? new Date().toISOString(),
    };
    this.broadcast({ kind: 'restored', storeEpoch: this.meta.storeEpoch });
    return {
      ok: true,
      data: {
        storeEpoch: this.meta.storeEpoch,
        restoredCount: validated.length,
        usage: quota.data,
      },
    };
  }
}

let browserStagingStoreSingleton: DexieStagingCollectionsStore | null = null;

export function getBrowserStagingCollectionsStore(): DexieStagingCollectionsStore {
  if (!browserStagingStoreSingleton) {
    browserStagingStoreSingleton = new DexieStagingCollectionsStore(STAGING_DB_NAME);
  }
  return browserStagingStoreSingleton;
}
