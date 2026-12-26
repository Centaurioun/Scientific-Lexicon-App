import {
  CANONICAL_SCHEMA_VERSION,
  parseAndFreezeLibrarySnapshot,
  parseLibrarySnapshot,
  type AuditEntry,
  type Concept,
  type ConceptRelation,
  type CurationDecision,
  type DomainProfile,
  type EvidenceRecord,
  type Expression,
  type LibrarySnapshot,
  type Provenance,
  type RetainedDocument,
  type RetainedRun,
  type VerificationAssertion,
} from './schema';
import type { Approval, ApplyResult, ChangeOp, ChangePayload, TransitionOutcome } from './changes';

export type HandlerErrorOutcome = {
  kind: 'error';
  result: Exclude<ApplyResult, { status: 'applied' | 'replay' }>;
};

export interface ChangeEvaluationWorkingState {
  readonly batchId: string;
  readonly approvedAt: string;
  readonly nextRevision: number;
  readonly concepts: Map<string, Concept>;
  readonly expressions: Map<string, Expression>;
  readonly assertions: Map<string, VerificationAssertion>;
  readonly provenance: Map<string, Provenance>;
  readonly evidence: Map<string, EvidenceRecord>;
  readonly relations: Map<string, ConceptRelation>;
  readonly domainProfiles: Map<string, DomainProfile>;
  readonly decisions: Map<string, CurationDecision>;
  readonly documents: Map<string, RetainedDocument>;
  readonly runs: Map<string, RetainedRun>;
  readonly createdConcepts: Concept[];
  readonly updatedConceptsMap: Map<string, Concept>;
  readonly deletedConceptIds: Set<string>;
  readonly createdExpressions: Expression[];
  readonly updatedExpressionsMap: Map<string, Expression>;
  readonly deletedExpressionIds: Set<string>;
  readonly createdAssertions: VerificationAssertion[];
  readonly updatedAssertionsMap: Map<string, VerificationAssertion>;
  readonly createdProvenance: Provenance[];
  readonly updatedProvenanceMap: Map<string, Provenance>;
  readonly deletedProvenanceIds: Set<string>;
  readonly createdEvidence: EvidenceRecord[];
  readonly updatedEvidenceMap: Map<string, EvidenceRecord>;
  readonly createdRelations: ConceptRelation[];
  readonly updatedRelationsMap: Map<string, ConceptRelation>;
  readonly createdDomainProfiles: DomainProfile[];
  readonly updatedDomainProfilesMap: Map<string, DomainProfile>;
  readonly createdDecisions: CurationDecision[];
  readonly updatedDecisionsMap: Map<string, CurationDecision>;
  readonly createdDocuments: RetainedDocument[];
  readonly createdRuns: RetainedRun[];
  readonly deletedDocumentIdList: string[];
  readonly deletedRunIdList: string[];
  readonly newAuditEntries: AuditEntry[];
  markConceptUpdated(concept: Concept): void;
  markExpressionUpdated(expression: Expression): void;
  recordAudit(op: ChangeOp, recordIds: string[]): void;
}

export function createChangeEvaluationWorkingState(
  currentSnapshot: LibrarySnapshot,
  payload: ChangePayload,
  approval: Approval,
  nextRevision: number,
): ChangeEvaluationWorkingState {
  const concepts = new Map(currentSnapshot.concepts.map((c) => [c.id, { ...c }]));
  const expressions = new Map(
    currentSnapshot.expressions.map((e) => [
      e.id,
      {
        ...e,
        lexicalMetadata: {
          ...e.lexicalMetadata,
          allowlistedAlternates: [...e.lexicalMetadata.allowlistedAlternates],
          blockedForms: [...e.lexicalMetadata.blockedForms],
        },
      },
    ]),
  );
  const assertions = new Map(currentSnapshot.assertions.map((a) => [a.id, { ...a }]));
  const provenance = new Map(
    currentSnapshot.provenance.map((p) => [
      p.id,
      {
        ...p,
        source: p.source ? { ...p.source } : null,
        externalRef: p.externalRef ? { ...p.externalRef } : null,
      },
    ]),
  );
  const evidence = new Map(currentSnapshot.evidence.map((ev) => [ev.id, { ...ev }]));
  const relations = new Map(
    currentSnapshot.relations.map((r) => [r.id, { ...r, evidenceIds: [...r.evidenceIds] }]),
  );
  const domainProfiles = new Map(
    currentSnapshot.domainProfiles.map((dp) => [
      dp.id,
      { ...dp, domainTags: [...dp.domainTags], evidenceIds: [...dp.evidenceIds] },
    ]),
  );
  const decisions = new Map(currentSnapshot.decisions.map((d) => [d.id, { ...d }]));
  const documents = new Map(currentSnapshot.documents.map((d) => [d.id, { ...d }]));
  const runs = new Map(currentSnapshot.runs.map((r) => [r.id, { ...r }]));

  const createdConcepts: Concept[] = [];
  const updatedConceptsMap = new Map<string, Concept>();
  const deletedConceptIds = new Set<string>();
  const createdExpressions: Expression[] = [];
  const updatedExpressionsMap = new Map<string, Expression>();
  const deletedExpressionIds = new Set<string>();
  const createdAssertions: VerificationAssertion[] = [];
  const updatedAssertionsMap = new Map<string, VerificationAssertion>();
  const createdProvenance: Provenance[] = [];
  const updatedProvenanceMap = new Map<string, Provenance>();
  const deletedProvenanceIds = new Set<string>();
  const createdEvidence: EvidenceRecord[] = [];
  const updatedEvidenceMap = new Map<string, EvidenceRecord>();
  const createdRelations: ConceptRelation[] = [];
  const updatedRelationsMap = new Map<string, ConceptRelation>();
  const createdDomainProfiles: DomainProfile[] = [];
  const updatedDomainProfilesMap = new Map<string, DomainProfile>();
  const createdDecisions: CurationDecision[] = [];
  const updatedDecisionsMap = new Map<string, CurationDecision>();
  const createdDocuments: RetainedDocument[] = [];
  const createdRuns: RetainedRun[] = [];
  const deletedDocumentIdList: string[] = [];
  const deletedRunIdList: string[] = [];
  const newAuditEntries: AuditEntry[] = [];

  return {
    batchId: payload.batchId,
    approvedAt: approval.approvedAt,
    nextRevision,
    concepts,
    expressions,
    assertions,
    provenance,
    evidence,
    relations,
    domainProfiles,
    decisions,
    documents,
    runs,
    createdConcepts,
    updatedConceptsMap,
    deletedConceptIds,
    createdExpressions,
    updatedExpressionsMap,
    deletedExpressionIds,
    createdAssertions,
    updatedAssertionsMap,
    createdProvenance,
    updatedProvenanceMap,
    deletedProvenanceIds,
    createdEvidence,
    updatedEvidenceMap,
    createdRelations,
    updatedRelationsMap,
    createdDomainProfiles,
    updatedDomainProfilesMap,
    createdDecisions,
    updatedDecisionsMap,
    createdDocuments,
    createdRuns,
    deletedDocumentIdList,
    deletedRunIdList,
    newAuditEntries,
    markConceptUpdated(c: Concept) {
      concepts.set(c.id, c);
      updatedConceptsMap.set(c.id, c);
    },
    markExpressionUpdated(e: Expression) {
      expressions.set(e.id, e);
      updatedExpressionsMap.set(e.id, e);
    },
    recordAudit(op: ChangeOp, recordIds: string[]) {
      newAuditEntries.push({
        id: `audit:${payload.batchId}:${op.opId}`,
        batchId: payload.batchId,
        opId: op.opId,
        kind: op.kind,
        recordIds,
        actor: 'local-user',
        approvedAt: approval.approvedAt,
        appliedRevision: nextRevision,
      });
    },
  };
}

export function finalizeTransitionOutcome(
  currentSnapshot: LibrarySnapshot,
  payload: ChangePayload,
  approval: Approval,
  state: ChangeEvaluationWorkingState,
  options?: { readonly freezeNextSnapshot?: boolean },
): TransitionOutcome {
  const {
    nextRevision,
    concepts,
    expressions,
    assertions,
    provenance,
    evidence,
    relations,
    domainProfiles,
    decisions,
    documents,
    runs,
    createdConcepts,
    updatedConceptsMap,
    deletedConceptIds,
    createdExpressions,
    updatedExpressionsMap,
    deletedExpressionIds,
    createdAssertions,
    updatedAssertionsMap,
    createdProvenance,
    updatedProvenanceMap,
    deletedProvenanceIds,
    createdEvidence,
    updatedEvidenceMap,
    createdRelations,
    updatedRelationsMap,
    createdDomainProfiles,
    updatedDomainProfilesMap,
    createdDecisions,
    updatedDecisionsMap,
    createdDocuments,
    createdRuns,
    deletedDocumentIdList,
    deletedRunIdList,
    newAuditEntries,
  } = state;

  const candidateSnapshot: LibrarySnapshot = {
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    libraryGeneration: currentSnapshot.libraryGeneration,
    libraryRevision: nextRevision,
    concepts: Array.from(concepts.values()),
    expressions: Array.from(expressions.values()),
    assertions: Array.from(assertions.values()),
    provenance: Array.from(provenance.values()),
    evidence: Array.from(evidence.values()),
    relations: Array.from(relations.values()),
    domainProfiles: Array.from(domainProfiles.values()),
    decisions: Array.from(decisions.values()),
    documents: Array.from(documents.values()),
    runs: Array.from(runs.values()),
    batches: [
      ...currentSnapshot.batches,
      {
        batchId: payload.batchId,
        digest: approval.digest,
        appliedRevision: nextRevision,
        generation: currentSnapshot.libraryGeneration,
        originSchemaVersion: CANONICAL_SCHEMA_VERSION,
        replayable: true,
      },
    ],
    audit: [...currentSnapshot.audit, ...newAuditEntries],
    recoveryHistory: [...currentSnapshot.recoveryHistory],
  };

  let validated: LibrarySnapshot;
  try {
    validated = options?.freezeNextSnapshot
      ? parseAndFreezeLibrarySnapshot(candidateSnapshot)
      : parseLibrarySnapshot(candidateSnapshot);
  } catch (error) {
    return {
      kind: 'error',
      result: {
        status: 'invalid',
        reason: error instanceof Error ? error.message : 'Resulting snapshot failed integrity validation.',
      },
    };
  }

  return {
    kind: 'apply',
    nextSnapshot: validated,
    nextRevision,
    generation: currentSnapshot.libraryGeneration,
    newAuditEntries,
    deletedDocumentIdList,
    deletedRunIdList,
    deletedConceptIdList: Array.from(deletedConceptIds),
    deletedExpressionIdList: Array.from(deletedExpressionIds),
    deletedProvenanceIdList: Array.from(deletedProvenanceIds),
    createdConcepts: createdConcepts
      .filter((c) => concepts.has(c.id))
      .map((created) => concepts.get(created.id) ?? created),
    updatedConcepts: Array.from(updatedConceptsMap.values()).filter(
      (c) => !createdConcepts.some((created) => created.id === c.id) && !deletedConceptIds.has(c.id),
    ),
    createdExpressions: createdExpressions
      .filter((e) => expressions.has(e.id))
      .map((created) => expressions.get(created.id) ?? created),
    updatedExpressions: Array.from(updatedExpressionsMap.values()).filter(
      (e) => !createdExpressions.some((created) => created.id === e.id) && !deletedExpressionIds.has(e.id),
    ),
    createdAssertions: createdAssertions.map((a) => assertions.get(a.id) ?? a),
    updatedAssertions: Array.from(updatedAssertionsMap.values()).filter(
      (a) => !createdAssertions.some((created) => created.id === a.id),
    ),
    createdProvenance: createdProvenance
      .filter((p) => provenance.has(p.id))
      .map((created) => provenance.get(created.id) ?? created),
    updatedProvenance: Array.from(updatedProvenanceMap.values()).filter(
      (p) => !createdProvenance.some((created) => created.id === p.id) && !deletedProvenanceIds.has(p.id),
    ),
    createdEvidence: createdEvidence.map((ev) => evidence.get(ev.id) ?? ev),
    updatedEvidence: Array.from(updatedEvidenceMap.values()).filter(
      (ev) => !createdEvidence.some((created) => created.id === ev.id),
    ),
    createdRelations: createdRelations.map((r) => relations.get(r.id) ?? r),
    updatedRelations: Array.from(updatedRelationsMap.values()).filter(
      (r) => !createdRelations.some((created) => created.id === r.id),
    ),
    createdDomainProfiles: createdDomainProfiles.map((dp) => domainProfiles.get(dp.id) ?? dp),
    updatedDomainProfiles: Array.from(updatedDomainProfilesMap.values()).filter(
      (dp) => !createdDomainProfiles.some((created) => created.id === dp.id),
    ),
    createdDecisions: createdDecisions.map((d) => decisions.get(d.id) ?? d),
    updatedDecisions: Array.from(updatedDecisionsMap.values()).filter(
      (d) => !createdDecisions.some((created) => created.id === d.id),
    ),
    createdDocuments: createdDocuments.filter((created) => documents.has(created.id)),
    createdRuns: createdRuns.filter((created) => runs.has(created.id)),
  };
}
