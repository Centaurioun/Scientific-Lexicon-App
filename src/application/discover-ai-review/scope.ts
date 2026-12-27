import type { DiscoverAiProviderId } from '../../domain/discover-ai-review';
import type { ReviewGroup } from '../review-groups';
import {
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  type DiscoverAiReviewScopeSelection,
  type DiscoverAiScopeMode,
} from './contracts';

export function resolveDiscoverAiPacketOperatingCap(params: {
  readonly providerId?: DiscoverAiProviderId;
  readonly connectionMode?: 'chatgpt-plan' | 'api-key';
  readonly requestedMaxGroupsPerPacket?: number;
}): number {
  if (
    params.requestedMaxGroupsPerPacket !== undefined &&
    Number.isFinite(params.requestedMaxGroupsPerPacket)
  ) {
    return Math.max(1, Math.min(120, Math.floor(params.requestedMaxGroupsPerPacket)));
  }
  if (params.providerId === 'chatgpt-siwc') {
    return DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET;
  }
  return DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET;
}

/**
 * FC01 / R2 / TF-AI-01 G01: Resolve the authoritative candidate group scope for Discover AI review.
 * Supports:
 * - 'all-eligible': all non-rejected candidate groups in the extraction run
 * - 'selected-subset': single or multi-selected groups from `selectedGroupKeys`
 * - 'current-page': groups visible on the current candidate page (`currentPageGroupKeys`)
 * - 'active-filter': groups matching the active filter / scientific quality filter (`activeFilterGroupKeys`)
 * Also supports excluding items already covered for the same content + objective (`coveredGroupKeys`
 * when `excludeAlreadyCovered !== false`) and bounding the slice by `maxSelectedCount` over the stable
 * ordered snapshot without re-uploading or re-running analysis.
 */
export function resolveDiscoverAiReviewScope(params: {
  readonly allRunGroups: readonly ReviewGroup[];
  readonly visibleFilteredGroupCount?: number;
  readonly scopeMode?: DiscoverAiScopeMode;
  readonly selectedGroupKeys?: ReadonlySet<string>;
  readonly currentPageGroupKeys?: ReadonlySet<string>;
  readonly activeFilterGroupKeys?: ReadonlySet<string>;
  readonly rejectedOccurrenceIds?: ReadonlySet<string>;
  readonly coveredGroupKeys?: ReadonlySet<string>;
  readonly excludeAlreadyCovered?: boolean;
  readonly maxSelectedCount?: number | 'all';
}): DiscoverAiReviewScopeSelection {
  const scopeMode: DiscoverAiScopeMode = params.scopeMode ?? 'all-eligible';
  const rejectedIds = params.rejectedOccurrenceIds;
  const selectedKeys = params.selectedGroupKeys;
  const pageKeys = params.currentPageGroupKeys;
  const filterKeys = params.activeFilterGroupKeys;
  const coveredKeys = params.coveredGroupKeys;
  const excludeAlreadyCovered = params.excludeAlreadyCovered ?? false;

  let excludedBySessionRejectionCount = 0;
  const nonRejectedGroups: ReviewGroup[] = [];

  for (const group of params.allRunGroups) {
    const allOccurrencesRejected =
      rejectedIds &&
      rejectedIds.size > 0 &&
      group.occurrences.length > 0 &&
      group.occurrences.every((occ) => rejectedIds.has(occ.id));

    if (allOccurrencesRejected) {
      excludedBySessionRejectionCount += 1;
    } else {
      nonRejectedGroups.push(group);
    }
  }

  let scopedPool: ReviewGroup[] = nonRejectedGroups;
  if (scopeMode === 'selected-subset') {
    scopedPool = nonRejectedGroups.filter((group) => selectedKeys?.has(group.key));
  } else if (scopeMode === 'current-page') {
    // Page order can differ from run order when the table is ranked.
    const byKey = new Map(nonRejectedGroups.map((group) => [group.key, group]));
    scopedPool = [];
    for (const key of pageKeys ?? []) {
      const group = byKey.get(key);
      if (group) scopedPool.push(group);
    }
  } else if (scopeMode === 'active-filter') {
    scopedPool = nonRejectedGroups.filter((group) => filterKeys?.has(group.key));
  }

  let alreadyCoveredExcludedCount = 0;
  let readyPool: ReviewGroup[] = scopedPool;
  if (excludeAlreadyCovered && coveredKeys && coveredKeys.size > 0) {
    readyPool = [];
    for (const grp of scopedPool) {
      if (coveredKeys.has(grp.key)) {
        alreadyCoveredExcludedCount += 1;
      } else {
        readyPool.push(grp);
      }
    }
  }

  const readyForAiPoolCount = readyPool.length;
  let eligibleGroupsForReview: readonly ReviewGroup[] = readyPool;
  let cappedByCountLimitCount = 0;
  if (
    typeof params.maxSelectedCount === 'number' &&
    Number.isFinite(params.maxSelectedCount) &&
    params.maxSelectedCount >= 0 &&
    params.maxSelectedCount < readyPool.length
  ) {
    const limit = Math.max(0, Math.floor(params.maxSelectedCount));
    eligibleGroupsForReview = readyPool.slice(0, limit);
    cappedByCountLimitCount = readyPool.length - eligibleGroupsForReview.length;
  }

  const outsideSelectedSubsetCount = Math.max(
    0,
    nonRejectedGroups.length - eligibleGroupsForReview.length,
  );

  return {
    scopeMode,
    fullRunGroupCount: params.allRunGroups.length,
    nonRejectedGroupCount: nonRejectedGroups.length,
    readyForAiPoolCount,
    eligibleGroupsForReview,
    excludedBySessionRejectionCount,
    alreadyCoveredExcludedCount,
    cappedByCountLimitCount,
    outsideSelectedSubsetCount,
    visibleFilteredGroupCount: params.visibleFilteredGroupCount ?? params.allRunGroups.length,
  };
}
