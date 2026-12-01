import {
  createBackupV1,
  createEmptySnapshotV1,
  parseLibrarySnapshotV1,
  type BackupEnvelopeV1,
  type LibrarySnapshotV1,
} from './schema-v1';

const T0 = '2026-12-01T00:00:00.000Z';
const T1 = '2026-12-01T00:01:00.000Z';
const T2 = '2026-12-01T00:02:00.000Z';

const RETAINED_DOC_TEXT =
  '🧬 Synthetic cohort: TNF-α and Na+/K+-ATPase regulate bağışıklık sistemi; PD may denote periodontal disease or Parkinson disease.';

const TNF_START = RETAINED_DOC_TEXT.indexOf('TNF-α');
const TNF_END = TNF_START + 'TNF-α'.length;
const BAG_START = RETAINED_DOC_TEXT.indexOf('bağışıklık sistemi');
const BAG_END = BAG_START + 'bağışıklık sistemi'.length;
const PD_START = RETAINED_DOC_TEXT.indexOf('PD');
const PD_END = PD_START + 'PD'.length;

/**
 * Frozen synthetic legacy v1 physical library fixture covering:
 * - Multiple concepts (bilingual EN/TR, shared symbol, homonyms "PD")
 * - Unicode + emoji UTF-16 offset preservation
 * - Active user-confirmed assertion on "TNF-α" and "bağışıklık sistemi"
 * - Retained source document, run, occurrences, and exact span provenance pointer
 * - Multiple historical v1 batches & audit entries
 */
export function buildFrozenLegacyV1PopulatedSnapshot(): LibrarySnapshotV1 {
  return parseLibrarySnapshotV1({
    schemaVersion: 1,
    libraryRevision: 3,
    concepts: [
      { id: 'v1-c-tnf', revision: 1, createdAt: T0, updatedAt: T1 },
      { id: 'v1-c-immune', revision: 1, createdAt: T0, updatedAt: T2 },
      { id: 'v1-c-pd-perio', revision: 0, createdAt: T1, updatedAt: T1 },
      { id: 'v1-c-pd-parkinson', revision: 0, createdAt: T1, updatedAt: T1 },
    ],
    expressions: [
      {
        id: 'v1-e-tnf',
        conceptId: 'v1-c-tnf',
        revision: 1,
        text: 'TNF-α',
        language: { kind: 'shared' },
        role: 'preferred',
        createdAt: T0,
        updatedAt: T1,
      },
      {
        id: 'v1-e-atpase',
        conceptId: 'v1-c-tnf',
        revision: 0,
        text: 'Na+/K+-ATPase',
        language: { kind: 'shared' },
        role: 'alternative',
        createdAt: T0,
        updatedAt: T0,
      },
      {
        id: 'v1-e-immune-en',
        conceptId: 'v1-c-immune',
        revision: 0,
        text: 'immune system',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: T0,
        updatedAt: T0,
      },
      {
        id: 'v1-e-immune-tr',
        conceptId: 'v1-c-immune',
        revision: 1,
        text: 'bağışıklık sistemi',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        createdAt: T0,
        updatedAt: T2,
      },
      {
        id: 'v1-e-pd-1',
        conceptId: 'v1-c-pd-perio',
        revision: 0,
        text: 'PD',
        language: { kind: 'language', tag: 'en' },
        role: 'abbreviation',
        createdAt: T1,
        updatedAt: T1,
      },
      {
        id: 'v1-e-pd-2',
        conceptId: 'v1-c-pd-parkinson',
        revision: 0,
        text: 'PD',
        language: { kind: 'language', tag: 'en' },
        role: 'abbreviation',
        createdAt: T1,
        updatedAt: T1,
      },
    ],
    assertions: [
      {
        id: 'v1-a-tnf',
        expressionId: 'v1-e-tnf',
        field: 'text',
        value: 'TNF-α',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: T1,
      },
      {
        id: 'v1-a-immune-tr',
        expressionId: 'v1-e-immune-tr',
        field: 'text',
        value: 'bağışıklık sistemi',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: T2,
      },
    ],
    provenance: [
      {
        id: 'v1-p-tnf',
        expressionId: 'v1-e-tnf',
        kind: 'reviewed-candidate',
        createdAt: T0,
        source: {
          documentId: 'v1-doc-1',
          runId: 'v1-run-1',
          start: TNF_START,
          end: TNF_END,
        },
      },
      {
        id: 'v1-p-atpase',
        expressionId: 'v1-e-atpase',
        kind: 'manual',
        createdAt: T0,
        source: null,
      },
      {
        id: 'v1-p-immune-en',
        expressionId: 'v1-e-immune-en',
        kind: 'manual',
        createdAt: T0,
        source: null,
      },
      {
        id: 'v1-p-immune-tr',
        expressionId: 'v1-e-immune-tr',
        kind: 'reviewed-candidate',
        createdAt: T2,
        source: {
          documentId: 'v1-doc-1',
          runId: 'v1-run-1',
          start: BAG_START,
          end: BAG_END,
        },
      },
      {
        id: 'v1-p-pd-1',
        expressionId: 'v1-e-pd-1',
        kind: 'manual',
        createdAt: T1,
        source: null,
      },
      {
        id: 'v1-p-pd-2',
        expressionId: 'v1-e-pd-2',
        kind: 'manual',
        createdAt: T1,
        source: null,
      },
    ],
    documents: [
      {
        id: 'v1-doc-1',
        title: 'Frozen Legacy v1 Synthetic Cohort',
        text: RETAINED_DOC_TEXT,
        createdAt: T0,
      },
    ],
    runs: [
      {
        id: 'v1-run-1',
        documentId: 'v1-doc-1',
        algorithmVersion: 's2-grammar-2',
        libraryRevision: 2,
        createdAt: T2,
        occurrences: [
          {
            id: 'v1-occ-tnf',
            start: TNF_START,
            end: TNF_END,
            surface: 'TNF-α',
            expressionIds: ['v1-e-tnf'],
            conceptIds: ['v1-c-tnf'],
            state: 'known-form',
            resolvedConceptId: 'v1-c-tnf',
          },
          {
            id: 'v1-occ-bag',
            start: BAG_START,
            end: BAG_END,
            surface: 'bağışıklık sistemi',
            expressionIds: ['v1-e-immune-tr'],
            conceptIds: ['v1-c-immune'],
            state: 'known-form',
            resolvedConceptId: 'v1-c-immune',
          },
          {
            id: 'v1-occ-pd',
            start: PD_START,
            end: PD_END,
            surface: 'PD',
            expressionIds: ['v1-e-pd-1', 'v1-e-pd-2'],
            conceptIds: ['v1-c-pd-perio', 'v1-c-pd-parkinson'],
            state: 'ambiguous',
            resolvedConceptId: null,
          },
        ],
      },
    ],
    batches: [
      {
        batchId: 'v1-batch-1',
        digest: '1111111111111111111111111111111111111111111111111111111111111111',
        appliedRevision: 1,
      },
      {
        batchId: 'v1-batch-2',
        digest: '2222222222222222222222222222222222222222222222222222222222222222',
        appliedRevision: 2,
      },
      {
        batchId: 'v1-batch-3',
        digest: '3333333333333333333333333333333333333333333333333333333333333333',
        appliedRevision: 3,
      },
    ],
    audit: [
      {
        id: 'audit:v1-batch-1:op-1',
        batchId: 'v1-batch-1',
        opId: 'op-1',
        kind: 'createConcept',
        recordIds: ['v1-c-tnf', 'v1-e-tnf', 'v1-p-tnf'],
        actor: 'local-user',
        approvedAt: T0,
        appliedRevision: 1,
      },
      {
        id: 'audit:v1-batch-2:op-2',
        batchId: 'v1-batch-2',
        opId: 'op-2',
        kind: 'assertExpression',
        recordIds: ['v1-a-tnf', 'v1-e-tnf', 'v1-c-tnf'],
        actor: 'local-user',
        approvedAt: T1,
        appliedRevision: 2,
      },
      {
        id: 'audit:v1-batch-3:op-3',
        batchId: 'v1-batch-3',
        opId: 'op-3',
        kind: 'assertExpression',
        recordIds: ['v1-a-immune-tr', 'v1-e-immune-tr', 'v1-c-immune'],
        actor: 'local-user',
        approvedAt: T2,
        appliedRevision: 3,
      },
    ],
  });
}

export function buildFrozenLegacyV1EmptySnapshot(): LibrarySnapshotV1 {
  return createEmptySnapshotV1();
}

export async function buildFrozenLegacyV1Backup(): Promise<BackupEnvelopeV1> {
  return createBackupV1(buildFrozenLegacyV1PopulatedSnapshot());
}

export async function buildFrozenLegacyV1EmptyBackup(): Promise<BackupEnvelopeV1> {
  return createBackupV1(buildFrozenLegacyV1EmptySnapshot());
}

export function buildMaliciousLegacyV1Variants(validBackup: BackupEnvelopeV1): {
  readonly tamperedDigest: unknown;
  readonly orphanExpression: unknown;
  readonly brokenSpanSlice: unknown;
  readonly futureSchemaVersion: unknown;
  readonly extraUnknownField: unknown;
} {
  return {
    tamperedDigest: {
      ...validBackup,
      digest: '0'.repeat(64),
    },
    orphanExpression: {
      ...validBackup,
      snapshot: {
        ...validBackup.snapshot,
        expressions: [
          ...validBackup.snapshot.expressions,
          {
            id: 'v1-e-orphan',
            conceptId: 'v1-c-missing',
            revision: 0,
            text: 'orphan term',
            language: { kind: 'language', tag: 'en' },
            role: 'preferred',
            createdAt: T0,
            updatedAt: T0,
          },
        ],
      },
    },
    brokenSpanSlice: {
      ...validBackup,
      snapshot: {
        ...validBackup.snapshot,
        runs: [
          {
            ...validBackup.snapshot.runs[0],
            occurrences: [
              {
                ...validBackup.snapshot.runs[0].occurrences[0],
                surface: 'WRONG',
              },
            ],
          },
        ],
      },
    },
    futureSchemaVersion: {
      ...validBackup,
      version: 99,
      snapshot: {
        ...validBackup.snapshot,
        schemaVersion: 99,
      },
    },
    extraUnknownField: {
      ...validBackup,
      unexpectedInjection: true,
    },
  };
}
