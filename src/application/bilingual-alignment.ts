import type { QaPairedSegment } from '@/domain/writing-qa';
import { parsePlainTextDocument } from '@/application/document-input';
import type { ParsedDocument } from '@/domain/document-input';

export interface AlignmentSegment {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly sectionKind: string;
  readonly sectionLabel?: string;
}

export interface AlignmentProposal {
  readonly id: string;
  readonly sourceIds: readonly string[];
  readonly targetIds: readonly string[];
  readonly status: 'heuristic' | 'unmatched' | 'reviewed' | 'rejected';
}

export function segmentDocument(text: string, prefix: 'source' | 'target', parsed: ParsedDocument = parsePlainTextDocument(text)): AlignmentSegment[] {
  if (parsed.text !== text) throw new RangeError('Alignment document text must match its parsed source exactly.');
  return parsed.sections.filter((section) => section.kind !== 'code').flatMap((section, index) => {
    const raw = text.slice(section.start, section.end);
    const leading = raw.search(/\S/);
    const trailing = raw.search(/\s*$/);
    if (leading < 0) return [];
    const start = section.start + leading;
    const end = section.start + (trailing < 0 ? raw.length : trailing);
    if (end <= start) return [];
    return [{ id: `${prefix}-${index}`, start, end, text: text.slice(start, end), sectionKind: section.kind, ...(section.label ? { sectionLabel: section.label } : {}) }];
  });
}

export function proposeAlignment(source: readonly AlignmentSegment[], target: readonly AlignmentSegment[]): AlignmentProposal[] {
  const count = Math.max(source.length, target.length);
  return Array.from({ length: count }, (_, index) => ({
    id: `alignment-${index}`,
    sourceIds: source[index] ? [source[index].id] : [],
    targetIds: target[index] ? [target[index].id] : [],
    status: source[index] && target[index] ? 'heuristic' : 'unmatched',
  }));
}

export function ambiguousAlignmentSegmentIds(proposals: readonly AlignmentProposal[]): ReadonlySet<string> {
  const seenSource = new Set<string>();
  const seenTarget = new Set<string>();
  const ambiguous = new Set<string>();
  for (const proposal of proposals.filter((item) => item.status !== 'rejected')) {
    for (const id of proposal.sourceIds) {
      if (seenSource.has(id)) ambiguous.add(id);
      seenSource.add(id);
    }
    for (const id of proposal.targetIds) {
      if (seenTarget.has(id)) ambiguous.add(id);
      seenTarget.add(id);
    }
  }
  return ambiguous;
}

export function reviewedQaSegments(
  proposals: readonly AlignmentProposal[],
  source: readonly AlignmentSegment[],
  target: readonly AlignmentSegment[],
): QaPairedSegment[] {
  const sourceById = new Map(source.map((item) => [item.id, item]));
  const targetById = new Map(target.map((item) => [item.id, item]));
  const ambiguous = ambiguousAlignmentSegmentIds(proposals);
  return proposals.filter((item) => item.status === 'reviewed' && item.sourceIds.length && item.targetIds.length &&
    !item.sourceIds.some((id) => ambiguous.has(id)) && !item.targetIds.some((id) => ambiguous.has(id)))
    .map((item) => ({
      id: item.id,
      section: 'all',
      sourceText: item.sourceIds.map((id) => sourceById.get(id)?.text ?? '').join('\n\n'),
      targetText: item.targetIds.map((id) => targetById.get(id)?.text ?? '').join('\n\n'),
    }));
}
