import { describe, expect, it } from 'vitest';
import {
  buildSegmentPages,
  DEFAULT_CANDIDATE_PAGE_SIZE,
  findPageForIndex,
  findSegmentPageForOccurrence,
  paginateItems,
  type OffsetSegment,
} from '@/features/extraction/pagination';

describe('FIR-R5 bounded extraction pagination and segment windowing', () => {
  it('paginates 10,000 items cleanly with zero lost, duplicated, or clipped items across complete traversal', () => {
    const items = Array.from({ length: 10_000 }, (_, i) => ({
      id: `occ:${i * 6}:${i * 6 + 4}`,
      index: i,
    }));

    const first = paginateItems(items, 1, DEFAULT_CANDIDATE_PAGE_SIZE);
    expect(first.totalItems).toBe(10_000);
    expect(first.totalPages).toBe(100);
    expect(first.items).toHaveLength(100);
    expect(first.items[0]?.index).toBe(0);
    expect(first.items[99]?.index).toBe(99);

    const visited: number[] = [];
    for (let page = 1; page <= first.totalPages; page += 1) {
      const slice = paginateItems(items, page, DEFAULT_CANDIDATE_PAGE_SIZE);
      expect(slice.page).toBe(page);
      visited.push(...slice.items.map((item) => item.index));
    }

    expect(visited).toHaveLength(10_000);
    expect(new Set(visited).size).toBe(10_000);
    expect(visited[0]).toBe(0);
    expect(visited[9_999]).toBe(9_999);

    // Out-of-bounds page clamps safely
    expect(paginateItems(items, 999, DEFAULT_CANDIDATE_PAGE_SIZE).page).toBe(100);
    expect(paginateItems(items, -3, DEFAULT_CANDIDATE_PAGE_SIZE).page).toBe(1);

    // Off-page index jumps deterministically
    expect(findPageForIndex(0, DEFAULT_CANDIDATE_PAGE_SIZE, 10_000)).toBe(1);
    expect(findPageForIndex(99, DEFAULT_CANDIDATE_PAGE_SIZE, 10_000)).toBe(1);
    expect(findPageForIndex(100, DEFAULT_CANDIDATE_PAGE_SIZE, 10_000)).toBe(2);
    expect(findPageForIndex(9_999, DEFAULT_CANDIDATE_PAGE_SIZE, 10_000)).toBe(100);
  });

  it('splits large display segments losslessly into bounded pages and resolves exact page for selected occurrence', () => {
    const source = 'CD4+. '.repeat(1_000); // 6,000 chars, 2,000 alternating segments
    const segments: Array<OffsetSegment & { text: string }> = [];
    for (let i = 0; i < 1_000; i += 1) {
      const start = i * 6;
      const end = start + 4;
      segments.push({
        start,
        end,
        occurrenceId: `occ:${start}:${end}`,
        text: source.slice(start, end),
      });
      segments.push({
        start: end,
        end: start + 6,
        occurrenceId: null,
        text: source.slice(end, start + 6),
      });
    }

    const pages = buildSegmentPages(segments, 250, 24_000);
    expect(pages.length).toBe(8);
    expect(pages.every((p) => p.segments.length <= 250)).toBe(true);

    // Lossless text concatenation across all pages === exact original source text
    const reconstructed = pages.flatMap((p) => p.segments.map((s) => s.text)).join('');
    expect(reconstructed).toBe(source);

    // Jumping to an off-page occurrence (including nested fallback by offset) finds its exact page
    expect(
      findSegmentPageForOccurrence(pages, { id: 'occ:0:4', start: 0, end: 4 }),
    ).toBe(1);
    expect(
      findSegmentPageForOccurrence(pages, { id: 'occ:5994:5998', start: 5994, end: 5998 }),
    ).toBe(8);
    expect(
      findSegmentPageForOccurrence(pages, { id: 'nested-only', start: 3001, end: 3003 }),
    ).toBeGreaterThan(1);
  });
});
