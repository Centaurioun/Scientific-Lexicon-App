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
  sha256Utf8Sync,
  STAGING_COLLECTION_MAPPING_VERSION,
  STAGING_LIMITS,
  type StagedCollectionRow,
  type StagedReconciliationDecision,
  type StagedReconciliationDecisionKind,
  type StagingCollectionColumnMapping,
  type StagingCollectionRecord,
  type StagingExpectedCanonicalOpSpec,
  type StagingFieldValues,
  type StagingPendingPromotionBatchSpec,
  type StagingPendingPromotionManifest,
  type StagingPendingPromotionRowOutcomeSpec,
  type StagingPersistenceMode,
  type StagingPromotionBatchReceipt,
  type StagingPromotionFieldAttributionEntry,
  type StagingPromotionFieldOrigin,
  type StagingRowPromotionStatus,
  type StagingSourceReceipt,
  type StagingStoreErrorCode,
} from '@/domain/staging-collections';
import type { ReviewFieldKind } from '@/domain/shared-terminology-review';
import type { StagingRowIssue } from '@/domain/staging-mapping';
import type { StagingStoreResult } from './staging-collections-store-result';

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

export const VALID_MODES = new Set<StagingPersistenceMode>(['ram-only', 'saved-local-collections']);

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

export function isValidUtcIsoTimestamp(v: unknown): v is string {
  return typeof v === 'string' && UTC_ISO_REGEX.test(v) && !Number.isNaN(Date.parse(v));
}

export function isNonEmptyString(v: unknown, maxLen: number): v is string {
  return (
    typeof v === 'string' &&
    v.length > 0 &&
    v.length <= maxLen &&
    v.trim() === v &&
    !/[\u0000-\u001F\u007F]/.test(v)
  );
}

export function isSha256Hex(v: unknown): v is string {
  return typeof v === 'string' && SHA256_HEX_REGEX.test(v);
}

let cachedTrustedSyntheticRawSha256Set: ReadonlySet<string> | null = null;
export function getTrustedSyntheticRawSha256Set(): ReadonlySet<string> {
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

export const APPROVED_FIXTURES_BY_ID = new Map(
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

function validateAllowlistedIdList(
  prefix: 'Promotion receipt' | 'pendingPromotionManifest',
  val: unknown,
  label: string,
  maxItems: number,
): StagingStoreResult<string[]> {
  if (!Array.isArray(val) || val.length > maxItems) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `${prefix} ${label} must be a bounded array.`,
    };
  }
  const list: string[] = [];
  for (const item of val) {
    if (!isNonEmptyString(item, 200)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `${prefix} ${label} contains an invalid ID.`,
      };
    }
    list.push(item);
  }
  return { ok: true, data: list };
}

function validateExpectedOpsList(
  rawList: unknown,
  contextLabel: string,
): StagingStoreResult<StagingExpectedCanonicalOpSpec[]> {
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
}

function validateCollectionSourcesAllowlist(
  rawSources: unknown,
  collectionId: string,
): StagingStoreResult<{
  readonly sources: StagingSourceReceipt[];
  readonly sourcesById: ReadonlyMap<string, StagingSourceReceipt>;
}> {
  const obj = { sources: rawSources, collectionId };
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
  return { ok: true, data: { sources, sourcesById } };
}

function validateCollectionRowsAllowlist(params: {
  readonly rawRows: unknown;
  readonly collectionId: string;
  readonly collectionName: string;
  readonly sources: readonly StagingSourceReceipt[];
  readonly sourcesById: ReadonlyMap<string, StagingSourceReceipt>;
}): StagingStoreResult<{
  readonly rows: StagedCollectionRow[];
  readonly seenRowIds: ReadonlySet<string>;
}> {
  const { sources, sourcesById } = params;
  const obj = {
    rows: params.rawRows,
    collectionId: params.collectionId,
    name: params.collectionName,
  };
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
  return { ok: true, data: { rows, seenRowIds } };
}

function validatePromotionReceiptsAllowlist(
  rawReceipts: unknown,
): StagingStoreResult<StagingPromotionBatchReceipt[] | undefined> {
  if (rawReceipts === undefined) {
    return { ok: true, data: undefined };
  }
  const obj = { promotionReceipts: rawReceipts };
  if (!Array.isArray(obj.promotionReceipts) || obj.promotionReceipts.length > 200) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'promotionReceipts must be a bounded array of at most 200 receipts.',
    };
  }
  let promotionReceipts: StagingPromotionBatchReceipt[] | undefined;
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
      const opIdsRes = validateAllowlistedIdList('Promotion receipt', rObj.opIds, 'opIds', 250);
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
      const rowIdsRes = validateAllowlistedIdList('Promotion receipt', rObj.promotedRowIds, 'promotedRowIds', STAGING_LIMITS.maxRowsPerCollection);
      if (!rowIdsRes.ok) return rowIdsRes;
      if (new Set(rowIdsRes.data).size !== rowIdsRes.data.length) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Promotion receipt "${rObj.batchId}" contains duplicate promotedRowIds.`,
        };
      }
      const createdIdsRes = validateAllowlistedIdList('Promotion receipt', rObj.createdConceptIds, 'createdConceptIds', 250);
      if (!createdIdsRes.ok) return createdIdsRes;
      const updatedIdsRes = validateAllowlistedIdList('Promotion receipt', rObj.updatedConceptIds, 'updatedConceptIds', 250);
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
      if (
        rObj.nonCanonicalReceipt !== undefined &&
        rObj.nonCanonicalReceipt !== true
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'nonCanonicalReceipt must be true when present.',
        };
      }
      if (
        rObj.receiptPersistenceScope !== undefined &&
        rObj.receiptPersistenceScope !== 'persisted-staging-noncanonical'
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'receiptPersistenceScope must be "persisted-staging-noncanonical" when present.',
        };
      }
      if (
        rObj.fieldAttributionStatus !== undefined &&
        rObj.fieldAttributionStatus !== 'recorded' &&
        rObj.fieldAttributionStatus !== 'unavailable-after-recovery'
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage:
            'fieldAttributionStatus must be "recorded" or "unavailable-after-recovery" when present.',
        };
      }
      if (
        rObj.fieldAttributionStatus === 'unavailable-after-recovery' &&
        rObj.fieldAttributions !== undefined
      ) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage:
            'Promotion receipt with fieldAttributionStatus "unavailable-after-recovery" must not carry inferred fieldAttributions.',
        };
      }
      const allowedOpIds = new Set(opIdsRes.data);
      let fieldAttributions: StagingPromotionFieldAttributionEntry[] | undefined;
      if (rObj.fieldAttributions !== undefined) {
        if (!Array.isArray(rObj.fieldAttributions) || rObj.fieldAttributions.length > 1250) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: 'Promotion receipt fieldAttributions must be a bounded array of at most 1250 entries.',
          };
        }
        const parsedAttributions: StagingPromotionFieldAttributionEntry[] = [];
        for (const rawAttr of rObj.fieldAttributions) {
          if (!rawAttr || typeof rawAttr !== 'object' || Array.isArray(rawAttr)) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage: 'Promotion receipt fieldAttributions entry must be an object.',
            };
          }
          const aObj = rawAttr as Record<string, unknown>;
          const fieldOrigin = aObj.fieldOrigin;
          if (
            !isNonEmptyString(aObj.rowId, 160) ||
            !isNonEmptyString(aObj.targetConceptId, 160) ||
            typeof aObj.fieldKind !== 'string' ||
            !VALID_FIELD_KINDS.has(aObj.fieldKind as ReviewFieldKind) ||
            (fieldOrigin !== 'raw-import' &&
              fieldOrigin !== 'staging-ai-accepted' &&
              fieldOrigin !== 'human-edited')
          ) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage: 'Promotion receipt fieldAttributions entry has invalid rowId, targetConceptId, fieldKind, or fieldOrigin.',
            };
          }
          if (aObj.opId !== undefined) {
            if (!isNonEmptyString(aObj.opId, 160) || !allowedOpIds.has(aObj.opId)) {
              return {
                ok: false,
                errorCode: 'VALIDATION_ERROR',
                errorMessage:
                  'Promotion receipt fieldAttributions opId must match a committed opId in receipt.opIds.',
              };
            }
          }
          if (
            aObj.attributionKind !== undefined &&
            aObj.attributionKind !== 'staging-ai-accepted' &&
            aObj.attributionKind !== 'staging-ai-edited'
          ) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage:
                'Promotion receipt fieldAttributions attributionKind must be "staging-ai-accepted" or "staging-ai-edited" when present.',
            };
          }
          if (
            (fieldOrigin === 'raw-import' && aObj.attributionKind !== undefined) ||
            (fieldOrigin === 'staging-ai-accepted' && aObj.attributionKind === 'staging-ai-edited') ||
            (fieldOrigin === 'human-edited' && aObj.attributionKind === 'staging-ai-accepted')
          ) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage:
                'Promotion receipt fieldAttributions attributionKind is inconsistent with fieldOrigin.',
            };
          }
          if (aObj.providerId !== undefined && !isNonEmptyString(aObj.providerId, 80)) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage: 'Promotion receipt fieldAttributions providerId must be a bounded non-empty string.',
            };
          }
          if (aObj.modelId !== undefined && !isNonEmptyString(aObj.modelId, 160)) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage: 'Promotion receipt fieldAttributions modelId must be a bounded non-empty string.',
            };
          }
          if (aObj.proposalId !== undefined && !isNonEmptyString(aObj.proposalId, 200)) {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage: 'Promotion receipt fieldAttributions proposalId must be a bounded non-empty string.',
            };
          }
          parsedAttributions.push({
            rowId: aObj.rowId,
            targetConceptId: aObj.targetConceptId,
            fieldKind: aObj.fieldKind as ReviewFieldKind,
            fieldOrigin: fieldOrigin as StagingPromotionFieldOrigin,
            ...(aObj.opId !== undefined ? { opId: aObj.opId } : {}),
            ...(aObj.attributionKind !== undefined
              ? {
                  attributionKind: aObj.attributionKind as
                    | 'staging-ai-accepted'
                    | 'staging-ai-edited',
                }
              : {}),
            ...(aObj.providerId !== undefined ? { providerId: aObj.providerId } : {}),
            ...(aObj.modelId !== undefined ? { modelId: aObj.modelId } : {}),
            ...(aObj.proposalId !== undefined ? { proposalId: aObj.proposalId } : {}),
          });
        }
        if (parsedAttributions.length > 0) {
          fieldAttributions = parsedAttributions;
        }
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
        ...(rObj.nonCanonicalReceipt === true
          ? { nonCanonicalReceipt: true }
          : {}),
        ...(rObj.receiptPersistenceScope === 'persisted-staging-noncanonical'
          ? { receiptPersistenceScope: 'persisted-staging-noncanonical' }
          : {}),
        ...(rObj.fieldAttributionStatus !== undefined
          ? {
              fieldAttributionStatus: rObj.fieldAttributionStatus as
                | 'recorded'
                | 'unavailable-after-recovery',
            }
          : {}),
        ...(fieldAttributions ? { fieldAttributions } : {}),
      });
    }
    if (parsedReceipts.length > 0) {
      promotionReceipts = parsedReceipts;
    }
  return { ok: true, data: promotionReceipts };
}

function validatePendingPromotionManifestAllowlist(
  rawManifest: unknown,
  seenRowIds: ReadonlySet<string>,
): StagingStoreResult<StagingPendingPromotionManifest | undefined> {
  if (rawManifest === undefined) {
    return { ok: true, data: undefined };
  }
  const obj = { pendingPromotionManifest: rawManifest };
  let pendingPromotionManifest: StagingPendingPromotionManifest | undefined;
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
      const opIdsRes = validateAllowlistedIdList('pendingPromotionManifest', bObj.opIds, 'opIds', 250);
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
      const rowIdsRes = validateAllowlistedIdList('pendingPromotionManifest', 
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
      const createdIdsRes = validateAllowlistedIdList('pendingPromotionManifest', bObj.createdConceptIds, 'createdConceptIds', 250);
      if (!createdIdsRes.ok) return createdIdsRes;
      const updatedIdsRes = validateAllowlistedIdList('pendingPromotionManifest', bObj.updatedConceptIds, 'updatedConceptIds', 250);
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
  return { ok: true, data: pendingPromotionManifest };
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

  const sourcesRes = validateCollectionSourcesAllowlist(obj.sources, obj.collectionId);
  if (!sourcesRes.ok) return sourcesRes;
  const { sources, sourcesById } = sourcesRes.data;

  const rowsRes = validateCollectionRowsAllowlist({
    rawRows: obj.rows,
    collectionId: obj.collectionId,
    collectionName: obj.name,
    sources,
    sourcesById,
  });
  if (!rowsRes.ok) return rowsRes;
  const { rows, seenRowIds } = rowsRes.data;

  const receiptsRes = validatePromotionReceiptsAllowlist(obj.promotionReceipts);
  if (!receiptsRes.ok) return receiptsRes;
  const promotionReceipts = receiptsRes.data;

  const manifestRes = validatePendingPromotionManifestAllowlist(
    obj.pendingPromotionManifest,
    seenRowIds,
  );
  if (!manifestRes.ok) return manifestRes;
  const pendingPromotionManifest = manifestRes.data;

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
