import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import { applyChange, approveChange, listLibrary, proposeChange } from '@/application/library';
import { createBackup, recoveryConfirmationPhrase } from '@/domain/backup';
import type { ChangePayload } from '@/domain/changes';
import {
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
  getLibrarySnapshotValidationCount,
  isValidatedLibrarySnapshot,
  type LibrarySnapshot,
} from '@/domain/schema';

const TS = '2026-12-01T12:00:00.000Z';

interface InstrumentationCounters {
  readTxCount: number;
  writeTxCount: number;
  tableToArrayCount: number;
  metaGetCount: number;
  idbGetAllCount: number;
  validationCount: number;
}

function instrumentRepository(repo: DexieLibraryRepository) {
  const internal = repo as unknown as {
    db: {
      transaction: (...args: unknown[]) => unknown;
      meta: { get: (...args: unknown[]) => unknown; toArray: (...args: unknown[]) => unknown };
      tables: Array<{ name: string; toArray: (...args: unknown[]) => unknown }>;
    };
  };

  let readTxCount = 0;
  let writeTxCount = 0;
  let tableToArrayCount = 0;
  let metaGetCount = 0;
  let idbGetAllCount = 0;
  let validationBase = getLibrarySnapshotValidationCount();

  const origTx = internal.db.transaction.bind(internal.db);
  internal.db.transaction = (...args: unknown[]) => {
    const mode = args[0];
    if (mode === 'r' || mode === 'readonly') readTxCount += 1;
    else if (mode === 'rw' || mode === 'readwrite') writeTxCount += 1;
    return origTx(...args);
  };

  const origMetaGet = internal.db.meta.get.bind(internal.db.meta);
  internal.db.meta.get = (...args: unknown[]) => {
    metaGetCount += 1;
    return origMetaGet(...args);
  };

  const collectionTableNames = [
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

  for (const name of collectionTableNames) {
    const table = (internal.db as unknown as Record<string, { toArray: (...args: unknown[]) => unknown }>)[name];
    const origToArray = table.toArray.bind(table);
    table.toArray = (...args: unknown[]) => {
      tableToArrayCount += 1;
      return origToArray(...args);
    };
  }

  const origIdbGetAll = IDBObjectStore.prototype.getAll;
  IDBObjectStore.prototype.getAll = function (...args: Parameters<typeof origIdbGetAll>) {
    idbGetAllCount += 1;
    return origIdbGetAll.apply(this, args);
  };

  return {
    reset() {
      readTxCount = 0;
      writeTxCount = 0;
      tableToArrayCount = 0;
      metaGetCount = 0;
      idbGetAllCount = 0;
      validationBase = getLibrarySnapshotValidationCount();
    },
    read(): InstrumentationCounters {
      return {
        readTxCount,
        writeTxCount,
        tableToArrayCount,
        metaGetCount,
        idbGetAllCount,
        validationCount: getLibrarySnapshotValidationCount() - validationBase,
      };
    },
    restore() {
      IDBObjectStore.prototype.getAll = origIdbGetAll;
    },
  };
}

export async function runSnapshotSharingHarness(prefix: string) {
  const dbName = `${prefix}-snapshot-sharing`;
  const seedRepo = new DexieLibraryRepository(dbName);
  const mountRepo = new DexieLibraryRepository(dbName);
  const externalRepo = new DexieLibraryRepository(dbName);

  try {
    // Seed an initialized v2 database with 100 expressions so table scans are realistic.
    const empty = await seedRepo.snapshot();
    const ops: ChangePayload['ops'] = [];
    for (let i = 0; i < 100; i += 1) {
      const cid = `c-${String(i).padStart(4, '0')}`;
      const eid = `e-${String(i).padStart(4, '0')}`;
      const pid = `p-${String(i).padStart(4, '0')}`;
      ops.push({
        kind: 'createConcept',
        opId: `op-seed-${i}`,
        concept: createConceptRecord({ id: cid, createdAt: TS }),
        firstExpression: createExpressionRecord({
          id: eid,
          conceptId: cid,
          text: `periodontal term ${i}`,
          language: { kind: 'language', tag: i % 2 === 0 ? 'en' : 'tr' },
          role: 'preferred',
          createdAt: TS,
        }),
        provenance: createProvenanceRecord({
          id: pid,
          expressionId: eid,
          kind: 'manual',
          createdAt: TS,
        }),
      });
    }
    const seedProp = await proposeChange(empty, {
      schemaVersion: 2,
      libraryGeneration: empty.libraryGeneration,
      batchId: 'batch-seed-100',
      baseLibraryRevision: 0,
      ops,
    });
    const seedApply = await applyChange(seedRepo, seedProp, approveChange(seedProp));
    if (seedApply.status !== 'applied') {
      throw new Error(`Seed apply failed: ${seedApply.status}`);
    }
    seedRepo.close();

    // 1. Cold concurrent mount across 3 providers (GlobalSearch, SemanticIndex, LibraryWorkspace via listLibrary)
    const spy = instrumentRepository(mountRepo);
    try {
      spy.reset();
      const mountStart = performance.now();
      const [snapA, snapB, snapC] = await Promise.all([
        mountRepo.snapshot(),
        mountRepo.snapshot(),
        listLibrary(mountRepo),
      ]);
      const coldMountMs = Number((performance.now() - mountStart).toFixed(2));
      const coldMountCounters = spy.read();

      const concurrentSameObject = snapA === snapB && snapB === snapC;
      const deeplyFrozen =
        Object.isFrozen(snapA) &&
        Object.isFrozen(snapA.concepts) &&
        Object.isFrozen(snapA.concepts[0]) &&
        Object.isFrozen(snapA.expressions) &&
        Object.isFrozen(snapA.expressions[0]);

      // 2. Warm revision match: sequential snapshot() + listLibrary()
      spy.reset();
      const warmSnap = await mountRepo.snapshot();
      const warmList = await listLibrary(mountRepo);
      const warmCounters = spy.read();
      const warmSameObject = warmSnap === snapA && warmList === snapA;

      // 3. Committed apply() + subscribeRevision() fan-out across 3 providers
      const fanoutPromises: Array<Promise<LibrarySnapshot>> = [];
      const unsub1 = mountRepo.subscribeRevision(() => {
        fanoutPromises.push(mountRepo.snapshot());
      });
      const unsub2 = mountRepo.subscribeRevision(() => {
        fanoutPromises.push(mountRepo.snapshot());
      });
      const unsub3 = mountRepo.subscribeRevision(() => {
        fanoutPromises.push(listLibrary(mountRepo));
      });

      const editProp = await proposeChange(snapA, {
        schemaVersion: 2,
        libraryGeneration: snapA.libraryGeneration,
        batchId: 'batch-edit-fanout',
        baseLibraryRevision: snapA.libraryRevision,
        ops: [
          {
            kind: 'createConcept',
            opId: 'op-edit-fanout',
            concept: createConceptRecord({ id: 'c-fanout', createdAt: TS }),
            firstExpression: createExpressionRecord({
              id: 'e-fanout',
              conceptId: 'c-fanout',
              text: 'gingival index',
              language: { kind: 'language', tag: 'en' },
              role: 'preferred',
              createdAt: TS,
            }),
            provenance: createProvenanceRecord({
              id: 'p-fanout',
              expressionId: 'e-fanout',
              kind: 'manual',
              createdAt: TS,
            }),
          },
        ],
      });

      spy.reset();
      const applyStart = performance.now();
      const editRes = await applyChange(mountRepo, editProp, approveChange(editProp));
      const fanoutSnaps = await Promise.all(fanoutPromises);
      const applyFanoutMs = Number((performance.now() - applyStart).toFixed(2));
      const applyFanoutCounters = spy.read();
      unsub1();
      unsub2();
      unsub3();

      const fanoutAllAtRev2 =
        editRes.status === 'applied' &&
        fanoutSnaps.length === 3 &&
        fanoutSnaps.every((s) => s.libraryRevision === 2 && s.concepts.some((c) => c.id === 'c-fanout')) &&
        fanoutSnaps[0] === fanoutSnaps[1] &&
        fanoutSnaps[1] === fanoutSnaps[2];

      // 4. External write from a second repository instance is observed immediately via meta.get('library')
      const extSnap = await externalRepo.snapshot();
      const extProp = await proposeChange(extSnap, {
        schemaVersion: 2,
        libraryGeneration: extSnap.libraryGeneration,
        batchId: 'batch-external-write',
        baseLibraryRevision: extSnap.libraryRevision,
        ops: [
          {
            kind: 'createConcept',
            opId: 'op-external-write',
            concept: createConceptRecord({ id: 'c-external', createdAt: TS }),
            firstExpression: createExpressionRecord({
              id: 'e-external',
              conceptId: 'c-external',
              text: 'alveolar bone loss',
              language: { kind: 'language', tag: 'en' },
              role: 'preferred',
              createdAt: TS,
            }),
            provenance: createProvenanceRecord({
              id: 'p-external',
              expressionId: 'e-external',
              kind: 'manual',
              createdAt: TS,
            }),
          },
        ],
      });
      const extRes = await applyChange(externalRepo, extProp, approveChange(extProp));
      if (extRes.status !== 'applied') {
        throw new Error(`External apply failed: ${extRes.status}`);
      }

      spy.reset();
      const observedExternal = await mountRepo.snapshot();
      const externalReloadCounters = spy.read();
      const externalWriteObserved =
        observedExternal.libraryRevision === 3 &&
        observedExternal.concepts.some((c) => c.id === 'c-external');

      // 5. close() clears cached state; reopening db after close() reloads cleanly from IndexedDB
      mountRepo.close();
      await (mountRepo as unknown as { db: { open: () => Promise<unknown> } }).db.open();
      spy.reset();
      const afterClose = await mountRepo.snapshot();
      const afterCloseCounters = spy.read();
      const afterCloseValid = afterClose.libraryRevision === 3;

      // 6. close() without reopening must reject (never serve stale cache), then reopen reloads cleanly
      mountRepo.close();
      let closedRejectsWithoutReopen = false;
      try {
        await mountRepo.snapshot();
      } catch (err) {
        closedRejectsWithoutReopen =
          err instanceof Error && (err.name === 'DatabaseClosedError' || err.message.includes('closed'));
      }
      await (mountRepo as unknown as { db: { open: () => Promise<unknown> } }).db.open();
      const afterImplicitReopen = await mountRepo.snapshot();
      const implicitReopenValid =
        closedRejectsWithoutReopen &&
        afterImplicitReopen.libraryRevision === 3 &&
        isValidatedLibrarySnapshot(afterImplicitReopen) &&
        Object.isFrozen(afterImplicitReopen);

      // 7. Concurrent read + write interleaving: in-flight read must never overwrite newly committed rev
      const concProp = await proposeChange(afterImplicitReopen, {
        schemaVersion: 2,
        libraryGeneration: afterImplicitReopen.libraryGeneration,
        batchId: 'batch-concurrent-rw',
        baseLibraryRevision: afterImplicitReopen.libraryRevision,
        ops: [
          {
            kind: 'createConcept',
            opId: 'op-concurrent-rw',
            concept: createConceptRecord({ id: 'c-concurrent', createdAt: TS }),
            firstExpression: createExpressionRecord({
              id: 'e-concurrent',
              conceptId: 'c-concurrent',
              text: 'clinical attachment level',
              language: { kind: 'language', tag: 'en' },
              role: 'preferred',
              createdAt: TS,
            }),
            provenance: createProvenanceRecord({
              id: 'p-concurrent',
              expressionId: 'e-concurrent',
              kind: 'manual',
              createdAt: TS,
            }),
          },
        ],
      });
      const [concSnap, concApplyRes] = await Promise.all([
        mountRepo.snapshot(),
        applyChange(mountRepo, concProp, approveChange(concProp)),
      ]);
      const postConcurrentSnap = await mountRepo.snapshot();
      const concurrentReadWriteValid =
        concApplyRes.status === 'applied' &&
        (concSnap.libraryRevision === 3 || concSnap.libraryRevision === 4) &&
        postConcurrentSnap.libraryRevision === 4 &&
        postConcurrentSnap.concepts.some((c) => c.id === 'c-concurrent');

      // 8. Reset and Replace (resetLibraryToEmpty -> replaceLibrary -> restoreEmpty on fresh DB)
      const preResetBackup = await createBackup(postConcurrentSnap);
      const resetRes = await mountRepo.resetLibraryToEmpty({
        targetBackupDigest: null,
        targetKind: 'reset-empty',
        currentLibraryGeneration: postConcurrentSnap.libraryGeneration,
        currentLibraryRevision: postConcurrentSnap.libraryRevision,
        currentBackupDigest: preResetBackup.digest,
        acknowledgedCurrentBackupDownload: true,
        typedConfirmation: recoveryConfirmationPhrase('reset-empty', postConcurrentSnap),
        actor: 'local-user',
        approvedAt: TS,
      });
      spy.reset();
      const afterResetSnap = await listLibrary(mountRepo);
      const afterResetCounters = spy.read();
      const resetCacheValid =
        resetRes.status === 'applied' &&
        afterResetSnap.concepts.length === 0 &&
        afterResetSnap.libraryGeneration === resetRes.generation &&
        afterResetSnap.libraryRevision === resetRes.revision &&
        isValidatedLibrarySnapshot(afterResetSnap) &&
        Object.isFrozen(afterResetSnap) &&
        afterResetCounters.tableToArrayCount === 0 &&
        afterResetCounters.validationCount === 0;

      const afterResetBackup = await createBackup(afterResetSnap);
      const replaceRes = await mountRepo.replaceLibrary(preResetBackup, {
        targetBackupDigest: preResetBackup.digest,
        targetKind: 'restore-backup',
        currentLibraryGeneration: afterResetSnap.libraryGeneration,
        currentLibraryRevision: afterResetSnap.libraryRevision,
        currentBackupDigest: afterResetBackup.digest,
        acknowledgedCurrentBackupDownload: true,
        typedConfirmation: recoveryConfirmationPhrase('restore-backup', afterResetSnap),
        actor: 'local-user',
        approvedAt: TS,
      });
      spy.reset();
      const afterReplaceSnap = await listLibrary(mountRepo);
      const afterReplaceCounters = spy.read();
      const replaceCacheValid =
        replaceRes.status === 'applied' &&
        afterReplaceSnap.concepts.length === postConcurrentSnap.concepts.length &&
        afterReplaceSnap.libraryGeneration === replaceRes.generation &&
        afterReplaceSnap.libraryRevision === replaceRes.revision &&
        isValidatedLibrarySnapshot(afterReplaceSnap) &&
        Object.isFrozen(afterReplaceSnap) &&
        afterReplaceCounters.tableToArrayCount === 0 &&
        afterReplaceCounters.validationCount === 0;

      // restoreEmpty() on a fresh empty DB invalidates cache and reloads restored snapshot
      const restoreEmptyDbName = `${prefix}-restore-empty`;
      const restoreEmptyRepo = new DexieLibraryRepository(restoreEmptyDbName);
      let restoreEmptyValid = false;
      try {
        const emptyBeforeRestore = await restoreEmptyRepo.snapshot();
        const restoreRes = await restoreEmptyRepo.restoreEmpty(preResetBackup, {
          digest: preResetBackup.digest,
          actor: 'local-user',
          approvedAt: TS,
        });
        const afterRestoreEmpty = await listLibrary(restoreEmptyRepo);
        restoreEmptyValid =
          emptyBeforeRestore.concepts.length === 0 &&
          restoreRes.status === 'applied' &&
          afterRestoreEmpty.concepts.length === postConcurrentSnap.concepts.length &&
          afterRestoreEmpty.libraryGeneration === restoreRes.generation &&
          afterRestoreEmpty.libraryRevision === restoreRes.revision &&
          isValidatedLibrarySnapshot(afterRestoreEmpty);
      } finally {
        restoreEmptyRepo.close();
        await restoreEmptyRepo.deleteDatabaseForTest();
      }

      // 9. Same-header corruption: out-of-band raw IDB mutation without changing meta.generation/revision
      const corruptDbName = `${prefix}-same-header-corruption`;
      const corruptWarmRepoA = new DexieLibraryRepository(corruptDbName);
      const corruptWarmRepoB = new DexieLibraryRepository(corruptDbName);
      const corruptColdRepo = new DexieLibraryRepository(corruptDbName);
      let sameHeaderWarmHit = false;
      let sameHeaderApplyFailedClosed = false;
      let sameHeaderSnapshotFailedAfterApply = false;
      let sameHeaderInspectDetected = false;
      let sameHeaderSnapshotFailedAfterInspect = false;
      let sameHeaderColdFailedClosed = false;
      try {
        const initSnap = await corruptWarmRepoA.snapshot();
        const seedOne = await proposeChange(initSnap, {
          schemaVersion: 2,
          libraryGeneration: initSnap.libraryGeneration,
          batchId: 'batch-corrupt-seed',
          baseLibraryRevision: 0,
          ops: [
            {
              kind: 'createConcept',
              opId: 'op-corrupt-seed',
              concept: createConceptRecord({ id: 'c-valid', createdAt: TS }),
              firstExpression: createExpressionRecord({
                id: 'e-valid',
                conceptId: 'c-valid',
                text: 'valid term',
                language: { kind: 'language', tag: 'en' },
                role: 'preferred',
                createdAt: TS,
              }),
              provenance: createProvenanceRecord({
                id: 'p-valid',
                expressionId: 'e-valid',
                kind: 'manual',
                createdAt: TS,
              }),
            },
          ],
        });
        const seedOneRes = await applyChange(corruptWarmRepoA, seedOne, approveChange(seedOne));
        if (seedOneRes.status !== 'applied') throw new Error('Corruption seed failed');
        const warmA = await corruptWarmRepoA.snapshot();
        await corruptWarmRepoB.snapshot();

        // Inject orphan expression directly via raw IndexedDB WITHOUT modifying meta
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.open(corruptDbName);
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const rawDb = req.result;
            const tx = rawDb.transaction(['expressions'], 'readwrite');
            tx.objectStore('expressions').put(
              createExpressionRecord({
                id: 'e-orphan-oob',
                conceptId: 'missing-concept-id',
                text: 'orphan out-of-band',
                language: { kind: 'language', tag: 'en' },
                role: 'preferred',
                createdAt: TS,
              }),
            );
            tx.oncomplete = () => {
              rawDb.close();
              resolve();
            };
            tx.onerror = () => {
              rawDb.close();
              reject(tx.error);
            };
          };
        });

        // Documented revision-keyed cache behavior: warm snapshot hits cache when header is unchanged
        const warmAfterCorrupt = await corruptWarmRepoA.snapshot();
        sameHeaderWarmHit = warmAfterCorrupt === warmA;

        // apply() reads live IndexedDB inside 'rw', detects corruption, fails closed, and clears cache
        const followProp = await proposeChange(warmA, {
          schemaVersion: 2,
          libraryGeneration: warmA.libraryGeneration,
          batchId: 'batch-after-corrupt',
          baseLibraryRevision: warmA.libraryRevision,
          ops: [
            {
              kind: 'createConcept',
              opId: 'op-after-corrupt',
              concept: createConceptRecord({ id: 'c-after', createdAt: TS }),
              firstExpression: createExpressionRecord({
                id: 'e-after',
                conceptId: 'c-after',
                text: 'after corrupt',
                language: { kind: 'language', tag: 'en' },
                role: 'preferred',
                createdAt: TS,
              }),
              provenance: createProvenanceRecord({
                id: 'p-after',
                expressionId: 'e-after',
                kind: 'manual',
                createdAt: TS,
              }),
            },
          ],
        });
        const applyAfterCorrupt = await applyChange(corruptWarmRepoA, followProp, approveChange(followProp));
        sameHeaderApplyFailedClosed = applyAfterCorrupt.status !== 'applied';
        try {
          await corruptWarmRepoA.snapshot();
        } catch {
          sameHeaderSnapshotFailedAfterApply = true;
        }

        // inspectStorageState() detects same-header corruption and clears cache on repoB
        const inspected = await corruptWarmRepoB.inspectStorageState();
        sameHeaderInspectDetected = inspected.status === 'corrupted-or-unavailable';
        try {
          await corruptWarmRepoB.snapshot();
        } catch {
          sameHeaderSnapshotFailedAfterInspect = true;
        }

        // Fresh cold repo fails closed immediately
        try {
          await corruptColdRepo.snapshot();
        } catch {
          sameHeaderColdFailedClosed = true;
        }
      } finally {
        corruptWarmRepoA.close();
        corruptWarmRepoB.close();
        corruptColdRepo.close();
        await corruptColdRepo.deleteDatabaseForTest();
      }

      // 10. Readiness invalidation: close() + external recreation as future v3 or populated v1
      const readinessDbName = `${prefix}-readiness-invalidation`;
      const readinessRepo = new DexieLibraryRepository(readinessDbName);
      let futureVersionRejectedAfterClose = false;
      let populatedV1RejectedAfterDelete = false;
      try {
        await readinessRepo.snapshot(); // confirms v2 readiness

        // Close -> delete -> recreate as native version 30 (Dexie v3 future schema)
        readinessRepo.close();
        await new Promise<void>((resolve, reject) => {
          const del = indexedDB.deleteDatabase(readinessDbName);
          del.onsuccess = () => resolve();
          del.onerror = () => reject(del.error);
        });
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.open(readinessDbName, 30);
          req.onupgradeneeded = () => {
            req.result.createObjectStore('meta', { keyPath: 'key' });
          };
          req.onsuccess = () => {
            req.result.close();
            resolve();
          };
          req.onerror = () => reject(req.error);
        });
        try {
          await readinessRepo.snapshot();
        } catch (err) {
          futureVersionRejectedAfterClose =
            err instanceof Error && err.message.includes('newer TermForge schema');
        }

        // Delete -> recreate as populated legacy v1 database (native version 10) -> verify fail-closed rejection
        await new Promise<void>((resolve, reject) => {
          const del = indexedDB.deleteDatabase(readinessDbName);
          del.onsuccess = () => resolve();
          del.onerror = () => reject(del.error);
        });
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.open(readinessDbName, 10);
          req.onupgradeneeded = () => {
            const db = req.result;
            db.createObjectStore('meta', { keyPath: 'key' });
            db.createObjectStore('concepts', { keyPath: 'id' });
            db.createObjectStore('expressions', { keyPath: 'id' });
            db.createObjectStore('assertions', { keyPath: 'id' });
            db.createObjectStore('provenance', { keyPath: 'id' });
            db.createObjectStore('documents', { keyPath: 'id' });
            db.createObjectStore('runs', { keyPath: 'id' });
            db.createObjectStore('batches', { keyPath: 'batchId' });
            db.createObjectStore('audit', { keyPath: 'id' });
          };
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(['concepts'], 'readwrite');
            tx.objectStore('concepts').put({ id: 'legacy-c-1' });
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
          };
          req.onerror = () => reject(req.error);
        });
        try {
          await readinessRepo.snapshot();
        } catch (err) {
          populatedV1RejectedAfterDelete =
            err instanceof Error && err.message.includes('explicit migration consent');
        }
      } finally {
        readinessRepo.close();
        await new Promise<void>((resolve) => {
          const del = indexedDB.deleteDatabase(readinessDbName);
          del.onsuccess = () => resolve();
          del.onerror = () => resolve();
        });
      }

      return {
        coldMountMs,
        coldMountCounters,
        concurrentSameObject,
        deeplyFrozen,
        warmCounters,
        warmSameObject,
        applyFanoutMs,
        applyFanoutCounters,
        fanoutAllAtRev2,
        externalReloadCounters,
        externalWriteObserved,
        afterCloseCounters,
        afterCloseValid,
        implicitReopenValid,
        concurrentReadWriteValid,
        resetCacheValid,
        replaceCacheValid,
        restoreEmptyValid,
        sameHeaderWarmHit,
        sameHeaderApplyFailedClosed,
        sameHeaderSnapshotFailedAfterApply,
        sameHeaderInspectDetected,
        sameHeaderSnapshotFailedAfterInspect,
        sameHeaderColdFailedClosed,
        futureVersionRejectedAfterClose,
        populatedV1RejectedAfterDelete,
      };
    } finally {
      spy.restore();
    }
  } finally {
    mountRepo.close();
    externalRepo.close();
    await mountRepo.deleteDatabaseForTest();
  }
}

Object.assign(window, { __runSnapshotSharingHarness: runSnapshotSharingHarness });
