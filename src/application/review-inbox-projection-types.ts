import type {
  PersistedReviewCoverageReceipt,
  ReviewInboxQueueStatus,
} from '@/domain/review-inbox-persistence';
import type {
  CanonicalApplicationReceiptStatus,
  ReviewFieldKind,
  ReviewObjective,
  ReviewTargetSourceKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';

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
  readonly partialCommit: number;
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

