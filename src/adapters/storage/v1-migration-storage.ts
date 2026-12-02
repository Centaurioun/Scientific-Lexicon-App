/**
 * Explicit one-shot physical migration of the existing Dexie v1 database.
 * Not an automatic route/bootstrap hook. The active repository must integrate
 * this adapter and use the exact same v2 store layout before enabling it.
 * Dexie logical versions 1 and 2 correspond to native IDB versions 10 and 20.
 */
import { createBackup, serializeBackupFile } from '@/domain/backup';
import { migrateLibrarySnapshotV1ToV2 } from '@/domain/migration';
import type { MigrationConsent } from '@/domain/repository';
import { UtcIsoTimestampSchema, type LibrarySnapshot } from '@/domain/schema';
import {
  canonicalJsonV1,
  createBackupV1,
  parseLibrarySnapshotV1,
  serializeBackupV1File,
  type BackupEnvelopeV1,
  type LibrarySnapshotV1,
} from '@/domain/schema-v1';

export const LEGACY_NATIVE_VERSION = 10;
export const CANONICAL_NATIVE_VERSION = 20;

export const LEGACY_STORE_KEYS = {
  meta: 'key',
  concepts: 'id',
  expressions: 'id',
  assertions: 'id',
  provenance: 'id',
  documents: 'id',
  runs: 'id',
  batches: 'batchId',
  audit: 'id',
} as const;

export const ADDED_V2_STORE_KEYS = {
  evidence: 'id',
  relations: 'id',
  domainProfiles: 'id',
  decisions: 'id',
  recoveryHistory: 'eventId',
  phraseWorkspaces: 'workspaceId',
} as const;

type LegacyStore = keyof typeof LEGACY_STORE_KEYS;
const LEGACY_STORES = Object.keys(LEGACY_STORE_KEYS) as LegacyStore[];
type LegacyRows = Record<LegacyStore, unknown[]>;

export interface LegacyMigrationPreview {
  readonly backup: BackupEnvelopeV1;
  readonly serializedBackup: string;
  readonly v1Bytes: number;
  readonly projectedV2Bytes: number;
}

function assertLegacyLayout(db: IDBDatabase): void {
  const actual = Array.from(db.objectStoreNames).sort();
  const expected = [...LEGACY_STORES].sort();
  if (actual.length !== expected.length || actual.some((name, i) => name !== expected[i])) {
    throw new Error('Unexpected v1 object-store layout; migration refused.');
  }
}

function decodeLegacyRows(rows: LegacyRows): LibrarySnapshotV1 {
  const metaRows = rows.meta;
  const recordCount = LEGACY_STORES.filter((name) => name !== 'meta')
    .reduce((sum, name) => sum + rows[name].length, 0);
  let revision = 0;
  if (metaRows.length === 0 && recordCount === 0) {
    // A genuinely empty physical v1 database has no metadata.
  } else {
    if (metaRows.length !== 1) throw new Error('Invalid legacy metadata count.');
    const row = metaRows[0];
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new Error('Invalid legacy metadata.');
    }
    const meta = row as Record<string, unknown>;
    if (Object.keys(meta).sort().join(',') !== 'key,libraryRevision,schemaVersion' ||
        meta.key !== 'library' || meta.schemaVersion !== 1 ||
        typeof meta.libraryRevision !== 'number' ||
        !Number.isSafeInteger(meta.libraryRevision) || meta.libraryRevision < 0) {
      throw new Error('Invalid legacy metadata identity or revision.');
    }
    revision = meta.libraryRevision;
  }
  return parseLibrarySnapshotV1({
    schemaVersion: 1,
    libraryRevision: revision,
    concepts: rows.concepts,
    expressions: rows.expressions,
    assertions: rows.assertions,
    provenance: rows.provenance,
    documents: rows.documents,
    runs: rows.runs,
    batches: rows.batches,
    audit: rows.audit,
  });
}

/**
 * Queue all reads synchronously. The completion callback runs in the last IDB
 * success event, while the versionchange transaction is still active.
 * No WebCrypto await or unrelated async work inside the upgrade transaction.
 */
function readLegacyRows(
  tx: IDBTransaction,
  done: (snapshot: LibrarySnapshotV1) => void,
  fail: (error: unknown) => void,
): void {
  const rows = {} as LegacyRows;
  let pending = LEGACY_STORES.length;
  for (const name of LEGACY_STORES) {
    const store = tx.objectStore(name);
    if (store.keyPath !== LEGACY_STORE_KEYS[name] || store.autoIncrement) {
      throw new Error('Unexpected legacy key path for ' + name);
    }
    const req = store.getAll();
    req.onsuccess = () => {
      rows[name] = req.result;
      if (--pending === 0) {
        try {
          done(decodeLegacyRows(rows));
        } catch (error) {
          fail(error);
        }
      }
    };
  }
}

/** Read existing v1 only. Abort an attempted creation if the DB is absent. */
export function readExistingLegacyV1(dbName: string): Promise<LibrarySnapshotV1> {
  return new Promise((resolve, reject) => {
    let failure: unknown;
    const req = indexedDB.open(dbName);
    req.onupgradeneeded = () => {
      failure = new Error('No existing v1 database; inspection must not create one.');
      req.transaction!.abort();
    };
    req.onerror = () => reject(failure ?? req.error ?? new Error('Legacy open failed.'));
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      try {
        if (db.version !== LEGACY_NATIVE_VERSION) {
          throw new Error('Expected native IndexedDB version 10 (Dexie v1).');
        }
        assertLegacyLayout(db);
        const tx = db.transaction(LEGACY_STORES, 'readonly');
        let snapshot: LibrarySnapshotV1 | undefined;
        tx.oncomplete = () => {
          db.close();
          if (snapshot) resolve(snapshot);
          else reject(new Error('Legacy snapshot read did not complete.'));
        };
        tx.onabort = () => {
          db.close();
          reject(failure ?? tx.error ?? new Error('Legacy read aborted.'));
        };
        readLegacyRows(tx, (value) => { snapshot = value; }, (error) => {
          failure = error;
          tx.abort();
        });
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}

/** Preview exact recoverable v1 file and the prospective v2 backup size. */
export async function previewLegacyV1Migration(dbName: string): Promise<LegacyMigrationPreview> {
  const snapshot = await readExistingLegacyV1(dbName);
  const backup = await createBackupV1(snapshot);
  const serializedBackup = serializeBackupV1File(backup);
  const projected = migrateLibrarySnapshotV1ToV2(backup.snapshot, {
    newGeneration: crypto.randomUUID(),
    migratedAt: new Date().toISOString(),
    sourceV1Digest: backup.digest,
    eventId: crypto.randomUUID(),
  });
  const projectedFile = serializeBackupFile(await createBackup(projected));
  const encoder = new TextEncoder();
  return Object.freeze({
    backup,
    serializedBackup,
    v1Bytes: encoder.encode(serializedBackup).byteLength,
    projectedV2Bytes: encoder.encode(projectedFile).byteLength,
  });
}

function writeMigratedRows(tx: IDBTransaction, snapshot: LibrarySnapshot): void {
  // V1 IDs and store key paths remain unchanged. No deletion/clear fallback.
  // New stores are created in this very same versionchange transaction.
  for (const name of LEGACY_STORES) {
    if (name === 'meta') continue;
    const store = tx.objectStore(name);
    for (const record of snapshot[name]) store.put(record);
  }
  for (const record of snapshot.recoveryHistory) {
    tx.objectStore('recoveryHistory').add(record);
  }
  tx.objectStore('meta').put({
    key: 'library',
    schemaVersion: 2,
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
  });
}

/**
 * Re-read and verify the acknowledged backup before requesting an upgrade.
 * Compare the complete canonical v1 bytes AGAIN under exclusive versionchange.
 * A blocked request is abandoned: if the blocking connection later closes,
 * its eventual upgrade event is aborted instead of silently migrating.
 * Caller must present the preview/download and obtain explicit user consent.
 * This adapter cannot attest that the OS actually saved the offered file.
 */
export async function migrateApprovedLegacyV1(
  dbName: string,
  consent: MigrationConsent,
  options: { afterWritesQueuedForTest?: () => void } = {},
): Promise<LibrarySnapshot> {
  UtcIsoTimestampSchema.parse(consent.consentedAt);
  const preview = await previewLegacyV1Migration(dbName);
  if (consent.expectedV1Digest !== preview.backup.digest ||
      consent.acknowledgedBackupDigest !== preview.backup.digest) {
    throw new Error('Stale or unacknowledged v1 migration backup; preview again.');
  }

  const expectedCanonical = canonicalJsonV1(preview.backup.snapshot);
  const migrated = migrateLibrarySnapshotV1ToV2(preview.backup.snapshot, {
    newGeneration: crypto.randomUUID(),
    migratedAt: new Date().toISOString(),
    sourceV1Digest: preview.backup.digest,
    eventId: crypto.randomUUID(),
  });
  // All validation and crypto completed before opening the upgrade.
  serializeBackupFile(await createBackup(migrated));

  return new Promise((resolve, reject) => {
    let abandoned = false;
    let prepared = false;
    let failure: unknown;
    const req = indexedDB.open(dbName, CANONICAL_NATIVE_VERSION);
    req.onblocked = () => {
      abandoned = true;
      reject(new Error('Migration blocked by another open connection; close it and preview again.'));
    };
    req.onerror = () => reject(failure ?? req.error ?? new Error('Migration transaction aborted.'));
    req.onupgradeneeded = (event) => {
      const tx = req.transaction!;
      const db = req.result;
      const abort = (error: unknown) => {
        failure = error;
        try { tx.abort(); } catch { /* already aborting */ }
      };
      try {
        if (abandoned || event.oldVersion !== LEGACY_NATIVE_VERSION) {
          throw new Error('Abandoned or unexpected legacy upgrade; migration refused.');
        }
        assertLegacyLayout(db);
        readLegacyRows(tx, (live) => {
          if (canonicalJsonV1(live) !== expectedCanonical) {
            throw new Error('Legacy library changed after preview; migration refused.');
          }
          for (const [name, keyPath] of Object.entries(ADDED_V2_STORE_KEYS)) {
            db.createObjectStore(name, { keyPath });
          }
          writeMigratedRows(tx, migrated);
          options.afterWritesQueuedForTest?.();
          prepared = true;
        }, abort);
      } catch (error) {
        abort(error);
      }
    };
    req.onsuccess = () => {
      req.result.close();
      // Success of open means the versionchange transaction committed.
      // An existing v2 DB opened without an upgrade must never count as ours.
      if (!abandoned && prepared) resolve(migrated);
      else reject(new Error('No migration performed by this request; reopen and inspect storage.'));
    };
  });
}
