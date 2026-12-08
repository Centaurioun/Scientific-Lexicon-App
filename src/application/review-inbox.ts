import {
  computeExpiryIso,
  formatReviewReceiptKey,
  REVIEW_INBOX_SCHEMA_VERSION,
  type PersistedPendingSavedReviewRow,
  type PersistedReviewCoverageReceipt,
  type ReviewInboxQueueStatus,
} from '@/domain/review-inbox-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import type {
  CanonicalApplicationReceiptStatus,
  ReviewFieldKind,
  ReviewObjective,
  ReviewTargetSourceKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import {
  computeSavedLexiconCoverageKey,
  type SavedLexiconReviewTarget,
} from './saved-lexicon-review';

/**
 * TF-AI-01 G02 — Shared AI Review Inbox Engine
 *
 * Unifies Discover and Saved Lexicon review state while preserving strictly orthogonal dimensions:
 * - Queue / AI execution state (`ready`, `queued`, `running`, `completed`, `failed`, `partial`, `unknown`, `cancelled`, `outdated`)
 * - Human decision state (`awaiting-human`, `partially-decided`, `fully-decided`, `deferred`)
 * - Canonical application state (`not-applied`, `staged`, `approved-pending-commit`, `committed`)
 *
 * Also handles:
 * - Next-day coverage exclusion signatures (`buildCoverageIndexFromInbox`)
 * - Crash-safe reconciliation of canonical commits against `snapshot.batches` without duplicate writes
 * - Truthful `"result-not-retained"` detection when only receipts survived reload
 */

export type InboxHumanDecisionBucket =
  | 'not-evaluated'
  | 'awaiting-human'
  | 'partially-decided'
  | 'fully-decided'
  | 'deferred'
  | 'result-not-retained';

export interface SharedReviewInboxItem {
  readonly itemKey: string; // `${sourceKind}::${targetId}`
  readonly sourceKind: ReviewTargetSourceKind;
  readonly targetId: string;
  readonly displaySurface: string;
  readonly reviewObjective: ReviewObjective;
  readonly queueStatus: ReviewInboxQueueStatus;
  readonly humanDecisionBucket: InboxHumanDecisionBucket;
  readonly canonicalApplicationStatus: CanonicalApplicationReceiptStatus;
  readonly appliedLibraryRevision?: number;
  readonly isOutdated: boolean;
  readonly outdatedReason?: string;
  readonly resultNotRetainedOnReload: boolean;
  readonly hasSuitabilityFlag: boolean;
  readonly hasUnresolvedFlag: boolean;
  readonly hasConflictOrProtectedWarning: boolean;
  readonly hasPartialCoverage: boolean;
  readonly missingFields: readonly ReviewFieldKind[];
  readonly pendingProposalCount: number;
  readonly acceptedUnappliedProposalCount: number;
  readonly evaluation?: SharedReviewTargetEvaluation;
  readonly receipt?: PersistedReviewCoverageReceipt;
}

export interface SharedReviewInboxCounts {
  readonly total: number;
  readonly ready: number;
  readonly queuedOrRunning: number;
  readonly awaitingHuman: number;
  readonly completed: number;
  readonly failedOrPartial: number;
  readonly unknownOrCancelled: number;
  readonly outdated: number;
  readonly resultNotRetained: number;
  readonly flagged: number;
  readonly unresolvedFlags: number;
  readonly conflicts: number;
  readonly partialCoverage: number;
  readonly unappliedApproved: number;
  readonly committed: number;
}

export interface SharedReviewInboxFilter {
  readonly sourceKind?: 'all' | ReviewTargetSourceKind;
  readonly queueBucket?:
    | 'all'
    | 'ready'
    | 'queued-running'
    | 'awaiting-human'
    | 'completed'
    | 'failed-partial'
    | 'unknown-cancelled'
    | 'outdated'
    | 'result-not-retained';
  readonly missingField?: 'all' | 'any-missing' | ReviewFieldKind;
  readonly flagFilter?: 'all' | 'flagged-only' | 'unresolved-flags';
  readonly onlyConflicts?: boolean;
  readonly onlyPartialCoverage?: boolean;
  readonly onlyPendingDecisions?: boolean;
  readonly onlyUnappliedApproved?: boolean;
  readonly query?: string;
}

/**
 * Converts a live `SharedReviewTargetEvaluation` into a minimal `PersistedReviewCoverageReceipt`
 * (strictly omitting raw manuscripts, prompts, and pending proposal text).
 */
export function buildCoverageReceiptFromEvaluation(params: {
  readonly evaluation: SharedReviewTargetEvaluation;
  readonly queueStatus: ReviewInboxQueueStatus;
  readonly committedBatchIds?: readonly string[];
  readonly hasRetainedPendingProposals?: boolean;
  readonly nowIso?: string;
  readonly ttlDays?: number;
}): PersistedReviewCoverageReceipt {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const ev = params.evaluation;
  const receiptKey = formatReviewReceiptKey({
    sourceKind: ev.identity.sourceKind,
    libraryGeneration: ev.identity.libraryGeneration,
    targetId: ev.identity.targetId,
    reviewObjective: ev.objective,
  });
  return {
    receiptKey,
    schemaVersion: REVIEW_INBOX_SCHEMA_VERSION,
    sourceKind: ev.identity.sourceKind,
    targetId: ev.identity.targetId,
    libraryGeneration: ev.identity.libraryGeneration,
    ...(ev.identity.conceptRevision !== undefined
      ? { conceptRevision: ev.identity.conceptRevision }
      : {}),
    contentDigest: ev.identity.contentDigest,
    reviewObjective: ev.objective,
    deepReview: ev.deepReview,
    providerId: ev.providerId,
    modelId: ev.modelId ?? 'local-rules-v1',
    requestedFields: [...(ev.requestedFields ?? [])],
    coveredFields: [...(ev.coveredFields ?? [])],
    isFullyFieldCovered: Boolean(ev.isFullyFieldCovered),
    queueStatus: params.queueStatus,
    canonicalApplicationStatus: ev.canonicalApplicationStatus ?? 'not-applied',
    committedBatchIds: [...(params.committedBatchIds ?? [])],
    ...(ev.appliedLibraryRevision !== undefined
      ? { appliedLibraryRevision: ev.appliedLibraryRevision }
      : {}),
    hasRetainedPendingProposals: Boolean(params.hasRetainedPendingProposals),
    updatedAtIso: nowIso,
    expiresAtIso: computeExpiryIso(nowIso, params.ttlDays),
  };
}

/**
 * Reconciles persisted review receipts against the authoritative canonical `LibrarySnapshot`
 * after reload or crash between stores:
 * - If a receipt references a `batchId` already committed in `snapshot.batches` (same generation),
 *   promotes `canonicalApplicationStatus` to `'committed'` with the exact `appliedRevision`
 *   without ever triggering a duplicate canonical write!
 * - Marks receipts belonging to a different `libraryGeneration` as `'outdated'`.
 */
export function reconcileInboxReceiptsWithSnapshot(params: {
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly snapshot: LibrarySnapshot;
}): readonly PersistedReviewCoverageReceipt[] {
  const batchById = new Map(
    params.snapshot.batches
      .filter((b) => b.generation === params.snapshot.libraryGeneration)
      .map((b) => [b.batchId, b]),
  );

  return params.receipts.map((receipt) => {
    if (receipt.libraryGeneration !== params.snapshot.libraryGeneration) {
      return {
        ...receipt,
        queueStatus: 'outdated' as const,
      };
    }

    if (receipt.canonicalApplicationStatus !== 'committed') {
      for (const batchId of receipt.committedBatchIds) {
        const committed = batchById.get(batchId);
        if (committed) {
          return {
            ...receipt,
            canonicalApplicationStatus: 'committed' as const,
            appliedLibraryRevision: committed.appliedRevision,
          };
        }
      }
    }

    return receipt;
  });
}

/**
 * Reconciles retained pending Saved Lexicon evaluations against the current `LibrarySnapshot`
 * and current `SavedLexiconReviewTarget` digests.
 * Marks any evaluation whose target concept is missing/inactive, whose `libraryGeneration`
 * differs, or whose `contentDigest` / `conceptRevision` changed as outdated (stale) so stale
 * proposals can never be silently applied.
 */
export function reconcilePendingSavedEvaluationsWithTargets(params: {
  readonly pendingRows: readonly PersistedPendingSavedReviewRow[];
  readonly currentTargets: readonly SavedLexiconReviewTarget[];
  readonly activeLibraryGeneration: string;
}): {
  readonly freshEvaluations: readonly SharedReviewTargetEvaluation[];
  readonly outdatedEvaluations: readonly SharedReviewTargetEvaluation[];
} {
  const targetById = new Map(params.currentTargets.map((t) => [t.conceptId, t]));
  const freshEvaluations: SharedReviewTargetEvaluation[] = [];
  const outdatedEvaluations: SharedReviewTargetEvaluation[] = [];

  for (const row of params.pendingRows) {
    const liveTarget = targetById.get(row.targetId);
    const isFresh =
      row.libraryGeneration === params.activeLibraryGeneration &&
      Boolean(liveTarget) &&
      liveTarget!.conceptRevision === row.conceptRevision &&
      liveTarget!.relevantContentDigest === row.contentDigest;

    if (isFresh) {
      freshEvaluations.push(row.evaluation);
    } else {
      outdatedEvaluations.push(row.evaluation);
    }
  }

  return { freshEvaluations, outdatedEvaluations };
}

/**
 * Builds the exact set of covered target signatures from both in-memory evaluations and
 * persisted coverage receipts (strictly requiring `isFullyFieldCovered === true`,
 * `queueStatus === 'completed'`, matching `libraryGeneration`, and non-outdated digest).
 * Used to exclude already-reviewed items when selecting the next batch (e.g., 300 today -> 200 new tomorrow).
 */
export function buildCoverageIndexFromInbox(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly currentSavedTargets: readonly SavedLexiconReviewTarget[];
  readonly activeLibraryGeneration: string;
}): ReadonlySet<string> {
  const covered = new Set<string>();
  const savedTargetById = new Map(params.currentSavedTargets.map((t) => [t.conceptId, t]));

  for (const ev of params.evaluations) {
    if (ev.identity.libraryGeneration !== params.activeLibraryGeneration) continue;
    if (!ev.isFullyFieldCovered) continue;
    if (ev.identity.sourceKind === 'saved-lexicon') {
      const live = savedTargetById.get(ev.identity.targetId);
      if (!live || live.relevantContentDigest !== ev.identity.contentDigest) continue;
      covered.add(
        computeSavedLexiconCoverageKey({
          conceptId: ev.identity.targetId,
          contentDigest: ev.identity.contentDigest,
          reviewObjective: ev.objective,
          requestedFields: ev.requestedFields ?? [],
        }),
      );
    }
  }

  for (const r of params.receipts) {
    if (r.libraryGeneration !== params.activeLibraryGeneration) continue;
    if (r.queueStatus !== 'completed' || !r.isFullyFieldCovered) continue;
    if (r.sourceKind === 'saved-lexicon') {
      const live = savedTargetById.get(r.targetId);
      if (!live || live.relevantContentDigest !== r.contentDigest) continue;
      covered.add(
        computeSavedLexiconCoverageKey({
          conceptId: r.targetId,
          contentDigest: r.contentDigest,
          reviewObjective: r.reviewObjective,
          requestedFields: r.requestedFields,
        }),
      );
    }
  }

  return covered;
}

function classifyHumanDecisionBucket(
  ev: SharedReviewTargetEvaluation | undefined,
  resultNotRetained: boolean,
): InboxHumanDecisionBucket {
  if (resultNotRetained) return 'result-not-retained';
  if (!ev) return 'not-evaluated';

  const actionable = ev.fieldProposals.filter(
    (fp) => fp.status === 'proposed' || fp.status === 'conflict-flagged',
  );
  if (actionable.length === 0) {
    return ev.suitability.classification !== 'suitable' &&
      ev.suitability.humanDecision === 'pending'
      ? 'awaiting-human'
      : 'fully-decided';
  }

  const pendingCount = actionable.filter((fp) => fp.humanDecision === 'pending').length;
  const deferredCount = actionable.filter((fp) => fp.humanDecision === 'defer').length;

  if (pendingCount === actionable.length) return 'awaiting-human';
  if (pendingCount === 0 && deferredCount === actionable.length) return 'deferred';
  if (pendingCount === 0 && deferredCount === 0) return 'fully-decided';
  return 'partially-decided';
}

/**
 * Projects a unified Shared AI Review Inbox over:
 * - Current Saved Lexicon targets
 * - Live in-memory evaluations (Saved Lexicon + Discover)
 * - Active queue packet statuses (queued / running / failed / unknown / cancelled)
 * - Persisted coverage receipts (including truthful `"result-not-retained"` after reload)
 */
export function projectSharedReviewInbox(params: {
  readonly savedTargets: readonly SavedLexiconReviewTarget[];
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly receipts: readonly PersistedReviewCoverageReceipt[];
  readonly activeQueueStatusByTargetId?: ReadonlyMap<string, ReviewInboxQueueStatus>;
  readonly activeLibraryGeneration: string;
  readonly activeObjective: ReviewObjective;
}): {
  readonly items: readonly SharedReviewInboxItem[];
  readonly counts: SharedReviewInboxCounts;
} {
  const evalByKey = new Map<string, SharedReviewTargetEvaluation>();
  for (const ev of params.evaluations) {
    evalByKey.set(`${ev.identity.sourceKind}::${ev.identity.targetId}`, ev);
  }

  const receiptByKey = new Map<string, PersistedReviewCoverageReceipt>();
  for (const r of params.receipts) {
    const key = `${r.sourceKind}::${r.targetId}`;
    const existing = receiptByKey.get(key);
    // Prefer receipt matching active objective, else latest updatedAtIso
    if (
      !existing ||
      (r.reviewObjective === params.activeObjective &&
        existing.reviewObjective !== params.activeObjective) ||
      r.updatedAtIso > existing.updatedAtIso
    ) {
      receiptByKey.set(key, r);
    }
  }

  const savedTargetById = new Map(params.savedTargets.map((t) => [t.conceptId, t]));
  const items: SharedReviewInboxItem[] = [];
  const seenKeys = new Set<string>();

  // 1. Saved Lexicon targets
  for (const target of params.savedTargets) {
    const key = `saved-lexicon::${target.conceptId}`;
    seenKeys.add(key);
    const ev = evalByKey.get(key);
    const receipt = receiptByKey.get(key);
    const liveQueue = params.activeQueueStatusByTargetId?.get(target.conceptId);

    let isOutdated = false;
    let outdatedReason: string | undefined;
    if (ev) {
      if (ev.identity.libraryGeneration !== params.activeLibraryGeneration) {
        isOutdated = true;
        outdatedReason = 'Library generation changed since review.';
      } else if (
        ev.identity.contentDigest !== target.relevantContentDigest ||
        (ev.identity.conceptRevision !== undefined &&
          ev.identity.conceptRevision !== target.conceptRevision)
      ) {
        isOutdated = true;
        outdatedReason = 'Concept fields changed after this review was produced.';
      }
    } else if (receipt) {
      if (receipt.libraryGeneration !== params.activeLibraryGeneration) {
        isOutdated = true;
        outdatedReason = 'Receipt belongs to a different library generation.';
      } else if (receipt.contentDigest !== target.relevantContentDigest) {
        isOutdated = true;
        outdatedReason = 'Concept fields changed since the last covered review receipt.';
      }
    }

    const resultNotRetainedOnReload = Boolean(
      !ev &&
        receipt &&
        receipt.queueStatus === 'completed' &&
        !receipt.hasRetainedPendingProposals &&
        receipt.canonicalApplicationStatus !== 'committed',
    );

    let queueStatus: ReviewInboxQueueStatus = 'ready';
    if (liveQueue) {
      queueStatus = liveQueue;
    } else if (isOutdated) {
      queueStatus = 'outdated';
    } else if (ev) {
      queueStatus = ev.isFullyFieldCovered ? 'completed' : 'partial';
    } else if (receipt) {
      queueStatus = receipt.queueStatus;
    }

    const canonicalApplicationStatus: CanonicalApplicationReceiptStatus =
      ev?.canonicalApplicationStatus ?? receipt?.canonicalApplicationStatus ?? 'not-applied';
    const appliedLibraryRevision =
      ev?.appliedLibraryRevision ?? receipt?.appliedLibraryRevision;

    const hasSuitabilityFlag = Boolean(
      (ev && ev.suitability.classification !== 'suitable') ||
        target.inDuplicateCluster ||
        target.homonymSiblingCount > 0,
    );
    const hasUnresolvedFlag = Boolean(
      ev &&
        ev.suitability.classification !== 'suitable' &&
        ev.suitability.humanDecision === 'pending',
    );
    const hasConflictOrProtectedWarning = Boolean(
      ev?.fieldProposals.some((fp) => fp.hasConflict || fp.isProtectedNotation) ||
        target.hasProtectedExpression,
    );
    const hasPartialCoverage = Boolean(
      (ev && !ev.isFullyFieldCovered) || (receipt && !receipt.isFullyFieldCovered),
    );
    const pendingProposalCount = ev
      ? ev.fieldProposals.filter(
          (fp) =>
            (fp.status === 'proposed' || fp.status === 'conflict-flagged') &&
            fp.humanDecision === 'pending',
        ).length
      : 0;
    const acceptedUnappliedProposalCount =
      ev && canonicalApplicationStatus !== 'committed'
        ? ev.fieldProposals.filter(
            (fp) => fp.humanDecision === 'accept' || fp.humanDecision === 'edit',
          ).length
        : 0;

    items.push({
      itemKey: key,
      sourceKind: 'saved-lexicon',
      targetId: target.conceptId,
      displaySurface: target.displaySurface,
      reviewObjective: ev?.objective ?? receipt?.reviewObjective ?? params.activeObjective,
      queueStatus,
      humanDecisionBucket: classifyHumanDecisionBucket(ev, resultNotRetainedOnReload),
      canonicalApplicationStatus,
      appliedLibraryRevision,
      isOutdated,
      outdatedReason,
      resultNotRetainedOnReload,
      hasSuitabilityFlag,
      hasUnresolvedFlag,
      hasConflictOrProtectedWarning,
      hasPartialCoverage,
      missingFields: target.missingFields,
      pendingProposalCount,
      acceptedUnappliedProposalCount,
      evaluation: ev,
      receipt,
    });
  }

  // 2. Discover (or any other) evaluations / receipts in the unified Inbox
  for (const [key, ev] of evalByKey.entries()) {
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const receipt = receiptByKey.get(key);
    const isOutdated = ev.identity.libraryGeneration !== params.activeLibraryGeneration;
    const queueStatus: ReviewInboxQueueStatus = isOutdated
      ? 'outdated'
      : ev.isFullyFieldCovered
        ? 'completed'
        : 'partial';
    const canonicalStatus = ev.canonicalApplicationStatus ?? 'not-applied';

    items.push({
      itemKey: key,
      sourceKind: ev.identity.sourceKind,
      targetId: ev.identity.targetId,
      displaySurface: ev.displaySurface,
      reviewObjective: ev.objective,
      queueStatus,
      humanDecisionBucket: classifyHumanDecisionBucket(ev, false),
      canonicalApplicationStatus: canonicalStatus,
      appliedLibraryRevision: ev.appliedLibraryRevision,
      isOutdated,
      outdatedReason: isOutdated ? 'Library generation changed.' : undefined,
      resultNotRetainedOnReload: false,
      hasSuitabilityFlag: ev.suitability.classification !== 'suitable',
      hasUnresolvedFlag:
        ev.suitability.classification !== 'suitable' &&
        ev.suitability.humanDecision === 'pending',
      hasConflictOrProtectedWarning: ev.fieldProposals.some(
        (fp) => fp.hasConflict || fp.isProtectedNotation,
      ),
      hasPartialCoverage: !ev.isFullyFieldCovered,
      missingFields: ev.fieldProposals
        .filter((fp) => fp.originalValue === null)
        .map((fp) => fp.fieldKind),
      pendingProposalCount: ev.fieldProposals.filter(
        (fp) =>
          (fp.status === 'proposed' || fp.status === 'conflict-flagged') &&
          fp.humanDecision === 'pending',
      ).length,
      acceptedUnappliedProposalCount:
        canonicalStatus !== 'committed'
          ? ev.fieldProposals.filter(
              (fp) => fp.humanDecision === 'accept' || fp.humanDecision === 'edit',
            ).length
          : 0,
      evaluation: ev,
      receipt,
    });
  }

  // Also surface orphan receipts (e.g. Discover receipts after reload where pending values were NOT retained)
  for (const [key, receipt] of receiptByKey.entries()) {
    if (seenKeys.has(key)) continue;
    if (receipt.sourceKind === 'saved-lexicon' && !savedTargetById.has(receipt.targetId)) {
      continue;
    }
    seenKeys.add(key);
    const isOutdated = receipt.libraryGeneration !== params.activeLibraryGeneration;
    const resultNotRetained =
      receipt.queueStatus === 'completed' &&
      !receipt.hasRetainedPendingProposals &&
      receipt.canonicalApplicationStatus !== 'committed';

    items.push({
      itemKey: key,
      sourceKind: receipt.sourceKind,
      targetId: receipt.targetId,
      displaySurface: `${receipt.sourceKind === 'discover-run' ? 'Discover' : 'Concept'} ${receipt.targetId}`,
      reviewObjective: receipt.reviewObjective,
      queueStatus: isOutdated ? 'outdated' : receipt.queueStatus,
      humanDecisionBucket: resultNotRetained ? 'result-not-retained' : 'not-evaluated',
      canonicalApplicationStatus: receipt.canonicalApplicationStatus,
      appliedLibraryRevision: receipt.appliedLibraryRevision,
      isOutdated,
      outdatedReason: isOutdated ? 'Library generation changed.' : undefined,
      resultNotRetainedOnReload: resultNotRetained,
      hasSuitabilityFlag: false,
      hasUnresolvedFlag: false,
      hasConflictOrProtectedWarning: false,
      hasPartialCoverage: !receipt.isFullyFieldCovered,
      missingFields: [],
      pendingProposalCount: 0,
      acceptedUnappliedProposalCount: 0,
      receipt,
    });
  }

  const counts: SharedReviewInboxCounts = {
    total: items.length,
    ready: items.filter((i) => i.queueStatus === 'ready').length,
    queuedOrRunning: items.filter(
      (i) => i.queueStatus === 'queued' || i.queueStatus === 'running',
    ).length,
    awaitingHuman: items.filter(
      (i) =>
        i.humanDecisionBucket === 'awaiting-human' ||
        i.humanDecisionBucket === 'partially-decided',
    ).length,
    completed: items.filter((i) => i.queueStatus === 'completed').length,
    failedOrPartial: items.filter(
      (i) => i.queueStatus === 'failed' || i.queueStatus === 'partial',
    ).length,
    unknownOrCancelled: items.filter(
      (i) => i.queueStatus === 'unknown' || i.queueStatus === 'cancelled',
    ).length,
    outdated: items.filter((i) => i.isOutdated || i.queueStatus === 'outdated').length,
    resultNotRetained: items.filter((i) => i.resultNotRetainedOnReload).length,
    flagged: items.filter((i) => i.hasSuitabilityFlag).length,
    unresolvedFlags: items.filter((i) => i.hasUnresolvedFlag).length,
    conflicts: items.filter((i) => i.hasConflictOrProtectedWarning).length,
    partialCoverage: items.filter((i) => i.hasPartialCoverage).length,
    unappliedApproved: items.filter((i) => i.acceptedUnappliedProposalCount > 0).length,
    committed: items.filter((i) => i.canonicalApplicationStatus === 'committed').length,
  };

  return { items, counts };
}

/**
 * Applies strictly orthogonal Shared Review Inbox filters without mutating the underlying items.
 */
export function filterSharedReviewInboxItems(
  items: readonly SharedReviewInboxItem[],
  filter: SharedReviewInboxFilter,
): readonly SharedReviewInboxItem[] {
  const q = filter.query?.trim().toLowerCase() ?? '';
  return items.filter((item) => {
    if (filter.sourceKind && filter.sourceKind !== 'all' && item.sourceKind !== filter.sourceKind) {
      return false;
    }
    if (filter.queueBucket && filter.queueBucket !== 'all') {
      switch (filter.queueBucket) {
        case 'ready':
          if (item.queueStatus !== 'ready') return false;
          break;
        case 'queued-running':
          if (item.queueStatus !== 'queued' && item.queueStatus !== 'running') return false;
          break;
        case 'awaiting-human':
          if (
            item.humanDecisionBucket !== 'awaiting-human' &&
            item.humanDecisionBucket !== 'partially-decided'
          ) {
            return false;
          }
          break;
        case 'completed':
          if (item.queueStatus !== 'completed') return false;
          break;
        case 'failed-partial':
          if (item.queueStatus !== 'failed' && item.queueStatus !== 'partial') return false;
          break;
        case 'unknown-cancelled':
          if (item.queueStatus !== 'unknown' && item.queueStatus !== 'cancelled') return false;
          break;
        case 'outdated':
          if (!item.isOutdated && item.queueStatus !== 'outdated') return false;
          break;
        case 'result-not-retained':
          if (!item.resultNotRetainedOnReload) return false;
          break;
      }
    }
    if (filter.missingField && filter.missingField !== 'all') {
      if (filter.missingField === 'any-missing') {
        if (item.missingFields.length === 0) return false;
      } else if (!item.missingFields.includes(filter.missingField)) {
        return false;
      }
    }
    if (filter.flagFilter === 'flagged-only' && !item.hasSuitabilityFlag) return false;
    if (filter.flagFilter === 'unresolved-flags' && !item.hasUnresolvedFlag) return false;
    if (filter.onlyConflicts && !item.hasConflictOrProtectedWarning) return false;
    if (filter.onlyPartialCoverage && !item.hasPartialCoverage) return false;
    if (filter.onlyPendingDecisions && item.pendingProposalCount === 0) return false;
    if (filter.onlyUnappliedApproved && item.acceptedUnappliedProposalCount === 0) return false;
    if (q && !item.displaySurface.toLowerCase().includes(q) && !item.targetId.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });
}
