import { describe, expect, it } from 'vitest';
import { ambiguousAlignmentSegmentIds, proposeAlignment, reviewedQaSegments, segmentDocument } from '@/application/bilingual-alignment';

describe('bounded bilingual alignment', () => {
  it('preserves exact UTF-16 half-open source spans and exposes unmatched segments', () => {
    const sourceText = 'α title\n\nSecond paragraph';
    const source = segmentDocument(sourceText, 'source');
    const target = segmentDocument('Türkçe', 'target');
    expect(source.map(({ start, end, text }) => [start, end, sourceText.slice(start, end), text])).toEqual([
      [0, 7, 'α title', 'α title'], [9, 25, 'Second paragraph', 'Second paragraph'],
    ]);
    expect(proposeAlignment(source, target).map((item) => item.status)).toEqual(['heuristic', 'unmatched']);
  });

  it('passes only human-reviewed pairs to bilingual QA and supports split/merge groupings', () => {
    const source = segmentDocument('A\n\nB', 'source');
    const target = segmentDocument('X\n\nY', 'target');
    const reviewed = [{ id: 'merged', sourceIds: source.map((item) => item.id), targetIds: [target[0].id], status: 'reviewed' as const }];
    expect(reviewedQaSegments(reviewed, source, target)).toEqual([{
      id: 'merged', section: 'all', sourceText: 'A\n\nB', targetText: 'X',
    }]);
    expect(reviewedQaSegments([{ ...reviewed[0], status: 'heuristic' }], source, target)).toEqual([]);
  });

  it('marks reused segment assignments ambiguous and excludes them from QA', () => {
    const source = segmentDocument('A', 'source');
    const target = segmentDocument('X\n\nY', 'target');
    const proposals = [
      { id: 'one', sourceIds: [source[0].id], targetIds: [target[0].id], status: 'reviewed' as const },
      { id: 'two', sourceIds: [source[0].id], targetIds: [target[1].id], status: 'reviewed' as const },
    ];
    expect(ambiguousAlignmentSegmentIds(proposals)).toContain(source[0].id);
    expect(reviewedQaSegments(proposals, source, target)).toEqual([]);
  });
});
