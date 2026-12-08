import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import { applyChange, approveChange, approveRestore, proposeChange, restoreEmptyLibrary } from '@/application/library';
import { createBackup, validateAnyBackup } from '@/domain/backup';
import { canonicalJson, evaluateChangeOnSnapshot, type ChangePayload } from '@/domain/changes';
import { assertionFixture, conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';
const TS_REVOKE = '2026-11-26T12:05:00.000Z';

export interface StorageVerificationReport {
  emptyRevision: number;
  afterCreateRevision: number;
  formCountAfterAdd: number;
  pdConceptCount: number;
  orphanStatus: string;
  duplicateIdStatus: string;
  replayStatus: string;
  replayRevision: number;
  conflictStatus: string;
  staleStatus: string;
  duplicateOpStatus: string;
  protectedTextStatus: string;
  protectedLanguageStatus: string;
  abortedStatus: string;
  snapshotUnchangedAfterAbort: boolean;
  simultaneousAppliedCount: number;
  simultaneousStaleCount: number;
  simultaneousNoSilentDataLoss: boolean;
  persistenceSupport: boolean;
  revokedAssertionDurableStatus: string | null;
  revokedAssertionDurableReason: string | null;
  revokedAssertionDurableAt: string | null;
  revokedAssertionPureSnapshotParity: boolean;
  revokedAssertionReplayStatus: string;
  revokedAssertionAlreadyRevokedStatus: string;
  revokedAssertionAbortRollbackUnchanged: boolean;
  revokedAssertionBackupRoundtripValid: boolean;
  sameBatchCreateRevokeStatus: string | null;
  durableDeleteParity: boolean;
}

export async function runDexieStorageInvariants(dbName: string): Promise<StorageVerificationReport> {
  const repoA = new DexieLibraryRepository(dbName);
  const repoB = new DexieLibraryRepository(dbName);

  try {
    const empty = await repoA.snapshot();

    // 1. Create concept + first form -> revision 1
    const p1: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-1',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-1',
          concept: conceptFixture('c1', { createdAt: TS }),
          firstExpression: expressionFixture('e1', 'c1', 'PD', { language: { kind: 'language', tag: 'en' }, role: 'abbreviation', createdAt: TS }),
          provenance: provenanceFixture('p1', 'e1', { createdAt: TS }),
        },
      ],
    };
    const prop1 = await proposeChange(empty, p1);
    const app1 = approveChange(prop1);
    const res1 = await applyChange(repoA, prop1, app1);
    if (res1.status !== 'applied') throw new Error(`Expected applied, got ${res1.status}`);

    // 2. Replay same batchId + same digest -> replay, revision unchanged
    const replayRes = await applyChange(repoA, prop1, app1);

    // 3. Same batchId + different digest -> conflict
    const snap1 = await repoA.snapshot();
    const conflictPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-1',
      baseLibraryRevision: 1,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-conflict',
          concept: conceptFixture('c-conf', { createdAt: TS }),
          firstExpression: expressionFixture('e-conf', 'c-conf', 'IL-1', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-conf', 'e-conf', { createdAt: TS }),
        },
      ],
    };
    const propConf = await proposeChange(snap1, conflictPayload);
    const conflictRes = await applyChange(repoA, propConf, approveChange(propConf));

    // 4. Add second form to c1 and second concept with PD
    const p2: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-2',
      baseLibraryRevision: 1,
      ops: [
        {
          kind: 'addExpression',
          opId: 'op-2',
          expectedConceptRevision: 0,
          expression: expressionFixture('e2', 'c1', 'sondalama derinliği', { language: { kind: 'language', tag: 'tr' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p2', 'e2', { createdAt: TS }),
        },
        {
          kind: 'createConcept',
          opId: 'op-3',
          concept: conceptFixture('c2', { createdAt: TS }),
          firstExpression: expressionFixture('e3', 'c2', 'PD', { language: { kind: 'language', tag: 'en' }, role: 'abbreviation', createdAt: TS }),
          provenance: provenanceFixture('p3', 'e3', { createdAt: TS }),
        },
      ],
    };
    const prop2 = await proposeChange(snap1, p2);
    const res2 = await applyChange(repoA, prop2, approveChange(prop2));
    if (res2.status !== 'applied') throw new Error(`Expected applied for batch-2, got ${res2.status}`);
    const snap2 = await repoA.snapshot();

    // 5. Orphan expression (missing concept) rejected
    const orphanProp = await proposeChange(snap2, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-orphan',
      baseLibraryRevision: 2,
      ops: [
        {
          kind: 'addExpression',
          opId: 'op-orphan',
          expectedConceptRevision: 0,
          expression: expressionFixture('e-orphan', 'missing-concept', 'TNF-α', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-orphan', 'e-orphan', { createdAt: TS }),
        },
      ],
    });
    const orphanRes = await applyChange(repoA, orphanProp, approveChange(orphanProp));

    // 6. Duplicate concept ID rejected
    const dupIdProp = await proposeChange(snap2, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-dupid',
      baseLibraryRevision: 2,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-dupid',
          concept: conceptFixture('c1', { createdAt: TS }),
          firstExpression: expressionFixture('e-dupid', 'c1', 'Duplicate', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-dupid', 'e-dupid', { createdAt: TS }),
        },
      ],
    });
    const dupIdRes = await applyChange(repoA, dupIdProp, approveChange(dupIdProp));

    // 7. Stale base revision rejected
    const staleProp = await proposeChange(snap1, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-stale',
      baseLibraryRevision: 1,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-stale',
          concept: conceptFixture('c-stale', { createdAt: TS }),
          firstExpression: expressionFixture('e-stale', 'c-stale', 'Stale', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-stale', 'e-stale', { createdAt: TS }),
        },
      ],
    });
    const staleRes = await applyChange(repoA, staleProp, approveChange(staleProp));

    // 8. Duplicate opId across batches rejected
    const dupOpProp = await proposeChange(snap2, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-dupop',
      baseLibraryRevision: 2,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-1',
          concept: conceptFixture('c-dupop', { createdAt: TS }),
          firstExpression: expressionFixture('e-dupop', 'c-dupop', 'DupOp', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-dupop', 'e-dupop', { createdAt: TS }),
        },
      ],
    });
    const dupOpRes = await applyChange(repoA, dupOpProp, approveChange(dupOpProp));

    // 9. Assert e1 user-confirmed -> reject text or language edit
    const assertProp = await proposeChange(snap2, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-assert',
      baseLibraryRevision: 2,
      ops: [
        {
          kind: 'assertExpression',
          opId: 'op-assert',
          id: 'e1',
          expectedRevision: 0,
          assertion: assertionFixture('a1', 'e1', 'PD', 1, TS),
        },
      ],
    });
    const assertRes = await applyChange(repoA, assertProp, approveChange(assertProp));
    if (assertRes.status !== 'applied') throw new Error('Expected assert applied');
    const snap3 = await repoA.snapshot();

    const protTextProp = await proposeChange(snap3, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-prot-text',
      baseLibraryRevision: 3,
      ops: [
        {
          kind: 'editExpression',
          opId: 'op-prot-text',
          id: 'e1',
          expectedRevision: 1,
          text: 'Probing Depth',
          language: { kind: 'language', tag: 'en' },
          role: 'abbreviation',
        },
      ],
    });
    const protTextRes = await applyChange(repoA, protTextProp, approveChange(protTextProp));

    const protLangProp = await proposeChange(snap3, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-prot-lang',
      baseLibraryRevision: 3,
      ops: [
        {
          kind: 'editExpression',
          opId: 'op-prot-lang',
          id: 'e1',
          expectedRevision: 1,
          text: 'PD',
          language: { kind: 'language', tag: 'tr' },
          role: 'abbreviation',
        },
      ],
    });
    const protLangRes = await applyChange(repoA, protLangProp, approveChange(protLangProp));

    // 10. Inject mid-transaction exception -> complete rollback
    const abortRepo = new DexieLibraryRepository(dbName, {
      afterWritesBeforeCommit: () => {
        throw new Error('Injected mid-transaction abort');
      },
    });
    const abortProp = await proposeChange(snap3, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-abort',
      baseLibraryRevision: 3,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-abort',
          concept: conceptFixture('c-abort', { createdAt: TS }),
          firstExpression: expressionFixture('e-abort', 'c-abort', 'ShouldRollback', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-abort', 'e-abort', { createdAt: TS }),
        },
      ],
    });
    const abortRes = await applyChange(abortRepo, abortProp, approveChange(abortProp));
    abortRepo.close();
    const snapAfterAbort = await repoA.snapshot();
    const snapshotUnchangedAfterAbort = JSON.stringify(snapAfterAbort) === JSON.stringify(snap3);

    // 11. Two connections stale detection
    const snapB = await repoB.snapshot();
    const propA = await proposeChange(snap3, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-conn-a',
      baseLibraryRevision: 3,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-conn-a',
          concept: conceptFixture('c-conn-a', { createdAt: TS }),
          firstExpression: expressionFixture('e-conn-a', 'c-conn-a', 'ConnA', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-conn-a', 'e-conn-a', { createdAt: TS }),
        },
      ],
    });
    const propB = await proposeChange(snapB, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-conn-b',
      baseLibraryRevision: 3,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-conn-b',
          concept: conceptFixture('c-conn-b', { createdAt: TS }),
          firstExpression: expressionFixture('e-conn-b', 'c-conn-b', 'ConnB', { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS }),
          provenance: provenanceFixture('p-conn-b', 'e-conn-b', { createdAt: TS }),
        },
      ],
    });
    const [resConnA, resConnB] = await Promise.all([
      applyChange(repoA, propA, approveChange(propA)),
      applyChange(repoB, propB, approveChange(propB)),
    ]);
    const concurrentSnapshot = await repoA.snapshot();
    const concurrentAppliedCount = [resConnA, resConnB].filter((result) => result.status === 'applied').length;
    const concurrentStaleCount = [resConnA, resConnB].filter((result) => result.status === 'stale').length;
    const concurrentNoSilentDataLoss = concurrentSnapshot.concepts.filter(
      (concept) => concept.id === 'c-conn-a' || concept.id === 'c-conn-b',
    ).length === 1;

    // 12. SYN-F25: Mid-transaction abort on revokeAssertion rolls back cleanly, then committed revokeAssertion persists across DB reopen
    const e1BeforeRevoke = concurrentSnapshot.expressions.find((e) => e.id === 'e1')!;
    const revokePayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: concurrentSnapshot.libraryGeneration,
      batchId: 'batch-revoke-a1',
      baseLibraryRevision: concurrentSnapshot.libraryRevision,
      ops: [
        {
          kind: 'revokeAssertion',
          opId: 'op-revoke-a1',
          assertionId: 'a1',
          expressionId: 'e1',
          expectedExpressionRevision: e1BeforeRevoke.revision,
          reason: 'Superseded by updated clinical consensus',
        },
      ],
    };
    const revokeProp = await proposeChange(concurrentSnapshot, revokePayload);
    const revokeApproval = { ...approveChange(revokeProp), approvedAt: TS_REVOKE };

    const abortRevokeRepo = new DexieLibraryRepository(dbName, {
      afterWritesBeforeCommit: () => {
        throw new Error('Injected abort during revokeAssertion');
      },
    });
    const abortRevokeRes = await applyChange(abortRevokeRepo, revokeProp, revokeApproval);
    abortRevokeRepo.close();
    const snapAfterAbortRevoke = await repoA.snapshot();
    const revokedAssertionAbortRollbackUnchanged =
      abortRevokeRes.status === 'aborted' &&
      canonicalJson(snapAfterAbortRevoke) === canonicalJson(concurrentSnapshot) &&
      snapAfterAbortRevoke.assertions.find((a) => a.id === 'a1')?.status === 'active';

    // Apply revokeAssertion and verify pure evaluator vs reopened IndexedDB snapshot parity
    const pureRevokeOutcome = evaluateChangeOnSnapshot(concurrentSnapshot, revokePayload, revokeApproval);
    if (pureRevokeOutcome.kind !== 'apply') {
      throw new Error(`Expected pure revokeAssertion apply, got ${pureRevokeOutcome.kind}`);
    }
    const revokeApplyRes = await applyChange(repoA, revokeProp, revokeApproval);
    if (revokeApplyRes.status !== 'applied') {
      throw new Error(`Expected durable revokeAssertion applied, got ${revokeApplyRes.status}`);
    }
    const revokeReplayRes = await applyChange(repoA, revokeProp, revokeApproval);

    repoA.close();
    const reopenedRepo = new DexieLibraryRepository(dbName);
    const reopenedSnap = await reopenedRepo.snapshot();
    const persistedAssertion = reopenedSnap.assertions.find((a) => a.id === 'a1') ?? null;
    const revokedAssertionPureSnapshotParity =
      canonicalJson(reopenedSnap) === canonicalJson(pureRevokeOutcome.nextSnapshot);

    // Attempting to revoke an already-revoked assertion must return conflict
    const e1AfterRevoke = reopenedSnap.expressions.find((e) => e.id === 'e1')!;
    const secondRevokeProp = await proposeChange(reopenedSnap, {
      schemaVersion: 2,
      libraryGeneration: reopenedSnap.libraryGeneration,
      batchId: 'batch-revoke-a1-again',
      baseLibraryRevision: reopenedSnap.libraryRevision,
      ops: [
        {
          kind: 'revokeAssertion',
          opId: 'op-revoke-a1-again',
          assertionId: 'a1',
          expressionId: 'e1',
          expectedExpressionRevision: e1AfterRevoke.revision,
          reason: 'Duplicate revoke attempt',
        },
      ],
    });
    const alreadyRevokedRes = await applyChange(
      reopenedRepo,
      secondRevokeProp,
      approveChange(secondRevokeProp),
    );

    // Same-batch assertExpression + revokeAssertion and validated backup roundtrip
    const snapForSameBatch = await reopenedRepo.snapshot();
    const e2Current = snapForSameBatch.expressions.find((e) => e.id === 'e2')!;
    const sameBatchProp = await proposeChange(snapForSameBatch, {
      schemaVersion: 2,
      libraryGeneration: snapForSameBatch.libraryGeneration,
      batchId: 'batch-create-and-revoke',
      baseLibraryRevision: snapForSameBatch.libraryRevision,
      ops: [
        {
          kind: 'assertExpression',
          opId: 'op-assert-e2',
          id: 'e2',
          expectedRevision: e2Current.revision,
          assertion: assertionFixture('a2', 'e2', e2Current.text, e2Current.revision + 1, TS),
        },
        {
          kind: 'revokeAssertion',
          opId: 'op-revoke-a2-same-batch',
          assertionId: 'a2',
          expressionId: 'e2',
          expectedExpressionRevision: e2Current.revision + 1,
          reason: 'Immediate same-batch correction',
        },
      ],
    });
    const sameBatchApproval = { ...approveChange(sameBatchProp), approvedAt: TS_REVOKE };
    const sameBatchRes = await applyChange(reopenedRepo, sameBatchProp, sameBatchApproval);
    if (sameBatchRes.status !== 'applied') {
      throw new Error(`Expected same-batch assert+revoke applied, got ${sameBatchRes.status}`);
    }

    // Physical deletion parity across separate transactions (deleteUnreferencedRecord on persisted expression)
    const snapBeforeDeleteSetup = await reopenedRepo.snapshot();
    const deleteSetupProp = await proposeChange(snapBeforeDeleteSetup, {
      schemaVersion: 2,
      libraryGeneration: snapBeforeDeleteSetup.libraryGeneration,
      batchId: 'batch-del-setup',
      baseLibraryRevision: snapBeforeDeleteSetup.libraryRevision,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-del-c',
          concept: conceptFixture('c-del', { createdAt: TS }),
          firstExpression: expressionFixture('e-del-1', 'c-del', 'TempPrimary', { createdAt: TS }),
          provenance: provenanceFixture('p-del-1', 'e-del-1', { kind: 'manual', createdAt: TS }),
        },
        {
          kind: 'addExpression',
          opId: 'op-del-e2',
          expectedConceptRevision: 0,
          expression: expressionFixture('e-del-2', 'c-del', 'TempSecondary', { role: 'alternative', createdAt: TS }),
          provenance: provenanceFixture('p-del-2', 'e-del-2', { kind: 'manual', createdAt: TS }),
        },
      ],
    });
    await applyChange(reopenedRepo, deleteSetupProp, approveChange(deleteSetupProp));
    const snapWithDelRecords = await reopenedRepo.snapshot();
    const backupBeforeDel = await createBackup(snapWithDelRecords);
    const delPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: snapWithDelRecords.libraryGeneration,
      batchId: 'batch-del-exec',
      baseLibraryRevision: snapWithDelRecords.libraryRevision,
      ops: [
        {
          kind: 'deleteUnreferencedRecord',
          opId: 'op-del-exec-e2',
          targetKind: 'expression',
          id: 'e-del-2',
          expectedRevision: 0,
          verifiedBackupDigest: backupBeforeDel.digest,
        },
      ],
    };
    const delProp = await proposeChange(snapWithDelRecords, delPayload);
    const delApproval = { ...approveChange(delProp), approvedAt: TS_REVOKE };
    const pureDelOutcome = evaluateChangeOnSnapshot(snapWithDelRecords, delPayload, delApproval);
    if (pureDelOutcome.kind !== 'apply') {
      throw new Error(`Expected pure deleteUnreferencedRecord apply, got ${pureDelOutcome.kind}`);
    }
    const delRes = await applyChange(reopenedRepo, delProp, delApproval);
    if (delRes.status !== 'applied') {
      throw new Error(`Expected durable deleteUnreferencedRecord applied, got ${delRes.status}`);
    }
    reopenedRepo.close();
    const verifyRepo = new DexieLibraryRepository(dbName);
    const finalSnap = await verifyRepo.snapshot();
    const durableDeleteParity =
      canonicalJson(finalSnap) === canonicalJson(pureDelOutcome.nextSnapshot) &&
      finalSnap.expressions.find((e) => e.id === 'e-del-2') === undefined &&
      finalSnap.provenance.find((p) => p.id === 'p-del-2') === undefined;
    const backupEnvelope = await createBackup(finalSnap);
    const serializedBackup = JSON.stringify(backupEnvelope);
    const validatedBackup = await validateAnyBackup(JSON.parse(serializedBackup));
    const isV2Backup =
      validatedBackup.version === 2 && validatedBackup.snapshot.schemaVersion === 2;
    const backupA1 =
      validatedBackup.version === 2
        ? validatedBackup.snapshot.assertions.find((a) => a.id === 'a1')
        : undefined;
    const backupA2 =
      validatedBackup.version === 2
        ? validatedBackup.snapshot.assertions.find((a) => a.id === 'a2')
        : undefined;

    // Full restore roundtrip into a fresh temporary IndexedDB database to prove
    // revoked verification assertions survive backup export, validation, and restore intact.
    const restoreDbName = `${dbName}-restore-roundtrip`;
    const restoreRepo = new DexieLibraryRepository(restoreDbName);
    let restoredAssertionsMatch = false;
    try {
      const restoreRes = await restoreEmptyLibrary(
        restoreRepo,
        validatedBackup,
        approveRestore(validatedBackup),
      );
      restoreRepo.close();
      const reopenedRestoreRepo = new DexieLibraryRepository(restoreDbName);
      try {
        const restoredSnap = await reopenedRestoreRepo.snapshot();
        const restoredA1 = restoredSnap.assertions.find((a) => a.id === 'a1');
        const restoredA2 = restoredSnap.assertions.find((a) => a.id === 'a2');
        restoredAssertionsMatch =
          restoreRes.status === 'applied' &&
          canonicalJson(restoredSnap.assertions) === canonicalJson(finalSnap.assertions) &&
          restoredA1?.status === 'revoked' &&
          restoredA1.expressionId === 'e1' &&
          restoredA1.revocationReason === 'Superseded by updated clinical consensus' &&
          restoredA1.revokedAt === TS_REVOKE &&
          restoredA2?.status === 'revoked' &&
          restoredA2.expressionId === 'e2' &&
          restoredA2.revocationReason === 'Immediate same-batch correction' &&
          restoredA2.revokedAt === TS_REVOKE;
      } finally {
        reopenedRestoreRepo.close();
      }
    } finally {
      await restoreRepo.deleteDatabaseForTest();
    }

    const revokedAssertionBackupRoundtripValid =
      isV2Backup &&
      backupA1?.status === 'revoked' &&
      backupA1.expressionId === 'e1' &&
      backupA1.revocationReason === 'Superseded by updated clinical consensus' &&
      backupA1.revokedAt === TS_REVOKE &&
      backupA2?.status === 'revoked' &&
      backupA2.expressionId === 'e2' &&
      backupA2.revocationReason === 'Immediate same-batch correction' &&
      backupA2.revokedAt === TS_REVOKE &&
      canonicalJson(validatedBackup.snapshot.assertions) === canonicalJson(finalSnap.assertions) &&
      restoredAssertionsMatch;
    const sameBatchAssertion = finalSnap.assertions.find((a) => a.id === 'a2') ?? null;
    verifyRepo.close();

    return {
      emptyRevision: empty.libraryRevision,
      afterCreateRevision: res1.revision,
      formCountAfterAdd: snap2.expressions.filter((e) => e.conceptId === 'c1').length,
      pdConceptCount: new Set(snap2.expressions.filter((e) => e.text === 'PD').map((e) => e.conceptId)).size,
      orphanStatus: orphanRes.status,
      duplicateIdStatus: dupIdRes.status,
      replayStatus: replayRes.status,
      replayRevision: replayRes.status === 'replay' ? replayRes.revision : -1,
      conflictStatus: conflictRes.status,
      staleStatus: staleRes.status,
      duplicateOpStatus: dupOpRes.status,
      protectedTextStatus: protTextRes.status,
      protectedLanguageStatus: protLangRes.status,
      abortedStatus: abortRes.status,
      snapshotUnchangedAfterAbort,
      simultaneousAppliedCount: concurrentAppliedCount,
      simultaneousStaleCount: concurrentStaleCount,
      simultaneousNoSilentDataLoss: concurrentNoSilentDataLoss,
      persistenceSupport: typeof navigator !== 'undefined' && Boolean(navigator.storage?.persist),
      revokedAssertionDurableStatus: persistedAssertion?.status ?? null,
      revokedAssertionDurableReason: persistedAssertion?.revocationReason ?? null,
      revokedAssertionDurableAt: persistedAssertion?.revokedAt ?? null,
      revokedAssertionPureSnapshotParity,
      revokedAssertionReplayStatus: revokeReplayRes.status,
      revokedAssertionAlreadyRevokedStatus: alreadyRevokedRes.status,
      revokedAssertionAbortRollbackUnchanged,
      revokedAssertionBackupRoundtripValid,
      sameBatchCreateRevokeStatus: sameBatchAssertion?.status ?? null,
      durableDeleteParity,
    };
  } finally {
    repoA.close();
    repoB.close();
    await repoA.deleteDatabaseForTest();
  }
}

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__runDexieStorageInvariants =
    runDexieStorageInvariants;
}
