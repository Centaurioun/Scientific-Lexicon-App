import type { Occurrence } from '@/domain/schema';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

export type OccurrenceSemanticState = 'known-form' | 'new-candidate' | 'ambiguous';
export type OccurrenceBorderStyle = 'solid' | 'dashed' | 'dotted';

export interface OccurrencePresentation {
  readonly className: string;
  readonly semanticState: OccurrenceSemanticState;
  readonly labelKey: UiMessageKey;
  readonly helpKey: UiMessageKey;
  readonly borderStyle: OccurrenceBorderStyle;
}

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

export function getOccurrencePresentation(
  state: Occurrence['state'],
  isActive: boolean,
): OccurrencePresentation {
  switch (state) {
    case 'known-form': {
      const base = 'occ-mark occ-known';
      return {
        className: isActive ? `${base} occ-active` : base,
        semanticState: 'known-form',
        labelKey: 'source.known',
        helpKey: 'source.knownHelp',
        borderStyle: 'solid',
      };
    }
    case 'ambiguous':
    case 'possible-new-form': {
      const base = 'occ-mark occ-ambiguous';
      return {
        className: isActive ? `${base} occ-active` : base,
        semanticState: 'ambiguous',
        labelKey: 'source.ambiguous',
        helpKey: 'source.ambiguousHelp',
        borderStyle: 'dotted',
      };
    }
    case 'new-candidate': {
      const base = 'occ-mark occ-new';
      return {
        className: isActive ? `${base} occ-active` : base,
        semanticState: 'new-candidate',
        labelKey: 'source.new',
        helpKey: 'source.newHelp',
        borderStyle: 'dashed',
      };
    }
  }
}

export const OCCURRENCE_LEGEND_ITEMS: readonly OccurrencePresentation[] = [
  getOccurrencePresentation('known-form', false),
  getOccurrencePresentation('new-candidate', false),
  getOccurrencePresentation('ambiguous', false),
];

export function classForOccurrenceState(
  state: Occurrence['state'],
  isActive: boolean,
): string {
  return getOccurrencePresentation(state, isActive).className;
}
