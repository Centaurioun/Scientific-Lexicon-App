'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buildReviewInboxExportReceipt,
  getBrowserReviewInboxStore,
  type ReviewInboxStorePort,
} from '@/adapters/storage/review-inbox-store';
import {
  buildCoverageReceiptFromEvaluation,
  reconcileInboxReceiptsWithSnapshot,
  reconcilePendingSavedEvaluationsWithTargets,
} from '@/application/review-inbox';
import type { SavedLexiconReviewTarget } from '@/application/saved-lexicon-review';
import { markEvaluationsApplicationStatus } from '@/application/shared-terminology-review';
import {
  formatReviewReceiptKey,
  REVIEW_INBOX_DEFAULT_TTL_DAYS,
  type PersistedReviewCoverageReceipt,
  type ReviewInboxExportReceiptV1,
  type ReviewInboxPersistenceMode,
  type ReviewInboxQueueStatus,
} from '@/domain/review-inbox-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import type {
  ReviewTargetSourceKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';

export interface ReviewInboxContextValue {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly persistenceMode: ReviewInboxPersistenceMode;
  readonly storeEpoch: number;
  readonly ttlDays: number;
  readonly storeNotice: string | null;
  readonly storeError: string | null;
  readonly hydratedGeneration: string | null;
  readonly hydrateForSnapshot: (params: {
    readonly snapshot: LibrarySnapshot;
    readonly savedTargets: readonly SavedLexiconReviewTarget[];
  }) => Promise<void>;
  readonly upsertEvaluations: (params: {
    readonly evaluations: readonly SharedReviewTargetEvaluation[];
    readonly queueStatus: ReviewInboxQueueStatus;
    readonly committedBatchIds?: readonly string[];
  }) => Promise<void>;
  readonly updateEvaluation: (params: {
    readonly sourceKind: ReviewTargetSourceKind;
    readonly targetId: string;
    readonly updater: (
      ev: SharedReviewTargetEvaluation,
    ) => SharedReviewTargetEvaluation;
  }) => Promise<void>;
  readonly replaceSourceEvaluations: (params: {
    readonly sourceKind: ReviewTargetSourceKind;
    readonly evaluations: readonly SharedReviewTargetEvaluation[];
  }) => void;
  readonly recordCanonicalCommitReceipt: (params: {
    readonly sourceKind: ReviewTargetSourceKind;
    readonly targetIds: readonly string[];
    readonly batchId: string;
    readonly committedRevision: number;
    readonly libraryGeneration: string;
  }) => Promise<void>;
  readonly setPersistenceMode: (
    mode: ReviewInboxPersistenceMode,
  ) => Promise<void>;
  readonly clearPendingProposals: () => Promise<void>;
  readonly clearCoverageReceipts: () => Promise<void>;
  readonly clearAllStoreData: () => Promise<void>;
  readonly buildExportReceipt: (
    libraryGeneration: string,
  ) => ReviewInboxExportReceiptV1;
}

const ReviewInboxContext = createContext<ReviewInboxContextValue | null>(null);

export function ReviewInboxProvider({
  children,
  storeOverride,
}: {
  children: React.ReactNode;
  storeOverride?: ReviewInboxStorePort;
}) {
  const storeRef = useRef<ReviewInboxStorePort>(
    storeOverride ?? getBrowserReviewInboxStore(),
  );

  const [evaluations, setEvaluations] = useState<
    readonly SharedReviewTargetEvaluation[]
  >([]);
  const [receipts, setReceipts] = useState<
    readonly PersistedReviewCoverageReceipt[]
  >([]);
  const [persistenceMode, setPersistenceModeState] =
    useState<ReviewInboxPersistenceMode>('ram-only');
  const [storeEpoch, setStoreEpoch] = useState<number>(0);
  const [ttlDays, setTtlDays] = useState<number>(REVIEW_INBOX_DEFAULT_TTL_DAYS);
  const [storeNotice, setStoreNotice] = useState<string | null>(null);
  const [storeError, setStoreError] = useState<string | null>(null);
  const [hydratedGeneration, setHydratedGeneration] = useState<string | null>(
    null,
  );

  const evaluationsRef = useRef(evaluations);
  evaluationsRef.current = evaluations;
  const receiptsRef = useRef(receipts);
  receiptsRef.current = receipts;
  const persistenceModeRef = useRef(persistenceMode);
  persistenceModeRef.current = persistenceMode;
  const storeEpochRef = useRef(storeEpoch);
  storeEpochRef.current = storeEpoch;
  const ttlDaysRef = useRef(ttlDays);
  ttlDaysRef.current = ttlDays;

  const persistIfOptedIn = useCallback(
    async (
      nextReceipts: readonly PersistedReviewCoverageReceipt[],
      nextSavedEvals: readonly SharedReviewTargetEvaluation[],
    ) => {
      const mode = persistenceModeRef.current;
      if (mode === 'ram-only') return;
      const writeRes = await storeRef.current.writeReceiptsAndProposals({
        expectedEpoch: storeEpochRef.current,
        receipts: nextReceipts,
        pendingSavedEvaluations:
          mode === 'receipts-and-pending-proposals'
            ? nextSavedEvals.filter((e) => e.identity.sourceKind === 'saved-lexicon')
            : undefined,
      });
      if (!writeRes.ok) {
        setStoreError(writeRes.errorMessage);
      } else {
        setStoreError(null);
      }
    },
    [],
  );

  const hydrateForSnapshot = useCallback(
    async (params: {
      readonly snapshot: LibrarySnapshot;
      readonly savedTargets: readonly SavedLexiconReviewTarget[];
    }) => {
      const readRes = await storeRef.current.read({
        activeLibraryGeneration: params.snapshot.libraryGeneration,
      });
      if (!readRes.ok) {
        setStoreError(readRes.errorMessage);
        return;
      }

      const { meta, receipts: loadedReceipts, pendingEvaluations } = readRes.data;
      setPersistenceModeState(meta.persistenceMode);
      persistenceModeRef.current = meta.persistenceMode;
      setStoreEpoch(meta.storeEpoch);
      storeEpochRef.current = meta.storeEpoch;
      setTtlDays(meta.ttlDays);
      ttlDaysRef.current = meta.ttlDays;
      setHydratedGeneration(params.snapshot.libraryGeneration);

      const reconciledReceipts = reconcileInboxReceiptsWithSnapshot({
        receipts: loadedReceipts,
        snapshot: params.snapshot,
      });

      setReceipts((prev) => {
        const merged = new Map<string, PersistedReviewCoverageReceipt>();
        for (const r of prev) {
          if (r.libraryGeneration === params.snapshot.libraryGeneration) {
            merged.set(r.receiptKey, r);
          }
        }
        for (const r of reconciledReceipts) {
          merged.set(r.receiptKey, r);
        }
        return Array.from(merged.values());
      });

      if (pendingEvaluations.length > 0) {
        const { freshEvaluations } = reconcilePendingSavedEvaluationsWithTargets({
          pendingRows: pendingEvaluations,
          currentTargets: params.savedTargets,
          activeLibraryGeneration: params.snapshot.libraryGeneration,
        });
        if (freshEvaluations.length > 0) {
          setEvaluations((prev) => {
            const merged = new Map<string, SharedReviewTargetEvaluation>();
            for (const ev of prev) {
              merged.set(`${ev.identity.sourceKind}::${ev.identity.targetId}`, ev);
            }
            for (const ev of freshEvaluations) {
              const key = `${ev.identity.sourceKind}::${ev.identity.targetId}`;
              if (!merged.has(key)) {
                merged.set(key, ev);
              }
            }
            return Array.from(merged.values());
          });
        }
      }
    },
    [],
  );

  const upsertEvaluations = useCallback(
    async (params: {
      readonly evaluations: readonly SharedReviewTargetEvaluation[];
      readonly queueStatus: ReviewInboxQueueStatus;
      readonly committedBatchIds?: readonly string[];
    }) => {
      if (params.evaluations.length === 0) return;

      const mergedMap = new Map<string, SharedReviewTargetEvaluation>();
      for (const ev of evaluationsRef.current) {
        mergedMap.set(`${ev.identity.sourceKind}::${ev.identity.targetId}`, ev);
      }
      for (const ev of params.evaluations) {
        mergedMap.set(`${ev.identity.sourceKind}::${ev.identity.targetId}`, ev);
      }
      const nextEvals = Array.from(mergedMap.values());
      setEvaluations(nextEvals);
      evaluationsRef.current = nextEvals;

      const allowProposals =
        persistenceModeRef.current === 'receipts-and-pending-proposals';
      const newReceipts = params.evaluations.map((ev) =>
        buildCoverageReceiptFromEvaluation({
          evaluation: ev,
          queueStatus: params.queueStatus,
          committedBatchIds: params.committedBatchIds,
          hasRetainedPendingProposals:
            allowProposals && ev.identity.sourceKind === 'saved-lexicon',
          ttlDays: ttlDaysRef.current,
        }),
      );

      const receiptMap = new Map<string, PersistedReviewCoverageReceipt>();
      for (const r of receiptsRef.current) {
        receiptMap.set(r.receiptKey, r);
      }
      for (const r of newReceipts) {
        receiptMap.set(r.receiptKey, r);
      }
      const nextReceipts = Array.from(receiptMap.values());
      setReceipts(nextReceipts);
      receiptsRef.current = nextReceipts;

      await persistIfOptedIn(newReceipts, params.evaluations);
    },
    [persistIfOptedIn],
  );

  const updateEvaluation = useCallback(
    async (params: {
      readonly sourceKind: ReviewTargetSourceKind;
      readonly targetId: string;
      readonly updater: (
        ev: SharedReviewTargetEvaluation,
      ) => SharedReviewTargetEvaluation;
    }) => {
      let updatedTarget: SharedReviewTargetEvaluation | null = null;
      const nextEvals = evaluationsRef.current.map((ev) => {
        if (
          ev.identity.sourceKind === params.sourceKind &&
          ev.identity.targetId === params.targetId
        ) {
          updatedTarget = params.updater(ev);
          return updatedTarget;
        }
        return ev;
      });
      if (!updatedTarget) return;
      setEvaluations(nextEvals);
      evaluationsRef.current = nextEvals;

      if (persistenceModeRef.current !== 'ram-only') {
        const targetEval: SharedReviewTargetEvaluation = updatedTarget;
        const receipt = buildCoverageReceiptFromEvaluation({
          evaluation: targetEval,
          queueStatus: targetEval.isFullyFieldCovered ? 'completed' : 'partial',
          hasRetainedPendingProposals:
            persistenceModeRef.current === 'receipts-and-pending-proposals' &&
            targetEval.identity.sourceKind === 'saved-lexicon',
          ttlDays: ttlDaysRef.current,
        });
        await persistIfOptedIn([receipt], [targetEval]);
      }
    },
    [persistIfOptedIn],
  );

  const replaceSourceEvaluations = useCallback(
    (params: {
      readonly sourceKind: ReviewTargetSourceKind;
      readonly evaluations: readonly SharedReviewTargetEvaluation[];
    }) => {
      setEvaluations((prev) => {
        const otherSources = prev.filter(
          (ev) => ev.identity.sourceKind !== params.sourceKind,
        );
        const next = [...otherSources, ...params.evaluations];
        evaluationsRef.current = next;
        return next;
      });
    },
    [],
  );

  const recordCanonicalCommitReceipt = useCallback(
    async (params: {
      readonly sourceKind: ReviewTargetSourceKind;
      readonly targetIds: readonly string[];
      readonly batchId: string;
      readonly committedRevision: number;
      readonly libraryGeneration: string;
    }) => {
      const targetSet = new Set(params.targetIds);
      const nextEvals = markEvaluationsApplicationStatus({
        evaluations: evaluationsRef.current,
        targetIds: targetSet,
        status: 'committed',
        appliedLibraryRevision: params.committedRevision,
      });
      setEvaluations(nextEvals);
      evaluationsRef.current = nextEvals;

      const updatedReceipts: PersistedReviewCoverageReceipt[] = [];
      const receiptMap = new Map<string, PersistedReviewCoverageReceipt>(
        receiptsRef.current.map((r) => [r.receiptKey, r]),
      );

      for (const ev of nextEvals) {
        if (
          ev.identity.sourceKind !== params.sourceKind ||
          !targetSet.has(ev.identity.targetId)
        ) {
          continue;
        }
        const key = formatReviewReceiptKey({
          sourceKind: ev.identity.sourceKind,
          libraryGeneration: params.libraryGeneration,
          targetId: ev.identity.targetId,
          reviewObjective: ev.objective,
        });
        const existing = receiptMap.get(key);
        const batchIds = Array.from(
          new Set([...(existing?.committedBatchIds ?? []), params.batchId]),
        );
        const updatedReceipt = buildCoverageReceiptFromEvaluation({
          evaluation: ev,
          queueStatus: ev.isFullyFieldCovered ? 'completed' : 'partial',
          committedBatchIds: batchIds,
          hasRetainedPendingProposals:
            persistenceModeRef.current === 'receipts-and-pending-proposals' &&
            ev.identity.sourceKind === 'saved-lexicon',
          ttlDays: ttlDaysRef.current,
        });
        receiptMap.set(key, updatedReceipt);
        updatedReceipts.push(updatedReceipt);
      }

      const nextReceipts = Array.from(receiptMap.values());
      setReceipts(nextReceipts);
      receiptsRef.current = nextReceipts;

      if (updatedReceipts.length > 0) {
        const changedSavedEvals = nextEvals.filter(
          (ev) =>
            ev.identity.sourceKind === 'saved-lexicon' &&
            targetSet.has(ev.identity.targetId),
        );
        await persistIfOptedIn(updatedReceipts, changedSavedEvals);
      }
    },
    [persistIfOptedIn],
  );

  const setPersistenceMode = useCallback(
    async (mode: ReviewInboxPersistenceMode) => {
      setStoreError(null);
      const res = await storeRef.current.setPersistenceMode({ mode });
      if (!res.ok) {
        setStoreError(res.errorMessage);
        return;
      }
      setPersistenceModeState(res.data.persistenceMode);
      persistenceModeRef.current = res.data.persistenceMode;
      setStoreEpoch(res.data.storeEpoch);
      storeEpochRef.current = res.data.storeEpoch;
      setTtlDays(res.data.ttlDays);
      ttlDaysRef.current = res.data.ttlDays;

      if (mode === 'ram-only') {
        setStoreNotice('Review storage set to RAM-only. Persisted local receipts and pending proposals were cleared.');
      } else if (mode === 'receipts-only') {
        setStoreNotice('Opt-in Receipts-Only mode enabled. Minimal coverage/commit receipts will persist locally; pending proposal text is never persisted.');
        if (receiptsRef.current.length > 0) {
          await storeRef.current.writeReceiptsAndProposals({
            expectedEpoch: res.data.storeEpoch,
            receipts: receiptsRef.current.map((r) => ({
              ...r,
              hasRetainedPendingProposals: false,
            })),
          });
        }
      } else {
        setStoreNotice('Opt-in Next-Day Continuation enabled. Minimal Saved Lexicon receipts and sanitized pending proposals will persist locally (no raw manuscripts or credentials).');
        const savedEvals = evaluationsRef.current.filter(
          (ev) => ev.identity.sourceKind === 'saved-lexicon',
        );
        const derivedReceipts =
          receiptsRef.current.length > 0
            ? receiptsRef.current
            : savedEvals.map((ev) =>
                buildCoverageReceiptFromEvaluation({
                  evaluation: ev,
                  queueStatus: ev.isFullyFieldCovered ? 'completed' : 'partial',
                  hasRetainedPendingProposals: true,
                  ttlDays: res.data.ttlDays,
                }),
              );
        if (derivedReceipts.length > 0 || savedEvals.length > 0) {
          await storeRef.current.writeReceiptsAndProposals({
            expectedEpoch: res.data.storeEpoch,
            receipts: derivedReceipts,
            pendingSavedEvaluations: savedEvals,
          });
        }
      }
    },
    [],
  );

  const clearPendingProposals = useCallback(async () => {
    const res = await storeRef.current.clearPendingProposals();
    if (!res.ok) {
      setStoreError(res.errorMessage);
      return;
    }
    setStoreEpoch(res.data.storeEpoch);
    storeEpochRef.current = res.data.storeEpoch;
    setReceipts((prev) =>
      prev.map((r) => ({ ...r, hasRetainedPendingProposals: false })),
    );
    setStoreNotice('Cleared retained pending proposals from local review store. Coverage receipts remain intact.');
  }, []);

  const clearCoverageReceipts = useCallback(async () => {
    const res = await storeRef.current.clearCoverageReceipts();
    if (!res.ok) {
      setStoreError(res.errorMessage);
      return;
    }
    setStoreEpoch(res.data.storeEpoch);
    storeEpochRef.current = res.data.storeEpoch;
    setReceipts([]);
    receiptsRef.current = [];
    setStoreNotice('Cleared review coverage receipts from local review store.');
  }, []);

  const clearAllStoreData = useCallback(async () => {
    const res = await storeRef.current.clearAll();
    if (!res.ok) {
      setStoreError(res.errorMessage);
      return;
    }
    setStoreEpoch(res.data.storeEpoch);
    storeEpochRef.current = res.data.storeEpoch;
    setEvaluations([]);
    evaluationsRef.current = [];
    setReceipts([]);
    receiptsRef.current = [];
    setStoreNotice('Cleared all in-memory and persisted local review Inbox state.');
  }, []);

  const buildExportReceipt = useCallback(
    (libraryGeneration: string): ReviewInboxExportReceiptV1 =>
      buildReviewInboxExportReceipt({
        libraryGeneration,
        persistenceMode: persistenceModeRef.current,
        receipts: receiptsRef.current,
      }),
    [],
  );

  const value = useMemo<ReviewInboxContextValue>(
    () => ({
      evaluations,
      receipts,
      persistenceMode,
      storeEpoch,
      ttlDays,
      storeNotice,
      storeError,
      hydratedGeneration,
      hydrateForSnapshot,
      upsertEvaluations,
      updateEvaluation,
      replaceSourceEvaluations,
      recordCanonicalCommitReceipt,
      setPersistenceMode,
      clearPendingProposals,
      clearCoverageReceipts,
      clearAllStoreData,
      buildExportReceipt,
    }),
    [
      evaluations,
      receipts,
      persistenceMode,
      storeEpoch,
      ttlDays,
      storeNotice,
      storeError,
      hydratedGeneration,
      hydrateForSnapshot,
      upsertEvaluations,
      updateEvaluation,
      replaceSourceEvaluations,
      recordCanonicalCommitReceipt,
      setPersistenceMode,
      clearPendingProposals,
      clearCoverageReceipts,
      clearAllStoreData,
      buildExportReceipt,
    ],
  );

  return (
    <ReviewInboxContext.Provider value={value}>
      {children}
    </ReviewInboxContext.Provider>
  );
}

export function useOptionalReviewInbox(): ReviewInboxContextValue | null {
  return useContext(ReviewInboxContext);
}
