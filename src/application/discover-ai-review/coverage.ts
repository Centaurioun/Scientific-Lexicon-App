import type { DiscoverAiCoverageSummary, DiscoverAiPacketPlanItem, DiscoverAiReviewScopeSelection } from './contracts';

/**
 * Computes mutually exclusive coverage counts across the eligible group inventory:
 * totalEligibleGroups = pendingCount + runningCount + reviewedCount + failedCount + unknownCount + excludedOrCancelledCount
 */
export function computeAiReviewCoverageSummary(params: {
  readonly totalEligibleGroups: number;
  readonly packets?: readonly DiscoverAiPacketPlanItem[];
  readonly evaluatedGroupCount?: number;
  readonly scope?: Pick<
    DiscoverAiReviewScopeSelection,
    | 'fullRunGroupCount'
    | 'scopeMode'
    | 'outsideSelectedSubsetCount'
    | 'excludedBySessionRejectionCount'
    | 'alreadyCoveredExcludedCount'
  >;
}): DiscoverAiCoverageSummary {
  const total = Math.max(0, params.totalEligibleGroups);
  const scopeMetadata = params.scope
    ? {
        fullRunGroupCount: Math.max(0, params.scope.fullRunGroupCount),
        scopeMode: params.scope.scopeMode,
        outsideSelectedSubsetCount: Math.max(0, params.scope.outsideSelectedSubsetCount),
        excludedBySessionRejectionCount: Math.max(
          0,
          params.scope.excludedBySessionRejectionCount,
        ),
        alreadyCoveredExcludedCount: Math.max(
          0,
          params.scope.alreadyCoveredExcludedCount ?? 0,
        ),
      }
    : {
        fullRunGroupCount: total,
        scopeMode: 'all-eligible' as const,
        outsideSelectedSubsetCount: 0,
        excludedBySessionRejectionCount: 0,
        alreadyCoveredExcludedCount: 0,
      };

  if (params.packets && params.packets.length > 0) {
    let pendingCount = 0;
    let runningCount = 0;
    let reviewedCount = 0;
    let failedCount = 0;
    let unknownCount = 0;
    let excludedOrCancelledCount = 0;

    for (const pkt of params.packets) {
      switch (pkt.status) {
        case 'pending':
          pendingCount += pkt.groupCount;
          break;
        case 'running':
          runningCount += pkt.groupCount;
          break;
        case 'completed':
          reviewedCount += pkt.groupCount;
          break;
        case 'failed':
          failedCount += pkt.groupCount;
          break;
        case 'unknown':
          unknownCount += pkt.groupCount;
          break;
        case 'cancelled':
          excludedOrCancelledCount += pkt.groupCount;
          break;
      }
    }

    const accounted =
      pendingCount +
      runningCount +
      reviewedCount +
      failedCount +
      unknownCount +
      excludedOrCancelledCount;
    if (accounted < total) {
      pendingCount += total - accounted;
    }

    return {
      totalEligibleGroups: total,
      ...scopeMetadata,
      pendingCount,
      runningCount,
      reviewedCount,
      failedCount,
      unknownCount,
      excludedOrCancelledCount,
      isComplete: total > 0 && reviewedCount === total,
      isPartial: reviewedCount > 0 && reviewedCount < total,
    };
  }

  const reviewedCount = Math.min(total, Math.max(0, params.evaluatedGroupCount ?? 0));
  const pendingCount = Math.max(0, total - reviewedCount);
  return {
    totalEligibleGroups: total,
    ...scopeMetadata,
    pendingCount,
    runningCount: 0,
    reviewedCount,
    failedCount: 0,
    unknownCount: 0,
    excludedOrCancelledCount: 0,
    isComplete: total > 0 && reviewedCount === total,
    isPartial: reviewedCount > 0 && reviewedCount < total,
  };
}
