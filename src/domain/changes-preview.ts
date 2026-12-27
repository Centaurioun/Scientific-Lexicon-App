import { HOMONYM_OVERRIDE_POLICY_VERSION } from './duplicate-policy';
import {
  buildActiveTextAssertionsByExpressionId,
  formatLanguageUse,
  isExpressionProtectedByIndex,
  type LibrarySnapshot,
} from './schema';
import type { ChangePayload } from './changes';

export function buildChangePreview(snapshot: LibrarySnapshot, payload: ChangePayload): string[] {
  const expressionsById = new Map(snapshot.expressions.map((e) => [e.id, e]));
  const documentsById = new Map(snapshot.documents.map((d) => [d.id, d]));
  const activeTextAssertions = buildActiveTextAssertionsByExpressionId(snapshot.assertions);
  const lines: string[] = [];

  for (const op of payload.ops) {
    switch (op.kind) {
      case 'createConcept':
        lines.push(
          `Create concept ${op.concept.id} with initial expression "${op.firstExpression.text}" (${formatLanguageUse(op.firstExpression.language)}, role: ${op.firstExpression.role})`,
        );
        break;
      case 'addExpression':
        lines.push(
          `Add expression "${op.expression.text}" (${formatLanguageUse(op.expression.language)}, role: ${op.expression.role}) to concept ${op.expression.conceptId}`,
        );
        break;
      case 'editExpression': {
        const current = expressionsById.get(op.id);
        const before = current
          ? `"${current.text}" (${formatLanguageUse(current.language)}, ${current.role})`
          : op.id;
        lines.push(
          `Edit expression ${before} -> "${op.text}" (${formatLanguageUse(op.language)}, role: ${op.role})`,
        );
        break;
      }
      case 'assertExpression':
        lines.push(`Assert user-confirmed text "${op.assertion.value}" on expression ${op.id}`);
        break;
      case 'retainDocument':
        lines.push(
          `Retain local source "${op.document.title}" (${op.document.text.length} UTF-16 chars, ${op.run.occurrences.length} recorded occurrences) with explicit consent`,
        );
        break;
      case 'deleteRetainedDocument': {
        const doc = documentsById.get(op.id);
        lines.push(
          `Delete retained source ${doc ? `"${doc.title}"` : op.id}, remove its recorded runs, and clear linked provenance source pointers`,
        );
        break;
      }
      case 'updateConceptMetadata':
        lines.push(
          `Update metadata on concept ${op.conceptId} (${op.labels.length} label(s), ${op.subjectFields.length} subject(s), ${op.definitions.length} definition(s))`,
        );
        break;
      case 'updateExpressionLexicalMetadata': {
        const expr = expressionsById.get(op.id);
        lines.push(
          `Update lexical metadata on ${expr ? `"${expr.text}"` : op.id}: class=${op.lexicalMetadata.classKind}, alternates=[${op.lexicalMetadata.allowlistedAlternates.join(', ')}], blocked=[${op.lexicalMetadata.blockedForms.join(', ')}]`,
        );
        break;
      }
      case 'setExpressionLifecycle': {
        const expr = expressionsById.get(op.id);
        const prot = expr && isExpressionProtectedByIndex(expr, activeTextAssertions) ? ' [PROTECTED]' : '';
        lines.push(
          `Set expression ${expr ? `"${expr.text}"` : op.id}${prot} lifecycleStatus -> ${op.lifecycleStatus}`,
        );
        break;
      }
      case 'setConceptLifecycle':
        lines.push(
          `Set concept ${op.id} lifecycleStatus -> ${op.lifecycleStatus}${op.acknowledgeProtectedImpact ? ' (protected impact acknowledged)' : ''}`,
        );
        break;
      case 'moveExpression': {
        const expr = expressionsById.get(op.expressionId);
        lines.push(
          `Move expression ${expr ? `"${expr.text}"` : op.expressionId} from concept ${op.fromConceptId} -> ${op.toConceptId}`,
        );
        break;
      }
      case 'mergeConcepts':
        lines.push(
          `Merge concept ${op.sourceConceptId} into ${op.targetConceptId} (strategy: ${op.duplicateStrategy}; source redirects to target, historical IDs preserved)`,
        );
        break;
      case 'revokeAssertion':
        lines.push(
          `Revoke user-confirmed assertion ${op.assertionId} on expression ${op.expressionId} (history preserved; reason: "${op.reason}")`,
        );
        break;
      case 'deleteUnreferencedRecord':
        lines.push(
          `Physically delete unreferenced, unprotected ${op.targetKind} ${op.id} (verified backup ${op.verifiedBackupDigest.slice(0, 12)}…)`,
        );
        break;
      case 'upsertRelation':
        lines.push(
          `Record ${op.relation.kind} relation: ${op.relation.fromConceptId} -> ${op.relation.toConceptId} (${op.relation.status})`,
        );
        break;
      case 'setRelationStatus':
        lines.push(`Set relation ${op.id} status -> ${op.status}`);
        break;
      case 'upsertDomainProfile':
        lines.push(`Save domain profile "${op.profile.name}" (${op.profile.id}, ${op.profile.status})`);
        break;
      case 'setDomainProfileStatus':
        lines.push(`Set domain profile ${op.id} status -> ${op.status}`);
        break;
      case 'recordEvidence':
        lines.push(
          `Record ${op.evidence.evidenceType} evidence on ${op.evidence.targetKind} ${op.evidence.targetId}: "${op.evidence.claimSummary}"`,
        );
        break;
      case 'setEvidenceStatus':
        lines.push(
          `Set evidence ${op.id} status -> ${op.status}${op.supersededById ? ` (superseded by ${op.supersededById})` : ''}`,
        );
        break;
      case 'recordCurationDecision':
        if (op.decision.policyVersion === HOMONYM_OVERRIDE_POLICY_VERSION) {
          lines.push(
            `Record reviewed distinct homonym override for "${op.decision.observedSurface}" on concept ${op.decision.conceptId?.slice(0, 8) ?? 'new'}: "${op.decision.reason}"`,
          );
        } else {
          lines.push(
            `Record advisory curation decision (${op.decision.action}) for "${op.decision.observedSurface}" in scope "${op.decision.domainScope}"`,
          );
        }
        break;
      case 'setDecisionStatus':
        lines.push(`Set curation decision ${op.id} status -> ${op.status}`);
        break;
    }
  }

  return lines;
}
