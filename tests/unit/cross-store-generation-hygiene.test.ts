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

  it('DexieReviewInboxStore.purgeWrongGeneration returns ok with 0 removed when IndexedDB is unavailable', async () => {
    const dexieStore = new DexieReviewInboxStore('termforge-review-inbox-unavailable-test');
    const result = await dexieStore.purgeWrongGeneration('gen-new');
    expect(result).toEqual({ ok: true, data: { removedCount: 0 } });
  });

  it('purgeStaleReviewInboxForGeneration stays non-blocking when store returns STORAGE_ERROR or throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onRestored = vi.fn(async () => {});

    const failingStore: Pick<ReviewInboxStorePort, 'purgeWrongGeneration'> = {
      purgeWrongGeneration: vi.fn(async () => ({
        ok: false as const,
        errorCode: 'STORAGE_ERROR' as const,
        errorMessage: 'Simulated IndexedDB write failure',
      })),
    };

    await expect(
      purgeStaleReviewInboxForGeneration('gen-after-restore', failingStore),
    ).resolves.toBeUndefined();
    await onRestored();

    expect(failingStore.purgeWrongGeneration).toHaveBeenCalledWith('gen-after-restore');
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('STORAGE_ERROR'),
    );

    const throwingStore: Pick<ReviewInboxStorePort, 'purgeWrongGeneration'> = {
      purgeWrongGeneration: vi.fn(async () => {
        throw new Error('Unexpected IDB close');
      }),
    };
    await expect(
      purgeStaleReviewInboxForGeneration('gen-after-reset', throwingStore),
    ).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledTimes(2);

    warnSpy.mockRestore();
  });
});
