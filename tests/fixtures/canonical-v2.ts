import {
  createAssertionRecord,
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import { migrateLibrarySnapshotV1ToV2 } from '@/domain/migration';
import { parseLibrarySnapshotV1 } from '@/domain/schema-v1';

export const FIXTURE_GENERATION = '00000000-0000-4000-8000-000000000001';
export const FIXTURE_TIMESTAMP = '2026-11-27T00:00:00.000Z';

export const conceptFixture = (id: string, overrides: Partial<Parameters<typeof createConceptRecord>[0]> = {}) =>
  createConceptRecord({ id, createdAt: FIXTURE_TIMESTAMP, ...overrides });

export const expressionFixture = (
  id: string,
  conceptId: string,
  text: string,
  overrides: Partial<Omit<Parameters<typeof createExpressionRecord>[0], 'id' | 'conceptId' | 'text'>> = {},
) => createExpressionRecord({
  id,
  conceptId,
  text,
  language: { kind: 'language', tag: 'en' },
  role: 'preferred',
  createdAt: FIXTURE_TIMESTAMP,
  ...overrides,
});

export const provenanceFixture = (
  id: string,
  expressionId: string,
  overrides: Partial<Omit<Parameters<typeof createProvenanceRecord>[0], 'id' | 'expressionId'>> = {},
) => createProvenanceRecord({ id, expressionId, kind: 'manual', createdAt: FIXTURE_TIMESTAMP, ...overrides });

export const assertionFixture = (
  id: string,
  expressionId: string,
  value: string,
  recordRevision: number,
  assertedAt = FIXTURE_TIMESTAMP,
) => createAssertionRecord({ id, expressionId, value, recordRevision, assertedAt });

export const snapshotFixture = (
  overrides: Partial<LibrarySnapshot> & Pick<LibrarySnapshot, 'concepts' | 'expressions'> = { concepts: [], expressions: [] },
  libraryGeneration = FIXTURE_GENERATION,
): LibrarySnapshot => ({ ...createEmptySnapshot(libraryGeneration), ...overrides, schemaVersion: 2 });

export const legacySnapshotFixtureAsV2 = (input: unknown): LibrarySnapshot => {
  const legacy = parseLibrarySnapshotV1(input);
  const migrated = migrateLibrarySnapshotV1ToV2(legacy, {
    newGeneration: FIXTURE_GENERATION,
    migratedAt: FIXTURE_TIMESTAMP,
    sourceV1Digest: '0000000000000000000000000000000000000000000000000000000000000000',
  });
  return { ...migrated, libraryRevision: legacy.libraryRevision, recoveryHistory: [] };
};
