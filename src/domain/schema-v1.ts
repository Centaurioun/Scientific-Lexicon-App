import { z } from 'zod';
import { MAX_BACKUP_FILE_BYTES } from './processing-limits';

const UTC_ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

function compareCodeUnitsV1(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isPlainObjectV1(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function serializeCanonicalV1(value: unknown, seen: Set<object>): string {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Non-finite numbers (NaN/Infinity) are not valid canonical JSON');
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (kind !== 'object') {
    throw new Error(`Value of type "${kind}" is not valid canonical JSON`);
  }

  const obj = value as object;
  if (seen.has(obj)) {
    throw new Error('Circular structure is not valid canonical JSON');
  }

  if (Array.isArray(value)) {
    seen.add(obj);
    const items = value.map((item) => serializeCanonicalV1(item, seen));
    seen.delete(obj);
    return `[${items.join(',')}]`;
  }

  if (!isPlainObjectV1(value)) {
    throw new Error('Non-plain object instances (such as Date/Map/Set) are not valid canonical JSON');
  }

  seen.add(obj);
  const keys = Object.keys(value).sort(compareCodeUnitsV1);
  const pairs: string[] = [];
  for (const key of keys) {
    const propVal = value[key];
    if (propVal === undefined) {
      throw new Error(`Property "${key}" has undefined value, which is not valid canonical JSON`);
    }
    pairs.push(`${JSON.stringify(key)}:${serializeCanonicalV1(propVal, seen)}`);
  }
  seen.delete(obj);
  return `{${pairs.join(',')}}`;
}

export function canonicalJsonV1(value: unknown): string {
  return serializeCanonicalV1(value, new Set());
}

export async function digestV1(value: unknown): Promise<string> {
  const json = canonicalJsonV1(value);
  const bytes = new TextEncoder().encode(json);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hashArray = new Uint8Array(hashBuffer);
  let hex = '';
  for (let i = 0; i < hashArray.length; i += 1) {
    hex += hashArray[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function deepFreezeV1<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    if (!Object.isFrozen(value)) {
      Object.freeze(value);
    }
    const entries = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
    for (const item of entries) {
      deepFreezeV1(item);
    }
  }
  return value;
}

function cloneAndFreezeJsonV1<T>(value: T): T {
  const cloned = JSON.parse(canonicalJsonV1(value)) as T;
  return deepFreezeV1(cloned);
}

const OpaqueIdV1Schema = z
  .string()
  .min(1, 'ID must not be empty')
  .max(256, 'ID exceeds maximum length')
  .refine((value) => value.trim() === value && value.length > 0, 'ID must not have leading or trailing whitespace')
  .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), 'ID must not contain control characters');

const RevisionV1Schema = z
  .number()
  .int('Revision must be an integer')
  .min(0, 'Revision must be nonnegative')
  .refine((value) => Number.isSafeInteger(value), 'Revision must be a safe integer');

const UtcIsoTimestampV1Schema = z
  .string()
  .refine((value) => UTC_ISO_REGEX.test(value) && !Number.isNaN(Date.parse(value)), 'Timestamp must be valid UTC ISO 8601');

const NonBlankTextV1Schema = z
  .string()
  .min(1, 'Text must not be empty')
  .refine((value) => value.trim().length > 0, 'Text must not be whitespace-only');

const Sha256HexV1Schema = z
  .string()
  .refine((value) => SHA256_HEX_REGEX.test(value), 'Digest must be 64 lowercase hexadecimal characters');

export const LanguageTagV1Schema = z.enum(['en', 'en-US', 'en-GB', 'tr']);
export const LanguageUseV1Schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('language'), tag: LanguageTagV1Schema }).strict(),
  z.object({ kind: z.literal('shared') }).strict(),
  z.object({ kind: z.literal('undetermined') }).strict(),
]);

export const ExpressionRoleV1Schema = z.enum([
  'preferred',
  'alternative',
  'abbreviation',
  'acronym',
  'orthographic',
  'morphological',
  'historical',
  'nonpreferred',
  'unspecified',
]);

export const ConceptV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    revision: RevisionV1Schema,
    createdAt: UtcIsoTimestampV1Schema,
    updatedAt: UtcIsoTimestampV1Schema,
  })
  .strict();
export type ConceptV1 = z.infer<typeof ConceptV1Schema>;

export const ExpressionV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    conceptId: OpaqueIdV1Schema,
    revision: RevisionV1Schema,
    text: NonBlankTextV1Schema,
    language: LanguageUseV1Schema,
    role: ExpressionRoleV1Schema,
    createdAt: UtcIsoTimestampV1Schema,
    updatedAt: UtcIsoTimestampV1Schema,
  })
  .strict();
export type ExpressionV1 = z.infer<typeof ExpressionV1Schema>;

export const VerificationAssertionV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    expressionId: OpaqueIdV1Schema,
    field: z.literal('text'),
    value: NonBlankTextV1Schema,
    recordRevision: RevisionV1Schema,
    kind: z.literal('user-confirmed'),
    actor: z.literal('local-user'),
    assertedAt: UtcIsoTimestampV1Schema,
  })
  .strict();
export type VerificationAssertionV1 = z.infer<typeof VerificationAssertionV1Schema>;

export const ProvenanceSourceV1Schema = z
  .object({
    documentId: OpaqueIdV1Schema,
    runId: OpaqueIdV1Schema,
    start: RevisionV1Schema,
    end: RevisionV1Schema,
  })
  .strict()
  .refine((source) => source.end > source.start, 'Provenance source span end must exceed start');
export type ProvenanceSourceV1 = z.infer<typeof ProvenanceSourceV1Schema>;

export const ProvenanceV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    expressionId: OpaqueIdV1Schema,
    kind: z.enum(['manual', 'reviewed-candidate']),
    createdAt: UtcIsoTimestampV1Schema,
    source: ProvenanceSourceV1Schema.nullable(),
  })
  .strict();
export type ProvenanceV1 = z.infer<typeof ProvenanceV1Schema>;

export const OccurrenceV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    start: RevisionV1Schema,
    end: RevisionV1Schema,
    surface: NonBlankTextV1Schema,
    expressionIds: z.array(OpaqueIdV1Schema),
    conceptIds: z.array(OpaqueIdV1Schema),
    state: z.enum(['known-form', 'new-candidate', 'possible-new-form', 'ambiguous']),
    resolvedConceptId: OpaqueIdV1Schema.nullable(),
  })
  .strict()
  .refine((occ) => occ.end > occ.start, 'Occurrence end must exceed start')
  .refine((occ) => occ.surface.length === occ.end - occ.start, 'Occurrence surface length must match UTF-16 span')
  .refine((occ) => new Set(occ.expressionIds).size === occ.expressionIds.length, 'Occurrence expressionIds must be unique')
  .refine((occ) => new Set(occ.conceptIds).size === occ.conceptIds.length, 'Occurrence conceptIds must be unique');
export type OccurrenceV1 = z.infer<typeof OccurrenceV1Schema>;

export const RetainedDocumentV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    text: z.string().min(1, 'Retained document text must not be empty'),
    title: NonBlankTextV1Schema,
    createdAt: UtcIsoTimestampV1Schema,
  })
  .strict();
export type RetainedDocumentV1 = z.infer<typeof RetainedDocumentV1Schema>;

export const RetainedRunV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    documentId: OpaqueIdV1Schema,
    algorithmVersion: NonBlankTextV1Schema,
    libraryRevision: RevisionV1Schema,
    createdAt: UtcIsoTimestampV1Schema,
    occurrences: z.array(OccurrenceV1Schema),
  })
  .strict();
export type RetainedRunV1 = z.infer<typeof RetainedRunV1Schema>;

export const AppliedBatchV1Schema = z
  .object({
    batchId: OpaqueIdV1Schema,
    digest: Sha256HexV1Schema,
    appliedRevision: RevisionV1Schema,
  })
  .strict();
export type AppliedBatchV1 = z.infer<typeof AppliedBatchV1Schema>;

export const ChangeOpKindV1Schema = z.enum([
  'createConcept',
  'addExpression',
  'editExpression',
  'assertExpression',
  'retainDocument',
  'deleteRetainedDocument',
]);

export const AuditEntryV1Schema = z
  .object({
    id: OpaqueIdV1Schema,
    batchId: OpaqueIdV1Schema,
    opId: OpaqueIdV1Schema,
    kind: ChangeOpKindV1Schema,
    recordIds: z.array(OpaqueIdV1Schema),
    actor: z.literal('local-user'),
    approvedAt: UtcIsoTimestampV1Schema,
    appliedRevision: RevisionV1Schema,
  })
  .strict();
export type AuditEntryV1 = z.infer<typeof AuditEntryV1Schema>;

export const LibrarySnapshotV1BaseSchema = z
  .object({
    schemaVersion: z.literal(1),
    libraryRevision: RevisionV1Schema,
    concepts: z.array(ConceptV1Schema),
    expressions: z.array(ExpressionV1Schema),
    assertions: z.array(VerificationAssertionV1Schema),
    provenance: z.array(ProvenanceV1Schema),
    documents: z.array(RetainedDocumentV1Schema),
    runs: z.array(RetainedRunV1Schema),
    batches: z.array(AppliedBatchV1Schema),
    audit: z.array(AuditEntryV1Schema),
  })
  .strict();
export type LibrarySnapshotV1 = z.infer<typeof LibrarySnapshotV1BaseSchema>;

function assertUniqueIdsV1<T>(items: readonly T[], keyOf: (item: T) => string, label: string): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item);
    if (map.has(key)) {
      throw new Error(`Duplicate ${label} ID: ${key}`);
    }
    map.set(key, item);
  }
  return map;
}

export function validateLibrarySnapshotV1Integrity(snapshot: LibrarySnapshotV1): void {
  const conceptsById = assertUniqueIdsV1(snapshot.concepts, (c) => c.id, 'concept');
  const expressionsById = assertUniqueIdsV1(snapshot.expressions, (e) => e.id, 'expression');
  assertUniqueIdsV1(snapshot.assertions, (a) => a.id, 'assertion');
  assertUniqueIdsV1(snapshot.provenance, (p) => p.id, 'provenance');
  const documentsById = assertUniqueIdsV1(snapshot.documents, (d) => d.id, 'document');
  const runsById = assertUniqueIdsV1(snapshot.runs, (r) => r.id, 'run');
  const batchesById = assertUniqueIdsV1(snapshot.batches, (b) => b.batchId, 'batch');
  assertUniqueIdsV1(snapshot.audit, (a) => a.id, 'audit');
  assertUniqueIdsV1(snapshot.audit, (a) => a.opId, 'audit opId');

  const expressionsPerConcept = new Map<string, number>();
  for (const expr of snapshot.expressions) {
    if (!conceptsById.has(expr.conceptId)) {
      throw new Error(`Orphan expression ${expr.id} references missing concept ${expr.conceptId}`);
    }
    expressionsPerConcept.set(expr.conceptId, (expressionsPerConcept.get(expr.conceptId) ?? 0) + 1);
  }

  for (const concept of snapshot.concepts) {
    if ((expressionsPerConcept.get(concept.id) ?? 0) < 1) {
      throw new Error(`Concept ${concept.id} must have at least one expression`);
    }
  }

  for (const assertion of snapshot.assertions) {
    const expr = expressionsById.get(assertion.expressionId);
    if (!expr) {
      throw new Error(`Assertion ${assertion.id} references missing expression ${assertion.expressionId}`);
    }
    if (assertion.recordRevision > expr.revision) {
      throw new Error(
        `Assertion ${assertion.id} recordRevision ${assertion.recordRevision} exceeds expression revision ${expr.revision}`,
      );
    }
  }

  const runSpans = new Map<string, Set<string>>();
  for (const run of snapshot.runs) {
    const doc = documentsById.get(run.documentId);
    if (!doc) {
      throw new Error(`Retained run ${run.id} references missing document ${run.documentId}`);
    }
    if (run.libraryRevision > snapshot.libraryRevision) {
      throw new Error(
        `Retained run ${run.id} libraryRevision ${run.libraryRevision} exceeds snapshot libraryRevision ${snapshot.libraryRevision}`,
      );
    }
    const seenOccIds = new Set<string>();
    const spans = new Set<string>();
    for (const occ of run.occurrences) {
      if (seenOccIds.has(occ.id)) {
        throw new Error(`Duplicate occurrence ID ${occ.id} in run ${run.id}`);
      }
      seenOccIds.add(occ.id);

      const spanKey = `${occ.start}:${occ.end}`;
      if (spans.has(spanKey)) {
        throw new Error(`Duplicate occurrence span ${spanKey} in run ${run.id}`);
      }
      spans.add(spanKey);

      if (occ.end > doc.text.length) {
        throw new Error(`Occurrence ${occ.id} span [${occ.start}, ${occ.end}) exceeds document length`);
      }
      if (doc.text.slice(occ.start, occ.end) !== occ.surface) {
        throw new Error(`Occurrence ${occ.id} surface does not match document slice at [${occ.start}, ${occ.end})`);
      }
      for (const exprId of occ.expressionIds) {
        if (!expressionsById.has(exprId)) {
          throw new Error(`Occurrence ${occ.id} references missing expression ${exprId}`);
        }
      }
      for (const conceptId of occ.conceptIds) {
        if (!conceptsById.has(conceptId)) {
          throw new Error(`Occurrence ${occ.id} references missing concept ${conceptId}`);
        }
      }
      if (occ.resolvedConceptId !== null && !conceptsById.has(occ.resolvedConceptId)) {
        throw new Error(`Occurrence ${occ.id} resolvedConceptId references missing concept ${occ.resolvedConceptId}`);
      }
    }
    runSpans.set(run.id, spans);
  }

  for (const prov of snapshot.provenance) {
    if (!expressionsById.has(prov.expressionId)) {
      throw new Error(`Provenance ${prov.id} references missing expression ${prov.expressionId}`);
    }
    if (prov.source !== null) {
      const doc = documentsById.get(prov.source.documentId);
      if (!doc) {
        throw new Error(`Provenance ${prov.id} source references missing document ${prov.source.documentId}`);
      }
      const run = runsById.get(prov.source.runId);
      if (!run || run.documentId !== doc.id) {
        throw new Error(`Provenance ${prov.id} source references invalid or mismatched run ${prov.source.runId}`);
      }
      if (prov.source.end > doc.text.length) {
        throw new Error(`Provenance ${prov.id} source span exceeds document length`);
      }
      const spans = runSpans.get(run.id);
      if (!spans || !spans.has(`${prov.source.start}:${prov.source.end}`)) {
        throw new Error(`Provenance ${prov.id} source span does not match any occurrence in run ${run.id}`);
      }
    }
  }

  for (const batch of snapshot.batches) {
    if (batch.appliedRevision > snapshot.libraryRevision) {
      throw new Error(
        `Batch ${batch.batchId} appliedRevision ${batch.appliedRevision} exceeds libraryRevision ${snapshot.libraryRevision}`,
      );
    }
  }

  for (const entry of snapshot.audit) {
    const batch = batchesById.get(entry.batchId);
    if (!batch) {
      throw new Error(`Audit entry ${entry.id} references missing batch ${entry.batchId}`);
    }
    if (entry.appliedRevision !== batch.appliedRevision) {
      throw new Error(
        `Audit entry ${entry.id} appliedRevision ${entry.appliedRevision} does not match batch revision ${batch.appliedRevision}`,
      );
    }
  }
}

export function sortSnapshotCollectionsV1(snapshot: LibrarySnapshotV1): LibrarySnapshotV1 {
  return {
    schemaVersion: 1,
    libraryRevision: snapshot.libraryRevision,
    concepts: [...snapshot.concepts].sort((a, b) => compareCodeUnitsV1(a.id, b.id)),
    expressions: [...snapshot.expressions].sort((a, b) => compareCodeUnitsV1(a.id, b.id)),
    assertions: [...snapshot.assertions].sort((a, b) => compareCodeUnitsV1(a.id, b.id)),
    provenance: [...snapshot.provenance].sort((a, b) => compareCodeUnitsV1(a.id, b.id)),
    documents: [...snapshot.documents].sort((a, b) => compareCodeUnitsV1(a.id, b.id)),
    runs: [...snapshot.runs].sort((a, b) => compareCodeUnitsV1(a.id, b.id)),
    batches: [...snapshot.batches].sort((a, b) => compareCodeUnitsV1(a.batchId, b.batchId)),
    audit: [...snapshot.audit].sort((a, b) => compareCodeUnitsV1(a.id, b.id)),
  };
}

export function createEmptySnapshotV1(): LibrarySnapshotV1 {
  return {
    schemaVersion: 1,
    libraryRevision: 0,
    concepts: [],
    expressions: [],
    assertions: [],
    provenance: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
  };
}

export function parseLibrarySnapshotV1(input: unknown): LibrarySnapshotV1 {
  const parsed = LibrarySnapshotV1BaseSchema.parse(input);
  validateLibrarySnapshotV1Integrity(parsed);
  return sortSnapshotCollectionsV1(parsed);
}

export const BACKUP_FORMAT_V1 = 'termforge-backup' as const;
export const BACKUP_VERSION_V1 = 1 as const;

export const BackupEnvelopeV1Schema = z
  .object({
    format: z.literal(BACKUP_FORMAT_V1),
    version: z.literal(BACKUP_VERSION_V1),
    snapshot: LibrarySnapshotV1BaseSchema,
    digest: Sha256HexV1Schema,
  })
  .strict();

export type BackupEnvelopeV1 = z.infer<typeof BackupEnvelopeV1Schema>;

export async function createBackupV1(snapshot: LibrarySnapshotV1): Promise<BackupEnvelopeV1> {
  const validatedSnapshot = parseLibrarySnapshotV1(snapshot);
  const frozenSnapshot = cloneAndFreezeJsonV1(validatedSnapshot);
  const snapshotDigest = await digestV1(frozenSnapshot);
  return Object.freeze({
    format: BACKUP_FORMAT_V1,
    version: BACKUP_VERSION_V1,
    snapshot: frozenSnapshot,
    digest: snapshotDigest,
  });
}

export async function validateBackupV1(input: unknown): Promise<BackupEnvelopeV1> {
  canonicalJsonV1(input);
  const envelope = BackupEnvelopeV1Schema.parse(input);
  const validatedSnapshot = parseLibrarySnapshotV1(envelope.snapshot);
  const recomputedDigest = await digestV1(validatedSnapshot);
  if (recomputedDigest !== envelope.digest) {
    throw new Error(
      `Backup v1 SHA-256 digest mismatch: expected ${envelope.digest}, computed ${recomputedDigest}.`,
    );
  }
  return cloneAndFreezeJsonV1({
    format: BACKUP_FORMAT_V1,
    version: BACKUP_VERSION_V1,
    snapshot: validatedSnapshot,
    digest: recomputedDigest,
  });
}

export function serializeBackupV1File(backup: BackupEnvelopeV1): string {
  const serialized = JSON.stringify(backup, null, 2);
  if (serialized.length > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup v1 exceeds the ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB maximum restore size.`,
    );
  }
  const bytes = new TextEncoder().encode(serialized).byteLength;
  if (bytes > MAX_BACKUP_FILE_BYTES) {
    throw new Error(
      `Backup v1 is ${(bytes / (1024 * 1024)).toFixed(2)} MiB; maximum recoverable backup size is ${(MAX_BACKUP_FILE_BYTES / (1024 * 1024)).toFixed(0)} MiB.`,
    );
  }
  return serialized;
}
