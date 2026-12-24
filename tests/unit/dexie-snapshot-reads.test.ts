import { afterEach, describe, expect, it, vi } from 'vitest';
import Dexie from 'dexie';

const parseLibrarySnapshotSpy = vi.fn();

vi.mock('@/domain/schema', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/domain/schema')>();
  return {
    ...actual,
    parseLibrarySnapshot: (input: unknown) => {
      parseLibrarySnapshotSpy(input);
      return actual.parseLibrarySnapshot(input);
    },
  };
});

import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  ADDED_V2_STORE_KEYS,
  CANONICAL_NATIVE_VERSION,
  LEGACY_NATIVE_VERSION,
  LEGACY_STORE_KEYS,
} from '@/adapters/storage/v1-migration-storage';
import { listLibrary } from '@/application/library-lookup';
import type { LibraryRepository } from '@/domain/repository';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';

const V1_STORES = Object.keys(LEGACY_STORE_KEYS);
const V2_STORES = [...V1_STORES, ...Object.keys(ADDED_V2_STORE_KEYS)];
const CANONICAL_TABLES = [
  'meta',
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

interface MockStoreData {
  [storeName: string]: unknown[];
}

function makeEmptyV2Stores(withMeta: boolean): MockStoreData {
  const stores: MockStoreData = {};
  for (const name of V2_STORES) {
    stores[name] = [];
  }
  if (withMeta) {
    stores.meta = [
      {
        key: 'library',
        schemaVersion: 2,
        libraryGeneration: '11111111-1111-4111-8111-111111111111',
        libraryRevision: 0,
      },
    ];
  }
  return stores;
}

function installMockIndexedDb(options: {
  version: number | null;
  storeNames: string[];
  stores: MockStoreData;
}) {
  const stats = {
    openCalls: 0,
    getAllCalls: 0,
    countCalls: 0,
    closeCalls: 0,
  };

  const objectStoreNames = Object.assign([...options.storeNames], {
    contains(name: string) {
      return options.storeNames.includes(name);
    },
  });

  const mockDb = {
    version: options.version ?? 0,
    objectStoreNames,
    close() {
      stats.closeCalls += 1;
    },
    transaction(_names: string[], _mode: string) {
      return {
        onabort: null as (() => void) | null,
        onerror: null as (() => void) | null,
        error: null,
        objectStore(name: string) {
          return {
            getAll() {
              stats.getAllCalls += 1;
              const req = {
                result: options.stores[name] ?? [],
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => req.onsuccess?.());
              return req;
            },
            count() {
              stats.countCalls += 1;
              const req = {
                result: (options.stores[name] ?? []).length,
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              queueMicrotask(() => req.onsuccess?.());
              return req;
            },
          };
        },
      };
    },
  };

  const mockIdb = {
    open(_name: string) {
      stats.openCalls += 1;
      const req = {
        result: mockDb,
        transaction: { abort() {} },
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        error: null as Error | null,
      };
      queueMicrotask(() => {
        if (options.version === null) {
          req.onupgradeneeded?.();
          req.onerror?.();
        } else {
          req.onsuccess?.();
        }
      });
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIdb,
    configurable: true,
    writable: true,
  });

  return stats;
}

function wireMockDexie(
  repo: DexieLibraryRepository,
  stores: MockStoreData,
  options: {
    failNextTransaction?: Error;
    onBeforeRwTransaction?: () => void;
  } = {},
) {
  const txCalls: Array<{ mode: string; tableCount: number }> = [];
  let pendingError = options.failNextTransaction ?? null;

  const mockDb: Record<string, unknown> = {
    close() {},
    transaction(mode: string, tables: unknown[], fn: () => Promise<unknown>) {
      txCalls.push({ mode, tableCount: tables.length });
      if (mode === 'rw') {
        options.onBeforeRwTransaction?.();
      }
      if (pendingError) {
        const err = pendingError;
        pendingError = null;
        return Promise.reject(err);
      }
      return Promise.resolve().then(() => fn());
    },
  };

  for (const name of CANONICAL_TABLES) {
    mockDb[name] = {
      get: async (key: string) =>
        (stores[name] as Array<{ key?: string }>).find((row) => row.key === key),
      toArray: async () => [...stores[name]],
      add: async (row: unknown) => {
        stores[name].push(row);
      },
    };
  }

  (repo as unknown as { db: unknown }).db = mockDb;

  return {
    txCalls,
    setNextTransactionError(err: Error) {
      pendingError = err;
    },
  };
}

const originalIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');

afterEach(() => {
  parseLibrarySnapshotSpy.mockClear();
  vi.restoreAllMocks();
  if (originalIndexedDb) {
    Object.defineProperty(globalThis, 'indexedDB', originalIndexedDb);
  } else {
    delete (globalThis as { indexedDB?: unknown }).indexedDB;
  }
});

describe('DexieLibraryRepository single-read snapshot and listLibrary validation', () => {
  it('opens 1 read-only transaction across 14 tables, skips readAllStores(), and runs parseLibrarySnapshot() once through listLibrary()', async () => {
    const stores = makeEmptyV2Stores(true);
    const idbStats = installMockIndexedDb({
      version: CANONICAL_NATIVE_VERSION,
      storeNames: V2_STORES,
      stores,
    });
    const repo = new DexieLibraryRepository('test-v2-initialized');
    const dexieStats = wireMockDexie(repo, stores);

    // First listLibrary() verifies v2 layout once without readAllStores(), then reads in 'r' and validates once
    const snap1 = await listLibrary(repo);
    expect(snap1.schemaVersion).toBe(2);
    expect(snap1.libraryGeneration).toBe('11111111-1111-4111-8111-111111111111');
    expect(idbStats.openCalls).toBe(1);
    expect(idbStats.getAllCalls).toBe(0);
    expect(idbStats.closeCalls).toBe(1);
    expect(dexieStats.txCalls).toEqual([{ mode: 'r', tableCount: 14 }]);
    expect(parseLibrarySnapshotSpy).toHaveBeenCalledTimes(1);

    // Second listLibrary() reuses cached v2 readiness (0 additional raw opens), still reads fresh in 'r'
    parseLibrarySnapshotSpy.mockClear();
    dexieStats.txCalls.length = 0;

    const snap2 = await listLibrary(repo);
    expect(snap2.libraryGeneration).toBe('11111111-1111-4111-8111-111111111111');
    expect(idbStats.openCalls).toBe(1);
    expect(idbStats.getAllCalls).toBe(0);
    expect(dexieStats.txCalls).toEqual([{ mode: 'r', tableCount: 14 }]);
    expect(parseLibrarySnapshotSpy).toHaveBeenCalledTimes(1);
  });

  it('still validates unvalidated snapshots returned by custom LibraryRepository test doubles', async () => {
    const rawSnapshot = createEmptySnapshot('22222222-2222-4222-8222-222222222222');
    const customRepo: LibraryRepository = {
      async snapshot() {
        return rawSnapshot;
      },
      async apply() {
        return { status: 'invalid', reason: 'not used' };
      },
    };

    const result = await listLibrary(customRepo);
    expect(result.libraryGeneration).toBe('22222222-2222-4222-8222-222222222222');
    expect(parseLibrarySnapshotSpy).toHaveBeenCalledTimes(1);

    const invalidRepo: LibraryRepository = {
      async snapshot() {
        return { schemaVersion: 99 } as unknown as LibrarySnapshot;
      },
      async apply() {
        return { status: 'invalid', reason: 'not used' };
      },
    };

    await expect(listLibrary(invalidRepo)).rejects.toThrow();
  });

  it('resets cached v2 readiness on close(), deleteDatabaseForTest(), and storage/version errors', async () => {
    const stores = makeEmptyV2Stores(true);
    const idbStats = installMockIndexedDb({
      version: CANONICAL_NATIVE_VERSION,
      storeNames: V2_STORES,
      stores,
    });
    const deleteSpy = vi.spyOn(Dexie, 'delete').mockResolvedValue(undefined);
    const repo = new DexieLibraryRepository('test-reset-readiness');
    const dexieStats = wireMockDexie(repo, stores);

    await repo.snapshot();
    expect(idbStats.openCalls).toBe(1);

    // close() resets readiness
    repo.close();
    await repo.snapshot();
    expect(idbStats.openCalls).toBe(2);

    // deleteDatabaseForTest() resets readiness
    await repo.deleteDatabaseForTest();
    expect(deleteSpy).toHaveBeenCalledWith('test-reset-readiness');
    await repo.snapshot();
    expect(idbStats.openCalls).toBe(3);

    // Transaction / storage error resets readiness
    dexieStats.setNextTransactionError(Object.assign(new Error('Database closed'), { name: 'DatabaseClosedError' }));
    await expect(repo.snapshot()).rejects.toThrow(/Database closed/);
    await repo.snapshot();
    expect(idbStats.openCalls).toBe(4);
  });

  it('falls back from r to rw only on initial empty genesis and re-checks hasMeta inside rw', async () => {
    const stores = makeEmptyV2Stores(false);
    installMockIndexedDb({
      version: null,
      storeNames: [],
      stores,
    });
    const repo = new DexieLibraryRepository('test-genesis-fallback');
    const dexieStats = wireMockDexie(repo, stores);

    const genesis = await repo.snapshot();
    expect(genesis.libraryRevision).toBe(0);
    expect(stores.meta).toHaveLength(1);
    expect(dexieStats.txCalls).toEqual([
      { mode: 'r', tableCount: 14 },
      { mode: 'rw', tableCount: 14 },
    ]);

    // Simulate concurrent writer inserting meta between 'r' and 'rw'
    const concurrentStores = makeEmptyV2Stores(false);
    const concurrentRepo = new DexieLibraryRepository('test-genesis-race');
    const concurrentGen = '33333333-3333-4333-8333-333333333333';
    const raceDexieStats = wireMockDexie(concurrentRepo, concurrentStores, {
      onBeforeRwTransaction: () => {
        concurrentStores.meta.push({
          key: 'library',
          schemaVersion: 2,
          libraryGeneration: concurrentGen,
          libraryRevision: 0,
        });
      },
    });

    const raceSnap = await concurrentRepo.snapshot();
    expect(raceSnap.libraryGeneration).toBe(concurrentGen);
    expect(concurrentStores.meta).toHaveLength(1);
    expect(raceDexieStats.txCalls).toEqual([
      { mode: 'r', tableCount: 14 },
      { mode: 'rw', tableCount: 14 },
    ]);
  });

  it('rejects populated v1, future versions, and malformed v2 layouts without calling readAllStores(), while keeping inspectStorageState() full', async () => {
    // Populated v1 rejected via count() without getAll()
    const v1Stores: MockStoreData = {};
    for (const name of V1_STORES) v1Stores[name] = [];
    v1Stores.concepts = [{ id: 'legacy-c1' }];
    const v1Stats = installMockIndexedDb({
      version: LEGACY_NATIVE_VERSION,
      storeNames: V1_STORES,
      stores: v1Stores,
    });
    const v1Repo = new DexieLibraryRepository('test-populated-v1');
    await expect(v1Repo.snapshot()).rejects.toThrow(/explicit migration consent/i);
    expect(v1Stats.getAllCalls).toBe(0);
    expect(v1Stats.countCalls).toBe(V1_STORES.length);

    // Unsupported future version rejected without getAll()
    const futureStats = installMockIndexedDb({
      version: CANONICAL_NATIVE_VERSION + 10,
      storeNames: V2_STORES,
      stores: makeEmptyV2Stores(true),
    });
    const futureRepo = new DexieLibraryRepository('test-future-v3');
    await expect(futureRepo.snapshot()).rejects.toThrow(/newer TermForge schema/i);
    expect(futureStats.getAllCalls).toBe(0);

    // Unexpected v2 store layout rejected without getAll()
    const badLayoutStats = installMockIndexedDb({
      version: CANONICAL_NATIVE_VERSION,
      storeNames: V1_STORES, // missing v2 stores
      stores: makeEmptyV2Stores(true),
    });
    const badLayoutRepo = new DexieLibraryRepository('test-bad-v2-layout');
    await expect(badLayoutRepo.snapshot()).rejects.toThrow(/Unexpected v2 object-store layout/i);
    expect(badLayoutStats.getAllCalls).toBe(0);

    // Explicit inspectStorageState() still performs full 15-store scan + parseLibrarySnapshot()
    const fullStores = makeEmptyV2Stores(true);
    const fullStats = installMockIndexedDb({
      version: CANONICAL_NATIVE_VERSION,
      storeNames: V2_STORES,
      stores: fullStores,
    });
    const diagnosticRepo = new DexieLibraryRepository('test-inspect-full');
    const inspection = await diagnosticRepo.inspectStorageState();
    expect(inspection).toEqual({ status: 'ready-v2', version: 2 });
    expect(fullStats.getAllCalls).toBe(15);
    expect(parseLibrarySnapshotSpy).toHaveBeenCalledTimes(1);
  });
});
