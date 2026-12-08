import { canonicalJson, type ChangeOp, type ChangePayload } from './changes';
import type { LibrarySnapshot } from './schema';
import type { ReviewFieldKind } from './shared-terminology-review';
import { sha256Utf8Sync } from './staging-collections';

/**
 * TF-HARDEN-01 Task A — Shared Canonical Operation Ownership & Receipt Verification
 *
 * Proves exact ownership of a committed canonical batch in `LibrarySnapshot` by binding:
 * 1. Exact canonical proposal digest (`canonicalBatch.digest === expectedCanonicalProposalDigest`)
 * 2. Exact library generation (`canonicalBatch.generation === snapshot.libraryGeneration`)
 * 3. Exact applied revision (when known/expected)
 * 4. Exact canonical audit batch membership:
 *    - exact total batch audit entry count (when `expectedBatchTotalOpCount` is provided or full-batch mode)
 *    - zero duplicate `opId`s
 *    - exact `opId`, `kind`, `appliedRevision`, and ordered `recordIds` for every expected op
 *
 * Legacy or missing-metadata receipts fail closed (never auto-reconcile on `batchId` alone).
 */

export const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;

export interface ExpectedCanonicalOpSpec {
  readonly opId: string;
  readonly kind: ChangeOp['kind'];
  readonly recordIds: readonly string[];
  readonly rowId?: string;
  readonly fieldKind?: ReviewFieldKind;
}

export interface CanonicalBatchOwnershipCheckResult {
  readonly verified: boolean;
  readonly reason: string;
  readonly batchFound: boolean;
  readonly digestMatches: boolean;
  readonly generationMatches: boolean;
  readonly revisionMatches: boolean;
  readonly auditComplete: boolean;
  readonly appliedRevision?: number;
  readonly matchedOpIds: readonly string[];
}

export function isSha256HexDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_HEX_PATTERN.test(value);
}

/**
 * Synchronous canonical proposal digest matching `await digest(payload)` in `src/domain/changes.ts`
 * byte-for-byte (`SHA-256(UTF-8(canonicalJson(payload)))`).
 */
export function computeCanonicalProposalDigestSync(payload: ChangePayload): string {
  return sha256Utf8Sync(canonicalJson(payload));
}

/**
 * Derives the exact `AuditEntry.recordIds` array produced by `evaluateChangeOnSnapshot`
 * for a given canonical `ChangeOp`.
 */
export function deriveExpectedAuditRecordIdsForOp(
  op: ChangeOp,
  snapshot?: LibrarySnapshot,
): readonly string[] {
  const findExpressionConceptId = (expressionId: string): string | null => {
    if (!snapshot) return null;
    return snapshot.expressions.find((e) => e.id === expressionId)?.conceptId ?? null;
  };

  switch (op.kind) {
    case 'createConcept':
      return [op.concept.id, op.firstExpression.id, op.provenance.id];
    case 'addExpression':
      return [op.expression.conceptId, op.expression.id, op.provenance.id];
    case 'editExpression': {
      const conceptId = findExpressionConceptId(op.id);
      return conceptId ? [op.id, conceptId] : [op.id];
    }
    case 'updateExpressionLexicalMetadata': {
      const conceptId = findExpressionConceptId(op.id);
      return conceptId ? [op.id, conceptId] : [op.id];
    }
    case 'assertExpression': {
      const conceptId = findExpressionConceptId(op.id);
      return conceptId ? [op.assertion.id, op.id, conceptId] : [op.assertion.id, op.id];
    }
    case 'revokeAssertion': {
      const conceptId = findExpressionConceptId(op.expressionId);
      return conceptId
        ? [op.assertionId, op.expressionId, conceptId]
        : [op.assertionId, op.expressionId];
    }
    case 'retainDocument':
      return [op.document.id, op.run.id];
    case 'deleteRetainedDocument': {
      if (!snapshot) return [op.id];
      const removedRuns = snapshot.runs.filter((r) => r.documentId === op.id).map((r) => r.id);
      const clearedProv = snapshot.provenance
        .filter((p) => p.source?.documentId === op.id)
        .map((p) => p.id);
      return [op.id, ...removedRuns, ...clearedProv];
    }
    case 'updateConceptMetadata':
      return [op.conceptId];
    case 'upsertRelation':
      return [op.relation.id, op.relation.fromConceptId, op.relation.toConceptId];
    case 'setRelationStatus':
      return [op.id];
    case 'upsertDomainProfile':
      return [op.profile.id];
    case 'setDomainProfileStatus':
      return [op.id];
    case 'recordEvidence':
      return [op.evidence.id, op.evidence.targetId];
    case 'setEvidenceStatus':
      return [op.id];
    case 'recordCurationDecision':
      return [op.decision.id];
    case 'setDecisionStatus':
      return [op.id];
    case 'setExpressionLifecycle': {
      const conceptId = findExpressionConceptId(op.id);
      return conceptId ? [op.id, conceptId] : [op.id];
    }
    case 'setConceptLifecycle': {
      if (!snapshot) return [op.id];
      const childExprs = snapshot.expressions.filter((e) => e.conceptId === op.id);
      if (op.lifecycleStatus === 'archived') {
        return [op.id, ...childExprs.filter((e) => e.lifecycleStatus === 'active').map((e) => e.id)];
      }
      const toReactivate = new Set(op.reactivateExpressionIds);
      return [
        op.id,
        ...childExprs
          .filter((e) => toReactivate.has(e.id) && e.lifecycleStatus !== 'active')
          .map((e) => e.id),
      ];
    }
    case 'moveExpression':
      return [op.expressionId, op.fromConceptId, op.toConceptId];
    case 'mergeConcepts': {
      if (!snapshot) return [op.sourceConceptId, op.targetConceptId];
      const sourceExprIds = snapshot.expressions
        .filter((e) => e.conceptId === op.sourceConceptId)
        .map((e) => e.id);
      return [op.sourceConceptId, op.targetConceptId, ...sourceExprIds];
    }
    case 'deleteUnreferencedRecord': {
      if (op.targetKind === 'expression' && snapshot) {
        const removedProv = snapshot.provenance
          .filter((p) => p.expressionId === op.id && p.source === null)
          .map((p) => p.id);
        return [op.id, ...removedProv];
      }
      return [op.id];
    }
  }
}

export function buildExpectedCanonicalOpSpecs(
  payload: ChangePayload,
  snapshot?: LibrarySnapshot,
  attributionByOpId?: ReadonlyMap<string, { readonly rowId?: string; readonly fieldKind?: ReviewFieldKind }>,
): readonly ExpectedCanonicalOpSpec[] {
  return payload.ops.map((op) => {
    const attr = attributionByOpId?.get(op.opId);
    return {
      opId: op.opId,
      kind: op.kind,
      recordIds: deriveExpectedAuditRecordIdsForOp(op, snapshot),
      ...(attr?.rowId ? { rowId: attr.rowId } : {}),
      ...(attr?.fieldKind ? { fieldKind: attr.fieldKind } : {}),
    };
  });
}

function recordIdsEqualExact(actual: readonly string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < actual.length; i += 1) {
    if (actual[i] !== expected[i]) return false;
  }
  return true;
}

/**
 * Strictly verifies canonical batch ownership in `snapshot`.
 *
 * - `mode: 'full-batch'` (Staging Promotion): requires exact 1:1 audit membership between
 *   `snapshot.audit.filter(e => e.batchId === batchId)` and `expectedOps`.
 * - `mode: 'target-subset'` (Review Inbox per-target receipt): verifies exact full-batch
 *   `canonicalProposalDigest`, optional exact `expectedBatchTotalOpCount`, and exact audit
 *   membership (`opId`, `kind`, `recordIds`, `appliedRevision`) for every op owned by the target.
 */
export function verifyCanonicalBatchOwnership(params: {
  readonly snapshot: LibrarySnapshot;
  readonly batchId: string;
  readonly expectedCanonicalProposalDigest: string | undefined;
  readonly expectedLibraryGeneration?: string;
  readonly expectedAppliedRevision?: number;
  readonly expectedOps: readonly ExpectedCanonicalOpSpec[] | undefined;
  readonly mode: 'full-batch' | 'target-subset';
  readonly expectedBatchTotalOpCount?: number;
}): CanonicalBatchOwnershipCheckResult {
  const {
    snapshot,
    batchId,
    expectedCanonicalProposalDigest,
    expectedLibraryGeneration,
    expectedAppliedRevision,
    expectedOps,
    mode,
    expectedBatchTotalOpCount,
  } = params;

  if (!batchId || typeof batchId !== 'string') {
    return {
      verified: false,
      reason: 'Missing batchId for canonical ownership verification.',
      batchFound: false,
      digestMatches: false,
      generationMatches: false,
      revisionMatches: false,
      auditComplete: false,
      matchedOpIds: [],
    };
  }

  // Fail closed on missing or malformed canonical proposal digest (legacy receipts cannot auto-reconcile).
  if (!isSha256HexDigest(expectedCanonicalProposalDigest)) {
    return {
      verified: false,
      reason: `Batch ${batchId} is missing a valid 64-hex canonicalProposalDigest; refusing unsafe batch-ID-only reconciliation.`,
      batchFound: false,
      digestMatches: false,
      generationMatches: false,
      revisionMatches: false,
      auditComplete: false,
      matchedOpIds: [],
    };
  }

  // Fail closed on missing or empty expected operation specs.
  if (!expectedOps || expectedOps.length === 0 || expectedOps.length > 250) {
    return {
      verified: false,
      reason: `Batch ${batchId} is missing bounded expected operation specifications (1..250); failing closed.`,
      batchFound: false,
      digestMatches: false,
      generationMatches: false,
      revisionMatches: false,
      auditComplete: false,
      matchedOpIds: [],
    };
  }

  const expectedOpIdsSeen = new Set<string>();
  for (const spec of expectedOps) {
    if (
      !spec.opId ||
      !spec.kind ||
      !Array.isArray(spec.recordIds) ||
      spec.recordIds.length === 0 ||
      expectedOpIdsSeen.has(spec.opId)
    ) {
      return {
        verified: false,
        reason: `Batch ${batchId} contains duplicate or malformed expected op specification.`,
        batchFound: false,
        digestMatches: false,
        generationMatches: false,
        revisionMatches: false,
        auditComplete: false,
        matchedOpIds: [],
      };
    }
    expectedOpIdsSeen.add(spec.opId);
  }

  const canonicalBatch = snapshot.batches.find((b) => b.batchId === batchId);
  if (!canonicalBatch) {
    return {
      verified: false,
      reason: `Batch ${batchId} not found in canonical snapshot batches.`,
      batchFound: false,
      digestMatches: false,
      generationMatches: false,
      revisionMatches: false,
      auditComplete: false,
      matchedOpIds: [],
    };
  }

  const generationMatches =
    canonicalBatch.generation === snapshot.libraryGeneration &&
    (expectedLibraryGeneration === undefined ||
      canonicalBatch.generation === expectedLibraryGeneration);
  if (!generationMatches) {
    return {
      verified: false,
      reason: `Batch ${batchId} generation mismatch (canonical "${canonicalBatch.generation}", snapshot "${snapshot.libraryGeneration}").`,
      batchFound: true,
      digestMatches: canonicalBatch.digest === expectedCanonicalProposalDigest,
      generationMatches: false,
      revisionMatches: false,
      auditComplete: false,
      appliedRevision: canonicalBatch.appliedRevision,
      matchedOpIds: [],
    };
  }

  const digestMatches = canonicalBatch.digest === expectedCanonicalProposalDigest;
  if (!digestMatches) {
    return {
      verified: false,
      reason: `Batch ${batchId} canonical digest mismatch: expected "${expectedCanonicalProposalDigest}", canonical "${canonicalBatch.digest}".`,
      batchFound: true,
      digestMatches: false,
      generationMatches: true,
      revisionMatches: false,
      auditComplete: false,
      appliedRevision: canonicalBatch.appliedRevision,
      matchedOpIds: [],
    };
  }

  const revisionMatches =
    expectedAppliedRevision === undefined ||
    canonicalBatch.appliedRevision === expectedAppliedRevision;
  if (!revisionMatches) {
    return {
      verified: false,
      reason: `Batch ${batchId} appliedRevision mismatch: expected ${expectedAppliedRevision}, canonical ${canonicalBatch.appliedRevision}.`,
      batchFound: true,
      digestMatches: true,
      generationMatches: true,
      revisionMatches: false,
      auditComplete: false,
      appliedRevision: canonicalBatch.appliedRevision,
      matchedOpIds: [],
    };
  }

  const batchAuditEntries = snapshot.audit.filter((entry) => entry.batchId === batchId);
  const auditByOpId = new Map<string, (typeof batchAuditEntries)[number]>();
  for (const entry of batchAuditEntries) {
    if (auditByOpId.has(entry.opId)) {
      return {
        verified: false,
        reason: `Batch ${batchId} contains duplicate canonical audit opId "${entry.opId}".`,
        batchFound: true,
        digestMatches: true,
        generationMatches: true,
        revisionMatches: true,
        auditComplete: false,
        appliedRevision: canonicalBatch.appliedRevision,
        matchedOpIds: [],
      };
    }
    auditByOpId.set(entry.opId, entry);
  }

  if (mode === 'full-batch') {
    if (batchAuditEntries.length !== expectedOps.length) {
      return {
        verified: false,
        reason: `Batch ${batchId} audit entry count mismatch: expected ${expectedOps.length}, found ${batchAuditEntries.length}.`,
        batchFound: true,
        digestMatches: true,
        generationMatches: true,
        revisionMatches: true,
        auditComplete: false,
        appliedRevision: canonicalBatch.appliedRevision,
        matchedOpIds: [],
      };
    }
  } else if (
    expectedBatchTotalOpCount !== undefined &&
    batchAuditEntries.length !== expectedBatchTotalOpCount
  ) {
    return {
      verified: false,
      reason: `Batch ${batchId} total audit count mismatch: expected ${expectedBatchTotalOpCount}, found ${batchAuditEntries.length}.`,
      batchFound: true,
      digestMatches: true,
      generationMatches: true,
      revisionMatches: true,
      auditComplete: false,
      appliedRevision: canonicalBatch.appliedRevision,
      matchedOpIds: [],
    };
  }

  const matchedOpIds: string[] = [];
  for (const spec of expectedOps) {
    const entry = auditByOpId.get(spec.opId);
    if (!entry) {
      return {
        verified: false,
        reason: `Batch ${batchId} is missing expected audit entry for opId "${spec.opId}".`,
        batchFound: true,
        digestMatches: true,
        generationMatches: true,
        revisionMatches: true,
        auditComplete: false,
        appliedRevision: canonicalBatch.appliedRevision,
        matchedOpIds,
      };
    }
    if (entry.kind !== spec.kind) {
      return {
        verified: false,
        reason: `Batch ${batchId} audit op "${spec.opId}" kind mismatch: expected "${spec.kind}", found "${entry.kind}".`,
        batchFound: true,
        digestMatches: true,
        generationMatches: true,
        revisionMatches: true,
        auditComplete: false,
        appliedRevision: canonicalBatch.appliedRevision,
        matchedOpIds,
      };
    }
    if (entry.appliedRevision !== canonicalBatch.appliedRevision) {
      return {
        verified: false,
        reason: `Batch ${batchId} audit op "${spec.opId}" appliedRevision ${entry.appliedRevision} does not match batch appliedRevision ${canonicalBatch.appliedRevision}.`,
        batchFound: true,
        digestMatches: true,
        generationMatches: true,
        revisionMatches: true,
        auditComplete: false,
        appliedRevision: canonicalBatch.appliedRevision,
        matchedOpIds,
      };
    }
    if (!recordIdsEqualExact(entry.recordIds, spec.recordIds)) {
      return {
        verified: false,
        reason: `Batch ${batchId} audit op "${spec.opId}" recordIds mismatch: expected [${spec.recordIds.join(', ')}], found [${entry.recordIds.join(', ')}].`,
        batchFound: true,
        digestMatches: true,
        generationMatches: true,
        revisionMatches: true,
        auditComplete: false,
        appliedRevision: canonicalBatch.appliedRevision,
        matchedOpIds,
      };
    }
    matchedOpIds.push(spec.opId);
  }

  return {
    verified: true,
    reason: `Batch ${batchId} verified by exact canonical digest, generation, revision, and audit membership (${matchedOpIds.length} ops).`,
    batchFound: true,
    digestMatches: true,
    generationMatches: true,
    revisionMatches: true,
    auditComplete: true,
    appliedRevision: canonicalBatch.appliedRevision,
    matchedOpIds,
  };
}
