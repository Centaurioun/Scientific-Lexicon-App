import {
  ADDED_V2_STORE_KEYS,
  LEGACY_STORE_KEYS,
  LEGACY_NATIVE_VERSION,
  CANONICAL_NATIVE_VERSION,
  previewLegacyV1Migration,
  migrateApprovedLegacyV1,
  readExistingLegacyV1,
} from '@/adapters/storage/v1-migration-storage';
import { buildFrozenLegacyV1PopulatedSnapshot } from '@/domain/block02-legacy-v1-fixtures';
import { canonicalJsonV1 } from '@/domain/schema-v1';
import { parseLibrarySnapshot } from '@/domain/schema';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Aborted'));
  });
}
async function seed(name: string) {
  const snap = buildFrozenLegacyV1PopulatedSnapshot();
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
  const done = transactionDone(tx);
  tx.objectStore('meta').add({ key: 'library', schemaVersion: 1, libraryRevision: snap.libraryRevision });
  for (const store of Object.keys(LEGACY_STORE_KEYS) as Array<keyof typeof LEGACY_STORE_KEYS>) {
    if (store !== 'meta') for (const row of snap[store]) tx.objectStore(store).add(row);
  }
  await done;
  db.close();
  return snap;
}
async function readV2(name: string) {
  const db = await request(indexedDB.open(name));
  try {
    const names = [...Object.keys(LEGACY_STORE_KEYS), ...Object.keys(ADDED_V2_STORE_KEYS)];
    const tx = db.transaction(names, 'readonly');
    const done = transactionDone(tx);
    const rows = await Promise.all(names.map(async (name) => [name, await request(tx.objectStore(name).getAll())] as const));
    await done;
    const all = Object.fromEntries(rows);
    const meta = all.meta[0];
    const { meta: _meta, phraseWorkspaces, ...collections } = all;
    return {
      version: db.version,
      snapshot: parseLibrarySnapshot({
        ...collections, schemaVersion: meta.schemaVersion,
        libraryGeneration: meta.libraryGeneration, libraryRevision: meta.libraryRevision,
      }),
      phraseCount: phraseWorkspaces.length,
    };
  } finally { db.close(); }
}

export async function runPhysicalMigrationHarness(prefix: string) {
  const successName = prefix + '-success';
  const faultName = prefix + '-fault';
  const staleName = prefix + '-stale';
  const blockedName = prefix + '-blocked';
  const original = await seed(successName);
  const preview = await previewLegacyV1Migration(successName);
  const consent = {
    expectedV1Digest: preview.backup.digest,
    acknowledgedBackupDigest: preview.backup.digest,
    consentedAt: new Date().toISOString(),
  };
  const migrated = await migrateApprovedLegacyV1(successName, consent);
  const disk = await readV2(successName);
  const faultOriginal = await seed(faultName);
  const faultPreview = await previewLegacyV1Migration(faultName);
  const faultConsent = { ...consent, expectedV1Digest: faultPreview.backup.digest, acknowledgedBackupDigest: faultPreview.backup.digest };
  let faultRejected = false;
  try {
    await migrateApprovedLegacyV1(faultName, faultConsent, {
      afterWritesQueuedForTest: () => { throw new Error('Injected versionchange failure'); },
    });
  } catch { faultRejected = true; }
  const faultAfter = await readExistingLegacyV1(faultName);

  const staleOriginal = await seed(staleName);
  const stalePreview = await previewLegacyV1Migration(staleName);
  const staleDb = await request(indexedDB.open(staleName));
  const tx = staleDb.transaction('meta', 'readwrite');
  const done = transactionDone(tx);
  tx.objectStore('meta').put({ key: 'library', schemaVersion: 1, libraryRevision: staleOriginal.libraryRevision + 1 });
  await done;
  staleDb.close();
  let staleRejected = false;
  try {
    await migrateApprovedLegacyV1(staleName, {
      ...consent, expectedV1Digest: stalePreview.backup.digest, acknowledgedBackupDigest: stalePreview.backup.digest,
    });
  } catch { staleRejected = true; }
  const staleAfter = await readExistingLegacyV1(staleName);

  const blockedOriginal = await seed(blockedName);
  const blockedPreview = await previewLegacyV1Migration(blockedName);
  const blockingDb = await request(indexedDB.open(blockedName));
  let blockedRejected = false;
  try {
    await migrateApprovedLegacyV1(blockedName, {
      ...consent, expectedV1Digest: blockedPreview.backup.digest, acknowledgedBackupDigest: blockedPreview.backup.digest,
    });
  } catch { blockedRejected = true; }
  finally { blockingDb.close(); }
  // The queued abandoned open must settle before this subsequent open.
  const blockedAfter = await readExistingLegacyV1(blockedName);

  return {
    originalDigestMatches: canonicalJsonV1(original) === canonicalJsonV1(preview.backup.snapshot),
    upgraded: disk.version === CANONICAL_NATIVE_VERSION,
    diskMatchesPrepared: JSON.stringify(disk.snapshot) === JSON.stringify(migrated),
    originalTextPreserved: JSON.stringify(disk.snapshot.expressions.map(e => [e.id, e.text])) === JSON.stringify(original.expressions.map(e => [e.id, e.text])),
    historyNonReplayable: disk.snapshot.batches.every(b => !b.replayable && b.originSchemaVersion === 1),
    revisionAdvanced: disk.snapshot.libraryRevision === original.libraryRevision + 1,
    phraseStoreEmpty: disk.phraseCount === 0,
    faultRejected,
    faultOriginalPreserved: canonicalJsonV1(faultOriginal) === canonicalJsonV1(faultAfter),
    staleRejected,
    staleWritePreserved: staleAfter.libraryRevision === staleOriginal.libraryRevision + 1,
    blockedRejected,
    blockedOriginalPreserved: canonicalJsonV1(blockedOriginal) === canonicalJsonV1(blockedAfter),
  };
}

Object.assign(window, { __runPhysicalMigrationHarness: runPhysicalMigrationHarness });
