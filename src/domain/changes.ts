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

export { buildChangePreview } from './changes-preview';
import {
  createChangeEvaluationWorkingState,
  finalizeTransitionOutcome,
} from './changes-evaluation-context';
import { applyCoreChangeOp } from './changes-core-handlers';
import { applyLifecycleChangeOp } from './changes-lifecycle-handlers';
import { applyKnowledgeChangeOp } from './changes-knowledge-handlers';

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

export interface EvaluateChangeOptions extends BatchDuplicateVerificationOptions {
  readonly freezeNextSnapshot?: boolean;
}

export function evaluateChangeOnSnapshot(
  currentSnapshot: LibrarySnapshot,
  payload: ChangePayload,
  approval: Approval,
  options: EvaluateChangeOptions = {},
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

  const state = createChangeEvaluationWorkingState(currentSnapshot, payload, approval, nextRevision);

  for (const op of payload.ops) {
    let errOutcome = null;
    switch (op.kind) {
      case 'createConcept':
      case 'addExpression':
      case 'editExpression':
      case 'assertExpression':
      case 'retainDocument':
      case 'deleteRetainedDocument':
      case 'updateConceptMetadata':
      case 'updateExpressionLexicalMetadata':
      case 'revokeAssertion':
        errOutcome = applyCoreChangeOp(state, op);
        break;
      case 'setExpressionLifecycle':
      case 'setConceptLifecycle':
      case 'moveExpression':
      case 'mergeConcepts':
      case 'deleteUnreferencedRecord':
        errOutcome = applyLifecycleChangeOp(state, op);
        break;
      case 'upsertRelation':
      case 'setRelationStatus':
      case 'upsertDomainProfile':
      case 'setDomainProfileStatus':
      case 'recordEvidence':
      case 'setEvidenceStatus':
      case 'recordCurationDecision':
      case 'setDecisionStatus':
        errOutcome = applyKnowledgeChangeOp(state, op);
        break;
    }
    if (errOutcome) {
      return errOutcome;
    }
  }

  return finalizeTransitionOutcome(currentSnapshot, payload, approval, state, {
    freezeNextSnapshot: options.freezeNextSnapshot,
  });
}

export interface HistoricalAssertionAuditInconsistency {
  readonly assertionId: string;
  readonly expressionId: string;
  readonly conceptId: string | null;
  readonly auditId: string;
  readonly batchId: string;
  readonly opId: string;
  readonly appliedRevision: number;
  readonly currentAssertionStatus: VerificationAssertion['status'];
}

/**
 * Read-only diagnostic helper to detect historical libraries where a `revokeAssertion`
 * audit entry was committed before SYN-F25 without persisting the revoked assertion row.
 * Never mutates or auto-reconstructs canonical records.
 */
export function detectHistoricalAssertionAuditInconsistencies(
  snapshot: LibrarySnapshot,
): readonly HistoricalAssertionAuditInconsistency[] {
  const assertionsById = new Map(snapshot.assertions.map((a) => [a.id, a]));
  const expressionsById = new Map(snapshot.expressions.map((e) => [e.id, e]));
  const findings: HistoricalAssertionAuditInconsistency[] = [];
  for (const entry of snapshot.audit) {
    if (entry.kind !== 'revokeAssertion') continue;
    const assertionId = entry.recordIds[0] ?? '';
    const assertion = assertionsById.get(assertionId);
    if (assertion && assertion.status !== 'revoked') {
      const expr = expressionsById.get(assertion.expressionId);
      findings.push({
        assertionId: assertion.id,
        expressionId: assertion.expressionId,
        conceptId: expr?.conceptId ?? entry.recordIds[2] ?? null,
        auditId: entry.id,
        batchId: entry.batchId,
        opId: entry.opId,
        appliedRevision: entry.appliedRevision,
        currentAssertionStatus: assertion.status,
      });
    }
  }
  return findings;
}
