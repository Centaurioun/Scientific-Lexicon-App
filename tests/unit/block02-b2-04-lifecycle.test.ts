import { describe, expect, it } from 'vitest';
import { approveChange, proposeChange } from '@/application/library';
import { evaluateChangeOnSnapshot } from '@/domain/changes';
import type { LibrarySnapshot } from '@/domain/schema';
import { createEmptySnapshot } from '@/domain/schema';
import { assertionFixture, conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-01T00:00:00.000Z';

function snapshot(): LibrarySnapshot {
  return {
    ...createEmptySnapshot('generation-lifecycle'),
    libraryRevision: 4,
    concepts: [conceptFixture('c1', { createdAt: TS }), conceptFixture('c2', { createdAt: TS })],
    expressions: [
      expressionFixture('e1', 'c1', 'alpha', { createdAt: TS }),
      expressionFixture('e2', 'c1', 'alpha alternate', { createdAt: TS }),
      expressionFixture('e3', 'c2', 'beta', { createdAt: TS }),
    ],
    provenance: [provenanceFixture('p1', 'e1', { createdAt: TS })],
  };
}

async function evaluate(current: LibrarySnapshot, ops: unknown[]) {
  const proposal = await proposeChange(current, {
    schemaVersion: 2,
    libraryGeneration: current.libraryGeneration,
    batchId: `batch-${crypto.randomUUID()}`,
    baseLibraryRevision: current.libraryRevision,
    ops,
  } as never);
  return evaluateChangeOnSnapshot(current, proposal.payload, approveChange(proposal));
}

describe('B2-04 reviewed lifecycle operations', () => {
  it('archives a concept and its active expressions while preserving identities and provenance', async () => {
    const current = snapshot();
    const result = await evaluate(current, [{
      kind: 'setConceptLifecycle', opId: 'op-archive', id: 'c1', expectedRevision: 0,
      lifecycleStatus: 'archived', reactivateExpressionIds: [], acknowledgeProtectedImpact: false,
    }]);
    expect(result.kind).toBe('apply');
    if (result.kind === 'apply') {
      expect(result.nextSnapshot.concepts.find((c) => c.id === 'c1')?.lifecycleStatus).toBe('archived');
      expect(result.nextSnapshot.expressions.filter((e) => e.conceptId === 'c1').every((e) => e.lifecycleStatus === 'archived')).toBe(true);
      expect(result.nextSnapshot.expressions.map((e) => e.id)).toEqual(current.expressions.map((e) => e.id));
      expect(result.nextSnapshot.provenance).toEqual(current.provenance);
    }
  });

  it('moves an expression without changing its ID, provenance, text, or language', async () => {
    const current = snapshot();
    const result = await evaluate(current, [{
      kind: 'moveExpression', opId: 'op-move', expressionId: 'e1', expectedExpressionRevision: 0,
      fromConceptId: 'c1', expectedFromConceptRevision: 0, toConceptId: 'c2', expectedToConceptRevision: 0,
      acknowledgeProtectedImpact: false,
    }]);
    expect(result.kind).toBe('apply');
    if (result.kind === 'apply') {
      expect(result.nextSnapshot.expressions.find((e) => e.id === 'e1')).toMatchObject({ id: 'e1', conceptId: 'c2', text: 'alpha', language: { kind: 'language', tag: 'en' } });
      expect(result.nextSnapshot.provenance).toEqual(current.provenance);
    }
  });

  it('requires explicit acknowledgment before moving or merging protected expressions', async () => {
    const current = snapshot();
    current.assertions.push(assertionFixture('a1', 'e1', 'alpha', 0, TS));
    const move = await evaluate(current, [{
      kind: 'moveExpression', opId: 'op-protected-move', expressionId: 'e1', expectedExpressionRevision: 0,
      fromConceptId: 'c1', expectedFromConceptRevision: 0, toConceptId: 'c2', expectedToConceptRevision: 0,
      acknowledgeProtectedImpact: false,
    }]);
    expect(move.kind).toBe('error');
    const merge = await evaluate(current, [{
      kind: 'mergeConcepts', opId: 'op-protected-merge', sourceConceptId: 'c1', expectedSourceRevision: 0,
      targetConceptId: 'c2', expectedTargetRevision: 0, duplicateStrategy: 'keep-distinct', acknowledgeProtectedImpact: false,
    }]);
    expect(merge.kind).toBe('error');
  });

  it('rejects a lifecycle proposal when its target revision is stale', async () => {
    const current = snapshot();
    const result = await evaluate(current, [{
      kind: 'setExpressionLifecycle', opId: 'op-stale', id: 'e1', expectedRevision: 9,
      expectedConceptRevision: 0, lifecycleStatus: 'archived', acknowledgeProtectedImpact: false,
    }]);
    expect(result.kind).toBe('error');
    expect(current.expressions.find((e) => e.id === 'e1')?.lifecycleStatus).toBe('active');
  });
});
