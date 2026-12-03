import {
  validateBroaderRelationAcyclicity,
  type ConceptRelation,
  type CurationDecision,
  type DomainProfile,
  type EvidenceRecord,
} from './schema';
import { canonicalJson, type ChangeOp } from './changes';
import type { ChangeEvaluationWorkingState, HandlerErrorOutcome } from './changes-evaluation-context';

export type KnowledgeChangeOp = Extract<
  ChangeOp,
  {
    kind:
      | 'upsertRelation'
      | 'setRelationStatus'
      | 'upsertDomainProfile'
      | 'setDomainProfileStatus'
      | 'recordEvidence'
      | 'setEvidenceStatus'
      | 'recordCurationDecision'
      | 'setDecisionStatus';
  }
>;

export function applyKnowledgeChangeOp(
  state: ChangeEvaluationWorkingState,
  op: KnowledgeChangeOp,
): HandlerErrorOutcome | null {
  const {
    approvedAt,
    concepts,
    evidence,
    relations,
    domainProfiles,
    decisions,
    createdEvidence,
    updatedEvidenceMap,
    createdRelations,
    updatedRelationsMap,
    createdDomainProfiles,
    updatedDomainProfilesMap,
    createdDecisions,
    updatedDecisionsMap,
  } = state;

  switch (op.kind) {
    case 'upsertRelation': {
      const existing = relations.get(op.relation.id);
      if (op.expectedRecord === null) {
        if (existing) {
          return {
            kind: 'error',
            result: { status: 'conflict', reason: `Relation ${op.relation.id} already exists; review an update instead.` },
          };
        }
      } else {
        if (!existing) {
          return { kind: 'error', result: { status: 'invalid', reason: `Expected relation ${op.relation.id} no longer exists.` } };
        }
        if (canonicalJson(existing) !== canonicalJson(op.expectedRecord)) {
          return { kind: 'error', result: { status: 'stale', reason: `Relation ${op.relation.id} changed after review.` } };
        }
        if (
          op.relation.id !== existing.id ||
          op.relation.kind !== existing.kind ||
          op.relation.fromConceptId !== existing.fromConceptId ||
          op.relation.toConceptId !== existing.toConceptId ||
          op.relation.createdAt !== existing.createdAt
        ) {
          return {
            kind: 'error',
            result: { status: 'invalid', reason: 'A relation ID cannot be repurposed or have its creation time changed.' },
          };
        }
      }
      if (!concepts.has(op.relation.fromConceptId) || !concepts.has(op.relation.toConceptId)) {
        return { kind: 'error', result: { status: 'invalid', reason: 'Relation references missing concept.' } };
      }
      for (const evId of op.relation.evidenceIds) {
        if (!evidence.has(evId)) {
          return { kind: 'error', result: { status: 'invalid', reason: `Relation references missing evidence ${evId}.` } };
        }
      }
      if (
        op.relation.status === 'active' &&
        Array.from(relations.values()).some(
          (relation) =>
            relation.id !== op.relation.id &&
            relation.status === 'active' &&
            relation.kind === op.relation.kind &&
            relation.fromConceptId === op.relation.fromConceptId &&
            relation.toConceptId === op.relation.toConceptId,
        )
      ) {
        return {
          kind: 'error',
          result: { status: 'conflict', reason: 'An active relation with the same kind and endpoints already exists.' },
        };
      }
      relations.set(op.relation.id, op.relation);
      if (existing) {
        updatedRelationsMap.set(op.relation.id, op.relation);
      } else {
        createdRelations.push(op.relation);
      }
      try {
        validateBroaderRelationAcyclicity(Array.from(relations.values()));
      } catch (err) {
        return {
          kind: 'error',
          result: {
            status: 'invalid',
            reason: err instanceof Error ? err.message : 'Relation would create a cycle.',
          },
        };
      }
      state.recordAudit(op, [op.relation.id, op.relation.fromConceptId, op.relation.toConceptId]);
      return null;
    }

    case 'setRelationStatus': {
      const existing = relations.get(op.id);
      if (!existing) {
        return { kind: 'error', result: { status: 'invalid', reason: `Relation ${op.id} does not exist.` } };
      }
      if (canonicalJson(existing) !== canonicalJson(op.expectedRecord)) {
        return { kind: 'error', result: { status: 'stale', reason: `Relation ${op.id} changed after review.` } };
      }
      const updated: ConceptRelation = {
        ...existing,
        status: op.status,
        updatedAt: approvedAt,
      };
      if (
        updated.status === 'active' &&
        Array.from(relations.values()).some(
          (relation) =>
            relation.id !== updated.id &&
            relation.status === 'active' &&
            relation.kind === updated.kind &&
            relation.fromConceptId === updated.fromConceptId &&
            relation.toConceptId === updated.toConceptId,
        )
      ) {
        return {
          kind: 'error',
          result: { status: 'conflict', reason: 'An active relation with the same kind and endpoints already exists.' },
        };
      }
      relations.set(updated.id, updated);
      updatedRelationsMap.set(updated.id, updated);
      try {
        validateBroaderRelationAcyclicity(Array.from(relations.values()));
      } catch (err) {
        return {
          kind: 'error',
          result: { status: 'invalid', reason: err instanceof Error ? err.message : 'Relation activation causes cycle.' },
        };
      }
      state.recordAudit(op, [updated.id]);
      return null;
    }

    case 'upsertDomainProfile': {
      for (const evId of op.profile.evidenceIds) {
        if (!evidence.has(evId)) {
          return { kind: 'error', result: { status: 'invalid', reason: `DomainProfile references missing evidence ${evId}.` } };
        }
      }
      const existing = domainProfiles.get(op.profile.id);
      if (op.expectedRevision === null) {
        if (existing) {
          return { kind: 'error', result: { status: 'conflict', reason: `DomainProfile ${op.profile.id} already exists.` } };
        }
        if (op.profile.revision !== 0) {
          return { kind: 'error', result: { status: 'invalid', reason: 'New domain profile revision must start at 0.' } };
        }
        domainProfiles.set(op.profile.id, op.profile);
        createdDomainProfiles.push(op.profile);
      } else {
        if (!existing) {
          return { kind: 'error', result: { status: 'invalid', reason: `DomainProfile ${op.profile.id} does not exist.` } };
        }
        if (existing.revision !== op.expectedRevision) {
          return { kind: 'error', result: { status: 'stale', reason: `Stale domain profile ${op.profile.id} revision.` } };
        }
        const updated: DomainProfile = {
          ...op.profile,
          revision: existing.revision + 1,
          createdAt: existing.createdAt,
          updatedAt: approvedAt,
        };
        domainProfiles.set(updated.id, updated);
        updatedDomainProfilesMap.set(updated.id, updated);
      }
      state.recordAudit(op, [op.profile.id]);
      return null;
    }

    case 'setDomainProfileStatus': {
      const existing = domainProfiles.get(op.id);
      if (!existing) {
        return { kind: 'error', result: { status: 'invalid', reason: `DomainProfile ${op.id} does not exist.` } };
      }
      if (existing.revision !== op.expectedRevision) {
        return { kind: 'error', result: { status: 'stale', reason: `Stale domain profile ${op.id} revision.` } };
      }
      const updated: DomainProfile = {
        ...existing,
        revision: existing.revision + 1,
        status: op.status,
        updatedAt: approvedAt,
      };
      domainProfiles.set(updated.id, updated);
      updatedDomainProfilesMap.set(updated.id, updated);
      state.recordAudit(op, [updated.id]);
      return null;
    }

    case 'recordEvidence': {
      if (evidence.has(op.evidence.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Evidence ID ${op.evidence.id} already exists.` } };
      }
      evidence.set(op.evidence.id, op.evidence);
      createdEvidence.push(op.evidence);
      state.recordAudit(op, [op.evidence.id, op.evidence.targetId]);
      return null;
    }

    case 'setEvidenceStatus': {
      const existing = evidence.get(op.id);
      if (!existing) {
        return { kind: 'error', result: { status: 'invalid', reason: `Evidence ${op.id} does not exist.` } };
      }
      if (canonicalJson(existing) !== canonicalJson(op.expectedRecord)) {
        return { kind: 'error', result: { status: 'stale', reason: `Evidence ${op.id} changed after review.` } };
      }
      if (existing.status !== 'active') {
        return {
          kind: 'error',
          result: { status: 'conflict', reason: `Evidence ${op.id} is already historical and cannot be reactivated or changed.` },
        };
      }
      if ((op.status === 'superseded') !== (op.supersededById !== null)) {
        return {
          kind: 'error',
          result: {
            status: 'invalid',
            reason: 'Superseded evidence requires a superseding record; revoked evidence must not name one.',
          },
        };
      }
      if (op.supersededById !== null && !evidence.has(op.supersededById)) {
        return { kind: 'error', result: { status: 'invalid', reason: `Superseding evidence ${op.supersededById} does not exist.` } };
      }
      if (op.supersededById !== null) {
        if (op.supersededById === existing.id) {
          return { kind: 'error', result: { status: 'invalid', reason: 'Evidence cannot supersede itself.' } };
        }
        const successor = evidence.get(op.supersededById)!;
        if (
          successor.status !== 'active' ||
          successor.targetKind !== existing.targetKind ||
          successor.targetId !== existing.targetId ||
          successor.evidenceType !== existing.evidenceType ||
          successor.claimSummary !== existing.claimSummary
        ) {
          return {
            kind: 'error',
            result: { status: 'invalid', reason: 'Superseding evidence must be active and support the same target claim.' },
          };
        }
        const seen = new Set([existing.id]);
        let cursor: EvidenceRecord | undefined = successor;
        while (cursor?.status === 'superseded' && cursor.supersededById !== null) {
          if (seen.has(cursor.id)) {
            return { kind: 'error', result: { status: 'invalid', reason: 'Evidence supersession cycle detected.' } };
          }
          seen.add(cursor.id);
          cursor = evidence.get(cursor.supersededById);
        }
        if (seen.has(successor.id)) {
          return { kind: 'error', result: { status: 'invalid', reason: 'Evidence supersession cycle detected.' } };
        }
      }
      const updated: EvidenceRecord = {
        ...existing,
        status: op.status,
        supersededById: op.supersededById,
        updatedAt: approvedAt,
      };
      evidence.set(updated.id, updated);
      updatedEvidenceMap.set(updated.id, updated);
      state.recordAudit(op, [updated.id]);
      return null;
    }

    case 'recordCurationDecision': {
      if (op.decision.conceptId !== null && !concepts.has(op.decision.conceptId)) {
        return { kind: 'error', result: { status: 'invalid', reason: `Decision references missing concept ${op.decision.conceptId}.` } };
      }
      const existing = decisions.get(op.decision.id);
      if (op.expectedRevision === null) {
        if (existing) {
          return { kind: 'error', result: { status: 'conflict', reason: `Decision ID ${op.decision.id} already exists.` } };
        }
        if (op.decision.revision !== 0) {
          return { kind: 'error', result: { status: 'invalid', reason: 'New decision revision must start at 0.' } };
        }
        decisions.set(op.decision.id, op.decision);
        createdDecisions.push(op.decision);
      } else {
        if (!existing) {
          return { kind: 'error', result: { status: 'invalid', reason: `Decision ${op.decision.id} does not exist.` } };
        }
        if (existing.revision !== op.expectedRevision) {
          return { kind: 'error', result: { status: 'stale', reason: `Stale decision ${op.decision.id} revision.` } };
        }
        const updated: CurationDecision = {
          ...op.decision,
          revision: existing.revision + 1,
          createdAt: existing.createdAt,
          updatedAt: approvedAt,
        };
        decisions.set(updated.id, updated);
        updatedDecisionsMap.set(updated.id, updated);
      }
      state.recordAudit(op, [op.decision.id]);
      return null;
    }

    case 'setDecisionStatus': {
      const existing = decisions.get(op.id);
      if (!existing) {
        return { kind: 'error', result: { status: 'invalid', reason: `Decision ${op.id} does not exist.` } };
      }
      if (existing.revision !== op.expectedRevision) {
        return { kind: 'error', result: { status: 'stale', reason: `Stale decision ${op.id} revision.` } };
      }
      const updated: CurationDecision = {
        ...existing,
        revision: existing.revision + 1,
        status: op.status,
        updatedAt: approvedAt,
      };
      decisions.set(updated.id, updated);
      updatedDecisionsMap.set(updated.id, updated);
      state.recordAudit(op, [updated.id]);
      return null;
    }
  }
}
