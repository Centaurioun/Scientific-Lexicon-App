import { z } from 'zod';
import {
  HOMONYM_OVERRIDE_POLICY_VERSION,
  verifyBatchDuplicatePolicy,
  type BatchDuplicateVerificationOptions,
} from './duplicate-policy';
import {
  BoundedNoteTextSchema,
  BoundedShortTextSchema,
  CANONICAL_SCHEMA_VERSION,
  compareCodeUnits,
  ConceptDefinitionSchema,
  ConceptLabelSchema,
  ConceptRelationSchema,
  ConceptSchema,
  CurationDecisionSchema,
  DomainProfileSchema,
  EvidenceRecordSchema,
  EvidenceStatusSchema,
  ExpressionLifecycleStatusSchema,
  ExpressionRoleSchema,
  ExpressionSchema,
  formatLanguageUse,
  isExpressionProtected,
  languageUseEquals,
  LanguageUseSchema,
  LexicalMetadataSchema,
  NonBlankTextSchema,
  OpaqueIdSchema,
  parseLibrarySnapshot,
  ProvenanceSchema,
  RetainedDocumentSchema,
  RetainedRunSchema,
  RevisionSchema,
  Sha256HexSchema,
  UtcIsoTimestampSchema,
  validateBroaderRelationAcyclicity,
  validateMergeRedirectAcyclicity,
  VerificationAssertionSchema,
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
import { validateLexicalMetadataForExpression } from './migration';

export const MAX_CHANGE_OPS_PER_BATCH = 250 as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function serializeCanonical(value: unknown, seen: Set<object>): string {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'string') return JSON.stringify(value);
  if (kind === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Non-finite numbers (NaN/Infinity) are not valid canonical JSON');
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (kind !== 'object') {
    throw new Error(`Value of type "${kind}" is not valid canonical JSON`);
  }

  const obj = value as object;
  if (seen.has(obj)) {
    throw new Error('Circular structure is not valid canonical JSON');
  }

  if (Array.isArray(value)) {
    seen.add(obj);
    const items = value.map((item) => serializeCanonical(item, seen));
    seen.delete(obj);
    return `[${items.join(',')}]`;
  }

  if (!isPlainObject(value)) {
    throw new Error('Non-plain object instances (such as Date/Map/Set) are not valid canonical JSON');
  }

  seen.add(obj);
  const keys = Object.keys(value).sort(compareCodeUnits);
  const pairs: string[] = [];
  for (const key of keys) {
    const propVal = value[key];
    if (propVal === undefined) {
      throw new Error(`Property "${key}" has undefined value, which is not valid canonical JSON`);
    }
    pairs.push(`${JSON.stringify(key)}:${serializeCanonical(propVal, seen)}`);
  }
  seen.delete(obj);
  return `{${pairs.join(',')}}`;
}

export function canonicalJson(value: unknown): string {
  return serializeCanonical(value, new Set());
}

export async function digest(value: unknown): Promise<string> {
  const json = canonicalJson(value);
  const bytes = new TextEncoder().encode(json);
  const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hashArray = new Uint8Array(hashBuffer);
  let hex = '';
  for (let i = 0; i < hashArray.length; i += 1) {
    hex += hashArray[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    if (!Object.isFrozen(value)) {
      Object.freeze(value);
    }
    const entries = Array.isArray(value) ? value : Object.values(value as Record<string, unknown>);
    for (const item of entries) {
      deepFreeze(item);
    }
  }
  return value;
}

export function cloneAndFreezeJson<T>(value: T): T {
  const cloned = JSON.parse(canonicalJson(value)) as T;
  return deepFreeze(cloned);
}

// ---------------------------------------------------------------------------
// Core v1-inherited operations (strict v2 records)
// ---------------------------------------------------------------------------

export const CreateConceptOpSchema = z
  .object({
    kind: z.literal('createConcept'),
    opId: OpaqueIdSchema,
    concept: ConceptSchema,
    firstExpression: ExpressionSchema,
    provenance: ProvenanceSchema,
  })
  .strict()
  .superRefine((op, ctx) => {
    if (op.concept.revision !== 0) {
      ctx.addIssue({ code: 'custom', message: 'New concept revision must start at 0' });
    }
    if (op.concept.lifecycleStatus !== 'active') {
      ctx.addIssue({ code: 'custom', message: 'New concept lifecycleStatus must start as active' });
    }
    if (op.firstExpression.revision !== 0) {
      ctx.addIssue({ code: 'custom', message: 'New expression revision must start at 0' });
    }
    if (op.firstExpression.lifecycleStatus !== 'active') {
      ctx.addIssue({ code: 'custom', message: 'First expression lifecycleStatus must start as active' });
    }
    if (op.firstExpression.conceptId !== op.concept.id) {
      ctx.addIssue({ code: 'custom', message: 'firstExpression.conceptId must match concept.id' });
    }
    if (op.provenance.expressionId !== op.firstExpression.id) {
      ctx.addIssue({ code: 'custom', message: 'provenance.expressionId must match firstExpression.id' });
    }
  });

export const AddExpressionOpSchema = z
  .object({
    kind: z.literal('addExpression'),
    opId: OpaqueIdSchema,
    expression: ExpressionSchema,
    provenance: ProvenanceSchema,
    expectedConceptRevision: RevisionSchema,
  })
  .strict()
  .superRefine((op, ctx) => {
    if (op.expression.revision !== 0) {
      ctx.addIssue({ code: 'custom', message: 'New expression revision must start at 0' });
    }
    if (op.provenance.expressionId !== op.expression.id) {
      ctx.addIssue({ code: 'custom', message: 'provenance.expressionId must match expression.id' });
    }
  });

export const EditExpressionOpSchema = z
  .object({
    kind: z.literal('editExpression'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    text: NonBlankTextSchema,
    language: LanguageUseSchema,
    role: ExpressionRoleSchema,
  })
  .strict();

export const AssertExpressionOpSchema = z
  .object({
    kind: z.literal('assertExpression'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    assertion: VerificationAssertionSchema,
  })
  .strict()
  .superRefine((op, ctx) => {
    if (op.assertion.expressionId !== op.id) {
      ctx.addIssue({ code: 'custom', message: 'assertion.expressionId must match op.id' });
    }
    if (op.assertion.status !== 'active') {
      ctx.addIssue({ code: 'custom', message: 'New assertion must have status "active"' });
    }
  });

export const RetainDocumentOpSchema = z
  .object({
    kind: z.literal('retainDocument'),
    opId: OpaqueIdSchema,
    document: RetainedDocumentSchema,
    run: RetainedRunSchema,
  })
  .strict()
  .superRefine((op, ctx) => {
    if (op.run.documentId !== op.document.id) {
      ctx.addIssue({ code: 'custom', message: 'run.documentId must match document.id' });
    }
  });

export const DeleteRetainedDocumentOpSchema = z
  .object({
    kind: z.literal('deleteRetainedDocument'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// Block 02 v2 lifecycle, metadata, relations, evidence & decision operations
// ---------------------------------------------------------------------------

export const UpdateConceptMetadataOpSchema = z
  .object({
    kind: z.literal('updateConceptMetadata'),
    opId: OpaqueIdSchema,
    conceptId: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    labels: z.array(ConceptLabelSchema).max(20),
    subjectFields: z.array(BoundedShortTextSchema).max(16),
    definitions: z.array(ConceptDefinitionSchema).max(20),
    notes: BoundedNoteTextSchema,
    domainProfileIds: z.array(OpaqueIdSchema).max(16),
  })
  .strict();

export const UpdateExpressionLexicalMetadataOpSchema = z
  .object({
    kind: z.literal('updateExpressionLexicalMetadata'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    lexicalMetadata: LexicalMetadataSchema,
  })
  .strict();

export const SetExpressionLifecycleOpSchema = z
  .object({
    kind: z.literal('setExpressionLifecycle'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    expectedConceptRevision: RevisionSchema,
    lifecycleStatus: ExpressionLifecycleStatusSchema,
    acknowledgeProtectedImpact: z.boolean(),
  })
  .strict();

export const SetConceptLifecycleOpSchema = z
  .object({
    kind: z.literal('setConceptLifecycle'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    lifecycleStatus: z.enum(['active', 'archived']),
    reactivateExpressionIds: z.array(OpaqueIdSchema).max(50),
    acknowledgeProtectedImpact: z.boolean(),
  })
  .strict();

export const MoveExpressionOpSchema = z
  .object({
    kind: z.literal('moveExpression'),
    opId: OpaqueIdSchema,
    expressionId: OpaqueIdSchema,
    expectedExpressionRevision: RevisionSchema,
    fromConceptId: OpaqueIdSchema,
    expectedFromConceptRevision: RevisionSchema,
    toConceptId: OpaqueIdSchema,
    expectedToConceptRevision: RevisionSchema,
    acknowledgeProtectedImpact: z.boolean(),
  })
  .strict()
  .refine((op) => op.fromConceptId !== op.toConceptId, 'Cannot move expression to the same concept');

export const MergeConceptsOpSchema = z
  .object({
    kind: z.literal('mergeConcepts'),
    opId: OpaqueIdSchema,
    sourceConceptId: OpaqueIdSchema,
    expectedSourceRevision: RevisionSchema,
    targetConceptId: OpaqueIdSchema,
    expectedTargetRevision: RevisionSchema,
    duplicateStrategy: z.enum(['keep-distinct', 'archive-exact-duplicates']),
    acknowledgeProtectedImpact: z.boolean(),
  })
  .strict()
  .refine((op) => op.sourceConceptId !== op.targetConceptId, 'Cannot merge a concept into itself');

export const RevokeAssertionOpSchema = z
  .object({
    kind: z.literal('revokeAssertion'),
    opId: OpaqueIdSchema,
    assertionId: OpaqueIdSchema,
    expressionId: OpaqueIdSchema,
    expectedExpressionRevision: RevisionSchema,
    reason: BoundedShortTextSchema,
  })
  .strict();

export const DeleteUnreferencedRecordOpSchema = z
  .object({
    kind: z.literal('deleteUnreferencedRecord'),
    opId: OpaqueIdSchema,
    targetKind: z.enum(['concept', 'expression']),
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    verifiedBackupDigest: Sha256HexSchema,
  })
  .strict();

export const UpsertRelationOpSchema = z
  .object({
    kind: z.literal('upsertRelation'),
    opId: OpaqueIdSchema,
    relation: ConceptRelationSchema,
    expectedRecord: ConceptRelationSchema.nullable(),
  })
  .strict()
  .refine((op) => op.expectedRecord === null || op.expectedRecord.id === op.relation.id, 'Expected relation ID must match the upsert target');

export const SetRelationStatusOpSchema = z
  .object({
    kind: z.literal('setRelationStatus'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    status: z.enum(['active', 'archived']),
    expectedRecord: ConceptRelationSchema,
  })
  .strict()
  .refine((op) => op.expectedRecord.id === op.id, 'Expected relation ID must match the status target');

export const UpsertDomainProfileOpSchema = z
  .object({
    kind: z.literal('upsertDomainProfile'),
    opId: OpaqueIdSchema,
    profile: DomainProfileSchema,
    expectedRevision: RevisionSchema.nullable(), // null when creating new
  })
  .strict();

export const SetDomainProfileStatusOpSchema = z
  .object({
    kind: z.literal('setDomainProfileStatus'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    status: z.enum(['active', 'archived']),
  })
  .strict();

export const RecordEvidenceOpSchema = z
  .object({
    kind: z.literal('recordEvidence'),
    opId: OpaqueIdSchema,
    evidence: EvidenceRecordSchema,
  })
  .strict();

export const SetEvidenceStatusOpSchema = z
  .object({
    kind: z.literal('setEvidenceStatus'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    status: EvidenceStatusSchema,
    supersededById: OpaqueIdSchema.nullable(),
    expectedRecord: EvidenceRecordSchema,
  })
  .strict()
  .refine((op) => op.expectedRecord.id === op.id, 'Expected evidence ID must match the status target');

export const RecordCurationDecisionOpSchema = z
  .object({
    kind: z.literal('recordCurationDecision'),
    opId: OpaqueIdSchema,
    decision: CurationDecisionSchema,
    expectedRevision: RevisionSchema.nullable(), // null when creating new
  })
  .strict();

export const SetDecisionStatusOpSchema = z
  .object({
    kind: z.literal('setDecisionStatus'),
    opId: OpaqueIdSchema,
    id: OpaqueIdSchema,
    expectedRevision: RevisionSchema,
    status: z.enum(['active', 'revoked', 'archived']),
  })
  .strict();

export const ChangeOpSchema = z.discriminatedUnion('kind', [
  CreateConceptOpSchema,
  AddExpressionOpSchema,
  EditExpressionOpSchema,
  AssertExpressionOpSchema,
  RetainDocumentOpSchema,
  DeleteRetainedDocumentOpSchema,
  UpdateConceptMetadataOpSchema,
  UpdateExpressionLexicalMetadataOpSchema,
  SetExpressionLifecycleOpSchema,
  SetConceptLifecycleOpSchema,
  MoveExpressionOpSchema,
  MergeConceptsOpSchema,
  RevokeAssertionOpSchema,
  DeleteUnreferencedRecordOpSchema,
  UpsertRelationOpSchema,
  SetRelationStatusOpSchema,
  UpsertDomainProfileOpSchema,
  SetDomainProfileStatusOpSchema,
  RecordEvidenceOpSchema,
  SetEvidenceStatusOpSchema,
  RecordCurationDecisionOpSchema,
  SetDecisionStatusOpSchema,
]);
export type ChangeOp = z.infer<typeof ChangeOpSchema>;

export const ChangePayloadSchema = z
  .object({
    schemaVersion: z.literal(CANONICAL_SCHEMA_VERSION),
    libraryGeneration: OpaqueIdSchema,
    batchId: OpaqueIdSchema,
    baseLibraryRevision: RevisionSchema,
    ops: z
      .array(ChangeOpSchema)
      .min(1, 'ChangePayload must include at least one operation')
      .max(MAX_CHANGE_OPS_PER_BATCH, `ChangePayload exceeds maximum ${MAX_CHANGE_OPS_PER_BATCH} operations`),
  })
  .strict()
  .superRefine((payload, ctx) => {
    const seen = new Set<string>();
    for (const op of payload.ops) {
      if (seen.has(op.opId)) {
        ctx.addIssue({ code: 'custom', message: `Duplicate opId in payload: ${op.opId}` });
      }
      seen.add(op.opId);
    }
  });
export type ChangePayload = z.infer<typeof ChangePayloadSchema>;

export const ApprovalSchema = z
  .object({
    batchId: OpaqueIdSchema,
    libraryGeneration: OpaqueIdSchema,
    digest: Sha256HexSchema,
    actor: z.literal('local-user'),
    approvedAt: UtcIsoTimestampSchema,
  })
  .strict();
export type Approval = z.infer<typeof ApprovalSchema>;

export interface ProposedChange {
  readonly payload: ChangePayload;
  readonly digest: string;
  readonly preview: readonly string[];
}

export type ApplyResult =
  | { status: 'applied'; revision: number; generation: string }
  | { status: 'replay'; revision: number; generation: string }
  | {
      status: 'conflict' | 'stale' | 'invalid' | 'protected' | 'aborted' | 'unavailable';
      reason: string;
    };

export function parseChangePayload(input: unknown): ChangePayload {
  canonicalJson(input);
  return ChangePayloadSchema.parse(input);
}

export function parseApproval(input: unknown): Approval {
  canonicalJson(input);
  return ApprovalSchema.parse(input);
}

export function buildChangePreview(snapshot: LibrarySnapshot, payload: ChangePayload): string[] {
  const expressionsById = new Map(snapshot.expressions.map((e) => [e.id, e]));
  const documentsById = new Map(snapshot.documents.map((d) => [d.id, d]));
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
        const prot = expr && isExpressionProtected(expr, snapshot.assertions) ? ' [PROTECTED]' : '';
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

export type TransitionOutcome =
  | { kind: 'replay'; revision: number; generation: string }
  | { kind: 'error'; result: Exclude<ApplyResult, { status: 'applied' | 'replay' }> }
  | {
      kind: 'apply';
      nextSnapshot: LibrarySnapshot;
      nextRevision: number;
      generation: string;
      newAuditEntries: AuditEntry[];
      deletedDocumentIdList: string[];
      deletedRunIdList: string[];
      deletedConceptIdList: string[];
      deletedExpressionIdList: string[];
      deletedProvenanceIdList: string[];
      updatedConcepts: Concept[];
      createdConcepts: Concept[];
      updatedExpressions: Expression[];
      createdExpressions: Expression[];
      createdAssertions: VerificationAssertion[];
      updatedAssertions: VerificationAssertion[];
      createdProvenance: Provenance[];
      updatedProvenance: Provenance[];
      createdEvidence: EvidenceRecord[];
      updatedEvidence: EvidenceRecord[];
      createdRelations: ConceptRelation[];
      updatedRelations: ConceptRelation[];
      createdDomainProfiles: DomainProfile[];
      updatedDomainProfiles: DomainProfile[];
      createdDecisions: CurationDecision[];
      updatedDecisions: CurationDecision[];
      createdDocuments: RetainedDocument[];
      createdRuns: RetainedRun[];
    };

export function evaluateChangeOnSnapshot(
  currentSnapshot: LibrarySnapshot,
  payload: ChangePayload,
  approval: Approval,
  options: BatchDuplicateVerificationOptions = {},
): TransitionOutcome {
  // 1. Strict generation check FIRST (precedes replay and revision checks!)
  if (
    payload.libraryGeneration !== currentSnapshot.libraryGeneration ||
    approval.libraryGeneration !== currentSnapshot.libraryGeneration
  ) {
    return {
      kind: 'error',
      result: {
        status: 'stale',
        reason: `Stale libraryGeneration: active generation is ${currentSnapshot.libraryGeneration}, proposal targets ${payload.libraryGeneration}. Reload and rebuild proposal.`,
      },
    };
  }

  // 2. Same-generation idempotency / conflict check on batchId
  const existingBatch = currentSnapshot.batches.find((b) => b.batchId === payload.batchId);
  if (existingBatch) {
    if (
      existingBatch.replayable === true &&
      existingBatch.generation === currentSnapshot.libraryGeneration &&
      existingBatch.originSchemaVersion === CANONICAL_SCHEMA_VERSION &&
      existingBatch.digest === approval.digest
    ) {
      return {
        kind: 'replay',
        revision: existingBatch.appliedRevision,
        generation: currentSnapshot.libraryGeneration,
      };
    }
    return {
      kind: 'error',
      result: {
        status: 'conflict',
        reason: `Batch ${payload.batchId} already exists in history with a different digest or non-replayable origin.`,
      },
    };
  }

  // 3. Base library revision check
  if (payload.baseLibraryRevision !== currentSnapshot.libraryRevision) {
    return {
      kind: 'error',
      result: {
        status: 'stale',
        reason: `Stale baseLibraryRevision: expected ${currentSnapshot.libraryRevision}, got ${payload.baseLibraryRevision}.`,
      },
    };
  }

  // 4. Safe integer revision overflow check
  const nextRevision = currentSnapshot.libraryRevision + 1;
  if (!Number.isSafeInteger(nextRevision)) {
    return {
      kind: 'error',
      result: {
        status: 'invalid',
        reason: 'Library revision would overflow Number.MAX_SAFE_INTEGER.',
      },
    };
  }

  // 5. Cross-batch opId uniqueness check
  const existingOpIds = new Set(currentSnapshot.audit.map((a) => a.opId));
  for (const op of payload.ops) {
    if (existingOpIds.has(op.opId)) {
      return {
        kind: 'error',
        result: {
          status: 'conflict',
          reason: `Operation ID ${op.opId} was already applied in a previous batch.`,
        },
      };
    }
  }

  // 5b. Sequential batch duplicate & homonym override invariant verification (PR03)
  const dupVerification = verifyBatchDuplicatePolicy(currentSnapshot, payload, options);
  if (!dupVerification.ok) {
    return {
      kind: 'error',
      result: {
        status: 'invalid',
        reason: dupVerification.reason,
      },
    };
  }

  // Working copies of maps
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

  const markConceptUpdated = (c: Concept) => {
    concepts.set(c.id, c);
    updatedConceptsMap.set(c.id, c);
  };
  const markExpressionUpdated = (e: Expression) => {
    expressions.set(e.id, e);
    updatedExpressionsMap.set(e.id, e);
  };

  for (const op of payload.ops) {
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
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.concept.id, op.firstExpression.id, op.provenance.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        markConceptUpdated(updatedConcept);
        expressions.set(op.expression.id, op.expression);
        provenance.set(op.provenance.id, op.provenance);
        createdExpressions.push(op.expression);
        createdProvenance.push(op.provenance);

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updatedConcept.id, op.expression.id, op.provenance.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        const updatedConcept: Concept = {
          ...concept,
          revision: concept.revision + 1,
          updatedAt: approval.approvedAt,
        };
        markExpressionUpdated(updatedExpr);
        markConceptUpdated(updatedConcept);

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updatedExpr.id, updatedConcept.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        const updatedConcept: Concept = {
          ...concept,
          revision: concept.revision + 1,
          updatedAt: approval.approvedAt,
        };
        markExpressionUpdated(updatedExpr);
        markConceptUpdated(updatedConcept);
        assertions.set(op.assertion.id, op.assertion);
        createdAssertions.push(op.assertion);

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.assertion.id, updatedExpr.id, updatedConcept.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.document.id, op.run.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.id, ...removedRuns, ...clearedProvIds],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        markConceptUpdated(updatedConcept);

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updatedConcept.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        const updatedConcept: Concept = {
          ...concept,
          revision: concept.revision + 1,
          updatedAt: approval.approvedAt,
        };
        markExpressionUpdated(updatedExpr);
        markConceptUpdated(updatedConcept);

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updatedExpr.id, updatedConcept.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
      }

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

        // Prevent leaving an active concept with zero active expressions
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
          updatedAt: approval.approvedAt,
        };
        const updatedConcept: Concept = {
          ...concept,
          revision: concept.revision + 1,
          updatedAt: approval.approvedAt,
        };
        markExpressionUpdated(updatedExpr);
        markConceptUpdated(updatedConcept);

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updatedExpr.id, updatedConcept.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
                updatedAt: approval.approvedAt,
              };
              markExpressionUpdated(archivedChild);
              affectedRecordIds.push(archivedChild.id);
            }
          }
        } else {
          // Reactivating concept: must have >= 1 active expression (either already active or listed in reactivateExpressionIds)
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
                updatedAt: approval.approvedAt,
              };
              markExpressionUpdated(activeChild);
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
          updatedAt: approval.approvedAt,
        };
        markConceptUpdated(updatedConcept);

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: affectedRecordIds,
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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

        markExpressionUpdated({
          ...expr,
          conceptId: toConcept.id,
          revision: expr.revision + 1,
          updatedAt: approval.approvedAt,
        });
        markConceptUpdated({
          ...fromConcept,
          revision: fromConcept.revision + 1,
          updatedAt: approval.approvedAt,
        });
        markConceptUpdated({
          ...toConcept,
          revision: toConcept.revision + 1,
          updatedAt: approval.approvedAt,
        });

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [expr.id, fromConcept.id, toConcept.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          markExpressionUpdated({
            ...se,
            conceptId: target.id,
            lifecycleStatus: nextStatus,
            revision: se.revision + 1,
            updatedAt: approval.approvedAt,
          });
          affectedRecordIds.push(se.id);
        }

        const mergedSource: Concept = {
          ...source,
          revision: source.revision + 1,
          lifecycleStatus: 'merged',
          mergedIntoConceptId: target.id,
          updatedAt: approval.approvedAt,
        };
        const updatedTarget: Concept = {
          ...target,
          revision: target.revision + 1,
          updatedAt: approval.approvedAt,
        };
        markConceptUpdated(mergedSource);
        markConceptUpdated(updatedTarget);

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

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: affectedRecordIds,
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          revokedAt: approval.approvedAt,
          revocationReason: op.reason,
        };
        assertions.set(revokedAssertion.id, revokedAssertion);
        updatedAssertionsMap.set(revokedAssertion.id, revokedAssertion);

        markExpressionUpdated({
          ...expr,
          revision: expr.revision + 1,
          updatedAt: approval.approvedAt,
        });
        markConceptUpdated({
          ...concept,
          revision: concept.revision + 1,
          updatedAt: approval.approvedAt,
        });

        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [revokedAssertion.id, expr.id, concept.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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

          // Remove expression and its unreferenced provenance records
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
            markConceptUpdated({
              ...concept,
              revision: concept.revision + 1,
              updatedAt: approval.approvedAt,
            });
          }

          newAuditEntries.push({
            id: `audit:${payload.batchId}:${op.opId}`,
            batchId: payload.batchId,
            opId: op.opId,
            kind: op.kind,
            recordIds: [expr.id, ...removedProv],
            actor: 'local-user',
            approvedAt: approval.approvedAt,
            appliedRevision: nextRevision,
          });
        } else {
          // Physical delete of concept only if completely unreferenced and has zero expressions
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

          newAuditEntries.push({
            id: `audit:${payload.batchId}:${op.opId}`,
            batchId: payload.batchId,
            opId: op.opId,
            kind: op.kind,
            recordIds: [concept.id],
            actor: 'local-user',
            approvedAt: approval.approvedAt,
            appliedRevision: nextRevision,
          });
        }
        break;
      }

      case 'upsertRelation': {
        const existing = relations.get(op.relation.id);
        if (op.expectedRecord === null) {
          if (existing) return { kind: 'error', result: { status: 'conflict', reason: `Relation ${op.relation.id} already exists; review an update instead.` } };
        } else {
          if (!existing) return { kind: 'error', result: { status: 'invalid', reason: `Expected relation ${op.relation.id} no longer exists.` } };
          if (canonicalJson(existing) !== canonicalJson(op.expectedRecord)) {
            return { kind: 'error', result: { status: 'stale', reason: `Relation ${op.relation.id} changed after review.` } };
          }
          if (
            op.relation.id !== existing.id || op.relation.kind !== existing.kind ||
            op.relation.fromConceptId !== existing.fromConceptId || op.relation.toConceptId !== existing.toConceptId ||
            op.relation.createdAt !== existing.createdAt
          ) {
            return { kind: 'error', result: { status: 'invalid', reason: 'A relation ID cannot be repurposed or have its creation time changed.' } };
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
          Array.from(relations.values()).some((relation) =>
            relation.id !== op.relation.id && relation.status === 'active' &&
            relation.kind === op.relation.kind &&
            relation.fromConceptId === op.relation.fromConceptId &&
            relation.toConceptId === op.relation.toConceptId,
          )
        ) {
          return { kind: 'error', result: { status: 'conflict', reason: 'An active relation with the same kind and endpoints already exists.' } };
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
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.relation.id, op.relation.fromConceptId, op.relation.toConceptId],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        if (
          updated.status === 'active' &&
          Array.from(relations.values()).some((relation) =>
            relation.id !== updated.id && relation.status === 'active' &&
            relation.kind === updated.kind &&
            relation.fromConceptId === updated.fromConceptId &&
            relation.toConceptId === updated.toConceptId,
          )
        ) {
          return { kind: 'error', result: { status: 'conflict', reason: 'An active relation with the same kind and endpoints already exists.' } };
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
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updated.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
            updatedAt: approval.approvedAt,
          };
          domainProfiles.set(updated.id, updated);
          updatedDomainProfilesMap.set(updated.id, updated);
        }
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.profile.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        domainProfiles.set(updated.id, updated);
        updatedDomainProfilesMap.set(updated.id, updated);
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updated.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
      }

      case 'recordEvidence': {
        if (evidence.has(op.evidence.id)) {
          return { kind: 'error', result: { status: 'conflict', reason: `Evidence ID ${op.evidence.id} already exists.` } };
        }
        evidence.set(op.evidence.id, op.evidence);
        createdEvidence.push(op.evidence);
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.evidence.id, op.evidence.targetId],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          return { kind: 'error', result: { status: 'conflict', reason: `Evidence ${op.id} is already historical and cannot be reactivated or changed.` } };
        }
        if ((op.status === 'superseded') !== (op.supersededById !== null)) {
          return { kind: 'error', result: { status: 'invalid', reason: 'Superseded evidence requires a superseding record; revoked evidence must not name one.' } };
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
            successor.status !== 'active' || successor.targetKind !== existing.targetKind ||
            successor.targetId !== existing.targetId || successor.evidenceType !== existing.evidenceType ||
            successor.claimSummary !== existing.claimSummary
          ) {
            return { kind: 'error', result: { status: 'invalid', reason: 'Superseding evidence must be active and support the same target claim.' } };
          }
          const seen = new Set([existing.id]);
          let cursor: EvidenceRecord | undefined = successor;
          while (cursor?.status === 'superseded' && cursor.supersededById !== null) {
            if (seen.has(cursor.id)) return { kind: 'error', result: { status: 'invalid', reason: 'Evidence supersession cycle detected.' } };
            seen.add(cursor.id);
            cursor = evidence.get(cursor.supersededById);
          }
          if (seen.has(successor.id)) return { kind: 'error', result: { status: 'invalid', reason: 'Evidence supersession cycle detected.' } };
        }
        const updated: EvidenceRecord = {
          ...existing,
          status: op.status,
          supersededById: op.supersededById,
          updatedAt: approval.approvedAt,
        };
        evidence.set(updated.id, updated);
        updatedEvidenceMap.set(updated.id, updated);
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updated.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
            updatedAt: approval.approvedAt,
          };
          decisions.set(updated.id, updated);
          updatedDecisionsMap.set(updated.id, updated);
        }
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [op.decision.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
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
          updatedAt: approval.approvedAt,
        };
        decisions.set(updated.id, updated);
        updatedDecisionsMap.set(updated.id, updated);
        newAuditEntries.push({
          id: `audit:${payload.batchId}:${op.opId}`,
          batchId: payload.batchId,
          opId: op.opId,
          kind: op.kind,
          recordIds: [updated.id],
          actor: 'local-user',
          approvedAt: approval.approvedAt,
          appliedRevision: nextRevision,
        });
        break;
      }
    }
  }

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
    validated = parseLibrarySnapshot(candidateSnapshot);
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
