import {
  isExpressionProtected,
  languageUseEquals,
  type Concept,
  type Expression,
  type Provenance,
  type VerificationAssertion,
} from './schema';
import { validateLexicalMetadataForExpression } from './migration';
import type { ChangeOp } from './changes';
import type { ChangeEvaluationWorkingState, HandlerErrorOutcome } from './changes-evaluation-context';

export type CoreChangeOp = Extract<
  ChangeOp,
  {
    kind:
      | 'createConcept'
      | 'addExpression'
      | 'editExpression'
      | 'assertExpression'
      | 'retainDocument'
      | 'deleteRetainedDocument'
      | 'updateConceptMetadata'
      | 'updateExpressionLexicalMetadata'
      | 'revokeAssertion';
  }
>;

export function applyCoreChangeOp(
  state: ChangeEvaluationWorkingState,
  op: CoreChangeOp,
): HandlerErrorOutcome | null {
  const {
    approvedAt,
    concepts,
    expressions,
    assertions,
    provenance,
    evidence,
    domainProfiles,
    documents,
    runs,
    createdConcepts,
    createdExpressions,
    createdAssertions,
    updatedAssertionsMap,
    createdProvenance,
    updatedProvenanceMap,
    createdDocuments,
    createdRuns,
    deletedDocumentIdList,
    deletedRunIdList,
  } = state;

  switch (op.kind) {
    case 'createConcept': {
      if (concepts.has(op.concept.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Concept ID ${op.concept.id} already exists.` } };
      }
      if (expressions.has(op.firstExpression.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Expression ID ${op.firstExpression.id} already exists.` } };
      }
      if (provenance.has(op.provenance.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Provenance ID ${op.provenance.id} already exists.` } };
      }
      const lexCheck = validateLexicalMetadataForExpression(
        op.firstExpression.text,
        op.firstExpression.language,
        op.firstExpression.lexicalMetadata,
      );
      if (!lexCheck.ok) {
        return { kind: 'error', result: { status: 'invalid', reason: lexCheck.reason } };
      }
      concepts.set(op.concept.id, op.concept);
      expressions.set(op.firstExpression.id, op.firstExpression);
      provenance.set(op.provenance.id, op.provenance);
      createdConcepts.push(op.concept);
      createdExpressions.push(op.firstExpression);
      createdProvenance.push(op.provenance);
      state.recordAudit(op, [op.concept.id, op.firstExpression.id, op.provenance.id]);
      return null;
    }

    case 'addExpression': {
      const concept = concepts.get(op.expression.conceptId);
      if (!concept) {
        return { kind: 'error', result: { status: 'invalid', reason: `Concept ${op.expression.conceptId} does not exist.` } };
      }
      if (concept.lifecycleStatus !== 'active') {
        return {
          kind: 'error',
          result: {
            status: 'invalid',
            reason: `Cannot add expression to non-active concept ${concept.id} (${concept.lifecycleStatus}).`,
          },
        };
      }
      if (concept.revision !== op.expectedConceptRevision) {
        return {
          kind: 'error',
          result: {
            status: 'stale',
            reason: `Stale concept ${concept.id} revision: expected ${op.expectedConceptRevision}, current ${concept.revision}.`,
          },
        };
      }
      if (expressions.has(op.expression.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Expression ID ${op.expression.id} already exists.` } };
      }
      if (provenance.has(op.provenance.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Provenance ID ${op.provenance.id} already exists.` } };
      }
      const lexCheck = validateLexicalMetadataForExpression(
        op.expression.text,
        op.expression.language,
        op.expression.lexicalMetadata,
      );
      if (!lexCheck.ok) {
        return { kind: 'error', result: { status: 'invalid', reason: lexCheck.reason } };
      }

      const updatedConcept: Concept = {
        ...concept,
        revision: concept.revision + 1,
        updatedAt: approvedAt,
      };
      state.markConceptUpdated(updatedConcept);
      expressions.set(op.expression.id, op.expression);
      provenance.set(op.provenance.id, op.provenance);
      createdExpressions.push(op.expression);
      createdProvenance.push(op.provenance);
      state.recordAudit(op, [updatedConcept.id, op.expression.id, op.provenance.id]);
      return null;
    }

    case 'editExpression': {
      const existing = expressions.get(op.id);
      if (!existing) {
        return { kind: 'error', result: { status: 'invalid', reason: `Expression ${op.id} does not exist.` } };
      }
      if (existing.revision !== op.expectedRevision) {
        return {
          kind: 'error',
          result: {
            status: 'stale',
            reason: `Stale expression ${op.id} revision: expected ${op.expectedRevision}, current ${existing.revision}.`,
          },
        };
      }
      const concept = concepts.get(existing.conceptId);
      if (!concept) {
        return { kind: 'error', result: { status: 'invalid', reason: `Parent concept ${existing.conceptId} is missing.` } };
      }

      const currentAssertions = Array.from(assertions.values());
      if (isExpressionProtected(existing, currentAssertions)) {
        if (op.text !== existing.text || !languageUseEquals(op.language, existing.language)) {
          return {
            kind: 'error',
            result: {
              status: 'protected',
              reason: `Expression ${op.id} has an active user-confirmed assertion protecting its text and language.`,
            },
          };
        }
      }

      const lexCheck = validateLexicalMetadataForExpression(op.text, op.language, existing.lexicalMetadata);
      if (!lexCheck.ok) {
        return { kind: 'error', result: { status: 'invalid', reason: lexCheck.reason } };
      }

      const updatedExpr: Expression = {
        ...existing,
        revision: existing.revision + 1,
        text: op.text,
        language: op.language,
        role: op.role,
        updatedAt: approvedAt,
      };
      const updatedConcept: Concept = {
        ...concept,
        revision: concept.revision + 1,
        updatedAt: approvedAt,
      };
      state.markExpressionUpdated(updatedExpr);
      state.markConceptUpdated(updatedConcept);
      state.recordAudit(op, [updatedExpr.id, updatedConcept.id]);
      return null;
    }

    case 'assertExpression': {
      const existing = expressions.get(op.id);
      if (!existing) {
        return { kind: 'error', result: { status: 'invalid', reason: `Expression ${op.id} does not exist.` } };
      }
      if (existing.revision !== op.expectedRevision) {
        return {
          kind: 'error',
          result: {
            status: 'stale',
            reason: `Stale expression ${op.id} revision: expected ${op.expectedRevision}, current ${existing.revision}.`,
          },
        };
      }
      if (assertions.has(op.assertion.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Assertion ID ${op.assertion.id} already exists.` } };
      }
      if (op.assertion.value !== existing.text) {
        return {
          kind: 'error',
          result: { status: 'invalid', reason: `Assertion value does not match current expression text for ${op.id}.` },
        };
      }
      if (
        op.assertion.recordRevision !== existing.revision &&
        op.assertion.recordRevision !== existing.revision + 1
      ) {
        return {
          kind: 'error',
          result: {
            status: 'invalid',
            reason: `Assertion recordRevision ${op.assertion.recordRevision} is inconsistent with expression revision ${existing.revision}.`,
          },
        };
      }
      const concept = concepts.get(existing.conceptId);
      if (!concept) {
        return { kind: 'error', result: { status: 'invalid', reason: `Parent concept ${existing.conceptId} is missing.` } };
      }

      const updatedExpr: Expression = {
        ...existing,
        revision: existing.revision + 1,
        updatedAt: approvedAt,
      };
      const updatedConcept: Concept = {
        ...concept,
        revision: concept.revision + 1,
        updatedAt: approvedAt,
      };
      state.markExpressionUpdated(updatedExpr);
      state.markConceptUpdated(updatedConcept);
      assertions.set(op.assertion.id, op.assertion);
      createdAssertions.push(op.assertion);
      state.recordAudit(op, [op.assertion.id, updatedExpr.id, updatedConcept.id]);
      return null;
    }

    case 'retainDocument': {
      if (documents.has(op.document.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Document ID ${op.document.id} already exists.` } };
      }
      if (runs.has(op.run.id)) {
        return { kind: 'error', result: { status: 'conflict', reason: `Run ID ${op.run.id} already exists.` } };
      }
      documents.set(op.document.id, op.document);
      runs.set(op.run.id, op.run);
      createdDocuments.push(op.document);
      createdRuns.push(op.run);
      state.recordAudit(op, [op.document.id, op.run.id]);
      return null;
    }

    case 'deleteRetainedDocument': {
      if (!documents.has(op.id)) {
        return { kind: 'error', result: { status: 'invalid', reason: `Retained document ${op.id} does not exist.` } };
      }
      documents.delete(op.id);
      deletedDocumentIdList.push(op.id);

      const removedRuns: string[] = [];
      for (const [runId, run] of runs.entries()) {
        if (run.documentId === op.id) {
          runs.delete(runId);
          deletedRunIdList.push(runId);
          removedRuns.push(runId);
        }
      }

      const clearedProvIds: string[] = [];
      for (const [provId, prov] of provenance.entries()) {
        if (prov.source && prov.source.documentId === op.id) {
          const cleared: Provenance = { ...prov, source: null };
          provenance.set(provId, cleared);
          updatedProvenanceMap.set(provId, cleared);
          clearedProvIds.push(provId);
        }
      }

      state.recordAudit(op, [op.id, ...removedRuns, ...clearedProvIds]);
      return null;
    }

    case 'updateConceptMetadata': {
      const concept = concepts.get(op.conceptId);
      if (!concept) {
        return { kind: 'error', result: { status: 'invalid', reason: `Concept ${op.conceptId} does not exist.` } };
      }
      if (concept.revision !== op.expectedRevision) {
        return {
          kind: 'error',
          result: {
            status: 'stale',
            reason: `Stale concept ${op.conceptId} revision: expected ${op.expectedRevision}, current ${concept.revision}.`,
          },
        };
      }
      for (const dpId of op.domainProfileIds) {
        if (!domainProfiles.has(dpId)) {
          return { kind: 'error', result: { status: 'invalid', reason: `Unknown domainProfileId ${dpId}.` } };
        }
      }
      for (const def of op.definitions) {
        for (const evId of def.evidenceIds) {
          if (!evidence.has(evId)) {
            return { kind: 'error', result: { status: 'invalid', reason: `Definition ${def.id} references unknown evidence ${evId}.` } };
          }
        }
      }

      const updatedConcept: Concept = {
        ...concept,
        revision: concept.revision + 1,
        labels: op.labels,
        subjectFields: op.subjectFields,
        definitions: op.definitions,
        notes: op.notes,
        domainProfileIds: op.domainProfileIds,
        updatedAt: approvedAt,
      };
      state.markConceptUpdated(updatedConcept);
      state.recordAudit(op, [updatedConcept.id]);
      return null;
    }

    case 'updateExpressionLexicalMetadata': {
      const existing = expressions.get(op.id);
      if (!existing) {
        return { kind: 'error', result: { status: 'invalid', reason: `Expression ${op.id} does not exist.` } };
      }
      if (existing.revision !== op.expectedRevision) {
        return {
          kind: 'error',
          result: {
            status: 'stale',
            reason: `Stale expression ${op.id} revision: expected ${op.expectedRevision}, current ${existing.revision}.`,
          },
        };
      }
      const lexCheck = validateLexicalMetadataForExpression(
        existing.text,
        existing.language,
        op.lexicalMetadata,
      );
      if (!lexCheck.ok) {
        return { kind: 'error', result: { status: 'invalid', reason: lexCheck.reason } };
      }
      const concept = concepts.get(existing.conceptId);
      if (!concept) {
        return { kind: 'error', result: { status: 'invalid', reason: `Parent concept ${existing.conceptId} missing.` } };
      }

      const nextPolicyRev = existing.lexicalMetadata.policyRevision + 1;
      const updatedExpr: Expression = {
        ...existing,
        revision: existing.revision + 1,
        lexicalMetadata: {
          ...op.lexicalMetadata,
          policyRevision: nextPolicyRev,
        },
        updatedAt: approvedAt,
      };
      const updatedConcept: Concept = {
        ...concept,
        revision: concept.revision + 1,
        updatedAt: approvedAt,
      };
      state.markExpressionUpdated(updatedExpr);
      state.markConceptUpdated(updatedConcept);
      state.recordAudit(op, [updatedExpr.id, updatedConcept.id]);
      return null;
    }

    case 'revokeAssertion': {
      const assertion = assertions.get(op.assertionId);
      const expr = expressions.get(op.expressionId);
      if (!assertion || !expr) {
        return { kind: 'error', result: { status: 'invalid', reason: 'Assertion or expression does not exist.' } };
      }
      if (assertion.expressionId !== expr.id) {
        return { kind: 'error', result: { status: 'invalid', reason: 'Assertion does not belong to specified expression.' } };
      }
      if (expr.revision !== op.expectedExpressionRevision) {
        return {
          kind: 'error',
          result: {
            status: 'stale',
            reason: `Stale expression ${expr.id} revision: expected ${op.expectedExpressionRevision}, current ${expr.revision}.`,
          },
        };
      }
      if (assertion.status === 'revoked') {
        return { kind: 'error', result: { status: 'conflict', reason: `Assertion ${assertion.id} is already revoked.` } };
      }
      const concept = concepts.get(expr.conceptId);
      if (!concept) {
        return { kind: 'error', result: { status: 'invalid', reason: `Parent concept ${expr.conceptId} missing.` } };
      }

      const revokedAssertion: VerificationAssertion = {
        ...assertion,
        status: 'revoked',
        revokedAt: approvedAt,
        revocationReason: op.reason,
      };
      assertions.set(revokedAssertion.id, revokedAssertion);
      updatedAssertionsMap.set(revokedAssertion.id, revokedAssertion);

      state.markExpressionUpdated({
        ...expr,
        revision: expr.revision + 1,
        updatedAt: approvedAt,
      });
      state.markConceptUpdated({
        ...concept,
        revision: concept.revision + 1,
        updatedAt: approvedAt,
      });

      state.recordAudit(op, [revokedAssertion.id, expr.id, concept.id]);
      return null;
    }
  }
}
