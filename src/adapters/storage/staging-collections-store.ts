import Dexie, { type Table } from 'dexie';
import { digest } from '@/domain/changes';
import {
  APPROVED_SYNTHETIC_IMPORT_FIXTURES,
  DELIMITED_INTAKE_LIMITS,
} from '@/domain/delimited-intake';
import {
  CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS,
  GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED,
} from '@/domain/general-delimited-intake';
import { ExpressionRoleSchema } from '@/domain/schema';
import {
  buildG04Synthetic2000RowWorkload,
  G04_SCIENTIFIC_CASES_CSV_TEXT,
} from '@/application/staging-reconciliation';
import {
  computeStagingCollectionContentDigest,
  estimateSerializedBytes,
  sha256Utf8Sync,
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
  type StagingExpectedCanonicalOpSpec,
  type StagingFieldValues,
  type StagingPendingPromotionBatchSpec,
  type StagingPendingPromotionManifest,
  type StagingPendingPromotionRowOutcomeSpec,
  type StagingPersistenceMode,
  type StagingPromotionBatchReceipt,
  type StagingRowPromotionStatus,
  type StagingSourceReceipt,
  type StagingStoreErrorCode,
  type StagingStoreMeta,
  type StagingStoreSyncEvent,
} from '@/domain/staging-collections';
import type { ReviewFieldKind } from '@/domain/shared-terminology-review';
import type { StagingRowIssue } from '@/domain/staging-mapping';
import {
  buildStagingGlobalLockKey,
  withStagingCoordinationLock,
} from './staging-coordination-lock';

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

export type StagingSaveWriteMode = 'create-only' | 'update-existing';

export interface StagingCollectionsStorePort {
  readAll(): Promise<StagingStoreResult<StagingStoreReadSnapshot>>;
  withCoordinationLock?<T>(fn: () => Promise<T>): Promise<T>;
  setPersistenceMode(params: {
    readonly mode: StagingPersistenceMode;
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<StagingStoreMeta>>;
  enableSavedModeWithCollections(params: {
    readonly collections: readonly StagingCollectionRecord[];
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly meta: StagingStoreMeta;
      readonly usage: StagingStoreUsageStats;
    }>
  >;
  saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly expectedCollectionGeneration?: string;
    readonly writeMode?: StagingSaveWriteMode;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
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
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>>;
  clearAll(
    nowIso?: string,
    options?: { readonly coordinationLockHeld?: boolean },
  ): Promise<StagingStoreResult<StagingStoreMeta>>;
  restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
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

const VALID_PROMOTION_STATUSES = new Set<StagingRowPromotionStatus>([
  'not-promoted',
  'promoted-new',
  'promoted-enriched',
  'skipped-duplicate',
  'excluded',
  'partial-failed',
]);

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

const UTC_ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const VALID_LANGUAGE_TAGS = new Set(['en', 'en-US', 'en-GB', 'tr', 'shared', 'undetermined']);
const VALID_ISSUE_CODES = new Set<string>([
  'IRREGULAR_COLUMN_COUNT',
  'BLANK_LINE',
  'BLANK_TERM_TEXT',
  'INVALID_LANGUAGE_TAG',
  'INVALID_EXPRESSION_ROLE',
  'TEXT_TRANSFORM_APPLIED',
  'FORMULA_LIKE_TEXT',
  'AMBIGUOUS_GROUP_CONFLICT',
]);
const VALID_ISSUE_SEVERITIES = new Set<string>(['error', 'warning', 'info']);

function isValidUtcIsoTimestamp(v: unknown): v is string {
  return typeof v === 'string' && UTC_ISO_REGEX.test(v) && !Number.isNaN(Date.parse(v));
}

function isNonEmptyString(v: unknown, maxLen: number): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= maxLen &&
    v.trim() === v &&
    !/[\u0000-\u001F\u007F]/.test(v)
  );
}

function isSha256Hex(v: unknown): v is string {
  return typeof v === 'string' && SHA256_HEX_REGEX.test(v);
}

let cachedTrustedSyntheticRawSha256Set: ReadonlySet<string> | null = null;
function getTrustedSyntheticRawSha256Set(): ReadonlySet<string> {
  if (cachedTrustedSyntheticRawSha256Set) return cachedTrustedSyntheticRawSha256Set;
  const set = new Set<string>();
  for (const f of APPROVED_SYNTHETIC_IMPORT_FIXTURES) {
    set.add(f.rawByteSha256);
  }
  for (const p of CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS) {
    set.add(sha256Utf8Sync(p.rawText));
  }
  set.add(sha256Utf8Sync(G04_SCIENTIFIC_CASES_CSV_TEXT));
  for (const wf of buildG04Synthetic2000RowWorkload().files) {
    set.add(sha256Utf8Sync(wf.rawText));
  }
  cachedTrustedSyntheticRawSha256Set = set;
  return set;
}

const APPROVED_FIXTURES_BY_ID = new Map(
  APPROVED_SYNTHETIC_IMPORT_FIXTURES.map((f) => [f.id, f]),
);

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

  let langVal: StagingFieldValues['languageTag'] = null;
  if (obj.languageTag !== null && obj.languageTag !== undefined) {
    if (typeof obj.languageTag !== 'string' || !VALID_LANGUAGE_TAGS.has(obj.languageTag)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Invalid languageTag "${String(obj.languageTag)}" in ${prefix}.`,
      };
    }
    langVal = obj.languageTag as StagingFieldValues['languageTag'];
  }

  let roleVal: StagingFieldValues['expressionRole'] = null;
  if (obj.expressionRole !== null && obj.expressionRole !== undefined) {
    const parsedRole = ExpressionRoleSchema.safeParse(obj.expressionRole);
    if (!parsedRole.success) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Invalid expressionRole "${String(obj.expressionRole)}" in ${prefix}.`,
      };
    }
    roleVal = parsedRole.data;
  }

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

  let selectedTargetConceptId: string | null = null;
  if (obj.selectedTargetConceptId !== null && obj.selectedTargetConceptId !== undefined) {
    if (!isNonEmptyString(obj.selectedTargetConceptId, 128)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'selectedTargetConceptId must be a valid non-empty identifier or null.',
      };
    }
    selectedTargetConceptId = obj.selectedTargetConceptId;
  }

  const selectedFields: ReviewFieldKind[] = [];
  if (obj.selectedComplementaryFields !== undefined) {
    if (!Array.isArray(obj.selectedComplementaryFields)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'selectedComplementaryFields must be an array.',
      };
    }
    for (const f of obj.selectedComplementaryFields) {
      if (typeof f !== 'string' || !VALID_FIELD_KINDS.has(f as ReviewFieldKind)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Invalid selected complementary field "${String(f)}".`,
        };
      }
      selectedFields.push(f as ReviewFieldKind);
    }
  }

  let decidedAtIso: string | null = null;
  if (obj.decidedAtIso !== null && obj.decidedAtIso !== undefined) {
    if (!isValidUtcIsoTimestamp(obj.decidedAtIso)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'reconciliationDecision.decidedAtIso must be a valid UTC ISO timestamp or null.',
      };
    }
    decidedAtIso = obj.decidedAtIso;
  }

  let decidedAgainstLibraryGeneration: string | null = null;
  if (obj.decidedAgainstLibraryGeneration !== null && obj.decidedAgainstLibraryGeneration !== undefined) {
    if (!isNonEmptyString(obj.decidedAgainstLibraryGeneration, 128)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstLibraryGeneration must be a non-empty string or null.',
      };
    }
    decidedAgainstLibraryGeneration = obj.decidedAgainstLibraryGeneration;
  }

  let decidedAgainstLibraryRevision: number | null = null;
  if (obj.decidedAgainstLibraryRevision !== null && obj.decidedAgainstLibraryRevision !== undefined) {
    if (
      typeof obj.decidedAgainstLibraryRevision !== 'number' ||
      !Number.isInteger(obj.decidedAgainstLibraryRevision) ||
      obj.decidedAgainstLibraryRevision < 0
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstLibraryRevision must be a non-negative integer or null.',
      };
    }
    decidedAgainstLibraryRevision = obj.decidedAgainstLibraryRevision;
  }

  let decidedAgainstRowDigest: string | null = null;
  if (obj.decidedAgainstRowDigest !== null && obj.decidedAgainstRowDigest !== undefined) {
    if (!isNonEmptyString(obj.decidedAgainstRowDigest, 128)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstRowDigest must be a valid string or null.',
      };
    }
    decidedAgainstRowDigest = obj.decidedAgainstRowDigest;
  }

  const out: Record<string, unknown> = {
    kind: obj.kind as StagedReconciliationDecisionKind,
    selectedTargetConceptId,
    selectedComplementaryFields: selectedFields,
    decisionNote: note.value ?? '',
    decidedAtIso,
    decidedAgainstLibraryGeneration,
    decidedAgainstLibraryRevision,
    decidedAgainstRowDigest,
  };

  if (obj.decidedAgainstSourceId !== undefined) {
    if (obj.decidedAgainstSourceId !== null && !isNonEmptyString(obj.decidedAgainstSourceId, 128)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstSourceId must be a non-empty string or null.',
      };
    }
    out.decidedAgainstSourceId = obj.decidedAgainstSourceId ?? null;
  }
  if (obj.decidedAgainstMappingDigest !== undefined) {
    if (obj.decidedAgainstMappingDigest !== null && !isSha256Hex(obj.decidedAgainstMappingDigest)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstMappingDigest must be a SHA-256 hex string or null.',
      };
    }
    out.decidedAgainstMappingDigest = obj.decidedAgainstMappingDigest ?? null;
  }
  if (obj.decidedAgainstCollectionGeneration !== undefined) {
    if (
      obj.decidedAgainstCollectionGeneration !== null &&
      !isNonEmptyString(obj.decidedAgainstCollectionGeneration, 128)
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstCollectionGeneration must be a non-empty string or null.',
      };
    }
    out.decidedAgainstCollectionGeneration = obj.decidedAgainstCollectionGeneration ?? null;
  }
  if (obj.decidedAgainstTargetConceptId !== undefined) {
    if (
      obj.decidedAgainstTargetConceptId !== null &&
      !isNonEmptyString(obj.decidedAgainstTargetConceptId, 128)
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstTargetConceptId must be a non-empty string or null.',
      };
    }
    out.decidedAgainstTargetConceptId = obj.decidedAgainstTargetConceptId ?? null;
  }
  if (obj.decidedAgainstTargetRevision !== undefined) {
    if (
      obj.decidedAgainstTargetRevision !== null &&
      (typeof obj.decidedAgainstTargetRevision !== 'number' ||
        !Number.isInteger(obj.decidedAgainstTargetRevision) ||
        obj.decidedAgainstTargetRevision < 0)
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'decidedAgainstTargetRevision must be a non-negative integer or null.',
      };
    }
    out.decidedAgainstTargetRevision = obj.decidedAgainstTargetRevision ?? null;
  }

  if (obj.promotionStatus !== undefined) {
    if (
      typeof obj.promotionStatus !== 'string' ||
      !VALID_PROMOTION_STATUSES.has(obj.promotionStatus as StagingRowPromotionStatus)
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Invalid promotionStatus "${String(obj.promotionStatus)}".`,
      };
    }
    out.promotionStatus = obj.promotionStatus;
  }

  if (obj.promotedConceptId !== undefined) {
    if (obj.promotedConceptId !== null && !isNonEmptyString(obj.promotedConceptId, 160)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'promotedConceptId must be a non-empty string or null.',
      };
    }
    out.promotedConceptId = obj.promotedConceptId ?? null;
  }

  if (obj.promotedBatchId !== undefined) {
    if (obj.promotedBatchId !== null && !isNonEmptyString(obj.promotedBatchId, 160)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'promotedBatchId must be a non-empty string or null.',
      };
    }
    out.promotedBatchId = obj.promotedBatchId ?? null;
  }

  if (obj.promotedAtIso !== undefined) {
    if (obj.promotedAtIso !== null && !isValidUtcIsoTimestamp(obj.promotedAtIso)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'promotedAtIso must be a valid UTC ISO timestamp or null.',
      };
    }
    out.promotedAtIso = obj.promotedAtIso ?? null;
  }

  return {
    ok: true,
    data: out as unknown as StagedReconciliationDecision,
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
  if (obj.collectionId !== undefined && obj.collectionId !== expectedCollectionId) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staged row "${obj.rowId}" collectionId mismatch.`,
    };
  }
  if (
    typeof obj.startLine !== 'number' ||
    !Number.isInteger(obj.startLine) ||
    obj.startLine < 1 ||
    typeof obj.endLine !== 'number' ||
    !Number.isInteger(obj.endLine) ||
    obj.endLine < obj.startLine
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staged row "${obj.rowId}" has invalid physical line coordinates.`,
    };
  }
  if (!isValidUtcIsoTimestamp(obj.updatedAtIso)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staged row "${obj.rowId}" has invalid updatedAtIso timestamp.`,
    };
  }

  const orig = validateFieldValuesAllowlist(obj.originalValues, 'originalValues');
  if (!orig.ok) return orig;
  const work = validateFieldValuesAllowlist(obj.workingValues, 'workingValues');
  if (!work.ok) return work;
  const dec = validateDecisionAllowlist(obj.reconciliationDecision);
  if (!dec.ok) return dec;

  if (!Array.isArray(obj.issues) || obj.issues.length > STAGING_LIMITS.maxIssuesPerRow) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staged row "${obj.rowId}" issues must be an array within limit.`,
    };
  }
  const issues: StagingRowIssue[] = [];
  for (const iss of obj.issues) {
    if (!iss || typeof iss !== 'object' || Array.isArray(iss)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Staged row "${obj.rowId}" contains malformed issue entry.`,
      };
    }
    const iObj = iss as Record<string, unknown>;
    if (
      typeof iObj.code !== 'string' ||
      !VALID_ISSUE_CODES.has(iObj.code) ||
      typeof iObj.severity !== 'string' ||
      !VALID_ISSUE_SEVERITIES.has(iObj.severity) ||
      typeof iObj.message !== 'string'
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Staged row "${obj.rowId}" contains invalid issue metadata.`,
      };
    }
    if (iObj.message.length > 512) {
      return {
        ok: false,
        errorCode: 'OVERSIZED_VALUE',
        errorMessage: 'Row issue message exceeds 512 characters.',
      };
    }
    issues.push({
      code: iObj.code as StagingRowIssue['code'],
      severity: iObj.severity as StagingRowIssue['severity'],
      message: iObj.message,
    });
  }

  if (typeof obj.unmappedCellCount !== 'number' || !Number.isInteger(obj.unmappedCellCount) || obj.unmappedCellCount < 0) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staged row "${obj.rowId}" unmappedCellCount must be a non-negative integer.`,
    };
  }
  if (
    typeof obj.wasTransformedOnImport !== 'boolean' ||
    typeof obj.hasFormulaWarning !== 'boolean' ||
    typeof obj.isProtectedNotation !== 'boolean' ||
    typeof obj.isValid !== 'boolean'
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staged row "${obj.rowId}" boolean flags are invalid.`,
    };
  }

  return {
    ok: true,
    data: {
      rowId: obj.rowId,
      collectionId: expectedCollectionId,
      sourceId: obj.sourceId,
      sourceName: obj.sourceName,
      rowNumber: obj.rowNumber,
      startLine: obj.startLine,
      endLine: obj.endLine,
      groupKey: work.data.groupKey,
      originalValues: orig.data,
      workingValues: work.data,
      wasTransformedOnImport: obj.wasTransformedOnImport,
      hasFormulaWarning: obj.hasFormulaWarning,
      isProtectedNotation: obj.isProtectedNotation,
      unmappedCellCount: obj.unmappedCellCount,
      issues,
      isValid: obj.isValid,
      reconciliationDecision: dec.data,
      updatedAtIso: obj.updatedAtIso,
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
    !isSha256Hex(obj.rawByteSha256) ||
    !isSha256Hex(obj.mappingDigest) ||
    typeof obj.rawByteLength !== 'number' ||
    !Number.isInteger(obj.rawByteLength) ||
    obj.rawByteLength < 0 ||
    obj.rawByteLength > DELIMITED_INTAKE_LIMITS.maxFileBytes ||
    typeof obj.rowCount !== 'number' ||
    !Number.isInteger(obj.rowCount) ||
    obj.rowCount < 0 ||
    obj.rowCount > DELIMITED_INTAKE_LIMITS.maxDataRows ||
    typeof obj.validRowCount !== 'number' ||
    !Number.isInteger(obj.validRowCount) ||
    obj.validRowCount < 0 ||
    typeof obj.invalidRowCount !== 'number' ||
    !Number.isInteger(obj.invalidRowCount) ||
    obj.invalidRowCount < 0 ||
    obj.validRowCount + obj.invalidRowCount !== obj.rowCount ||
    typeof obj.formulaWarningCount !== 'number' ||
    !Number.isInteger(obj.formulaWarningCount) ||
    obj.formulaWarningCount < 0 ||
    !isValidUtcIsoTimestamp(obj.importedAtIso)
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Source receipt metadata or bounds validation failed.',
    };
  }

  if (
    obj.intakeMode !== 'sha256-allowlisted-fixture' &&
    obj.intakeMode !== 'bounded-general-synthetic-qualification'
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Invalid source intakeMode "${String(obj.intakeMode)}".`,
    };
  }

  if (
    obj.approvedFixtureId !== null &&
    obj.approvedFixtureId !== undefined &&
    !isNonEmptyString(obj.approvedFixtureId, 128)
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Source approvedFixtureId must be a valid string or null.',
    };
  }

  const mRaw = obj.mapping as Record<string, unknown> | undefined;
  if (!mRaw || typeof mRaw !== 'object' || Array.isArray(mRaw)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Source receipt mapping is missing.',
    };
  }
  if (mRaw.mappingVersion !== STAGING_COLLECTION_MAPPING_VERSION) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Unsupported source mappingVersion "${String(mRaw.mappingVersion)}".`,
    };
  }
  if (mRaw.layout !== 'bilingual-wide' && mRaw.layout !== 'expression-long') {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Invalid source mapping layout "${String(mRaw.layout)}".`,
    };
  }
  if (
    mRaw.textTransform !== 'none' &&
    mRaw.textTransform !== 'trim-exterior' &&
    mRaw.textTransform !== 'trim-collapse-spaces'
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Invalid source mapping textTransform "${String(mRaw.textTransform)}".`,
    };
  }

  const parseOptCol = (v: unknown, label: string): StagingStoreResult<number | null> => {
    if (v === null || v === undefined) return { ok: true, data: null };
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= DELIMITED_INTAKE_LIMITS.maxColumns) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Mapping column "${label}" (${String(v)}) is out of valid bounds (0..31).`,
      };
    }
    return { ok: true, data: v };
  };

  const enCol = parseOptCol(mRaw.enExpressionColumnIndex, 'enExpressionColumnIndex');
  if (!enCol.ok) return enCol;
  const trCol = parseOptCol(mRaw.trExpressionColumnIndex, 'trExpressionColumnIndex');
  if (!trCol.ok) return trCol;
  const abbrCol = parseOptCol(mRaw.abbreviationColumnIndex, 'abbreviationColumnIndex');
  if (!abbrCol.ok) return abbrCol;
  const subjCol = parseOptCol(mRaw.subjectFieldColumnIndex, 'subjectFieldColumnIndex');
  if (!subjCol.ok) return subjCol;
  const defCol = parseOptCol(mRaw.definitionColumnIndex, 'definitionColumnIndex');
  if (!defCol.ok) return defCol;
  const termCol = parseOptCol(mRaw.termColumnIndex, 'termColumnIndex');
  if (!termCol.ok) return termCol;
  const langCol = parseOptCol(mRaw.languageColumnIndex, 'languageColumnIndex');
  if (!langCol.ok) return langCol;
  const roleCol = parseOptCol(mRaw.roleColumnIndex, 'roleColumnIndex');
  if (!roleCol.ok) return roleCol;
  const grpCol = parseOptCol(mRaw.groupKeyColumnIndex, 'groupKeyColumnIndex');
  if (!grpCol.ok) return grpCol;
  const notesCol = parseOptCol(mRaw.notesColumnIndex, 'notesColumnIndex');
  if (!notesCol.ok) return notesCol;
  const refCol = parseOptCol(mRaw.sourceRefColumnIndex, 'sourceRefColumnIndex');
  if (!refCol.ok) return refCol;

  const mapping: StagingCollectionColumnMapping = {
    mappingVersion: STAGING_COLLECTION_MAPPING_VERSION,
    layout: mRaw.layout,
    textTransform: mRaw.textTransform,
    enExpressionColumnIndex: enCol.data,
    trExpressionColumnIndex: trCol.data,
    abbreviationColumnIndex: abbrCol.data,
    subjectFieldColumnIndex: subjCol.data,
    definitionColumnIndex: defCol.data,
    termColumnIndex: termCol.data,
    languageColumnIndex: langCol.data,
    roleColumnIndex: roleCol.data,
    groupKeyColumnIndex: grpCol.data,
    notesColumnIndex: notesCol.data,
    sourceRefColumnIndex: refCol.data,
  };

  if (!Array.isArray(obj.unmappedColumns) || obj.unmappedColumns.length > STAGING_LIMITS.maxUnmappedColumnsPerSource) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Source receipt unmappedColumns must be a bounded array.',
    };
  }
  const unmappedColumns: Array<{
    readonly columnIndex: number;
    readonly rawName: string;
    readonly nonEmptyRowCount: number;
  }> = [];
  for (const u of obj.unmappedColumns) {
    if (!u || typeof u !== 'object' || Array.isArray(u)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Source unmappedColumns contains invalid entry.',
      };
    }
    const uObj = u as Record<string, unknown>;
    if (
      typeof uObj.columnIndex !== 'number' ||
      !Number.isInteger(uObj.columnIndex) ||
      uObj.columnIndex < 0 ||
      uObj.columnIndex >= DELIMITED_INTAKE_LIMITS.maxColumns ||
      typeof uObj.rawName !== 'string' ||
      typeof uObj.nonEmptyRowCount !== 'number' ||
      !Number.isInteger(uObj.nonEmptyRowCount) ||
      uObj.nonEmptyRowCount < 0
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Source unmappedColumns metadata is invalid.',
      };
    }
    if (uObj.rawName.length > 256) {
      return {
        ok: false,
        errorCode: 'OVERSIZED_VALUE',
        errorMessage: 'Unmapped column header name exceeds 256 characters.',
      };
    }
    unmappedColumns.push({
      columnIndex: uObj.columnIndex,
      rawName: uObj.rawName,
      nonEmptyRowCount: uObj.nonEmptyRowCount,
    });
  }

  return {
    ok: true,
    data: {
      sourceId: obj.sourceId,
      sourceName: obj.sourceName,
      delimiter: obj.delimiter,
      rawByteLength: obj.rawByteLength,
      rawByteSha256: obj.rawByteSha256,
      rowCount: obj.rowCount,
      validRowCount: obj.validRowCount,
      invalidRowCount: obj.invalidRowCount,
      formulaWarningCount: obj.formulaWarningCount,
      mappingDigest: obj.mappingDigest,
      mapping,
      unmappedColumns,
      intakeMode: obj.intakeMode,
      approvedFixtureId: typeof obj.approvedFixtureId === 'string' ? obj.approvedFixtureId : null,
      importedAtIso: obj.importedAtIso,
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
    !isSha256Hex(obj.contentDigest) ||
    typeof obj.collectionRevision !== 'number' ||
    !Number.isInteger(obj.collectionRevision) ||
    obj.collectionRevision < 0 ||
    !isValidUtcIsoTimestamp(obj.createdAtIso) ||
    !isValidUtcIsoTimestamp(obj.updatedAtIso)
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging collection is missing required valid identity, digest, revision, or timestamp metadata.',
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
  const sourcesById = new Map<string, StagingSourceReceipt>();
  for (const s of obj.sources) {
    const validated = validateSourceReceiptAllowlist(s);
    if (!validated.ok) return validated;
    if (sourcesById.has(validated.data.sourceId)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Duplicate sourceId "${validated.data.sourceId}" in collection "${obj.collectionId}".`,
      };
    }
    sourcesById.set(validated.data.sourceId, validated.data);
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
  const seenRowIds = new Set<string>();
  const seenSourceRowNums = new Set<string>();
  const rowCountsBySource = new Map<string, number>();

  for (const r of obj.rows) {
    const validatedRow = validateAndBuildAllowlistedRow(r, obj.collectionId);
    if (!validatedRow.ok) return validatedRow;
    const row = validatedRow.data;
    if (seenRowIds.has(row.rowId)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Duplicate rowId "${row.rowId}" in collection "${obj.collectionId}".`,
      };
    }
    seenRowIds.add(row.rowId);

    const srcRowKey = `${row.sourceId}::${row.rowNumber}`;
    if (seenSourceRowNums.has(srcRowKey)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Duplicate (sourceId, rowNumber) "${srcRowKey}" in collection "${obj.collectionId}".`,
      };
    }
    seenSourceRowNums.add(srcRowKey);

    const src = sourcesById.get(row.sourceId);
    if (!src) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Row "${row.rowId}" references missing sourceId "${row.sourceId}".`,
      };
    }
    if (src.sourceName !== row.sourceName) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Row "${row.rowId}" sourceName "${row.sourceName}" does not match source receipt "${src.sourceName}".`,
      };
    }
    rowCountsBySource.set(row.sourceId, (rowCountsBySource.get(row.sourceId) ?? 0) + 1);
    rows.push(row);
  }

  for (const src of sources) {
    const actualCount = rowCountsBySource.get(src.sourceId) ?? 0;
    if (actualCount !== src.rowCount) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Source "${src.sourceId}" expects ${src.rowCount} rows but ${actualCount} rows were present.`,
      };
    }
  }

  const validateExpectedOpsList = (
    rawList: unknown,
    contextLabel: string,
  ): StagingStoreResult<StagingExpectedCanonicalOpSpec[]> => {
    if (!Array.isArray(rawList) || rawList.length === 0 || rawList.length > 250) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `${contextLabel} expectedOps must be a bounded non-empty array of at most 250 ops.`,
      };
    }
    const parsed: StagingExpectedCanonicalOpSpec[] = [];
    const seenOpIds = new Set<string>();
    for (const rawOp of rawList) {
      if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `${contextLabel} expectedOps entry must be an object.`,
        };
      }
      const o = rawOp as Record<string, unknown>;
      if (
        !isNonEmptyString(o.opId, 200) ||
        !isNonEmptyString(o.kind, 80) ||
        !Array.isArray(o.recordIds) ||
        o.recordIds.length === 0 ||
        o.recordIds.length > 64 ||
        !o.recordIds.every((rid) => isNonEmptyString(rid, 200))
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `${contextLabel} expectedOps entry has invalid opId, kind, or recordIds.`,
        };
      }
      if (seenOpIds.has(o.opId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `${contextLabel} expectedOps contains duplicate opId "${o.opId}".`,
        };
      }
      seenOpIds.add(o.opId);
      if (o.rowId !== undefined && !isNonEmptyString(o.rowId, 160)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `${contextLabel} expectedOps entry has invalid rowId.`,
        };
      }
      if (
        o.fieldKind !== undefined &&
        (typeof o.fieldKind !== 'string' || !VALID_FIELD_KINDS.has(o.fieldKind as ReviewFieldKind))
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `${contextLabel} expectedOps entry has invalid fieldKind.`,
        };
      }
      parsed.push({
        opId: o.opId,
        kind: o.kind,
        recordIds: [...(o.recordIds as string[])],
        ...(o.rowId !== undefined ? { rowId: o.rowId } : {}),
        ...(o.fieldKind !== undefined ? { fieldKind: o.fieldKind as ReviewFieldKind } : {}),
      });
    }
    return { ok: true, data: parsed };
  };

  let promotionReceipts: StagingPromotionBatchReceipt[] | undefined;
  if (obj.promotionReceipts !== undefined) {
    if (!Array.isArray(obj.promotionReceipts) || obj.promotionReceipts.length > 200) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'promotionReceipts must be a bounded array of at most 200 receipts.',
      };
    }
    const validateIdList = (val: unknown, label: string, maxItems: number): StagingStoreResult<string[]> => {
      if (!Array.isArray(val) || val.length > maxItems) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Promotion receipt ${label} must be a bounded array.`,
        };
      }
      const list: string[] = [];
      for (const item of val) {
        if (!isNonEmptyString(item, 200)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `Promotion receipt ${label} contains an invalid ID.`,
          };
        }
        list.push(item);
      }
      return { ok: true, data: list };
    };

    const parsedReceipts: StagingPromotionBatchReceipt[] = [];
    const seenReceiptBatchIds = new Set<string>();
    for (const rawReceipt of obj.promotionReceipts) {
      if (!rawReceipt || typeof rawReceipt !== 'object' || Array.isArray(rawReceipt)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'Promotion receipt entry must be an object.',
        };
      }
      const rObj = rawReceipt as Record<string, unknown>;
      if (
        !isNonEmptyString(rObj.promotionRunId, 160) ||
        !isNonEmptyString(rObj.batchId, 160) ||
        typeof rObj.batchIndex !== 'number' ||
        !Number.isInteger(rObj.batchIndex) ||
        rObj.batchIndex < 1 ||
        !isNonEmptyString(rObj.committedLibraryGeneration, 160) ||
        typeof rObj.committedLibraryRevision !== 'number' ||
        !Number.isInteger(rObj.committedLibraryRevision) ||
        rObj.committedLibraryRevision < 0 ||
        !isValidUtcIsoTimestamp(rObj.committedAtIso)
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'Promotion receipt has invalid run/batch/revision metadata.',
        };
      }
      if (seenReceiptBatchIds.has(rObj.batchId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Promotion receipts contain duplicate batchId "${rObj.batchId}".`,
        };
      }
      seenReceiptBatchIds.add(rObj.batchId);
      const opIdsRes = validateIdList(rObj.opIds, 'opIds', 250);
      if (!opIdsRes.ok) return opIdsRes;
      if (new Set(opIdsRes.data).size !== opIdsRes.data.length) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Promotion receipt "${rObj.batchId}" contains duplicate opIds.`,
        };
      }
      let expectedOps: StagingExpectedCanonicalOpSpec[] | undefined;
      if (rObj.expectedOps !== undefined) {
        const expectedOpsRes = validateExpectedOpsList(rObj.expectedOps, 'Promotion receipt');
        if (!expectedOpsRes.ok) return expectedOpsRes;
        expectedOps = expectedOpsRes.data;
        if (
          expectedOps.length !== opIdsRes.data.length ||
          expectedOps.some((spec, idx) => spec.opId !== opIdsRes.data[idx])
        ) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `Promotion receipt "${rObj.batchId}" expectedOps does not match opIds.`,
          };
        }
      }
      const rowIdsRes = validateIdList(rObj.promotedRowIds, 'promotedRowIds', STAGING_LIMITS.maxRowsPerCollection);
      if (!rowIdsRes.ok) return rowIdsRes;
      if (new Set(rowIdsRes.data).size !== rowIdsRes.data.length) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Promotion receipt "${rObj.batchId}" contains duplicate promotedRowIds.`,
        };
      }
      const createdIdsRes = validateIdList(rObj.createdConceptIds, 'createdConceptIds', 250);
      if (!createdIdsRes.ok) return createdIdsRes;
      const updatedIdsRes = validateIdList(rObj.updatedConceptIds, 'updatedConceptIds', 250);
      if (!updatedIdsRes.ok) return updatedIdsRes;
      if (
        rObj.batchPayloadDigest !== undefined &&
        !isSha256Hex(rObj.batchPayloadDigest)
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'Promotion receipt batchPayloadDigest must be a 64-character hex SHA-256 digest.',
        };
      }
      if (
        rObj.recoveredFromCanonicalAudit !== undefined &&
        typeof rObj.recoveredFromCanonicalAudit !== 'boolean'
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'recoveredFromCanonicalAudit must be a boolean.',
        };
      }
      parsedReceipts.push({
        promotionRunId: rObj.promotionRunId,
        batchId: rObj.batchId,
        batchIndex: rObj.batchIndex,
        ...(rObj.batchPayloadDigest !== undefined
          ? { batchPayloadDigest: rObj.batchPayloadDigest }
          : {}),
        opIds: opIdsRes.data,
        ...(expectedOps ? { expectedOps } : {}),
        promotedRowIds: rowIdsRes.data,
        createdConceptIds: createdIdsRes.data,
        updatedConceptIds: updatedIdsRes.data,
        committedLibraryGeneration: rObj.committedLibraryGeneration,
        committedLibraryRevision: rObj.committedLibraryRevision,
        committedAtIso: rObj.committedAtIso,
        ...(rObj.recoveredFromCanonicalAudit !== undefined
          ? { recoveredFromCanonicalAudit: rObj.recoveredFromCanonicalAudit }
          : {}),
      });
    }
    if (parsedReceipts.length > 0) {
      promotionReceipts = parsedReceipts;
    }
  }

  let pendingPromotionManifest: StagingPendingPromotionManifest | undefined;
  if (obj.pendingPromotionManifest !== undefined) {
    if (
      !obj.pendingPromotionManifest ||
      typeof obj.pendingPromotionManifest !== 'object' ||
      Array.isArray(obj.pendingPromotionManifest)
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'pendingPromotionManifest must be an object.',
      };
    }
    const mObj = obj.pendingPromotionManifest as Record<string, unknown>;
    if (
      (mObj.schemaVersion !== undefined && mObj.schemaVersion !== 2) ||
      !isNonEmptyString(mObj.promotionRunId, 160) ||
      !isSha256Hex(mObj.planDigest) ||
      !isNonEmptyString(mObj.collectionGeneration, 160) ||
      !isNonEmptyString(mObj.libraryGeneration, 160) ||
      !isValidUtcIsoTimestamp(mObj.createdAtIso) ||
      !Array.isArray(mObj.batches) ||
      mObj.batches.length === 0 ||
      mObj.batches.length > 200
    ) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'pendingPromotionManifest metadata or batches array is invalid.',
      };
    }
    const validateManifestIdList = (
      val: unknown,
      label: string,
      maxItems: number,
    ): StagingStoreResult<string[]> => {
      if (!Array.isArray(val) || val.length > maxItems) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `pendingPromotionManifest ${label} must be a bounded array.`,
        };
      }
      const list: string[] = [];
      for (const item of val) {
        if (!isNonEmptyString(item, 200)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `pendingPromotionManifest ${label} contains an invalid ID.`,
          };
        }
        list.push(item);
      }
      return { ok: true, data: list };
    };

    const parsedBatches: StagingPendingPromotionBatchSpec[] = [];
    const seenManifestBatchIds = new Set<string>();
    for (const rawBatch of mObj.batches) {
      if (!rawBatch || typeof rawBatch !== 'object' || Array.isArray(rawBatch)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'pendingPromotionManifest batch entry must be an object.',
        };
      }
      const bObj = rawBatch as Record<string, unknown>;
      if (
        !isNonEmptyString(bObj.batchId, 160) ||
        typeof bObj.batchIndex !== 'number' ||
        !Number.isInteger(bObj.batchIndex) ||
        bObj.batchIndex < 1 ||
        !isSha256Hex(bObj.batchPayloadDigest) ||
        (bObj.expectedAppliedRevision !== undefined &&
          (typeof bObj.expectedAppliedRevision !== 'number' ||
            !Number.isInteger(bObj.expectedAppliedRevision) ||
            bObj.expectedAppliedRevision < 0)) ||
        !Array.isArray(bObj.rowOutcomes) ||
        bObj.rowOutcomes.length > STAGING_LIMITS.maxRowsPerCollection
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'pendingPromotionManifest batch spec is invalid.',
        };
      }
      if (seenManifestBatchIds.has(bObj.batchId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `pendingPromotionManifest contains duplicate batchId "${bObj.batchId}".`,
        };
      }
      seenManifestBatchIds.add(bObj.batchId);
      const opIdsRes = validateManifestIdList(bObj.opIds, 'opIds', 250);
      if (!opIdsRes.ok) return opIdsRes;
      if (opIdsRes.data.length === 0 || new Set(opIdsRes.data).size !== opIdsRes.data.length) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" opIds must be non-empty and unique.`,
        };
      }
      let expectedOps: StagingExpectedCanonicalOpSpec[] | undefined;
      if (bObj.expectedOps !== undefined) {
        const expectedOpsRes = validateExpectedOpsList(
          bObj.expectedOps,
          'pendingPromotionManifest batch',
        );
        if (!expectedOpsRes.ok) return expectedOpsRes;
        expectedOps = expectedOpsRes.data;
        if (
          expectedOps.length !== opIdsRes.data.length ||
          expectedOps.some((spec, idx) => spec.opId !== opIdsRes.data[idx])
        ) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" expectedOps must match opIds.`,
          };
        }
      }
      const rowIdsRes = validateManifestIdList(
        bObj.promotedRowIds,
        'promotedRowIds',
        STAGING_LIMITS.maxRowsPerCollection,
      );
      if (!rowIdsRes.ok) return rowIdsRes;
      const seenBatchPromotedRowIds = new Set<string>();
      for (const rid of rowIdsRes.data) {
        if (seenBatchPromotedRowIds.has(rid)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" contains duplicate promotedRowId "${rid}".`,
          };
        }
        if (!seenRowIds.has(rid)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" references unknown promotedRowId "${rid}".`,
          };
        }
        seenBatchPromotedRowIds.add(rid);
      }
      if (expectedOps) {
        for (const spec of expectedOps) {
          if (spec.rowId !== undefined && (!seenRowIds.has(spec.rowId) || !seenBatchPromotedRowIds.has(spec.rowId))) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" expectedOps references unknown or out-of-list rowId "${spec.rowId}".`,
            };
          }
        }
      }
      const createdIdsRes = validateManifestIdList(bObj.createdConceptIds, 'createdConceptIds', 250);
      if (!createdIdsRes.ok) return createdIdsRes;
      const updatedIdsRes = validateManifestIdList(bObj.updatedConceptIds, 'updatedConceptIds', 250);
      if (!updatedIdsRes.ok) return updatedIdsRes;

      const parsedRowOutcomes: StagingPendingPromotionRowOutcomeSpec[] = [];
      const seenOutcomeRowIds = new Set<string>();
      for (const rawRo of bObj.rowOutcomes) {
        if (!rawRo || typeof rawRo !== 'object' || Array.isArray(rawRo)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: 'pendingPromotionManifest rowOutcome must be an object.',
          };
        }
        const roObj = rawRo as Record<string, unknown>;
        if (
          !isNonEmptyString(roObj.rowId, 160) ||
          (roObj.status !== 'promoted-new' && roObj.status !== 'promoted-enriched') ||
          !isNonEmptyString(roObj.conceptId, 160)
        ) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: 'pendingPromotionManifest rowOutcome has invalid rowId, status, or conceptId.',
          };
        }
        if (seenOutcomeRowIds.has(roObj.rowId)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" contains duplicate rowOutcome for "${roObj.rowId}".`,
          };
        }
        if (!seenRowIds.has(roObj.rowId) || !seenBatchPromotedRowIds.has(roObj.rowId)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" rowOutcome "${roObj.rowId}" is foreign or outside promotedRowIds.`,
          };
        }
        seenOutcomeRowIds.add(roObj.rowId);
        parsedRowOutcomes.push({
          rowId: roObj.rowId,
          status: roObj.status,
          conceptId: roObj.conceptId,
        });
      }
      if (parsedRowOutcomes.length !== seenBatchPromotedRowIds.size) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `pendingPromotionManifest batch "${bObj.batchId}" rowOutcomes count must match promotedRowIds.`,
        };
      }

      parsedBatches.push({
        batchId: bObj.batchId,
        batchIndex: bObj.batchIndex,
        batchPayloadDigest: bObj.batchPayloadDigest,
        ...(bObj.expectedAppliedRevision !== undefined
          ? { expectedAppliedRevision: bObj.expectedAppliedRevision as number }
          : {}),
        opIds: opIdsRes.data,
        ...(expectedOps ? { expectedOps } : {}),
        promotedRowIds: rowIdsRes.data,
        createdConceptIds: createdIdsRes.data,
        updatedConceptIds: updatedIdsRes.data,
        rowOutcomes: parsedRowOutcomes,
      });
    }

    pendingPromotionManifest = {
      ...(mObj.schemaVersion === 2 ? { schemaVersion: 2 as const } : {}),
      promotionRunId: mObj.promotionRunId,
      planDigest: mObj.planDigest,
      collectionGeneration: mObj.collectionGeneration,
      libraryGeneration: mObj.libraryGeneration,
      createdAtIso: mObj.createdAtIso,
      batches: parsedBatches,
    };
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
      createdAtIso: obj.createdAtIso,
      updatedAtIso: obj.updatedAtIso,
      sources,
      rows,
      ...(promotionReceipts ? { promotionReceipts } : {}),
      ...(pendingPromotionManifest ? { pendingPromotionManifest } : {}),
    },
  };
}

export async function verifyCollectionIntegrityAsync(
  raw: unknown,
): Promise<StagingStoreResult<StagingCollectionRecord>> {
  const structural = validateAndBuildAllowlistedCollection(raw);
  if (!structural.ok) return structural;
  const expectedDigest = await computeStagingCollectionContentDigest(structural.data);
  if (expectedDigest !== structural.data.contentDigest) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Collection "${structural.data.name}" contentDigest verification failed (stored record corrupted or tampered).`,
    };
  }
  return structural;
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
  const seenIds = new Set<string>();
  for (const col of params.collections) {
    const v = await verifyCollectionIntegrityAsync(col);
    if (!v.ok) return v;
    if (seenIds.has(v.data.collectionId)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be exported.`,
      };
    }
    seenIds.add(v.data.collectionId);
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
 * Enforces format version, SHA-256 integrity digest (integrity only, NOT real-data provenance),
 * per-collection contentDigest verification, unique collectionIds, fail-closed synthetic
 * source admission while Gate G4 is NOT READY, non-truncation, and quotas.
 */
export async function parseAndValidateStagingRecoveryBundle(
  rawJson: string,
  options?: {
    readonly allowSyntheticQualificationSources?: boolean;
  },
): Promise<
  StagingStoreResult<
    StagingCollectionExportEnvelopeV1 & {
      readonly envelopeIntegrityVerifiedOnly: true;
      readonly syntheticSourceNames: readonly string[];
    }
  >
> {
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
    !isValidUtcIsoTimestamp(obj.exportedAtIso) ||
    !isSha256Hex(obj.digest) ||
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

  const trustedSyntheticSet = getTrustedSyntheticRawSha256Set();
  const allowCustomSynthetic =
    Boolean(options?.allowSyntheticQualificationSources) || GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED;
  const validatedCols: StagingCollectionRecord[] = [];
  const seenCollectionIds = new Set<string>();
  const syntheticSourceNames: string[] = [];

  for (const col of obj.collections) {
    const verifiedCol = await verifyCollectionIntegrityAsync(col);
    if (!verifiedCol.ok) return verifiedCol;
    const c = verifiedCol.data;
    if (seenCollectionIds.has(c.collectionId)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Staging recovery bundle contains duplicate collectionId "${c.collectionId}".`,
      };
    }
    seenCollectionIds.add(c.collectionId);

    // Fail-closed source trust check: JSON SHA-256 proves post-export integrity ONLY,
    // never real-data authorization while Gate G4 is NOT READY.
    for (const src of c.sources) {
      syntheticSourceNames.push(src.sourceName);
      if (src.intakeMode === 'sha256-allowlisted-fixture') {
        const matchedFixture = src.approvedFixtureId
          ? APPROVED_FIXTURES_BY_ID.get(src.approvedFixtureId)
          : undefined;
        if (!matchedFixture || matchedFixture.rawByteSha256 !== src.rawByteSha256) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `Staging recovery rejected: source "${src.sourceName}" claims an allowlisted fixture whose SHA-256 or fixture ID is not in the approved WP03 allowlist.`,
          };
        }
      } else if (!allowCustomSynthetic && !trustedSyntheticSet.has(src.rawByteSha256)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Staging recovery rejected: source "${src.sourceName}" (${src.rawByteSha256.slice(0, 12)}…) is not an approved synthetic fixture or verified qualification dataset while GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED is false.`,
        };
      }
    }

    validatedCols.push(c);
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
      envelopeIntegrityVerifiedOnly: true,
      syntheticSourceNames,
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
  readonly promotionReceipts?: readonly StagingPromotionBatchReceipt[];
  readonly pendingPromotionManifest?: StagingPendingPromotionManifest;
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
  private readonly lockKey: string;
  private readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private readonly listeners = new Set<StagingStoreSyncListener>();

  constructor(dbName: string = STAGING_DB_NAME) {
    this.db = new TermForgeStagingDexie(dbName);
    this.lockKey = buildStagingGlobalLockKey(dbName);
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

  public async withCoordinationLock<T>(fn: () => Promise<T>): Promise<T> {
    return await withStagingCoordinationLock(this.lockKey, fn);
  }

  private async runUnderLock<T>(
    coordinationLockHeld: boolean | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (coordinationLockHeld) return await fn();
    return await withStagingCoordinationLock(this.lockKey, fn);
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
      const { meta, rawHeaders, rawRowRecords } = await this.db.transaction(
        'r',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async () => {
          const metaRow = await this.db.meta.get('staging-store-meta');
          const resolvedMeta: StagingStoreMeta =
            metaRow &&
            metaRow.schemaVersion === STAGING_SCHEMA_VERSION &&
            VALID_MODES.has(metaRow.persistenceMode) &&
            typeof metaRow.storeEpoch === 'number' &&
            Number.isInteger(metaRow.storeEpoch) &&
            metaRow.storeEpoch >= 0
              ? metaRow
              : defaultMeta();

          if (resolvedMeta.persistenceMode === 'ram-only') {
            return {
              meta: resolvedMeta,
              rawHeaders: [] as StoredCollectionHeaderRow[],
              rawRowRecords: [] as StoredStagedRowRecord[],
            };
          }

          const headers = await this.db.collections.toArray();
          const rowRecords = await this.db.rows.toArray();
          return {
            meta: resolvedMeta,
            rawHeaders: headers,
            rawRowRecords: rowRecords,
          };
        },
      );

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

      const headerIds = new Set<string>();
      for (const h of rawHeaders) {
        if (h && typeof h === 'object' && isNonEmptyString(h.collectionId, 160)) {
          headerIds.add(h.collectionId);
        }
      }

      const rowsByCollection = new Map<string, StagedCollectionRow[]>();
      const corruptedRowSnapshots = new Map<
        string,
        { readonly collectionId: string | null; readonly rowId: string | null }
      >();

      for (const rec of rawRowRecords) {
        if (
          !rec ||
          typeof rec !== 'object' ||
          typeof rec.storageRowKey !== 'string' ||
          typeof rec.collectionId !== 'string' ||
          findForbiddenStagingKeyRecursive(rec) !== null ||
          !headerIds.has(rec.collectionId)
        ) {
          discardedCorruptedCount += 1;
          if (rec && typeof rec.storageRowKey === 'string') {
            corruptedRowSnapshots.set(rec.storageRowKey, {
              collectionId: typeof rec.collectionId === 'string' ? rec.collectionId : null,
              rowId:
                rec.row && typeof rec.row === 'object' && typeof rec.row.rowId === 'string'
                  ? rec.row.rowId
                  : null,
            });
          }
          continue;
        }
        const validated = validateAndBuildAllowlistedRow(rec.row, rec.collectionId);
        if (
          !validated.ok ||
          rec.storageRowKey !== `${rec.collectionId}::${validated.data.rowId}` ||
          rec.sourceId !== validated.data.sourceId ||
          rec.rowNumber !== validated.data.rowNumber
        ) {
          discardedCorruptedCount += 1;
          corruptedRowSnapshots.set(rec.storageRowKey, {
            collectionId: rec.collectionId,
            rowId: validated.ok ? validated.data.rowId : null,
          });
          continue;
        }
        const list = rowsByCollection.get(rec.collectionId) ?? [];
        list.push(validated.data);
        rowsByCollection.set(rec.collectionId, list);
      }

      const validCollections: StagingCollectionRecord[] = [];
      const corruptedHeaderSnapshots = new Map<
        string,
        { readonly collectionRevision: unknown; readonly contentDigest: unknown }
      >();

      for (const header of rawHeaders) {
        if (!header || typeof header !== 'object' || findForbiddenStagingKeyRecursive(header) !== null) {
          discardedCorruptedCount += 1;
          if (header && isNonEmptyString(header.collectionId, 160)) {
            corruptedHeaderSnapshots.set(header.collectionId, {
              collectionRevision: header.collectionRevision,
              contentDigest: header.contentDigest,
            });
          }
          continue;
        }
        const colRows = (rowsByCollection.get(header.collectionId) ?? []).sort((a, b) => {
          if (a.sourceId !== b.sourceId) return a.sourceId < b.sourceId ? -1 : 1;
          return a.rowNumber - b.rowNumber;
        });
        if (
          typeof header.rowCount !== 'number' ||
          !Number.isInteger(header.rowCount) ||
          header.rowCount !== colRows.length
        ) {
          discardedCorruptedCount += 1;
          corruptedHeaderSnapshots.set(header.collectionId, {
            collectionRevision: header.collectionRevision,
            contentDigest: header.contentDigest,
          });
          continue;
        }
        const assembled = await verifyCollectionIntegrityAsync({
          collectionId: header.collectionId,
          name: header.name,
          description: header.description,
          collectionGeneration: header.collectionGeneration,
          collectionRevision: header.collectionRevision,
          contentDigest: header.contentDigest,
          createdAtIso: header.createdAtIso,
          updatedAtIso: header.updatedAtIso,
          sources: header.sources,
          ...(header.promotionReceipts ? { promotionReceipts: header.promotionReceipts } : {}),
          ...(header.pendingPromotionManifest
            ? { pendingPromotionManifest: header.pendingPromotionManifest }
            : {}),
          rows: colRows,
        });
        if (!assembled.ok) {
          discardedCorruptedCount += 1;
          corruptedHeaderSnapshots.set(header.collectionId, {
            collectionRevision: header.collectionRevision,
            contentDigest: header.contentDigest,
          });
          continue;
        }
        validCollections.push(assembled.data);
      }

      // Epoch- and revision-guarded fail-closed corruption purge (never deletes concurrent valid writes)
      if (corruptedRowSnapshots.size > 0 || corruptedHeaderSnapshots.size > 0) {
        await this.db.transaction(
          'rw',
          this.db.meta,
          this.db.collections,
          this.db.rows,
          async () => {
            const currentMeta = await this.ensureMetaInTx();
            if (
              currentMeta.storeEpoch !== meta.storeEpoch ||
              currentMeta.persistenceMode !== 'saved-local-collections'
            ) {
              return;
            }
            for (const [storageRowKey] of corruptedRowSnapshots.entries()) {
              const currentRow = await this.db.rows.get(storageRowKey);
              if (!currentRow) continue;
              const currentHeader =
                typeof currentRow.collectionId === 'string'
                  ? await this.db.collections.get(currentRow.collectionId)
                  : undefined;
              const isOrphan = !currentHeader;
              const rowValid = validateAndBuildAllowlistedRow(
                currentRow.row,
                currentRow.collectionId,
              );
              const keyMatches =
                rowValid.ok &&
                currentRow.storageRowKey === `${currentRow.collectionId}::${rowValid.data.rowId}` &&
                currentRow.sourceId === rowValid.data.sourceId &&
                currentRow.rowNumber === rowValid.data.rowNumber;
              if (
                isOrphan ||
                findForbiddenStagingKeyRecursive(currentRow) !== null ||
                !rowValid.ok ||
                !keyMatches
              ) {
                await this.db.rows.delete(storageRowKey);
              }
            }
            for (const [cid, snap] of corruptedHeaderSnapshots.entries()) {
              const currentHeader = await this.db.collections.get(cid);
              if (!currentHeader) continue;
              if (
                currentHeader.collectionRevision === snap.collectionRevision &&
                currentHeader.contentDigest === snap.contentDigest
              ) {
                await this.db.collections.delete(cid);
                await this.db.rows.where('collectionId').equals(cid).delete();
              }
            }
          },
        );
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
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<StagingStoreMeta>> {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
    if (!VALID_MODES.has(params.mode)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported staging persistence mode "${String(params.mode)}".`,
      };
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<StagingStoreResult<StagingStoreMeta>> => {
          const current = await this.ensureMetaInTx();
          if (
            params.expectedStoreEpoch !== undefined &&
            current.storeEpoch !== params.expectedStoreEpoch
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${current.storeEpoch}). Reload latest staging state before switching persistence mode.`,
            };
          }
          if (
            params.expectedPersistenceMode !== undefined &&
            current.persistenceMode !== params.expectedPersistenceMode
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging persistence mode changed concurrently (expected ${params.expectedPersistenceMode}, current ${current.persistenceMode}).`,
            };
          }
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
          return { ok: true, data: updated };
        },
      );
      if (outcome.ok) {
        this.emitSync({
          kind: 'mode-changed',
          persistenceMode: outcome.data.persistenceMode,
          storeEpoch: outcome.data.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to update staging persistence mode.',
      };
    }
    });
  }

  async enableSavedModeWithCollections(params: {
    readonly collections: readonly StagingCollectionRecord[];
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly meta: StagingStoreMeta;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const raw of params.collections) {
      const v = await verifyCollectionIntegrityAsync(raw);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be persisted.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }

    const quotaCheck = verifyAggregateStagingQuotas(validated);
    if (!quotaCheck.ok) return quotaCheck;

    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<
          StagingStoreResult<{
            readonly meta: StagingStoreMeta;
            readonly usage: StagingStoreUsageStats;
          }>
        > => {
          const current = await this.ensureMetaInTx();
          if (
            params.expectedStoreEpoch !== undefined &&
            current.storeEpoch !== params.expectedStoreEpoch
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${current.storeEpoch}). Reload latest staging state before enabling saved mode.`,
            };
          }
          if (
            params.expectedPersistenceMode !== undefined &&
            current.persistenceMode !== params.expectedPersistenceMode
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging persistence mode changed concurrently (expected ${params.expectedPersistenceMode}, current ${current.persistenceMode}).`,
            };
          }
          await this.db.collections.clear();
          await this.db.rows.clear();

          for (const col of validated) {
            await this.db.collections.put({
              collectionId: col.collectionId,
              name: col.name,
              description: col.description,
              collectionGeneration: col.collectionGeneration,
              collectionRevision: col.collectionRevision,
              contentDigest: col.contentDigest,
              createdAtIso: col.createdAtIso,
              updatedAtIso: col.updatedAtIso,
              sources: col.sources,
              ...(col.promotionReceipts ? { promotionReceipts: col.promotionReceipts } : {}),
              ...(col.pendingPromotionManifest
                ? { pendingPromotionManifest: col.pendingPromotionManifest }
                : {}),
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

          const updated: StagingStoreMeta = {
            key: 'staging-store-meta',
            schemaVersion: STAGING_SCHEMA_VERSION,
            persistenceMode: 'saved-local-collections',
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await this.db.meta.put(updated);
          return { ok: true, data: { meta: updated, usage: quotaCheck.data } };
        },
      );
      if (outcome.ok) {
        this.emitSync({
          kind: 'mode-changed',
          persistenceMode: outcome.data.meta.persistenceMode,
          storeEpoch: outcome.data.meta.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Unable to atomically persist local saved staging collections.',
      };
    }
    });
  }

  async saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly expectedCollectionGeneration?: string;
    readonly writeMode?: StagingSaveWriteMode;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
    const validated = await verifyCollectionIntegrityAsync(params.collection);
    if (!validated.ok) return validated;
    const col = validated.data;

    const resolvedWriteMode: StagingSaveWriteMode =
      params.writeMode ??
      (params.expectedCollectionRevision === null ? 'create-only' : 'update-existing');

    if (resolvedWriteMode === 'update-existing' && params.expectedCollectionRevision === null) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Updating an existing staging collection requires expectedCollectionRevision.',
      };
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
          if (resolvedWriteMode === 'create-only') {
            if (existingHeader) {
              return {
                ok: false,
                errorCode: 'REVISION_CONFLICT',
                errorMessage: `Collection "${col.name}" (${col.collectionId}) already exists (rev ${existingHeader.collectionRevision}); create-only write cannot overwrite an existing collection.`,
              };
            }
          } else {
            if (!existingHeader) {
              return {
                ok: false,
                errorCode: 'NOT_FOUND',
                errorMessage: `Collection "${col.name}" (${col.collectionId}) no longer exists in storage (it was deleted concurrently) and cannot be resurrected.`,
              };
            }
            const expectedGen = params.expectedCollectionGeneration ?? col.collectionGeneration;
            if (existingHeader.collectionGeneration !== expectedGen) {
              return {
                ok: false,
                errorCode: 'REVISION_CONFLICT',
                errorMessage: `Collection "${col.name}" generation mismatch (expected ${expectedGen}, stored ${existingHeader.collectionGeneration}).`,
              };
            }
            if (existingHeader.collectionRevision !== params.expectedCollectionRevision) {
              return {
                ok: false,
                errorCode: 'REVISION_CONFLICT',
                errorMessage: `Collection "${col.name}" was modified concurrently (expected rev ${params.expectedCollectionRevision}, stored rev ${existingHeader.collectionRevision}).`,
              };
            }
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
              ...(h.promotionReceipts ? { promotionReceipts: h.promotionReceipts } : {}),
              ...(h.pendingPromotionManifest
                ? { pendingPromotionManifest: h.pendingPromotionManifest }
                : {}),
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
            ...(col.promotionReceipts ? { promotionReceipts: col.promotionReceipts } : {}),
            ...(col.pendingPromotionManifest
              ? { pendingPromotionManifest: col.pendingPromotionManifest }
              : {}),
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
    });
  }

  async deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>> {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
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
    });
  }

  async clearAll(
    nowIso?: string,
    options?: { readonly coordinationLockHeld?: boolean },
  ): Promise<StagingStoreResult<StagingStoreMeta>> {
    return await this.runUnderLock(options?.coordinationLockHeld, async () => {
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
    });
  }

  async restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    if (params.mode !== 'merge-by-id' && params.mode !== 'replace-all') {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported recovery mode "${String(params.mode)}".`,
      };
    }
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const c of params.collections) {
      const v = await verifyCollectionIntegrityAsync(c);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be restored.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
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
                  collectionId: h.collectionId,
                  name: h.name,
                  description: h.description,
                  collectionGeneration: h.collectionGeneration,
                  collectionRevision: h.collectionRevision,
                  contentDigest: h.contentDigest,
                  createdAtIso: h.createdAtIso,
                  updatedAtIso: h.updatedAtIso,
                  sources: h.sources,
                  ...(h.promotionReceipts ? { promotionReceipts: h.promotionReceipts } : {}),
                  ...(h.pendingPromotionManifest
                    ? { pendingPromotionManifest: h.pendingPromotionManifest }
                    : {}),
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
                ...(col.promotionReceipts ? { promotionReceipts: col.promotionReceipts } : {}),
                ...(col.pendingPromotionManifest
                  ? { pendingPromotionManifest: col.pendingPromotionManifest }
                  : {}),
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
    });
  }
}

/**
 * Deterministic in-memory adapter for unit tests (mirrors DexieStagingCollectionsStore semantics,
 * including epoch CAS, revision/generation CAS, create-only vs update-existing, non-truncation,
 * quota rejection, async contentDigest verification, corruption purge, and sync).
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
      const v = await verifyCollectionIntegrityAsync(raw);
      if (!v.ok || v.data.collectionId !== key) {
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
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<StagingStoreMeta>> {
    if (!VALID_MODES.has(params.mode)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported mode "${String(params.mode)}".`,
      };
    }
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      if (
        params.expectedStoreEpoch !== undefined &&
        this.meta.storeEpoch !== params.expectedStoreEpoch
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
        };
      }
      if (
        params.expectedPersistenceMode !== undefined &&
        this.meta.persistenceMode !== params.expectedPersistenceMode
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected persistence mode ${params.expectedPersistenceMode}, found ${this.meta.persistenceMode}.`,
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
    });
  }

  private readonly lockKey = buildStagingGlobalLockKey(`in-memory-${Math.random().toString(36).slice(2, 10)}`);

  withCoordinationLock<T>(fn: () => Promise<T>): Promise<T> {
    return withStagingCoordinationLock(this.lockKey, fn);
  }

  private async runUnderLock<T>(
    coordinationLockHeld: boolean | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (coordinationLockHeld) return await fn();
    return await withStagingCoordinationLock(this.lockKey, fn);
  }

  async enableSavedModeWithCollections(params: {
    readonly collections: readonly StagingCollectionRecord[];
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly meta: StagingStoreMeta;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const raw of params.collections) {
      const v = await verifyCollectionIntegrityAsync(raw);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be persisted.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }

    const quota = verifyAggregateStagingQuotas(validated);
    if (!quota.ok) return quota;

    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      if (
        params.expectedStoreEpoch !== undefined &&
        this.meta.storeEpoch !== params.expectedStoreEpoch
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
        };
      }
      if (
        params.expectedPersistenceMode !== undefined &&
        this.meta.persistenceMode !== params.expectedPersistenceMode
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected persistence mode ${params.expectedPersistenceMode}, found ${this.meta.persistenceMode}.`,
        };
      }

      this.storedCollections.clear();
      for (const col of validated) {
        this.storedCollections.set(col.collectionId, col);
      }
      this.meta = {
        key: 'staging-store-meta',
        schemaVersion: STAGING_SCHEMA_VERSION,
        persistenceMode: 'saved-local-collections',
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: params.nowIso ?? new Date().toISOString(),
      };
      this.broadcast({
        kind: 'mode-changed',
        persistenceMode: this.meta.persistenceMode,
        storeEpoch: this.meta.storeEpoch,
      });
      return { ok: true, data: { meta: this.meta, usage: quota.data } };
    });
  }

  async saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly expectedCollectionGeneration?: string;
    readonly writeMode?: StagingSaveWriteMode;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    const validated = await verifyCollectionIntegrityAsync(params.collection);
    if (!validated.ok) return validated;
    const col = validated.data;

    const resolvedWriteMode: StagingSaveWriteMode =
      params.writeMode ??
      (params.expectedCollectionRevision === null ? 'create-only' : 'update-existing');

    if (resolvedWriteMode === 'update-existing' && params.expectedCollectionRevision === null) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Updating an existing staging collection requires expectedCollectionRevision.',
      };
    }

    return await this.runUnderLock(params.coordinationLockHeld, async () => {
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

      if (resolvedWriteMode === 'create-only') {
        if (existing) {
          return {
            ok: false,
            errorCode: 'REVISION_CONFLICT',
            errorMessage: `Collection "${col.name}" (${col.collectionId}) already exists (rev ${existing.collectionRevision}).`,
          };
        }
      } else {
        if (!existing) {
          return {
            ok: false,
            errorCode: 'NOT_FOUND',
            errorMessage: `Collection "${col.name}" (${col.collectionId}) no longer exists in storage and cannot be resurrected.`,
          };
        }
        const expectedGen = params.expectedCollectionGeneration ?? col.collectionGeneration;
        if (existing.collectionGeneration !== expectedGen) {
          return {
            ok: false,
            errorCode: 'REVISION_CONFLICT',
            errorMessage: `Collection "${col.name}" generation mismatch (expected ${expectedGen}, found ${existing.collectionGeneration}).`,
          };
        }
        if (existing.collectionRevision !== params.expectedCollectionRevision) {
          return {
            ok: false,
            errorCode: 'REVISION_CONFLICT',
            errorMessage: `Expected collection revision ${params.expectedCollectionRevision}, found ${existing.collectionRevision}.`,
          };
        }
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

      const updatedCol: StagingCollectionRecord = {
        ...col,
        updatedAtIso: params.nowIso ?? col.updatedAtIso,
      };
      this.storedCollections.set(col.collectionId, updatedCol);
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
    });
  }

  async deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>> {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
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
    });
  }

  async clearAll(
    nowIso?: string,
    options?: { readonly coordinationLockHeld?: boolean },
  ): Promise<StagingStoreResult<StagingStoreMeta>> {
    return await this.runUnderLock(options?.coordinationLockHeld, async () => {
      this.storedCollections.clear();
      this.meta = {
        ...this.meta,
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: nowIso ?? new Date().toISOString(),
      };
      this.broadcast({ kind: 'cleared-all', storeEpoch: this.meta.storeEpoch });
      return { ok: true, data: this.meta };
    });
  }

  async restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    if (params.mode !== 'merge-by-id' && params.mode !== 'replace-all') {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported recovery mode "${String(params.mode)}".`,
      };
    }
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const c of params.collections) {
      const v = await verifyCollectionIntegrityAsync(c);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be restored.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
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
    });
  }
}

let browserStagingStoreSingleton: DexieStagingCollectionsStore | null = null;

export function getBrowserStagingCollectionsStore(): DexieStagingCollectionsStore {
  if (!browserStagingStoreSingleton) {
    browserStagingStoreSingleton = new DexieStagingCollectionsStore(STAGING_DB_NAME);
  }
  return browserStagingStoreSingleton;
}
