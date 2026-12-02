import { describe, expect, it } from 'vitest';
import { digest } from '@/domain/changes';
import {
  createBackup,
  MAX_BACKUP_FILE_BYTES,
  parseBackupFileText,
  serializeBackupFile,
  validateBackup,
} from '@/domain/backup';
import { formatExport, selectExportRows } from '@/application/exchange';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture, FIXTURE_GENERATION, provenanceFixture, snapshotFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';

function makeRichSnapshot(): LibrarySnapshot {
  const docText = 'Periodontal TNF-α expression increased.';
  const start = docText.indexOf('TNF-α');
  const end = start + 'TNF-α'.length;

  return snapshotFixture({
    libraryRevision: 2,
    concepts: [conceptFixture('c1', { revision: 1 })],
    expressions: [
      expressionFixture('e1', 'c1', 'TNF-α', { revision: 1 }),
      expressionFixture('e2', 'c1', 'tümör nekroz faktörü alfa', { language: { kind: 'language', tag: 'tr' } }),
    ],
    assertions: [assertionFixture('a1', 'e1', 'TNF-α', 1, TS)],
    provenance: [
      provenanceFixture('p1', 'e1', { kind: 'reviewed-candidate', source: { documentId: 'doc1', runId: 'run1', start, end } }),
      provenanceFixture('p2', 'e2'),
    ],
    documents: [{ id: 'doc1', title: 'Synthetic Study', text: docText, createdAt: TS }],
    runs: [
      {
        id: 'run1',
        documentId: 'doc1',
        algorithmVersion: 's1-grammar-1+s1-boundary-v1',
        libraryRevision: 1,
        createdAt: TS,
        occurrences: [
          {
            id: `occ:${start}:${end}`,
            start,
            end,
            surface: 'TNF-α',
            expressionIds: ['e1'],
            conceptIds: ['c1'],
            state: 'known-form',
            resolvedConceptId: 'c1',
          },
        ],
      },
    ],
    batches: [{ batchId: 'b1', digest: 'a'.repeat(64), appliedRevision: 1, generation: FIXTURE_GENERATION, originSchemaVersion: 2, replayable: true }],
    audit: [
      {
        id: 'audit:b1:op1',
        batchId: 'b1',
        opId: 'op1',
        kind: 'createConcept',
        recordIds: ['c1', 'e1', 'p1'],
        actor: 'local-user',
        approvedAt: TS,
        appliedRevision: 1,
      },
    ],
  });
}

describe('complete portable backup validation (C2)', () => {
  it('accepts the exact earlier v2 staged-import reference shape without changing its original digest', async () => {
    const earlierExternalRef = {
      origin: 'staged-import' as const,
      importFormat: 'csv' as const,
      fileDigest: 'a'.repeat(64),
      mappingDigest: 'b'.repeat(64),
      rowIndex: 7,
      sourceLabel: 'User-reviewed CSV import',
    };
    const snapshot = snapshotFixture({
      libraryRevision: 1,
      concepts: [conceptFixture('c-import')],
      expressions: [expressionFixture('e-import', 'c-import', 'Imported example')],
      provenance: [provenanceFixture('p-import', 'e-import', {
        kind: 'staged-import',
        source: null,
        externalRef: earlierExternalRef,
      })],
    });
    const originalDigest = await digest(snapshot);
    const earlierV2File = JSON.stringify({
      format: 'termforge-backup',
      version: 2,
      scope: 'canonical-library-only',
      snapshot,
      digest: originalDigest,
    });

    const validated = await parseBackupFileText(earlierV2File);
    const migratedProvenance = validated.snapshot.provenance[0];
    expect(migratedProvenance.kind).toBe('staged-import');
    if (migratedProvenance.kind !== 'staged-import') throw new Error('Earlier import provenance changed kind.');
    expect(validated.digest).toBe(originalDigest);
    expect(migratedProvenance.externalRef).toEqual(earlierExternalRef);
    expect(migratedProvenance.externalRef).not.toHaveProperty('rowId');
    expect(migratedProvenance.externalRef).not.toHaveProperty('reviewedAction');
    expect(migratedProvenance.externalRef).not.toHaveProperty('targetConceptId');
  });

  it('creates a termforge-backup v2 envelope and round-trips exact canonical snapshot', async () => {
    const snap = makeRichSnapshot();
    const backup = await createBackup(snap);

    expect(backup.format).toBe('termforge-backup');
    expect(backup.version).toBe(2);
    expect(backup.digest).toMatch(/^[0-9a-f]{64}$/);

    const validated = await validateBackup(JSON.parse(JSON.stringify(backup)));
    expect(validated.snapshot).toEqual(backup.snapshot);
    expect(validated.digest).toBe(backup.digest);
  });

  it('refuses to offer a backup larger than the parser can restore and rejects oversized text before JSON parsing', async () => {
    const largeSnapshot: LibrarySnapshot = {
      ...createEmptySnapshot(),
      documents: Array.from({ length: 90 }, (_, index) => ({
        id: `doc-${index}`,
        title: `Synthetic retained source ${index}`,
        text: 'x'.repeat(200_000),
        createdAt: TS,
      })),
    };
    const backup = await createBackup(largeSnapshot);
    expect(() => serializeBackupFile(backup)).toThrow(/maximum restore size|maximum recoverable backup size/i);

    await expect(parseBackupFileText('x'.repeat(MAX_BACKUP_FILE_BYTES + 1))).rejects.toThrow(
      /maximum parse limit/i,
    );
  });

  it('keeps generated backup size within the restore limit and round-trips a verified snapshot', async () => {
    const backup = await createBackup(makeRichSnapshot());
    const serialized = serializeBackupFile(backup);
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThanOrEqual(MAX_BACKUP_FILE_BYTES);
    const restored = await parseBackupFileText(serialized);
    expect(restored.digest).toBe(backup.digest);
    expect(restored.snapshot).toEqual(backup.snapshot);
  });

  it('rejects wrong digest, unsupported version, unknown fields, non-JSON, presentation exports, duplicate IDs, orphan expressions, bad spans, and invalid history', async () => {
    const snap = makeRichSnapshot();
    const backup = await createBackup(snap);

    // Wrong digest
    await expect(validateBackup({ ...backup, digest: '0'.repeat(64) })).rejects.toThrow(/digest/i);

    // Unsupported future version
    await expect(validateBackup({ ...backup, version: 3 })).rejects.toThrow();

    // Unknown extra field
    await expect(validateBackup({ ...backup, unexpected: true })).rejects.toThrow();

    // Presentation export JSON rejected as backup
    const rows = selectExportRows(snap, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    const presentationExport = JSON.parse(formatExport(rows, 'json'));
    await expect(validateBackup(presentationExport)).rejects.toThrow();

    // Non-JSON value rejected
    await expect(validateBackup({ ...backup, badDate: new Date() })).rejects.toThrow();

    // Duplicate IDs rejected
    const dupSnap: LibrarySnapshot = {
      ...snap,
      concepts: [...snap.concepts, snap.concepts[0]],
    };
    await expect(validateBackup({ ...backup, snapshot: dupSnap })).rejects.toThrow(/duplicate/i);

    // Orphan expression rejected
    const orphanSnap: LibrarySnapshot = {
      ...createEmptySnapshot(),
      libraryRevision: 1,
      expressions: [snap.expressions[0]],
    };
    await expect(validateBackup({ ...backup, snapshot: orphanSnap })).rejects.toThrow(/orphan|concept/i);

    // Invalid retained span surface mismatch rejected
    const badSpanSnap: LibrarySnapshot = {
      ...snap,
      documents: [{ ...snap.documents[0], text: 'Completely different text of same length.' }],
    };
    await expect(validateBackup({ ...backup, snapshot: badSpanSnap })).rejects.toThrow(/slice|surface/i);

    // Invalid history (batch appliedRevision > libraryRevision) rejected
    const badHistSnap: LibrarySnapshot = {
      ...snap,
      batches: [{ batchId: 'b9', digest: 'b'.repeat(64), appliedRevision: 99, generation: FIXTURE_GENERATION, originSchemaVersion: 2, replayable: true }],
    };
    await expect(validateBackup({ ...backup, snapshot: badHistSnap })).rejects.toThrow(/revision/i);
  });
});
