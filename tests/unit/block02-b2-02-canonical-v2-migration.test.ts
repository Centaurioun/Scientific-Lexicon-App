import { describe, expect, it } from 'vitest';
import {
  buildFrozenLegacyV1Backup,
  buildFrozenLegacyV1EmptyBackup,
  buildFrozenLegacyV1PopulatedSnapshot,
  buildMaliciousLegacyV1Variants,
} from '@/domain/block02-legacy-v1-fixtures';
import {
  digestV1,
  parseLibrarySnapshotV1,
  validateBackupV1,
} from '@/domain/schema-v1';
import {
  CANONICAL_SCHEMA_VERSION,
  createEmptySnapshot,
  parseLibrarySnapshot,
} from '@/domain/schema';
import { migrateLibrarySnapshotV1ToV2 } from '@/domain/migration';
import {
  digest,
  evaluateChangeOnSnapshot,
  parseChangePayload,
} from '@/domain/changes';
import { createBackup, validateAnyBackup } from '@/domain/backup';

describe('B2-02: Strict Canonical v2 Schema, Legacy v1 Discrimination, Migration & Generation Identity', () => {
  it('validates frozen legacy v1 backup with exact digest and rejects malicious variants', async () => {
    const v1Snap = buildFrozenLegacyV1PopulatedSnapshot();
    const v1Backup = await buildFrozenLegacyV1Backup();
    const validated = await validateBackupV1(v1Backup);
    expect(validated.version).toBe(1);
    expect(validated.digest).toBe(await digestV1(parseLibrarySnapshotV1(v1Snap)));

    const emptyBackup = await buildFrozenLegacyV1EmptyBackup();
    const validatedEmpty = await validateBackupV1(emptyBackup);
    expect(validatedEmpty.snapshot.concepts).toHaveLength(0);

    const hostile = buildMaliciousLegacyV1Variants(v1Backup);
    await expect(validateBackupV1(hostile.tamperedDigest)).rejects.toThrow(/digest/i);
    await expect(validateBackupV1(hostile.orphanExpression)).rejects.toThrow();
    await expect(validateBackupV1(hostile.brokenSpanSlice)).rejects.toThrow();
    await expect(validateBackupV1(hostile.futureSchemaVersion)).rejects.toThrow();
    await expect(validateBackupV1(hostile.extraUnknownField)).rejects.toThrow();
  });

  it('strictly discriminates v1 vs v2: active v2 parser rejects v1 snapshot and v1 payload', () => {
    expect(CANONICAL_SCHEMA_VERSION).toBe(2);
    const v1Snap = buildFrozenLegacyV1PopulatedSnapshot();
    expect(() => parseLibrarySnapshot(v1Snap)).toThrow();

    const emptyV2 = createEmptySnapshot('gen-alpha-001');
    expect(emptyV2.schemaVersion).toBe(2);
    expect(emptyV2.libraryGeneration).toBe('gen-alpha-001');

    // Unbound v1 ChangePayload must be rejected by active v2 parseChangePayload
    expect(() =>
      parseChangePayload({
        schemaVersion: 1,
        batchId: 'b1',
        baseLibraryRevision: 0,
        ops: [],
      }),
    ).toThrow();
  });

  it('migrates frozen populated v1 snapshot to strict v2 preserving exact IDs, Unicode, spans, assertions, runs, and non-replayable batches without inventing facts', async () => {
    const v1Snap = buildFrozenLegacyV1PopulatedSnapshot();
    const v1Backup = await buildFrozenLegacyV1Backup();

    const migrated = migrateLibrarySnapshotV1ToV2(v1Snap, {
      newGeneration: 'gen-migrated-001',
      migratedAt: '2026-12-01T05:00:00.000Z',
      sourceV1Digest: v1Backup.digest,
    });

    const parsed = parseLibrarySnapshot(migrated);
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.libraryGeneration).toBe('gen-migrated-001');
    expect(parsed.libraryRevision).toBe(v1Snap.libraryRevision + 1);
    expect(parsed.concepts.map((c) => c.id)).toEqual(v1Snap.concepts.map((c) => c.id));
    expect(parsed.expressions.map((e) => [e.id, e.text])).toEqual(
      v1Snap.expressions.map((e) => [e.id, e.text]),
    );
    // Migration never invents definitions, domains, or morphology classes
    for (const c of parsed.concepts) {
      expect(c.lifecycleStatus).toBe('active');
      expect(c.mergedIntoConceptId).toBeNull();
      expect(c.definitions).toEqual([]);
      expect(c.labels).toEqual([]);
      expect(c.notes).toBe('');
    }
    for (const e of parsed.expressions) {
      expect(e.lifecycleStatus).toBe('active');
      expect(e.lexicalMetadata.classKind).toBe('unknown');
      expect(e.lexicalMetadata.allowlistedAlternates).toEqual([]);
      expect(e.lexicalMetadata.blockedForms).toEqual([]);
    }
    // Historical assertions preserved active; batches preserved non-replayable
    expect(parsed.assertions.every((a) => a.status === 'active')).toBe(true);
    expect(parsed.batches.every((b) => b.originSchemaVersion === 1 && b.replayable === false)).toBe(true);
    expect(parsed.runs[0].occurrences).toEqual(v1Snap.runs[0].occurrences);
    expect(parsed.provenance[0].source).toEqual(v1Snap.provenance[0].source);
    expect(parsed.recoveryHistory).toHaveLength(1);
    expect(parsed.recoveryHistory[0].kind).toBe('migrated-v1');
    expect(parsed.recoveryHistory[0].sourceBackupDigest).toBe(v1Backup.digest);

    // Backup v2 roundtrip & version dispatch
    const v2Backup = await createBackup(parsed);
    expect(v2Backup.version).toBe(2);
    const dispatchedV1 = await validateAnyBackup(v1Backup);
    const dispatchedV2 = await validateAnyBackup(v2Backup);
    expect(dispatchedV1.version).toBe(1);
    expect(dispatchedV2.version).toBe(2);
  });

  it('rejects cross-generation proposals BEFORE batch replay and revision checks, and blocks migrated v1 batch replay', async () => {
    const v1Snap = buildFrozenLegacyV1PopulatedSnapshot();
    const v1Backup = await buildFrozenLegacyV1Backup();
    const migrated = migrateLibrarySnapshotV1ToV2(v1Snap, {
      newGeneration: 'gen-live-2',
      migratedAt: '2026-12-01T05:00:00.000Z',
      sourceV1Digest: v1Backup.digest,
    });

    // Cross-generation payload targeting identical revision must fail as stale
    const wrongGenPayload = parseChangePayload({
      schemaVersion: 2,
      libraryGeneration: 'gen-old-1',
      batchId: 'batch-cross-gen',
      baseLibraryRevision: migrated.libraryRevision,
      ops: [
        {
          kind: 'updateConceptMetadata',
          opId: 'op-cross-gen',
          conceptId: 'v1-c-tnf',
          expectedRevision: 1,
          labels: [{ language: { kind: 'language', tag: 'en' }, text: 'TNF alpha' }],
          subjectFields: ['immunology'],
          definitions: [],
          notes: '',
          domainProfileIds: [],
        },
      ],
    });
    const wrongGenDigest = await digest(wrongGenPayload);
    const resWrongGen = evaluateChangeOnSnapshot(migrated, wrongGenPayload, {
      batchId: wrongGenPayload.batchId,
      libraryGeneration: wrongGenPayload.libraryGeneration,
      digest: wrongGenDigest,
      actor: 'local-user',
      approvedAt: '2026-12-01T05:05:00.000Z',
    });
    expect(resWrongGen.kind).toBe('error');
    if (resWrongGen.kind === 'error') {
      expect(resWrongGen.result.status).toBe('stale');
    }

    // Reusing historical migrated v1 batchId inside live generation must fail as conflict (never replay)
    const migratedBatchIdPayload = parseChangePayload({
      schemaVersion: 2,
      libraryGeneration: migrated.libraryGeneration,
      batchId: 'v1-batch-1',
      baseLibraryRevision: migrated.libraryRevision,
      ops: [
        {
          kind: 'updateConceptMetadata',
          opId: 'op-new-unique',
          conceptId: 'v1-c-tnf',
          expectedRevision: 1,
          labels: [],
          subjectFields: [],
          definitions: [],
          notes: 'note',
          domainProfileIds: [],
        },
      ],
    });
    const migratedBatchDigest = await digest(migratedBatchIdPayload);
    const resReplayMigrated = evaluateChangeOnSnapshot(migrated, migratedBatchIdPayload, {
      batchId: 'v1-batch-1',
      libraryGeneration: migrated.libraryGeneration,
      digest: migratedBatchDigest,
      actor: 'local-user',
      approvedAt: '2026-12-01T05:06:00.000Z',
    });
    expect(resReplayMigrated.kind).toBe('error');
    if (resReplayMigrated.kind === 'error') {
      expect(resReplayMigrated.result.status).toBe('conflict');
    }
  });
});
