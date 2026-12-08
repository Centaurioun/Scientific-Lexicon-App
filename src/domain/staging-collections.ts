import { canonicalJson, deepFreeze, digest } from './changes';
import {
  DELIMITED_INTAKE_LIMITS,
  type DelimitedDelimiter,
  type PositionalHeaderColumn,
  type RawDelimitedStage,
} from './delimited-intake';
import {
  inspectFormulaPrefixedCells,
  isFormulaTriggerValue,
  type FormulaPrefixedCellFinding,
} from './general-delimited-intake';
import {
  EXPRESSION_ROLES,
  ExpressionRoleSchema,
  LanguageTagSchema,
  type ExpressionRole,
  type LanguageTag,
} from './schema';
import type {
  StagingRowIssue,
  StagingTextTransform,
  UnmappedColumnLossSummary,
} from './staging-mapping';
import type { ReviewFieldKind } from './shared-terminology-review';
import { classifyReviewGroupSurface } from '@/application/review-groups';

/**
 * TF-AI-01 G04 — Independent Staging Collections Domain Model & Contract
 *
 * Strictly separate working area (`termforge-staging-v1`), NOT a second authoritative Lexicon.
 * - RAM-only by default (`persistenceMode = 'ram-only'`).
 * - Immutable `originalValues` preserved separately from editable `workingValues`.
 * - Preserves all existing WP03 parser limits (1,000 rows/file, 2 MiB/file, 200,000 UTF-16,
 *   32 cols, 8,192 chars/cell) and keeps `GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED = false`.
 * - Never truncates scientific values; never writes to canonical `termforge-library-v1`.
 */

export const STAGING_DB_NAME = 'termforge-staging-v1' as const;
export const STAGING_SYNC_CHANNEL = 'termforge-staging-sync-v1' as const;
export const STAGING_SCHEMA_VERSION = 1 as const;
export const STAGING_EXPORT_FORMAT_VERSION = 'termforge-staging-export-v1' as const;
export const STAGING_COLLECTION_MAPPING_VERSION = 'g04-staging-collection-mapping-v1' as const;

export const STAGING_LIMITS = deepFreeze({
  maxRetainedCollections: 20,
  maxRowsPerCollection: 2_000,
  maxAggregateRetainedRows: 5_000,
  maxAggregateSerializedBytes: 16 * 1024 * 1024, // 16 MiB
  maxCollectionNameLength: 160,
  maxSourceNameLength: 240,
  maxCellValueLength: DELIMITED_INTAKE_LIMITS.maxCellUtf16CodeUnits, // 8,192 chars (exact, never truncated)
  maxNoteLength: 1_024,
  maxSourcesPerCollection: 50,
  maxIssuesPerRow: 16,
  maxUnmappedColumnsPerSource: DELIMITED_INTAKE_LIMITS.maxColumns,
});

export type StagingPersistenceMode = 'ram-only' | 'saved-local-collections';

export type StagingStoreErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'OVERSIZED_VALUE'
  | 'VALIDATION_ERROR'
  | 'EPOCH_CONFLICT'
  | 'REVISION_CONFLICT'
  | 'NOT_FOUND'
  | 'STORAGE_UNAVAILABLE';

export interface StagingStoreMeta {
  readonly key: 'staging-store-meta';
  readonly schemaVersion: typeof STAGING_SCHEMA_VERSION;
  readonly persistenceMode: StagingPersistenceMode;
  readonly storeEpoch: number;
  readonly updatedAtIso: string;
}

export type StagingStoreSyncEvent =
  | {
      readonly kind: 'mode-changed';
      readonly persistenceMode: StagingPersistenceMode;
      readonly storeEpoch: number;
      readonly senderTabId: string;
      readonly emittedAtIso: string;
    }
  | {
      readonly kind: 'collection-saved' | 'collection-renamed' | 'collection-deleted';
      readonly collectionId: string;
      readonly collectionRevision?: number;
      readonly storeEpoch: number;
      readonly senderTabId: string;
      readonly emittedAtIso: string;
    }
  | {
      readonly kind: 'cleared-all' | 'restored';
      readonly storeEpoch: number;
      readonly senderTabId: string;
      readonly emittedAtIso: string;
    };

/**
 * Column mapping for importing a bounded CSV/TSV file into a Staging Collection.
 * Supports both wide bilingual terminology tables (EN + TR + Abbreviation + Subject Field + Definition)
 * and long row-per-expression tables (Term + Language + Role + Group Key).
 */
export interface StagingCollectionColumnMapping {
  readonly mappingVersion: typeof STAGING_COLLECTION_MAPPING_VERSION;
  readonly layout: 'bilingual-wide' | 'expression-long';
  readonly textTransform: StagingTextTransform;
  // Wide bilingual columns (nullable column indices)
  readonly enExpressionColumnIndex: number | null;
  readonly trExpressionColumnIndex: number | null;
  readonly abbreviationColumnIndex: number | null;
  readonly subjectFieldColumnIndex: number | null;
  readonly definitionColumnIndex: number | null;
  // Long row-per-expression columns (nullable column indices)
  readonly termColumnIndex: number | null;
  readonly languageColumnIndex: number | null;
  readonly roleColumnIndex: number | null;
  // Shared grouping and auxiliary columns
  readonly groupKeyColumnIndex: number | null;
  readonly notesColumnIndex: number | null;
  readonly sourceRefColumnIndex: number | null;
}

export interface StagingFieldValues {
  readonly enExpression: string | null;
  readonly trExpression: string | null;
  readonly abbreviation: string | null;
  readonly subjectField: string | null;
  readonly definition: string | null;
  readonly languageTag: LanguageTag | 'shared' | 'undetermined' | null;
  readonly expressionRole: ExpressionRole | null;
  readonly groupKey: string | null;
  readonly notes: string | null;
  readonly sourceReference: string | null;
}

export type StagedReconciliationDecisionKind =
  | 'unresolved'
  | 'keep-existing'
  | 'skip-duplicate'
  | 'prepare-complementary-fields'
  | 'retain-distinct-concept'
  | 'resolve-conflict-keep-existing'
  | 'resolve-conflict-prefer-staged'
  | 'defer-conflict'
  | 'prepare-new-concept'
  | 'defer';

export interface StagedReconciliationDecision {
  readonly kind: StagedReconciliationDecisionKind;
  readonly selectedTargetConceptId: string | null;
  readonly selectedComplementaryFields: readonly ReviewFieldKind[];
  readonly decisionNote: string;
  readonly decidedAtIso: string | null;
  readonly decidedAgainstLibraryGeneration: string | null;
  readonly decidedAgainstLibraryRevision: number | null;
  readonly decidedAgainstRowDigest: string | null;
}

export interface StagedCollectionRow {
  readonly rowId: string;
  readonly collectionId: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly rowNumber: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly groupKey: string | null;
  /** Immutable original mapped values preserved independently of edits. */
  readonly originalValues: StagingFieldValues;
  /** Independently editable working values; never overwrites originalValues. */
  readonly workingValues: StagingFieldValues;
  readonly wasTransformedOnImport: boolean;
  readonly hasFormulaWarning: boolean;
  readonly isProtectedNotation: boolean;
  readonly unmappedCellCount: number;
  readonly issues: readonly StagingRowIssue[];
  readonly isValid: boolean;
  readonly reconciliationDecision: StagedReconciliationDecision;
  readonly updatedAtIso: string;
}

export interface StagingSourceReceipt {
  readonly sourceId: string;
  readonly sourceName: string;
  readonly delimiter: DelimitedDelimiter;
  readonly rawByteLength: number;
  readonly rawByteSha256: string;
  readonly rowCount: number;
  readonly validRowCount: number;
  readonly invalidRowCount: number;
  readonly formulaWarningCount: number;
  readonly mappingDigest: string;
  readonly mapping: StagingCollectionColumnMapping;
  readonly unmappedColumns: readonly UnmappedColumnLossSummary[];
  readonly intakeMode: 'sha256-allowlisted-fixture' | 'bounded-general-synthetic-qualification';
  readonly approvedFixtureId: string | null;
  readonly importedAtIso: string;
}

export interface StagingCollectionRecord {
  readonly collectionId: string;
  readonly name: string;
  readonly description: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly contentDigest: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly sources: readonly StagingSourceReceipt[];
  readonly rows: readonly StagedCollectionRow[];
}

export interface StagingCollectionExportEnvelopeV1 {
  readonly formatVersion: typeof STAGING_EXPORT_FORMAT_VERSION;
  readonly schemaVersion: typeof STAGING_SCHEMA_VERSION;
  readonly exportedAtIso: string;
  readonly collections: readonly StagingCollectionRecord[];
  readonly digest: string;
}

export type StagingReimportDetectionKind =
  | 'new-source'
  | 'identical-source-and-mapping'
  | 'same-source-changed-mapping'
  | 'changed-source-same-name';

export interface StagingReimportDetection {
  readonly kind: StagingReimportDetectionKind;
  readonly matchingSourceIds: readonly string[];
  readonly message: string;
}

export function createDefaultReconciliationDecision(): StagedReconciliationDecision {
  return {
    kind: 'unresolved',
    selectedTargetConceptId: null,
    selectedComplementaryFields: [],
    decisionNote: '',
    decidedAtIso: null,
    decidedAgainstLibraryGeneration: null,
    decidedAgainstLibraryRevision: null,
    decidedAgainstRowDigest: null,
  };
}

export function createStagingId(prefix: string): string {
  const raw =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${raw}`;
}

const PROTECTED_NOTATION_RE =
  /(?:^[a-z]{1,4}\d+[a-z0-9+-]*$|^[A-Z]{1,4}\d+[+-]*$|[+-]{1,2}$|α|β|γ|δ|μ|κ|λ|\bCo\b|\bCO\b|\bp53\b|\bP53\b|\bCD\d+\+{1,2}\b|\bNa\+\/K\+\b|\bIL-\d+[αβγ]?\b|\bTNF-[αβ]\b|İ|\bI[şsçğöüı])/;

export function hasProtectedScientificNotationInValues(values: StagingFieldValues): boolean {
  const candidates = [
    values.enExpression,
    values.trExpression,
    values.abbreviation,
  ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (PROTECTED_NOTATION_RE.test(trimmed)) return true;
    const classified = classifyReviewGroupSurface(trimmed);
    if (
      classified.familyKind === 'exact' &&
      /[A-Z]/.test(trimmed) &&
      /[a-z0-9+\-αβγδμκλ]/.test(trimmed)
    ) {
      return true;
    }
  }
  return false;
}

export function getPrimaryDisplaySurface(values: StagingFieldValues): string {
  return (
    values.enExpression?.trim() ||
    values.trExpression?.trim() ||
    values.abbreviation?.trim() ||
    '(empty)'
  );
}

export async function computeStagingMappingDigest(
  mapping: StagingCollectionColumnMapping,
): Promise<string> {
  return digest(mapping);
}

export async function computeStagedRowWorkingDigest(
  row: Pick<StagedCollectionRow, 'rowId' | 'groupKey' | 'originalValues' | 'workingValues'>,
): Promise<string> {
  return digest({
    rowId: row.rowId,
    groupKey: row.groupKey,
    originalValues: row.originalValues,
    workingValues: row.workingValues,
  });
}

export async function computeStagingCollectionContentDigest(
  collection: Pick<
    StagingCollectionRecord,
    'collectionId' | 'name' | 'description' | 'sources' | 'rows'
  >,
): Promise<string> {
  return digest({
    collectionId: collection.collectionId,
    name: collection.name,
    description: collection.description,
    sources: collection.sources.map((s) => ({
      sourceId: s.sourceId,
      rawByteSha256: s.rawByteSha256,
      mappingDigest: s.mappingDigest,
      rowCount: s.rowCount,
    })),
    rows: collection.rows.map((r) => ({
      rowId: r.rowId,
      sourceId: r.sourceId,
      rowNumber: r.rowNumber,
      groupKey: r.groupKey,
      originalValues: r.originalValues,
      workingValues: r.workingValues,
      reconciliationDecision: r.reconciliationDecision,
    })),
  });
}

export function estimateSerializedBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

export function detectStagingReimport(params: {
  readonly existingSources: readonly StagingSourceReceipt[];
  readonly incomingSourceName: string;
  readonly incomingRawByteSha256: string;
  readonly incomingMappingDigest: string;
}): StagingReimportDetection {
  const exactSame = params.existingSources.filter(
    (s) =>
      s.rawByteSha256 === params.incomingRawByteSha256 &&
      s.mappingDigest === params.incomingMappingDigest,
  );
  if (exactSame.length > 0) {
    return {
      kind: 'identical-source-and-mapping',
      matchingSourceIds: exactSame.map((s) => s.sourceId),
      message: `Identical source file (SHA-256 ${params.incomingRawByteSha256.slice(0, 12)}…) with the same column mapping was already imported into this collection (${exactSame.length} prior import(s)).`,
    };
  }

  const sameShaChangedMapping = params.existingSources.filter(
    (s) => s.rawByteSha256 === params.incomingRawByteSha256,
  );
  if (sameShaChangedMapping.length > 0) {
    return {
      kind: 'same-source-changed-mapping',
      matchingSourceIds: sameShaChangedMapping.map((s) => s.sourceId),
      message: `This exact source file (SHA-256 ${params.incomingRawByteSha256.slice(0, 12)}…) was previously imported under a different column mapping.`,
    };
  }

  const sameNameDifferentSha = params.existingSources.filter(
    (s) =>
      s.sourceName.trim().toLowerCase() === params.incomingSourceName.trim().toLowerCase() &&
      s.rawByteSha256 !== params.incomingRawByteSha256,
  );
  if (sameNameDifferentSha.length > 0) {
    return {
      kind: 'changed-source-same-name',
      matchingSourceIds: sameNameDifferentSha.map((s) => s.sourceId),
      message: `A source named "${params.incomingSourceName}" already exists in this collection with different content (updated SHA-256 ${params.incomingRawByteSha256.slice(0, 12)}…).`,
    };
  }

  return {
    kind: 'new-source',
    matchingSourceIds: [],
    message: 'New bounded source input for this staging collection.',
  };
}

/**
 * Infers a deterministic positional column mapping from parsed CSV/TSV headers.
 * The user can always inspect and override every positional column index before importing.
 */
export function inferDefaultCollectionColumnMapping(
  headers: readonly PositionalHeaderColumn[],
): StagingCollectionColumnMapping {
  const findCol = (patterns: readonly RegExp[]): number | null => {
    for (const h of headers) {
      const normalized = h.rawName.trim().toLowerCase();
      if (patterns.some((re) => re.test(normalized))) {
        return h.columnIndex;
      }
    }
    return null;
  };

  const enCol = findCol([
    /^en(_expression|_term|glish)?$/,
    /^english(_term|_expression)?$/,
    /^ingilizce/,
  ]);
  const trCol = findCol([
    /^tr(_expression|_term|kish)?$/,
    /^turkish(_term|_expression)?$/,
    /^t[uü]rk[cç]e/,
  ]);
  const abbrCol = findCol([/^abbr(eviation)?$/, /^acronym$/, /^symbol$/, /^k[ıi]saltma/]);
  const subjectCol = findCol([
    /^subject(_field)?$/,
    /^domain$/,
    /^field$/,
    /^discipline$/,
    /^konu(_alan[ıi])?$/,
  ]);
  const defCol = findCol([/^def(inition)?$/, /^description$/, /^tan[ıi]m/]);
  const groupCol = findCol([/^(concept_)?group(_key|_id)?$/, /^grp$/, /^grup/]);
  const notesCol = findCol([/^note(s)?$/, /^comment$/, /^reviewer_note$/, /^source_note$/]);
  const sourceRefCol = findCol([/^source(_ref|_reference)?$/, /^citation$/, /^ref(erence)?$/]);
  const termCol = findCol([/^term(_text)?$/, /^surface(_form)?$/, /^expression$/]);
  const langCol = findCol([/^lang(uage)?(_tag)?$/]);
  const roleCol = findCol([/^(expression_)?role(_tag)?$/]);

  const isWide = enCol !== null || trCol !== null;

  if (isWide) {
    return {
      mappingVersion: STAGING_COLLECTION_MAPPING_VERSION,
      layout: 'bilingual-wide',
      textTransform: 'none',
      enExpressionColumnIndex: enCol,
      trExpressionColumnIndex: trCol,
      abbreviationColumnIndex: abbrCol,
      subjectFieldColumnIndex: subjectCol,
      definitionColumnIndex: defCol,
      termColumnIndex: null,
      languageColumnIndex: null,
      roleColumnIndex: null,
      groupKeyColumnIndex: groupCol,
      notesColumnIndex: notesCol,
      sourceRefColumnIndex: sourceRefCol,
    };
  }

  return {
    mappingVersion: STAGING_COLLECTION_MAPPING_VERSION,
    layout: 'expression-long',
    textTransform: 'none',
    enExpressionColumnIndex: null,
    trExpressionColumnIndex: null,
    abbreviationColumnIndex: abbrCol,
    subjectFieldColumnIndex: subjectCol,
    definitionColumnIndex: defCol,
    termColumnIndex: termCol ?? (headers.length > 1 ? 1 : 0),
    languageColumnIndex: langCol,
    roleColumnIndex: roleCol,
    groupKeyColumnIndex: groupCol,
    notesColumnIndex: notesCol,
    sourceRefColumnIndex: sourceRefCol,
  };
}

function applyTransform(
  raw: string,
  transform: StagingTextTransform,
): { readonly value: string; readonly changed: boolean } {
  if (transform === 'none') return { value: raw, changed: false };
  if (transform === 'trim-exterior') {
    const t = raw.trim();
    return { value: t, changed: t !== raw };
  }
  const c = raw.trim().replace(/ {2,}/g, ' ');
  return { value: c, changed: c !== raw };
}

function normalizeOptionalCell(
  rawCells: readonly string[],
  colIdx: number | null,
  transform: StagingTextTransform,
): { readonly value: string | null; readonly changed: boolean; readonly raw: string | null } {
  if (colIdx === null || colIdx < 0 || colIdx >= rawCells.length) {
    return { value: null, changed: false, raw: null };
  }
  const raw = rawCells[colIdx] ?? '';
  const transformed = applyTransform(raw, transform);
  if (transformed.value.trim().length === 0) {
    return { value: null, changed: transformed.changed, raw };
  }
  return { value: transformed.value, changed: transformed.changed, raw };
}

function parseLanguageTagCell(raw: string | null): {
  readonly value: LanguageTag | 'shared' | 'undetermined' | null;
  readonly error: string | null;
} {
  if (!raw || raw.trim().length === 0) return { value: null, error: null };
  const t = raw.trim();
  if (t === 'shared' || t === 'undetermined') return { value: t, error: null };
  const parsed = LanguageTagSchema.safeParse(t);
  if (parsed.success) return { value: parsed.data, error: null };
  return {
    value: null,
    error: `Unsupported language designation "${t}". Allowed: en, en-US, en-GB, tr, shared, undetermined.`,
  };
}

function parseRoleTagCell(raw: string | null): {
  readonly value: ExpressionRole | null;
  readonly error: string | null;
} {
  if (!raw || raw.trim().length === 0) return { value: null, error: null };
  const t = raw.trim();
  const parsed = ExpressionRoleSchema.safeParse(t);
  if (parsed.success) return { value: parsed.data, error: null };
  return {
    value: null,
    error: `Unsupported expression role "${t}". Allowed: ${EXPRESSION_ROLES.join(', ')}.`,
  };
}

/**
 * Pure mapper converting a parsed `RawDelimitedStage` into immutable `StagedCollectionRow[]`
 * and a `StagingSourceReceipt` without persisting raw file bytes.
 */
export async function mapDelimitedStageToCollectionRows(params: {
  readonly collectionId: string;
  readonly rawStage: RawDelimitedStage;
  readonly mapping: StagingCollectionColumnMapping;
  readonly intakeMode: 'sha256-allowlisted-fixture' | 'bounded-general-synthetic-qualification';
  readonly sourceId?: string;
  readonly nowIso?: string;
}): Promise<{
  readonly sourceReceipt: StagingSourceReceipt;
  readonly rows: readonly StagedCollectionRow[];
  readonly formulaFindings: readonly FormulaPrefixedCellFinding[];
}> {
  const { collectionId, rawStage, mapping, intakeMode } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const sourceId = params.sourceId ?? createStagingId('src');
  const mappingDigest = await computeStagingMappingDigest(mapping);
  const formulaFindings = inspectFormulaPrefixedCells(rawStage);

  const mappedIndices = new Set<number>();
  const addIdx = (idx: number | null) => {
    if (idx !== null && idx >= 0 && idx < rawStage.headers.length) {
      mappedIndices.add(idx);
    }
  };
  addIdx(mapping.enExpressionColumnIndex);
  addIdx(mapping.trExpressionColumnIndex);
  addIdx(mapping.abbreviationColumnIndex);
  addIdx(mapping.subjectFieldColumnIndex);
  addIdx(mapping.definitionColumnIndex);
  addIdx(mapping.termColumnIndex);
  addIdx(mapping.languageColumnIndex);
  addIdx(mapping.roleColumnIndex);
  addIdx(mapping.groupKeyColumnIndex);
  addIdx(mapping.notesColumnIndex);
  addIdx(mapping.sourceRefColumnIndex);

  const unmappedCols = rawStage.headers.filter((h) => !mappedIndices.has(h.columnIndex));
  const unmappedNonEmptyCounts = new Map<number, number>(
    unmappedCols.map((c) => [c.columnIndex, 0]),
  );

  const rows: StagedCollectionRow[] = [];
  let validRowCount = 0;
  let invalidRowCount = 0;
  let formulaWarningCount = 0;

  for (const rawRow of rawStage.rows) {
    const issues: StagingRowIssue[] = [];
    for (const pi of rawRow.rowIssues) {
      issues.push({
        code: pi.code,
        severity: 'error',
        message: pi.message,
      });
    }

    let unmappedCellCount = 0;
    for (const col of unmappedCols) {
      const val = rawRow.rawCells[col.columnIndex] ?? '';
      if (val.trim().length > 0) {
        unmappedCellCount += 1;
        unmappedNonEmptyCounts.set(
          col.columnIndex,
          (unmappedNonEmptyCounts.get(col.columnIndex) ?? 0) + 1,
        );
      }
    }

    let enExpression: string | null = null;
    let trExpression: string | null = null;
    let abbreviation: string | null = null;
    let subjectField: string | null = null;
    let definition: string | null = null;
    let languageTag: LanguageTag | 'shared' | 'undetermined' | null = null;
    let expressionRole: ExpressionRole | null = null;
    let groupKey: string | null = null;
    let notes: string | null = null;
    let sourceReference: string | null = null;
    let wasTransformed = false;

    const grp = normalizeOptionalCell(rawRow.rawCells, mapping.groupKeyColumnIndex, 'trim-exterior');
    groupKey = grp.value;
    const noteCell = normalizeOptionalCell(rawRow.rawCells, mapping.notesColumnIndex, mapping.textTransform);
    notes = noteCell.value;
    const refCell = normalizeOptionalCell(rawRow.rawCells, mapping.sourceRefColumnIndex, 'trim-exterior');
    sourceReference = refCell.value;

    const abbrCell = normalizeOptionalCell(rawRow.rawCells, mapping.abbreviationColumnIndex, mapping.textTransform);
    abbreviation = abbrCell.value;
    if (abbrCell.changed) wasTransformed = true;

    const subjCell = normalizeOptionalCell(rawRow.rawCells, mapping.subjectFieldColumnIndex, mapping.textTransform);
    subjectField = subjCell.value;
    if (subjCell.changed) wasTransformed = true;

    const defCell = normalizeOptionalCell(rawRow.rawCells, mapping.definitionColumnIndex, mapping.textTransform);
    definition = defCell.value;
    if (defCell.changed) wasTransformed = true;

    if (mapping.layout === 'bilingual-wide') {
      const enCell = normalizeOptionalCell(rawRow.rawCells, mapping.enExpressionColumnIndex, mapping.textTransform);
      const trCell = normalizeOptionalCell(rawRow.rawCells, mapping.trExpressionColumnIndex, mapping.textTransform);
      enExpression = enCell.value;
      trExpression = trCell.value;
      if (enCell.changed || trCell.changed) wasTransformed = true;

      if (enExpression && !trExpression) languageTag = 'en';
      else if (trExpression && !enExpression) languageTag = 'tr';
      else if (enExpression && trExpression) languageTag = 'en';
      else if (abbreviation) languageTag = 'shared';
    } else {
      const termCell = normalizeOptionalCell(rawRow.rawCells, mapping.termColumnIndex, mapping.textTransform);
      if (termCell.changed) wasTransformed = true;

      const rawLang =
        mapping.languageColumnIndex !== null
          ? (rawRow.rawCells[mapping.languageColumnIndex] ?? '')
          : null;
      const parsedLang = parseLanguageTagCell(rawLang);
      languageTag = parsedLang.value;
      if (parsedLang.error) {
        issues.push({
          code: 'INVALID_LANGUAGE_TAG',
          severity: 'error',
          message: parsedLang.error,
        });
      }

      const rawRole =
        mapping.roleColumnIndex !== null
          ? (rawRow.rawCells[mapping.roleColumnIndex] ?? '')
          : null;
      const parsedRole = parseRoleTagCell(rawRole);
      expressionRole = parsedRole.value;
      if (parsedRole.error) {
        issues.push({
          code: 'INVALID_EXPRESSION_ROLE',
          severity: 'error',
          message: parsedRole.error,
        });
      }

      if (termCell.value) {
        if (expressionRole === 'abbreviation' || expressionRole === 'acronym') {
          abbreviation = abbreviation ?? termCell.value;
        }
        if (languageTag === 'tr') {
          trExpression = termCell.value;
        } else if (languageTag === 'shared' && (expressionRole === 'abbreviation' || expressionRole === 'acronym')) {
          abbreviation = termCell.value;
        } else {
          enExpression = termCell.value;
        }
      }
    }

    const mappedTextFields = [
      enExpression,
      trExpression,
      abbreviation,
      subjectField,
      definition,
      notes,
    ].filter((v): v is string => typeof v === 'string' && v.length > 0);

    if (wasTransformed) {
      issues.push({
        code: 'TEXT_TRANSFORM_APPLIED',
        severity: 'info',
        message: `Text transformation (${mapping.textTransform}) normalized whitespace while keeping exact characters intact.`,
      });
    }

    let hasFormulaWarning = false;
    for (const val of mappedTextFields) {
      if (isFormulaTriggerValue(val.trimStart())) {
        hasFormulaWarning = true;
        break;
      }
    }
    if (hasFormulaWarning) {
      formulaWarningCount += 1;
      issues.push({
        code: 'FORMULA_LIKE_TEXT',
        severity: 'warning',
        message:
          'Mapped cell begins with a spreadsheet formula trigger (=, +, -, @). Kept strictly as inert literal text; never evaluated.',
      });
    }

    const hasPrimarySurface = Boolean(enExpression || trExpression || abbreviation);
    if (!hasPrimarySurface) {
      issues.push({
        code: 'BLANK_TERM_TEXT',
        severity: 'error',
        message: 'Row contains no mapped English expression, Turkish expression, or abbreviation.',
      });
    }

    const originalValues: StagingFieldValues = {
      enExpression,
      trExpression,
      abbreviation,
      subjectField,
      definition,
      languageTag,
      expressionRole,
      groupKey,
      notes,
      sourceReference,
    };

    const hasBlockingError = issues.some((i) => i.severity === 'error');
    const isValid = !hasBlockingError && hasPrimarySurface;
    if (isValid) validRowCount += 1;
    else invalidRowCount += 1;

    rows.push({
      rowId: `${sourceId}:r${rawRow.rowNumber}`,
      collectionId,
      sourceId,
      sourceName: rawStage.sourceName,
      rowNumber: rawRow.rowNumber,
      startLine: rawRow.startLine,
      endLine: rawRow.endLine,
      groupKey,
      originalValues,
      workingValues: { ...originalValues },
      wasTransformedOnImport: wasTransformed,
      hasFormulaWarning,
      isProtectedNotation: hasProtectedScientificNotationInValues(originalValues),
      unmappedCellCount,
      issues: issues.slice(0, STAGING_LIMITS.maxIssuesPerRow),
      isValid,
      reconciliationDecision: createDefaultReconciliationDecision(),
      updatedAtIso: nowIso,
    });
  }

  const unmappedColumns: UnmappedColumnLossSummary[] = unmappedCols.map((c) => ({
    columnIndex: c.columnIndex,
    rawName: c.rawName,
    nonEmptyRowCount: unmappedNonEmptyCounts.get(c.columnIndex) ?? 0,
  }));

  const sourceReceipt: StagingSourceReceipt = {
    sourceId,
    sourceName: rawStage.sourceName,
    delimiter: rawStage.delimiter,
    rawByteLength: rawStage.rawByteLength,
    rawByteSha256: rawStage.rawByteSha256,
    rowCount: rows.length,
    validRowCount,
    invalidRowCount,
    formulaWarningCount,
    mappingDigest,
    mapping,
    unmappedColumns,
    intakeMode,
    approvedFixtureId: rawStage.approvedFixtureId,
    importedAtIso: nowIso,
  };

  return {
    sourceReceipt,
    rows,
    formulaFindings,
  };
}

export async function createEmptyStagingCollection(params: {
  readonly name: string;
  readonly description?: string;
  readonly collectionId?: string;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const trimmedName = params.name.trim();
  if (!trimmedName) {
    throw new Error('Staging collection name must be non-empty.');
  }
  if (trimmedName.length > STAGING_LIMITS.maxCollectionNameLength) {
    throw new Error(
      `Staging collection name exceeds maximum length of ${STAGING_LIMITS.maxCollectionNameLength} characters.`,
    );
  }
  const nowIso = params.nowIso ?? new Date().toISOString();
  const collectionId = params.collectionId ?? createStagingId('stgcol');
  const draft: Omit<StagingCollectionRecord, 'contentDigest'> = {
    collectionId,
    name: trimmedName,
    description: (params.description ?? '').trim(),
    collectionGeneration: createStagingId('stggen'),
    collectionRevision: 0,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    sources: [],
    rows: [],
  };
  const contentDigest = await computeStagingCollectionContentDigest(draft);
  return {
    ...draft,
    contentDigest,
  };
}

export async function appendMappedSourceToCollection(params: {
  readonly collection: StagingCollectionRecord;
  readonly sourceReceipt: StagingSourceReceipt;
  readonly incomingRows: readonly StagedCollectionRow[];
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const { collection, sourceReceipt, incomingRows } = params;
  const totalRows = collection.rows.length + incomingRows.length;
  if (totalRows > STAGING_LIMITS.maxRowsPerCollection) {
    throw new Error(
      `Appending ${incomingRows.length} rows would bring collection "${collection.name}" to ${totalRows} rows, exceeding the ${STAGING_LIMITS.maxRowsPerCollection}-row per-collection limit.`,
    );
  }
  if (collection.sources.length + 1 > STAGING_LIMITS.maxSourcesPerCollection) {
    throw new Error(
      `Collection "${collection.name}" exceeds the maximum of ${STAGING_LIMITS.maxSourcesPerCollection} imported sources.`,
    );
  }
  const nowIso = params.nowIso ?? new Date().toISOString();
  const normalizedRows = incomingRows.map((r) => ({
    ...r,
    collectionId: collection.collectionId,
  }));
  const nextDraft: Omit<StagingCollectionRecord, 'contentDigest'> = {
    ...collection,
    collectionRevision: collection.collectionRevision + 1,
    updatedAtIso: nowIso,
    sources: [...collection.sources, sourceReceipt],
    rows: [...collection.rows, ...normalizedRows],
  };
  const contentDigest = await computeStagingCollectionContentDigest(nextDraft);
  return {
    ...nextDraft,
    contentDigest,
  };
}

export async function updateStagedRowWorkingValues(params: {
  readonly collection: StagingCollectionRecord;
  readonly rowId: string;
  readonly workingValuesPatch: Partial<StagingFieldValues>;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  let found = false;
  const nextRows = params.collection.rows.map((row) => {
    if (row.rowId !== params.rowId) return row;
    found = true;
    const nextWorking: StagingFieldValues = {
      ...row.workingValues,
      ...params.workingValuesPatch,
    };
    const hasPrimary = Boolean(
      nextWorking.enExpression?.trim() ||
        nextWorking.trExpression?.trim() ||
        nextWorking.abbreviation?.trim(),
    );
    const hasBlockingParse = row.issues.some(
      (i) => i.severity === 'error' && i.code !== 'BLANK_TERM_TEXT',
    );
    return {
      ...row,
      // originalValues is strictly untouched!
      groupKey: nextWorking.groupKey,
      workingValues: nextWorking,
      isProtectedNotation:
        hasProtectedScientificNotationInValues(row.originalValues) ||
        hasProtectedScientificNotationInValues(nextWorking),
      isValid: !hasBlockingParse && hasPrimary,
      updatedAtIso: nowIso,
    };
  });

  if (!found) {
    throw new Error(`Staged row "${params.rowId}" not found in collection.`);
  }

  const nextDraft: Omit<StagingCollectionRecord, 'contentDigest'> = {
    ...params.collection,
    collectionRevision: params.collection.collectionRevision + 1,
    updatedAtIso: nowIso,
    rows: nextRows,
  };
  const contentDigest = await computeStagingCollectionContentDigest(nextDraft);
  return { ...nextDraft, contentDigest };
}

export async function resetStagedRowWorkingValuesToOriginal(params: {
  readonly collection: StagingCollectionRecord;
  readonly rowId: string;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const target = params.collection.rows.find((r) => r.rowId === params.rowId);
  if (!target) {
    throw new Error(`Staged row "${params.rowId}" not found in collection.`);
  }
  return updateStagedRowWorkingValues({
    collection: params.collection,
    rowId: params.rowId,
    workingValuesPatch: { ...target.originalValues },
    nowIso: params.nowIso,
  });
}

export async function updateStagedRowReconciliationDecision(params: {
  readonly collection: StagingCollectionRecord;
  readonly rowIds: readonly string[];
  readonly decision: StagedReconciliationDecision;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const idSet = new Set(params.rowIds);
  let updatedCount = 0;

  const nextRows = params.collection.rows.map((row) => {
    if (!idSet.has(row.rowId)) return row;
    updatedCount += 1;
    return {
      ...row,
      reconciliationDecision: {
        ...params.decision,
        decidedAtIso: params.decision.kind === 'unresolved' ? null : (params.decision.decidedAtIso ?? nowIso),
      },
      updatedAtIso: nowIso,
    };
  });

  if (updatedCount === 0) return params.collection;

  const nextDraft: Omit<StagingCollectionRecord, 'contentDigest'> = {
    ...params.collection,
    collectionRevision: params.collection.collectionRevision + 1,
    updatedAtIso: nowIso,
    rows: nextRows,
  };
  const contentDigest = await computeStagingCollectionContentDigest(nextDraft);
  return { ...nextDraft, contentDigest };
}

export async function renameStagingCollectionRecord(params: {
  readonly collection: StagingCollectionRecord;
  readonly newName: string;
  readonly newDescription?: string;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const trimmed = params.newName.trim();
  if (!trimmed) {
    throw new Error('Staging collection name must be non-empty.');
  }
  if (trimmed.length > STAGING_LIMITS.maxCollectionNameLength) {
    throw new Error(
      `Staging collection name exceeds maximum length of ${STAGING_LIMITS.maxCollectionNameLength} characters.`,
    );
  }
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nextDraft: Omit<StagingCollectionRecord, 'contentDigest'> = {
    ...params.collection,
    name: trimmed,
    description:
      params.newDescription !== undefined ? params.newDescription.trim() : params.collection.description,
    collectionRevision: params.collection.collectionRevision + 1,
    updatedAtIso: nowIso,
  };
  const contentDigest = await computeStagingCollectionContentDigest(nextDraft);
  return { ...nextDraft, contentDigest };
}

export function serializeStagingExportEnvelope(envelope: StagingCollectionExportEnvelopeV1): string {
  return canonicalJson(envelope);
}
