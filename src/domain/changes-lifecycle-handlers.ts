import {
  formatLanguageUse,
  isExpressionProtected,
  validateMergeRedirectAcyclicity,
  type Concept,
  type Expression,
} from './schema';
import type { ChangeOp } from './changes';
import type { ChangeEvaluationWorkingState, HandlerErrorOutcome } from './changes-evaluation-context';

export type LifecycleChangeOp = Extract<
  ChangeOp,
  {
    kind:
      | 'setExpressionLifecycle'
      | 'setConceptLifecycle'
      | 'moveExpression'
      | 'mergeConcepts'
      | 'deleteUnreferencedRecord';
  }
>;

export function applyLifecycleChangeOp(
  state: ChangeEvaluationWorkingState,
  op: LifecycleChangeOp,
): HandlerErrorOutcome | null {
  const {
    approvedAt,
    concepts,
    expressions,
    assertions,
    provenance,
    evidence,
    relations,
    decisions,
    runs,
    updatedConceptsMap,
    deletedConceptIds,
    updatedExpressionsMap,
    deletedExpressionIds,
    deletedProvenanceIds,
  } = state;

  switch (op.kind) {
    case 'setExpressionLifecycle': {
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
        return { kind: 'error', result: { status: 'invalid', reason: `Parent concept ${existing.conceptId} missing.` } };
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
      if (op.lifecycleStatus === 'active' && concept.lifecycleStatus !== 'active') {
        return {
          kind: 'error',
          result: {
            status: 'invalid',
            reason: `Cannot activate expression ${op.id} under non-active concept ${concept.id} (${concept.lifecycleStatus}).`,
          },
        };
      }

      const currentAssertions = Array.from(assertions.values());
      if (
        op.lifecycleStatus !== 'active' &&
        isExpressionProtected(existing, currentAssertions) &&
        !op.acknowledgeProtectedImpact
      ) {
        return {
          kind: 'error',
          result: {
            status: 'protected',
            reason: `Expression ${op.id} is user-confirmed; explicit protected impact acknowledgment is required to change lifecycleStatus to "${op.lifecycleStatus}".`,
          },
        };
      }

      if (existing.lifecycleStatus === 'active' && op.lifecycleStatus !== 'active' && concept.lifecycleStatus === 'active') {
        const otherActiveCount = Array.from(expressions.values()).filter(
          (e) => e.conceptId === concept.id && e.id !== existing.id && e.lifecycleStatus === 'active',
        ).length;
        if (otherActiveCount === 0) {
          return {
            kind: 'error',
            result: {
              status: 'invalid',
              reason: `Cannot set last active expression ${op.id} of active concept ${concept.id} to "${op.lifecycleStatus}". Archive the concept instead or activate another expression first.`,
            },
          };
        }
      }

      const updatedExpr: Expression = {
        ...existing,
        revision: existing.revision + 1,
        lifecycleStatus: op.lifecycleStatus,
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

    case 'setConceptLifecycle': {
      const concept = concepts.get(op.id);
      if (!concept) {
        return { kind: 'error', result: { status: 'invalid', reason: `Concept ${op.id} does not exist.` } };
      }
      if (concept.revision !== op.expectedRevision) {
        return {
          kind: 'error',
          result: {
            status: 'stale',
            reason: `Stale concept ${op.id} revision: expected ${op.expectedRevision}, current ${concept.revision}.`,
          },
        };
      }
      if (concept.lifecycleStatus === 'merged') {
        return {
          kind: 'error',
          result: {
            status: 'invalid',
            reason: `Merged concept ${op.id} cannot be directly archived or reactivated; historical merge redirect is immutable.`,
          },
        };
      }

      const childExprs = Array.from(expressions.values()).filter((e) => e.conceptId === concept.id);
      const currentAssertions = Array.from(assertions.values());
      const affectedRecordIds: string[] = [concept.id];

      if (op.lifecycleStatus === 'archived') {
        const hasProtectedActive = childExprs.some(
          (e) => e.lifecycleStatus === 'active' && isExpressionProtected(e, currentAssertions),
        );
        if (hasProtectedActive && !op.acknowledgeProtectedImpact) {
          return {
            kind: 'error',
            result: {
              status: 'protected',
              reason: `Concept ${op.id} contains active user-confirmed expressions; explicit protected impact acknowledgment is required to archive.`,
            },
          };
        }
        for (const child of childExprs) {
          if (child.lifecycleStatus === 'active') {
            const archivedChild: Expression = {
              ...child,
              revision: child.revision + 1,
              lifecycleStatus: 'archived',
              updatedAt: approvedAt,
            };
            state.markExpressionUpdated(archivedChild);
            affectedRecordIds.push(archivedChild.id);
          }
        }
      } else {
        const toReactivate = new Set(op.reactivateExpressionIds);
        for (const exprId of toReactivate) {
          const child = expressions.get(exprId);
          if (!child || child.conceptId !== concept.id) {
            return {
              kind: 'error',
              result: {
                status: 'invalid',
                reason: `reactivateExpressionIds contains invalid expression ${exprId} not belonging to concept ${concept.id}.`,
              },
            };
          }
        }
        for (const child of childExprs) {
          if (toReactivate.has(child.id) && child.lifecycleStatus !== 'active') {
            const activeChild: Expression = {
              ...child,
              revision: child.revision + 1,
              lifecycleStatus: 'active',
              updatedAt: approvedAt,
            };
            state.markExpressionUpdated(activeChild);
            affectedRecordIds.push(activeChild.id);
          }
        }
        const activeNow = Array.from(expressions.values()).filter(
          (e) => e.conceptId === concept.id && e.lifecycleStatus === 'active',
        ).length;
        if (activeNow < 1) {
          return {
            kind: 'error',
            result: {
              status: 'invalid',
              reason: `Cannot reactivate concept ${concept.id} without at least one active expression.`,
            },
          };
        }
      }

      const updatedConcept: Concept = {
        ...concept,
        revision: concept.revision + 1,
        lifecycleStatus: op.lifecycleStatus,
        updatedAt: approvedAt,
      };
      state.markConceptUpdated(updatedConcept);
      state.recordAudit(op, affectedRecordIds);
      return null;
    }

    case 'moveExpression': {
      const expr = expressions.get(op.expressionId);
      const fromConcept = concepts.get(op.fromConceptId);
      const toConcept = concepts.get(op.toConceptId);
      if (!expr || !fromConcept || !toConcept) {
        return {
          kind: 'error',
          result: { status: 'invalid', reason: 'Expression, source concept, or target concept does not exist.' },
        };
      }
      if (expr.conceptId !== fromConcept.id) {
        return {
          kind: 'error',
          result: { status: 'invalid', reason: `Expression ${expr.id} does not belong to concept ${fromConcept.id}.` },
        };
      }
      if (
        expr.revision !== op.expectedExpressionRevision ||
        fromConcept.revision !== op.expectedFromConceptRevision ||
        toConcept.revision !== op.expectedToConceptRevision
      ) {
        return {
          kind: 'error',
          result: { status: 'stale', reason: 'Stale revision on expression, source concept, or target concept during move.' },
        };
      }
      if (toConcept.lifecycleStatus !== 'active') {
        return {
          kind: 'error',
          result: { status: 'invalid', reason: `Target concept ${toConcept.id} must be active.` },
        };
      }

      const currentAssertions = Array.from(assertions.values());
      if (isExpressionProtected(expr, currentAssertions) && !op.acknowledgeProtectedImpact) {
        return {
          kind: 'error',
          result: {
            status: 'protected',
            reason: `Expression ${expr.id} is user-confirmed; explicit protected impact acknowledgment is required to move it.`,
          },
        };
      }

      if (expr.lifecycleStatus === 'active' && fromConcept.lifecycleStatus === 'active') {
        const remainingActive = Array.from(expressions.values()).filter(
          (e) => e.conceptId === fromConcept.id && e.id !== expr.id && e.lifecycleStatus === 'active',
        ).length;
        if (remainingActive === 0) {
          return {
            kind: 'error',
            result: {
              status: 'invalid',
              reason: `Cannot move the last active expression out of active concept ${fromConcept.id}; merge or archive the concept instead.`,
            },
          };
        }
      }

      state.markExpressionUpdated({
        ...expr,
        conceptId: toConcept.id,
        revision: expr.revision + 1,
        updatedAt: approvedAt,
      });
      state.markConceptUpdated({
        ...fromConcept,
        revision: fromConcept.revision + 1,
        updatedAt: approvedAt,
      });
      state.markConceptUpdated({
        ...toConcept,
        revision: toConcept.revision + 1,
        updatedAt: approvedAt,
      });

      state.recordAudit(op, [expr.id, fromConcept.id, toConcept.id]);
      return null;
    }

    case 'mergeConcepts': {
      const source = concepts.get(op.sourceConceptId);
      const target = concepts.get(op.targetConceptId);
      if (!source || !target) {
        return { kind: 'error', result: { status: 'invalid', reason: 'Source or target concept does not exist.' } };
      }
      if (source.revision !== op.expectedSourceRevision || target.revision !== op.expectedTargetRevision) {
        return { kind: 'error', result: { status: 'stale', reason: 'Stale source or target concept revision during merge.' } };
      }
      if (source.lifecycleStatus === 'merged') {
        return { kind: 'error', result: { status: 'invalid', reason: `Source concept ${source.id} is already merged.` } };
      }
      if (target.lifecycleStatus !== 'active') {
        return { kind: 'error', result: { status: 'invalid', reason: `Target concept ${target.id} must be active.` } };
      }

      const sourceExprs = Array.from(expressions.values()).filter((e) => e.conceptId === source.id);
      const targetExprs = Array.from(expressions.values()).filter((e) => e.conceptId === target.id);
      const currentAssertions = Array.from(assertions.values());

      const sourceHasProtected = sourceExprs.some((e) => isExpressionProtected(e, currentAssertions));
      if (sourceHasProtected && !op.acknowledgeProtectedImpact) {
        return {
          kind: 'error',
          result: {
            status: 'protected',
            reason: `Source concept ${source.id} contains user-confirmed expressions; explicit protected impact acknowledgment is required to merge.`,
          },
        };
      }

      const targetExactKeys = new Set(
        targetExprs
          .filter((e) => e.lifecycleStatus === 'active')
          .map((e) => `${e.text}\u0000${formatLanguageUse(e.language)}\u0000${e.role}`),
      );

      const affectedRecordIds: string[] = [source.id, target.id];
      for (const se of sourceExprs) {
        const exactKey = `${se.text}\u0000${formatLanguageUse(se.language)}\u0000${se.role}`;
        const isExactDup = se.lifecycleStatus === 'active' && targetExactKeys.has(exactKey);
        const nextStatus =
          isExactDup && op.duplicateStrategy === 'archive-exact-duplicates'
            ? 'archived'
            : se.lifecycleStatus;
        state.markExpressionUpdated({
          ...se,
          conceptId: target.id,
          lifecycleStatus: nextStatus,
          revision: se.revision + 1,
          updatedAt: approvedAt,
        });
        affectedRecordIds.push(se.id);
      }

      const mergedSource: Concept = {
        ...source,
        revision: source.revision + 1,
        lifecycleStatus: 'merged',
        mergedIntoConceptId: target.id,
        updatedAt: approvedAt,
      };
      const updatedTarget: Concept = {
        ...target,
        revision: target.revision + 1,
        updatedAt: approvedAt,
      };
      state.markConceptUpdated(mergedSource);
      state.markConceptUpdated(updatedTarget);

      try {
        validateMergeRedirectAcyclicity(concepts);
      } catch (err) {
        return {
          kind: 'error',
          result: {
            status: 'invalid',
            reason: err instanceof Error ? err.message : 'Merge would create a redirect cycle.',
          },
        };
      }

      state.recordAudit(op, affectedRecordIds);
      return null;
    }

    case 'deleteUnreferencedRecord': {
      if (op.targetKind === 'expression') {
        const expr = expressions.get(op.id);
        if (!expr) {
          return { kind: 'error', result: { status: 'invalid', reason: `Expression ${op.id} does not exist.` } };
        }
        if (expr.revision !== op.expectedRevision) {
          return { kind: 'error', result: { status: 'stale', reason: `Stale expression ${op.id} revision.` } };
        }
        const hasAnyAssertion = Array.from(assertions.values()).some((a) => a.expressionId === expr.id);
        if (hasAnyAssertion) {
          return {
            kind: 'error',
            result: { status: 'protected', reason: `Expression ${expr.id} has verification assertion history; archive instead of physical delete.` },
          };
        }
        const referencedInRun = Array.from(runs.values()).some((r) =>
          r.occurrences.some((o) => o.expressionIds.includes(expr.id)),
        );
        if (referencedInRun) {
          return {
            kind: 'error',
            result: { status: 'conflict', reason: `Expression ${expr.id} is referenced by retained runs; archive instead of physical delete.` },
          };
        }
        const referencedInEvidence = Array.from(evidence.values()).some(
          (ev) => ev.targetId === expr.id,
        );
        if (referencedInEvidence) {
          return {
            kind: 'error',
            result: { status: 'conflict', reason: `Expression ${expr.id} is referenced by evidence ledger records; archive instead.` },
          };
        }
        const concept = concepts.get(expr.conceptId);
        if (concept && concept.lifecycleStatus === 'active') {
          const remainingActive = Array.from(expressions.values()).filter(
            (e) => e.conceptId === concept.id && e.id !== expr.id && e.lifecycleStatus === 'active',
          ).length;
          if (remainingActive === 0) {
            return {
              kind: 'error',
              result: { status: 'invalid', reason: `Cannot delete last active expression ${expr.id} of active concept ${concept.id}.` },
            };
          }
        }

        const removedProv: string[] = [];
        for (const [pid, prov] of provenance.entries()) {
          if (prov.expressionId === expr.id) {
            if (prov.source !== null) {
              return {
                kind: 'error',
                result: { status: 'conflict', reason: `Expression ${expr.id} has retained source span provenance; archive instead.` },
              };
            }
            provenance.delete(pid);
            deletedProvenanceIds.add(pid);
            removedProv.push(pid);
          }
        }

        expressions.delete(expr.id);
        updatedExpressionsMap.delete(expr.id);
        deletedExpressionIds.add(expr.id);
        if (concept) {
          state.markConceptUpdated({
            ...concept,
            revision: concept.revision + 1,
            updatedAt: approvedAt,
          });
        }

        state.recordAudit(op, [expr.id, ...removedProv]);
      } else {
        const concept = concepts.get(op.id);
        if (!concept) {
          return { kind: 'error', result: { status: 'invalid', reason: `Concept ${op.id} does not exist.` } };
        }
        if (concept.revision !== op.expectedRevision) {
          return { kind: 'error', result: { status: 'stale', reason: `Stale concept ${op.id} revision.` } };
        }
        const hasExprs = Array.from(expressions.values()).some((e) => e.conceptId === concept.id);
        if (hasExprs) {
          return {
            kind: 'error',
            result: { status: 'conflict', reason: `Concept ${concept.id} still owns expressions; archive instead of physical delete.` },
          };
        }
        const referencedByRedirect = Array.from(concepts.values()).some(
          (c) => c.mergedIntoConceptId === concept.id,
        );
        const referencedByRelation = Array.from(relations.values()).some(
          (r) => r.fromConceptId === concept.id || r.toConceptId === concept.id,
        );
        const referencedByRun = Array.from(runs.values()).some((r) =>
          r.occurrences.some(
            (o) => o.conceptIds.includes(concept.id) || o.resolvedConceptId === concept.id,
          ),
        );
        const referencedByDecision = Array.from(decisions.values()).some(
          (d) => d.conceptId === concept.id,
        );
        if (referencedByRedirect || referencedByRelation || referencedByRun || referencedByDecision) {
          return {
            kind: 'error',
            result: {
              status: 'conflict',
              reason: `Concept ${concept.id} is still referenced by historical redirects, relations, runs, or decisions; archive instead.`,
            },
          };
        }

        concepts.delete(concept.id);
        updatedConceptsMap.delete(concept.id);
        deletedConceptIds.add(concept.id);

        state.recordAudit(op, [concept.id]);
      }
      return null;
    }
  }
}
