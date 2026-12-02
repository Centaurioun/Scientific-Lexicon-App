import Dexie from 'dexie';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  applyChange,
  approveReplaceLibrary,
  approveChange,
  approveRestore,
  proposeChange,
  replaceNonEmptyLibrary,
  resetLibraryToEmpty,
  restoreEmptyLibrary,
} from '@/application/library';
import { createBackup, recoveryConfirmationPhrase } from '@/domain/backup';
import { canonicalJson, type ChangePayload } from '@/domain/changes';
import { PHRASEBANK_SCHEMA_VERSION, createEmptyPhraseEditorialWorkspace, type PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';

export interface RestoreVerificationReport {
  restoredSemanticParity: boolean;
  nonEmptyRestoreStatus: string;
  nonEmptyReplacementStatus: string;
  replacementSemanticParity: boolean;
  phrasebankPreservedOnReplacementReset: boolean;
  staleReplacementStatus: string;
  resetStatus: string;
  resetAdvancedGenerationAndRevision: boolean;
  replacementRollbackStatus: string;
  replacementRollbackPreserved: boolean;
  maxRevisionRestoreStatus: string;
  wrongApprovalStatus: string;
  abortRestoreStatus: string;
  abortedSchemaOnlyReopens: boolean;
  targetStillEmptyAfterAbort: boolean;
  concurrentSuccessCount: number;
  concurrentConflictCount: number;
  concurrentEmptyBackupSuccessCount: number;
  concurrentEmptyBackupConflictCount: number;
  emptyBackupSemanticParity: boolean;
  corruptedMetadataStatus: string;
  corruptedMetadataPreserved: boolean;
  matcherInvalidatedAfterRestore: boolean;
}

function restoredSemanticParity(
  source: LibrarySnapshot,
  target: LibrarySnapshot,
  sourceDigest: string,
  expectedRevision = source.libraryRevision + 1,
  expectedEventKind: 'restored-empty' | 'replaced-nonempty' = 'restored-empty',
): boolean {
  const content = (snapshot: LibrarySnapshot) => ({
    schemaVersion: snapshot.schemaVersion,
    concepts: snapshot.concepts,
    expressions: snapshot.expressions,
    assertions: snapshot.assertions,
    provenance: snapshot.provenance,
    evidence: snapshot.evidence,
    relations: snapshot.relations,
    domainProfiles: snapshot.domainProfiles,
    decisions: snapshot.decisions,
    documents: snapshot.documents,
    runs: snapshot.runs,
    batches: snapshot.batches.map((batch) => ({
      batchId: batch.batchId,
      digest: batch.digest,
      appliedRevision: batch.appliedRevision,
      originSchemaVersion: batch.originSchemaVersion,
    })),
    audit: snapshot.audit,
  });
  const restoredEvent = target.recoveryHistory.at(-1);
  return canonicalJson(content(target)) === canonicalJson(content(source)) &&
    target.libraryGeneration !== source.libraryGeneration &&
    target.libraryRevision === expectedRevision &&
    target.batches.every((batch) => batch.generation === target.libraryGeneration && !batch.replayable) &&
    target.recoveryHistory.length === source.recoveryHistory.length + 1 &&
    source.recoveryHistory.every((event, index) => canonicalJson(event) === canonicalJson(target.recoveryHistory[index])) &&
    restoredEvent?.kind === expectedEventKind &&
    restoredEvent.toGeneration === target.libraryGeneration &&
    restoredEvent.toRevision === target.libraryRevision &&
    restoredEvent.sourceBackupDigest === sourceDigest &&
    restoredEvent.sourceSchemaVersion === 2 &&
    (expectedEventKind === 'restored-empty'
      ? restoredEvent.fromGeneration === null &&
        restoredEvent.fromRevision === null &&
        restoredEvent.priorBackupDigest === null
      : restoredEvent.fromGeneration !== null &&
        restoredEvent.fromRevision !== null &&
        restoredEvent.priorBackupDigest !== null);
}

export async function runRestoreInvariants(prefix: string): Promise<RestoreVerificationReport> {
  const srcRepo = new DexieLibraryRepository(`${prefix}-src`);
  const dstRepo = new DexieLibraryRepository(`${prefix}-dst`);
  const abortRepo = new DexieLibraryRepository(`${prefix}-abort`, {
    afterWritesBeforeCommit: () => {
      throw new Error('Injected restore write abort');
    },
  });
  const raceRepo1 = new DexieLibraryRepository(`${prefix}-race`);
  const raceRepo2 = new DexieLibraryRepository(`${prefix}-race`);
  const emptyRaceRepo1 = new DexieLibraryRepository(`${prefix}-empty-race`);
  const emptyRaceRepo2 = new DexieLibraryRepository(`${prefix}-empty-race`);
  const corruptRepo = new DexieLibraryRepository(`${prefix}-corrupt-meta`);
  const replacementAbortRepo = new DexieLibraryRepository(`${prefix}-replace-abort`, {
    afterWritesBeforeCommit: () => { throw new Error('Injected replacement transaction failure'); },
  });
  const replacementAbortReader = new DexieLibraryRepository(`${prefix}-replace-abort`);
  const maxRevisionRepo = new DexieLibraryRepository(`${prefix}-max-revision`);

  try {
    // Seed source DB through approved gateway
    const empty = await srcRepo.snapshot();
    const payload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'b-src-1',
      baseLibraryRevision: 0,
      ops: [
        {
          kind: 'createConcept',
          opId: 'op-src-1',
          concept: conceptFixture('c1', { createdAt: TS }),
          firstExpression: expressionFixture('e1', 'c1', 'TNF-α', { createdAt: TS }),
          provenance: provenanceFixture('p1', 'e1', { createdAt: TS }),
        },
      ],
    };
    const prop = await proposeChange(empty, payload);
    const applyRes = await applyChange(srcRepo, prop, approveChange(prop));
    if (applyRes.status !== 'applied') throw new Error('Source seed failed');
    const sourceSnap = await srcRepo.snapshot();
    const backup = await createBackup(sourceSnap);

    // Prepare cached matcher subscribed to dstRepo revision commits
    const matcher = new RevisionCachedRegisteredMatcher();
    dstRepo.subscribeRevision(() => matcher.invalidate());
    // Prime matcher at revision 0 (empty)
    const beforeRestoreMatches = await matcher.matchForRevision(
      (await dstRepo.snapshot()).libraryGeneration,
      0,
      'TNF-α here',
      [],
    );
    if (beforeRestoreMatches.length !== 0) throw new Error('Expected 0 matches before restore');

    // 1. Wrong digest approval rejected
    const wrongApproval = { ...approveRestore(backup), digest: '0'.repeat(64) };
    const wrongRes = await restoreEmptyLibrary(dstRepo, backup, wrongApproval);

    // 2. Valid restore replaces only the existing empty-genesis metadata row.
    await dstRepo.snapshot();
    const validRes = await restoreEmptyLibrary(dstRepo, backup, approveRestore(backup));
    if (validRes.status !== 'applied') throw new Error(`Expected restore applied, got ${validRes.status}`);
    const restoredSnap = await dstRepo.snapshot();
    const restoredSnapshotSemanticParity = restoredSemanticParity(sourceSnap, restoredSnap, backup.digest);
    const phrasebankSnapshot: PhraseEditorialWorkspaceSnapshot = {
      ...createEmptyPhraseEditorialWorkspace(),
      schemaVersion: PHRASEBANK_SCHEMA_VERSION,
      phrases: [{
        id: 'phrase-canonical-ref', revision: 0, kind: 'phrase', rhetoricalFunction: 'methods-analysis',
        section: 'methods', register: 'formal-academic', equivalenceKind: 'unpaired',
        relatedCanonicalConceptIds: ['c1'], archived: false, sourceMarker: 'user-authored',
        createdAt: TS, updatedAt: TS,
      }],
      variants: [{
        id: 'variant-canonical-ref', phraseId: 'phrase-canonical-ref', revision: 0,
        text: 'opaque linked phrase', language: { kind: 'language', tag: 'en' }, role: 'preferred',
        createdAt: TS, updatedAt: TS,
      }],
    };
    const phrasebankSeed = await dstRepo.createPhrasebankWorkspace(phrasebankSnapshot, TS);
    if (phrasebankSeed.status !== 'created') throw new Error('Phrasebank recovery fixture was not created.');

    const afterRestoreMatches = await matcher.matchForRevision(
      restoredSnap.libraryGeneration,
      restoredSnap.libraryRevision,
      'TNF-α here',
      restoredSnap.expressions,
    );
    const matcherInvalidatedAfterRestore =
      afterRestoreMatches.length === 1 && afterRestoreMatches[0].surface === 'TNF-α';

    // 3. Guarded non-empty replacement validates the exact current backup and replaces atomically.
    const secondRes = await restoreEmptyLibrary(dstRepo, backup, approveRestore(backup));
    const currentBeforeReplace = await dstRepo.snapshot();
    const currentBackup = await createBackup(currentBeforeReplace);
    const replaceApproval = approveReplaceLibrary({
      targetBackup: backup,
      targetKind: 'restore-backup',
      currentLibraryGeneration: currentBeforeReplace.libraryGeneration,
      currentLibraryRevision: currentBeforeReplace.libraryRevision,
      currentBackupDigest: currentBackup.digest,
      acknowledgedCurrentBackupDownload: true,
      typedConfirmation: recoveryConfirmationPhrase('restore-backup', currentBeforeReplace),
    });
    const replacementResult = await replaceNonEmptyLibrary(dstRepo, backup, replaceApproval);
    const afterReplacement = await dstRepo.snapshot();
    const replacementSemanticParity =
      restoredSemanticParity(
        sourceSnap,
        afterReplacement,
        backup.digest,
        afterReplacement.libraryRevision,
        'replaced-nonempty',
      ) &&
      afterReplacement.recoveryHistory.at(-1)?.priorBackupDigest === currentBackup.digest &&
      afterReplacement.libraryRevision > currentBeforeReplace.libraryRevision;
    const staleReplacementResult = await replaceNonEmptyLibrary(dstRepo, backup, replaceApproval);

    const resetBefore = await dstRepo.snapshot();
    const resetBackup = await createBackup(resetBefore);
    const resetApproval = approveReplaceLibrary({
      targetBackup: null,
      targetKind: 'reset-empty',
      currentLibraryGeneration: resetBefore.libraryGeneration,
      currentLibraryRevision: resetBefore.libraryRevision,
      currentBackupDigest: resetBackup.digest,
      acknowledgedCurrentBackupDownload: true,
      typedConfirmation: recoveryConfirmationPhrase('reset-empty', resetBefore),
    });
    const resetResult = await resetLibraryToEmpty(dstRepo, resetApproval);
    const afterReset = await dstRepo.snapshot();
    const phrasebankAfterReset = await dstRepo.readPhrasebankWorkspace();
    const phrasebankPreservedOnReplacementReset =
      phrasebankAfterReset?.workspaceGeneration === phrasebankSeed.record.workspaceGeneration &&
      phrasebankAfterReset.snapshotDigest === phrasebankSeed.record.snapshotDigest &&
      phrasebankAfterReset.snapshot.phrases[0]?.relatedCanonicalConceptIds.includes('c1') === true;
    const resetAdvancedGenerationAndRevision =
      afterReset.libraryGeneration !== resetBefore.libraryGeneration &&
      afterReset.libraryRevision > resetBefore.libraryRevision &&
      afterReset.concepts.length === 0 &&
      afterReset.expressions.length === 0 &&
      afterReset.recoveryHistory.some(
        (event) => event.kind === 'reset-empty' && event.priorBackupDigest === resetBackup.digest,
      );

    // A digest-valid maximum-revision backup is refused before any empty-target write.
    const maxRevisionBackup = await createBackup({
      ...createEmptySnapshot('max-revision-source'),
      libraryRevision: Number.MAX_SAFE_INTEGER,
    });
    const maxRevisionResult = await restoreEmptyLibrary(
      maxRevisionRepo,
      maxRevisionBackup,
      approveRestore(maxRevisionBackup),
    );

    // Injected failure after replacement writes rolls every canonical store back.
    const abortSeedRepo = new DexieLibraryRepository(`${prefix}-replace-abort`);
    const abortSeed = await abortSeedRepo.snapshot();
    const abortSeedPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: abortSeed.libraryGeneration,
      batchId: 'b-abort-seed',
      baseLibraryRevision: 0,
      ops: [{
        kind: 'createConcept',
        opId: 'op-abort-seed',
        concept: conceptFixture('c-abort', { createdAt: TS }),
        firstExpression: expressionFixture('e-abort', 'c-abort', 'TNF-α', { createdAt: TS }),
        provenance: provenanceFixture('p-abort', 'e-abort', { createdAt: TS }),
      }],
    };
    const abortSeedProposal = await proposeChange(abortSeed, abortSeedPayload);
    await applyChange(abortSeedRepo, abortSeedProposal, approveChange(abortSeedProposal));
    const abortBefore = await abortSeedRepo.snapshot();
    const abortCurrentBackup = await createBackup(abortBefore);
    const abortApproval = approveReplaceLibrary({
      targetBackup: backup,
      targetKind: 'restore-backup',
      currentLibraryGeneration: abortBefore.libraryGeneration,
      currentLibraryRevision: abortBefore.libraryRevision,
      currentBackupDigest: abortCurrentBackup.digest,
      acknowledgedCurrentBackupDownload: true,
      typedConfirmation: recoveryConfirmationPhrase('restore-backup', abortBefore),
    });
    const replacementAbort = await replaceNonEmptyLibrary(replacementAbortRepo, backup, abortApproval);
    const abortAfter = await replacementAbortReader.snapshot();
    const abortAfterBackup = await createBackup(abortAfter);
    const replacementRollbackPreserved = abortAfterBackup.digest === abortCurrentBackup.digest;
    abortSeedRepo.close();

    // 4. Injected write failure rolls back completely leaving empty target
    const abortRes = await restoreEmptyLibrary(abortRepo, backup, approveRestore(backup));
    const checkAbortRepo = new DexieLibraryRepository(`${prefix}-abort`);
    const abortedStorage = await checkAbortRepo.inspectStorageState();
    const afterAbortSnap = await checkAbortRepo.snapshot();
    const abortedSchemaOnlyReopens = abortedStorage.status === 'fresh-empty' &&
      abortedStorage.version === 2 &&
      afterAbortSnap.libraryGeneration !== '00000000-0000-4000-8000-000000000000';
    checkAbortRepo.close();
    const targetStillEmptyAfterAbort =
      afterAbortSnap.libraryRevision === 0 &&
      afterAbortSnap.concepts.length === 0 &&
      afterAbortSnap.expressions.length === 0 &&
      afterAbortSnap.assertions.length === 0 &&
      afterAbortSnap.provenance.length === 0 &&
      afterAbortSnap.evidence.length === 0 &&
      afterAbortSnap.relations.length === 0 &&
      afterAbortSnap.domainProfiles.length === 0 &&
      afterAbortSnap.decisions.length === 0 &&
      afterAbortSnap.documents.length === 0 &&
      afterAbortSnap.runs.length === 0 &&
      afterAbortSnap.batches.length === 0 &&
      afterAbortSnap.audit.length === 0 &&
      afterAbortSnap.recoveryHistory.length === 0;

    // 5. Two simultaneous restore requests -> at most one succeeds
    const [raceA, raceB] = await Promise.all([
      restoreEmptyLibrary(raceRepo1, backup, approveRestore(backup)),
      restoreEmptyLibrary(raceRepo2, backup, approveRestore(backup)),
    ]);
    const raceStatuses = [raceA.status, raceB.status];
    const concurrentSuccessCount = raceStatuses.filter((s) => s === 'applied').length;
    const concurrentConflictCount = raceStatuses.filter((s) => s === 'conflict').length;

    // An empty backup still claims the empty target. The first restore writes
    // metadata; the concurrent second restore must not report a second apply.
    const emptyBackup = await createBackup(createEmptySnapshot());
    const [emptyRaceA, emptyRaceB] = await Promise.all([
      restoreEmptyLibrary(emptyRaceRepo1, emptyBackup, approveRestore(emptyBackup)),
      restoreEmptyLibrary(emptyRaceRepo2, emptyBackup, approveRestore(emptyBackup)),
    ]);
    const emptyRaceStatuses = [emptyRaceA.status, emptyRaceB.status];
    const concurrentEmptyBackupSuccessCount = emptyRaceStatuses.filter((status) => status === 'applied').length;
    const concurrentEmptyBackupConflictCount = emptyRaceStatuses.filter((status) => status === 'conflict').length;
    const emptyRaceSnapshot = await emptyRaceRepo1.snapshot();
    const emptyBackupStateIntact = restoredSemanticParity(emptyBackup.snapshot, emptyRaceSnapshot, emptyBackup.digest);

    // Malformed existing metadata must be reported and preserved, never replaced.
    const corruptDb = new Dexie(`${prefix}-corrupt-meta`);
    corruptDb.version(1).stores({
      meta: 'key', concepts: 'id', expressions: 'id, conceptId', assertions: 'id, expressionId',
      provenance: 'id, expressionId', documents: 'id', runs: 'id, documentId', batches: 'batchId', audit: 'id, batchId, &opId',
    });
    await corruptDb.open();
    await corruptDb.table('meta').put({ key: 'library', schemaVersion: 99, libraryRevision: 0 });
    corruptDb.close();
    const corruptedMetadataResult = await restoreEmptyLibrary(corruptRepo, backup, approveRestore(backup));
    const inspectCorruptDb = new Dexie(`${prefix}-corrupt-meta`);
    inspectCorruptDb.version(1).stores({
      meta: 'key', concepts: 'id', expressions: 'id, conceptId', assertions: 'id, expressionId',
      provenance: 'id, expressionId', documents: 'id', runs: 'id, documentId', batches: 'batchId', audit: 'id, batchId, &opId',
    });
    await inspectCorruptDb.open();
    const preservedMeta = await inspectCorruptDb.table('meta').get('library');
    inspectCorruptDb.close();
    const corruptedMetadataPreserved = preservedMeta?.schemaVersion === 99 && preservedMeta?.libraryRevision === 0;

    return {
      restoredSemanticParity: restoredSnapshotSemanticParity,
      nonEmptyRestoreStatus: secondRes.status,
      nonEmptyReplacementStatus: replacementResult.status,
      replacementSemanticParity,
      phrasebankPreservedOnReplacementReset,
      staleReplacementStatus: staleReplacementResult.status,
      resetStatus: resetResult.status,
      resetAdvancedGenerationAndRevision,
      replacementRollbackStatus: replacementAbort.status,
      replacementRollbackPreserved,
      maxRevisionRestoreStatus: maxRevisionResult.status,
      wrongApprovalStatus: wrongRes.status,
      abortRestoreStatus: abortRes.status,
      abortedSchemaOnlyReopens,
      targetStillEmptyAfterAbort,
      concurrentSuccessCount,
      concurrentConflictCount,
      concurrentEmptyBackupSuccessCount,
      concurrentEmptyBackupConflictCount,
      emptyBackupSemanticParity: emptyBackupStateIntact,
      corruptedMetadataStatus: corruptedMetadataResult.status,
      corruptedMetadataPreserved,
      matcherInvalidatedAfterRestore,
    };
  } finally {
    srcRepo.close();
    dstRepo.close();
    abortRepo.close();
    raceRepo1.close();
    raceRepo2.close();
    emptyRaceRepo1.close();
    emptyRaceRepo2.close();
    corruptRepo.close();
    replacementAbortRepo.close();
    replacementAbortReader.close();
    maxRevisionRepo.close();
    await srcRepo.deleteDatabaseForTest();
    await dstRepo.deleteDatabaseForTest();
    await abortRepo.deleteDatabaseForTest();
    await raceRepo1.deleteDatabaseForTest();
    await emptyRaceRepo1.deleteDatabaseForTest();
    await corruptRepo.deleteDatabaseForTest();
    await replacementAbortRepo.deleteDatabaseForTest();
    await maxRevisionRepo.deleteDatabaseForTest();
    await dstRepo.deleteDatabaseForTest();
  }
}

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__runRestoreInvariants = runRestoreInvariants;
}
