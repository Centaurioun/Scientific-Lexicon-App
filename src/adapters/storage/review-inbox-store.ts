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
  type PersistedPendingSavedReviewRow,
  type PersistedReviewCoverageReceipt,
  type ReviewInboxExportReceiptV1,
  type ReviewInboxPersistenceMode,
  type ReviewInboxReadSnapshot,
  type ReviewInboxStoreErrorCode,
  type ReviewInboxStoreMeta,
} from '@/domain/review-inbox-persistence';
import type { SharedReviewTargetEvaluation } from '@/domain/shared-terminology-review';

/**
 * TF-AI-01 G02 — Dedicated Opt-In Local Review Inbox Store (`termforge-review-inbox-v1`)
 *
 * Strictly separate from canonical `termforge-library-v1`.
 * - Default mode is `'ram-only'`: zero durable writes until user explicitly opts in.
 * - `'receipts-only'` writes ONLY minimal coverage/commit receipts (never pending proposal text).
 * - `'receipts-and-pending-proposals'` writes minimal sanitized pending proposals ONLY for
 *   `'saved-lexicon'` targets (never Discover manuscript passages/spans).
 * - Validates every read, purges expired or wrong-generation rows, enforces monotonic `storeEpoch`
 *   CAS across tabs, and provides independent deletion for pending proposals vs receipts.
 */

export type ReviewInboxStoreResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly errorCode: ReviewInboxStoreErrorCode;
      readonly errorMessage: string;
    };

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

/**
 * Sanitizes a Saved Lexicon evaluation before opt-in durable storage:
 * strips any Discover-only source recommendation payload and truncates free-text fields
 * to strict bounds. Rejects non-saved-lexicon evaluations completely.
 */
export function sanitizeSavedEvaluationForOptInStorage(
  evaluation: SharedReviewTargetEvaluation,
): SharedReviewTargetEvaluation | null {
  if (evaluation.identity.sourceKind !== 'saved-lexicon') {
    return null;
  }
  return {
    ...evaluation,
    sourceRecommendation: undefined,
    contextSnippet: evaluation.contextSnippet.slice(0, 560),
    suitability: {
      ...evaluation.suitability,
      rationale: evaluation.suitability.rationale.slice(0, 512),
    },
    fieldProposals: evaluation.fieldProposals.map((fp) => ({
      ...fp,
      proposedValue: fp.proposedValue ? fp.proposedValue.slice(0, 1024) : null,
      editedValue: fp.editedValue ? fp.editedValue.slice(0, 1024) : undefined,
      rationale: fp.rationale.slice(0, 512),
      conflictReason: fp.conflictReason?.slice(0, 256),
    })),
  };
}

function isReceiptValid(row: unknown): row is PersistedReviewCoverageReceipt {
  if (!row || typeof row !== 'object') return false;
  const r = row as Partial<PersistedReviewCoverageReceipt>;
  return (
    r.schemaVersion === REVIEW_INBOX_SCHEMA_VERSION &&
    typeof r.receiptKey === 'string' &&
    typeof r.targetId === 'string' &&
    typeof r.libraryGeneration === 'string' &&
    typeof r.contentDigest === 'string' &&
    typeof r.reviewObjective === 'string' &&
    Array.isArray(r.requestedFields) &&
    Array.isArray(r.coveredFields) &&
    typeof r.expiresAtIso === 'string'
  );
}

function isPendingRowValid(row: unknown): row is PersistedPendingSavedReviewRow {
  if (!row || typeof row !== 'object') return false;
  const r = row as Partial<PersistedPendingSavedReviewRow>;
  return (
    r.schemaVersion === REVIEW_INBOX_SCHEMA_VERSION &&
    typeof r.evaluationKey === 'string' &&
    typeof r.targetId === 'string' &&
    typeof r.libraryGeneration === 'string' &&
    typeof r.conceptRevision === 'number' &&
    typeof r.contentDigest === 'string' &&
    typeof r.expiresAtIso === 'string' &&
    Boolean(r.evaluation) &&
    r.evaluation?.identity?.sourceKind === 'saved-lexicon'
  );
}

function isExpired(expiresAtIso: string, nowMs: number): boolean {
  const expMs = Date.parse(expiresAtIso);
  return !Number.isFinite(expMs) || expMs <= nowMs;
}

/**
 * Pure in-memory implementation of `ReviewInboxStorePort` (ideal for deterministic tests
 * including reload simulation by keeping the store instance while remounting app state).
 */
export class InMemoryReviewInboxStore implements ReviewInboxStorePort {
  private meta: ReviewInboxStoreMeta;
  private receipts = new Map<string, PersistedReviewCoverageReceipt>();
  private pending = new Map<string, PersistedPendingSavedReviewRow>();

  constructor(initialNowIso = new Date().toISOString()) {
    this.meta = createDefaultMeta(initialNowIso);
  }

  public getRawRowCounts(): { readonly receipts: number; readonly pending: number } {
    return {
      receipts: this.receipts.size,
      pending: this.pending.size,
    };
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

    let writtenPendingEvaluations = 0;
    const retainedKeys = new Set<string>();
    if (allowProposals && params.pendingSavedEvaluations) {
      for (const ev of params.pendingSavedEvaluations) {
        const sanitized = sanitizeSavedEvaluationForOptInStorage(ev);
        if (!sanitized) continue;
        if (
          this.pending.size >= REVIEW_INBOX_MAX_PENDING_EVALUATIONS &&
          !this.pending.has(
            formatPendingSavedEvaluationKey({
              libraryGeneration: sanitized.identity.libraryGeneration,
              targetId: sanitized.identity.targetId,
              reviewObjective: sanitized.objective,
            }),
          )
        ) {
          return {
            ok: false,
            errorCode: 'QUOTA_EXCEEDED',
            errorMessage: `Retained pending evaluation quota (${REVIEW_INBOX_MAX_PENDING_EVALUATIONS}) reached.`,
          };
        }
        const evalKey = formatPendingSavedEvaluationKey({
          libraryGeneration: sanitized.identity.libraryGeneration,
          targetId: sanitized.identity.targetId,
          reviewObjective: sanitized.objective,
        });
        this.pending.set(evalKey, {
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
        });
        retainedKeys.add(
          formatReviewReceiptKey({
            sourceKind: 'saved-lexicon',
            libraryGeneration: sanitized.identity.libraryGeneration,
            targetId: sanitized.identity.targetId,
            reviewObjective: sanitized.objective,
          }),
        );
        writtenPendingEvaluations += 1;
      }
    }

    let writtenReceipts = 0;
    for (const receipt of params.receipts) {
      if (
        this.receipts.size >= REVIEW_INBOX_MAX_RECEIPT_ROWS &&
        !this.receipts.has(receipt.receiptKey)
      ) {
        return {
          ok: false,
          errorCode: 'QUOTA_EXCEEDED',
          errorMessage: `Review coverage receipt quota (${REVIEW_INBOX_MAX_RECEIPT_ROWS}) reached.`,
        };
      }
      this.receipts.set(receipt.receiptKey, {
        ...receipt,
        schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
        hasRetainedPendingProposals:
          allowProposals &&
          (receipt.hasRetainedPendingProposals || retainedKeys.has(receipt.receiptKey)),
        updatedAtIso: nowIso,
        expiresAtIso,
      });
      writtenReceipts += 1;
    }

    return {
      ok: true,
      data: {
        writtenReceipts,
        writtenPendingEvaluations,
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
 * Browser IndexedDB implementation (`termforge-review-inbox-v1`).
 * Never opens or writes to `termforge-library-v1`.
 */
export class DexieReviewInboxStore implements ReviewInboxStorePort {
  private db: ReviewInboxDexieDatabase | null = null;
  private readonly dbName: string;

  constructor(dbName: string = REVIEW_INBOX_DB_NAME) {
    this.dbName = dbName;
  }

  private getDb(): ReviewInboxDexieDatabase | null {
    if (typeof indexedDB === 'undefined') return null;
    if (!this.db) {
      this.db = new ReviewInboxDexieDatabase(this.dbName);
    }
    return this.db;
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
      const meta: ReviewInboxStoreMeta =
        rawMeta && rawMeta.schemaVersion === REVIEW_INBOX_SCHEMA_VERSION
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
      const expiredReceiptKeys: string[] = [];
      let discardedExpiredCount = 0;
      let discardedWrongGenerationCount = 0;
      let discardedCorruptedCount = 0;

      for (const row of allReceipts) {
        if (!isReceiptValid(row)) {
          discardedCorruptedCount += 1;
          continue;
        }
        if (isExpired(row.expiresAtIso, nowMs)) {
          discardedExpiredCount += 1;
          expiredReceiptKeys.push(row.receiptKey);
          continue;
        }
        if (row.libraryGeneration !== params.activeLibraryGeneration) {
          discardedWrongGenerationCount += 1;
          continue;
        }
        validReceipts.push(row);
      }

      if (expiredReceiptKeys.length > 0) {
        await db.receipts.bulkDelete(expiredReceiptKeys);
      }

      const validPending: PersistedPendingSavedReviewRow[] = [];
      if (meta.persistenceMode === 'receipts-and-pending-proposals') {
        const allPending = await db.pendingEvaluations.toArray();
        const expiredPendingKeys: string[] = [];
        for (const row of allPending) {
          if (!isPendingRowValid(row)) {
            discardedCorruptedCount += 1;
            continue;
          }
          if (isExpired(row.expiresAtIso, nowMs)) {
            discardedExpiredCount += 1;
            expiredPendingKeys.push(row.evaluationKey);
            continue;
          }
          if (row.libraryGeneration !== params.activeLibraryGeneration) {
            discardedWrongGenerationCount += 1;
            continue;
          }
          validPending.push(row);
        }
        if (expiredPendingKeys.length > 0) {
          await db.pendingEvaluations.bulkDelete(expiredPendingKeys);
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
          const current = (await db.meta.get('review-inbox-meta')) ?? createDefaultMeta(nowIso);
          if (params.mode === 'ram-only') {
            await db.receipts.clear();
            await db.pendingEvaluations.clear();
          } else if (params.mode === 'receipts-only') {
            await db.pendingEvaluations.clear();
            await db.receipts.toCollection().modify({ hasRetainedPendingProposals: false });
          }
          const updated: ReviewInboxStoreMeta = {
            ...current,
            persistenceMode: params.mode,
            storeEpoch: current.storeEpoch + 1,
            ttlDays: params.ttlDays ?? current.ttlDays,
            updatedAtIso: nowIso,
          };
          await db.meta.put(updated);
          return updated;
        },
      );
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
      const result = await db.transaction(
        'rw',
        db.meta,
        db.receipts,
        db.pendingEvaluations,
        async () => {
          const current = (await db.meta.get('review-inbox-meta')) ?? createDefaultMeta(nowIso);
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
            const currentPendingCount = await db.pendingEvaluations.count();
            for (const ev of params.pendingSavedEvaluations) {
              const sanitized = sanitizeSavedEvaluationForOptInStorage(ev);
              if (!sanitized) continue;
              const evaluationKey = formatPendingSavedEvaluationKey({
                libraryGeneration: sanitized.identity.libraryGeneration,
                targetId: sanitized.identity.targetId,
                reviewObjective: sanitized.objective,
              });
              pendingRows.push({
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
              });
              retainedReceiptKeys.add(
                formatReviewReceiptKey({
                  sourceKind: 'saved-lexicon',
                  libraryGeneration: sanitized.identity.libraryGeneration,
                  targetId: sanitized.identity.targetId,
                  reviewObjective: sanitized.objective,
                }),
              );
            }
            if (currentPendingCount + pendingRows.length > REVIEW_INBOX_MAX_PENDING_EVALUATIONS) {
              return {
                ok: false as const,
                errorCode: 'QUOTA_EXCEEDED' as const,
                errorMessage: `Retained pending evaluation quota (${REVIEW_INBOX_MAX_PENDING_EVALUATIONS}) exceeded.`,
              };
            }
            if (pendingRows.length > 0) {
              await db.pendingEvaluations.bulkPut(pendingRows);
            }
          }

          const currentReceiptCount = await db.receipts.count();
          if (currentReceiptCount + params.receipts.length > REVIEW_INBOX_MAX_RECEIPT_ROWS) {
            return {
              ok: false as const,
              errorCode: 'QUOTA_EXCEEDED' as const,
              errorMessage: `Review receipt quota (${REVIEW_INBOX_MAX_RECEIPT_ROWS}) exceeded.`,
            };
          }

          const normalizedReceipts = params.receipts.map((r) => ({
            ...r,
            schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
            hasRetainedPendingProposals:
              allowProposals &&
              (r.hasRetainedPendingProposals || retainedReceiptKeys.has(r.receiptKey)),
            updatedAtIso: nowIso,
            expiresAtIso,
          }));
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
          const current = (await db.meta.get('review-inbox-meta')) ?? createDefaultMeta(nowIso);
          const next: ReviewInboxStoreMeta = {
            ...current,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await db.meta.put(next);
          return next;
        },
      );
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
        const current = (await db.meta.get('review-inbox-meta')) ?? createDefaultMeta(nowIso);
        const next: ReviewInboxStoreMeta = {
          ...current,
          storeEpoch: current.storeEpoch + 1,
          updatedAtIso: nowIso,
        };
        await db.meta.put(next);
        return next;
      });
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
          const current = (await db.meta.get('review-inbox-meta')) ?? createDefaultMeta(nowIso);
          const next: ReviewInboxStoreMeta = {
            ...current,
            storeEpoch: current.storeEpoch + 1,
            updatedAtIso: nowIso,
          };
          await db.meta.put(next);
          return next;
        },
      );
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
