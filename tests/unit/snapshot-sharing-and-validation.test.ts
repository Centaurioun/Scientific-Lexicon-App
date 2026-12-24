import { describe, expect, it, vi } from 'vitest';
import { listLibrary } from '@/application/library-lookup';
import { approveChange, proposeChange } from '@/application/library';
import { evaluateChangeOnSnapshot } from '@/domain/changes';
import type { LibraryRepository } from '@/domain/repository';
import * as schema from '@/domain/schema';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  getLibrarySnapshotValidationCount,
  isValidatedLibrarySnapshot,
  parseAndFreezeLibrarySnapshot,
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
  it('skips redundant parseLibrarySnapshot() only for deeply frozen snapshots produced by parseAndFreezeLibrarySnapshot()', async () => {
    const sealed = parseAndFreezeLibrarySnapshot(buildRawSnapshot());
    expect(Object.isFrozen(sealed)).toBe(true);
    expect(Object.isFrozen(sealed.concepts)).toBe(true);
    expect(Object.isFrozen(sealed.concepts[0])).toBe(true);
    expect(Object.isFrozen(sealed.expressions)).toBe(true);
    expect(Object.isFrozen(sealed.expressions[0])).toBe(true);
    expect(isValidatedLibrarySnapshot(sealed)).toBe(true);

    // Attempting to mutate a sealed snapshot throws in strict mode
    expect(() => {
      (sealed.expressions as unknown[]).push(
        createExpressionRecord({
          id: 'e-mutated',
          conceptId: 'missing-concept',
          text: 'illegal',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: TS,
        }),
      );
    }).toThrow(TypeError);

    const parseSpy = vi.spyOn(schema, 'parseLibrarySnapshot');
    const countBefore = getLibrarySnapshotValidationCount();

    const repo: LibraryRepository = {
      snapshot: async () => sealed,
      apply: async () => ({ status: 'invalid', reason: 'not used' }),
    };

    const result = await listLibrary(repo);
    expect(result).toBe(sealed);
    expect(parseSpy).not.toHaveBeenCalled();
    expect(getLibrarySnapshotValidationCount()).toBe(countBefore);

    parseSpy.mockRestore();
  });

  it('does NOT brand mutable parseLibrarySnapshot() results, preventing post-parse mutation from bypassing listLibrary() validation', async () => {
    const mutable = parseLibrarySnapshot(buildRawSnapshot());
    expect(Object.isFrozen(mutable)).toBe(false);
    expect(isValidatedLibrarySnapshot(mutable)).toBe(false);

    // Mutate the parsed snapshot in place to introduce referential corruption (orphan expression)
    mutable.expressions.push(
      createExpressionRecord({
        id: 'e-orphan-mutated',
        conceptId: 'non-existent-concept',
        text: 'corrupted term',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
      }),
    );

    const mutableRepo: LibraryRepository = {
      snapshot: async () => mutable,
      apply: async () => ({ status: 'invalid', reason: 'not used' }),
    };

    // Must fail closed on corrupted mutable snapshot
    await expect(listLibrary(mutableRepo)).rejects.toThrow();

    // Even if a caller freezes the corrupted object afterward, it was not sealed at the trust boundary
    Object.freeze(mutable);
    expect(isValidatedLibrarySnapshot(mutable)).toBe(false);
    await expect(listLibrary(mutableRepo)).rejects.toThrow();
  });

  it('still validates unbranded snapshots returned by untrusted repositories', async () => {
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
    // listLibrary() calls parseLibrarySnapshot() for unbranded repos, which returns a mutable unbranded result
    expect(isValidatedLibrarySnapshot(result)).toBe(false);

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

  it('keeps evaluateChangeOnSnapshot() mutable by default and seals atomically only when freezeNextSnapshot is true', async () => {
    const empty = createEmptySnapshot('22222222-2222-4222-8222-222222222222');
    const proposal = await proposeChange(empty, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-eval-opt',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-eval-opt',
          concept: createConceptRecord({ id: 'c-eval', createdAt: TS }),
          firstExpression: createExpressionRecord({
            id: 'e-eval',
            conceptId: 'c-eval',
            text: 'gingiva',
            language: { kind: 'language', tag: 'en' },
            role: 'preferred',
            createdAt: TS,
          }),
          provenance: createProvenanceRecord({
            id: 'p-eval',
            expressionId: 'e-eval',
            kind: 'manual',
            createdAt: TS,
          }),
        },
      ],
    });
    const approval = approveChange(proposal);

    const defaultOutcome = evaluateChangeOnSnapshot(empty, proposal.payload, approval);
    expect(defaultOutcome.kind).toBe('apply');
    if (defaultOutcome.kind === 'apply') {
      expect(Object.isFrozen(defaultOutcome.nextSnapshot)).toBe(false);
      expect(isValidatedLibrarySnapshot(defaultOutcome.nextSnapshot)).toBe(false);
    }

    const frozenOutcome = evaluateChangeOnSnapshot(empty, proposal.payload, approval, {
      freezeNextSnapshot: true,
    });
    expect(frozenOutcome.kind).toBe('apply');
    if (frozenOutcome.kind === 'apply') {
      expect(Object.isFrozen(frozenOutcome.nextSnapshot)).toBe(true);
      expect(Object.isFrozen(frozenOutcome.nextSnapshot.concepts[0])).toBe(true);
      expect(isValidatedLibrarySnapshot(frozenOutcome.nextSnapshot)).toBe(true);
    }
  });
});
