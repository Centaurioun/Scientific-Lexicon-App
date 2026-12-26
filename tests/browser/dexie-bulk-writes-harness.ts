import Dexie from 'dexie';
import { DexieLibraryRepository, type DexieRepositoryOptions } from '@/adapters/storage/dexie-library';
import { applyChange, approveChange, approveRestore, proposeChange, restoreEmptyLibrary } from '@/application/library';
import { createBackup } from '@/domain/backup';
import { canonicalJson, evaluateChangeOnSnapshot, MAX_CHANGE_OPS_PER_BATCH, type ChangePayload } from '@/domain/changes';
import {
  assertionFixture,
  conceptFixture,
  expressionFixture,
  provenanceFixture,
  snapshotFixture,
} from '../fixtures/canonical-v2';

const TS = '2026-11-27T00:00:00.000Z';

const CANONICAL_DATA_TABLES = [
  'concepts',
  'expressions',
  'assertions',
  'provenance',
  'evidence',
  'relations',
  'domainProfiles',
  'decisions',
  'documents',
  'runs',
  'batches',
  'audit',
  'recoveryHistory',
] as const;

type CanonicalTableName = (typeof CANONICAL_DATA_TABLES)[number];

interface TableCallCounts {
  add: number;
  put: number;
  delete: number;
  bulkAdd: number;
  bulkPut: number;
  bulkDelete: number;
  where: number;
}

type CallCountMap = Record<CanonicalTableName, TableCallCounts>;

function createEmptyCounts(): CallCountMap {
  const counts = {} as CallCountMap;
  for (const name of CANONICAL_DATA_TABLES) {
    counts[name] = { add: 0, put: 0, delete: 0, bulkAdd: 0, bulkPut: 0, bulkDelete: 0, where: 0 };
  }
  return counts;
}

class InstrumentedDexieLibraryRepository extends DexieLibraryRepository {
  counts: CallCountMap = createEmptyCounts();

  constructor(dbName: string, options: DexieRepositoryOptions = {}) {
    super(dbName, options);
    for (const tableName of CANONICAL_DATA_TABLES) {
      const table = this.db[tableName] as unknown as Record<string, (...args: unknown[]) => unknown>;
      for (const method of ['add', 'put', 'delete', 'bulkAdd', 'bulkPut', 'bulkDelete', 'where'] as const) {
        const original = table[method].bind(table);
        table[method] = (...args: unknown[]) => {
          this.counts[tableName][method] += 1;
          return original(...args);
        };
      }
    }
  }

  resetCounts(): void {
    this.counts = createEmptyCounts();
  }
}

export interface BulkWritesBenchmarkReport {
  batch250: {
    status: string;
    durationMs: number;
    parity: boolean;
    conceptCount: number;
    expressionCount: number;
    provenanceCount: number;
    auditCount: number;
    counts: CallCountMap;
    totalPerRecordAddsOnDataTables: number;
    totalBulkAddsOnDataTables: number;
    untouchedTableBulkAdds: number;
  };
  updateAndDelete: {
    status: string;
    parity: boolean;
    counts: CallCountMap;
    totalWhereCalls: number;
    totalPerRecordPuts: number;
    totalPerRecordDeletes: number;
    bulkPutTablesUsed: number;
    bulkDeleteTablesUsed: number;
  };
  restore500: {
    status: string;
    durationMs: number;
    parity: boolean;
    conceptCount: number;
    expressionCount: number;
    counts: CallCountMap;
    totalPerRecordAdds: number;
    totalBulkAdds: number;
    untouchedTableBulkAdds: number;
  };
  duplicateKeyAbort: {
    status: string;
    dbUnchangedAfterAbort: boolean;
  };
}

export async function runDexieBulkWritesBenchmark(dbPrefix: string): Promise<BulkWritesBenchmarkReport> {
  const applyDbName = `${dbPrefix}-apply`;
  const updateDbName = `${dbPrefix}-update`;
  const restoreDbName = `${dbPrefix}-restore`;
  const abortDbName = `${dbPrefix}-abort`;

  const applyRepo = new InstrumentedDexieLibraryRepository(applyDbName);
  const updateRepo = new InstrumentedDexieLibraryRepository(updateDbName);
  const restoreRepo = new InstrumentedDexieLibraryRepository(restoreDbName);
  const abortRepo = new DexieLibraryRepository(abortDbName, {
    afterWritesBeforeCommit: () => {
      throw new Error('Injected fault after bulk writes');
    },
  });

  try {
    // 1. 250-op createConcept apply() batch (MAX_CHANGE_OPS_PER_BATCH)
    const emptySnap = await applyRepo.snapshot();
    const ops250: ChangePayload['ops'] = [];
    for (let i = 0; i < MAX_CHANGE_OPS_PER_BATCH; i += 1) {
      const idx = String(i).padStart(4, '0');
      ops250.push({
        kind: 'createConcept',
        opId: `op-bulk-${idx}`,
        concept: conceptFixture(`c-bulk-${idx}`),
        firstExpression: expressionFixture(`e-bulk-${idx}`, `c-bulk-${idx}`, `synthetic term ${idx}`),
        provenance: provenanceFixture(`p-bulk-${idx}`, `e-bulk-${idx}`),
      });
    }
    const proposal250 = await proposeChange(emptySnap, {
      schemaVersion: 2,
      libraryGeneration: emptySnap.libraryGeneration,
      batchId: 'batch-250-create',
      baseLibraryRevision: emptySnap.libraryRevision,
      ops: ops250,
    });
    const approval250 = approveChange(proposal250);
    const expectedOutcome250 = evaluateChangeOnSnapshot(emptySnap, proposal250.payload, approval250);
    if (expectedOutcome250.kind !== 'apply') {
      throw new Error(`Expected 250-op outcome to apply, got ${expectedOutcome250.kind}`);
    }

    applyRepo.resetCounts();
    const t0 = performance.now();
    const res250 = await applyChange(applyRepo, proposal250, approval250);
    const batch250DurationMs = Math.round((performance.now() - t0) * 100) / 100;
    const batch250Counts = structuredClone(applyRepo.counts);
    const after250Snap = await applyRepo.snapshot();

    const touchedCreateTables: CanonicalTableName[] = ['concepts', 'expressions', 'provenance', 'audit'];
    const untouchedCreateTables = CANONICAL_DATA_TABLES.filter(
      (t) => !touchedCreateTables.includes(t) && t !== 'batches',
    );
    const totalPerRecordAddsOnDataTables = touchedCreateTables.reduce(
      (sum, t) => sum + batch250Counts[t].add,
      0,
    );
    const totalBulkAddsOnDataTables = touchedCreateTables.reduce(
      (sum, t) => sum + batch250Counts[t].bulkAdd,
      0,
    );
    const untouchedTableBulkAdds = untouchedCreateTables.reduce(
      (sum, t) => sum + batch250Counts[t].bulkAdd,
      0,
    );

    // 2. Mixed update + delete apply() batch touching concepts, expressions, assertions, provenance,
    //    evidence, relations, domainProfiles, decisions, documents, runs, and deletes
    const seedEmpty = await updateRepo.snapshot();
    const seedEvidence = {
      id: 'ev-u1',
      targetKind: 'concept-metadata' as const,
      targetId: 'c-u1',
      evidenceType: 'user-review' as const,
      claimSummary: 'Synthetic evidence note',
      sourceLabel: 'Synthetic test fixture',
      sourceDigest: null,
      referenceKey: null,
      policyVersion: null,
      rightsStatus: 'project-synthetic' as const,
      status: 'active' as const,
      supersededById: null,
      createdAt: TS,
      updatedAt: TS,
    };
    const seedRelation = {
      id: 'rel-u1',
      kind: 'related' as const,
      fromConceptId: 'c-u1',
      toConceptId: 'c-u2',
      evidenceIds: ['ev-u1'],
      status: 'active' as const,
      createdAt: TS,
      updatedAt: TS,
    };
    const seedDomainProfile = {
      id: 'dp-u1',
      revision: 0,
      name: 'Synthetic Domain Profile',
      description: 'Initial synthetic domain profile',
      domainTags: ['periodontology'],
      linkedEditorialProfileId: null,
      linkedEditorialWorkspaceGeneration: null,
      status: 'active' as const,
      evidenceIds: ['ev-u1'],
      createdAt: TS,
      updatedAt: TS,
    };
    const seedDecision = {
      id: 'dec-u1',
      revision: 0,
      observedSurface: 'alpha term',
      normalizedKey: 'alpha term',
      domainScope: 'periodontology',
      language: { kind: 'language' as const, tag: 'en' as const },
      conceptId: 'c-u1',
      action: 'accept' as const,
      reason: 'Initial synthetic decision',
      policyVersion: 'v2-test',
      status: 'active' as const,
      createdAt: TS,
      updatedAt: TS,
    };

    const seedProposal = await proposeChange(seedEmpty, {
      schemaVersion: 2,
      libraryGeneration: seedEmpty.libraryGeneration,
      batchId: 'batch-seed-mixed',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-seed-c1',
          concept: conceptFixture('c-u1'),
          firstExpression: expressionFixture('e-u1', 'c-u1', 'alpha term'),
          provenance: provenanceFixture('p-u1', 'e-u1', {
            source: { documentId: 'doc-u1', runId: 'run-u1', start: 0, end: 10 },
          }),
        },
        {
          kind: 'createConcept',
          opId: 'op-seed-c2',
          concept: conceptFixture('c-u2'),
          firstExpression: expressionFixture('e-u2', 'c-u2', 'beta term'),
          provenance: provenanceFixture('p-u2', 'e-u2'),
        },
        {
          kind: 'addExpression',
          opId: 'op-seed-e-del',
          expectedConceptRevision: 0,
          expression: expressionFixture('e-del', 'c-u2', 'gamma obsolete', { role: 'alternative' }),
          provenance: provenanceFixture('p-del', 'e-del'),
        },
        {
          kind: 'assertExpression',
          opId: 'op-seed-assert',
          id: 'e-u1',
          expectedRevision: 0,
          assertion: assertionFixture('a-u1', 'e-u1', 'alpha term', 1),
        },
        {
          kind: 'retainDocument',
          opId: 'op-seed-doc',
          document: { id: 'doc-u1', title: 'Synthetic Doc', text: 'alpha term', createdAt: TS },
          run: {
            id: 'run-u1',
            documentId: 'doc-u1',
            algorithmVersion: 's1-grammar-1+s1-boundary-v1',
            libraryRevision: 0,
            createdAt: TS,
            occurrences: [
              {
                id: 'occ:0:10',
                start: 0,
                end: 10,
                surface: 'alpha term',
                expressionIds: ['e-u1'],
                conceptIds: ['c-u1'],
                state: 'known-form',
                resolvedConceptId: 'c-u1',
              },
            ],
          },
        },
        {
          kind: 'recordEvidence',
          opId: 'op-seed-ev',
          evidence: seedEvidence,
        },
        {
          kind: 'upsertRelation',
          opId: 'op-seed-rel',
          relation: seedRelation,
          expectedRecord: null,
        },
        {
          kind: 'upsertDomainProfile',
          opId: 'op-seed-dp',
          profile: seedDomainProfile,
          expectedRevision: null,
        },
        {
          kind: 'recordCurationDecision',
          opId: 'op-seed-dec',
          decision: seedDecision,
          expectedRevision: null,
        },
      ],
    });
    const seedRes = await applyChange(updateRepo, seedProposal, approveChange(seedProposal));
    if (seedRes.status !== 'applied') {
      throw new Error(`Expected seed batch to apply, got ${seedRes.status}`);
    }

    const seededSnap = await updateRepo.snapshot();
    const seededBackup = await createBackup(seededSnap);
    const persistedEvidence = seededSnap.evidence.find((e) => e.id === 'ev-u1');
    const persistedRelation = seededSnap.relations.find((r) => r.id === 'rel-u1');
    if (!persistedEvidence || !persistedRelation) {
      throw new Error('Expected seeded evidence and relation to exist');
    }

    const mixedProposal = await proposeChange(seededSnap, {
      schemaVersion: 2,
      libraryGeneration: seededSnap.libraryGeneration,
      batchId: 'batch-mixed-update-delete',
      baseLibraryRevision: seededSnap.libraryRevision,
      ops: [
        {
          kind: 'updateConceptMetadata',
          opId: 'op-upd-concept',
          conceptId: 'c-u1',
          expectedRevision: seededSnap.concepts.find((c) => c.id === 'c-u1')?.revision ?? 0,
          labels: [{ language: { kind: 'language', tag: 'en' }, text: 'Alpha Updated' }],
          subjectFields: ['periodontology'],
          definitions: [{ id: 'def-u1', language: { kind: 'language', tag: 'en' }, text: 'Updated synthetic definition', evidenceIds: ['ev-u1'] }],
          notes: 'Updated notes',
          domainProfileIds: [],
        },
        {
          kind: 'editExpression',
          opId: 'op-upd-expr',
          id: 'e-u2',
          expectedRevision: 0,
          text: 'beta term updated',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
        },
        {
          kind: 'revokeAssertion',
          opId: 'op-revoke-assert',
          assertionId: 'a-u1',
          expressionId: 'e-u1',
          expectedExpressionRevision: 1,
          reason: 'Synthetic revocation check',
        },
        {
          kind: 'deleteRetainedDocument',
          opId: 'op-del-doc',
          id: 'doc-u1',
        },
        {
          kind: 'setEvidenceStatus',
          opId: 'op-upd-ev',
          id: 'ev-u1',
          status: 'revoked',
          supersededById: null,
          expectedRecord: persistedEvidence,
        },
        {
          kind: 'setRelationStatus',
          opId: 'op-upd-rel',
          id: 'rel-u1',
          status: 'archived',
          expectedRecord: persistedRelation,
        },
        {
          kind: 'setDomainProfileStatus',
          opId: 'op-upd-dp',
          id: 'dp-u1',
          expectedRevision: 0,
          status: 'archived',
        },
        {
          kind: 'setDecisionStatus',
          opId: 'op-upd-dec',
          id: 'dec-u1',
          expectedRevision: 0,
          status: 'archived',
        },
        {
          kind: 'deleteUnreferencedRecord',
          opId: 'op-del-expr',
          targetKind: 'expression',
          id: 'e-del',
          expectedRevision: 0,
          verifiedBackupDigest: seededBackup.digest,
        },
      ],
    });
    const mixedApproval = approveChange(mixedProposal);
    const expectedMixed = evaluateChangeOnSnapshot(seededSnap, mixedProposal.payload, mixedApproval);
    if (expectedMixed.kind !== 'apply') {
      throw new Error(`Expected mixed outcome to apply, got ${expectedMixed.kind}: ${JSON.stringify(expectedMixed)}`);
    }

    updateRepo.resetCounts();
    const mixedRes = await applyChange(updateRepo, mixedProposal, mixedApproval);
    const mixedCounts = structuredClone(updateRepo.counts);
    const afterMixedSnap = await updateRepo.snapshot();

    const updatedTables: CanonicalTableName[] = [
      'concepts',
      'expressions',
      'assertions',
      'provenance',
      'evidence',
      'relations',
      'domainProfiles',
      'decisions',
    ];
    const deletedTables: CanonicalTableName[] = [
      'provenance',
      'expressions',
      'concepts',
      'runs',
      'documents',
    ];

    // 3. Large restoreEmpty() snapshot (500 concepts / 500 expressions / 500 provenance / 500 audit = 2,000+ rows)
    const restoreConcepts = [];
    const restoreExpressions = [];
    const restoreProvenance = [];
    const restoreAudit = [];
    for (let i = 0; i < 500; i += 1) {
      const idx = String(i).padStart(4, '0');
      restoreConcepts.push(conceptFixture(`c-res-${idx}`));
      restoreExpressions.push(expressionFixture(`e-res-${idx}`, `c-res-${idx}`, `restored term ${idx}`));
      restoreProvenance.push(provenanceFixture(`p-res-${idx}`, `e-res-${idx}`));
      restoreAudit.push({
        id: `audit:batch-res:op-res-${idx}`,
        batchId: 'batch-res',
        opId: `op-res-${idx}`,
        kind: 'createConcept' as const,
        recordIds: [`c-res-${idx}`, `e-res-${idx}`, `p-res-${idx}`],
        actor: 'local-user' as const,
        approvedAt: TS,
        appliedRevision: 1,
      });
    }
    const largeSnapshot = snapshotFixture({
      libraryRevision: 1,
      concepts: restoreConcepts,
      expressions: restoreExpressions,
      provenance: restoreProvenance,
      audit: restoreAudit,
      batches: [
        {
          batchId: 'batch-res',
          digest: 'a'.repeat(64),
          appliedRevision: 1,
          generation: '00000000-0000-4000-8000-000000000001',
          originSchemaVersion: 2,
          replayable: true,
        },
      ],
    });
    const backup = await createBackup(largeSnapshot);
    const restoreApproval = approveRestore(backup);

    restoreRepo.resetCounts();
    const tRestore0 = performance.now();
    const restoreRes = await restoreEmptyLibrary(restoreRepo, backup, restoreApproval);
    const restoreDurationMs = Math.round((performance.now() - tRestore0) * 100) / 100;
    const restoreCounts = structuredClone(restoreRepo.counts);
    const afterRestoreSnap = await restoreRepo.snapshot();

    const nonEmptyRestoreTables: CanonicalTableName[] = [
      'concepts',
      'expressions',
      'provenance',
      'batches',
      'audit',
      'recoveryHistory',
    ];
    const emptyRestoreTables = CANONICAL_DATA_TABLES.filter((t) => !nonEmptyRestoreTables.includes(t));

    // 4. Atomicity / abort rollback check after bulk writes
    const abortBefore = await abortRepo.snapshot();
    const abortProposal = await proposeChange(abortBefore, {
      schemaVersion: 2,
      libraryGeneration: abortBefore.libraryGeneration,
      batchId: 'batch-abort-bulk',
      baseLibraryRevision: abortBefore.libraryRevision,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-abort-1',
          concept: conceptFixture('c-abort-1'),
          firstExpression: expressionFixture('e-abort-1', 'c-abort-1', 'abort term 1'),
          provenance: provenanceFixture('p-abort-1', 'e-abort-1'),
        },
        {
          kind: 'createConcept',
          opId: 'op-abort-2',
          concept: conceptFixture('c-abort-2'),
          firstExpression: expressionFixture('e-abort-2', 'c-abort-2', 'abort term 2'),
          provenance: provenanceFixture('p-abort-2', 'e-abort-2'),
        },
      ],
    });
    const abortRes = await applyChange(abortRepo, abortProposal, approveChange(abortProposal));
    const abortAfter = await abortRepo.snapshot();

    return {
      batch250: {
        status: res250.status,
        durationMs: batch250DurationMs,
        parity: canonicalJson(after250Snap) === canonicalJson(expectedOutcome250.nextSnapshot),
        conceptCount: after250Snap.concepts.length,
        expressionCount: after250Snap.expressions.length,
        provenanceCount: after250Snap.provenance.length,
        auditCount: after250Snap.audit.length,
        counts: batch250Counts,
        totalPerRecordAddsOnDataTables,
        totalBulkAddsOnDataTables,
        untouchedTableBulkAdds,
      },
      updateAndDelete: {
        status: mixedRes.status,
        parity: canonicalJson(afterMixedSnap) === canonicalJson(expectedMixed.nextSnapshot),
        counts: mixedCounts,
        totalWhereCalls: CANONICAL_DATA_TABLES.reduce((sum, t) => sum + mixedCounts[t].where, 0),
        totalPerRecordPuts: updatedTables.reduce((sum, t) => sum + mixedCounts[t].put, 0),
        totalPerRecordDeletes: deletedTables.reduce((sum, t) => sum + mixedCounts[t].delete, 0),
        bulkPutTablesUsed: updatedTables.filter((t) => mixedCounts[t].bulkPut === 1).length,
        bulkDeleteTablesUsed: deletedTables.filter((t) => mixedCounts[t].bulkDelete === 1).length,
      },
      restore500: {
        status: restoreRes.status,
        durationMs: restoreDurationMs,
        parity:
          afterRestoreSnap.concepts.length === 500 &&
          afterRestoreSnap.expressions.length === 500 &&
          afterRestoreSnap.provenance.length === 500 &&
          afterRestoreSnap.audit.length === 500 &&
          afterRestoreSnap.batches.length === 1 &&
          afterRestoreSnap.recoveryHistory.length === 1 &&
          afterRestoreSnap.libraryRevision === 2,
        conceptCount: afterRestoreSnap.concepts.length,
        expressionCount: afterRestoreSnap.expressions.length,
        counts: restoreCounts,
        totalPerRecordAdds: CANONICAL_DATA_TABLES.reduce((sum, t) => sum + restoreCounts[t].add, 0),
        totalBulkAdds: nonEmptyRestoreTables.reduce((sum, t) => sum + restoreCounts[t].bulkAdd, 0),
        untouchedTableBulkAdds: emptyRestoreTables.reduce((sum, t) => sum + restoreCounts[t].bulkAdd, 0),
      },
      duplicateKeyAbort: {
        status: abortRes.status,
        dbUnchangedAfterAbort: canonicalJson(abortAfter) === canonicalJson(abortBefore),
      },
    };
  } finally {
    applyRepo.close();
    updateRepo.close();
    restoreRepo.close();
    abortRepo.close();
    await Promise.all([
      Dexie.delete(applyDbName),
      Dexie.delete(updateDbName),
      Dexie.delete(restoreDbName),
      Dexie.delete(abortDbName),
    ]);
  }
}

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__runDexieBulkWritesBenchmark = runDexieBulkWritesBenchmark;
}
