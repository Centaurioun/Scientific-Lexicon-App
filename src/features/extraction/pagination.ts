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
