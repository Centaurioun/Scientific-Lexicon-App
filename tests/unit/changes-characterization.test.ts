import { describe, expect, it } from 'vitest';
import {
  buildChangePreview,
  canonicalJson,
  digest,
  evaluateChangeOnSnapshot,
  MAX_CHANGE_OPS_PER_BATCH,
  parseChangePayload,
  type Approval,
  type ChangeOp,
  type ChangePayload,
} from '@/domain/changes';
import {
  createAssertionRecord,
  createEmptySnapshot,
  DEFAULT_EMPTY_GENERATION,
  type LibrarySnapshot,
} from '@/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-03T10:00:00.000Z';
const BACKUP_DIGEST = 'a'.repeat(64);

async function makeApproval(payload: ChangePayload): Promise<Approval> {
  return {
    batchId: payload.batchId,
    libraryGeneration: payload.libraryGeneration,
    digest: await digest(payload),
    actor: 'local-user',
    approvedAt: TS,
  };
}

async function applyOrThrow(
  snapshot: LibrarySnapshot,
  batchId: string,
  ops: ChangeOp[],
): Promise<{
  snapshot: LibrarySnapshot;
  auditCount: number;
  preview: string[];
  payloadDigest: string;
}> {
  const payload = parseChangePayload({
    schemaVersion: 2,
    libraryGeneration: snapshot.libraryGeneration,
    batchId,
    baseLibraryRevision: snapshot.libraryRevision,
    ops,
  });
  const preview = buildChangePreview(snapshot, payload);
  const approval = await makeApproval(payload);
  const outcome = evaluateChangeOnSnapshot(snapshot, payload, approval);
  if (outcome.kind !== 'apply') {
    throw new Error(
      `Expected apply for ${batchId}, got ${outcome.kind}: ${
        outcome.kind === 'error' ? `${outcome.result.status} - ${outcome.result.reason}` : outcome.revision
      }`,
    );
  }
  return {
    snapshot: outcome.nextSnapshot,
    auditCount: outcome.newAuditEntries.length,
    preview,
    payloadDigest: approval.digest,
  };
}

describe('R0 characterization: evaluateChangeOnSnapshot & buildChangePreview invariants', () => {
  it('enforces generation CAS before replay/revision, idempotent replay, and digest conflicts', async () => {
    const empty = createEmptySnapshot();
    const payload: ChangePayload = parseChangePayload({
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'char-batch-1',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-c1',
          concept: conceptFixture('c1', { createdAt: TS, updatedAt: TS }),
          firstExpression: expressionFixture('e1', 'c1', 'TNF-α', { createdAt: TS, updatedAt: TS }),
          provenance: provenanceFixture('p1', 'e1', { kind: 'manual', createdAt: TS }),
        },
      ],
    });
    const approval = await makeApproval(payload);

    // Generation mismatch wins even if batchId/revision match
    const wrongGen = evaluateChangeOnSnapshot(
      { ...empty, libraryGeneration: 'other-gen' },
      payload,
      approval,
    );
    expect(wrongGen).toEqual({
      kind: 'error',
      result: expect.objectContaining({ status: 'stale' }),
    });

    // Apply once
    const first = evaluateChangeOnSnapshot(empty, payload, approval);
    expect(first.kind).toBe('apply');
    if (first.kind !== 'apply') throw new Error('expected apply');

    // Exact same batchId + digest replays idempotently
    const replay = evaluateChangeOnSnapshot(first.nextSnapshot, payload, approval);
    expect(replay).toEqual({
      kind: 'replay',
      revision: 1,
      generation: DEFAULT_EMPTY_GENERATION,
    });

    // Same batchId with different digest conflicts
    const conflict = evaluateChangeOnSnapshot(first.nextSnapshot, payload, {
      ...approval,
      digest: 'b'.repeat(64),
    });
    expect(conflict).toEqual({
      kind: 'error',
      result: expect.objectContaining({ status: 'conflict' }),
    });

    // Different batchId at old baseLibraryRevision is stale
    const stalePayload = parseChangePayload({ ...payload, batchId: 'char-batch-2' });
    const staleApproval = await makeApproval(stalePayload);
    const stale = evaluateChangeOnSnapshot(first.nextSnapshot, stalePayload, staleApproval);
    expect(stale).toEqual({
      kind: 'error',
      result: expect.objectContaining({ status: 'stale' }),
    });
  });

  it('evaluates ordered mixed batches across all core and Block 02 operation families with deterministic digests and audit order', async () => {
    let snap = createEmptySnapshot();

    // Batch 1: retainDocument + createConcept + addExpression + assertExpression + updateConceptMetadata + updateExpressionLexicalMetadata
    const docText = 'Periodontal ligament stem cells express TNF-α and IL-6.';
    const tnfStart = docText.indexOf('TNF-α');
    const b1 = await applyOrThrow(snap, 'mix-1', [
      {
        kind: 'retainDocument',
        opId: 'op-1-retain',
        document: {
          id: 'doc-1',
          title: 'Synthetic Doc',
          text: docText,
          createdAt: TS,
        },
        run: {
          id: 'run-1',
          documentId: 'doc-1',
          algorithmVersion: 's1-grammar-1+s1-boundary-v1',
          libraryRevision: 0,
          createdAt: TS,
          occurrences: [
            {
              id: 'occ-1',
              surface: 'TNF-α',
              start: tnfStart,
              end: tnfStart + 'TNF-α'.length,
              state: 'new-candidate',
              expressionIds: [],
              conceptIds: [],
              resolvedConceptId: null,
            },
          ],
        },
      },
      {
        kind: 'createConcept',
        opId: 'op-2-c1',
        concept: conceptFixture('c1', { createdAt: TS, updatedAt: TS }),
        firstExpression: expressionFixture('e1', 'c1', 'TNF-α', { createdAt: TS, updatedAt: TS }),
        provenance: provenanceFixture('p1', 'e1', {
          kind: 'reviewed-candidate',
          createdAt: TS,
          source: {
            documentId: 'doc-1',
            runId: 'run-1',
            start: tnfStart,
            end: tnfStart + 'TNF-α'.length,
          },
        }),
      },
      {
        kind: 'addExpression',
        opId: 'op-3-e2',
        expectedConceptRevision: 0,
        expression: expressionFixture('e2', 'c1', 'tumor necrosis factor alpha', {
          role: 'alternative',
          createdAt: TS,
          updatedAt: TS,
        }),
        provenance: provenanceFixture('p2', 'e2', { kind: 'manual', createdAt: TS }),
      },
      {
        kind: 'assertExpression',
        opId: 'op-4-assert',
        id: 'e1',
        expectedRevision: 0,
        assertion: createAssertionRecord({
          id: 'a1',
          expressionId: 'e1',
          value: 'TNF-α',
          recordRevision: 1,
          assertedAt: TS,
        }),
      },
      {
        kind: 'updateConceptMetadata',
        opId: 'op-5-meta',
        conceptId: 'c1',
        expectedRevision: 2,
        labels: [{ language: { kind: 'language', tag: 'en' }, text: 'TNF-alpha' }],
        subjectFields: ['immunology'],
        definitions: [
          {
            id: 'def-1',
            language: { kind: 'language', tag: 'en' },
            text: 'Pro-inflammatory cytokine.',
            evidenceIds: [],
          },
        ],
        notes: 'Characterization note',
        domainProfileIds: [],
      },
      {
        kind: 'updateExpressionLexicalMetadata',
        opId: 'op-6-lex',
        id: 'e2',
        expectedRevision: 0,
        lexicalMetadata: {
          classKind: 'en-invariable',
          allowlistedAlternates: [],
          blockedForms: ['tumor necrosis factor alphas'],
          note: 'Invariable phrase',
          policyRevision: 1,
        },
      },
    ]);

    snap = b1.snapshot;
    expect(b1.auditCount).toBe(6);
    expect(b1.preview).toHaveLength(6);
    expect(snap.libraryRevision).toBe(1);
    expect(snap.audit.map((a) => a.opId)).toEqual([
      'op-1-retain',
      'op-2-c1',
      'op-3-e2',
      'op-4-assert',
      'op-5-meta',
      'op-6-lex',
    ]);

    // Batch 2: second concept, domainProfile, relation, evidence, decision, status updates, editExpression, revokeAssertion
    const b2 = await applyOrThrow(snap, 'mix-2', [
      {
        kind: 'createConcept',
        opId: 'op-7-c2',
        concept: conceptFixture('c2', { createdAt: TS, updatedAt: TS }),
        firstExpression: expressionFixture('e3', 'c2', 'IL-6', { createdAt: TS, updatedAt: TS }),
        provenance: provenanceFixture('p3', 'e3', { kind: 'manual', createdAt: TS }),
      },
      {
        kind: 'upsertDomainProfile',
        opId: 'op-8-dp',
        expectedRevision: null,
        profile: {
          id: 'dp-1',
          name: 'Periodontology',
          description: 'Synthetic periodontology domain profile',
          domainTags: ['periodontology'],
          linkedEditorialProfileId: null,
          linkedEditorialWorkspaceGeneration: null,
          evidenceIds: [],
          status: 'active',
          revision: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      },
      {
        kind: 'upsertRelation',
        opId: 'op-9-rel',
        expectedRecord: null,
        relation: {
          id: 'rel-1',
          fromConceptId: 'c1',
          toConceptId: 'c2',
          kind: 'related',
          status: 'active',
          evidenceIds: [],
          createdAt: TS,
          updatedAt: TS,
        },
      },
      {
        kind: 'recordEvidence',
        opId: 'op-10-ev',
        evidence: {
          id: 'ev-1',
          targetKind: 'relation',
          targetId: 'rel-1',
          evidenceType: 'user-review',
          sourceLabel: 'Synthetic Ref',
          sourceDigest: null,
          referenceKey: null,
          claimSummary: 'Cytokine association',
          policyVersion: 'v1',
          rightsStatus: 'project-synthetic',
          status: 'active',
          supersededById: null,
          createdAt: TS,
          updatedAt: TS,
        },
      },
      {
        kind: 'recordCurationDecision',
        opId: 'op-11-dec',
        expectedRevision: null,
        decision: {
          id: 'dec-1',
          observedSurface: 'TNF-α',
          normalizedKey: 'tnf-α',
          language: { kind: 'language', tag: 'en' },
          domainScope: 'immunology',
          action: 'accept',
          conceptId: 'c1',
          reason: 'Known form',
          policyVersion: 'v1',
          status: 'active',
          revision: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      },
      {
        kind: 'editExpression',
        opId: 'op-12-edit',
        id: 'e3',
        expectedRevision: 0,
        text: 'IL-6 cytokine',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
      },
      {
        kind: 'revokeAssertion',
        opId: 'op-13-revoke',
        assertionId: 'a1',
        expressionId: 'e1',
        expectedExpressionRevision: 1,
        reason: 'Characterization revocation',
      },
    ]);

    snap = b2.snapshot;
    expect(snap.libraryRevision).toBe(2);
    expect(snap.relations).toHaveLength(1);
    expect(snap.domainProfiles).toHaveLength(1);
    expect(snap.evidence).toHaveLength(1);
    expect(snap.decisions).toHaveLength(1);
    expect(snap.assertions[0].status).toBe('revoked');

    // Batch 3: status toggles, moveExpression, deleteRetainedDocument, mergeConcepts, setConceptLifecycle, setExpressionLifecycle, deleteUnreferencedRecord
    const b3 = await applyOrThrow(snap, 'mix-3', [
      {
        kind: 'setRelationStatus',
        opId: 'op-14-rel-arch',
        id: 'rel-1',
        status: 'archived',
        expectedRecord: snap.relations[0],
      },
      {
        kind: 'setDomainProfileStatus',
        opId: 'op-15-dp-arch',
        id: 'dp-1',
        expectedRevision: 0,
        status: 'archived',
      },
      {
        kind: 'setEvidenceStatus',
        opId: 'op-16-ev-arch',
        id: 'ev-1',
        status: 'revoked',
        supersededById: null,
        expectedRecord: snap.evidence[0],
      },
      {
        kind: 'setDecisionStatus',
        opId: 'op-17-dec-arch',
        id: 'dec-1',
        expectedRevision: 0,
        status: 'archived',
      },
      {
        kind: 'deleteRetainedDocument',
        opId: 'op-18-del-doc',
        id: 'doc-1',
      },
      {
        kind: 'moveExpression',
        opId: 'op-19-move',
        expressionId: 'e2',
        expectedExpressionRevision: 1,
        fromConceptId: 'c1',
        expectedFromConceptRevision: snap.concepts.find((c) => c.id === 'c1')!.revision,
        toConceptId: 'c2',
        expectedToConceptRevision: snap.concepts.find((c) => c.id === 'c2')!.revision,
        acknowledgeProtectedImpact: false,
      },
      {
        kind: 'mergeConcepts',
        opId: 'op-20-merge',
        sourceConceptId: 'c2',
        expectedSourceRevision: snap.concepts.find((c) => c.id === 'c2')!.revision + 1,
        targetConceptId: 'c1',
        expectedTargetRevision: snap.concepts.find((c) => c.id === 'c1')!.revision + 1,
        duplicateStrategy: 'keep-distinct',
        acknowledgeProtectedImpact: false,
      },
    ]);

    snap = b3.snapshot;
    expect(snap.libraryRevision).toBe(3);
    expect(snap.documents).toHaveLength(0);
    expect(snap.runs).toHaveLength(0);
    expect(snap.provenance.find((p) => p.id === 'p1')?.source).toBeNull();
    expect(snap.concepts.find((c) => c.id === 'c2')?.mergedIntoConceptId).toBe('c1');

    // Batch 4: create a fresh concept with two expressions, archive one expression, archive concept, and physically delete unreferenced expression
    const b4 = await applyOrThrow(snap, 'mix-4', [
      {
        kind: 'createConcept',
        opId: 'op-21-c3',
        concept: conceptFixture('c3', { createdAt: TS, updatedAt: TS }),
        firstExpression: expressionFixture('e4', 'c3', 'temp-term-a', { createdAt: TS, updatedAt: TS }),
        provenance: provenanceFixture('p4', 'e4', { kind: 'manual', createdAt: TS }),
      },
      {
        kind: 'addExpression',
        opId: 'op-21b-e5',
        expectedConceptRevision: 0,
        expression: expressionFixture('e5', 'c3', 'temp-term-b', { role: 'alternative', createdAt: TS, updatedAt: TS }),
        provenance: provenanceFixture('p5', 'e5', { kind: 'manual', createdAt: TS }),
      },
      {
        kind: 'setExpressionLifecycle',
        opId: 'op-22-expr-arch',
        id: 'e4',
        expectedRevision: 0,
        expectedConceptRevision: 1,
        lifecycleStatus: 'archived',
        acknowledgeProtectedImpact: false,
      },
      {
        kind: 'setConceptLifecycle',
        opId: 'op-23-con-arch',
        id: 'c3',
        expectedRevision: 2,
        lifecycleStatus: 'archived',
        reactivateExpressionIds: [],
        acknowledgeProtectedImpact: false,
      },
      {
        kind: 'deleteUnreferencedRecord',
        opId: 'op-24-del-unref',
        targetKind: 'expression',
        id: 'e4',
        expectedRevision: 1,
        verifiedBackupDigest: BACKUP_DIGEST,
      },
    ]);

    expect(b4.snapshot.libraryRevision).toBe(4);
    expect(b4.snapshot.expressions.find((e) => e.id === 'e4')).toBeUndefined();
    // Determinism check: canonicalJson succeeds on entire resulting snapshot
    expect(() => canonicalJson(b4.snapshot)).not.toThrow();
  });

  it('guarantees late-failure atomicity and enforces exact 250-op batch boundary', async () => {
    const empty = createEmptySnapshot();
    const beforeJson = canonicalJson(empty);

    // Late failure on op #2 leaves input snapshot completely unmodified and returns error
    const failingPayload = parseChangePayload({
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'late-fail-batch',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: 'ok-op',
          concept: conceptFixture('c-ok', { createdAt: TS, updatedAt: TS }),
          firstExpression: expressionFixture('e-ok', 'c-ok', 'ValidTerm', { createdAt: TS, updatedAt: TS }),
          provenance: provenanceFixture('p-ok', 'e-ok', { kind: 'manual', createdAt: TS }),
        },
        {
          kind: 'deleteRetainedDocument',
          opId: 'bad-late-op',
          id: 'nonexistent-doc',
        },
      ],
    });
    const outcome = evaluateChangeOnSnapshot(
      empty,
      failingPayload,
      await makeApproval(failingPayload),
    );
    expect(outcome.kind).toBe('error');
    expect(canonicalJson(empty)).toBe(beforeJson);

    // 250 operations succeed; 251 operations fail schema parse
    const ops250: ChangeOp[] = Array.from({ length: MAX_CHANGE_OPS_PER_BATCH }, (_, i) => ({
      kind: 'createConcept',
      opId: `op-${i}`,
      concept: conceptFixture(`c-${i}`, { createdAt: TS, updatedAt: TS }),
      firstExpression: expressionFixture(`e-${i}`, `c-${i}`, `Term-${i}`, { createdAt: TS, updatedAt: TS }),
      provenance: provenanceFixture(`p-${i}`, `e-${i}`, { kind: 'manual', createdAt: TS }),
    }));
    const ok250 = await applyOrThrow(empty, 'batch-250', ops250);
    expect(ok250.snapshot.concepts).toHaveLength(250);

    expect(() =>
      parseChangePayload({
        schemaVersion: 2,
        libraryGeneration: empty.libraryGeneration,
        batchId: 'batch-251',
        baseLibraryRevision: 0,
        ops: [
          ...ops250,
          {
            kind: 'createConcept',
            opId: 'op-250',
            concept: conceptFixture('c-250', { createdAt: TS, updatedAt: TS }),
            firstExpression: expressionFixture('e-250', 'c-250', 'Term-250', { createdAt: TS, updatedAt: TS }),
            provenance: provenanceFixture('p-250', 'e-250', { kind: 'manual', createdAt: TS }),
          },
        ],
      }),
    ).toThrow(/250/);
  });

  it('SYN-F25: populates updatedAssertions for existing assertion revocation, excludes same-batch created assertions, and provides read-only historical inconsistency detection', async () => {
    const empty = createEmptySnapshot();
    const b1 = await applyOrThrow(empty, 'syn-f25-setup', [
      {
        kind: 'createConcept',
        opId: 'op-f25-c1',
        concept: conceptFixture('c-f25', { createdAt: TS, updatedAt: TS }),
        firstExpression: expressionFixture('e-f25-1', 'c-f25', 'PD', { createdAt: TS, updatedAt: TS }),
        provenance: provenanceFixture('p-f25-1', 'e-f25-1', { kind: 'manual', createdAt: TS }),
      },
      {
        kind: 'addExpression',
        opId: 'op-f25-e2',
        expectedConceptRevision: 0,
        expression: expressionFixture('e-f25-2', 'c-f25', 'sondalama derinliği', {
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          createdAt: TS,
          updatedAt: TS,
        }),
        provenance: provenanceFixture('p-f25-2', 'e-f25-2', { kind: 'manual', createdAt: TS }),
      },
      {
        kind: 'assertExpression',
        opId: 'op-f25-assert-1',
        id: 'e-f25-1',
        expectedRevision: 0,
        assertion: createAssertionRecord({
          id: 'a-f25-1',
          expressionId: 'e-f25-1',
          value: 'PD',
          recordRevision: 1,
          assertedAt: TS,
        }),
      },
    ]);

    const revokePayload = parseChangePayload({
      schemaVersion: 2,
      libraryGeneration: b1.snapshot.libraryGeneration,
      batchId: 'syn-f25-revoke',
      baseLibraryRevision: b1.snapshot.libraryRevision,
      ops: [
        {
          kind: 'revokeAssertion',
          opId: 'op-f25-revoke-1',
          assertionId: 'a-f25-1',
          expressionId: 'e-f25-1',
          expectedExpressionRevision: 1,
          reason: 'Clinical definition updated',
        },
        {
          kind: 'assertExpression',
          opId: 'op-f25-assert-2',
          id: 'e-f25-2',
          expectedRevision: 0,
          assertion: createAssertionRecord({
            id: 'a-f25-2',
            expressionId: 'e-f25-2',
            value: 'sondalama derinliği',
            recordRevision: 1,
            assertedAt: TS,
          }),
        },
        {
          kind: 'revokeAssertion',
          opId: 'op-f25-revoke-2-same-batch',
          assertionId: 'a-f25-2',
          expressionId: 'e-f25-2',
          expectedExpressionRevision: 1,
          reason: 'Immediate same-batch revocation',
        },
      ],
    });
    const revokeOutcome = evaluateChangeOnSnapshot(
      b1.snapshot,
      revokePayload,
      await makeApproval(revokePayload),
    );
    expect(revokeOutcome.kind).toBe('apply');
    if (revokeOutcome.kind !== 'apply') throw new Error('expected apply');

    // Existing assertion must appear in updatedAssertions; same-batch created+revoked assertion must appear in createdAssertions
    expect(revokeOutcome.updatedAssertions).toHaveLength(1);
    expect(revokeOutcome.updatedAssertions[0]).toMatchObject({
      id: 'a-f25-1',
      status: 'revoked',
      revokedAt: TS,
      revocationReason: 'Clinical definition updated',
    });
    expect(revokeOutcome.createdAssertions).toHaveLength(1);
    expect(revokeOutcome.createdAssertions[0]).toMatchObject({
      id: 'a-f25-2',
      status: 'revoked',
      revokedAt: TS,
      revocationReason: 'Immediate same-batch revocation',
    });

    const { detectHistoricalAssertionAuditInconsistencies } = await import('@/domain/changes');
    expect(detectHistoricalAssertionAuditInconsistencies(revokeOutcome.nextSnapshot)).toEqual([]);

    // Simulate historical pre-fix snapshot where audit recorded revokeAssertion but assertion remained active
    const simulatedHistoricalBrokenSnapshot: LibrarySnapshot = {
      ...revokeOutcome.nextSnapshot,
      assertions: revokeOutcome.nextSnapshot.assertions.map((a) =>
        a.id === 'a-f25-1' ? { ...a, status: 'active', revokedAt: null, revocationReason: null } : a,
      ),
    };
    const inconsistencies = detectHistoricalAssertionAuditInconsistencies(simulatedHistoricalBrokenSnapshot);
    expect(inconsistencies).toEqual([
      {
        assertionId: 'a-f25-1',
        expressionId: 'e-f25-1',
        conceptId: 'c-f25',
        auditId: 'audit:syn-f25-revoke:op-f25-revoke-1',
        batchId: 'syn-f25-revoke',
        opId: 'op-f25-revoke-1',
        appliedRevision: 2,
        currentAssertionStatus: 'active',
      },
    ]);
  });
});
