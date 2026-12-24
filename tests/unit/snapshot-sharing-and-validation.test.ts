import { describe, expect, it, vi } from 'vitest';
import { listLibrary } from '@/application/library-lookup';
import type { LibraryRepository } from '@/domain/repository';
import * as schema from '@/domain/schema';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  getLibrarySnapshotValidationCount,
  isValidatedLibrarySnapshot,
  parseLibrarySnapshot,
  type LibrarySnapshot,
} from '@/domain/schema';

const TS = '2026-12-01T12:00:00.000Z';

function buildRawSnapshot(): LibrarySnapshot {
  const empty = createEmptySnapshot('11111111-1111-4111-8111-111111111111');
  return {
    ...empty,
    libraryRevision: 1,
    concepts: [createConceptRecord({ id: 'c-1', createdAt: TS })],
    expressions: [
      createExpressionRecord({
        id: 'e-1',
        conceptId: 'c-1',
        text: 'probing depth',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
      }),
    ],
    provenance: [
      createProvenanceRecord({
        id: 'p-1',
        expressionId: 'e-1',
        kind: 'manual',
        createdAt: TS,
      }),
    ],
  };
}

describe('validated snapshot registry and listLibrary() deduplication', () => {
  it('skips redundant parseLibrarySnapshot() when repo.snapshot() returns an already-validated snapshot', async () => {
    const validated = parseLibrarySnapshot(buildRawSnapshot());
    Object.freeze(validated);
    expect(isValidatedLibrarySnapshot(validated)).toBe(true);

    const parseSpy = vi.spyOn(schema, 'parseLibrarySnapshot');
    const countBefore = getLibrarySnapshotValidationCount();

    const repo: LibraryRepository = {
      snapshot: async () => validated,
      apply: async () => ({ status: 'invalid', reason: 'not used' }),
    };

    const result = await listLibrary(repo);
    expect(result).toBe(validated);
    expect(parseSpy).not.toHaveBeenCalled();
    expect(getLibrarySnapshotValidationCount()).toBe(countBefore);

    parseSpy.mockRestore();
  });

  it('still validates snapshots returned by untrusted repositories not produced by parseLibrarySnapshot()', async () => {
    const raw = buildRawSnapshot();
    expect(isValidatedLibrarySnapshot(raw)).toBe(false);

    const parseSpy = vi.spyOn(schema, 'parseLibrarySnapshot');
    const countBefore = getLibrarySnapshotValidationCount();

    const repo: LibraryRepository = {
      snapshot: async () => raw,
      apply: async () => ({ status: 'invalid', reason: 'not used' }),
    };

    const result = await listLibrary(repo);
    expect(result).toEqual(raw);
    expect(parseSpy).toHaveBeenCalledTimes(1);
    expect(getLibrarySnapshotValidationCount()).toBe(countBefore + 1);
    expect(isValidatedLibrarySnapshot(result)).toBe(true);

    parseSpy.mockRestore();
  });

  it('rejects corrupted snapshots from untrusted repositories', async () => {
    const corrupted = {
      ...buildRawSnapshot(),
      expressions: [
        createExpressionRecord({
          id: 'e-orphan',
          conceptId: 'missing-concept',
          text: 'orphan term',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
        }),
      ],
    };

    const repo: LibraryRepository = {
      snapshot: async () => corrupted,
      apply: async () => ({ status: 'invalid', reason: 'not used' }),
    };

    await expect(listLibrary(repo)).rejects.toThrow();
  });
});
