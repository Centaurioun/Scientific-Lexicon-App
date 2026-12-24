import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import { applyChange, approveChange, listLibrary, proposeChange } from '@/application/library';
import type { ChangePayload } from '@/domain/changes';
import {
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
  getLibrarySnapshotValidationCount,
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
