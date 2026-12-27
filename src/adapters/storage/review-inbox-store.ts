import Dexie, { type Table } from 'dexie';
import {
  computeExpiryIso,
  formatPendingSavedEvaluationKey,
  formatReviewReceiptKey,
  REVIEW_INBOX_DB_NAME,
  REVIEW_INBOX_DEFAULT_TTL_DAYS,
  REVIEW_INBOX_MAX_PENDING_EVALUATIONS,
  REVIEW_INBOX_MAX_RECEIPT_ROWS,
  REVIEW_INBOX_SCHEMA_VERSION,
  REVIEW_INBOX_SYNC_CHANNEL,
  type PersistedPendingSavedReviewRow,
  type PersistedReviewCoverageReceipt,
  type ReviewInboxExportReceiptV1,
  type ReviewInboxPersistenceMode,
  type ReviewInboxReadSnapshot,
  type ReviewInboxStoreMeta,
  type ReviewInboxStoreSyncEvent,
} from '@/domain/review-inbox-persistence';
import type { SharedReviewTargetEvaluation } from '@/domain/shared-terminology-review';
import type { ReviewInboxStoreResult } from './review-inbox-store-result';
import {
  buildAllowlistedReceipt,
  isMetaValid,
  isPendingRowValid,
  isReceiptValid,
  sanitizeSavedEvaluationForOptInStorage,
  VALID_PERSISTENCE_MODES,
  validateAndBuildPersistedSavedEvaluation,
} from './review-inbox-validation';

export type { ReviewInboxStoreResult };
export {
  isMetaValid,
  isPendingRowValid,
  isReceiptValid,
  sanitizeSavedEvaluationForOptInStorage,
  validateAndBuildPersistedSavedEvaluation,
};

export type ReviewInboxStoreSyncListener = (event: ReviewInboxStoreSyncEvent) => void;

export interface ReviewInboxStorePort {
  read(params: {
    readonly activeLibraryGeneration: string;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxReadSnapshot>>;
  setPersistenceMode(params: {
    readonly mode: ReviewInboxPersistenceMode;
    readonly ttlDays?: number;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  writeReceiptsAndProposals(params: {
    readonly expectedEpoch: number;
    readonly receipts: readonly PersistedReviewCoverageReceipt[];
    readonly pendingSavedEvaluations?: readonly SharedReviewTargetEvaluation[];
    readonly nowIso?: string;
  }): Promise<
    ReviewInboxStoreResult<{
      readonly writtenReceipts: number;
      readonly writtenPendingEvaluations: number;
      readonly storeEpoch: number;
    }>
  >;
  clearPendingProposals(nowIso?: string): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  clearCoverageReceipts(nowIso?: string): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  clearAll(nowIso?: string): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>>;
  purgeWrongGeneration(
    activeLibraryGeneration: string,
    nowIso?: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>>;
  purgeGeneration(
    staleLibraryGeneration: string,
    nowIso?: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>>;
  subscribe?(listener: ReviewInboxStoreSyncListener): () => void;
}


function createDefaultMeta(nowIso: string): ReviewInboxStoreMeta {
  return {
    key: 'review-inbox-meta',
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    persistenceMode: 'ram-only',
    storeEpoch: 0,
    ttlDays: REVIEW_INBOX_DEFAULT_TTL_DAYS,
    updatedAtIso: nowIso,
  };
}


function isExpired(expiresAtIso: string, nowMs: number): boolean {
  const expMs = Date.parse(expiresAtIso);
  return !Number.isFinite(expMs) || expMs <= nowMs;
}

/**
 * Pure in-memory implementation of `ReviewInboxStorePort` (ideal for deterministic tests
 * including reload & multi-tab simulation by sharing one store instance across tabs).
 */

export class InMemoryReviewInboxStore implements ReviewInboxStorePort {
  private meta: ReviewInboxStoreMeta;
  private receipts = new Map<string, PersistedReviewCoverageReceipt>();
  private pending = new Map<string, PersistedPendingSavedReviewRow>();
  private listeners = new Set<ReviewInboxStoreSyncListener>();
  private readonly senderId = `mem-${Math.random().toString(36).slice(2, 10)}`;

  constructor(initialNowIso = new Date().toISOString()) {
    this.meta = createDefaultMeta(initialNowIso);
  }

  public getRawRowCounts(): { readonly receipts: number; readonly pending: number } {
    return {
      receipts: this.receipts.size,
      pending: this.pending.size,
    };
  }

  /** Test helper to inject a raw corrupted row directly into the store for read-validation tests. */
  public injectCorruptedRowForTest(
    table: 'receipts' | 'pending',
    key: string,
    rawRow: unknown,
  ): void {
    if (table === 'receipts') {
      this.receipts.set(key, rawRow as PersistedReviewCoverageReceipt);
    } else {
      this.pending.set(key, rawRow as PersistedPendingSavedReviewRow);
    }
  }

  public subscribe(listener: ReviewInboxStoreSyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitSync(kind: ReviewInboxStoreSyncEvent['kind'], nowIso: string): void {
    const evt: ReviewInboxStoreSyncEvent = {
      kind,
      storeEpoch: this.meta.storeEpoch,
      persistenceMode: this.meta.persistenceMode,
      senderId: this.senderId,
      occurredAtIso: nowIso,
    };
    for (const l of this.listeners) {
      l(evt);
    }
  }

  public async read(params: {
    readonly activeLibraryGeneration: string;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxReadSnapshot>> {
    const nowMs = Date.parse(params.nowIso ?? new Date().toISOString());
    let discardedExpiredCount = 0;
    let discardedWrongGenerationCount = 0;
    let discardedCorruptedCount = 0;

    const validReceipts: PersistedReviewCoverageReceipt[] = [];
    for (const [key, row] of this.receipts.entries()) {
      if (!isReceiptValid(row)) {
        discardedCorruptedCount += 1;
        this.receipts.delete(key);
        continue;
      }
      if (isExpired(row.expiresAtIso, nowMs)) {
        discardedExpiredCount += 1;
        this.receipts.delete(key);
        continue;
      }
      if (row.libraryGeneration !== params.activeLibraryGeneration) {
        discardedWrongGenerationCount += 1;
        continue;
      }
      validReceipts.push(row);
    }

    const validPending: PersistedPendingSavedReviewRow[] = [];
    if (this.meta.persistenceMode === 'receipts-and-pending-proposals') {
      for (const [key, row] of this.pending.entries()) {
        if (!isPendingRowValid(row)) {
          discardedCorruptedCount += 1;
          this.pending.delete(key);
          continue;
        }
        if (isExpired(row.expiresAtIso, nowMs)) {
          discardedExpiredCount += 1;
          this.pending.delete(key);
          continue;
        }
        if (row.libraryGeneration !== params.activeLibraryGeneration) {
          discardedWrongGenerationCount += 1;
          continue;
        }
        validPending.push(row);
      }
    }

    return {
      ok: true,
      data: {
        meta: this.meta,
        receipts: validReceipts,
        pendingEvaluations: validPending,
        discardedExpiredCount,
        discardedWrongGenerationCount,
        discardedCorruptedCount,
      },
    };
  }

  public async setPersistenceMode(params: {
    readonly mode: ReviewInboxPersistenceMode;
    readonly ttlDays?: number;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (params.mode === 'ram-only') {
      this.receipts.clear();
      this.pending.clear();
    } else if (params.mode === 'receipts-only') {
      this.pending.clear();
      for (const [key, r] of this.receipts.entries()) {
        if (r.hasRetainedPendingProposals) {
          this.receipts.set(key, { ...r, hasRetainedPendingProposals: false });
        }
      }
    }
    this.meta = {
      ...this.meta,
      persistenceMode: params.mode,
      storeEpoch: this.meta.storeEpoch + 1,
      ttlDays: params.ttlDays ?? this.meta.ttlDays,
      updatedAtIso: nowIso,
    };
    this.emitSync('mode-changed', nowIso);
    return { ok: true, data: this.meta };
  }

  public async writeReceiptsAndProposals(params: {
    readonly expectedEpoch: number;
    readonly receipts: readonly PersistedReviewCoverageReceipt[];
    readonly pendingSavedEvaluations?: readonly SharedReviewTargetEvaluation[];
    readonly nowIso?: string;
  }): Promise<
    ReviewInboxStoreResult<{
      readonly writtenReceipts: number;
      readonly writtenPendingEvaluations: number;
      readonly storeEpoch: number;
    }>
  > {
    if (this.meta.persistenceMode === 'ram-only') {
      return {
        ok: false,
        errorCode: 'MODE_DISALLOWED',
        errorMessage: 'Local review persistence is disabled (RAM-only mode).',
      };
    }
    if (params.expectedEpoch !== this.meta.storeEpoch) {
      return {
        ok: false,
        errorCode: 'EPOCH_CONFLICT',
        errorMessage: `Review store epoch mismatch: expected ${params.expectedEpoch}, current ${this.meta.storeEpoch}.`,
      };
    }

    const nowIso = params.nowIso ?? new Date().toISOString();
    const expiresAtIso = computeExpiryIso(nowIso, this.meta.ttlDays);
    const allowProposals =
      this.meta.persistenceMode === 'receipts-and-pending-proposals';

    // Validate ALL pending proposals before mutating store (atomic validation; never silently truncate!)
    const validatedPendingRows: PersistedPendingSavedReviewRow[] = [];
    const retainedKeys = new Set<string>();
    if (allowProposals && params.pendingSavedEvaluations) {
      let netNewPending = 0;
      const seenBatchKeys = new Set<string>();
      for (const ev of params.pendingSavedEvaluations) {
        if (ev.identity.sourceKind !== 'saved-lexicon') continue;
        const validated = validateAndBuildPersistedSavedEvaluation(ev);
        if (!validated.ok) {
          return validated;
        }
        const sanitized = validated.data;
        const evalKey = formatPendingSavedEvaluationKey({
          libraryGeneration: sanitized.identity.libraryGeneration,
          targetId: sanitized.identity.targetId,
          reviewObjective: sanitized.objective,
        });
        if (!this.pending.has(evalKey) && !seenBatchKeys.has(evalKey)) {
          netNewPending += 1;
        }
        seenBatchKeys.add(evalKey);
        const row: PersistedPendingSavedReviewRow = {
          evaluationKey: evalKey,
          schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
          targetId: sanitized.identity.targetId,
          libraryGeneration: sanitized.identity.libraryGeneration,
          conceptRevision: sanitized.identity.conceptRevision ?? 0,
          contentDigest: sanitized.identity.contentDigest,
          reviewObjective: sanitized.objective,
          evaluation: sanitized,
          updatedAtIso: nowIso,
          expiresAtIso,
        };
        if (!isPendingRowValid(row)) {
          return {
            ok: false,
            errorCode: 'VALIDATION_ERROR',
            errorMessage: 'Pending evaluation row failed strict persistence schema validation.',
          };
        }
        validatedPendingRows.push(row);
        retainedKeys.add(
          formatReviewReceiptKey({
            sourceKind: 'saved-lexicon',
            libraryGeneration: sanitized.identity.libraryGeneration,
            targetId: sanitized.identity.targetId,
            reviewObjective: sanitized.objective,
          }),
        );
      }
      if (this.pending.size + netNewPending > REVIEW_INBOX_MAX_PENDING_EVALUATIONS) {
        return {
          ok: false,
          errorCode: 'QUOTA_EXCEEDED',
          errorMessage: `Retained pending evaluation quota (${REVIEW_INBOX_MAX_PENDING_EVALUATIONS}) reached.`,
        };
      }
    }

    // Validate ALL receipts before mutating store
    const validatedReceipts: PersistedReviewCoverageReceipt[] = [];
    let netNewReceipts = 0;
    const seenReceiptKeys = new Set<string>();
    for (const receipt of params.receipts) {
      const normalized = buildAllowlistedReceipt(receipt, {
        allowProposals,
        hasRetainedPendingProposals:
          receipt.hasRetainedPendingProposals || retainedKeys.has(receipt.receiptKey),
        nowIso,
        expiresAtIso,
      });
      if (!isReceiptValid(normalized)) {
        return {
          ok: false,
          errorCode: 'VALIDATION_ERROR',
          errorMessage: `Review coverage receipt "${receipt.receiptKey}" failed strict schema validation.`,
        };
      }
      if (!this.receipts.has(normalized.receiptKey) && !seenReceiptKeys.has(normalized.receiptKey)) {
        netNewReceipts += 1;
      }
      seenReceiptKeys.add(normalized.receiptKey);
      validatedReceipts.push(normalized);
    }

    if (this.receipts.size + netNewReceipts > REVIEW_INBOX_MAX_RECEIPT_ROWS) {
      return {
        ok: false,
        errorCode: 'QUOTA_EXCEEDED',
        errorMessage: `Review coverage receipt quota (${REVIEW_INBOX_MAX_RECEIPT_ROWS}) reached.`,
      };
    }

    for (const row of validatedPendingRows) {
      this.pending.set(row.evaluationKey, row);
    }
    for (const receipt of validatedReceipts) {
      this.receipts.set(receipt.receiptKey, receipt);
    }

    this.emitSync('written', nowIso);
    return {
      ok: true,
      data: {
        writtenReceipts: validatedReceipts.length,
        writtenPendingEvaluations: validatedPendingRows.length,
        storeEpoch: this.meta.storeEpoch,
      },
    };
  }

  public async clearPendingProposals(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    this.pending.clear();
    for (const [key, r] of this.receipts.entries()) {
      if (r.hasRetainedPendingProposals) {
        this.receipts.set(key, { ...r, hasRetainedPendingProposals: false });
      }
    }
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: nowIso,
    };
    this.emitSync('cleared-pending', nowIso);
    return { ok: true, data: this.meta };
  }

  public async clearCoverageReceipts(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    this.receipts.clear();
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: nowIso,
    };
    this.emitSync('cleared-receipts', nowIso);
    return { ok: true, data: this.meta };
  }

  public async clearAll(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    this.receipts.clear();
    this.pending.clear();
    this.meta = {
      ...this.meta,
      storeEpoch: this.meta.storeEpoch + 1,
      updatedAtIso: nowIso,
    };
    this.emitSync('cleared-all', nowIso);
    return { ok: true, data: this.meta };
  }

  public async purgeWrongGeneration(
    activeLibraryGeneration: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>> {
    let removedCount = 0;
    for (const [key, row] of this.receipts.entries()) {
      if (row.libraryGeneration !== activeLibraryGeneration) {
        this.receipts.delete(key);
        removedCount += 1;
      }
    }
    for (const [key, row] of this.pending.entries()) {
      if (row.libraryGeneration !== activeLibraryGeneration) {
        this.pending.delete(key);
        removedCount += 1;
      }
    }
    return { ok: true, data: { removedCount } };
  }

  public async purgeGeneration(
    staleLibraryGeneration: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>> {
    const target = staleLibraryGeneration.trim();
    if (target.length === 0) {
      return { ok: true, data: { removedCount: 0 } };
    }
    let removedCount = 0;
    for (const [key, row] of this.receipts.entries()) {
      if (row.libraryGeneration === target) {
        this.receipts.delete(key);
        removedCount += 1;
      }
    }
    for (const [key, row] of this.pending.entries()) {
      if (row.libraryGeneration === target) {
        this.pending.delete(key);
        removedCount += 1;
      }
    }
    return { ok: true, data: { removedCount } };
  }
}

class ReviewInboxDexieDatabase extends Dexie {
  public meta!: Table<ReviewInboxStoreMeta, string>;
  public receipts!: Table<PersistedReviewCoverageReceipt, string>;
  public pendingEvaluations!: Table<PersistedPendingSavedReviewRow, string>;

  constructor(dbName: string = REVIEW_INBOX_DB_NAME) {
    super(dbName);
    this.version(1).stores({
      meta: 'key',
      receipts: 'receiptKey, libraryGeneration, sourceKind, targetId, expiresAtIso',
      pendingEvaluations: 'evaluationKey, libraryGeneration, targetId, expiresAtIso',
    });
  }
}

/**
 * Browser IndexedDB implementation (`termforge-review-inbox-v1`) with BroadcastChannel
 * cross-tab deletion & mode-change synchronization.
 * Never opens or writes to `termforge-library-v1`.
 */
export class DexieReviewInboxStore implements ReviewInboxStorePort {
  private db: ReviewInboxDexieDatabase | null = null;
  private readonly dbName: string;
  private readonly senderId: string;
  private channel: BroadcastChannel | null = null;
  private listeners = new Set<ReviewInboxStoreSyncListener>();

  constructor(dbName: string = REVIEW_INBOX_DB_NAME) {
    this.dbName = dbName;
    this.senderId = `tab-${Math.random().toString(36).slice(2, 10)}`;
  }

  private getDb(): ReviewInboxDexieDatabase | null {
    if (typeof indexedDB === 'undefined') return null;
    if (!this.db) {
      this.db = new ReviewInboxDexieDatabase(this.dbName);
    }
    return this.db;
  }

  private ensureChannel(): BroadcastChannel | null {
    if (typeof BroadcastChannel === 'undefined') return null;
    if (!this.channel) {
      this.channel = new BroadcastChannel(`${REVIEW_INBOX_SYNC_CHANNEL}:${this.dbName}`);
      this.channel.onmessage = (msg: MessageEvent<unknown>) => {
        const data = msg.data as Partial<ReviewInboxStoreSyncEvent> | null;
        if (
          !data ||
          typeof data !== 'object' ||
          data.senderId === this.senderId ||
          typeof data.storeEpoch !== 'number' ||
          typeof data.persistenceMode !== 'string' ||
          !VALID_PERSISTENCE_MODES.has(data.persistenceMode as ReviewInboxPersistenceMode)
        ) {
          return;
        }
        const event = data as ReviewInboxStoreSyncEvent;
        for (const listener of this.listeners) {
          listener(event);
        }
      };
    }
    return this.channel;
  }

  public subscribe(listener: ReviewInboxStoreSyncListener): () => void {
    this.ensureChannel();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcastSync(
    kind: ReviewInboxStoreSyncEvent['kind'],
    meta: ReviewInboxStoreMeta,
    nowIso: string,
  ): void {
    const ch = this.ensureChannel();
    if (!ch) return;
    const event: ReviewInboxStoreSyncEvent = {
      kind,
      storeEpoch: meta.storeEpoch,
      persistenceMode: meta.persistenceMode,
      senderId: this.senderId,
      occurredAtIso: nowIso,
    };
    try {
      ch.postMessage(event);
    } catch {
      // Ignore closed channel errors
    }
  }

  public async read(params: {
    readonly activeLibraryGeneration: string;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxReadSnapshot>> {
    const db = this.getDb();
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (!db) {
      return {
        ok: true,
        data: {
          meta: createDefaultMeta(nowIso),
          receipts: [],
          pendingEvaluations: [],
          discardedExpiredCount: 0,
          discardedWrongGenerationCount: 0,
          discardedCorruptedCount: 0,
        },
      };
    }

    try {
      const nowMs = Date.parse(nowIso);
      const rawMeta = await db.meta.get('review-inbox-meta');
      const meta: ReviewInboxStoreMeta = isMetaValid(rawMeta)
        ? rawMeta
        : createDefaultMeta(nowIso);

      if (meta.persistenceMode === 'ram-only') {
        return {
          ok: true,
          data: {
            meta,
            receipts: [],
            pendingEvaluations: [],
            discardedExpiredCount: 0,
            discardedWrongGenerationCount: 0,
            discardedCorruptedCount: 0,
          },
        };
      }

      const allReceipts = await db.receipts.toArray();
      const validReceipts: PersistedReviewCoverageReceipt[] = [];
      const deleteReceiptKeys: string[] = [];
      let discardedExpiredCount = 0;
      let discardedWrongGenerationCount = 0;
      let discardedCorruptedCount = 0;

      for (const row of allReceipts) {
        if (!isReceiptValid(row)) {
          discardedCorruptedCount += 1;
          const maybeKey = (row as Partial<PersistedReviewCoverageReceipt>)?.receiptKey;
          if (typeof maybeKey === 'string') deleteReceiptKeys.push(maybeKey);
          continue;
        }
        if (isExpired(row.expiresAtIso, nowMs)) {
          discardedExpiredCount += 1;
          deleteReceiptKeys.push(row.receiptKey);
          continue;
        }
        if (row.libraryGeneration !== params.activeLibraryGeneration) {
          discardedWrongGenerationCount += 1;
          continue;
        }
        validReceipts.push(row);
      }

      if (deleteReceiptKeys.length > 0) {
        await db.receipts.bulkDelete(deleteReceiptKeys);
      }

      const validPending: PersistedPendingSavedReviewRow[] = [];
      if (meta.persistenceMode === 'receipts-and-pending-proposals') {
        const allPending = await db.pendingEvaluations.toArray();
        const deletePendingKeys: string[] = [];
        for (const row of allPending) {
          if (!isPendingRowValid(row)) {
            discardedCorruptedCount += 1;
            const maybeKey = (row as Partial<PersistedPendingSavedReviewRow>)?.evaluationKey;
            if (typeof maybeKey === 'string') deletePendingKeys.push(maybeKey);
            continue;
          }
          if (isExpired(row.expiresAtIso, nowMs)) {
            discardedExpiredCount += 1;
            deletePendingKeys.push(row.evaluationKey);
            continue;
          }
          if (row.libraryGeneration !== params.activeLibraryGeneration) {
            discardedWrongGenerationCount += 1;
            continue;
          }
          validPending.push(row);
        }
        if (deletePendingKeys.length > 0) {
          await db.pendingEvaluations.bulkDelete(deletePendingKeys);
        }
      }

      return {
        ok: true,
        data: {
          meta,
          receipts: validReceipts,
          pendingEvaluations: validPending,
          discardedExpiredCount,
          discardedWrongGenerationCount,
          discardedCorruptedCount,
        },
      };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Unable to read local review inbox store.',
      };
    }
  }

  public async setPersistenceMode(params: {
    readonly mode: ReviewInboxPersistenceMode;
    readonly ttlDays?: number;
    readonly nowIso?: string;
  }): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    const nowIso = params.nowIso ?? new Date().toISOString();
    if (!db) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'IndexedDB is unavailable in this environment; staying in RAM-only mode.',
      };
    }
    try {
      const nextMeta = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          if (params.mode === 'ram-only') {
            await db.receipts.clear();
            await db.pendingEvaluations.clear();
          } else if (params.mode === 'receipts-only') {
            await db.pendingEvaluations.clear();
            await db.receipts.toCollection().modify({ hasRetainedPendingProposals: false });
          }
          const updated: ReviewInboxStoreMeta = {
            key: 'review-inbox-meta',
            schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
            persistenceMode: params.mode,
            storeEpoch: current.storeEpoch + 1,
            ttlDays: params.ttlDays ?? current.ttlDays,
            updatedAtIso: nowIso,
          };
          await db.meta.put(updated);
          return updated;
        },
      );
      this.broadcastSync('mode-changed', nextMeta, nowIso);
      return { ok: true, data: nextMeta };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to update review persistence mode.',
      };
    }
  }

  public async writeReceiptsAndProposals(params: {
    readonly expectedEpoch: number;
    readonly receipts: readonly PersistedReviewCoverageReceipt[];
    readonly pendingSavedEvaluations?: readonly SharedReviewTargetEvaluation[];
    readonly nowIso?: string;
  }): Promise<
    ReviewInboxStoreResult<{
      readonly writtenReceipts: number;
      readonly writtenPendingEvaluations: number;
      readonly storeEpoch: number;
    }>
  > {
    const db = this.getDb();
    if (!db) {
      return {
        ok: false,
        errorCode: 'STORAGE_UNSUPPORTED',
        errorMessage: 'IndexedDB is unavailable in this environment.',
      };
    }
    const nowIso = params.nowIso ?? new Date().toISOString();
    try {
      let latestMeta: ReviewInboxStoreMeta | null = null;
      const result = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          latestMeta = current;
          if (current.persistenceMode === 'ram-only') {
            return {
              ok: false as const,
              errorCode: 'MODE_DISALLOWED' as const,
              errorMessage: 'Local review persistence is disabled (RAM-only mode).',
            };
          }
          if (current.storeEpoch !== params.expectedEpoch) {
            return {
              ok: false as const,
              errorCode: 'EPOCH_CONFLICT' as const,
              errorMessage: `Review store epoch mismatch: expected ${params.expectedEpoch}, current ${current.storeEpoch}.`,
            };
          }

          const expiresAtIso = computeExpiryIso(nowIso, current.ttlDays);
          const allowProposals =
            current.persistenceMode === 'receipts-and-pending-proposals';

          const pendingRows: PersistedPendingSavedReviewRow[] = [];
          const retainedReceiptKeys = new Set<string>();
          if (allowProposals && params.pendingSavedEvaluations) {
            for (const ev of params.pendingSavedEvaluations) {
              if (ev.identity.sourceKind !== 'saved-lexicon') continue;
              const validated = validateAndBuildPersistedSavedEvaluation(ev);
              if (!validated.ok) {
                return validated;
              }
              const sanitized = validated.data;
              const evaluationKey = formatPendingSavedEvaluationKey({
                libraryGeneration: sanitized.identity.libraryGeneration,
                targetId: sanitized.identity.targetId,
                reviewObjective: sanitized.objective,
              });
              const row: PersistedPendingSavedReviewRow = {
                evaluationKey,
                schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
                targetId: sanitized.identity.targetId,
                libraryGeneration: sanitized.identity.libraryGeneration,
                conceptRevision: sanitized.identity.conceptRevision ?? 0,
                contentDigest: sanitized.identity.contentDigest,
                reviewObjective: sanitized.objective,
                evaluation: sanitized,
                updatedAtIso: nowIso,
                expiresAtIso,
              };
              if (!isPendingRowValid(row)) {
                return {
                  ok: false as const,
                  errorCode: 'VALIDATION_ERROR' as const,
                  errorMessage: 'Pending saved review row failed strict schema validation.',
                };
              }
              pendingRows.push(row);
              retainedReceiptKeys.add(
                formatReviewReceiptKey({
                  sourceKind: 'saved-lexicon',
                  libraryGeneration: sanitized.identity.libraryGeneration,
                  targetId: sanitized.identity.targetId,
                  reviewObjective: sanitized.objective,
                }),
              );
            }
            if (pendingRows.length > 0) {
              const existingPendingKeys = new Set(
                (await db.pendingEvaluations.toCollection().primaryKeys()) as string[],
              );
              const netNewPending = new Set(
                pendingRows
                  .map((r) => r.evaluationKey)
                  .filter((k) => !existingPendingKeys.has(k)),
              ).size;
              if (
                existingPendingKeys.size + netNewPending >
                REVIEW_INBOX_MAX_PENDING_EVALUATIONS
              ) {
                return {
                  ok: false as const,
                  errorCode: 'QUOTA_EXCEEDED' as const,
                  errorMessage: `Retained pending evaluation quota (${REVIEW_INBOX_MAX_PENDING_EVALUATIONS}) exceeded.`,
                };
              }
            }
          }

          const normalizedReceipts: PersistedReviewCoverageReceipt[] = [];
          for (const r of params.receipts) {
            const built = buildAllowlistedReceipt(r, {
              allowProposals,
              hasRetainedPendingProposals:
                r.hasRetainedPendingProposals || retainedReceiptKeys.has(r.receiptKey),
              nowIso,
              expiresAtIso,
            });
            if (!isReceiptValid(built)) {
              return {
                ok: false as const,
                errorCode: 'VALIDATION_ERROR' as const,
                errorMessage: `Review coverage receipt "${r.receiptKey}" failed strict schema validation.`,
              };
            }
            normalizedReceipts.push(built);
          }

          if (normalizedReceipts.length > 0) {
            const existingReceiptKeys = new Set(
              (await db.receipts.toCollection().primaryKeys()) as string[],
            );
            const netNewReceipts = new Set(
              normalizedReceipts
                .map((r) => r.receiptKey)
                .filter((k) => !existingReceiptKeys.has(k)),
            ).size;
            if (existingReceiptKeys.size + netNewReceipts > REVIEW_INBOX_MAX_RECEIPT_ROWS) {
              return {
                ok: false as const,
                errorCode: 'QUOTA_EXCEEDED' as const,
                errorMessage: `Review receipt quota (${REVIEW_INBOX_MAX_RECEIPT_ROWS}) exceeded.`,
              };
            }
          }

          if (pendingRows.length > 0) {
            await db.pendingEvaluations.bulkPut(pendingRows);
          }
          if (normalizedReceipts.length > 0) {
            await db.receipts.bulkPut(normalizedReceipts);
          }

          return {
            ok: true as const,
            data: {
              writtenReceipts: normalizedReceipts.length,
              writtenPendingEvaluations: pendingRows.length,
              storeEpoch: current.storeEpoch,
            },
          };
        },
      );
      if (result.ok && latestMeta) {
        this.broadcastSync('written', latestMeta, nowIso);
      }
      return result;
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      return {
        ok: false,
        errorCode: name === 'QuotaExceededError' ? 'QUOTA_EXCEEDED' : 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to write local review inbox store.',
      };
    }
  }

  public async clearPendingProposals(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    if (!db) {
      return { ok: true, data: createDefaultMeta(nowIso) };
    }
    try {
      const updated = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          await db.pendingEvaluations.clear();
          await db.receipts.toCollection().modify({ hasRetainedPendingProposals: false });
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          const next: ReviewInboxStoreMeta = {
            ...current,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await db.meta.put(next);
          return next;
        },
      );
      this.broadcastSync('cleared-pending', updated, nowIso);
      return { ok: true, data: updated };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to clear retained pending proposals.',
      };
    }
  }

  public async clearCoverageReceipts(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    if (!db) {
      return { ok: true, data: createDefaultMeta(nowIso) };
    }
    try {
      const updated = await db.transaction('rw', db.meta, db.receipts, async () => {
        await db.receipts.clear();
        const rawCurrent = await db.meta.get('review-inbox-meta');
        const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
        const next: ReviewInboxStoreMeta = {
          ...current,
          storeEpoch: current.storeEpoch + 1,
          updatedAtIso: nowIso,
        };
        await db.meta.put(next);
        return next;
      });
      this.broadcastSync('cleared-receipts', updated, nowIso);
      return { ok: true, data: updated };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to clear review coverage receipts.',
      };
    }
  }

  public async clearAll(
    nowIso = new Date().toISOString(),
  ): Promise<ReviewInboxStoreResult<ReviewInboxStoreMeta>> {
    const db = this.getDb();
    if (!db) {
      return { ok: true, data: createDefaultMeta(nowIso) };
    }
    try {
      const updated = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          await db.receipts.clear();
          await db.pendingEvaluations.clear();
          const rawCurrent = await db.meta.get('review-inbox-meta');
          const current = isMetaValid(rawCurrent) ? rawCurrent : createDefaultMeta(nowIso);
          const next: ReviewInboxStoreMeta = {
            ...current,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await db.meta.put(next);
          return next;
        },
      );
      this.broadcastSync('cleared-all', updated, nowIso);
      return { ok: true, data: updated };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to clear local review store.',
      };
    }
  }

  public async purgeWrongGeneration(
    activeLibraryGeneration: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>> {
    const db = this.getDb();
    if (!db) return { ok: true, data: { removedCount: 0 } };
    try {
      const removedCount = await db.transaction(
        'rw',
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const staleReceipts = await db.receipts
            .filter((r) => r.libraryGeneration !== activeLibraryGeneration)
            .primaryKeys();
          const stalePending = await db.pendingEvaluations
            .filter((p) => p.libraryGeneration !== activeLibraryGeneration)
            .primaryKeys();
          if (staleReceipts.length > 0) await db.receipts.bulkDelete(staleReceipts);
          if (stalePending.length > 0) await db.pendingEvaluations.bulkDelete(stalePending);
          return staleReceipts.length + stalePending.length;
        },
      );
      return { ok: true, data: { removedCount } };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to purge wrong-generation rows.',
      };
    }
  }

  public async purgeGeneration(
    staleLibraryGeneration: string,
  ): Promise<ReviewInboxStoreResult<{ readonly removedCount: number }>> {
    const target = staleLibraryGeneration.trim();
    if (target.length === 0) return { ok: true, data: { removedCount: 0 } };
    const db = this.getDb();
    if (!db) return { ok: true, data: { removedCount: 0 } };
    try {
      const removedCount = await db.transaction(
        'rw',
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const staleReceipts = await db.receipts
            .filter((r) => r.libraryGeneration === target)
            .primaryKeys();
          const stalePending = await db.pendingEvaluations
            .filter((p) => p.libraryGeneration === target)
            .primaryKeys();
          if (staleReceipts.length > 0) await db.receipts.bulkDelete(staleReceipts);
          if (stalePending.length > 0) await db.pendingEvaluations.bulkDelete(stalePending);
          return staleReceipts.length + stalePending.length;
        },
      );
      return { ok: true, data: { removedCount } };
    } catch (error) {
      return {
        ok: false,
        errorCode: 'STORAGE_ERROR',
        errorMessage:
          error instanceof Error ? error.message : 'Failed to purge superseded generation rows.',
      };
    }
  }
}

let sharedBrowserStore: DexieReviewInboxStore | null = null;

export function getBrowserReviewInboxStore(): DexieReviewInboxStore {
  if (!sharedBrowserStore) {
    sharedBrowserStore = new DexieReviewInboxStore();
  }
  return sharedBrowserStore;
}

export function buildReviewInboxExportReceipt(params: {
  readonly libraryGeneration: string;
  readonly persistenceMode: ReviewInboxPersistenceMode;
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly exportedAtIso?: string;
}): ReviewInboxExportReceiptV1 {
  return {
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    exportedAtIso: params.exportedAtIso ?? new Date().toISOString(),
    libraryGeneration: params.libraryGeneration,
    persistenceMode: params.persistenceMode,
    receipts: params.receipts.map((r) => ({ ...r })),
  };
}
