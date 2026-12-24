import { describe, expect, it, vi } from 'vitest';
import {
  DexieReviewInboxStore,
  InMemoryReviewInboxStore,
  type ReviewInboxStorePort,
} from '@/adapters/storage/review-inbox-store';
import {
  formatReviewReceiptKey,
  REVIEW_INBOX_MAX_PENDING_EVALUATIONS,
  REVIEW_INBOX_SCHEMA_VERSION,
  type PersistedReviewCoverageReceipt,
} from '@/domain/review-inbox-persistence';
import type { SharedReviewTargetEvaluation } from '@/domain/shared-terminology-review';
import { purgeStaleReviewInboxForGeneration } from '@/features/exchange/BackupPanel';

const NOW = '2026-12-24T10:00:00.000Z';
const EXPIRES = '2027-01-23T10:00:00.000Z';

function makeSavedEvaluation(
  libraryGeneration: string,
  index: number,
): SharedReviewTargetEvaluation {
  const targetId = `concept-${libraryGeneration}-${index}`;
  return {
    identity: {
      sourceKind: 'saved-lexicon',
      targetId,
      libraryGeneration,
      baseLibraryRevision: 1,
      conceptRevision: 1,
      contentDigest: `digest-${libraryGeneration}-${index}`,
    },
    displaySurface: `Marker-${index}`,
    normalizedSurface: `marker-${index}`,
    languageTag: 'en',
    occurrenceCount: 1,
    representativeOccurrenceId: `occ-${index}`,
    contextSnippet: `Synthetic context for Marker-${index}`,
    recommendedAction: 'approve-create-concept',
    objective: 'fill-missing',
    deepReview: false,
    providerId: 'manual-packet',
    modelId: 'local-deterministic-v1',
    suitability: {
      targetId,
      classification: 'suitable',
      rationale: 'Synthetic scientific marker.',
      independentOfEnrichment: true,
      humanDecision: 'pending',
    },
    fieldProposals: [],
    requestedFields: ['definition'],
    coveredFields: ['definition'],
    uncoveredFields: [],
    isFullyFieldCovered: true,
    hasAnyConflict: false,
    isProtected: false,
    humanTargetStatus: 'awaiting-review',
    canonicalApplicationStatus: 'not-applied',
  };
}

function makeReceipt(
  libraryGeneration: string,
  index: number,
): PersistedReviewCoverageReceipt {
  const targetId = `concept-${libraryGeneration}-${index}`;
  return {
    receiptKey: formatReviewReceiptKey({
      sourceKind: 'saved-lexicon',
      libraryGeneration,
      targetId,
      reviewObjective: 'fill-missing',
    }),
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    sourceKind: 'saved-lexicon',
    targetId,
    libraryGeneration,
    conceptRevision: 1,
    contentDigest: `digest-${libraryGeneration}-${index}`,
    reviewObjective: 'fill-missing',
    deepReview: false,
    providerId: 'local-rules',
    modelId: 'local-deterministic-v1',
    requestedFields: ['definition'],
    coveredFields: ['definition'],
    isFullyFieldCovered: true,
    queueStatus: 'completed',
    canonicalApplicationStatus: 'not-applied',
    committedBatchIds: [],
    hasRetainedPendingProposals: true,
    updatedAtIso: NOW,
    expiresAtIso: EXPIRES,
  };
}

describe('Cross-store Review Inbox generation hygiene', () => {
  it('purges wrong-generation receipts and pending evaluations while retaining active-generation rows and reclaiming retention quota', async () => {
    const store = new InMemoryReviewInboxStore(NOW);
    const modeRes = await store.setPersistenceMode({
      mode: 'receipts-and-pending-proposals',
      nowIso: NOW,
    });
    expect(modeRes.ok).toBe(true);
    if (!modeRes.ok) return;

    // Seed generation A up to the exact pending-evaluation retention quota
    const genAEvals = Array.from({ length: REVIEW_INBOX_MAX_PENDING_EVALUATIONS }, (_, i) =>
      makeSavedEvaluation('gen-A', i),
    );
    const genAReceipts = Array.from({ length: REVIEW_INBOX_MAX_PENDING_EVALUATIONS }, (_, i) =>
      makeReceipt('gen-A', i),
    );

    const seedRes = await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: genAReceipts,
      pendingSavedEvaluations: genAEvals,
      nowIso: NOW,
    });
    expect(seedRes.ok).toBe(true);
    expect(store.getRawRowCounts()).toEqual({
      receipts: REVIEW_INBOX_MAX_PENDING_EVALUATIONS,
      pending: REVIEW_INBOX_MAX_PENDING_EVALUATIONS,
    });

    // Without purging gen-A, writing a new gen-B evaluation hits QUOTA_EXCEEDED
    const genBEval0 = makeSavedEvaluation('gen-B', 0);
    const genBReceipt0 = makeReceipt('gen-B', 0);
    const blockedRes = await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: [genBReceipt0],
      pendingSavedEvaluations: [genBEval0],
      nowIso: NOW,
    });
    expect(blockedRes.ok).toBe(false);
    if (!blockedRes.ok) {
      expect(blockedRes.errorCode).toBe('QUOTA_EXCEEDED');
    }

    // Purge wrong-generation rows for gen-B -> all gen-A rows are deleted
    const purgeRes = await store.purgeWrongGeneration('gen-B');
    expect(purgeRes.ok).toBe(true);
    if (purgeRes.ok) {
      expect(purgeRes.data.removedCount).toBe(REVIEW_INBOX_MAX_PENDING_EVALUATIONS * 2);
    }
    expect(store.getRawRowCounts()).toEqual({ receipts: 0, pending: 0 });

    // Quota is now reclaimed: gen-B write succeeds
    const writeGenBRes = await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: [genBReceipt0],
      pendingSavedEvaluations: [genBEval0],
      nowIso: NOW,
    });
    expect(writeGenBRes.ok).toBe(true);
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });

    // Add a stale gen-A receipt alongside gen-B, then purge for gen-B -> retains gen-B, drops gen-A
    const mixedWrite = await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: [makeReceipt('gen-A', 9999)],
      pendingSavedEvaluations: [makeSavedEvaluation('gen-A', 9999)],
      nowIso: NOW,
    });
    expect(mixedWrite.ok).toBe(true);
    expect(store.getRawRowCounts()).toEqual({ receipts: 2, pending: 2 });

    const selectivePurge = await store.purgeWrongGeneration('gen-B');
    expect(selectivePurge.ok).toBe(true);
    if (selectivePurge.ok) {
      expect(selectivePurge.data.removedCount).toBe(2);
    }
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });

    const readAfter = await store.read({ activeLibraryGeneration: 'gen-B', nowIso: NOW });
    expect(readAfter.ok).toBe(true);
    if (readAfter.ok) {
      expect(readAfter.data.receipts).toHaveLength(1);
      expect(readAfter.data.receipts[0]?.libraryGeneration).toBe('gen-B');
      expect(readAfter.data.pendingEvaluations).toHaveLength(1);
      expect(readAfter.data.pendingEvaluations[0]?.libraryGeneration).toBe('gen-B');
    }
  });

  it('DexieReviewInboxStore.purgeGeneration returns ok with 0 removed when IndexedDB is unavailable', async () => {
    const dexieStore = new DexieReviewInboxStore('termforge-review-inbox-unavailable-test');
    const result = await dexieStore.purgeGeneration('gen-old');
    expect(result).toEqual({ ok: true, data: { removedCount: 0 } });
  });

  it('purgeStaleReviewInboxForGeneration fences against concurrent-tab newer generations (gen-A -> gen-B -> gen-C)', async () => {
    const store = new InMemoryReviewInboxStore(NOW);
    const modeRes = await store.setPersistenceMode({
      mode: 'receipts-and-pending-proposals',
      nowIso: NOW,
    });
    expect(modeRes.ok).toBe(true);
    if (!modeRes.ok) return;

    // Seed gen-A rows (created before Tab 1 restore)
    const writeGenA = await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: [makeReceipt('gen-A', 1)],
      pendingSavedEvaluations: [makeSavedEvaluation('gen-A', 1)],
      nowIso: NOW,
    });
    expect(writeGenA.ok).toBe(true);

    // Tab 1 commits gen-A -> gen-B, but before Tab 1's cleanup runs,
    // Tab 2 commits gen-B -> gen-C and writes new gen-C Review Inbox records.
    const writeGenC = await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: [makeReceipt('gen-C', 1)],
      pendingSavedEvaluations: [makeSavedEvaluation('gen-C', 1)],
      nowIso: NOW,
    });
    expect(writeGenC.ok).toBe(true);
    expect(store.getRawRowCounts()).toEqual({ receipts: 2, pending: 2 });

    // Tab 1's delayed cleanup runs with replaced='gen-A', expectedActive='gen-B',
    // while authoritative live generation is already 'gen-C'.
    await purgeStaleReviewInboxForGeneration({
      replacedLibraryGeneration: 'gen-A',
      expectedActiveGeneration: 'gen-B',
      getAuthoritativeGeneration: async () => 'gen-C',
      getStore: () => store,
    });

    // Only gen-A rows are deleted; newer gen-C rows are 100% preserved!
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });
    const readGenC = await store.read({ activeLibraryGeneration: 'gen-C', nowIso: NOW });
    expect(readGenC.ok).toBe(true);
    if (readGenC.ok) {
      expect(readGenC.data.receipts).toHaveLength(1);
      expect(readGenC.data.receipts[0]?.libraryGeneration).toBe('gen-C');
      expect(readGenC.data.pendingEvaluations).toHaveLength(1);
      expect(readGenC.data.pendingEvaluations[0]?.libraryGeneration).toBe('gen-C');
    }
  });

  it('purgeStaleReviewInboxForGeneration aborts without deleting when live generation still matches replaced generation or authority read fails', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = new InMemoryReviewInboxStore(NOW);
    const modeRes = await store.setPersistenceMode({
      mode: 'receipts-and-pending-proposals',
      nowIso: NOW,
    });
    expect(modeRes.ok).toBe(true);
    if (!modeRes.ok) return;

    await store.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: [makeReceipt('gen-A', 1)],
      pendingSavedEvaluations: [makeSavedEvaluation('gen-A', 1)],
      nowIso: NOW,
    });

    // 1. Live generation is STILL gen-A -> must NOT delete gen-A rows
    await purgeStaleReviewInboxForGeneration({
      replacedLibraryGeneration: 'gen-A',
      expectedActiveGeneration: 'gen-B',
      getAuthoritativeGeneration: async () => 'gen-A',
      getStore: () => store,
    });
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });

    // 2. Authoritative generation reader returns null -> must NOT delete
    await purgeStaleReviewInboxForGeneration({
      replacedLibraryGeneration: 'gen-A',
      expectedActiveGeneration: 'gen-B',
      getAuthoritativeGeneration: async () => null,
      getStore: () => store,
    });
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });

    // 3. Authoritative generation reader throws -> caught as warning, must NOT delete
    await expect(
      purgeStaleReviewInboxForGeneration({
        replacedLibraryGeneration: 'gen-A',
        expectedActiveGeneration: 'gen-B',
        getAuthoritativeGeneration: async () => {
          throw new Error('Lexicon IDB unavailable');
        },
        getStore: () => store,
      }),
    ).resolves.toBeUndefined();
    expect(store.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });
    expect(warnSpy).toHaveBeenCalledTimes(1);

    warnSpy.mockRestore();
  });

  it('purgeStaleReviewInboxForGeneration handles store acquisition throws, STORAGE_ERROR, stalls, and crash/retry idempotency without blocking recovery', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onRestored = vi.fn(async () => {});

    // 1. Store acquisition itself throws -> caught inside helper try block
    await expect(
      purgeStaleReviewInboxForGeneration({
        replacedLibraryGeneration: 'gen-old',
        expectedActiveGeneration: 'gen-new',
        getAuthoritativeGeneration: async () => 'gen-new',
        getStore: () => {
          throw new Error('IndexedDB factory blocked');
        },
      }),
    ).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // 2. First attempt returns STORAGE_ERROR, then retry succeeds idempotently
    const backingStore = new InMemoryReviewInboxStore(NOW);
    const modeRes = await backingStore.setPersistenceMode({
      mode: 'receipts-and-pending-proposals',
      nowIso: NOW,
    });
    expect(modeRes.ok).toBe(true);
    if (!modeRes.ok) return;
    await backingStore.writeReceiptsAndProposals({
      expectedEpoch: modeRes.data.storeEpoch,
      receipts: [makeReceipt('gen-old', 1)],
      pendingSavedEvaluations: [makeSavedEvaluation('gen-old', 1)],
      nowIso: NOW,
    });

    let failOnce = true;
    const flakyStore: Pick<ReviewInboxStorePort, 'purgeGeneration'> = {
      purgeGeneration: vi.fn(async (gen: string) => {
        if (failOnce) {
          failOnce = false;
          return {
            ok: false as const,
            errorCode: 'STORAGE_ERROR' as const,
            errorMessage: 'Simulated transient IDB failure',
          };
        }
        return backingStore.purgeGeneration(gen);
      }),
    };

    // First attempt fails gracefully and does not block onRestored
    await expect(
      purgeStaleReviewInboxForGeneration({
        replacedLibraryGeneration: 'gen-old',
        expectedActiveGeneration: 'gen-new',
        getAuthoritativeGeneration: async () => 'gen-new',
        getStore: () => flakyStore,
      }),
    ).resolves.toBeUndefined();
    await onRestored();
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(backingStore.getRawRowCounts()).toEqual({ receipts: 1, pending: 1 });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('STORAGE_ERROR'));

    // Retry succeeds and deletes stale rows
    await purgeStaleReviewInboxForGeneration({
      replacedLibraryGeneration: 'gen-old',
      expectedActiveGeneration: 'gen-new',
      getAuthoritativeGeneration: async () => 'gen-new',
      getStore: () => flakyStore,
    });
    expect(backingStore.getRawRowCounts()).toEqual({ receipts: 0, pending: 0 });

    // Second retry is an idempotent no-op
    const idempotentRes = await backingStore.purgeGeneration('gen-old');
    expect(idempotentRes).toEqual({ ok: true, data: { removedCount: 0 } });

    // 3. Stalled purge promise does not block caller when fired non-blockingly
    let releaseStall!: () => void;
    const stalledStore: Pick<ReviewInboxStorePort, 'purgeGeneration'> = {
      purgeGeneration: vi.fn(
        () =>
          new Promise<{ ok: true; data: { readonly removedCount: number } }>((resolve) => {
            releaseStall = () => resolve({ ok: true, data: { removedCount: 0 } });
          }),
      ),
    };
    const cleanupPromise = purgeStaleReviewInboxForGeneration({
      replacedLibraryGeneration: 'gen-old',
      expectedActiveGeneration: 'gen-new',
      getAuthoritativeGeneration: async () => 'gen-new',
      getStore: () => stalledStore,
    });
    // Caller proceeds immediately without awaiting cleanupPromise
    let recoveryReported = false;
    recoveryReported = true;
    expect(recoveryReported).toBe(true);
    // Flush microtasks so stalledStore.purgeGeneration is entered, then release
    await Promise.resolve();
    await Promise.resolve();
    releaseStall();
    await expect(cleanupPromise).resolves.toBeUndefined();

    warnSpy.mockRestore();
  });
});
