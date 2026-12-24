import Dexie, { type Table } from 'dexie';
import {
  createBackup,
  parseRestoreApproval,
  parseReplaceLibraryApproval,
  recoveryConfirmationPhrase,
  validateAnyBackup,
  type AnyBackupEnvelope,
  type ReplaceLibraryApproval,
  type RestoreApproval,
} from '@/domain/backup';
import {
  cloneAndFreezeJson,
  digest,
  evaluateChangeOnSnapshot,
  parseApproval,
  parseChangePayload,
  type Approval,
  type ApplyResult,
  type ChangePayload,
  type ProposedChange,
} from '@/domain/changes';
import type { LibraryStorageInspection, MigrationConsent, RecoveryRepository } from '@/domain/repository';
import {
  createEmptySnapshot,
  isValidatedLibrarySnapshot,
  parseAndFreezeLibrarySnapshot,
  parseLibrarySnapshot,
  type AppliedBatch,
  type AuditEntry,
  type Concept,
  type Expression,
  type LibrarySnapshot,
  type Provenance,
  type RetainedDocument,
  type RetainedRun,
  type VerificationAssertion,
} from '@/domain/schema';
import { MAX_BACKUP_FILE_BYTES } from '@/domain/processing-limits';
import { migrateLibrarySnapshotV1ToV2 } from '@/domain/migration';
import {
  createPhrasebankWorkspaceRecord,
  verifyPhrasebankWorkspaceRecord,
  type PhrasebankWorkspaceIdentity,
  type PhrasebankWorkspaceRecord,
} from '@/domain/phrasebank-persistence';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import { serializePhraseEditorialPortableWorkspace } from '@/domain/phrasebank-portable';
import {
  ADDED_V2_STORE_KEYS,
  LEGACY_STORE_KEYS,
  LEGACY_NATIVE_VERSION,
  CANONICAL_NATIVE_VERSION,
  migrateApprovedLegacyV1,
  previewLegacyV1Migration,
} from './v1-migration-storage';

export const DEFAULT_LIBRARY_DB_NAME = 'termforge-library-v1';

export interface MetaRecord {
  key: 'library';
  schemaVersion: 2;
  libraryGeneration: string;
  libraryRevision: number;
}

export interface DexieRepositoryOptions {
  /** Test-only fault injection hook invoked inside the transaction after writes and before commit. */
  afterWritesBeforeCommit?: () => void;
  /** Optional listener invoked after a committed revision change so derived caches can invalidate. */
  onRevisionCommitted?: (revision: number, generation: string) => void;
}

export interface BrowserStorageStatus {
  indexedDbAvailable: boolean;
  persistenceSupported: boolean;
  persisted: boolean | null;
  quotaBytes: number | null;
  usageBytes: number | null;
}

class TermForgeDatabase extends Dexie {
  meta!: Table<MetaRecord, 'library'>;
  concepts!: Table<Concept, string>;
  expressions!: Table<Expression, string>;
  assertions!: Table<VerificationAssertion, string>;
  provenance!: Table<Provenance, string>;
  evidence!: Table<LibrarySnapshot['evidence'][number], string>;
  relations!: Table<LibrarySnapshot['relations'][number], string>;
  domainProfiles!: Table<LibrarySnapshot['domainProfiles'][number], string>;
  decisions!: Table<LibrarySnapshot['decisions'][number], string>;
  documents!: Table<RetainedDocument, string>;
  runs!: Table<RetainedRun, string>;
  batches!: Table<AppliedBatch, string>;
  audit!: Table<AuditEntry, string>;
  recoveryHistory!: Table<LibrarySnapshot['recoveryHistory'][number], string>;
  phraseWorkspaces!: Table<PhrasebankWorkspaceRecord, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      meta: 'key',
      concepts: 'id',
      expressions: 'id, conceptId',
      assertions: 'id, expressionId',
      provenance: 'id, expressionId',
      documents: 'id',
      runs: 'id, documentId',
      batches: 'batchId',
      audit: 'id, batchId, &opId',
    });
    this.version(2).stores({
      meta: 'key',
      concepts: 'id',
      expressions: 'id, conceptId',
      assertions: 'id, expressionId',
      provenance: 'id, expressionId',
      evidence: 'id, targetKind, targetId',
      relations: 'id, kind, fromConceptId, toConceptId',
      domainProfiles: 'id, status',
      decisions: 'id, normalizedKey, domainScope, status',
      documents: 'id',
      runs: 'id, documentId',
      batches: 'batchId',
      audit: 'id, batchId, &opId',
      recoveryHistory: 'eventId',
      phraseWorkspaces: 'workspaceId',
    }).upgrade(async (tx) => {
      const counts = await Promise.all([
        tx.table('meta').count(), tx.table('concepts').count(), tx.table('expressions').count(),
        tx.table('assertions').count(), tx.table('provenance').count(), tx.table('documents').count(),
        tx.table('runs').count(), tx.table('batches').count(), tx.table('audit').count(),
      ]);
      if (counts.some((count) => count !== 0)) {
        throw new Error('Populated v1 databases require an explicit approved migration.');
      }
      await tx.table('meta').put({
        key: 'library', schemaVersion: 2, libraryGeneration: crypto.randomUUID(), libraryRevision: 0,
      } satisfies MetaRecord);
    });
  }
}

function classifyStorageError(error: unknown): Exclude<ApplyResult, { status: 'applied' | 'replay' }> {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);

  if (
    name === 'QuotaExceededError' ||
    name === 'SecurityError' ||
    name === 'OpenFailedError' ||
    name === 'DatabaseClosedError' ||
    name === 'MissingAPIError' ||
    /indexeddb|storage denied|quota|securityerror/i.test(message)
  ) {
    return {
      status: 'unavailable',
      reason: `Local IndexedDB storage is unavailable or denied: ${message}`,
    };
  }

  return {
    status: 'aborted',
    reason: `Transaction aborted and rolled back: ${message}`,
  };
}

export interface IndexedDbAccessProbe {
  readonly available: boolean;
  readonly reason: string | null;
}

export function probeIndexedDbAccess(): IndexedDbAccessProbe {
  try {
    if (typeof indexedDB === 'undefined' || indexedDB === null) {
      return {
        available: false,
        reason: 'IndexedDB is unavailable in this runtime environment.',
      };
    }
    return { available: true, reason: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      available: false,
      reason: `Local IndexedDB storage is unavailable or denied: ${message}`,
    };
  }
}

function openExistingDatabase(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(name);
    } catch (error) {
      reject(error);
      return;
    }
    let absent = false;
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction?.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => absent ? resolve(null) : reject(request.error ?? new Error('Database inspection failed.'));
  });
}

function readAllStores(db: IDBDatabase, names: readonly string[]): Promise<Record<string, unknown[]>> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction([...names], 'readonly');
      const rows: Record<string, unknown[]> = {};
      let remaining = names.length;
      tx.onabort = () => reject(tx.error ?? new Error('Database inspection aborted.'));
      tx.onerror = () => reject(tx.error ?? new Error('Database inspection failed.'));
      for (const name of names) {
        const request = tx.objectStore(name).getAll();
        request.onsuccess = () => {
          rows[name] = request.result as unknown[];
          if (--remaining === 0) resolve(rows);
        };
      }
    } catch (error) { reject(error); }
  });
}

function hasAnyStoreRecords(db: IDBDatabase, names: readonly string[]): Promise<boolean> {
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction([...names], 'readonly');
      let remaining = names.length;
      let found = false;
      tx.onabort = () => reject(tx.error ?? new Error('Database readiness check aborted.'));
      tx.onerror = () => reject(tx.error ?? new Error('Database readiness check failed.'));
      for (const name of names) {
        const request = tx.objectStore(name).count();
        request.onsuccess = () => {
          if (request.result > 0) found = true;
          if (--remaining === 0) resolve(found);
        };
      }
    } catch (error) { reject(error); }
  });
}

interface CachedLibrarySnapshot {
  readonly generation: string;
  readonly revision: number;
  readonly snapshot: LibrarySnapshot;
}

export class DexieLibraryRepository implements RecoveryRepository {
  protected readonly db: TermForgeDatabase;
  protected readonly dbName: string;
  protected readonly options: DexieRepositoryOptions;
  private readonly revisionListeners = new Set<(revision: number, generation: string) => void>();
  private readonly phrasebankListeners = new Set<
    (identity: PhrasebankWorkspaceIdentity | null) => void
  >();
  private v2ReadyConfirmed = false;
  private cachedSnapshot: CachedLibrarySnapshot | null = null;
  private inFlightSnapshot: Promise<LibrarySnapshot> | null = null;
  private cacheEpoch = 0;

  constructor(dbName: string = DEFAULT_LIBRARY_DB_NAME, options: DexieRepositoryOptions = {}) {
    this.dbName = dbName;
    this.options = options;
    this.db = new TermForgeDatabase(dbName);
    this.db.on('versionchange', () => {
      this.clearCachedState();
    });
    this.db.on('close', () => {
      this.clearCachedState();
    });
    if (options.onRevisionCommitted) {
      this.revisionListeners.add(options.onRevisionCommitted);
    }
  }

  async readPhrasebankWorkspace(): Promise<PhrasebankWorkspaceRecord | null> {
    return this.db.transaction('r', this.db.phraseWorkspaces, async () => {
      const record = await this.db.phraseWorkspaces.get('local-editorial-workspace');
      return record ? Dexie.waitFor(verifyPhrasebankWorkspaceRecord(record)) : null;
    });
  }

  async createPhrasebankWorkspace(
    snapshot: PhraseEditorialWorkspaceSnapshot,
    now = new Date().toISOString(),
  ): Promise<{ status: 'created'; record: PhrasebankWorkspaceRecord } | { status: 'exists' }> {
    await serializePhraseEditorialPortableWorkspace(snapshot, now);
    const record = await createPhrasebankWorkspaceRecord(snapshot, now);
    const result = await this.db.transaction('rw', this.db.phraseWorkspaces, async () => {
      if (await this.db.phraseWorkspaces.get(record.workspaceId)) return { status: 'exists' as const };
      await this.db.phraseWorkspaces.add(record);
      return { status: 'created' as const, record };
    });
    if (result.status === 'created') {
      this.notifyPhrasebankChanged({
        workspaceId: result.record.workspaceId,
        workspaceGeneration: result.record.workspaceGeneration,
        workspaceRevision: result.record.workspaceRevision,
        snapshotDigest: result.record.snapshotDigest,
      });
    }
    return result;
  }

  async compareAndSwapPhrasebankWorkspace(
    expected: PhrasebankWorkspaceIdentity,
    snapshot: PhraseEditorialWorkspaceSnapshot,
    now = new Date().toISOString(),
  ): Promise<{ status: 'saved'; record: PhrasebankWorkspaceRecord } | { status: 'conflict' }> {
    if (!Number.isSafeInteger(expected.workspaceRevision + 1) || snapshot.workspaceRevision !== expected.workspaceRevision + 1) {
      throw new Error('Persistent Phrasebank revision must advance exactly once.');
    }
    await serializePhraseEditorialPortableWorkspace(snapshot, now);
    const next = await createPhrasebankWorkspaceRecord(snapshot, now, expected.workspaceGeneration);
    const result = await this.db.transaction('rw', this.db.phraseWorkspaces, async () => {
      const raw = await this.db.phraseWorkspaces.get(expected.workspaceId);
      if (!raw) return { status: 'conflict' as const };
      const live = await Dexie.waitFor(verifyPhrasebankWorkspaceRecord(raw));
      if (
        live.workspaceGeneration !== expected.workspaceGeneration ||
        live.workspaceRevision !== expected.workspaceRevision ||
        live.snapshotDigest !== expected.snapshotDigest
      ) return { status: 'conflict' as const };
      await this.db.phraseWorkspaces.put(next);
      return { status: 'saved' as const, record: next };
    });
    if (result.status === 'saved') {
      this.notifyPhrasebankChanged({
        workspaceId: result.record.workspaceId,
        workspaceGeneration: result.record.workspaceGeneration,
        workspaceRevision: result.record.workspaceRevision,
        snapshotDigest: result.record.snapshotDigest,
      });
    }
    return result;
  }

  async deletePhrasebankWorkspace(
    expected: PhrasebankWorkspaceIdentity,
  ): Promise<'deleted' | 'conflict'> {
    const result = await this.db.transaction('rw', this.db.phraseWorkspaces, async () => {
      const raw = await this.db.phraseWorkspaces.get(expected.workspaceId);
      if (!raw) return 'conflict';
      const live = await Dexie.waitFor(verifyPhrasebankWorkspaceRecord(raw));
      if (
        live.workspaceGeneration !== expected.workspaceGeneration ||
        live.workspaceRevision !== expected.workspaceRevision ||
        live.snapshotDigest !== expected.snapshotDigest
      ) return 'conflict';
      await this.db.phraseWorkspaces.delete(expected.workspaceId);
      return 'deleted';
    });
    if (result === 'deleted') {
      this.notifyPhrasebankChanged(null);
    }
    return result;
  }

  protected get allTables() {
    return [
      this.db.meta,
      this.db.concepts,
      this.db.expressions,
      this.db.assertions,
      this.db.provenance,
      this.db.evidence,
      this.db.relations,
      this.db.domainProfiles,
      this.db.decisions,
      this.db.documents,
      this.db.runs,
      this.db.batches,
      this.db.audit,
      this.db.recoveryHistory,
    ] as const;
  }

  subscribeRevision(listener: (revision: number, generation: string) => void): () => void {
    this.revisionListeners.add(listener);
    return () => {
      this.revisionListeners.delete(listener);
    };
  }

  subscribePhrasebankChanged(
    listener: (identity: PhrasebankWorkspaceIdentity | null) => void,
  ): () => void {
    this.phrasebankListeners.add(listener);
    return () => {
      this.phrasebankListeners.delete(listener);
    };
  }

  protected notifyRevisionCommitted(revision: number, generation: string): void {
    for (const listener of this.revisionListeners) {
      try {
        listener(revision, generation);
      } catch {
        // Cache invalidation callbacks must never corrupt committed repository outcomes.
      }
    }
  }

  protected notifyPhrasebankChanged(identity: PhrasebankWorkspaceIdentity | null): void {
    for (const listener of this.phrasebankListeners) {
      try {
        listener(identity);
      } catch {
        // Derived cache listeners must never affect committed Phrasebank mutations.
      }
    }
  }

  private setCachedSnapshot(snapshot: LibrarySnapshot): LibrarySnapshot {
    const sealed = isValidatedLibrarySnapshot(snapshot)
      ? snapshot
      : parseAndFreezeLibrarySnapshot(snapshot);
    this.cacheEpoch += 1;
    this.inFlightSnapshot = null;
    this.cachedSnapshot = {
      generation: sealed.libraryGeneration,
      revision: sealed.libraryRevision,
      snapshot: sealed,
    };
    return sealed;
  }

  private invalidateSnapshotCache(): void {
    this.cacheEpoch += 1;
    this.inFlightSnapshot = null;
    this.cachedSnapshot = null;
  }

  private clearCachedState(): void {
    this.v2ReadyConfirmed = false;
    this.invalidateSnapshotCache();
  }

  close(): void {
    this.clearCachedState();
    this.db.close();
  }

  async deleteDatabaseForTest(): Promise<void> {
    this.clearCachedState();
    this.db.close();
    await Dexie.delete(this.dbName);
  }

  protected async readSnapshotInsideTransaction(): Promise<{
    snapshot: LibrarySnapshot;
    hasMeta: boolean;
  }> {
    const [meta, concepts, expressions, assertions, provenance, evidence, relations, domainProfiles, decisions, documents, runs, batches, audit, recoveryHistory] =
      await Promise.all([
        this.db.meta.get('library'),
        this.db.concepts.toArray(),
        this.db.expressions.toArray(),
        this.db.assertions.toArray(),
        this.db.provenance.toArray(),
        this.db.evidence.toArray(),
        this.db.relations.toArray(),
        this.db.domainProfiles.toArray(),
        this.db.decisions.toArray(),
        this.db.documents.toArray(),
        this.db.runs.toArray(),
        this.db.batches.toArray(),
        this.db.audit.toArray(),
        this.db.recoveryHistory.toArray(),
      ]);

    const totalRecords =
      concepts.length +
      expressions.length +
      assertions.length +
      provenance.length +
      evidence.length + relations.length + domainProfiles.length + decisions.length +
      documents.length +
      runs.length +
      batches.length +
      audit.length + recoveryHistory.length;

    if (!meta) {
      if (totalRecords === 0) {
        return { snapshot: createEmptySnapshot(crypto.randomUUID()), hasMeta: false };
      }
      throw new Error('Corrupted library database: metadata record is missing while stores contain data.');
    }

    if (meta.schemaVersion !== 2 || typeof meta.libraryGeneration !== 'string') {
      throw new Error(`Unsupported library schemaVersion: ${String(meta.schemaVersion)}`);
    }

    const rawSnapshot: LibrarySnapshot = {
      schemaVersion: 2,
      libraryGeneration: meta.libraryGeneration,
      libraryRevision: meta.libraryRevision,
      concepts,
      expressions,
      assertions,
      provenance,
      evidence, relations, domainProfiles, decisions,
      documents,
      runs,
      batches,
      audit,
      recoveryHistory,
    };

    const validated = parseAndFreezeLibrarySnapshot(rawSnapshot);
    return { snapshot: validated, hasMeta: true };
  }

  async inspectStorageState(): Promise<LibraryStorageInspection> {
    const result = await this.inspectStorageStateInternal();
    if (result.status !== 'ready-v2') {
      this.clearCachedState();
    }
    return result;
  }

  private async inspectStorageStateInternal(): Promise<LibraryStorageInspection> {
    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      return {
        status: 'corrupted-or-unavailable',
        reason: idbProbe.reason ?? 'IndexedDB is unavailable.',
      };
    }
    let db: IDBDatabase | null;
    try { db = await openExistingDatabase(this.dbName); }
    catch (error) { return { status: 'corrupted-or-unavailable', reason: error instanceof Error ? error.message : String(error) }; }
    if (!db) return { status: 'fresh-empty', version: 0 };
    try {
      if (db.version > CANONICAL_NATIVE_VERSION) {
        return { status: 'unsupported-future-version', version: db.version, reason: 'Database was created by a newer TermForge schema.' };
      }
      if (db.version === LEGACY_NATIVE_VERSION) {
        const legacyNames = Object.keys(LEGACY_STORE_KEYS);
        if (legacyNames.some((name) => !db!.objectStoreNames.contains(name)) || db.objectStoreNames.length !== legacyNames.length) {
          throw new Error('Unexpected v1 object-store layout.');
        }
        const records = await readAllStores(db, legacyNames);
        const count = legacyNames.reduce((sum, name) => sum + records[name].length, 0);
        if (count === 0) return { status: 'fresh-empty', version: 1 };
        const preview = await previewLegacyV1Migration(this.dbName);
        const fits = preview.v1Bytes <= MAX_BACKUP_FILE_BYTES && preview.projectedV2Bytes <= MAX_BACKUP_FILE_BYTES;
        return {
          status: 'migration-required-v1', version: 1,
          v1Backup: preview.backup,
          v1SerializedBytes: preview.v1Bytes,
          estimatedV2Bytes: preview.projectedV2Bytes,
          canSafelyMigrate: fits,
          blockReason: fits ? null : `Migration backups exceed the ${MAX_BACKUP_FILE_BYTES}-byte file limit.`,
        };
      }
      if (db.version !== CANONICAL_NATIVE_VERSION) {
        throw new Error(`Unsupported native database version ${db.version}.`);
      }
      const names = [...Object.keys(LEGACY_STORE_KEYS), ...Object.keys(ADDED_V2_STORE_KEYS)];
      if (names.some((name) => !db!.objectStoreNames.contains(name)) || db.objectStoreNames.length !== names.length) {
        throw new Error('Unexpected v2 object-store layout.');
      }
      const rows = await readAllStores(db, names);
      const metaRows = rows.meta as MetaRecord[];
      const canonicalStores = [
        ...Object.keys(LEGACY_STORE_KEYS).filter((name) => name !== 'meta'),
        ...Object.keys(ADDED_V2_STORE_KEYS).filter((name) => name !== 'phraseWorkspaces'),
      ];
      if (metaRows.length === 0 && canonicalStores.every((name) => rows[name].length === 0)) {
        return { status: 'fresh-empty', version: 2 };
      }
      if (metaRows.length !== 1 || metaRows[0].key !== 'library' || metaRows[0].schemaVersion !== 2) {
        throw new Error('Malformed v2 library metadata.');
      }
      const { meta: _meta, phraseWorkspaces: _phraseWorkspaces, ...collections } = rows;
      parseLibrarySnapshot({
        ...collections, schemaVersion: 2,
        libraryGeneration: metaRows[0].libraryGeneration,
        libraryRevision: metaRows[0].libraryRevision,
      });
      return { status: 'ready-v2', version: 2 };
    } catch (error) {
      return { status: 'corrupted-or-unavailable', reason: error instanceof Error ? error.message : String(error) };
    } finally { db.close(); }
  }

  async migrateV1ToV2(consent: MigrationConsent): Promise<ApplyResult> {
    const state = await this.inspectStorageState();
    if (state.status !== 'migration-required-v1' || !state.canSafelyMigrate) {
      return { status: 'invalid', reason: state.status === 'migration-required-v1' ? state.blockReason ?? 'Migration is not safe.' : `Migration requires a populated v1 library; current state is ${state.status}.` };
    }
    try {
      this.clearCachedState();
      const migrated = await migrateApprovedLegacyV1(this.dbName, consent);
      this.notifyRevisionCommitted(migrated.libraryRevision, migrated.libraryGeneration);
      return { status: 'applied', revision: migrated.libraryRevision, generation: migrated.libraryGeneration };
    } catch (error) {
      this.clearCachedState();
      return classifyStorageError(error);
    }
  }

  private async assertStorageReady(): Promise<void> {
    if (this.v2ReadyConfirmed) return;

    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      throw new Error(`Library storage is unavailable: ${idbProbe.reason ?? 'IndexedDB is unavailable.'}`);
    }

    let db: IDBDatabase | null;
    try {
      db = await openExistingDatabase(this.dbName);
    } catch (error) {
      throw new Error(`Library storage is unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (!db) return;

    try {
      if (db.version > CANONICAL_NATIVE_VERSION) {
        throw new Error('Database was created by a newer TermForge schema.');
      }
      if (db.version === LEGACY_NATIVE_VERSION) {
        const legacyNames = Object.keys(LEGACY_STORE_KEYS);
        if (legacyNames.some((name) => !db!.objectStoreNames.contains(name)) || db.objectStoreNames.length !== legacyNames.length) {
          throw new Error('Library storage is unavailable: Unexpected v1 object-store layout.');
        }
        const populated = await hasAnyStoreRecords(db, legacyNames);
        if (populated) {
          throw new Error('A populated v1 library requires backup download and explicit migration consent.');
        }
        return;
      }
      if (db.version !== CANONICAL_NATIVE_VERSION) {
        throw new Error(`Library storage is unavailable: Unsupported native database version ${db.version}.`);
      }
      const names = [...Object.keys(LEGACY_STORE_KEYS), ...Object.keys(ADDED_V2_STORE_KEYS)];
      if (names.some((name) => !db!.objectStoreNames.contains(name)) || db.objectStoreNames.length !== names.length) {
        throw new Error('Library storage is unavailable: Unexpected v2 object-store layout.');
      }
      this.v2ReadyConfirmed = true;
    } finally {
      db.close();
    }
  }

  private async loadSnapshotUncoalesced(): Promise<LibrarySnapshot> {
    const startedEpoch = this.cacheEpoch;
    try {
      await this.assertStorageReady();

      const cached = this.cachedSnapshot;
      if (cached) {
        const meta = await this.db.transaction('r', this.db.meta, () => this.db.meta.get('library'));
        if (
          meta &&
          meta.schemaVersion === 2 &&
          meta.libraryGeneration === cached.generation &&
          meta.libraryRevision === cached.revision
        ) {
          return cached.snapshot;
        }
        if (this.cacheEpoch === startedEpoch) {
          this.cachedSnapshot = null;
        }
      }

      const readResult = await this.db.transaction('r', [...this.allTables], () =>
        this.readSnapshotInsideTransaction(),
      );

      let resolvedSnapshot: LibrarySnapshot;
      if (readResult.hasMeta) {
        resolvedSnapshot = readResult.snapshot;
      } else {
        resolvedSnapshot = await this.db.transaction('rw', [...this.allTables], async () => {
          const rechecked = await this.readSnapshotInsideTransaction();
          if (rechecked.hasMeta) return rechecked.snapshot;
          const libraryGeneration = crypto.randomUUID();
          await this.db.meta.add({ key: 'library', schemaVersion: 2, libraryGeneration, libraryRevision: 0 });
          return parseAndFreezeLibrarySnapshot(createEmptySnapshot(libraryGeneration));
        });
      }

      this.v2ReadyConfirmed = true;
      const sealed = isValidatedLibrarySnapshot(resolvedSnapshot)
        ? resolvedSnapshot
        : parseAndFreezeLibrarySnapshot(resolvedSnapshot);
      if (this.cacheEpoch === startedEpoch) {
        this.cachedSnapshot = {
          generation: sealed.libraryGeneration,
          revision: sealed.libraryRevision,
          snapshot: sealed,
        };
      }
      return sealed;
    } catch (error) {
      this.clearCachedState();
      throw error;
    }
  }

  async snapshot(): Promise<LibrarySnapshot> {
    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      throw new Error(idbProbe.reason ?? 'IndexedDB is unavailable in this runtime environment.');
    }

    if (this.inFlightSnapshot) {
      return this.inFlightSnapshot;
    }

    const promise = this.loadSnapshotUncoalesced();
    this.inFlightSnapshot = promise;
    try {
      return await promise;
    } finally {
      if (this.inFlightSnapshot === promise) {
        this.inFlightSnapshot = null;
      }
    }
  }

  async apply(proposal: ProposedChange, approval: Approval): Promise<ApplyResult> {
    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      return {
        status: 'unavailable',
        reason: idbProbe.reason ?? 'IndexedDB is unavailable in this runtime environment.',
      };
    }
    try { await this.assertStorageReady(); }
    catch (error) { return { status: 'unavailable', reason: error instanceof Error ? error.message : String(error) }; }

    let validPayload: ChangePayload;
    let validApproval: Approval;
    let recomputedDigest: string;
    try {
      validPayload = parseChangePayload(proposal?.payload);
      validApproval = parseApproval(approval);
      recomputedDigest = await digest(validPayload);
    } catch (error) {
      return {
        status: 'invalid',
        reason: error instanceof Error ? error.message : 'Invalid proposal or approval payload.',
      };
    }

    if (recomputedDigest !== proposal.digest) {
      return {
        status: 'invalid',
        reason: 'Proposal digest does not match canonical payload.',
      };
    }
    if (validApproval.batchId !== validPayload.batchId || validApproval.digest !== recomputedDigest) {
      return {
        status: 'invalid',
        reason: 'Approval does not match proposal batchId and canonical digest.',
      };
    }

    const frozenPayload = cloneAndFreezeJson(validPayload);

    try {
      const txOutcome = await this.db.transaction('rw', [...this.allTables], async () => {
        const { snapshot, hasMeta } = await this.readSnapshotInsideTransaction();
        const outcome = evaluateChangeOnSnapshot(snapshot, frozenPayload, validApproval, {
          freezeNextSnapshot: true,
        });

        if (outcome.kind === 'replay') {
          return {
            result: { status: 'replay' as const, revision: outcome.revision, generation: outcome.generation },
            nextSnapshot: null as LibrarySnapshot | null,
          };
        }

        if (outcome.kind === 'error') {
          return { result: outcome.result, nextSnapshot: null as LibrarySnapshot | null };
        }

        // Creates use strict add() so duplicate IDs fail closed instead of silently overwriting
        for (const concept of outcome.createdConcepts) {
          await this.db.concepts.add(concept);
        }
        for (const expression of outcome.createdExpressions) {
          await this.db.expressions.add(expression);
        }
        for (const assertion of outcome.createdAssertions) {
          await this.db.assertions.add(assertion);
        }
        for (const prov of outcome.createdProvenance) {
          await this.db.provenance.add(prov);
        }
        for (const row of outcome.createdEvidence) await this.db.evidence.add(row);
        for (const row of outcome.createdRelations) await this.db.relations.add(row);
        for (const row of outcome.createdDomainProfiles) await this.db.domainProfiles.add(row);
        for (const row of outcome.createdDecisions) await this.db.decisions.add(row);
        for (const doc of outcome.createdDocuments) {
          await this.db.documents.add(doc);
        }
        for (const run of outcome.createdRuns) {
          await this.db.runs.add(run);
        }

        // Updates enforce revision checks
        for (const concept of outcome.updatedConcepts) {
          const prevRev = snapshot.concepts.find((c) => c.id === concept.id)?.revision;
          const modified = await this.db.concepts
            .where('id')
            .equals(concept.id)
            .and((row) => row.revision === prevRev)
            .modify(concept);
          if (modified !== 1) {
            throw new Error(`Revision-checked update failed for concept ${concept.id}`);
          }
        }

        for (const expr of outcome.updatedExpressions) {
          const prevRev = snapshot.expressions.find((e) => e.id === expr.id)?.revision;
          const modified = await this.db.expressions
            .where('id')
            .equals(expr.id)
            .and((row) => row.revision === prevRev)
            .modify(expr);
          if (modified !== 1) {
            throw new Error(`Revision-checked update failed for expression ${expr.id}`);
          }
        }

        for (const assertion of outcome.updatedAssertions) {
          const prevAssertion = snapshot.assertions.find((a) => a.id === assertion.id);
          if (!prevAssertion) {
            throw new Error(`Assertion update failed: missing existing assertion ${assertion.id}`);
          }
          const modified = await this.db.assertions
            .where('id')
            .equals(assertion.id)
            .and(
              (row) =>
                row.expressionId === prevAssertion.expressionId &&
                row.recordRevision === prevAssertion.recordRevision &&
                row.status === prevAssertion.status,
            )
            .modify((_row, ref) => {
              ref.value = assertion;
            });
          if (modified !== 1) {
            throw new Error(`Status-checked update failed for assertion ${assertion.id}`);
          }
        }

        for (const prov of outcome.updatedProvenance) {
          const modified = await this.db.provenance
            .where('id')
            .equals(prov.id)
            .modify(prov);
          if (modified !== 1) {
            throw new Error(`Provenance update failed for ${prov.id}`);
          }
        }
        for (const row of outcome.updatedEvidence) await this.db.evidence.put(row);
        for (const row of outcome.updatedRelations) await this.db.relations.put(row);
        for (const row of outcome.updatedDomainProfiles) await this.db.domainProfiles.put(row);
        for (const row of outcome.updatedDecisions) await this.db.decisions.put(row);

        // Explicit unreferenced record and retained source deletion cleanup
        for (const provId of outcome.deletedProvenanceIdList) {
          await this.db.provenance.delete(provId);
        }
        for (const exprId of outcome.deletedExpressionIdList) {
          await this.db.expressions.delete(exprId);
        }
        for (const conceptId of outcome.deletedConceptIdList) {
          await this.db.concepts.delete(conceptId);
        }
        for (const runId of outcome.deletedRunIdList) {
          await this.db.runs.delete(runId);
        }
        for (const docId of outcome.deletedDocumentIdList) {
          await this.db.documents.delete(docId);
        }

        // Record batch idempotency marker (digest-only, never raw payload/document text)
        await this.db.batches.add({
          batchId: frozenPayload.batchId,
          digest: validApproval.digest,
          appliedRevision: outcome.nextRevision,
          generation: outcome.generation,
          originSchemaVersion: 2,
          replayable: true,
        });

        // Record audit entries
        for (const entry of outcome.newAuditEntries) {
          await this.db.audit.add(entry);
        }

        // Update meta revision
        const nextMeta: MetaRecord = {
          key: 'library',
          schemaVersion: 2,
          libraryGeneration: outcome.generation,
          libraryRevision: outcome.nextRevision,
        };
        if (hasMeta) {
          const modified = await this.db.meta
            .where('key')
            .equals('library')
            .and((row) => row.libraryRevision === snapshot.libraryRevision)
            .modify(nextMeta);
          if (modified !== 1) {
            throw new Error('Failed to advance meta libraryRevision atomically.');
          }
        } else {
          await this.db.meta.add(nextMeta);
        }

        if (this.options.afterWritesBeforeCommit) {
          this.options.afterWritesBeforeCommit();
        }

        return {
          result: { status: 'applied' as const, revision: outcome.nextRevision, generation: outcome.generation },
          nextSnapshot: outcome.nextSnapshot,
        };
      });

      if (txOutcome.result.status === 'applied') {
        this.v2ReadyConfirmed = true;
        if (txOutcome.nextSnapshot) {
          this.setCachedSnapshot(txOutcome.nextSnapshot);
        } else {
          this.invalidateSnapshotCache();
        }
        this.notifyRevisionCommitted(txOutcome.result.revision, txOutcome.result.generation);
      }

      return txOutcome.result;
    } catch (error) {
      this.clearCachedState();
      return classifyStorageError(error);
    }
  }

  async restoreEmpty(backup: AnyBackupEnvelope, approval: RestoreApproval): Promise<ApplyResult> {
    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      return {
        status: 'unavailable',
        reason: idbProbe.reason ?? 'IndexedDB is unavailable in this runtime environment.',
      };
    }
    try { await this.assertStorageReady(); }
    catch (error) { return { status: 'unavailable', reason: error instanceof Error ? error.message : String(error) }; }

    let validated: AnyBackupEnvelope;
    let validApproval: RestoreApproval;
    try {
      validated = await validateAnyBackup(backup);
      validApproval = parseRestoreApproval(approval);
    } catch (error) {
      return {
        status: 'invalid',
        reason: error instanceof Error ? error.message : 'Invalid backup or restore approval.',
      };
    }

    if (validApproval.digest !== validated.digest) {
      return {
        status: 'invalid',
        reason: 'Restore approval digest does not match validated backup digest.',
      };
    }

    const generation = crypto.randomUUID();
    const restored = validated.version === 1
      ? migrateLibrarySnapshotV1ToV2(validated.snapshot, {
          newGeneration: generation,
          migratedAt: new Date().toISOString(),
          sourceV1Digest: validated.digest,
        })
      : validated.snapshot;
    if (!Number.isSafeInteger(restored.libraryRevision + 1)) {
      return {
        status: 'invalid',
        reason: 'Restore would overflow the safe library revision range.',
      };
    }
    const snap: LibrarySnapshot = {
      ...restored,
      libraryGeneration: generation,
      libraryRevision: restored.libraryRevision + 1,
      batches: restored.batches.map((batch) => ({ ...batch, generation, replayable: false })),
      recoveryHistory: [...restored.recoveryHistory, {
        eventId: crypto.randomUUID(), kind: 'restored-empty', occurredAt: new Date().toISOString(),
        fromGeneration: null, toGeneration: generation, fromRevision: null,
        toRevision: restored.libraryRevision + 1, sourceBackupDigest: validated.digest,
        sourceSchemaVersion: validated.version, priorBackupDigest: null,
      }],
    };

    try {
      const txResult = await this.db.transaction('rw', [...this.allTables], async () => {
        const [
          metadataRows,
          conceptsCount,
          expressionsCount,
          assertionsCount,
          provenanceCount,
          evidenceCount,
          relationsCount,
          domainProfilesCount,
          decisionsCount,
          documentsCount,
          runsCount,
          batchesCount,
          auditCount,
          recoveryHistoryCount,
        ] = await Promise.all([
          this.db.meta.toArray(),
          this.db.concepts.count(),
          this.db.expressions.count(),
          this.db.assertions.count(),
          this.db.provenance.count(),
          this.db.evidence.count(),
          this.db.relations.count(),
          this.db.domainProfiles.count(),
          this.db.decisions.count(),
          this.db.documents.count(),
          this.db.runs.count(),
          this.db.batches.count(),
          this.db.audit.count(),
          this.db.recoveryHistory.count(),
        ]);

        const metadataIsCorrupted =
          metadataRows.length > 1 ||
          metadataRows.some(
            (record) =>
              record.key !== 'library' ||
              record.schemaVersion !== 2 ||
              typeof record.libraryGeneration !== 'string' ||
              !Number.isSafeInteger(record.libraryRevision) ||
              record.libraryRevision < 0,
          );
        if (metadataIsCorrupted) {
          return {
            status: 'invalid' as const,
            reason: 'Target library metadata is malformed or corrupted; restore refuses to overwrite it.',
          };
        }

        const totalExisting =
          conceptsCount +
          expressionsCount +
          assertionsCount +
          provenanceCount +
          evidenceCount + relationsCount + domainProfilesCount + decisionsCount +
          documentsCount +
          runsCount +
          batchesCount +
          auditCount + recoveryHistoryCount;

        const validEmptyGenesis = totalExisting === 0 && metadataRows.length === 1 && metadataRows[0].libraryRevision === 0;
        if (totalExisting > 0 || (metadataRows.length > 0 && !validEmptyGenesis)) {
          return {
            status: 'conflict' as const,
            reason:
              'Target library is not empty (records or metadata already exist). Restore refuses to overwrite an existing library.',
          };
        }

        for (const concept of snap.concepts) {
          await this.db.concepts.add(concept);
        }
        for (const expr of snap.expressions) {
          await this.db.expressions.add(expr);
        }
        for (const assertion of snap.assertions) {
          await this.db.assertions.add(assertion);
        }
        for (const prov of snap.provenance) {
          await this.db.provenance.add(prov);
        }
        for (const row of snap.evidence) await this.db.evidence.add(row);
        for (const row of snap.relations) await this.db.relations.add(row);
        for (const row of snap.domainProfiles) await this.db.domainProfiles.add(row);
        for (const row of snap.decisions) await this.db.decisions.add(row);
        for (const doc of snap.documents) {
          await this.db.documents.add(doc);
        }
        for (const run of snap.runs) {
          await this.db.runs.add(run);
        }
        for (const batch of snap.batches) {
          await this.db.batches.add(batch);
        }
        for (const entry of snap.audit) {
          await this.db.audit.add(entry);
        }
        for (const event of snap.recoveryHistory) await this.db.recoveryHistory.add(event);

        const metaRecord: MetaRecord = {
          key: 'library',
          schemaVersion: 2,
          libraryGeneration: snap.libraryGeneration,
          libraryRevision: snap.libraryRevision,
        };
        // The transaction above permits only a zero-record genesis; replace its metadata atomically.
        await this.db.meta.put(metaRecord);

        if (this.options.afterWritesBeforeCommit) {
          this.options.afterWritesBeforeCommit();
        }

        return { status: 'applied' as const, revision: snap.libraryRevision, generation: snap.libraryGeneration };
      });

      if (txResult.status === 'applied') {
        this.v2ReadyConfirmed = true;
        this.invalidateSnapshotCache();
        this.notifyRevisionCommitted(txResult.revision, txResult.generation);
      }

      return txResult;
    } catch (error) {
      this.clearCachedState();
      return classifyStorageError(error);
    }
  }

  async replaceLibrary(
    backup: AnyBackupEnvelope,
    approval: ReplaceLibraryApproval,
  ): Promise<ApplyResult> {
    return this.applyGuardedRecovery('restore-backup', backup, approval);
  }

  async resetLibraryToEmpty(approval: ReplaceLibraryApproval): Promise<ApplyResult> {
    return this.applyGuardedRecovery('reset-empty', null, approval);
  }

  private async applyGuardedRecovery(
    targetKind: ReplaceLibraryApproval['targetKind'],
    backup: AnyBackupEnvelope | null,
    approval: ReplaceLibraryApproval,
  ): Promise<ApplyResult> {
    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      return {
        status: 'unavailable',
        reason: idbProbe.reason ?? 'IndexedDB is unavailable in this runtime environment.',
      };
    }
    try {
      await this.assertStorageReady();
    } catch (error) {
      return { status: 'unavailable', reason: error instanceof Error ? error.message : String(error) };
    }

    let validApproval: ReplaceLibraryApproval;
    let validatedBackup: AnyBackupEnvelope | null = null;
    try {
      validApproval = parseReplaceLibraryApproval(approval);
      if (backup) validatedBackup = await validateAnyBackup(backup);
    } catch (error) {
      return { status: 'invalid', reason: error instanceof Error ? error.message : 'Invalid recovery request.' };
    }
    if (validApproval.targetKind !== targetKind) {
      return { status: 'invalid', reason: 'Recovery approval does not match the selected operation.' };
    }
    if (targetKind === 'restore-backup') {
      if (!validatedBackup || validApproval.targetBackupDigest !== validatedBackup.digest) {
        return { status: 'invalid', reason: 'Recovery approval does not match the validated target backup.' };
      }
    } else if (validatedBackup || validApproval.targetBackupDigest !== null) {
      return { status: 'invalid', reason: 'Reset approval must not include a target backup.' };
    }

    try {
      let committedSnapshot: LibrarySnapshot | null = null;
      const txResult = await this.db.transaction('rw', [...this.allTables], async () => {
        const metadataRows = await this.db.meta.toArray();
        if (
          metadataRows.length !== 1 ||
          metadataRows[0].key !== 'library' ||
          metadataRows[0].schemaVersion !== 2 ||
          typeof metadataRows[0].libraryGeneration !== 'string' ||
          !Number.isSafeInteger(metadataRows[0].libraryRevision) ||
          metadataRows[0].libraryRevision < 0
        ) {
          return { status: 'invalid' as const, reason: 'Current library metadata is missing or invalid; recovery refused.' };
        }

        const currentRead = await this.readSnapshotInsideTransaction();
        if (!currentRead.hasMeta) {
          return { status: 'conflict' as const, reason: 'Recovery requires an initialized v2 library.' };
        }
        const current = currentRead.snapshot;
        const currentBackup = await Dexie.waitFor(createBackup(current));
        if (
          current.libraryGeneration !== validApproval.currentLibraryGeneration ||
          current.libraryRevision !== validApproval.currentLibraryRevision ||
          currentBackup.digest !== validApproval.currentBackupDigest
        ) {
          return {
            status: 'stale' as const,
            reason: 'Current library generation, revision, or verified backup digest changed after the recovery review.',
          };
        }
        if (validApproval.currentBackupDigest !== currentBackup.digest) {
          return { status: 'stale' as const, reason: 'The acknowledged current backup no longer matches the live library.' };
        }
        if (validApproval.typedConfirmation !== recoveryConfirmationPhrase(targetKind, current)) {
          return {
            status: 'invalid' as const,
            reason: 'Typed confirmation does not match the current recovery loss preview.',
          };
        }

        const currentRecordCount =
          current.concepts.length + current.expressions.length + current.assertions.length +
          current.provenance.length + current.evidence.length + current.relations.length +
          current.domainProfiles.length + current.decisions.length + current.documents.length +
          current.runs.length + current.batches.length + current.audit.length + current.recoveryHistory.length;
        if (currentRecordCount === 0) {
          return { status: 'conflict' as const, reason: 'The current library is already empty; destructive recovery is unnecessary.' };
        }
        if (targetKind === 'restore-backup' && !validatedBackup) {
          return { status: 'invalid' as const, reason: 'Validated target backup is unavailable.' };
        }

        const incomingRevision = validatedBackup?.snapshot.libraryRevision ?? 0;
        const nextRevision = Math.max(current.libraryRevision, incomingRevision) + 1;
        if (!Number.isSafeInteger(nextRevision)) {
          return { status: 'invalid' as const, reason: 'Recovery would overflow the safe monotonic library revision range.' };
        }
        const generation = crypto.randomUUID();
        const now = new Date().toISOString();
        let nextSnapshot: LibrarySnapshot;

        if (targetKind === 'reset-empty') {
          const empty = createEmptySnapshot(generation);
          nextSnapshot = parseAndFreezeLibrarySnapshot({
            ...empty,
            libraryRevision: nextRevision,
            recoveryHistory: [
              ...current.recoveryHistory,
              {
                eventId: crypto.randomUUID(),
                kind: 'reset-empty',
                occurredAt: now,
                fromGeneration: current.libraryGeneration,
                toGeneration: generation,
                fromRevision: current.libraryRevision,
                toRevision: nextRevision,
                sourceBackupDigest: null,
                sourceSchemaVersion: null,
                priorBackupDigest: currentBackup.digest,
              },
            ],
          });
        } else {
          const source = validatedBackup!;
          const restored = source.version === 1
            ? migrateLibrarySnapshotV1ToV2(source.snapshot, {
                newGeneration: generation,
                migratedAt: now,
                sourceV1Digest: source.digest,
              })
            : source.snapshot;
          nextSnapshot = parseAndFreezeLibrarySnapshot({
            ...restored,
            libraryGeneration: generation,
            libraryRevision: nextRevision,
            batches: restored.batches.map((batch) => ({
              ...batch,
              generation,
              replayable: false,
            })),
            recoveryHistory: [
              ...restored.recoveryHistory,
              {
                eventId: crypto.randomUUID(),
                kind: 'replaced-nonempty',
                occurredAt: now,
                fromGeneration: current.libraryGeneration,
                toGeneration: generation,
                fromRevision: current.libraryRevision,
                toRevision: nextRevision,
                sourceBackupDigest: source.digest,
                sourceSchemaVersion: source.version,
                priorBackupDigest: currentBackup.digest,
              },
            ],
          });
        }

        await this.replaceCanonicalSnapshot(cloneAndFreezeJson(nextSnapshot));
        if (this.options.afterWritesBeforeCommit) this.options.afterWritesBeforeCommit();
        committedSnapshot = nextSnapshot;
        return { status: 'applied' as const, revision: nextRevision, generation };
      });

      if (txResult.status === 'applied') {
        this.v2ReadyConfirmed = true;
        if (committedSnapshot) {
          this.setCachedSnapshot(committedSnapshot);
        } else {
          this.invalidateSnapshotCache();
        }
        this.notifyRevisionCommitted(txResult.revision, txResult.generation);
      }
      return txResult;
    } catch (error) {
      this.clearCachedState();
      return classifyStorageError(error);
    }
  }

  private async replaceCanonicalSnapshot(snapshot: LibrarySnapshot): Promise<void> {
    await Promise.all([
      this.db.meta.clear(),
      this.db.concepts.clear(),
      this.db.expressions.clear(),
      this.db.assertions.clear(),
      this.db.provenance.clear(),
      this.db.evidence.clear(),
      this.db.relations.clear(),
      this.db.domainProfiles.clear(),
      this.db.decisions.clear(),
      this.db.documents.clear(),
      this.db.runs.clear(),
      this.db.batches.clear(),
      this.db.audit.clear(),
      this.db.recoveryHistory.clear(),
    ]);
    await this.db.concepts.bulkPut(snapshot.concepts);
    await this.db.expressions.bulkPut(snapshot.expressions);
    await this.db.assertions.bulkPut(snapshot.assertions);
    await this.db.provenance.bulkPut(snapshot.provenance);
    await this.db.evidence.bulkPut(snapshot.evidence);
    await this.db.relations.bulkPut(snapshot.relations);
    await this.db.domainProfiles.bulkPut(snapshot.domainProfiles);
    await this.db.decisions.bulkPut(snapshot.decisions);
    await this.db.documents.bulkPut(snapshot.documents);
    await this.db.runs.bulkPut(snapshot.runs);
    await this.db.batches.bulkPut(snapshot.batches);
    await this.db.audit.bulkPut(snapshot.audit);
    await this.db.recoveryHistory.bulkPut(snapshot.recoveryHistory);
    await this.db.meta.put({
      key: 'library',
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
    });
  }
}

let singletonRepo: DexieLibraryRepository | null = null;

export function getBrowserLibraryRepository(): DexieLibraryRepository {
  if (!singletonRepo) {
    singletonRepo = new DexieLibraryRepository(DEFAULT_LIBRARY_DB_NAME);
  }
  return singletonRepo;
}

export async function inspectBrowserStorageStatus(
  requestPersist = false,
): Promise<BrowserStorageStatus> {
  const indexedDbAvailable = probeIndexedDbAccess().available;
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return {
      indexedDbAvailable,
      persistenceSupported: false,
      persisted: null,
      quotaBytes: null,
      usageBytes: null,
    };
  }

  const persistenceSupported = typeof navigator.storage.persist === 'function';
  let persisted: boolean | null = null;
  let quotaBytes: number | null = null;
  let usageBytes: number | null = null;

  try {
    if (requestPersist && persistenceSupported) {
      persisted = await navigator.storage.persist();
    } else if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    persisted = false;
  }

  try {
    if (typeof navigator.storage.estimate === 'function') {
      const estimate = await navigator.storage.estimate();
      quotaBytes = typeof estimate.quota === 'number' ? estimate.quota : null;
      usageBytes = typeof estimate.usage === 'number' ? estimate.usage : null;
    }
  } catch {
    quotaBytes = null;
    usageBytes = null;
  }

  return {
    indexedDbAvailable,
    persistenceSupported,
    persisted,
    quotaBytes,
    usageBytes,
  };
}
