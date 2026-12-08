'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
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
  applyCommittedBatchToReceipt,
  attachPlannedCanonicalBatchesToReceipt,
  buildCoverageReceiptFromEvaluation,
  reconcileInboxReceiptsWithSnapshot,
  reconcilePendingSavedEvaluationsWithTargets,
} from '@/application/review-inbox';
import type { SavedLexiconReviewTarget } from '@/application/saved-lexicon-review';
import type { SharedReviewBatchGroup } from '@/application/shared-terminology-review';
import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
} from '@/domain/canonical-audit-ownership';
import {
  formatReviewReceiptKey,
  REVIEW_INBOX_DEFAULT_TTL_DAYS,
  type PersistedReviewCoverageReceipt,
  type PersistedTargetExpectedOpSpec,
  type ReviewInboxExportReceiptV1,
  type ReviewInboxPersistenceMode,
  type ReviewInboxQueueStatus,
  type ReviewInboxStoreSyncEvent,
} from '@/domain/review-inbox-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import type {
  CanonicalApplicationReceiptStatus,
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
  readonly registerApprovedCanonicalPlan: (params: {
    readonly sourceKind: ReviewTargetSourceKind;
    readonly batchGroups: readonly SharedReviewBatchGroup[];
    readonly libraryGeneration: string;
    readonly snapshot?: LibrarySnapshot;
  }) => Promise<void>;
  readonly recordCanonicalCommitReceipt: (params: {
    readonly sourceKind: ReviewTargetSourceKind;
    readonly targetIds: readonly string[];
    readonly batchId: string;
    readonly canonicalProposalDigest?: string;
    readonly batchTotalOpCount?: number;
    readonly committedRevision: number;
    readonly libraryGeneration: string;
    readonly committedOpIdsByTarget?: Readonly<Record<string, readonly string[]>>;
    readonly committedExpectedOpsByTarget?: Readonly<
      Record<string, readonly PersistedTargetExpectedOpSpec[]>
    >;
    readonly committedProposalIdsByTarget?: Readonly<Record<string, readonly string[]>>;
  }) => Promise<void>;
  readonly markCanonicalPlanStopped: (params: {
    readonly sourceKind: ReviewTargetSourceKind;
    readonly targetIds: readonly string[];
    readonly reasonKind: 'failed-or-cancelled' | 'stale-revision';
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
  const hydratedGenerationRef = useRef<string | null>(hydratedGeneration);
  hydratedGenerationRef.current = hydratedGeneration;

  // Monotonic sequence counters prevent stale async hydration from overwriting newer mutations
  // or resurrecting records deleted in this tab or another browser tab.
  const hydrationSeqRef = useRef(0);
  const mutationSeqRef = useRef(0);

  // G02-F04: Cross-tab deletion and mode downgrade synchronization
  useEffect(() => {
    const store = storeRef.current;
    if (!store.subscribe) return;
    return store.subscribe((event: ReviewInboxStoreSyncEvent) => {
      mutationSeqRef.current += 1;
      setStoreEpoch(event.storeEpoch);
      storeEpochRef.current = event.storeEpoch;
      setPersistenceModeState(event.persistenceMode);
      persistenceModeRef.current = event.persistenceMode;

      if (event.kind === 'cleared-all') {
        setEvaluations([]);
        evaluationsRef.current = [];
        setReceipts([]);
        receiptsRef.current = [];
        setStoreNotice('Local review Inbox state was cleared in another tab.');
      } else if (event.kind === 'cleared-receipts') {
        setReceipts([]);
        receiptsRef.current = [];
        setStoreNotice('Coverage receipts were cleared in another tab.');
      } else if (event.kind === 'cleared-pending') {
        const nextReceipts = receiptsRef.current.map((r) => ({
          ...r,
          hasRetainedPendingProposals: false,
        }));
        setReceipts(nextReceipts);
        receiptsRef.current = nextReceipts;
        const nextEvals = evaluationsRef.current.filter(
          (ev) =>
            ev.identity.sourceKind !== 'saved-lexicon' ||
            ev.canonicalApplicationStatus === 'committed',
        );
        setEvaluations(nextEvals);
        evaluationsRef.current = nextEvals;
        setStoreNotice(
          'Retained pending proposals were cleared in another tab. Coverage receipts remain intact.',
        );
      } else if (event.kind === 'mode-changed') {
        if (event.persistenceMode === 'ram-only') {
          const nextReceipts = receiptsRef.current.map((r) => ({
            ...r,
            hasRetainedPendingProposals: false,
          }));
          setReceipts(nextReceipts);
          receiptsRef.current = nextReceipts;
          setStoreNotice(
            'Review storage mode changed to RAM-only in another tab. Persisted local review data was cleared.',
          );
        } else if (event.persistenceMode === 'receipts-only') {
          const nextReceipts = receiptsRef.current.map((r) => ({
            ...r,
            hasRetainedPendingProposals: false,
          }));
          setReceipts(nextReceipts);
          receiptsRef.current = nextReceipts;
          const nextEvals = evaluationsRef.current.filter(
            (ev) =>
              ev.identity.sourceKind !== 'saved-lexicon' ||
              ev.canonicalApplicationStatus === 'committed',
          );
          setEvaluations(nextEvals);
          evaluationsRef.current = nextEvals;
          setStoreNotice(
            'Review storage mode changed to Receipts-Only in another tab. Retained pending proposals were cleared.',
          );
        }
      }
    });
  }, []);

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
        if (writeRes.errorCode === 'EPOCH_CONFLICT') {
          // Resync mode/epoch if another tab cleared or changed persistence mode concurrently
          const latestRead = await storeRef.current.read({
            activeLibraryGeneration: hydratedGenerationRef.current ?? 'none',
          });
          if (latestRead.ok) {
            setPersistenceModeState(latestRead.data.meta.persistenceMode);
            persistenceModeRef.current = latestRead.data.meta.persistenceMode;
            setStoreEpoch(latestRead.data.meta.storeEpoch);
            storeEpochRef.current = latestRead.data.meta.storeEpoch;
          }
        }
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
      const seq = ++hydrationSeqRef.current;
      const startMutationSeq = mutationSeqRef.current;

      const readRes = await storeRef.current.read({
        activeLibraryGeneration: params.snapshot.libraryGeneration,
      });
      if (
        seq !== hydrationSeqRef.current ||
        startMutationSeq !== mutationSeqRef.current
      ) {
        return;
      }
      if (!readRes.ok) {
        setStoreError(readRes.errorMessage);
        return;
      }

      const {
        meta,
        receipts: loadedReceipts,
        pendingEvaluations,
        discardedCorruptedCount,
      } = readRes.data;
      setPersistenceModeState(meta.persistenceMode);
      persistenceModeRef.current = meta.persistenceMode;
      setStoreEpoch(meta.storeEpoch);
      storeEpochRef.current = meta.storeEpoch;
      setTtlDays(meta.ttlDays);
      ttlDaysRef.current = meta.ttlDays;
      setHydratedGeneration(params.snapshot.libraryGeneration);
      hydratedGenerationRef.current = params.snapshot.libraryGeneration;

      if (discardedCorruptedCount > 0) {
        setStoreNotice(
          `Safely discarded ${discardedCorruptedCount} malformed or incompatible local review record(s). Canonical library data was unaffected.`,
        );
      }

      const reconciledReceipts = reconcileInboxReceiptsWithSnapshot({
        receipts: loadedReceipts,
        snapshot: params.snapshot,
      });

      const reconciledBySourceTarget = new Map<string, PersistedReviewCoverageReceipt>();
      for (const r of reconciledReceipts) {
        reconciledBySourceTarget.set(`${r.sourceKind}::${r.targetId}`, r);
      }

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
        const next = Array.from(merged.values());
        receiptsRef.current = next;
        return next;
      });

      const { freshEvaluations } =
        pendingEvaluations.length > 0
          ? reconcilePendingSavedEvaluationsWithTargets({
              pendingRows: pendingEvaluations,
              currentTargets: params.savedTargets,
              activeLibraryGeneration: params.snapshot.libraryGeneration,
            })
          : { freshEvaluations: [] as readonly SharedReviewTargetEvaluation[] };

      setEvaluations((prev) => {
        const merged = new Map<string, SharedReviewTargetEvaluation>();
        for (const ev of prev) {
          const key = `${ev.identity.sourceKind}::${ev.identity.targetId}`;
          const rec = reconciledBySourceTarget.get(key);
          if (rec) {
            merged.set(key, {
              ...ev,
              canonicalApplicationStatus: rec.canonicalApplicationStatus,
              appliedLibraryRevision: rec.appliedLibraryRevision,
            });
          } else {
            merged.set(key, ev);
          }
        }
        for (const ev of freshEvaluations) {
          const key = `${ev.identity.sourceKind}::${ev.identity.targetId}`;
          if (!merged.has(key)) {
            const rec = reconciledBySourceTarget.get(key);
            merged.set(
              key,
              rec
                ? {
                    ...ev,
                    canonicalApplicationStatus: rec.canonicalApplicationStatus,
                    appliedLibraryRevision: rec.appliedLibraryRevision,
                  }
                : ev,
            );
          }
        }
        const next = Array.from(merged.values());
        evaluationsRef.current = next;
        return next;
      });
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
      mutationSeqRef.current += 1;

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
      const existingByKey = new Map(
        receiptsRef.current.map((r) => [r.receiptKey, r]),
      );
      const newReceipts = params.evaluations.map((ev) => {
        const key = formatReviewReceiptKey({
          sourceKind: ev.identity.sourceKind,
          libraryGeneration: ev.identity.libraryGeneration,
          targetId: ev.identity.targetId,
          reviewObjective: ev.objective,
        });
        const prev = existingByKey.get(key);
        const sameDigest = prev && prev.contentDigest === ev.identity.contentDigest;
        return buildCoverageReceiptFromEvaluation({
          evaluation: ev,
          queueStatus: params.queueStatus,
          committedBatchIds:
            params.committedBatchIds ?? (sameDigest ? prev.committedBatchIds : undefined),
          pendingBatchIds: sameDigest ? prev.pendingBatchIds : undefined,
          expectedOpIds: sameDigest ? prev.expectedOpIds : undefined,
          appliedOpIds: sameDigest ? prev.appliedOpIds : undefined,
          approvedProposalIds: sameDigest ? prev.approvedProposalIds : undefined,
          appliedProposalIds: sameDigest ? prev.appliedProposalIds : undefined,
          batchReceipts: sameDigest ? prev.batchReceipts : undefined,
          hasRetainedPendingProposals:
            allowProposals && ev.identity.sourceKind === 'saved-lexicon',
          ttlDays: ttlDaysRef.current,
        });
      });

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
      mutationSeqRef.current += 1;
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
        const key = formatReviewReceiptKey({
          sourceKind: targetEval.identity.sourceKind,
          libraryGeneration: targetEval.identity.libraryGeneration,
          targetId: targetEval.identity.targetId,
          reviewObjective: targetEval.objective,
        });
        const prev = receiptsRef.current.find((r) => r.receiptKey === key);
        const receipt = buildCoverageReceiptFromEvaluation({
          evaluation: targetEval,
          queueStatus: targetEval.isFullyFieldCovered ? 'completed' : 'partial',
          committedBatchIds: prev?.committedBatchIds,
          pendingBatchIds: prev?.pendingBatchIds,
          expectedOpIds: prev?.expectedOpIds,
          appliedOpIds: prev?.appliedOpIds,
          approvedProposalIds: prev?.approvedProposalIds,
          appliedProposalIds: prev?.appliedProposalIds,
          batchReceipts: prev?.batchReceipts,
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
      mutationSeqRef.current += 1;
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

  const registerApprovedCanonicalPlan = useCallback(
    async (params: {
      readonly sourceKind: ReviewTargetSourceKind;
      readonly batchGroups: readonly SharedReviewBatchGroup[];
      readonly libraryGeneration: string;
      readonly snapshot?: LibrarySnapshot;
    }) => {
      if (params.batchGroups.length === 0) return;
      mutationSeqRef.current += 1;

      const specsByTarget = new Map<
        string,
        Array<{
          readonly batchId: string;
          readonly canonicalProposalDigest: string;
          readonly batchTotalOpCount: number;
          readonly opIds: readonly string[];
          readonly expectedOps: readonly PersistedTargetExpectedOpSpec[];
          readonly proposalIds: readonly string[];
        }>
      >();

      for (const group of params.batchGroups) {
        const canonicalProposalDigest = computeCanonicalProposalDigestSync(
          group.batchPayload,
        );
        const allBatchOps = buildExpectedCanonicalOpSpecs(
          group.batchPayload,
          params.snapshot,
        );
        const opSpecById = new Map(allBatchOps.map((o) => [o.opId, o]));

        for (const targetId of group.targetIds) {
          const spec = group.targetOpSpecs?.[targetId];
          const targetOpIds = spec?.opIds ?? [];
          const targetExpectedOps: PersistedTargetExpectedOpSpec[] = [];
          for (const opId of targetOpIds) {
            const matched = opSpecById.get(opId);
            if (matched) {
              targetExpectedOps.push({
                opId: matched.opId,
                kind: matched.kind,
                recordIds: [...matched.recordIds],
              });
            }
          }
          const list = specsByTarget.get(targetId) ?? [];
          list.push({
            batchId: group.batchPayload.batchId,
            canonicalProposalDigest,
            batchTotalOpCount: group.batchPayload.ops.length,
            opIds: targetOpIds,
            expectedOps: targetExpectedOps,
            proposalIds: spec?.proposalIds ?? [],
          });
          specsByTarget.set(targetId, list);
        }
      }

      const receiptMap = new Map<string, PersistedReviewCoverageReceipt>(
        receiptsRef.current.map((r) => [r.receiptKey, r]),
      );
      const updatedReceipts: PersistedReviewCoverageReceipt[] = [];
      const statusByTargetId = new Map<string, CanonicalApplicationReceiptStatus>();

      for (const ev of evaluationsRef.current) {
        if (ev.identity.sourceKind !== params.sourceKind) continue;
        const specs = specsByTarget.get(ev.identity.targetId);
        if (!specs || specs.length === 0) continue;

        const key = formatReviewReceiptKey({
          sourceKind: ev.identity.sourceKind,
          libraryGeneration: params.libraryGeneration,
          targetId: ev.identity.targetId,
          reviewObjective: ev.objective,
        });
        const baseReceipt =
          receiptMap.get(key) ??
          buildCoverageReceiptFromEvaluation({
            evaluation: ev,
            queueStatus: ev.isFullyFieldCovered ? 'completed' : 'partial',
            hasRetainedPendingProposals:
              persistenceModeRef.current === 'receipts-and-pending-proposals' &&
              ev.identity.sourceKind === 'saved-lexicon',
            ttlDays: ttlDaysRef.current,
          });

        const plannedReceipt = attachPlannedCanonicalBatchesToReceipt({
          receipt: baseReceipt,
          targetBatchSpecs: specs,
        });
        receiptMap.set(key, plannedReceipt);
        updatedReceipts.push(plannedReceipt);
        statusByTargetId.set(ev.identity.targetId, plannedReceipt.canonicalApplicationStatus);
      }

      const nextEvals = evaluationsRef.current.map((ev) => {
        if (ev.identity.sourceKind !== params.sourceKind) return ev;
        const nextStatus = statusByTargetId.get(ev.identity.targetId);
        if (!nextStatus) return ev;
        return {
          ...ev,
          canonicalApplicationStatus: nextStatus,
        };
      });

      setEvaluations(nextEvals);
      evaluationsRef.current = nextEvals;
      const nextReceipts = Array.from(receiptMap.values());
      setReceipts(nextReceipts);
      receiptsRef.current = nextReceipts;

      if (updatedReceipts.length > 0) {
        const changedSavedEvals = nextEvals.filter(
          (ev) =>
            ev.identity.sourceKind === 'saved-lexicon' &&
            specsByTarget.has(ev.identity.targetId),
        );
        await persistIfOptedIn(updatedReceipts, changedSavedEvals);
      }
    },
    [persistIfOptedIn],
  );

  const recordCanonicalCommitReceipt = useCallback(
    async (params: {
      readonly sourceKind: ReviewTargetSourceKind;
      readonly targetIds: readonly string[];
      readonly batchId: string;
      readonly canonicalProposalDigest?: string;
      readonly batchTotalOpCount?: number;
      readonly committedRevision: number;
      readonly libraryGeneration: string;
      readonly committedOpIdsByTarget?: Readonly<Record<string, readonly string[]>>;
      readonly committedExpectedOpsByTarget?: Readonly<
        Record<string, readonly PersistedTargetExpectedOpSpec[]>
      >;
      readonly committedProposalIdsByTarget?: Readonly<Record<string, readonly string[]>>;
    }) => {
      mutationSeqRef.current += 1;
      const targetSet = new Set(params.targetIds);
      const receiptMap = new Map<string, PersistedReviewCoverageReceipt>(
        receiptsRef.current.map((r) => [r.receiptKey, r]),
      );
      const updatedReceipts: PersistedReviewCoverageReceipt[] = [];
      const nextStatusByTargetId = new Map<
        string,
        {
          readonly status: CanonicalApplicationReceiptStatus;
          readonly revision: number | undefined;
        }
      >();

      for (const ev of evaluationsRef.current) {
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
        const existing =
          receiptMap.get(key) ??
          buildCoverageReceiptFromEvaluation({
            evaluation: ev,
            queueStatus: ev.isFullyFieldCovered ? 'completed' : 'partial',
            hasRetainedPendingProposals:
              persistenceModeRef.current === 'receipts-and-pending-proposals' &&
              ev.identity.sourceKind === 'saved-lexicon',
            ttlDays: ttlDaysRef.current,
          });

        const updatedReceipt = applyCommittedBatchToReceipt({
          receipt: existing,
          batchId: params.batchId,
          canonicalProposalDigest: params.canonicalProposalDigest,
          expectedAppliedRevision: params.committedRevision,
          batchTotalOpCount: params.batchTotalOpCount,
          committedOpIds: params.committedOpIdsByTarget?.[ev.identity.targetId],
          committedExpectedOps:
            params.committedExpectedOpsByTarget?.[ev.identity.targetId],
          committedProposalIds:
            params.committedProposalIdsByTarget?.[ev.identity.targetId],
          committedRevision: params.committedRevision,
        });
        receiptMap.set(key, updatedReceipt);
        updatedReceipts.push(updatedReceipt);
        nextStatusByTargetId.set(ev.identity.targetId, {
          status: updatedReceipt.canonicalApplicationStatus,
          revision: updatedReceipt.appliedLibraryRevision,
        });
      }

      const nextEvals = evaluationsRef.current.map((ev) => {
        if (ev.identity.sourceKind !== params.sourceKind) return ev;
        const info = nextStatusByTargetId.get(ev.identity.targetId);
        if (!info) return ev;
        return {
          ...ev,
          canonicalApplicationStatus: info.status,
          appliedLibraryRevision: info.revision ?? params.committedRevision,
        };
      });

      setEvaluations(nextEvals);
      evaluationsRef.current = nextEvals;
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

  const markCanonicalPlanStopped = useCallback(
    async (params: {
      readonly sourceKind: ReviewTargetSourceKind;
      readonly targetIds: readonly string[];
      readonly reasonKind: 'failed-or-cancelled' | 'stale-revision';
      readonly libraryGeneration: string;
    }) => {
      if (params.targetIds.length === 0) return;
      mutationSeqRef.current += 1;
      const targetSet = new Set(params.targetIds);
      const receiptMap = new Map<string, PersistedReviewCoverageReceipt>(
        receiptsRef.current.map((r) => [r.receiptKey, r]),
      );
      const updatedReceipts: PersistedReviewCoverageReceipt[] = [];
      const nextStatusByTargetId = new Map<string, CanonicalApplicationReceiptStatus>();
      const nowIso = new Date().toISOString();

      for (const ev of evaluationsRef.current) {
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
        if (!existing) {
          nextStatusByTargetId.set(ev.identity.targetId, params.reasonKind);
          continue;
        }
        const hasPartialCommit =
          existing.committedBatchIds.length > 0 ||
          (existing.appliedOpIds?.length ?? 0) > 0;
        const nextStatus: CanonicalApplicationReceiptStatus = hasPartialCommit
          ? 'partial-commit'
          : params.reasonKind;
        const nextBatchReceipts = (existing.batchReceipts ?? []).map((br) =>
          br.status === 'pending' ? { ...br, status: params.reasonKind } : br,
        );
        const updated: PersistedReviewCoverageReceipt = {
          ...existing,
          canonicalApplicationStatus: nextStatus,
          ...(nextBatchReceipts.length > 0 ? { batchReceipts: nextBatchReceipts } : {}),
          updatedAtIso: nowIso,
        };
        receiptMap.set(key, updated);
        updatedReceipts.push(updated);
        nextStatusByTargetId.set(ev.identity.targetId, nextStatus);
      }

      const nextEvals = evaluationsRef.current.map((ev) => {
        if (ev.identity.sourceKind !== params.sourceKind) return ev;
        const nextStatus = nextStatusByTargetId.get(ev.identity.targetId);
        if (!nextStatus) return ev;
        return {
          ...ev,
          canonicalApplicationStatus: nextStatus,
        };
      });

      setEvaluations(nextEvals);
      evaluationsRef.current = nextEvals;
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
      mutationSeqRef.current += 1;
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
        const nextReceipts = receiptsRef.current.map((r) => ({
          ...r,
          hasRetainedPendingProposals: false,
        }));
        setReceipts(nextReceipts);
        receiptsRef.current = nextReceipts;
        setStoreNotice('Review storage set to RAM-only. Persisted local receipts and pending proposals were cleared.');
      } else if (mode === 'receipts-only') {
        const nextReceipts = receiptsRef.current.map((r) => ({
          ...r,
          hasRetainedPendingProposals: false,
        }));
        setReceipts(nextReceipts);
        receiptsRef.current = nextReceipts;
        setStoreNotice('Opt-in Receipts-Only mode enabled. Minimal coverage/commit receipts will persist locally; pending proposal text is never persisted.');
        if (nextReceipts.length > 0) {
          const writeRes = await storeRef.current.writeReceiptsAndProposals({
            expectedEpoch: res.data.storeEpoch,
            receipts: nextReceipts,
          });
          if (!writeRes.ok) {
            setStoreError(writeRes.errorMessage);
          }
        }
      } else {
        setStoreNotice('Opt-in Next-Day Continuation enabled. Minimal Saved Lexicon receipts and sanitized pending proposals will persist locally (no raw manuscripts or credentials).');
        const savedEvals = evaluationsRef.current.filter(
          (ev) => ev.identity.sourceKind === 'saved-lexicon',
        );
        const derivedReceipts =
          receiptsRef.current.length > 0
            ? receiptsRef.current.map((r) => ({
                ...r,
                hasRetainedPendingProposals:
                  r.sourceKind === 'saved-lexicon' &&
                  savedEvals.some((ev) => ev.identity.targetId === r.targetId),
              }))
            : savedEvals.map((ev) =>
                buildCoverageReceiptFromEvaluation({
                  evaluation: ev,
                  queueStatus: ev.isFullyFieldCovered ? 'completed' : 'partial',
                  hasRetainedPendingProposals: true,
                  ttlDays: res.data.ttlDays,
                }),
              );
        setReceipts(derivedReceipts);
        receiptsRef.current = derivedReceipts;
        if (derivedReceipts.length > 0 || savedEvals.length > 0) {
          const writeRes = await storeRef.current.writeReceiptsAndProposals({
            expectedEpoch: res.data.storeEpoch,
            receipts: derivedReceipts,
            pendingSavedEvaluations: savedEvals,
          });
          if (!writeRes.ok) {
            setStoreError(writeRes.errorMessage);
          }
        }
      }
    },
    [],
  );

  const clearPendingProposals = useCallback(async () => {
    mutationSeqRef.current += 1;
    const res = await storeRef.current.clearPendingProposals();
    if (!res.ok) {
      setStoreError(res.errorMessage);
      return;
    }
    setStoreEpoch(res.data.storeEpoch);
    storeEpochRef.current = res.data.storeEpoch;
    const nextReceipts = receiptsRef.current.map((r) => ({
      ...r,
      hasRetainedPendingProposals: false,
    }));
    setReceipts(nextReceipts);
    receiptsRef.current = nextReceipts;
    // Remove unapplied saved-lexicon evaluations from active session memory too so they
    // truthfully appear as `result-not-retained` and cannot be resurrected by later writes.
    const nextEvals = evaluationsRef.current.filter(
      (ev) =>
        ev.identity.sourceKind !== 'saved-lexicon' ||
        ev.canonicalApplicationStatus === 'committed',
    );
    setEvaluations(nextEvals);
    evaluationsRef.current = nextEvals;
    setStoreNotice('Cleared retained pending proposals from local review store. Coverage receipts remain intact.');
  }, []);

  const clearCoverageReceipts = useCallback(async () => {
    mutationSeqRef.current += 1;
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
    mutationSeqRef.current += 1;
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
      registerApprovedCanonicalPlan,
      recordCanonicalCommitReceipt,
      markCanonicalPlanStopped,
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
      registerApprovedCanonicalPlan,
      recordCanonicalCommitReceipt,
      markCanonicalPlanStopped,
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

