import Dexie, { type Table } from 'dexie';
import { digest } from '@/domain/changes';
import { GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED } from '@/domain/general-delimited-intake';
import {
  computeStagingCollectionContentDigest,
  estimateSerializedBytes,
  STAGING_DB_NAME,
  STAGING_EXPORT_FORMAT_VERSION,
  STAGING_LIMITS,
  STAGING_SCHEMA_VERSION,
  STAGING_SYNC_CHANNEL,
  type StagedCollectionRow,
  type StagingCollectionExportEnvelopeV1,
  type StagingCollectionRecord,
  type StagingPendingPromotionManifest,
  type StagingPersistenceMode,
  type StagingPromotionBatchReceipt,
  type StagingSourceReceipt,
  type StagingStoreMeta,
  type StagingStoreSyncEvent,
} from '@/domain/staging-collections';
import {
  buildStagingGlobalLockKey,
  withStagingCoordinationLock,
} from './staging-coordination-lock';
import {
  APPROVED_FIXTURES_BY_ID,
  findForbiddenStagingKeyRecursive,
  getTrustedSyntheticRawSha256Set,
  isNonEmptyString,
  isSha256Hex,
  isValidUtcIsoTimestamp,
  VALID_MODES,
  validateAndBuildAllowlistedCollection,
  validateAndBuildAllowlistedRow,
} from './staging-collections-allowlist';
import type { StagingStoreResult } from './staging-collections-store-result';

export type { StagingStoreResult };
export {
  findForbiddenStagingKeyRecursive,
  validateAndBuildAllowlistedCollection,
  validateAndBuildAllowlistedRow,
};

export interface StagingStoreUsageStats {
  readonly retainedCollectionCount: number;
  readonly retainedRowCount: number;
  readonly serializedByteLength: number;
}

export interface StagingStoreReadSnapshot {
  readonly meta: StagingStoreMeta;
  readonly collections: readonly StagingCollectionRecord[];
  readonly discardedCorruptedCount: number;
  readonly usage: StagingStoreUsageStats;
}

export type StagingStoreSyncListener = (event: StagingStoreSyncEvent) => void;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type StagingStoreSyncPayload = DistributiveOmit<
  StagingStoreSyncEvent,
  'senderTabId' | 'emittedAtIso'
>;

export type StagingSaveWriteMode = 'create-only' | 'update-existing';

export interface StagingCollectionsStorePort {
  readAll(): Promise<StagingStoreResult<StagingStoreReadSnapshot>>;
  withCoordinationLock?<T>(fn: () => Promise<T>): Promise<T>;
  setPersistenceMode(params: {
    readonly mode: StagingPersistenceMode;
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<StagingStoreMeta>>;
  enableSavedModeWithCollections(params: {
    readonly collections: readonly StagingCollectionRecord[];
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly meta: StagingStoreMeta;
      readonly usage: StagingStoreUsageStats;
    }>
  >;
  saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly expectedCollectionGeneration?: string;
    readonly writeMode?: StagingSaveWriteMode;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  >;
  deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>>;
  clearAll(
    nowIso?: string,
    options?: { readonly coordinationLockHeld?: boolean },
  ): Promise<StagingStoreResult<StagingStoreMeta>>;
  restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  >;
  subscribe?(listener: StagingStoreSyncListener): () => void;
}


export async function verifyCollectionIntegrityAsync(
  raw: unknown,
): Promise<StagingStoreResult<StagingCollectionRecord>> {
  const structural = validateAndBuildAllowlistedCollection(raw);
  if (!structural.ok) return structural;
  const expectedDigest = await computeStagingCollectionContentDigest(structural.data);
  if (expectedDigest !== structural.data.contentDigest) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Collection "${structural.data.name}" contentDigest verification failed (stored record corrupted or tampered).`,
    };
  }
  return structural;
}

export function computeUsageStats(
  collections: readonly StagingCollectionRecord[],
): StagingStoreUsageStats {
  let retainedRowCount = 0;
  for (const c of collections) {
    retainedRowCount += c.rows.length;
  }
  const serializedByteLength = estimateSerializedBytes(collections);
  return {
    retainedCollectionCount: collections.length,
    retainedRowCount,
    serializedByteLength,
  };
}

export function verifyAggregateStagingQuotas(
  nextCollections: readonly StagingCollectionRecord[],
): StagingStoreResult<StagingStoreUsageStats> {
  if (nextCollections.length > STAGING_LIMITS.maxRetainedCollections) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Staging storage limit reached: ${nextCollections.length} collections exceeds the maximum of ${STAGING_LIMITS.maxRetainedCollections} retained collections. Delete an unused collection, export it to JSON first, or keep working in RAM-only mode.`,
    };
  }
  for (const col of nextCollections) {
    if (col.rows.length > STAGING_LIMITS.maxRowsPerCollection) {
      return {
        ok: false,
        errorCode: 'QUOTA_EXCEEDED',
        errorMessage: `Collection "${col.name}" has ${col.rows.length} rows, exceeding the ${STAGING_LIMITS.maxRowsPerCollection}-row per-collection bound.`,
      };
    }
  }
  const usage = computeUsageStats(nextCollections);
  if (usage.retainedRowCount > STAGING_LIMITS.maxAggregateRetainedRows) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Aggregate staging row limit reached (${usage.retainedRowCount.toLocaleString('en-US')} / ${STAGING_LIMITS.maxAggregateRetainedRows.toLocaleString('en-US')} rows). Delete an older collection, export JSON, or continue in RAM-only mode; existing data was NOT evicted.`,
    };
  }
  if (usage.serializedByteLength > STAGING_LIMITS.maxAggregateSerializedBytes) {
    const mb = (usage.serializedByteLength / (1024 * 1024)).toFixed(2);
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: `Aggregate staging storage budget exceeded (${mb} MiB / 16.00 MiB). Delete an older collection, export JSON, or continue in RAM-only mode; existing data was NOT evicted.`,
    };
  }
  return { ok: true, data: usage };
}

/**
 * Creates an independently signed JSON export envelope for Staging Collections
 * (strictly separate from canonical Lexicon backups).
 */
export async function buildStagingCollectionExportEnvelope(params: {
  readonly collections: readonly StagingCollectionRecord[];
  readonly nowIso?: string;
}): Promise<StagingStoreResult<StagingCollectionExportEnvelopeV1>> {
  const validatedCols: StagingCollectionRecord[] = [];
  const seenIds = new Set<string>();
  for (const col of params.collections) {
    const v = await verifyCollectionIntegrityAsync(col);
    if (!v.ok) return v;
    if (seenIds.has(v.data.collectionId)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be exported.`,
      };
    }
    seenIds.add(v.data.collectionId);
    validatedCols.push(v.data);
  }
  const exportedAtIso = params.nowIso ?? new Date().toISOString();
  const payload = {
    formatVersion: STAGING_EXPORT_FORMAT_VERSION,
    schemaVersion: STAGING_SCHEMA_VERSION,
    exportedAtIso,
    collections: validatedCols,
  };
  const envelopeDigest = await digest(payload);
  return {
    ok: true,
    data: {
      ...payload,
      digest: envelopeDigest,
    },
  };
}

/**
 * Independently validates a serialized Staging Collections export JSON before recovery.
 * Enforces format version, SHA-256 integrity digest (integrity only, NOT real-data provenance),
 * per-collection contentDigest verification, unique collectionIds, fail-closed synthetic
 * source admission while Gate G4 is NOT READY, non-truncation, and quotas.
 */
export async function parseAndValidateStagingRecoveryBundle(
  rawJson: string,
  options?: {
    readonly allowSyntheticQualificationSources?: boolean;
  },
): Promise<
  StagingStoreResult<
    StagingCollectionExportEnvelopeV1 & {
      readonly envelopeIntegrityVerifiedOnly: true;
      readonly syntheticSourceNames: readonly string[];
    }
  >
> {
  const rawBytes = new TextEncoder().encode(rawJson).byteLength;
  if (rawBytes > STAGING_LIMITS.maxAggregateSerializedBytes + 1024 * 1024) {
    return {
      ok: false,
      errorCode: 'QUOTA_EXCEEDED',
      errorMessage: 'Staging recovery file exceeds maximum allowed structured bundle size.',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging recovery file is not valid JSON.',
    };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: 'Staging recovery envelope must be a JSON object.',
    };
  }
  const forbidden = findForbiddenStagingKeyRecursive(parsed);
  if (forbidden) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage: `Staging recovery file contains forbidden field "${forbidden}" and was rejected.`,
    };
  }
  const obj = parsed as Record<string, unknown>;
  if (
    obj.formatVersion !== STAGING_EXPORT_FORMAT_VERSION ||
    obj.schemaVersion !== STAGING_SCHEMA_VERSION ||
    !isValidUtcIsoTimestamp(obj.exportedAtIso) ||
    !isSha256Hex(obj.digest) ||
    !Array.isArray(obj.collections)
  ) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage:
        'File is not a valid TermForge Staging Collections export (termforge-staging-export-v1). Canonical Lexicon backups cannot be restored here.',
    };
  }

  const expectedDigest = await digest({
    formatVersion: obj.formatVersion,
    schemaVersion: obj.schemaVersion,
    exportedAtIso: obj.exportedAtIso,
    collections: obj.collections,
  });

  if (expectedDigest !== obj.digest) {
    return {
      ok: false,
      errorCode: 'VALIDATION_ERROR',
      errorMessage:
        'Staging recovery file integrity check failed (SHA-256 digest mismatch — file may be corrupted or tampered).',
    };
  }

  const trustedSyntheticSet = getTrustedSyntheticRawSha256Set();
  const allowCustomSynthetic =
    Boolean(options?.allowSyntheticQualificationSources) || GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED;
  const validatedCols: StagingCollectionRecord[] = [];
  const seenCollectionIds = new Set<string>();
  const syntheticSourceNames: string[] = [];

  for (const col of obj.collections) {
    const verifiedCol = await verifyCollectionIntegrityAsync(col);
    if (!verifiedCol.ok) return verifiedCol;
    const c = verifiedCol.data;
    if (seenCollectionIds.has(c.collectionId)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Staging recovery bundle contains duplicate collectionId "${c.collectionId}".`,
      };
    }
    seenCollectionIds.add(c.collectionId);

    // Fail-closed source trust check: JSON SHA-256 proves post-export integrity ONLY,
    // never real-data authorization while Gate G4 is NOT READY.
    for (const src of c.sources) {
      syntheticSourceNames.push(src.sourceName);
      if (src.intakeMode === 'sha256-allowlisted-fixture') {
        const matchedFixture = src.approvedFixtureId
          ? APPROVED_FIXTURES_BY_ID.get(src.approvedFixtureId)
          : undefined;
        if (!matchedFixture || matchedFixture.rawByteSha256 !== src.rawByteSha256) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: `Staging recovery rejected: source "${src.sourceName}" claims an allowlisted fixture whose SHA-256 or fixture ID is not in the approved WP03 allowlist.`,
          };
        }
      } else if (!allowCustomSynthetic && !trustedSyntheticSet.has(src.rawByteSha256)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Staging recovery rejected: source "${src.sourceName}" (${src.rawByteSha256.slice(0, 12)}…) is not an approved synthetic fixture or verified qualification dataset while GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED is false.`,
        };
      }
    }

    validatedCols.push(c);
  }

  const quotaCheck = verifyAggregateStagingQuotas(validatedCols);
  if (!quotaCheck.ok) return quotaCheck;

  return {
    ok: true,
    data: {
      formatVersion: STAGING_EXPORT_FORMAT_VERSION,
      schemaVersion: STAGING_SCHEMA_VERSION,
      exportedAtIso: obj.exportedAtIso,
      collections: validatedCols,
      digest: obj.digest,
      envelopeIntegrityVerifiedOnly: true,
      syntheticSourceNames,
    },
  };
}

// --- Dexie Database Definition (`termforge-staging-v1`) ---

interface StoredCollectionHeaderRow {
  readonly collectionId: string;
  readonly name: string;
  readonly description: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly contentDigest: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
  readonly sources: readonly StagingSourceReceipt[];
  readonly promotionReceipts?: readonly StagingPromotionBatchReceipt[];
  readonly pendingPromotionManifest?: StagingPendingPromotionManifest;
  readonly rowCount: number;
}

interface StoredStagedRowRecord {
  readonly storageRowKey: string; // `${collectionId}::${rowId}`
  readonly collectionId: string;
  readonly sourceId: string;
  readonly rowNumber: number;
  readonly row: StagedCollectionRow;
}

class TermForgeStagingDexie extends Dexie {
  meta!: Table<StagingStoreMeta, string>;
  collections!: Table<StoredCollectionHeaderRow, string>;
  rows!: Table<StoredStagedRowRecord, string>;

  constructor(dbName: string = STAGING_DB_NAME) {
    super(dbName);
    this.version(STAGING_SCHEMA_VERSION).stores({
      meta: 'key',
      collections: 'collectionId, updatedAtIso',
      rows: 'storageRowKey, collectionId, sourceId, rowNumber',
    });
  }
}

function defaultMeta(nowIso?: string): StagingStoreMeta {
  return {
    key: 'staging-store-meta',
    schemaVersion: STAGING_SCHEMA_VERSION,
    persistenceMode: 'ram-only',
    storeEpoch: 0,
    updatedAtIso: nowIso ?? new Date().toISOString(),
  };
}

export class DexieStagingCollectionsStore implements StagingCollectionsStorePort {
  private readonly db: TermForgeStagingDexie;
  private readonly lockKey: string;
  private readonly tabId: string;
  private channel: BroadcastChannel | null = null;
  private readonly listeners = new Set<StagingStoreSyncListener>();

  constructor(dbName: string = STAGING_DB_NAME) {
    this.db = new TermForgeStagingDexie(dbName);
    this.lockKey = buildStagingGlobalLockKey(dbName);
    this.tabId =
      typeof globalThis.crypto?.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `tab-${Math.random().toString(36).slice(2, 10)}`;

    if (typeof globalThis.BroadcastChannel === 'function') {
      try {
        this.channel = new BroadcastChannel(STAGING_SYNC_CHANNEL);
        this.channel.onmessage = (ev: MessageEvent) => {
          const data = ev.data as StagingStoreSyncEvent | undefined;
          if (!data || data.senderTabId === this.tabId) return;
          for (const listener of this.listeners) {
            listener(data);
          }
        };
      } catch {
        this.channel = null;
      }
    }
  }

  public async withCoordinationLock<T>(fn: () => Promise<T>): Promise<T> {
    return await withStagingCoordinationLock(this.lockKey, fn);
  }

  private async runUnderLock<T>(
    coordinationLockHeld: boolean | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (coordinationLockHeld) return await fn();
    return await withStagingCoordinationLock(this.lockKey, fn);
  }

  private emitSync(event: StagingStoreSyncPayload): void {
    const full = {
      ...event,
      senderTabId: this.tabId,
      emittedAtIso: new Date().toISOString(),
    } as StagingStoreSyncEvent;
    try {
      this.channel?.postMessage(full);
    } catch {
      // Ignore broadcast channel delivery failure
    }
  }

  subscribe(listener: StagingStoreSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async ensureMetaInTx(): Promise<StagingStoreMeta> {
    const existing = await this.db.meta.get('staging-store-meta');
    if (
      existing &&
      existing.schemaVersion === STAGING_SCHEMA_VERSION &&
      VALID_MODES.has(existing.persistenceMode) &&
      typeof existing.storeEpoch === 'number' &&
      Number.isInteger(existing.storeEpoch) &&
      existing.storeEpoch >= 0
    ) {
      return existing;
    }
    return defaultMeta();
  }

  async readAll(): Promise<StagingStoreResult<StagingStoreReadSnapshot>> {
    try {
      let discardedCorruptedCount = 0;
      const { meta, rawHeaders, rawRowRecords } = await this.db.transaction(
        'r',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async () => {
          const metaRow = await this.db.meta.get('staging-store-meta');
          const resolvedMeta: StagingStoreMeta =
            metaRow &&
            metaRow.schemaVersion === STAGING_SCHEMA_VERSION &&
            VALID_MODES.has(metaRow.persistenceMode) &&
            typeof metaRow.storeEpoch === 'number' &&
            Number.isInteger(metaRow.storeEpoch) &&
            metaRow.storeEpoch >= 0
              ? metaRow
              : defaultMeta();

          if (resolvedMeta.persistenceMode === 'ram-only') {
            return {
              meta: resolvedMeta,
              rawHeaders: [] as StoredCollectionHeaderRow[],
              rawRowRecords: [] as StoredStagedRowRecord[],
            };
          }

          const headers = await this.db.collections.toArray();
          const rowRecords = await this.db.rows.toArray();
          return {
            meta: resolvedMeta,
            rawHeaders: headers,
            rawRowRecords: rowRecords,
          };
        },
      );

      if (meta.persistenceMode === 'ram-only') {
        return {
          ok: true,
          data: {
            meta,
            collections: [],
            discardedCorruptedCount: 0,
            usage: { retainedCollectionCount: 0, retainedRowCount: 0, serializedByteLength: 0 },
          },
        };
      }

      const headerIds = new Set<string>();
      for (const h of rawHeaders) {
        if (h && typeof h === 'object' && isNonEmptyString(h.collectionId, 160)) {
          headerIds.add(h.collectionId);
        }
      }

      const rowsByCollection = new Map<string, StagedCollectionRow[]>();
      const corruptedRowSnapshots = new Map<
        string,
        { readonly collectionId: string | null; readonly rowId: string | null }
      >();

      for (const rec of rawRowRecords) {
        if (
          !rec ||
          typeof rec !== 'object' ||
          typeof rec.storageRowKey !== 'string' ||
          typeof rec.collectionId !== 'string' ||
          findForbiddenStagingKeyRecursive(rec) !== null ||
          !headerIds.has(rec.collectionId)
        ) {
          discardedCorruptedCount += 1;
          if (rec && typeof rec.storageRowKey === 'string') {
            corruptedRowSnapshots.set(rec.storageRowKey, {
              collectionId: typeof rec.collectionId === 'string' ? rec.collectionId : null,
              rowId:
                rec.row && typeof rec.row === 'object' && typeof rec.row.rowId === 'string'
                  ? rec.row.rowId
                  : null,
            });
          }
          continue;
        }
        const validated = validateAndBuildAllowlistedRow(rec.row, rec.collectionId);
        if (
          !validated.ok ||
          rec.storageRowKey !== `${rec.collectionId}::${validated.data.rowId}` ||
          rec.sourceId !== validated.data.sourceId ||
          rec.rowNumber !== validated.data.rowNumber
        ) {
          discardedCorruptedCount += 1;
          corruptedRowSnapshots.set(rec.storageRowKey, {
            collectionId: rec.collectionId,
            rowId: validated.ok ? validated.data.rowId : null,
          });
          continue;
        }
        const list = rowsByCollection.get(rec.collectionId) ?? [];
        list.push(validated.data);
        rowsByCollection.set(rec.collectionId, list);
      }

      const validCollections: StagingCollectionRecord[] = [];
      const corruptedHeaderSnapshots = new Map<
        string,
        { readonly collectionRevision: unknown; readonly contentDigest: unknown }
      >();

      for (const header of rawHeaders) {
        if (!header || typeof header !== 'object' || findForbiddenStagingKeyRecursive(header) !== null) {
          discardedCorruptedCount += 1;
          if (header && isNonEmptyString(header.collectionId, 160)) {
            corruptedHeaderSnapshots.set(header.collectionId, {
              collectionRevision: header.collectionRevision,
              contentDigest: header.contentDigest,
            });
          }
          continue;
        }
        const colRows = (rowsByCollection.get(header.collectionId) ?? []).sort((a, b) => {
          if (a.sourceId !== b.sourceId) return a.sourceId < b.sourceId ? -1 : 1;
          return a.rowNumber - b.rowNumber;
        });
        if (
          typeof header.rowCount !== 'number' ||
          !Number.isInteger(header.rowCount) ||
          header.rowCount !== colRows.length
        ) {
          discardedCorruptedCount += 1;
          corruptedHeaderSnapshots.set(header.collectionId, {
            collectionRevision: header.collectionRevision,
            contentDigest: header.contentDigest,
          });
          continue;
        }
        const assembled = await verifyCollectionIntegrityAsync({
          collectionId: header.collectionId,
          name: header.name,
          description: header.description,
          collectionGeneration: header.collectionGeneration,
          collectionRevision: header.collectionRevision,
          contentDigest: header.contentDigest,
          createdAtIso: header.createdAtIso,
          updatedAtIso: header.updatedAtIso,
          sources: header.sources,
          ...(header.promotionReceipts ? { promotionReceipts: header.promotionReceipts } : {}),
          ...(header.pendingPromotionManifest
            ? { pendingPromotionManifest: header.pendingPromotionManifest }
            : {}),
          rows: colRows,
        });
        if (!assembled.ok) {
          discardedCorruptedCount += 1;
          corruptedHeaderSnapshots.set(header.collectionId, {
            collectionRevision: header.collectionRevision,
            contentDigest: header.contentDigest,
          });
          continue;
        }
        validCollections.push(assembled.data);
      }

      // Epoch- and revision-guarded fail-closed corruption purge (never deletes concurrent valid writes)
      if (corruptedRowSnapshots.size > 0 || corruptedHeaderSnapshots.size > 0) {
        await this.db.transaction(
          'rw',
          this.db.meta,
          this.db.collections,
          this.db.rows,
          async () => {
            const currentMeta = await this.ensureMetaInTx();
            if (
              currentMeta.storeEpoch !== meta.storeEpoch ||
              currentMeta.persistenceMode !== 'saved-local-collections'
            ) {
              return;
            }
            for (const [storageRowKey] of corruptedRowSnapshots.entries()) {
              const currentRow = await this.db.rows.get(storageRowKey);
              if (!currentRow) continue;
              const currentHeader =
                typeof currentRow.collectionId === 'string'
                  ? await this.db.collections.get(currentRow.collectionId)
                  : undefined;
              const isOrphan = !currentHeader;
              const rowValid = validateAndBuildAllowlistedRow(
                currentRow.row,
                currentRow.collectionId,
              );
              const keyMatches =
                rowValid.ok &&
                currentRow.storageRowKey === `${currentRow.collectionId}::${rowValid.data.rowId}` &&
                currentRow.sourceId === rowValid.data.sourceId &&
                currentRow.rowNumber === rowValid.data.rowNumber;
              if (
                isOrphan ||
                findForbiddenStagingKeyRecursive(currentRow) !== null ||
                !rowValid.ok ||
                !keyMatches
              ) {
                await this.db.rows.delete(storageRowKey);
              }
            }
            for (const [cid, snap] of corruptedHeaderSnapshots.entries()) {
              const currentHeader = await this.db.collections.get(cid);
              if (!currentHeader) continue;
              if (
                currentHeader.collectionRevision === snap.collectionRevision &&
                currentHeader.contentDigest === snap.contentDigest
              ) {
                await this.db.collections.delete(cid);
                await this.db.rows.where('collectionId').equals(cid).delete();
              }
            }
          },
        );
      }

      validCollections.sort((a, b) => (b.updatedAtIso < a.updatedAtIso ? -1 : 1));
      const usage = computeUsageStats(validCollections);

      return {
        ok: true,
        data: {
          meta,
          collections: validCollections,
          discardedCorruptedCount,
          usage,
        },
      };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error
            ? `Unable to read termforge-staging-v1: ${err.message}`
            : 'Unable to read termforge-staging-v1.',
      };
    }
  }

  async setPersistenceMode(params: {
    readonly mode: StagingPersistenceMode;
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<StagingStoreMeta>> {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
    if (!VALID_MODES.has(params.mode)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported staging persistence mode "${String(params.mode)}".`,
      };
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<StagingStoreResult<StagingStoreMeta>> => {
          const current = await this.ensureMetaInTx();
          if (
            params.expectedStoreEpoch !== undefined &&
            current.storeEpoch !== params.expectedStoreEpoch
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${current.storeEpoch}). Reload latest staging state before switching persistence mode.`,
            };
          }
          if (
            params.expectedPersistenceMode !== undefined &&
            current.persistenceMode !== params.expectedPersistenceMode
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging persistence mode changed concurrently (expected ${params.expectedPersistenceMode}, current ${current.persistenceMode}).`,
            };
          }
          const updated: StagingStoreMeta = {
            key: 'staging-store-meta',
            schemaVersion: STAGING_SCHEMA_VERSION,
            persistenceMode: params.mode,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          if (params.mode === 'ram-only') {
            await this.db.collections.clear();
            await this.db.rows.clear();
          }
          await this.db.meta.put(updated);
          return { ok: true, data: updated };
        },
      );
      if (outcome.ok) {
        this.emitSync({
          kind: 'mode-changed',
          persistenceMode: outcome.data.persistenceMode,
          storeEpoch: outcome.data.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to update staging persistence mode.',
      };
    }
    });
  }

  async enableSavedModeWithCollections(params: {
    readonly collections: readonly StagingCollectionRecord[];
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly meta: StagingStoreMeta;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const raw of params.collections) {
      const v = await verifyCollectionIntegrityAsync(raw);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be persisted.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }

    const quotaCheck = verifyAggregateStagingQuotas(validated);
    if (!quotaCheck.ok) return quotaCheck;

    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<
          StagingStoreResult<{
            readonly meta: StagingStoreMeta;
            readonly usage: StagingStoreUsageStats;
          }>
        > => {
          const current = await this.ensureMetaInTx();
          if (
            params.expectedStoreEpoch !== undefined &&
            current.storeEpoch !== params.expectedStoreEpoch
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${current.storeEpoch}). Reload latest staging state before enabling saved mode.`,
            };
          }
          if (
            params.expectedPersistenceMode !== undefined &&
            current.persistenceMode !== params.expectedPersistenceMode
          ) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging persistence mode changed concurrently (expected ${params.expectedPersistenceMode}, current ${current.persistenceMode}).`,
            };
          }
          await this.db.collections.clear();
          await this.db.rows.clear();

          for (const col of validated) {
            await this.db.collections.put({
              collectionId: col.collectionId,
              name: col.name,
              description: col.description,
              collectionGeneration: col.collectionGeneration,
              collectionRevision: col.collectionRevision,
              contentDigest: col.contentDigest,
              createdAtIso: col.createdAtIso,
              updatedAtIso: col.updatedAtIso,
              sources: col.sources,
              ...(col.promotionReceipts ? { promotionReceipts: col.promotionReceipts } : {}),
              ...(col.pendingPromotionManifest
                ? { pendingPromotionManifest: col.pendingPromotionManifest }
                : {}),
              rowCount: col.rows.length,
            });
            if (col.rows.length > 0) {
              await this.db.rows.bulkPut(
                col.rows.map((r) => ({
                  storageRowKey: `${col.collectionId}::${r.rowId}`,
                  collectionId: col.collectionId,
                  sourceId: r.sourceId,
                  rowNumber: r.rowNumber,
                  row: r,
                })),
              );
            }
          }

          const updated: StagingStoreMeta = {
            key: 'staging-store-meta',
            schemaVersion: STAGING_SCHEMA_VERSION,
            persistenceMode: 'saved-local-collections',
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await this.db.meta.put(updated);
          return { ok: true, data: { meta: updated, usage: quotaCheck.data } };
        },
      );
      if (outcome.ok) {
        this.emitSync({
          kind: 'mode-changed',
          persistenceMode: outcome.data.meta.persistenceMode,
          storeEpoch: outcome.data.meta.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Unable to atomically persist local saved staging collections.',
      };
    }
    });
  }

  async saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly expectedCollectionGeneration?: string;
    readonly writeMode?: StagingSaveWriteMode;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
    const validated = await verifyCollectionIntegrityAsync(params.collection);
    if (!validated.ok) return validated;
    const col = validated.data;

    const resolvedWriteMode: StagingSaveWriteMode =
      params.writeMode ??
      (params.expectedCollectionRevision === null ? 'create-only' : 'update-existing');

    if (resolvedWriteMode === 'update-existing' && params.expectedCollectionRevision === null) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Updating an existing staging collection requires expectedCollectionRevision.',
      };
    }

    const nowIso = params.nowIso ?? new Date().toISOString();

    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<
          StagingStoreResult<{
            readonly storeEpoch: number;
            readonly collectionRevision: number;
            readonly usage: StagingStoreUsageStats;
          }>
        > => {
          const meta = await this.ensureMetaInTx();
          if (meta.persistenceMode !== 'saved-local-collections') {
            return {
              ok: false,
              errorCode: 'VALIDATION_ERROR',
              errorMessage:
                'Staging store is in RAM-only mode. Opt in to local saved collections before persisting.',
            };
          }
          if (meta.storeEpoch !== params.expectedStoreEpoch) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${meta.storeEpoch}). Reload latest staging state before saving.`,
            };
          }

          const existingHeader = await this.db.collections.get(col.collectionId);
          if (resolvedWriteMode === 'create-only') {
            if (existingHeader) {
              return {
                ok: false,
                errorCode: 'REVISION_CONFLICT',
                errorMessage: `Collection "${col.name}" (${col.collectionId}) already exists (rev ${existingHeader.collectionRevision}); create-only write cannot overwrite an existing collection.`,
              };
            }
          } else {
            if (!existingHeader) {
              return {
                ok: false,
                errorCode: 'NOT_FOUND',
                errorMessage: `Collection "${col.name}" (${col.collectionId}) no longer exists in storage (it was deleted concurrently) and cannot be resurrected.`,
              };
            }
            const expectedGen = params.expectedCollectionGeneration ?? col.collectionGeneration;
            if (existingHeader.collectionGeneration !== expectedGen) {
              return {
                ok: false,
                errorCode: 'REVISION_CONFLICT',
                errorMessage: `Collection "${col.name}" generation mismatch (expected ${expectedGen}, stored ${existingHeader.collectionGeneration}).`,
              };
            }
            if (existingHeader.collectionRevision !== params.expectedCollectionRevision) {
              return {
                ok: false,
                errorCode: 'REVISION_CONFLICT',
                errorMessage: `Collection "${col.name}" was modified concurrently (expected rev ${params.expectedCollectionRevision}, stored rev ${existingHeader.collectionRevision}).`,
              };
            }
          }

          // Compute exact aggregate quota BEFORE writing (never evict)
          const existingHeaders = await this.db.collections.toArray();
          const existingRows = await this.db.rows.toArray();
          const otherCollections: StagingCollectionRecord[] = [];
          for (const h of existingHeaders) {
            if (h.collectionId === col.collectionId) continue;
            const hRows = existingRows
              .filter((r) => r.collectionId === h.collectionId)
              .map((r) => r.row);
            otherCollections.push({
              collectionId: h.collectionId,
              name: h.name,
              description: h.description,
              collectionGeneration: h.collectionGeneration,
              collectionRevision: h.collectionRevision,
              contentDigest: h.contentDigest,
              createdAtIso: h.createdAtIso,
              updatedAtIso: h.updatedAtIso,
              sources: h.sources,
              ...(h.promotionReceipts ? { promotionReceipts: h.promotionReceipts } : {}),
              ...(h.pendingPromotionManifest
                ? { pendingPromotionManifest: h.pendingPromotionManifest }
                : {}),
              rows: hRows,
            });
          }

          const quotaCheck = verifyAggregateStagingQuotas([...otherCollections, col]);
          if (!quotaCheck.ok) return quotaCheck;

          const nextEpoch = meta.storeEpoch + 1;
          await this.db.rows.where('collectionId').equals(col.collectionId).delete();

          const headerToStore: StoredCollectionHeaderRow = {
            collectionId: col.collectionId,
            name: col.name,
            description: col.description,
            collectionGeneration: col.collectionGeneration,
            collectionRevision: col.collectionRevision,
            contentDigest: col.contentDigest,
            createdAtIso: col.createdAtIso,
            updatedAtIso: nowIso,
            sources: col.sources,
            ...(col.promotionReceipts ? { promotionReceipts: col.promotionReceipts } : {}),
            ...(col.pendingPromotionManifest
              ? { pendingPromotionManifest: col.pendingPromotionManifest }
              : {}),
            rowCount: col.rows.length,
          };
          await this.db.collections.put(headerToStore);

          if (col.rows.length > 0) {
            const storedRows: StoredStagedRowRecord[] = col.rows.map((r) => ({
              storageRowKey: `${col.collectionId}::${r.rowId}`,
              collectionId: col.collectionId,
              sourceId: r.sourceId,
              rowNumber: r.rowNumber,
              row: r,
            }));
            await this.db.rows.bulkPut(storedRows);
          }

          await this.db.meta.put({
            ...meta,
            storeEpoch: nextEpoch,
            updatedAtIso: nowIso,
          });

          return {
            ok: true,
            data: {
              storeEpoch: nextEpoch,
              collectionRevision: col.collectionRevision,
              usage: quotaCheck.data,
            },
          };
        },
      );

      if (outcome.ok) {
        this.emitSync({
          kind: 'collection-saved',
          collectionId: col.collectionId,
          collectionRevision: col.collectionRevision,
          storeEpoch: outcome.data.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to save staging collection to IndexedDB.',
      };
    }
    });
  }

  async deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>> {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      const outcome = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async (): Promise<
          StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>
        > => {
          const meta = await this.ensureMetaInTx();
          if (meta.storeEpoch !== params.expectedStoreEpoch) {
            return {
              ok: false,
              errorCode: 'EPOCH_CONFLICT',
              errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${meta.storeEpoch}).`,
            };
          }
          const existing = await this.db.collections.get(params.collectionId);
          await this.db.collections.delete(params.collectionId);
          await this.db.rows.where('collectionId').equals(params.collectionId).delete();
          const nextEpoch = meta.storeEpoch + 1;
          await this.db.meta.put({
            ...meta,
            storeEpoch: nextEpoch,
            updatedAtIso: nowIso,
          });
          return {
            ok: true,
            data: { storeEpoch: nextEpoch, deleted: Boolean(existing) },
          };
        },
      );
      if (outcome.ok) {
        this.emitSync({
          kind: 'collection-deleted',
          collectionId: params.collectionId,
          storeEpoch: outcome.data.storeEpoch,
        });
      }
      return outcome;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage:
          err instanceof Error ? err.message : 'Unable to delete staging collection.',
      };
    }
    });
  }

  async clearAll(
    nowIso?: string,
    options?: { readonly coordinationLockHeld?: boolean },
  ): Promise<StagingStoreResult<StagingStoreMeta>> {
    return await this.runUnderLock(options?.coordinationLockHeld, async () => {
    const ts = nowIso ?? new Date().toISOString();
    try {
      const nextMeta = await this.db.transaction(
        'rw',
        this.db.meta,
        this.db.collections,
        this.db.rows,
        async () => {
          const meta = await this.ensureMetaInTx();
          await this.db.collections.clear();
          await this.db.rows.clear();
          const updated: StagingStoreMeta = {
            ...meta,
            storeEpoch: meta.storeEpoch + 1,
            updatedAtIso: ts,
          };
          await this.db.meta.put(updated);
          return updated;
        },
      );
      this.emitSync({
        kind: 'cleared-all',
        storeEpoch: nextMeta.storeEpoch,
      });
      return { ok: true, data: nextMeta };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNAVAILABLE',
        errorMessage: err instanceof Error ? err.message : 'Unable to clear staging store.',
      };
    }
    });
  }

  async restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    if (params.mode !== 'merge-by-id' && params.mode !== 'replace-all') {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported recovery mode "${String(params.mode)}".`,
      };
    }
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const c of params.collections) {
      const v = await verifyCollectionIntegrityAsync(c);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be restored.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      const nowIso = params.nowIso ?? new Date().toISOString();
      try {
        const outcome = await this.db.transaction(
          'rw',
          this.db.meta,
          this.db.collections,
          this.db.rows,
          async (): Promise<
            StagingStoreResult<{
              readonly storeEpoch: number;
              readonly restoredCount: number;
              readonly usage: StagingStoreUsageStats;
            }>
          > => {
            const meta = await this.ensureMetaInTx();
            if (meta.persistenceMode !== 'saved-local-collections') {
              return {
                ok: false,
                errorCode: 'VALIDATION_ERROR',
                errorMessage: 'Enable local saved collections before restoring into IndexedDB.',
              };
            }
            if (meta.storeEpoch !== params.expectedStoreEpoch) {
              return {
                ok: false,
                errorCode: 'EPOCH_CONFLICT',
                errorMessage: `Staging store changed in another tab (expected epoch ${params.expectedStoreEpoch}, current ${meta.storeEpoch}).`,
              };
            }

            let finalSet: StagingCollectionRecord[];
            if (params.mode === 'replace-all') {
              finalSet = validated;
            } else {
              const existingHeaders = await this.db.collections.toArray();
              const existingRows = await this.db.rows.toArray();
              const incomingIds = new Set(validated.map((c) => c.collectionId));
              const kept: StagingCollectionRecord[] = [];
              for (const h of existingHeaders) {
                if (incomingIds.has(h.collectionId)) continue;
                kept.push({
                  collectionId: h.collectionId,
                  name: h.name,
                  description: h.description,
                  collectionGeneration: h.collectionGeneration,
                  collectionRevision: h.collectionRevision,
                  contentDigest: h.contentDigest,
                  createdAtIso: h.createdAtIso,
                  updatedAtIso: h.updatedAtIso,
                  sources: h.sources,
                  ...(h.promotionReceipts ? { promotionReceipts: h.promotionReceipts } : {}),
                  ...(h.pendingPromotionManifest
                    ? { pendingPromotionManifest: h.pendingPromotionManifest }
                    : {}),
                  rows: existingRows.filter((r) => r.collectionId === h.collectionId).map((r) => r.row),
                });
              }
              finalSet = [...kept, ...validated];
            }

            const quotaCheck = verifyAggregateStagingQuotas(finalSet);
            if (!quotaCheck.ok) return quotaCheck;

            if (params.mode === 'replace-all') {
              await this.db.collections.clear();
              await this.db.rows.clear();
            }

            for (const col of validated) {
              await this.db.rows.where('collectionId').equals(col.collectionId).delete();
              await this.db.collections.put({
                collectionId: col.collectionId,
                name: col.name,
                description: col.description,
                collectionGeneration: col.collectionGeneration,
                collectionRevision: col.collectionRevision,
                contentDigest: col.contentDigest,
                createdAtIso: col.createdAtIso,
                updatedAtIso: nowIso,
                sources: col.sources,
                ...(col.promotionReceipts ? { promotionReceipts: col.promotionReceipts } : {}),
                ...(col.pendingPromotionManifest
                  ? { pendingPromotionManifest: col.pendingPromotionManifest }
                  : {}),
                rowCount: col.rows.length,
              });
              if (col.rows.length > 0) {
                await this.db.rows.bulkPut(
                  col.rows.map((r) => ({
                    storageRowKey: `${col.collectionId}::${r.rowId}`,
                    collectionId: col.collectionId,
                    sourceId: r.sourceId,
                    rowNumber: r.rowNumber,
                    row: r,
                  })),
                );
              }
            }

            const nextEpoch = meta.storeEpoch + 1;
            await this.db.meta.put({
              ...meta,
              storeEpoch: nextEpoch,
              updatedAtIso: nowIso,
            });
            return {
              ok: true,
              data: {
                storeEpoch: nextEpoch,
                restoredCount: validated.length,
                usage: quotaCheck.data,
              },
            };
          },
        );
        if (outcome.ok) {
          this.emitSync({
            kind: 'restored',
            storeEpoch: outcome.data.storeEpoch,
          });
        }
        return outcome;
      } catch (err) {
        return {
          ok: false,
          errorCode: 'STORAGE_UNAVAILABLE',
          errorMessage:
            err instanceof Error ? err.message : 'Unable to restore staging collections.',
        };
      }
    });
  }
}

/**
 * Deterministic in-memory adapter for unit tests (mirrors DexieStagingCollectionsStore semantics,
 * including epoch CAS, revision/generation CAS, create-only vs update-existing, non-truncation,
 * quota rejection, async contentDigest verification, corruption purge, and sync).
 */
export class InMemoryStagingCollectionsStore implements StagingCollectionsStorePort {
  private meta: StagingStoreMeta = defaultMeta();
  private readonly storedCollections = new Map<string, unknown>();
  private readonly listeners = new Set<StagingStoreSyncListener>();

  subscribe(listener: StagingStoreSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcast(event: StagingStoreSyncPayload): void {
    const full = {
      ...event,
      senderTabId: 'in-memory-tab',
      emittedAtIso: new Date().toISOString(),
    } as StagingStoreSyncEvent;
    for (const l of this.listeners) l(full);
  }

  /** Test-only helper to inject a corrupted/tampered collection record directly into storage. */
  injectCorruptedCollectionForTest(collectionId: string, rawCorrupted: unknown): void {
    this.storedCollections.set(collectionId, rawCorrupted);
  }

  async readAll(): Promise<StagingStoreResult<StagingStoreReadSnapshot>> {
    if (this.meta.persistenceMode === 'ram-only') {
      return {
        ok: true,
        data: {
          meta: this.meta,
          collections: [],
          discardedCorruptedCount: 0,
          usage: { retainedCollectionCount: 0, retainedRowCount: 0, serializedByteLength: 0 },
        },
      };
    }

    let discardedCorruptedCount = 0;
    const validCollections: StagingCollectionRecord[] = [];
    const corruptedKeys: string[] = [];

    for (const [key, raw] of this.storedCollections.entries()) {
      const v = await verifyCollectionIntegrityAsync(raw);
      if (!v.ok || v.data.collectionId !== key) {
        discardedCorruptedCount += 1;
        corruptedKeys.push(key);
      } else {
        validCollections.push(v.data);
      }
    }
    for (const k of corruptedKeys) {
      this.storedCollections.delete(k);
    }

    validCollections.sort((a, b) => (b.updatedAtIso < a.updatedAtIso ? -1 : 1));
    return {
      ok: true,
      data: {
        meta: this.meta,
        collections: validCollections,
        discardedCorruptedCount,
        usage: computeUsageStats(validCollections),
      },
    };
  }

  async setPersistenceMode(params: {
    readonly mode: StagingPersistenceMode;
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<StagingStoreMeta>> {
    if (!VALID_MODES.has(params.mode)) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported mode "${String(params.mode)}".`,
      };
    }
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      if (
        params.expectedStoreEpoch !== undefined &&
        this.meta.storeEpoch !== params.expectedStoreEpoch
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
        };
      }
      if (
        params.expectedPersistenceMode !== undefined &&
        this.meta.persistenceMode !== params.expectedPersistenceMode
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected persistence mode ${params.expectedPersistenceMode}, found ${this.meta.persistenceMode}.`,
        };
      }
      if (params.mode === 'ram-only') {
        this.storedCollections.clear();
      }
      this.meta = {
        key: 'staging-store-meta',
        schemaVersion: STAGING_SCHEMA_VERSION,
        persistenceMode: params.mode,
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: params.nowIso ?? new Date().toISOString(),
      };
      this.broadcast({
        kind: 'mode-changed',
        persistenceMode: this.meta.persistenceMode,
        storeEpoch: this.meta.storeEpoch,
      });
      return { ok: true, data: this.meta };
    });
  }

  private readonly lockKey = buildStagingGlobalLockKey(`in-memory-${Math.random().toString(36).slice(2, 10)}`);

  withCoordinationLock<T>(fn: () => Promise<T>): Promise<T> {
    return withStagingCoordinationLock(this.lockKey, fn);
  }

  private async runUnderLock<T>(
    coordinationLockHeld: boolean | undefined,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (coordinationLockHeld) return await fn();
    return await withStagingCoordinationLock(this.lockKey, fn);
  }

  async enableSavedModeWithCollections(params: {
    readonly collections: readonly StagingCollectionRecord[];
    readonly expectedStoreEpoch?: number;
    readonly expectedPersistenceMode?: StagingPersistenceMode;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly meta: StagingStoreMeta;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const raw of params.collections) {
      const v = await verifyCollectionIntegrityAsync(raw);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be persisted.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }

    const quota = verifyAggregateStagingQuotas(validated);
    if (!quota.ok) return quota;

    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      if (
        params.expectedStoreEpoch !== undefined &&
        this.meta.storeEpoch !== params.expectedStoreEpoch
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
        };
      }
      if (
        params.expectedPersistenceMode !== undefined &&
        this.meta.persistenceMode !== params.expectedPersistenceMode
      ) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected persistence mode ${params.expectedPersistenceMode}, found ${this.meta.persistenceMode}.`,
        };
      }

      this.storedCollections.clear();
      for (const col of validated) {
        this.storedCollections.set(col.collectionId, col);
      }
      this.meta = {
        key: 'staging-store-meta',
        schemaVersion: STAGING_SCHEMA_VERSION,
        persistenceMode: 'saved-local-collections',
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: params.nowIso ?? new Date().toISOString(),
      };
      this.broadcast({
        kind: 'mode-changed',
        persistenceMode: this.meta.persistenceMode,
        storeEpoch: this.meta.storeEpoch,
      });
      return { ok: true, data: { meta: this.meta, usage: quota.data } };
    });
  }

  async saveCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly expectedCollectionRevision: number | null;
    readonly expectedCollectionGeneration?: string;
    readonly writeMode?: StagingSaveWriteMode;
    readonly collection: StagingCollectionRecord;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly collectionRevision: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    const validated = await verifyCollectionIntegrityAsync(params.collection);
    if (!validated.ok) return validated;
    const col = validated.data;

    const resolvedWriteMode: StagingSaveWriteMode =
      params.writeMode ??
      (params.expectedCollectionRevision === null ? 'create-only' : 'update-existing');

    if (resolvedWriteMode === 'update-existing' && params.expectedCollectionRevision === null) {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: 'Updating an existing staging collection requires expectedCollectionRevision.',
      };
    }

    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      if (this.meta.persistenceMode !== 'saved-local-collections') {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'Staging store is in RAM-only mode.',
        };
      }
      if (this.meta.storeEpoch !== params.expectedStoreEpoch) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
        };
      }

      const existing = this.storedCollections.get(col.collectionId) as
        | StagingCollectionRecord
        | undefined;

      if (resolvedWriteMode === 'create-only') {
        if (existing) {
          return {
            ok: false,
            errorCode: 'REVISION_CONFLICT',
            errorMessage: `Collection "${col.name}" (${col.collectionId}) already exists (rev ${existing.collectionRevision}).`,
          };
        }
      } else {
        if (!existing) {
          return {
            ok: false,
            errorCode: 'NOT_FOUND',
            errorMessage: `Collection "${col.name}" (${col.collectionId}) no longer exists in storage and cannot be resurrected.`,
          };
        }
        const expectedGen = params.expectedCollectionGeneration ?? col.collectionGeneration;
        if (existing.collectionGeneration !== expectedGen) {
          return {
            ok: false,
            errorCode: 'REVISION_CONFLICT',
            errorMessage: `Collection "${col.name}" generation mismatch (expected ${expectedGen}, found ${existing.collectionGeneration}).`,
          };
        }
        if (existing.collectionRevision !== params.expectedCollectionRevision) {
          return {
            ok: false,
            errorCode: 'REVISION_CONFLICT',
            errorMessage: `Expected collection revision ${params.expectedCollectionRevision}, found ${existing.collectionRevision}.`,
          };
        }
      }

      const nextList: StagingCollectionRecord[] = [];
      for (const [k, raw] of this.storedCollections.entries()) {
        if (k === col.collectionId) continue;
        const v = validateAndBuildAllowlistedCollection(raw);
        if (v.ok) nextList.push(v.data);
      }
      nextList.push(col);
      const quota = verifyAggregateStagingQuotas(nextList);
      if (!quota.ok) return quota;

      const updatedCol: StagingCollectionRecord = {
        ...col,
        updatedAtIso: params.nowIso ?? col.updatedAtIso,
      };
      this.storedCollections.set(col.collectionId, updatedCol);
      this.meta = {
        ...this.meta,
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: params.nowIso ?? new Date().toISOString(),
      };
      this.broadcast({
        kind: 'collection-saved',
        collectionId: col.collectionId,
        collectionRevision: col.collectionRevision,
        storeEpoch: this.meta.storeEpoch,
      });
      return {
        ok: true,
        data: {
          storeEpoch: this.meta.storeEpoch,
          collectionRevision: col.collectionRevision,
          usage: quota.data,
        },
      };
    });
  }

  async deleteCollection(params: {
    readonly expectedStoreEpoch: number;
    readonly collectionId: string;
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<StagingStoreResult<{ readonly storeEpoch: number; readonly deleted: boolean }>> {
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      if (this.meta.storeEpoch !== params.expectedStoreEpoch) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
        };
      }
      const existed = this.storedCollections.delete(params.collectionId);
      this.meta = {
        ...this.meta,
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: params.nowIso ?? new Date().toISOString(),
      };
      this.broadcast({
        kind: 'collection-deleted',
        collectionId: params.collectionId,
        storeEpoch: this.meta.storeEpoch,
      });
      return { ok: true, data: { storeEpoch: this.meta.storeEpoch, deleted: existed } };
    });
  }

  async clearAll(
    nowIso?: string,
    options?: { readonly coordinationLockHeld?: boolean },
  ): Promise<StagingStoreResult<StagingStoreMeta>> {
    return await this.runUnderLock(options?.coordinationLockHeld, async () => {
      this.storedCollections.clear();
      this.meta = {
        ...this.meta,
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: nowIso ?? new Date().toISOString(),
      };
      this.broadcast({ kind: 'cleared-all', storeEpoch: this.meta.storeEpoch });
      return { ok: true, data: this.meta };
    });
  }

  async restoreCollections(params: {
    readonly expectedStoreEpoch: number;
    readonly collections: readonly StagingCollectionRecord[];
    readonly mode: 'merge-by-id' | 'replace-all';
    readonly nowIso?: string;
    readonly coordinationLockHeld?: boolean;
  }): Promise<
    StagingStoreResult<{
      readonly storeEpoch: number;
      readonly restoredCount: number;
      readonly usage: StagingStoreUsageStats;
    }>
  > {
    if (params.mode !== 'merge-by-id' && params.mode !== 'replace-all') {
      return {
        ok: false,
        errorCode: 'VALIDATION_ERROR',
        errorMessage: `Unsupported recovery mode "${String(params.mode)}".`,
      };
    }
    const validated: StagingCollectionRecord[] = [];
    const seenIds = new Set<string>();
    for (const c of params.collections) {
      const v = await verifyCollectionIntegrityAsync(c);
      if (!v.ok) return v;
      if (seenIds.has(v.data.collectionId)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Duplicate collectionId "${v.data.collectionId}" cannot be restored.`,
        };
      }
      seenIds.add(v.data.collectionId);
      validated.push(v.data);
    }
    return await this.runUnderLock(params.coordinationLockHeld, async () => {
      if (this.meta.persistenceMode !== 'saved-local-collections') {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: 'Staging store is in RAM-only mode.',
        };
      }
      if (this.meta.storeEpoch !== params.expectedStoreEpoch) {
        return {
          ok: false,
          errorCode: 'EPOCH_CONFLICT',
          errorMessage: `Expected store epoch ${params.expectedStoreEpoch}, found ${this.meta.storeEpoch}.`,
        };
      }
      let combined: StagingCollectionRecord[];
      if (params.mode === 'replace-all') {
        combined = validated;
      } else {
        const incomingIds = new Set(validated.map((c) => c.collectionId));
        const kept: StagingCollectionRecord[] = [];
        for (const [k, raw] of this.storedCollections.entries()) {
          if (incomingIds.has(k)) continue;
          const v = validateAndBuildAllowlistedCollection(raw);
          if (v.ok) kept.push(v.data);
        }
        combined = [...kept, ...validated];
      }
      const quota = verifyAggregateStagingQuotas(combined);
      if (!quota.ok) return quota;

      if (params.mode === 'replace-all') {
        this.storedCollections.clear();
      }
      for (const c of validated) {
        this.storedCollections.set(c.collectionId, c);
      }
      this.meta = {
        ...this.meta,
        storeEpoch: this.meta.storeEpoch + 1,
        updatedAtIso: params.nowIso ?? new Date().toISOString(),
      };
      this.broadcast({ kind: 'restored', storeEpoch: this.meta.storeEpoch });
      return {
        ok: true,
        data: {
          storeEpoch: this.meta.storeEpoch,
          restoredCount: validated.length,
          usage: quota.data,
        },
      };
    });
  }
}

let browserStagingStoreSingleton: DexieStagingCollectionsStore | null = null;

export function getBrowserStagingCollectionsStore(): DexieStagingCollectionsStore {
  if (!browserStagingStoreSingleton) {
    browserStagingStoreSingleton = new DexieStagingCollectionsStore(STAGING_DB_NAME);
  }
  return browserStagingStoreSingleton;
}
