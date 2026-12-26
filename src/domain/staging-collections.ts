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

export type StagingRowPromotionStatus =
  | 'not-promoted'
  | 'promoted-new'
  | 'promoted-enriched'
  | 'skipped-duplicate'
  | 'excluded'
  | 'partial-failed';

export interface StagedReconciliationDecision {
  readonly kind: StagedReconciliationDecisionKind;
  readonly selectedTargetConceptId: string | null;
  readonly selectedComplementaryFields: readonly ReviewFieldKind[];
  readonly decisionNote: string;
  readonly decidedAtIso: string | null;
  readonly decidedAgainstLibraryGeneration: string | null;
  readonly decidedAgainstLibraryRevision: number | null;
  readonly decidedAgainstRowDigest: string | null;
  readonly decidedAgainstSourceId?: string | null;
  readonly decidedAgainstMappingDigest?: string | null;
  readonly decidedAgainstCollectionGeneration?: string | null;
  readonly decidedAgainstTargetConceptId?: string | null;
  readonly decidedAgainstTargetRevision?: number | null;
  readonly promotionStatus?: StagingRowPromotionStatus;
  readonly promotedConceptId?: string | null;
  readonly promotedBatchId?: string | null;
  readonly promotedAtIso?: string | null;
}

export interface StagingExpectedCanonicalOpSpec {
  readonly opId: string;
  readonly kind: string;
  readonly recordIds: readonly string[];
  readonly rowId?: string;
  readonly fieldKind?: ReviewFieldKind;
}

export type StagingPromotionFieldOrigin =
  | 'raw-import'
  | 'staging-ai-accepted'
  | 'human-edited';

export type StagingPromotionAttributionKind =
  | 'staging-ai-accepted'
  | 'staging-ai-edited';

export type StagingPromotionReceiptPersistenceScope =
  | 'persisted-staging-noncanonical';

export type StagingPromotionFieldAttributionStatus =
  | 'recorded'
  | 'unavailable-after-recovery';

export const MAX_PERSISTED_STAGING_PROMOTION_RECEIPTS = 200;

export interface StagingPromotionFieldAttributionEntry {
  readonly rowId: string;
  readonly targetConceptId: string;
  readonly fieldKind: ReviewFieldKind;
  readonly fieldOrigin: StagingPromotionFieldOrigin;
  /** Committed canonical ChangeOp opId this field attribution is bound to. */
  readonly opId?: string;
  readonly attributionKind?: StagingPromotionAttributionKind;
  readonly providerId?: string;
  readonly modelId?: string;
  readonly proposalId?: string;
}

export interface StagingPromotionBatchReceipt {
  readonly promotionRunId: string;
  readonly batchId: string;
  readonly batchIndex: number;
  readonly batchPayloadDigest?: string;
  readonly opIds: readonly string[];
  readonly expectedOps?: readonly StagingExpectedCanonicalOpSpec[];
  readonly promotedRowIds: readonly string[];
  readonly createdConceptIds: readonly string[];
  readonly updatedConceptIds: readonly string[];
  readonly committedLibraryGeneration: string;
  readonly committedLibraryRevision: number;
  readonly committedAtIso: string;
  readonly recoveredFromCanonicalAudit?: boolean;
  /**
   * Non-canonical staging receipt metadata: may persist in the local staging collections
   * store (and staging exports), but is never part of Canonical Schema v2 or portable
   * Lexicon backups.
   */
  readonly nonCanonicalReceipt?: true;
  readonly receiptPersistenceScope?: StagingPromotionReceiptPersistenceScope;
  /**
   * Explicitly discloses whether per-field attribution was recorded at commit time
   * or is unavailable because the receipt was reconstructed from canonical audit logs
   * after crash/reload (never inferred).
   */
  readonly fieldAttributionStatus?: StagingPromotionFieldAttributionStatus;
  readonly fieldAttributions?: readonly StagingPromotionFieldAttributionEntry[];
}

export interface StagingPendingPromotionRowOutcomeSpec {
  readonly rowId: string;
  readonly status: StagingRowPromotionStatus;
  readonly conceptId: string | null;
}

export interface StagingPendingPromotionBatchSpec {
  readonly batchId: string;
  readonly batchIndex: number;
  readonly batchPayloadDigest: string;
  readonly expectedAppliedRevision?: number;
  readonly opIds: readonly string[];
  readonly expectedOps?: readonly StagingExpectedCanonicalOpSpec[];
  readonly promotedRowIds: readonly string[];
  readonly createdConceptIds: readonly string[];
  readonly updatedConceptIds: readonly string[];
  readonly rowOutcomes: readonly StagingPendingPromotionRowOutcomeSpec[];
}

export interface StagingPendingPromotionManifest {
  readonly schemaVersion?: 2;
  readonly promotionRunId: string;
  readonly planDigest: string;
  readonly collectionGeneration: string;
  readonly libraryGeneration: string;
  readonly createdAtIso: string;
  readonly batches: readonly StagingPendingPromotionBatchSpec[];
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
  readonly promotionReceipts?: readonly StagingPromotionBatchReceipt[];
  readonly pendingPromotionManifest?: StagingPendingPromotionManifest;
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
    decidedAgainstSourceId: null,
    decidedAgainstMappingDigest: null,
    decidedAgainstCollectionGeneration: null,
    decidedAgainstTargetConceptId: null,
    decidedAgainstTargetRevision: null,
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

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Utf8Sync(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(utf8);
  padded[utf8.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeStagingMappingDigest(
  mapping: StagingCollectionColumnMapping,
): Promise<string> {
  return digest(mapping);
}

export function computeStagedRowWorkingDigestSync(
  row: Pick<StagedCollectionRow, 'rowId' | 'groupKey' | 'originalValues' | 'workingValues'>,
): string {
  return sha256Utf8Sync(
    canonicalJson({
      rowId: row.rowId,
      groupKey: row.groupKey,
      originalValues: row.originalValues,
      workingValues: row.workingValues,
    }),
  );
}

export function computeStagedRowReviewTargetDigestSync(params: {
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly sourceId: string;
  readonly mappingDigest: string;
  readonly row: Pick<StagedCollectionRow, 'rowId' | 'rowNumber' | 'groupKey' | 'originalValues' | 'workingValues'>;
}): string {
  return sha256Utf8Sync(
    canonicalJson({
      collectionId: params.collectionId,
      collectionGeneration: params.collectionGeneration,
      sourceId: params.sourceId,
      mappingDigest: params.mappingDigest,
      rowId: params.row.rowId,
      rowNumber: params.row.rowNumber,
      groupKey: params.row.groupKey,
      originalValues: params.row.originalValues,
      workingValues: params.row.workingValues,
    }),
  );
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

function stripUndefinedDecisionKeys(dec: StagedReconciliationDecision): Record<string, unknown> {
  const out: Record<string, unknown> = {
    kind: dec.kind,
    selectedTargetConceptId: dec.selectedTargetConceptId,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    decisionNote: dec.decisionNote,
    decidedAtIso: dec.decidedAtIso,
    decidedAgainstLibraryGeneration: dec.decidedAgainstLibraryGeneration,
    decidedAgainstLibraryRevision: dec.decidedAgainstLibraryRevision,
    decidedAgainstRowDigest: dec.decidedAgainstRowDigest,
  };
  if (dec.decidedAgainstSourceId !== undefined) {
    out.decidedAgainstSourceId = dec.decidedAgainstSourceId;
  }
  if (dec.decidedAgainstMappingDigest !== undefined) {
    out.decidedAgainstMappingDigest = dec.decidedAgainstMappingDigest;
  }
  if (dec.decidedAgainstCollectionGeneration !== undefined) {
    out.decidedAgainstCollectionGeneration = dec.decidedAgainstCollectionGeneration;
  }
  if (dec.decidedAgainstTargetConceptId !== undefined) {
    out.decidedAgainstTargetConceptId = dec.decidedAgainstTargetConceptId;
  }
  if (dec.decidedAgainstTargetRevision !== undefined) {
    out.decidedAgainstTargetRevision = dec.decidedAgainstTargetRevision;
  }
  if (dec.promotionStatus !== undefined) {
    out.promotionStatus = dec.promotionStatus;
  }
  if (dec.promotedConceptId !== undefined) {
    out.promotedConceptId = dec.promotedConceptId;
  }
  if (dec.promotedBatchId !== undefined) {
    out.promotedBatchId = dec.promotedBatchId;
  }
  if (dec.promotedAtIso !== undefined) {
    out.promotedAtIso = dec.promotedAtIso;
  }
  return out;
}

export async function computeStagingCollectionContentDigest(
  collection: Pick<
    StagingCollectionRecord,
    'collectionId' | 'name' | 'description' | 'sources' | 'rows' | 'promotionReceipts'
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
      reconciliationDecision: stripUndefinedDecisionKeys(r.reconciliationDecision),
    })),
    ...(collection.promotionReceipts && collection.promotionReceipts.length > 0
      ? { promotionReceipts: collection.promotionReceipts }
      : {}),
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
  readonly decisionResolver?: (row: StagedCollectionRow) => StagedReconciliationDecision;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const idSet = new Set(params.rowIds);
  const sourcesById = new Map(params.collection.sources.map((s) => [s.sourceId, s]));
  let updatedCount = 0;

  const nextRows = params.collection.rows.map((row) => {
    if (!idSet.has(row.rowId)) return row;
    updatedCount += 1;
    const rawDecision = params.decisionResolver ? params.decisionResolver(row) : params.decision;
    const src = sourcesById.get(row.sourceId);
    const computedRowDigest = computeStagedRowWorkingDigestSync(row);
    const targetId = rawDecision.selectedTargetConceptId;
    const resolvedTargetRev =
      rawDecision.decidedAgainstTargetRevision !== undefined
        ? rawDecision.decidedAgainstTargetRevision
        : null;
    return {
      ...row,
      reconciliationDecision: {
        ...rawDecision,
        decidedAtIso:
          rawDecision.kind === 'unresolved' ? null : (rawDecision.decidedAtIso ?? nowIso),
        decidedAgainstRowDigest:
          rawDecision.decidedAgainstRowDigest ??
          (rawDecision.kind === 'unresolved' ? null : computedRowDigest),
        decidedAgainstSourceId:
          rawDecision.decidedAgainstSourceId !== undefined
            ? rawDecision.decidedAgainstSourceId
            : row.sourceId,
        decidedAgainstMappingDigest:
          rawDecision.decidedAgainstMappingDigest !== undefined
            ? rawDecision.decidedAgainstMappingDigest
            : (src?.mappingDigest ?? null),
        decidedAgainstCollectionGeneration:
          rawDecision.decidedAgainstCollectionGeneration !== undefined
            ? rawDecision.decidedAgainstCollectionGeneration
            : params.collection.collectionGeneration,
        decidedAgainstTargetConceptId:
          rawDecision.decidedAgainstTargetConceptId !== undefined
            ? rawDecision.decidedAgainstTargetConceptId
            : targetId,
        decidedAgainstTargetRevision: resolvedTargetRev,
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

export async function attachPendingPromotionManifestToCollection(params: {
  readonly collection: StagingCollectionRecord;
  readonly manifest: StagingPendingPromotionManifest | undefined;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const { pendingPromotionManifest: _prevManifest, ...restCollection } = params.collection;
  const nextDraft: Omit<StagingCollectionRecord, 'contentDigest'> = {
    ...restCollection,
    collectionRevision: params.collection.collectionRevision + 1,
    updatedAtIso: nowIso,
    ...(params.manifest ? { pendingPromotionManifest: params.manifest } : {}),
  };
  const contentDigest = await computeStagingCollectionContentDigest(nextDraft);
  return { ...nextDraft, contentDigest };
}

export async function recordStagingPromotionBatchReceiptOnCollection(params: {
  readonly collection: StagingCollectionRecord;
  readonly receipt: StagingPromotionBatchReceipt;
  readonly rowOutcomes: ReadonlyMap<
    string,
    {
      readonly status: StagingRowPromotionStatus;
      readonly conceptId: string | null;
    }
  >;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const nowIso = params.nowIso ?? params.receipt.committedAtIso;
  const collectionRowIds = new Set(params.collection.rows.map((r) => r.rowId));
  const promotedRowIdSet = new Set<string>();
  for (const rowId of params.receipt.promotedRowIds) {
    if (promotedRowIdSet.has(rowId)) {
      throw new Error(
        `Promotion receipt "${params.receipt.batchId}" contains duplicate promotedRowId "${rowId}".`,
      );
    }
    if (!collectionRowIds.has(rowId)) {
      throw new Error(
        `Promotion receipt "${params.receipt.batchId}" references foreign rowId "${rowId}" not present in collection "${params.collection.collectionId}".`,
      );
    }
    promotedRowIdSet.add(rowId);
  }
  for (const [rowId, outcome] of params.rowOutcomes.entries()) {
    if (!collectionRowIds.has(rowId)) {
      throw new Error(
        `Promotion rowOutcome references foreign rowId "${rowId}" not present in collection "${params.collection.collectionId}".`,
      );
    }
    if (!promotedRowIdSet.has(rowId)) {
      throw new Error(
        `Promotion rowOutcome for "${rowId}" is not listed in receipt "${params.receipt.batchId}" promotedRowIds.`,
      );
    }
    if (
      (outcome.status !== 'promoted-new' && outcome.status !== 'promoted-enriched') ||
      !outcome.conceptId
    ) {
      throw new Error(
        `Promotion rowOutcome for "${rowId}" must have status "promoted-new" or "promoted-enriched" and a non-empty conceptId.`,
      );
    }
  }

  const existingReceipts = params.collection.promotionReceipts ?? [];
  const alreadyRecorded = existingReceipts.some(
    (r) => r.batchId === params.receipt.batchId,
  );
  const appendedReceipts = alreadyRecorded
    ? existingReceipts
    : [...existingReceipts, params.receipt];
  const nextReceipts =
    appendedReceipts.length > MAX_PERSISTED_STAGING_PROMOTION_RECEIPTS
      ? appendedReceipts.slice(
          appendedReceipts.length - MAX_PERSISTED_STAGING_PROMOTION_RECEIPTS,
        )
      : appendedReceipts;

  const nextRows = params.collection.rows.map((row) => {
    const outcome = params.rowOutcomes.get(row.rowId);
    if (!outcome) return row;
    return {
      ...row,
      reconciliationDecision: {
        ...row.reconciliationDecision,
        promotionStatus: outcome.status,
        promotedConceptId: outcome.conceptId,
        promotedBatchId: params.receipt.batchId,
        promotedAtIso: nowIso,
      },
      updatedAtIso: nowIso,
    };
  });

  const recordedBatchIdSet = new Set(nextReceipts.map((r) => r.batchId));
  const currentManifest = params.collection.pendingPromotionManifest;
  const remainingManifestBatches = currentManifest
    ? currentManifest.batches.filter((b) => !recordedBatchIdSet.has(b.batchId))
    : [];
  const nextManifest: StagingPendingPromotionManifest | undefined =
    currentManifest && remainingManifestBatches.length > 0
      ? {
          ...currentManifest,
          batches: remainingManifestBatches,
        }
      : undefined;

  const { pendingPromotionManifest: _prevManifest, ...restCollection } = params.collection;
  const nextDraft: Omit<StagingCollectionRecord, 'contentDigest'> = {
    ...restCollection,
    collectionRevision: params.collection.collectionRevision + 1,
    updatedAtIso: nowIso,
    rows: nextRows,
    promotionReceipts: nextReceipts,
    ...(nextManifest ? { pendingPromotionManifest: nextManifest } : {}),
  };
  const contentDigest = await computeStagingCollectionContentDigest(nextDraft);
  return { ...nextDraft, contentDigest };
}

export function serializeStagingExportEnvelope(envelope: StagingCollectionExportEnvelopeV1): string {
  return canonicalJson(envelope);
}
