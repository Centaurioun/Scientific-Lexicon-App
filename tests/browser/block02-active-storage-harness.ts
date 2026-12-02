import Dexie from 'dexie';
import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import { applyChange, approveChange, approveRestore, proposeChange, restoreEmptyLibrary } from '@/application/library';
import { createBackup } from '@/domain/backup';
import { canonicalJson, digest, type ChangePayload } from '@/domain/changes';
import { buildFrozenLegacyV1PopulatedSnapshot } from '@/domain/block02-legacy-v1-fixtures';
import {
  LEGACY_NATIVE_VERSION,
  LEGACY_STORE_KEYS,
  ADDED_V2_STORE_KEYS,
  migrateApprovedLegacyV1,
  previewLegacyV1Migration,
} from '@/adapters/storage/v1-migration-storage';
import { createConceptRecord, createExpressionRecord, createProvenanceRecord } from '@/domain/schema';

const TS = '2026-12-01T12:00:00.000Z';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

async function seedPopulatedV1(name: string): Promise<void> {
  const snapshot = buildFrozenLegacyV1PopulatedSnapshot();
  const open = indexedDB.open(name, LEGACY_NATIVE_VERSION);
  open.onupgradeneeded = () => {
    for (const [store, keyPath] of Object.entries(LEGACY_STORE_KEYS)) {
      const table = open.result.createObjectStore(store, { keyPath });
      if (store === 'expressions') table.createIndex('conceptId', 'conceptId');
      if (store === 'assertions' || store === 'provenance') table.createIndex('expressionId', 'expressionId');
      if (store === 'runs') table.createIndex('documentId', 'documentId');
      if (store === 'audit') {
        table.createIndex('batchId', 'batchId');
        table.createIndex('opId', 'opId', { unique: true });
      }
    }
  };
  const db = await request(open);
  const tx = db.transaction(Object.keys(LEGACY_STORE_KEYS), 'readwrite');
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Legacy seed aborted.'));
  });
  tx.objectStore('meta').add({ key: 'library', schemaVersion: 1, libraryRevision: snapshot.libraryRevision });
  for (const name of Object.keys(LEGACY_STORE_KEYS) as Array<keyof typeof LEGACY_STORE_KEYS>) {
    if (name !== 'meta') for (const row of snapshot[name]) tx.objectStore(name).add(row);
  }
  await done;
  db.close();
}

export async function runBlock02ActiveStorageHarness(prefix: string) {
  const fresh = new DexieLibraryRepository(`${prefix}-fresh`);
  const populated = new DexieLibraryRepository(`${prefix}-populated-v1`);
  const migratedRepo = new DexieLibraryRepository(`${prefix}-migrated-v1`);
  const concurrentGenesis1 = new DexieLibraryRepository(`${prefix}-concurrent-genesis`);
  const concurrentGenesis2 = new DexieLibraryRepository(`${prefix}-concurrent-genesis`);
  const missingMetaRepo = new DexieLibraryRepository(`${prefix}-missing-meta`);
  const phraseRepo = new DexieLibraryRepository(`${prefix}-phrase-preservation`);
  try {
    const firstInspection = await fresh.inspectStorageState();
    const empty = await fresh.snapshot();
    const persisted = await fresh.snapshot();
    const [genesisA, genesisB] = await Promise.all([
      concurrentGenesis1.snapshot(), concurrentGenesis2.snapshot(),
    ]);
    const concurrentGenesisShared = genesisA.libraryGeneration === genesisB.libraryGeneration &&
      genesisA.libraryRevision === 0 && genesisB.libraryRevision === 0 &&
      genesisA.libraryGeneration !== '00000000-0000-4000-8000-000000000000' &&
      (await concurrentGenesis1.inspectStorageState()).status === 'ready-v2';

    const missingMetaDatabase = new Dexie(`${prefix}-missing-meta`);
    missingMetaDatabase.version(1).stores(LEGACY_STORE_KEYS);
    missingMetaDatabase.version(2).stores({ ...LEGACY_STORE_KEYS, ...ADDED_V2_STORE_KEYS });
    await missingMetaDatabase.open();
    await missingMetaDatabase.table('concepts').put({ id: 'canonical-record-without-meta' });
    missingMetaDatabase.close();
    const missingMetaRejected = (await missingMetaRepo.inspectStorageState()).status === 'corrupted-or-unavailable';
    const payload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'b2-active-storage-create',
      baseLibraryRevision: 0,
      ops: [{
        kind: 'createConcept', opId: 'b2-active-storage-op',
        concept: createConceptRecord({ id: 'b2-active-c', createdAt: TS }),
        firstExpression: createExpressionRecord({
          id: 'b2-active-e', conceptId: 'b2-active-c', text: 'TNF-α',
          language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: TS,
        }),
        provenance: createProvenanceRecord({
          id: 'b2-active-p', expressionId: 'b2-active-e', kind: 'manual', createdAt: TS,
        }),
      }],
    };
    const proposal = await proposeChange(empty, payload);
    const firstApply = await applyChange(fresh, proposal, approveChange(proposal));
    const replay = await applyChange(fresh, proposal, approveChange(proposal));
    const afterCommit = await fresh.snapshot();
    const backup = await createBackup(afterCommit);

    const phraseDatabase = new Dexie(`${prefix}-phrase-preservation`);
    phraseDatabase.version(1).stores(LEGACY_STORE_KEYS);
    phraseDatabase.version(2).stores({ ...LEGACY_STORE_KEYS, ...ADDED_V2_STORE_KEYS });
    await phraseDatabase.open();
    const phraseRecord = { workspaceId: 'phrase-independent-test', payload: 'preserve phrase workspace' };
    await phraseDatabase.table('phraseWorkspaces').put(phraseRecord);
    phraseDatabase.close();
    const phraseRestore = await restoreEmptyLibrary(phraseRepo, backup, approveRestore(backup));
    const phraseReader = new Dexie(`${prefix}-phrase-preservation`);
    phraseReader.version(1).stores(LEGACY_STORE_KEYS);
    phraseReader.version(2).stores({ ...LEGACY_STORE_KEYS, ...ADDED_V2_STORE_KEYS });
    await phraseReader.open();
    const preservedPhraseRecord = await phraseReader.table('phraseWorkspaces').get(phraseRecord.workspaceId);
    phraseReader.close();
    const phraseWorkspacePreserved = phraseRestore.status === 'applied' &&
      canonicalJson(preservedPhraseRecord) === canonicalJson(phraseRecord);

    const stalePayload = { ...payload, libraryGeneration: 'old-generation', batchId: 'b2-active-storage-stale' };
    const staleDigest = await digest(stalePayload);
    const stale = await fresh.apply(
      { payload: stalePayload, digest: staleDigest, preview: [] },
      { batchId: stalePayload.batchId, libraryGeneration: stalePayload.libraryGeneration, digest: staleDigest, actor: 'local-user', approvedAt: TS },
    );

    const fault = new DexieLibraryRepository(`${prefix}-fault`, { afterWritesBeforeCommit: () => { throw new Error('Injected transaction failure'); } });
    const faultEmpty = await fault.snapshot();
    const faultProposal = await proposeChange(faultEmpty, {
      ...payload,
      libraryGeneration: faultEmpty.libraryGeneration,
      batchId: 'b2-active-storage-fault',
      ops: [{ ...payload.ops[0], opId: 'b2-active-storage-fault-op' }],
    });
    const faultResult = await applyChange(fault, faultProposal, approveChange(faultProposal));
    const faultSnapshot = await fault.snapshot();
    fault.close();

    await seedPopulatedV1(`${prefix}-populated-v1`);
    const v1Inspection = await populated.inspectStorageState();
    let v1SnapshotRejected = false;
    try { await populated.snapshot(); } catch { v1SnapshotRejected = true; }
    const dbAfterRejectedOpen = await request(indexedDB.open(`${prefix}-populated-v1`));
    const legacyNativeVersionPreserved = dbAfterRejectedOpen.version === LEGACY_NATIVE_VERSION;
    dbAfterRejectedOpen.close();

    await seedPopulatedV1(`${prefix}-migrated-v1`);
    const migrationPreview = await previewLegacyV1Migration(`${prefix}-migrated-v1`);
    const migrated = await migrateApprovedLegacyV1(`${prefix}-migrated-v1`, {
      expectedV1Digest: migrationPreview.backup.digest,
      acknowledgedBackupDigest: migrationPreview.backup.digest,
      consentedAt: TS,
    });
    const migratedInspection = await migratedRepo.inspectStorageState();
    const readableAfterMigration = await migratedRepo.snapshot();

    return {
      freshInspection: firstInspection.status,
      freshGenerationRandomAndPersisted: empty.libraryGeneration !== persisted.libraryGeneration ? false : empty.libraryGeneration !== '00000000-0000-4000-8000-000000000000',
      concurrentGenesisShared,
      missingMetaRejected,
      phraseWorkspacePreserved,
      firstApply: firstApply.status,
      committedGenerationMatches: firstApply.status === 'applied' && firstApply.generation === afterCommit.libraryGeneration,
      replay: replay.status,
      staleSameRevisionRejected: stale.status === 'stale' && afterCommit.libraryRevision === empty.libraryRevision + 1,
      rollback: faultResult.status === 'aborted' && faultSnapshot.libraryRevision === 0 && faultSnapshot.concepts.length === 0,
      populatedV1State: v1Inspection.status,
      populatedV1OpenRejected: v1SnapshotRejected,
      populatedV1PhysicalVersionPreserved: legacyNativeVersionPreserved,
      migrationApplied: migrated.libraryGeneration === readableAfterMigration.libraryGeneration,
      migratedDbReady: migratedInspection.status,
      historicalBatchesNotReplayable: readableAfterMigration.batches.every((batch) => !batch.replayable),
    };
  } finally {
    fresh.close();
    populated.close();
    migratedRepo.close();
    concurrentGenesis1.close();
    concurrentGenesis2.close();
    missingMetaRepo.close();
    phraseRepo.close();
    await missingMetaRepo.deleteDatabaseForTest();
    await phraseRepo.deleteDatabaseForTest();
    await concurrentGenesis1.deleteDatabaseForTest();
  }
}

Object.assign(window, { __runBlock02ActiveStorageHarness: runBlock02ActiveStorageHarness });
