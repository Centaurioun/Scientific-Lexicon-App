import { describe, expect, it } from 'vitest';
import { approveChange, proposeChange } from '@/application/library';
import { evaluateChangeOnSnapshot } from '@/domain/changes';
import type { ConceptRelation, EvidenceRecord, LibrarySnapshot } from '@/domain/schema';
import { createEmptySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-01T00:00:00.000Z';

const evidence: EvidenceRecord = {
  id: 'ev-1', targetKind: 'concept-metadata', targetId: 'c1', evidenceType: 'user-review',
  claimSummary: 'Reviewed label', sourceLabel: 'Local review', sourceDigest: null,
  referenceKey: null, policyVersion: null, rightsStatus: 'user-authored', status: 'active',
  supersededById: null, createdAt: TS, updatedAt: TS,
};
const relation: ConceptRelation = {
  id: 'rel-1', kind: 'related', fromConceptId: 'c1', toConceptId: 'c2', evidenceIds: [],
  status: 'active', createdAt: TS, updatedAt: TS,
};

function baseSnapshot(): LibrarySnapshot {
  return {
    ...createEmptySnapshot('generation-cas'), libraryRevision: 1,
    concepts: [conceptFixture('c1', { createdAt: TS }), conceptFixture('c2', { createdAt: TS })],
    expressions: [expressionFixture('e1', 'c1', 'one', { createdAt: TS }), expressionFixture('e2', 'c2', 'two', { createdAt: TS })],
    evidence: [evidence], relations: [relation],
  };
}

async function evaluate(snapshot: LibrarySnapshot, ops: unknown[]) {
  const proposal = await proposeChange(snapshot, {
    schemaVersion: 2, libraryGeneration: snapshot.libraryGeneration,
    batchId: `batch-${crypto.randomUUID()}`, baseLibraryRevision: snapshot.libraryRevision,
    ops,
  } as never);
  return evaluateChangeOnSnapshot(snapshot, proposal.payload, approveChange(proposal));
}

describe('B2-05 exact-record compare-and-set', () => {
  it('updates a relation only when the complete reviewed record still matches', async () => {
    const snapshot = baseSnapshot();
    const result = await evaluate(snapshot, [{
      kind: 'setRelationStatus', opId: 'op-rel', id: relation.id, status: 'archived', expectedRecord: relation,
    }]);
    expect(result.kind).toBe('apply');
    if (result.kind === 'apply') expect(result.nextSnapshot.relations[0].status).toBe('archived');
  });

  it('upserts an existing relation with exact-record CAS while preserving identity and creation time', async () => {
    const relationEvidence: EvidenceRecord = { ...evidence, id: 'ev-rel', targetKind: 'relation', targetId: relation.id };
    const snapshot = { ...baseSnapshot(), evidence: [evidence, relationEvidence] };
    const updated = { ...relation, evidenceIds: [relationEvidence.id], updatedAt: '2026-12-01T00:01:00.000Z' };
    const result = await evaluate(snapshot, [{
      kind: 'upsertRelation', opId: 'op-rel-update', relation: updated, expectedRecord: relation,
    }]);
    expect(result.kind).toBe('apply');
    if (result.kind === 'apply') {
      expect(result.nextSnapshot.relations[0]).toMatchObject({
        id: relation.id, createdAt: relation.createdAt, updatedAt: updated.updatedAt,
        kind: relation.kind, evidenceIds: [relationEvidence.id],
      });
    }
  });

  it('rejects a changed field with the same timestamp even when the library revision is current', async () => {
    const snapshot = baseSnapshot();
    const stale = { ...relation, evidenceIds: ['different-evidence'] };
    const result = await evaluate(snapshot, [{
      kind: 'setRelationStatus', opId: 'op-rel-stale', id: relation.id, status: 'archived', expectedRecord: stale,
    }]);
    expect(result.kind).toBe('error');
  });

  it('rejects missing expected records for relation and evidence status mutations', async () => {
    const snapshot = baseSnapshot();
    await expect(evaluate(snapshot, [{
      kind: 'setRelationStatus', opId: 'op-rel-missing', id: relation.id, status: 'archived',
    }])).rejects.toThrow();
    await expect(evaluate(snapshot, [{
      kind: 'setEvidenceStatus', opId: 'op-ev-missing', id: evidence.id, status: 'revoked', supersededById: null,
    }])).rejects.toThrow();
  });

  it('revokes or supersedes only a matching active evidence claim', async () => {
    const snapshot = baseSnapshot();
    const revoked = await evaluate(snapshot, [{
      kind: 'setEvidenceStatus', opId: 'op-revoke', id: evidence.id, status: 'revoked',
      supersededById: null, expectedRecord: evidence,
    }]);
    expect(revoked.kind).toBe('apply');

    const successor: EvidenceRecord = { ...evidence, id: 'ev-2' };
    const withSuccessor = { ...snapshot, evidence: [...snapshot.evidence, successor] };
    const superseded = await evaluate(withSuccessor, [{
      kind: 'setEvidenceStatus', opId: 'op-supersede', id: evidence.id, status: 'superseded',
      supersededById: successor.id, expectedRecord: evidence,
    }]);
    expect(superseded.kind).toBe('apply');
  });

  it('rejects evidence self-supersession and broader-relation cycles', async () => {
    const snapshot = baseSnapshot();
    const selfSupersede = await evaluate(snapshot, [{
      kind: 'setEvidenceStatus', opId: 'op-self-supersede', id: evidence.id,
      status: 'superseded', supersededById: evidence.id, expectedRecord: evidence,
    }]);
    expect(selfSupersede.kind).toBe('error');

    const broaderSnapshot = {
      ...snapshot,
      relations: [{ ...relation, kind: 'broader' as const }],
    };
    const cycle = await evaluate(broaderSnapshot, [{
      kind: 'upsertRelation', opId: 'op-cycle',
      relation: { ...relation, id: 'rel-cycle', kind: 'broader', fromConceptId: 'c2', toConceptId: 'c1' },
      expectedRecord: null,
    }]);
    expect(cycle.kind).toBe('error');
  });

  it('rejects stale evidence fields and a CAS failure atomically rejects a multi-operation batch', async () => {
    const snapshot = baseSnapshot();
    const staleEvidence = { ...evidence, sourceLabel: 'Changed without timestamp' };
    const result = await evaluate(snapshot, [
      { kind: 'recordEvidence', opId: 'op-new-evidence', evidence: { ...evidence, id: 'ev-new' } },
      { kind: 'setEvidenceStatus', opId: 'op-stale-evidence', id: evidence.id, status: 'revoked', supersededById: null, expectedRecord: staleEvidence },
    ]);
    expect(result.kind).toBe('error');
    expect(snapshot.evidence.map((record) => record.id)).toEqual(['ev-1']);
  });

  it('creates relations only against an absent target ID and rejects duplicate-ID creation', async () => {
    const snapshot = baseSnapshot();
    const added = { ...relation, id: 'rel-new', fromConceptId: 'c2', toConceptId: 'c1' };
    const create = await evaluate(snapshot, [{
      kind: 'upsertRelation', opId: 'op-create', relation: added, expectedRecord: null,
    }]);
    expect(create.kind).toBe('apply');
    const duplicate = await evaluate(snapshot, [{
      kind: 'upsertRelation', opId: 'op-duplicate', relation, expectedRecord: null,
    }]);
    expect(duplicate.kind).toBe('error');
  });

  it('rejects duplicate active relation tuples on create and reactivation', async () => {
    const duplicate = await evaluate(baseSnapshot(), [{
      kind: 'upsertRelation', opId: 'op-duplicate-edge',
      relation: { ...relation, id: 'rel-new-edge' }, expectedRecord: null,
    }]);
    expect(duplicate.kind).toBe('error');

    const archivedDuplicate = { ...relation, id: 'rel-archived', status: 'archived' as const };
    const snapshot = { ...baseSnapshot(), relations: [relation, archivedDuplicate] };
    const reactivated = await evaluate(snapshot, [{
      kind: 'setRelationStatus', opId: 'op-reactivate-edge', id: archivedDuplicate.id,
      status: 'active', expectedRecord: archivedDuplicate,
    }]);
    expect(reactivated.kind).toBe('error');
  });
});
