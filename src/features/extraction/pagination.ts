export const DEFAULT_CANDIDATE_PAGE_SIZE = 100;
export const DEFAULT_GROUP_PAGE_SIZE = 25;
export const DEFAULT_GROUP_OCCURRENCE_PAGE_SIZE = 100;
export const DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE = 25;
export const DEFAULT_SOURCE_CONTEXT_MAX_SEGMENTS = 250;
export const DEFAULT_SOURCE_CONTEXT_MAX_CHARS = 24_000;

export interface PageSlice<T> {
  items: T[];
  page: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
}

export function paginateItems<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number,
): PageSlice<T> {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(requestedPage || 1)));
  const startIndex = (page - 1) * safeSize;
  const endIndex = Math.min(totalItems, startIndex + safeSize);

  return {
    items: items.slice(startIndex, endIndex),
    page,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
  };
}

export function findPageForIndex(index: number, pageSize: number, totalItems: number): number {
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(Math.max(0, totalItems) / safeSize));
  if (index < 0) return 1;
  return Math.min(totalPages, Math.floor(index / safeSize) + 1);
}

export interface OffsetSegment {
  start: number;
  end: number;
  occurrenceId: string | null;
}

export interface SegmentPage<T extends OffsetSegment> {
  pageNumber: number;
  segments: T[];
  startOffset: number;
  endOffset: number;
  charCount: number;
}

/**
 * Splits ordered non-overlapping display segments into bounded DOM-friendly pages
 * without clipping or mutating any characters. Normal small/medium documents fit
 * into a single page with zero UI overhead.
 */
export function buildSegmentPages<T extends OffsetSegment>(
  segments: readonly T[],
  maxSegmentsPerPage: number = DEFAULT_SOURCE_CONTEXT_MAX_SEGMENTS,
  maxCharsPerPage: number = DEFAULT_SOURCE_CONTEXT_MAX_CHARS,
): SegmentPage<T>[] {
  if (segments.length === 0) {
    return [
      {
        pageNumber: 1,
        segments: [],
        startOffset: 0,
        endOffset: 0,
        charCount: 0,
      },
    ];
  }

  const segCap = Math.max(1, Math.floor(maxSegmentsPerPage));
  const charCap = Math.max(1, Math.floor(maxCharsPerPage));
  const pages: SegmentPage<T>[] = [];
  let currentSegments: T[] = [];
  let currentChars = 0;

  for (const seg of segments) {
    const segLen = Math.max(0, seg.end - seg.start);
    const exceedsCap =
      currentSegments.length > 0 &&
      (currentSegments.length >= segCap || currentChars + segLen > charCap);

    if (exceedsCap) {
      pages.push({
        pageNumber: pages.length + 1,
        segments: currentSegments,
        startOffset: currentSegments[0]!.start,
        endOffset: currentSegments[currentSegments.length - 1]!.end,
        charCount: currentChars,
      });
      currentSegments = [];
      currentChars = 0;
    }

    currentSegments.push(seg);
    currentChars += segLen;
  }

  if (currentSegments.length > 0) {
    pages.push({
      pageNumber: pages.length + 1,
      segments: currentSegments,
      startOffset: currentSegments[0]!.start,
      endOffset: currentSegments[currentSegments.length - 1]!.end,
      charCount: currentChars,
    });
  }

  return pages;
}

/**
 * Locates the 1-indexed page containing the requested UTF-16 occurrence span or ID.
 * Handles occurrences nested inside a longer displayed container segment by matching
 * either exact occurrenceId or containing [startOffset, endOffset) interval.
 */
export function findSegmentPageForOccurrence<T extends OffsetSegment>(
  pages: readonly SegmentPage<T>[],
  occurrence: { id: string; start: number; end: number } | null,
): number {
  if (!occurrence || pages.length <= 1) return 1;

  for (const page of pages) {
    if (page.segments.some((s) => s.occurrenceId === occurrence.id)) {
      return page.pageNumber;
    }
  }

  for (const page of pages) {
    if (occurrence.start >= page.startOffset && occurrence.start < page.endOffset) {
      return page.pageNumber;
    }
  }

  return 1;
}

export interface ResolveAnchoredPageInput {
  /** Ordered item keys from the previous render within the same (scopeId, filter, rankMode, groupedView). */
  readonly prevOrder: readonly string[];
  /** Ordered item keys in the current render. */
  readonly nextOrder: readonly string[];
  /** Current 1-indexed page before reconciliation. */
  readonly currentPage: number;
  /** Number of items per page. */
  readonly pageSize: number;
  /**
   * Optional preferred anchor key (e.g., explicitly acted-on item on `currentPage`).
   * Ignored if it was not located on `currentPage` in `prevOrder` (prevents stale off-page selection from pulling the page).
   */
  readonly preferredAnchorKey?: string | null;
}

export interface ResolvedAnchoredPage {
  readonly page: number;
  readonly totalPages: number;
  readonly anchorKey: string | null;
}

/**
 * Resolves the stable review page and active visible anchor key after same-session
 * state changes, filter-bound removals, or own-commit rematching.
 *
 * Rules:
 * - Never trusts a stale `preferredAnchorKey` that lived on a different page than `currentPage`.
 * - If the active visible anchor still exists in `nextOrder`, retains the page containing it.
 * - If the active visible anchor was removed, selects the nearest surviving neighbor from `prevOrder`
 *   (preferring the immediate successor at the same distance so removing the first item of page P keeps page P
 *   when items remain after it, and falling back to the nearest surviving predecessor when the final item is removed).
 * - Otherwise clamps to a valid page in `[1, totalPages]`.
 */
export function resolveAnchoredPage(input: ResolveAnchoredPageInput): ResolvedAnchoredPage {
  const safeSize = Math.max(1, Math.floor(input.pageSize));
  const totalPages = Math.max(1, Math.ceil(input.nextOrder.length / safeSize));

  if (input.nextOrder.length === 0) {
    return { page: 1, totalPages: 1, anchorKey: null };
  }

  if (input.prevOrder.length === 0) {
    const clampedPage = Math.min(totalPages, Math.max(1, Math.floor(input.currentPage || 1)));
    const firstIdx = (clampedPage - 1) * safeSize;
    return {
      page: clampedPage,
      totalPages,
      anchorKey: input.nextOrder[firstIdx] ?? input.nextOrder[0] ?? null,
    };
  }

  const prevTotalPages = Math.max(1, Math.ceil(input.prevOrder.length / safeSize));
  const prevPage = Math.min(prevTotalPages, Math.max(1, Math.floor(input.currentPage || 1)));
  const prevPageStart = (prevPage - 1) * safeSize;
  const prevPageEnd = Math.min(input.prevOrder.length, prevPageStart + safeSize);

  let anchorIndexInPrev = -1;
  if (input.preferredAnchorKey) {
    for (let i = prevPageStart; i < prevPageEnd; i += 1) {
      if (input.prevOrder[i] === input.preferredAnchorKey) {
        anchorIndexInPrev = i;
        break;
      }
    }
  }
  if (anchorIndexInPrev === -1) {
    anchorIndexInPrev = Math.min(prevPageStart, input.prevOrder.length - 1);
  }

  const activeAnchorKey = input.prevOrder[anchorIndexInPrev] ?? null;

  const nextIndexByKey = new Map<string, number>();
  for (let i = 0; i < input.nextOrder.length; i += 1) {
    nextIndexByKey.set(input.nextOrder[i]!, i);
  }

  if (activeAnchorKey !== null && nextIndexByKey.has(activeAnchorKey)) {
    const survivingIdx = nextIndexByKey.get(activeAnchorKey)!;
    return {
      page: findPageForIndex(survivingIdx, safeSize, input.nextOrder.length),
      totalPages,
      anchorKey: activeAnchorKey,
    };
  }

  const maxDistance = Math.max(
    anchorIndexInPrev,
    input.prevOrder.length - 1 - anchorIndexInPrev,
  );
  for (let d = 1; d <= maxDistance; d += 1) {
    const forwardIdx = anchorIndexInPrev + d;
    if (forwardIdx < input.prevOrder.length) {
      const candidateKey = input.prevOrder[forwardIdx]!;
      const survivingIdx = nextIndexByKey.get(candidateKey);
      if (survivingIdx !== undefined) {
        return {
          page: findPageForIndex(survivingIdx, safeSize, input.nextOrder.length),
          totalPages,
          anchorKey: candidateKey,
        };
      }
    }

    const backwardIdx = anchorIndexInPrev - d;
    if (backwardIdx >= 0) {
      const candidateKey = input.prevOrder[backwardIdx]!;
      const survivingIdx = nextIndexByKey.get(candidateKey);
      if (survivingIdx !== undefined) {
        return {
          page: findPageForIndex(survivingIdx, safeSize, input.nextOrder.length),
          totalPages,
          anchorKey: candidateKey,
        };
      }
    }
  }

  const clampedPage = Math.min(totalPages, Math.max(1, prevPage));
  const firstIdx = (clampedPage - 1) * safeSize;
  return {
    page: clampedPage,
    totalPages,
    anchorKey: input.nextOrder[firstIdx] ?? input.nextOrder[0] ?? null,
  };
}

export interface PreviousSubgroupPaginationState {
  readonly subgroupKey: string;
  readonly surface: string;
  readonly occurrenceIds: readonly string[];
  readonly page: number;
  readonly preferredAnchorOccurrenceId?: string | null;
}

export interface ReconciledSubgroupPage {
  readonly page: number;
  readonly totalPages: number;
  readonly anchorOccurrenceId: string | null;
}

export interface ReconcileSubgroupOccurrencePagesInput {
  readonly prevSubgroups: readonly PreviousSubgroupPaginationState[];
  readonly nextSubgroups: readonly {
    readonly subgroupKey: string;
    readonly surface: string;
    readonly occurrences: readonly { readonly id: string }[];
  }[];
  readonly pageSize?: number;
  readonly preferredAnchorOccurrenceId?: string | null;
  readonly explicitRevealOccurrenceId?: string | null;
}

function resolvePrevSubgroupActiveAnchor(
  prevSg: PreviousSubgroupPaginationState,
  pageSize: number,
  preferredOverride?: string | null,
): string | null {
  if (prevSg.occurrenceIds.length === 0) return null;
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalPages = Math.max(1, Math.ceil(prevSg.occurrenceIds.length / safeSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(prevSg.page || 1)));
  const start = (page - 1) * safeSize;
  const end = Math.min(prevSg.occurrenceIds.length, start + safeSize);

  const candidates = [preferredOverride, prevSg.preferredAnchorOccurrenceId];
  for (const cand of candidates) {
    if (!cand) continue;
    for (let i = start; i < end; i += 1) {
      if (prevSg.occurrenceIds[i] === cand) return cand;
    }
  }
  return prevSg.occurrenceIds[start] ?? prevSg.occurrenceIds[0] ?? null;
}

/**
 * Reconciles per-subgroup occurrence pagination across state or concept-association changes
 * by locating surviving original occurrence IDs instead of trusting `subgroup.subgroupKey`.
 */
export function reconcileSubgroupOccurrencePages(
  input: ReconcileSubgroupOccurrencePagesInput,
): Map<string, ReconciledSubgroupPage> {
  const safeSize = Math.max(
    1,
    Math.floor(input.pageSize ?? DEFAULT_REVIEW_GROUP_OCCURRENCE_PAGE_SIZE),
  );
  const result = new Map<string, ReconciledSubgroupPage>();

  const prevWithActiveAnchor = input.prevSubgroups.map((prevSg) => ({
    prevSg,
    activeAnchorId: resolvePrevSubgroupActiveAnchor(
      prevSg,
      safeSize,
      input.preferredAnchorOccurrenceId,
    ),
  }));

  for (const nextSg of input.nextSubgroups) {
    const nextIds = nextSg.occurrences.map((o) => o.id);
    const totalPages = Math.max(1, Math.ceil(nextIds.length / safeSize));

    if (nextIds.length === 0) {
      result.set(nextSg.subgroupKey, { page: 1, totalPages: 1, anchorOccurrenceId: null });
      continue;
    }

    if (input.explicitRevealOccurrenceId) {
      const revealIdx = nextIds.indexOf(input.explicitRevealOccurrenceId);
      if (revealIdx !== -1) {
        result.set(nextSg.subgroupKey, {
          page: findPageForIndex(revealIdx, safeSize, nextIds.length),
          totalPages,
          anchorOccurrenceId: input.explicitRevealOccurrenceId,
        });
        continue;
      }
    }

    const nextIdSet = new Set(nextIds);
    let matchedPrev: PreviousSubgroupPaginationState | null = null;

    // 1. Exact active visible anchor occurrence from a previous subgroup survived in this subgroup
    for (const entry of prevWithActiveAnchor) {
      if (entry.activeAnchorId && nextIdSet.has(entry.activeAnchorId)) {
        matchedPrev = entry.prevSg;
        break;
      }
    }

    // 2. Otherwise match the previous subgroup with the strongest occurrence overlap (or identical subgroupKey)
    if (!matchedPrev) {
      let bestOverlap = 0;
      for (const entry of prevWithActiveAnchor) {
        let overlap = 0;
        for (const id of entry.prevSg.occurrenceIds) {
          if (nextIdSet.has(id)) overlap += 1;
        }
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          matchedPrev = entry.prevSg;
        }
      }
    }

    if (!matchedPrev) {
      matchedPrev =
        input.prevSubgroups.find((p) => p.subgroupKey === nextSg.subgroupKey) ??
        input.prevSubgroups.find((p) => p.surface === nextSg.surface) ??
        null;
    }

    if (matchedPrev) {
      const resolved = resolveAnchoredPage({
        prevOrder: matchedPrev.occurrenceIds,
        nextOrder: nextIds,
        currentPage: matchedPrev.page,
        pageSize: safeSize,
        preferredAnchorKey:
          input.preferredAnchorOccurrenceId ?? matchedPrev.preferredAnchorOccurrenceId ?? null,
      });
      result.set(nextSg.subgroupKey, {
        page: resolved.page,
        totalPages: resolved.totalPages,
        anchorOccurrenceId: resolved.anchorKey,
      });
    } else {
      result.set(nextSg.subgroupKey, {
        page: 1,
        totalPages,
        anchorOccurrenceId: nextIds[0] ?? null,
      });
    }
  }

  return result;
}

