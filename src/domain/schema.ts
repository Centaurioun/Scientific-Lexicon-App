import { z } from 'zod';

const UTC_ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

export const CANONICAL_SCHEMA_VERSION = 2 as const;
export const DEFAULT_EMPTY_GENERATION = '00000000-0000-4000-8000-000000000000' as const;

export function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export const OpaqueIdSchema = z
  .string()
  .min(1, 'ID must not be empty')
  .max(256, 'ID exceeds maximum length')
  .refine((value) => value.trim() === value && value.length > 0, 'ID must not have leading or trailing whitespace')
  .refine((value) => !/[\u0000-\u001F\u007F]/.test(value), 'ID must not contain control characters');

export const RevisionSchema = z
  .number()
  .int('Revision must be an integer')
  .min(0, 'Revision must be nonnegative')
  .refine((value) => Number.isSafeInteger(value), 'Revision must be a safe integer');

export const UtcIsoTimestampSchema = z
  .string()
  .refine((value) => UTC_ISO_REGEX.test(value) && !Number.isNaN(Date.parse(value)), 'Timestamp must be valid UTC ISO 8601');

export const NonBlankTextSchema = z
  .string()
  .min(1, 'Text must not be empty')
  .refine((value) => value.trim().length > 0, 'Text must not be whitespace-only');

export const BoundedShortTextSchema = NonBlankTextSchema.refine(
  (value) => value.length <= 512,
  'Text exceeds maximum 512 UTF-16 characters',
);

export const BoundedNoteTextSchema = z
  .string()
  .max(4096, 'Notes exceed maximum 4096 UTF-16 characters');

export const Sha256HexSchema = z
  .string()
  .refine((value) => SHA256_HEX_REGEX.test(value), 'Digest must be 64 lowercase hexadecimal characters');

export const LanguageTagSchema = z.enum(['en', 'en-US', 'en-GB', 'tr']);
export type LanguageTag = z.infer<typeof LanguageTagSchema>;

export const LanguageUseSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('language'),
      tag: LanguageTagSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('shared'),
    })
    .strict(),
  z
    .object({
      kind: z.literal('undetermined'),
    })
    .strict(),
]);
export type LanguageUse = z.infer<typeof LanguageUseSchema>;

export const EXPRESSION_ROLES = [
  'preferred',
  'alternative',
  'abbreviation',
  'acronym',
  'orthographic',
  'morphological',
  'historical',
  'nonpreferred',
  'unspecified',
] as const;

export const ExpressionRoleSchema = z.enum(EXPRESSION_ROLES);
export type ExpressionRole = z.infer<typeof ExpressionRoleSchema>;

export const ConceptLifecycleStatusSchema = z.enum(['active', 'archived', 'merged']);
export type ConceptLifecycleStatus = z.infer<typeof ConceptLifecycleStatusSchema>;

export const ExpressionLifecycleStatusSchema = z.enum(['active', 'deprecated', 'archived']);
export type ExpressionLifecycleStatus = z.infer<typeof ExpressionLifecycleStatusSchema>;

export const LexicalClassKindSchema = z.enum([
  'unknown',
  'tr-plain-noun',
  'tr-possessive-3sg-compound',
  'tr-softening-stem',
  'tr-nonsoftening-loan',
  'en-regular-noun',
  'en-invariable',
  'scientific-symbol',
]);
export type LexicalClassKind = z.infer<typeof LexicalClassKindSchema>;

export const LexicalMetadataSchema = z
  .object({
    classKind: LexicalClassKindSchema,
    allowlistedAlternates: z.array(BoundedShortTextSchema).max(16),
    blockedForms: z.array(BoundedShortTextSchema).max(16),
    note: z.string().max(512),
    policyRevision: RevisionSchema,
  })
  .strict();
export type LexicalMetadata = z.infer<typeof LexicalMetadataSchema>;

export const DEFAULT_LEXICAL_METADATA: LexicalMetadata = Object.freeze({
  classKind: 'unknown' as const,
  allowlistedAlternates: [],
  blockedForms: [],
  note: '',
  policyRevision: 0,
});

export const ConceptLabelSchema = z
  .object({
    language: LanguageUseSchema,
    text: BoundedShortTextSchema,
  })
  .strict();
export type ConceptLabel = z.infer<typeof ConceptLabelSchema>;

export const ConceptDefinitionSchema = z
  .object({
    id: OpaqueIdSchema,
    language: LanguageUseSchema,
    text: NonBlankTextSchema.refine(
      (v) => v.length <= 2048,
      'Definition exceeds maximum 2048 UTF-16 characters',
    ),
    evidenceIds: z.array(OpaqueIdSchema).max(16),
  })
  .strict();
export type ConceptDefinition = z.infer<typeof ConceptDefinitionSchema>;

export const ConceptSchema = z
  .object({
    id: OpaqueIdSchema,
    revision: RevisionSchema,
    lifecycleStatus: ConceptLifecycleStatusSchema,
    mergedIntoConceptId: OpaqueIdSchema.nullable(),
    labels: z.array(ConceptLabelSchema).max(20),
    subjectFields: z.array(BoundedShortTextSchema).max(16),
    definitions: z.array(ConceptDefinitionSchema).max(20),
    notes: BoundedNoteTextSchema,
    domainProfileIds: z.array(OpaqueIdSchema).max(16),
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict()
  .superRefine((concept, ctx) => {
    if (concept.lifecycleStatus === 'merged' && concept.mergedIntoConceptId === null) {
      ctx.addIssue({
        code: 'custom',
        message: `Merged concept ${concept.id} must specify mergedIntoConceptId`,
      });
    }
    if (concept.lifecycleStatus !== 'merged' && concept.mergedIntoConceptId !== null) {
      ctx.addIssue({
        code: 'custom',
        message: `Non-merged concept ${concept.id} must have mergedIntoConceptId === null`,
      });
    }
    if (concept.mergedIntoConceptId === concept.id) {
      ctx.addIssue({
        code: 'custom',
        message: `Concept ${concept.id} cannot merge into itself`,
      });
    }
  });
export type Concept = z.infer<typeof ConceptSchema>;

export const ExpressionSchema = z
  .object({
    id: OpaqueIdSchema,
    conceptId: OpaqueIdSchema,
    revision: RevisionSchema,
    text: NonBlankTextSchema,
    language: LanguageUseSchema,
    role: ExpressionRoleSchema,
    lifecycleStatus: ExpressionLifecycleStatusSchema,
    lexicalMetadata: LexicalMetadataSchema,
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();
export type Expression = z.infer<typeof ExpressionSchema>;

export const AssertionStatusSchema = z.enum(['active', 'revoked']);
export type AssertionStatus = z.infer<typeof AssertionStatusSchema>;

export const VerificationAssertionSchema = z
  .object({
    id: OpaqueIdSchema,
    expressionId: OpaqueIdSchema,
    field: z.literal('text'),
    value: NonBlankTextSchema,
    recordRevision: RevisionSchema,
    kind: z.literal('user-confirmed'),
    actor: z.literal('local-user'),
    assertedAt: UtcIsoTimestampSchema,
    status: AssertionStatusSchema,
    revokedAt: UtcIsoTimestampSchema.nullable(),
    revocationReason: z.string().max(512).nullable(),
  })
  .strict()
  .superRefine((assertion, ctx) => {
    if (assertion.status === 'active') {
      if (assertion.revokedAt !== null || assertion.revocationReason !== null) {
        ctx.addIssue({
          code: 'custom',
          message: `Active assertion ${assertion.id} must not have revokedAt or revocationReason`,
        });
      }
    } else {
      if (assertion.revokedAt === null || !assertion.revocationReason || assertion.revocationReason.trim().length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: `Revoked assertion ${assertion.id} must include revokedAt and non-blank revocationReason`,
        });
      }
    }
  });
export type VerificationAssertion = z.infer<typeof VerificationAssertionSchema>;

export const ProvenanceSourceSchema = z
  .object({
    documentId: OpaqueIdSchema,
    runId: OpaqueIdSchema,
    start: RevisionSchema,
    end: RevisionSchema,
  })
  .strict()
  .refine((source) => source.end > source.start, 'Provenance source span end must exceed start');
export type ProvenanceSource = z.infer<typeof ProvenanceSourceSchema>;

export const StructuredProvenanceRefSchema = z.discriminatedUnion('origin', [
  z
    .object({
      origin: z.literal('staged-import'),
      importFormat: z.enum(['csv', 'tsv', 'json', 'term-xml']),
      fileDigest: Sha256HexSchema,
      mappingDigest: Sha256HexSchema,
      rowIndex: RevisionSchema,
      rowId: OpaqueIdSchema.optional(),
      reviewedAction: z.enum(['create-new-concept', 'link-existing-concept', 'link-staged-group']).optional(),
      targetConceptId: OpaqueIdSchema.optional(),
      sourceLabel: BoundedShortTextSchema,
    })
    .strict(),
  z
    .object({
      origin: z.literal('reviewed-enrichment'),
      packetId: OpaqueIdSchema,
      taskId: OpaqueIdSchema,
      slotId: OpaqueIdSchema,
      responseDigest: Sha256HexSchema,
      suggestionId: OpaqueIdSchema,
      sourceLabel: BoundedShortTextSchema,
    })
    .strict(),
]);
export type StructuredProvenanceRef = z.infer<typeof StructuredProvenanceRefSchema>;

export const ProvenanceKindSchema = z.enum([
  'manual',
  'reviewed-candidate',
  'staged-import',
  'reviewed-enrichment',
  'legacy-unknown',
]);
export type ProvenanceKind = z.infer<typeof ProvenanceKindSchema>;

export const ProvenanceSchema = z
  .object({
    id: OpaqueIdSchema,
    expressionId: OpaqueIdSchema,
    kind: ProvenanceKindSchema,
    createdAt: UtcIsoTimestampSchema,
    source: ProvenanceSourceSchema.nullable(),
    externalRef: StructuredProvenanceRefSchema.nullable(),
  })
  .strict();
export type Provenance = z.infer<typeof ProvenanceSchema>;

export const EvidenceTargetKindSchema = z.enum([
  'concept-metadata',
  'expression',
  'translation-pair',
  'morphology',
  'relation',
  'domain-profile',
]);
export type EvidenceTargetKind = z.infer<typeof EvidenceTargetKindSchema>;

export const EvidenceTypeSchema = z.enum([
  'observed-source',
  'user-review',
  'staged-import',
  'reviewed-enrichment',
  'external-citation-metadata',
  'expert-review-designation',
  'legacy-unknown',
]);
export type EvidenceType = z.infer<typeof EvidenceTypeSchema>;

export const EvidenceRightsStatusSchema = z.enum([
  'project-synthetic',
  'user-authored',
  'external-metadata-only',
  'unknown',
]);
export type EvidenceRightsStatus = z.infer<typeof EvidenceRightsStatusSchema>;

export const EvidenceStatusSchema = z.enum(['active', 'revoked', 'superseded']);
export type EvidenceStatus = z.infer<typeof EvidenceStatusSchema>;

export const EvidenceRecordSchema = z
  .object({
    id: OpaqueIdSchema,
    targetKind: EvidenceTargetKindSchema,
    targetId: OpaqueIdSchema,
    evidenceType: EvidenceTypeSchema,
    claimSummary: BoundedShortTextSchema,
    sourceLabel: BoundedShortTextSchema,
    sourceDigest: Sha256HexSchema.nullable(),
    referenceKey: BoundedShortTextSchema.nullable(),
    policyVersion: BoundedShortTextSchema.nullable(),
    rightsStatus: EvidenceRightsStatusSchema,
    status: EvidenceStatusSchema,
    supersededById: OpaqueIdSchema.nullable(),
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();
export type EvidenceRecord = z.infer<typeof EvidenceRecordSchema>;

export const ConceptRelationKindSchema = z.enum(['broader', 'related']);
export type ConceptRelationKind = z.infer<typeof ConceptRelationKindSchema>;

export const ConceptRelationSchema = z
  .object({
    id: OpaqueIdSchema,
    kind: ConceptRelationKindSchema,
    fromConceptId: OpaqueIdSchema,
    toConceptId: OpaqueIdSchema,
    evidenceIds: z.array(OpaqueIdSchema).max(16),
    status: z.enum(['active', 'archived']),
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict()
  .refine(
    (rel) => rel.fromConceptId !== rel.toConceptId,
    'Concept relation cannot reference the same concept on both ends',
  );
export type ConceptRelation = z.infer<typeof ConceptRelationSchema>;

export const DomainProfileSchema = z
  .object({
    id: OpaqueIdSchema,
    revision: RevisionSchema,
    name: BoundedShortTextSchema,
    description: z.string().max(2048),
    domainTags: z.array(BoundedShortTextSchema).max(16),
    linkedEditorialProfileId: OpaqueIdSchema.nullable(),
    linkedEditorialWorkspaceGeneration: OpaqueIdSchema.nullable(),
    status: z.enum(['active', 'archived']),
    evidenceIds: z.array(OpaqueIdSchema).max(16),
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();
export type DomainProfile = z.infer<typeof DomainProfileSchema>;

export const CurationDecisionActionSchema = z.enum(['accept', 'reject', 'skip', 'defer']);
export type CurationDecisionAction = z.infer<typeof CurationDecisionActionSchema>;

export const CurationDecisionSchema = z
  .object({
    id: OpaqueIdSchema,
    revision: RevisionSchema,
    observedSurface: BoundedShortTextSchema,
    normalizedKey: BoundedShortTextSchema,
    domainScope: BoundedShortTextSchema,
    language: LanguageUseSchema,
    conceptId: OpaqueIdSchema.nullable(),
    action: CurationDecisionActionSchema,
    reason: BoundedShortTextSchema,
    policyVersion: BoundedShortTextSchema,
    status: z.enum(['active', 'revoked', 'archived']),
    createdAt: UtcIsoTimestampSchema,
    updatedAt: UtcIsoTimestampSchema,
  })
  .strict();
export type CurationDecision = z.infer<typeof CurationDecisionSchema>;

export const OccurrenceStateSchema = z.enum([
  'known-form',
  'new-candidate',
  'possible-new-form',
  'ambiguous',
]);
export type OccurrenceState = z.infer<typeof OccurrenceStateSchema>;

export const OccurrenceSchema = z
  .object({
    id: OpaqueIdSchema,
    start: RevisionSchema,
    end: RevisionSchema,
    surface: NonBlankTextSchema,
    expressionIds: z.array(OpaqueIdSchema),
    conceptIds: z.array(OpaqueIdSchema),
    state: OccurrenceStateSchema,
    resolvedConceptId: OpaqueIdSchema.nullable(),
  })
  .strict()
  .refine((occ) => occ.end > occ.start, 'Occurrence end must exceed start')
  .refine((occ) => occ.surface.length === occ.end - occ.start, 'Occurrence surface length must match UTF-16 span')
  .refine(
    (occ) => new Set(occ.expressionIds).size === occ.expressionIds.length,
    'Occurrence expressionIds must be unique',
  )
  .refine(
    (occ) => new Set(occ.conceptIds).size === occ.conceptIds.length,
    'Occurrence conceptIds must be unique',
  );
export type Occurrence = z.infer<typeof OccurrenceSchema>;

export const RetainedDocumentSchema = z
  .object({
    id: OpaqueIdSchema,
    text: z.string().min(1, 'Retained document text must not be empty'),
    title: NonBlankTextSchema,
    createdAt: UtcIsoTimestampSchema,
  })
  .strict();
export type RetainedDocument = z.infer<typeof RetainedDocumentSchema>;

export const RetainedRunSchema = z
  .object({
    id: OpaqueIdSchema,
    documentId: OpaqueIdSchema,
    algorithmVersion: NonBlankTextSchema,
    libraryRevision: RevisionSchema,
    createdAt: UtcIsoTimestampSchema,
    occurrences: z.array(OccurrenceSchema),
  })
  .strict();
export type RetainedRun = z.infer<typeof RetainedRunSchema>;

export const AppliedBatchSchema = z
  .object({
    batchId: OpaqueIdSchema,
    digest: Sha256HexSchema,
    appliedRevision: RevisionSchema,
    generation: OpaqueIdSchema,
    originSchemaVersion: z.union([z.literal(1), z.literal(2)]),
    replayable: z.boolean(),
  })
  .strict();
export type AppliedBatch = z.infer<typeof AppliedBatchSchema>;

export const ChangeOpKindSchema = z.enum([
  'createConcept',
  'addExpression',
  'editExpression',
  'assertExpression',
  'retainDocument',
  'deleteRetainedDocument',
  'updateConceptMetadata',
  'updateExpressionLexicalMetadata',
  'setExpressionLifecycle',
  'setConceptLifecycle',
  'moveExpression',
  'mergeConcepts',
  'revokeAssertion',
  'deleteUnreferencedRecord',
  'upsertRelation',
  'setRelationStatus',
  'upsertDomainProfile',
  'setDomainProfileStatus',
  'recordEvidence',
  'setEvidenceStatus',
  'recordCurationDecision',
  'setDecisionStatus',
]);
export type ChangeOpKind = z.infer<typeof ChangeOpKindSchema>;

export const AuditEntrySchema = z
  .object({
    id: OpaqueIdSchema,
    batchId: OpaqueIdSchema,
    opId: OpaqueIdSchema,
    kind: ChangeOpKindSchema,
    recordIds: z.array(OpaqueIdSchema),
    actor: z.literal('local-user'),
    approvedAt: UtcIsoTimestampSchema,
    appliedRevision: RevisionSchema,
  })
  .strict();
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

export const RecoveryEventKindSchema = z.enum([
  'migrated-v1',
  'restored-empty',
  'replaced-nonempty',
  'reset-empty',
]);
export type RecoveryEventKind = z.infer<typeof RecoveryEventKindSchema>;

export const RecoveryEventSchema = z
  .object({
    eventId: OpaqueIdSchema,
    kind: RecoveryEventKindSchema,
    occurredAt: UtcIsoTimestampSchema,
    fromGeneration: OpaqueIdSchema.nullable(),
    toGeneration: OpaqueIdSchema,
    fromRevision: RevisionSchema.nullable(),
    toRevision: RevisionSchema,
    sourceBackupDigest: Sha256HexSchema.nullable(),
    sourceSchemaVersion: z.union([z.literal(1), z.literal(2)]).nullable(),
    priorBackupDigest: Sha256HexSchema.nullable(),
  })
  .strict();
export type RecoveryEvent = z.infer<typeof RecoveryEventSchema>;

export const LibrarySnapshotBaseSchema = z
  .object({
    schemaVersion: z.literal(CANONICAL_SCHEMA_VERSION),
    libraryGeneration: OpaqueIdSchema,
    libraryRevision: RevisionSchema,
    concepts: z.array(ConceptSchema),
    expressions: z.array(ExpressionSchema),
    assertions: z.array(VerificationAssertionSchema),
    provenance: z.array(ProvenanceSchema),
    evidence: z.array(EvidenceRecordSchema),
    relations: z.array(ConceptRelationSchema),
    domainProfiles: z.array(DomainProfileSchema),
    decisions: z.array(CurationDecisionSchema),
    documents: z.array(RetainedDocumentSchema),
    runs: z.array(RetainedRunSchema),
    batches: z.array(AppliedBatchSchema),
    audit: z.array(AuditEntrySchema),
    recoveryHistory: z.array(RecoveryEventSchema),
  })
  .strict();

export type LibrarySnapshot = z.infer<typeof LibrarySnapshotBaseSchema>;

export function activeCanonicalExpressions(snapshot: LibrarySnapshot): Expression[] {
  const activeConceptIds = new Set(
    snapshot.concepts.filter((concept) => concept.lifecycleStatus === 'active').map((concept) => concept.id),
  );
  return snapshot.expressions.filter(
    (expression) => expression.lifecycleStatus === 'active' && activeConceptIds.has(expression.conceptId),
  );
}

function assertUniqueIds<T>(items: readonly T[], keyOf: (item: T) => string, label: string): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item);
    if (map.has(key)) {
      throw new Error(`Duplicate ${label} ID: ${key}`);
    }
    map.set(key, item);
  }
  return map;
}

export function validateBroaderRelationAcyclicity(relations: readonly ConceptRelation[]): void {
  const adj = new Map<string, string[]>();
  for (const rel of relations) {
    if (rel.status !== 'active' || rel.kind !== 'broader') continue;
    const list = adj.get(rel.fromConceptId) ?? [];
    list.push(rel.toConceptId);
    adj.set(rel.fromConceptId, list);
  }

  const state = new Map<string, 1 | 2>(); // 1 = visiting, 2 = visited
  const dfs = (node: string): void => {
    state.set(node, 1);
    for (const next of adj.get(node) ?? []) {
      const nextState = state.get(next);
      if (nextState === 1) {
        throw new Error(`Broader concept relation cycle detected involving concept ${next}`);
      }
      if (!nextState) {
        dfs(next);
      }
    }
    state.set(node, 2);
  };

  for (const node of adj.keys()) {
    if (!state.has(node)) {
      dfs(node);
    }
  }
}

export function validateMergeRedirectAcyclicity(conceptsById: ReadonlyMap<string, Concept>): void {
  for (const concept of conceptsById.values()) {
    if (concept.lifecycleStatus !== 'merged' || !concept.mergedIntoConceptId) continue;
    const visited = new Set<string>([concept.id]);
    let cursor: string | null = concept.mergedIntoConceptId;
    while (cursor !== null) {
      if (visited.has(cursor)) {
        throw new Error(`Merged concept redirect cycle detected involving concept ${cursor}`);
      }
      visited.add(cursor);
      const target = conceptsById.get(cursor);
      if (!target) {
        throw new Error(`Merged concept ${concept.id} redirects to missing concept ${cursor}`);
      }
      cursor = target.mergedIntoConceptId;
    }
  }
}

export function validateLibrarySnapshotIntegrity(snapshot: LibrarySnapshot): void {
  const conceptsById = assertUniqueIds(snapshot.concepts, (c) => c.id, 'concept');
  const expressionsById = assertUniqueIds(snapshot.expressions, (e) => e.id, 'expression');
  assertUniqueIds(snapshot.assertions, (a) => a.id, 'assertion');
  assertUniqueIds(snapshot.provenance, (p) => p.id, 'provenance');
  const evidenceById = assertUniqueIds(snapshot.evidence, (e) => e.id, 'evidence');
  assertUniqueIds(snapshot.relations, (r) => r.id, 'relation');
  const domainProfilesById = assertUniqueIds(snapshot.domainProfiles, (d) => d.id, 'domainProfile');
  assertUniqueIds(snapshot.decisions, (d) => d.id, 'decision');
  const documentsById = assertUniqueIds(snapshot.documents, (d) => d.id, 'document');
  const runsById = assertUniqueIds(snapshot.runs, (r) => r.id, 'run');
  const batchesById = assertUniqueIds(snapshot.batches, (b) => b.batchId, 'batch');
  assertUniqueIds(snapshot.audit, (a) => a.id, 'audit');
  assertUniqueIds(snapshot.audit, (a) => a.opId, 'audit opId');
  assertUniqueIds(snapshot.recoveryHistory, (r) => r.eventId, 'recoveryEvent');

  validateMergeRedirectAcyclicity(conceptsById);

  const activeExpressionsPerConcept = new Map<string, number>();
  for (const expr of snapshot.expressions) {
    const parent = conceptsById.get(expr.conceptId);
    if (!parent) {
      throw new Error(`Orphan expression ${expr.id} references missing concept ${expr.conceptId}`);
    }
    if (expr.lifecycleStatus === 'active') {
      if (parent.lifecycleStatus !== 'active') {
        throw new Error(
          `Active expression ${expr.id} cannot belong to inactive concept ${parent.id} (${parent.lifecycleStatus})`,
        );
      }
      activeExpressionsPerConcept.set(
        expr.conceptId,
        (activeExpressionsPerConcept.get(expr.conceptId) ?? 0) + 1,
      );
    }
  }

  for (const concept of snapshot.concepts) {
    if (concept.lifecycleStatus === 'active' && (activeExpressionsPerConcept.get(concept.id) ?? 0) < 1) {
      throw new Error(`Active concept ${concept.id} must have at least one active expression`);
    }
    for (const profileId of concept.domainProfileIds) {
      if (!domainProfilesById.has(profileId)) {
        throw new Error(`Concept ${concept.id} references missing domain profile ${profileId}`);
      }
    }
    for (const def of concept.definitions) {
      for (const evId of def.evidenceIds) {
        if (!evidenceById.has(evId)) {
          throw new Error(`Concept ${concept.id} definition ${def.id} references missing evidence ${evId}`);
        }
      }
    }
  }

  for (const assertion of snapshot.assertions) {
    const expr = expressionsById.get(assertion.expressionId);
    if (!expr) {
      throw new Error(`Assertion ${assertion.id} references missing expression ${assertion.expressionId}`);
    }
    if (assertion.recordRevision > expr.revision) {
      throw new Error(
        `Assertion ${assertion.id} recordRevision ${assertion.recordRevision} exceeds expression revision ${expr.revision}`,
      );
    }
  }

  const activeRelationKeys = new Set<string>();
  for (const rel of snapshot.relations) {
    if (!conceptsById.has(rel.fromConceptId)) {
      throw new Error(`Relation ${rel.id} references missing fromConceptId ${rel.fromConceptId}`);
    }
    if (!conceptsById.has(rel.toConceptId)) {
      throw new Error(`Relation ${rel.id} references missing toConceptId ${rel.toConceptId}`);
    }
    for (const evId of rel.evidenceIds) {
      if (!evidenceById.has(evId)) {
        throw new Error(`Relation ${rel.id} references missing evidence ${evId}`);
      }
    }
    if (rel.status === 'active') {
      const key = `${rel.kind}\u0000${rel.fromConceptId}\u0000${rel.toConceptId}`;
      if (activeRelationKeys.has(key)) {
        throw new Error(`Duplicate active relation ${rel.kind} (${rel.fromConceptId} -> ${rel.toConceptId})`);
      }
      activeRelationKeys.add(key);
    }
  }
  validateBroaderRelationAcyclicity(snapshot.relations);

  for (const dp of snapshot.domainProfiles) {
    for (const evId of dp.evidenceIds) {
      if (!evidenceById.has(evId)) {
        throw new Error(`DomainProfile ${dp.id} references missing evidence ${evId}`);
      }
    }
  }

  for (const ev of snapshot.evidence) {
    if (ev.supersededById !== null && !evidenceById.has(ev.supersededById)) {
      throw new Error(`Evidence ${ev.id} supersededById references missing evidence ${ev.supersededById}`);
    }
  }

  for (const dec of snapshot.decisions) {
    if (dec.conceptId !== null && !conceptsById.has(dec.conceptId)) {
      throw new Error(`Decision ${dec.id} references missing concept ${dec.conceptId}`);
    }
  }

  const runSpans = new Map<string, Set<string>>();
  for (const run of snapshot.runs) {
    const doc = documentsById.get(run.documentId);
    if (!doc) {
      throw new Error(`Retained run ${run.id} references missing document ${run.documentId}`);
    }
    if (run.libraryRevision > snapshot.libraryRevision) {
      throw new Error(
        `Retained run ${run.id} libraryRevision ${run.libraryRevision} exceeds snapshot libraryRevision ${snapshot.libraryRevision}`,
      );
    }
    const seenOccIds = new Set<string>();
    const spans = new Set<string>();
    for (const occ of run.occurrences) {
      if (seenOccIds.has(occ.id)) {
        throw new Error(`Duplicate occurrence ID ${occ.id} in run ${run.id}`);
      }
      seenOccIds.add(occ.id);

      const spanKey = `${occ.start}:${occ.end}`;
      if (spans.has(spanKey)) {
        throw new Error(`Duplicate occurrence span ${spanKey} in run ${run.id}`);
      }
      spans.add(spanKey);

      if (occ.end > doc.text.length) {
        throw new Error(`Occurrence ${occ.id} span [${occ.start}, ${occ.end}) exceeds document length`);
      }
      if (doc.text.slice(occ.start, occ.end) !== occ.surface) {
        throw new Error(`Occurrence ${occ.id} surface does not match document slice at [${occ.start}, ${occ.end})`);
      }
      for (const exprId of occ.expressionIds) {
        if (!expressionsById.has(exprId)) {
          throw new Error(`Occurrence ${occ.id} references missing expression ${exprId}`);
        }
      }
      for (const conceptId of occ.conceptIds) {
        if (!conceptsById.has(conceptId)) {
          throw new Error(`Occurrence ${occ.id} references missing concept ${conceptId}`);
        }
      }
      if (occ.resolvedConceptId !== null && !conceptsById.has(occ.resolvedConceptId)) {
        throw new Error(`Occurrence ${occ.id} resolvedConceptId references missing concept ${occ.resolvedConceptId}`);
      }
    }
    runSpans.set(run.id, spans);
  }

  for (const prov of snapshot.provenance) {
    if (!expressionsById.has(prov.expressionId)) {
      throw new Error(`Provenance ${prov.id} references missing expression ${prov.expressionId}`);
    }
    if (prov.source !== null) {
      const doc = documentsById.get(prov.source.documentId);
      if (!doc) {
        throw new Error(`Provenance ${prov.id} source references missing document ${prov.source.documentId}`);
      }
      const run = runsById.get(prov.source.runId);
      if (!run || run.documentId !== doc.id) {
        throw new Error(`Provenance ${prov.id} source references invalid or mismatched run ${prov.source.runId}`);
      }
      if (prov.source.end > doc.text.length) {
        throw new Error(`Provenance ${prov.id} source span exceeds document length`);
      }
      const spans = runSpans.get(run.id);
      if (!spans || !spans.has(`${prov.source.start}:${prov.source.end}`)) {
        throw new Error(`Provenance ${prov.id} source span does not match any occurrence in run ${run.id}`);
      }
    }
  }

  for (const batch of snapshot.batches) {
    if (batch.appliedRevision > snapshot.libraryRevision) {
      throw new Error(
        `Batch ${batch.batchId} appliedRevision ${batch.appliedRevision} exceeds libraryRevision ${snapshot.libraryRevision}`,
      );
    }
  }

  for (const entry of snapshot.audit) {
    const batch = batchesById.get(entry.batchId);
    if (!batch) {
      throw new Error(`Audit entry ${entry.id} references missing batch ${entry.batchId}`);
    }
    if (entry.appliedRevision !== batch.appliedRevision) {
      throw new Error(
        `Audit entry ${entry.id} appliedRevision ${entry.appliedRevision} does not match batch revision ${batch.appliedRevision}`,
      );
    }
  }
}

export function sortSnapshotCollections(snapshot: LibrarySnapshot): LibrarySnapshot {
  const sortedAssertions = [...snapshot.assertions]
    .sort((a, b) => compareCodeUnits(a.id, b.id))
    .map((assertion) => (Object.isFrozen(assertion) ? assertion : Object.freeze({ ...assertion })));
  Object.freeze(sortedAssertions);

  return {
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    concepts: [...snapshot.concepts].sort((a, b) => compareCodeUnits(a.id, b.id)),
    expressions: [...snapshot.expressions].sort((a, b) => compareCodeUnits(a.id, b.id)),
    assertions: sortedAssertions,
    provenance: [...snapshot.provenance].sort((a, b) => compareCodeUnits(a.id, b.id)),
    evidence: [...snapshot.evidence].sort((a, b) => compareCodeUnits(a.id, b.id)),
    relations: [...snapshot.relations].sort((a, b) => compareCodeUnits(a.id, b.id)),
    domainProfiles: [...snapshot.domainProfiles].sort((a, b) => compareCodeUnits(a.id, b.id)),
    decisions: [...snapshot.decisions].sort((a, b) => compareCodeUnits(a.id, b.id)),
    documents: [...snapshot.documents].sort((a, b) => compareCodeUnits(a.id, b.id)),
    runs: [...snapshot.runs].sort((a, b) => compareCodeUnits(a.id, b.id)),
    batches: [...snapshot.batches].sort((a, b) => compareCodeUnits(a.batchId, b.batchId)),
    audit: [...snapshot.audit].sort((a, b) => compareCodeUnits(a.id, b.id)),
    recoveryHistory: [...snapshot.recoveryHistory].sort((a, b) => compareCodeUnits(a.eventId, b.eventId)),
  };
}

export function createEmptySnapshot(libraryGeneration: string = DEFAULT_EMPTY_GENERATION): LibrarySnapshot {
  return {
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    libraryGeneration,
    libraryRevision: 0,
    concepts: [],
    expressions: [],
    assertions: [],
    provenance: [],
    evidence: [],
    relations: [],
    domainProfiles: [],
    decisions: [],
    documents: [],
    runs: [],
    batches: [],
    audit: [],
    recoveryHistory: [],
  };
}

export function createConceptRecord(input: {
  id: string;
  revision?: number;
  lifecycleStatus?: ConceptLifecycleStatus;
  mergedIntoConceptId?: string | null;
  labels?: ConceptLabel[];
  subjectFields?: string[];
  definitions?: ConceptDefinition[];
  notes?: string;
  domainProfileIds?: string[];
  createdAt: string;
  updatedAt?: string;
}): Concept {
  return ConceptSchema.parse({
    id: input.id,
    revision: input.revision ?? 0,
    lifecycleStatus: input.lifecycleStatus ?? 'active',
    mergedIntoConceptId: input.mergedIntoConceptId ?? null,
    labels: input.labels ?? [],
    subjectFields: input.subjectFields ?? [],
    definitions: input.definitions ?? [],
    notes: input.notes ?? '',
    domainProfileIds: input.domainProfileIds ?? [],
    createdAt: input.createdAt,
    updatedAt: input.updatedAt ?? input.createdAt,
  });
}

export function createExpressionRecord(input: {
  id: string;
  conceptId: string;
  revision?: number;
  text: string;
  language: LanguageUse;
  role: ExpressionRole;
  lifecycleStatus?: ExpressionLifecycleStatus;
  lexicalMetadata?: LexicalMetadata;
  createdAt: string;
  updatedAt?: string;
}): Expression {
  return ExpressionSchema.parse({
    id: input.id,
    conceptId: input.conceptId,
    revision: input.revision ?? 0,
    text: input.text,
    language: input.language,
    role: input.role,
    lifecycleStatus: input.lifecycleStatus ?? 'active',
    lexicalMetadata: input.lexicalMetadata ?? {
      classKind: 'unknown',
      allowlistedAlternates: [],
      blockedForms: [],
      note: '',
      policyRevision: 0,
    },
    createdAt: input.createdAt,
    updatedAt: input.updatedAt ?? input.createdAt,
  });
}

export function createAssertionRecord(input: {
  id: string;
  expressionId: string;
  value: string;
  recordRevision: number;
  assertedAt: string;
  status?: AssertionStatus;
  revokedAt?: string | null;
  revocationReason?: string | null;
}): VerificationAssertion {
  return VerificationAssertionSchema.parse({
    id: input.id,
    expressionId: input.expressionId,
    field: 'text',
    value: input.value,
    recordRevision: input.recordRevision,
    kind: 'user-confirmed',
    actor: 'local-user',
    assertedAt: input.assertedAt,
    status: input.status ?? 'active',
    revokedAt: input.revokedAt ?? null,
    revocationReason: input.revocationReason ?? null,
  });
}

export function createProvenanceRecord(input: {
  id: string;
  expressionId: string;
  kind: ProvenanceKind;
  createdAt: string;
  source?: ProvenanceSource | null;
  externalRef?: StructuredProvenanceRef | null;
}): Provenance {
  return ProvenanceSchema.parse({
    id: input.id,
    expressionId: input.expressionId,
    kind: input.kind,
    createdAt: input.createdAt,
    source: input.source ?? null,
    externalRef: input.externalRef ?? null,
  });
}

export function parseConcept(input: unknown): Concept {
  return ConceptSchema.parse(input);
}

export function parseExpression(input: unknown): Expression {
  return ExpressionSchema.parse(input);
}

export function parseVerificationAssertion(input: unknown): VerificationAssertion {
  return VerificationAssertionSchema.parse(input);
}

export function parseProvenance(input: unknown): Provenance {
  return ProvenanceSchema.parse(input);
}

export function parseRetainedDocument(input: unknown): RetainedDocument {
  return RetainedDocumentSchema.parse(input);
}

export function parseRetainedRun(input: unknown): RetainedRun {
  return RetainedRunSchema.parse(input);
}

export function parseOccurrence(input: unknown): Occurrence {
  return OccurrenceSchema.parse(input);
}

export function parseLibrarySnapshot(input: unknown): LibrarySnapshot {
  const parsed = LibrarySnapshotBaseSchema.parse(input);
  validateLibrarySnapshotIntegrity(parsed);
  return sortSnapshotCollections(parsed);
}

export function isConceptActive(concept: Pick<Concept, 'lifecycleStatus'>): boolean {
  return concept.lifecycleStatus === 'active';
}

export function isExpressionActive(expression: Pick<Expression, 'lifecycleStatus'>): boolean {
  return expression.lifecycleStatus === 'active';
}

const EXPRESSION_PROTECTION_INDEX_THRESHOLD = 32;

const activeTextAssertionIndexCache = new WeakMap<
  readonly VerificationAssertion[],
  Map<string, Set<string>>
>();

function getActiveTextAssertionIndex(
  assertions: readonly VerificationAssertion[],
): Map<string, Set<string>> | null {
  const cached = activeTextAssertionIndexCache.get(assertions);
  if (cached) {
    return cached;
  }

  const index = new Map<string, Set<string>>();
  for (let i = 0; i < assertions.length; i += 1) {
    const assertion = assertions[i];
    if (!Object.isFrozen(assertion)) {
      return null;
    }
    if (assertion.status === 'active' && assertion.field === 'text') {
      let values = index.get(assertion.expressionId);
      if (!values) {
        values = new Set<string>();
        index.set(assertion.expressionId, values);
      }
      values.add(assertion.value);
    }
  }

  activeTextAssertionIndexCache.set(assertions, index);
  return index;
}

/**
 * Returns true when `assertions` contains an active `'text'` verification
 * assertion matching `expression.id` and `expression.text`.
 *
 * For deeply frozen arrays at or above {@link EXPRESSION_PROTECTION_INDEX_THRESHOLD}
 * (such as canonical snapshots produced by {@link parseLibrarySnapshot} and
 * {@link sortSnapshotCollections}), an active-text index is memoized per
 * `assertions` array reference in a module `WeakMap`. Unfrozen arrays or arrays
 * containing unfrozen assertion records bypass the cache and scan linearly so
 * in-place array or record mutations never return stale results.
 */
export function isExpressionProtected(
  expression: Pick<Expression, 'id' | 'text'>,
  assertions: readonly VerificationAssertion[],
): boolean {
  if (assertions.length >= EXPRESSION_PROTECTION_INDEX_THRESHOLD && Object.isFrozen(assertions)) {
    const index = getActiveTextAssertionIndex(assertions);
    if (index) {
      return index.get(expression.id)?.has(expression.text) ?? false;
    }
  }

  return assertions.some(
    (assertion) =>
      assertion.status === 'active' &&
      assertion.expressionId === expression.id &&
      assertion.field === 'text' &&
      assertion.value === expression.text,
  );
}

export function resolveCurrentConceptId(
  conceptId: string,
  conceptsById: ReadonlyMap<string, Concept>,
): string {
  const visited = new Set<string>();
  let cursor = conceptId;
  while (true) {
    if (visited.has(cursor)) return cursor;
    visited.add(cursor);
    const concept = conceptsById.get(cursor);
    if (!concept || concept.lifecycleStatus !== 'merged' || !concept.mergedIntoConceptId) {
      return cursor;
    }
    cursor = concept.mergedIntoConceptId;
  }
}

export function formatLanguageUse(language: LanguageUse): string {
  if (language.kind === 'language') {
    return language.tag;
  }
  return language.kind;
}

export function languageMatchesFilter(
  language: LanguageUse,
  filter: 'all' | 'en' | 'tr' | 'shared',
): boolean {
  if (filter === 'all') return true;
  if (filter === 'shared') return language.kind === 'shared';
  if (filter === 'en') {
    return (
      language.kind === 'language' &&
      (language.tag === 'en' || language.tag === 'en-US' || language.tag === 'en-GB')
    );
  }
  return language.kind === 'language' && language.tag === 'tr';
}

export function languageUseEquals(a: LanguageUse, b: LanguageUse): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'language' && b.kind === 'language') {
    return a.tag === b.tag;
  }
  return true;
}
