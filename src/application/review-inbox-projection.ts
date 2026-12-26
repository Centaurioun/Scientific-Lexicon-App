import type {
  PersistedReviewCoverageReceipt,
  ReviewInboxQueueStatus,
} from '@/domain/review-inbox-persistence';
import type {
  CanonicalApplicationReceiptStatus,
  ReviewObjective,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import type { SavedLexiconReviewTarget } from './saved-lexicon-review';
import type {
  InboxHumanDecisionBucket,
  SharedReviewInboxCounts,
  SharedReviewInboxItem,
} from './review-inbox-projection-types';

function hasActiveFieldConflictOrProtectedWarning(
  fp: SharedReviewTargetEvaluation['fieldProposals'][number],
): boolean {
  if (fp.hasConflict) return true;
  if (!fp.isProtectedNotation) return false;
  return fp.status === 'proposed' || fp.status === 'conflict-flagged';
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

function buildLatestReceiptMap(
  receipts: readonly PersistedReviewCoverageReceipt[],
  activeObjective: ReviewObjective,
): Map<string, PersistedReviewCoverageReceipt> {
  const receiptByKey = new Map<string, PersistedReviewCoverageReceipt>();
  for (const r of receipts) {
    const key = `${r.sourceKind}::${r.targetId}`;
    const existing = receiptByKey.get(key);
    if (
      !existing ||
      (r.reviewObjective === activeObjective &&
        existing.reviewObjective !== activeObjective) ||
      r.updatedAtIso > existing.updatedAtIso
    ) {
      receiptByKey.set(key, r);
    }
  }
  return receiptByKey;
}

function projectSavedLexiconInboxItem(args: {
  readonly target: SavedLexiconReviewTarget;
  readonly evalByKey: ReadonlyMap<string, SharedReviewTargetEvaluation>;
  readonly receiptByKey: ReadonlyMap<string, PersistedReviewCoverageReceipt>;
  readonly activeQueueStatusByTargetId?: ReadonlyMap<string, ReviewInboxQueueStatus>;
  readonly activeLibraryGeneration: string;
  readonly activeObjective: ReviewObjective;
}): SharedReviewInboxItem {
  const {
    target,
    evalByKey,
    receiptByKey,
    activeQueueStatusByTargetId,
    activeLibraryGeneration,
    activeObjective,
  } = args;
    const key = `saved-lexicon::${target.conceptId}`;
        const ev = evalByKey.get(key);
    const receipt = receiptByKey.get(key);
    const liveQueue = activeQueueStatusByTargetId?.get(target.conceptId);

    let isOutdated = false;
    let outdatedReason: string | undefined;
    if (ev) {
      if (ev.identity.libraryGeneration !== activeLibraryGeneration) {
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
      if (receipt.libraryGeneration !== activeLibraryGeneration) {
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
      receipt?.canonicalApplicationStatus ?? ev?.canonicalApplicationStatus ?? 'not-applied';
    const appliedLibraryRevision =
      receipt?.appliedLibraryRevision ?? ev?.appliedLibraryRevision;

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
      ev?.fieldProposals.some(hasActiveFieldConflictOrProtectedWarning) ||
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

    return {
      itemKey: key,
      sourceKind: 'saved-lexicon',
      targetId: target.conceptId,
      displaySurface: target.displaySurface,
      reviewObjective: ev?.objective ?? receipt?.reviewObjective ?? activeObjective,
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
    };
}

function projectLiveEvaluationInboxItem(args: {
  readonly key: string;
  readonly ev: SharedReviewTargetEvaluation;
  readonly receiptByKey: ReadonlyMap<string, PersistedReviewCoverageReceipt>;
  readonly activeLibraryGeneration: string;
}): SharedReviewInboxItem {
  const { key, ev, receiptByKey, activeLibraryGeneration } = args;
    const receipt = receiptByKey.get(key);
    const isOutdated = ev.identity.libraryGeneration !== activeLibraryGeneration;
    const queueStatus: ReviewInboxQueueStatus = isOutdated
      ? 'outdated'
      : ev.isFullyFieldCovered
        ? 'completed'
        : 'partial';
    const canonicalStatus =
      receipt?.canonicalApplicationStatus ?? ev.canonicalApplicationStatus ?? 'not-applied';

    return {
      itemKey: key,
      sourceKind: ev.identity.sourceKind,
      targetId: ev.identity.targetId,
      displaySurface: ev.displaySurface,
      reviewObjective: ev.objective,
      queueStatus,
      humanDecisionBucket: classifyHumanDecisionBucket(ev, false),
      canonicalApplicationStatus: canonicalStatus,
      appliedLibraryRevision: receipt?.appliedLibraryRevision ?? ev.appliedLibraryRevision,
      isOutdated,
      outdatedReason: isOutdated ? 'Library generation changed.' : undefined,
      resultNotRetainedOnReload: false,
      hasSuitabilityFlag: ev.suitability.classification !== 'suitable',
      hasUnresolvedFlag:
        ev.suitability.classification !== 'suitable' &&
        ev.suitability.humanDecision === 'pending',
      hasConflictOrProtectedWarning: ev.fieldProposals.some(
        hasActiveFieldConflictOrProtectedWarning,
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
    };
}

function projectOrphanReceiptInboxItem(args: {
  readonly key: string;
  readonly receipt: PersistedReviewCoverageReceipt;
  readonly activeLibraryGeneration: string;
}): SharedReviewInboxItem {
  const { key, receipt, activeLibraryGeneration } = args;
    const isOutdated = receipt.libraryGeneration !== activeLibraryGeneration;
    const resultNotRetained =
      receipt.queueStatus === 'completed' &&
      !receipt.hasRetainedPendingProposals &&
      receipt.canonicalApplicationStatus !== 'committed';

    return {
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
    };
}

function computeSharedReviewInboxCounts(
  items: readonly SharedReviewInboxItem[],
): SharedReviewInboxCounts {
  let ready = 0;
  let queuedOrRunning = 0;
  let awaitingHuman = 0;
  let completed = 0;
  let failedOrPartial = 0;
  let unknownOrCancelled = 0;
  let outdated = 0;
  let resultNotRetained = 0;
  let flagged = 0;
  let unresolvedFlags = 0;
  let conflicts = 0;
  let partialCoverage = 0;
  let unappliedApproved = 0;
  let partialCommit = 0;
  let committed = 0;

  for (const item of items) {
    if (item.queueStatus === 'ready') ready += 1;
    else if (item.queueStatus === 'queued' || item.queueStatus === 'running') queuedOrRunning += 1;
    else if (item.queueStatus === 'completed') completed += 1;
    else if (item.queueStatus === 'failed' || item.queueStatus === 'partial') failedOrPartial += 1;
    else if (item.queueStatus === 'unknown' || item.queueStatus === 'cancelled') unknownOrCancelled += 1;

    if (
      item.humanDecisionBucket === 'awaiting-human' ||
      item.humanDecisionBucket === 'partially-decided'
    ) {
      awaitingHuman += 1;
    }
    if (item.isOutdated || item.queueStatus === 'outdated') outdated += 1;
    if (item.resultNotRetainedOnReload) resultNotRetained += 1;
    if (item.hasSuitabilityFlag) flagged += 1;
    if (item.hasUnresolvedFlag) unresolvedFlags += 1;
    if (item.hasConflictOrProtectedWarning) conflicts += 1;
    if (item.hasPartialCoverage) partialCoverage += 1;
    if (item.acceptedUnappliedProposalCount > 0) unappliedApproved += 1;
    if (item.canonicalApplicationStatus === 'partial-commit') partialCommit += 1;
    if (item.canonicalApplicationStatus === 'committed') committed += 1;
  }

  const counts: SharedReviewInboxCounts = {
    total: items.length,
    ready,
    queuedOrRunning,
    awaitingHuman,
    completed,
    failedOrPartial,
    unknownOrCancelled,
    outdated,
    resultNotRetained,
    flagged,
    unresolvedFlags,
    conflicts,
    partialCoverage,
    unappliedApproved,
    partialCommit,
    committed,
  };
  return counts;
}

/**
 * Projects the unified Shared Review Inbox from:
 * - Current Saved Lexicon target list
 * - Current in-RAM evaluations (Discover + Saved Lexicon)
 * - Persisted coverage/commit receipts (optional opt-in store)
 * - Active queue runner status map
 *
 * Uses a single O(N) pass for counts to remain responsive on large inventories (2,000+ targets).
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

  const receiptByKey = buildLatestReceiptMap(params.receipts, params.activeObjective);
  const savedTargetById = new Map(params.savedTargets.map((t) => [t.conceptId, t]));
  const items: SharedReviewInboxItem[] = [];
  const seenKeys = new Set<string>();

  // 1. Saved Lexicon targets
  for (const target of params.savedTargets) {
    const key = `saved-lexicon::${target.conceptId}`;
    seenKeys.add(key);
    items.push(
      projectSavedLexiconInboxItem({
        target,
        evalByKey,
        receiptByKey,
        activeQueueStatusByTargetId: params.activeQueueStatusByTargetId,
        activeLibraryGeneration: params.activeLibraryGeneration,
        activeObjective: params.activeObjective,
      }),
    );
  }

  // 2. Discover (or any other) evaluations / receipts in the unified Inbox
  for (const [key, ev] of evalByKey.entries()) {
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    items.push(
      projectLiveEvaluationInboxItem({
        key,
        ev,
        receiptByKey,
        activeLibraryGeneration: params.activeLibraryGeneration,
      }),
    );
  }

  // 3. Orphan receipts (e.g. Discover receipts after reload where pending values were NOT retained)
  for (const [key, receipt] of receiptByKey.entries()) {
    if (seenKeys.has(key)) continue;
    if (receipt.sourceKind === 'saved-lexicon' && !savedTargetById.has(receipt.targetId)) {
      continue;
    }
    seenKeys.add(key);
    items.push(
      projectOrphanReceiptInboxItem({
        key,
        receipt,
        activeLibraryGeneration: params.activeLibraryGeneration,
      }),
    );
  }

  const counts = computeSharedReviewInboxCounts(items);
  return { items, counts };
}
