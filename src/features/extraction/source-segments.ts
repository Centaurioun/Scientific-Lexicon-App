import type { Occurrence } from '@/domain/schema';

export interface TextSegment {
  readonly key: string;
  readonly text: string;
  readonly occurrence: Occurrence | null;
  readonly occurrenceId: string | null;
  readonly start: number;
  readonly end: number;
}

/**
 * Segments source text into non-overlapping clickable display slices in O(N) time
 * while prioritizing the currently selected occurrence (even when nested inside a
 * longer candidate span). Relies on occurrences sorted by start asc, longer span first.
 * Never mutates source text or drops any characters.
 */
export function buildDisplaySegments(
  text: string,
  occurrences: readonly Occurrence[],
  selectedId: string | null,
): TextSegment[] {
  if (occurrences.length === 0) {
    return [
      {
        key: 'plain-0',
        text,
        occurrence: null,
        occurrenceId: null,
        start: 0,
        end: text.length,
      },
    ];
  }

  const selected = selectedId ? occurrences.find((o) => o.id === selectedId) ?? null : null;
  const chosen: Occurrence[] = [];
  let lastEnd = -1;
  let insertedSelected = false;

  // Single O(N) sweep: occurrences are sorted by start asc, length desc.
  for (const occ of occurrences) {
    if (selected) {
      if (occ.id === selected.id) continue;
      // Skip any occurrence overlapping the prioritized selected span
      if (occ.start < selected.end && occ.end > selected.start) continue;
      // Insert selected span in sorted order once we pass its start
      if (!insertedSelected && occ.start >= selected.end) {
        chosen.push(selected);
        insertedSelected = true;
        if (selected.end > lastEnd) {
          lastEnd = selected.end;
        }
      }
    }

    if (occ.start >= lastEnd) {
      chosen.push(occ);
      lastEnd = occ.end;
    }
  }

  if (selected && !insertedSelected) {
    chosen.push(selected);
  }

  const segments: TextSegment[] = [];
  let cursor = 0;

  for (const occ of chosen) {
    if (occ.start > cursor) {
      segments.push({
        key: `plain-${cursor}`,
        text: text.slice(cursor, occ.start),
        occurrence: null,
        occurrenceId: null,
        start: cursor,
        end: occ.start,
      });
    }
    segments.push({
      key: occ.id,
      text: text.slice(occ.start, occ.end),
      occurrence: occ,
      occurrenceId: occ.id,
      start: occ.start,
      end: occ.end,
    });
    cursor = occ.end;
  }

  if (cursor < text.length) {
    segments.push({
      key: `plain-${cursor}`,
      text: text.slice(cursor),
      occurrence: null,
      occurrenceId: null,
      start: cursor,
      end: text.length,
    });
  }

  return segments;
}

export type OccurrenceStateLabelKey = 'source.known' | 'source.ambiguous' | 'source.new';

export function labelKeyForOccurrenceState(
  state: Occurrence['state'],
): OccurrenceStateLabelKey {
  if (state === 'known-form') return 'source.known';
  if (state === 'ambiguous' || state === 'possible-new-form') return 'source.ambiguous';
  return 'source.new';
}

export function classForOccurrenceState(
  state: Occurrence['state'],
  isActive: boolean,
): string {
  const base =
    state === 'known-form'
      ? 'occ-mark occ-known'
      : state === 'ambiguous' || state === 'possible-new-form'
        ? 'occ-mark occ-ambiguous'
        : 'occ-mark occ-new';
  return isActive ? `${base} occ-active` : base;
}
