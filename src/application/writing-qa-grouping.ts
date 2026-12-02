import type { QaFinding, QaFindingSeverity, QaSpan } from '@/domain/writing-qa';

export interface QaPassageFindingGroup {
  readonly groupId: string;
  readonly segmentId: string | null;
  readonly sourceSpan: QaSpan | null;
  readonly targetSpan: QaSpan | null;
  readonly primarySurface: string;
  readonly highestSeverity: QaFindingSeverity;
  readonly hasProtectedOverlap: boolean;
  readonly hasAmbiguousHomonym: boolean;
  readonly findings: readonly QaFinding[];
}

function severityRank(severity: QaFindingSeverity): number {
  if (severity === 'warning') return 3;
  if (severity === 'advisory') return 2;
  return 1;
}

function buildSpanGroupKey(finding: QaFinding): string {
  const seg = finding.segmentId ?? 'single';
  const src = finding.sourceSpan
    ? `s:${finding.sourceSpan.start}-${finding.sourceSpan.end}`
    : 's:none';
  const tgt = finding.targetSpan
    ? `t:${finding.targetSpan.start}-${finding.targetSpan.end}`
    : 't:none';
  if (!finding.sourceSpan && !finding.targetSpan) {
    return `${seg}|segment-level|${finding.key}`;
  }
  return `${seg}|${src}|${tgt}`;
}

/**
 * OP06a / F07: Group multiple QA findings that share the exact same UTF-16 span
 * into a single passage card while preserving every distinct rule finding and
 * rationale without collapsing protected or homonym warnings.
 */
export function groupQaFindingsBySpan(
  findings: readonly QaFinding[],
): QaPassageFindingGroup[] {
  const groupOrder: string[] = [];
  const buckets = new Map<string, QaFinding[]>();

  for (const finding of findings) {
    const key = buildSpanGroupKey(finding);
    const existing = buckets.get(key);
    if (existing) {
      existing.push(finding);
    } else {
      groupOrder.push(key);
      buckets.set(key, [finding]);
    }
  }

  return groupOrder.map((groupId) => {
    const items = buckets.get(groupId)!;
    const first = items[0]!;
    let highestSeverity: QaFindingSeverity = first.severity;
    let hasProtectedOverlap = false;
    let hasAmbiguousHomonym = false;
    let primarySurface = first.observedSurface;

    for (const item of items) {
      if (severityRank(item.severity) > severityRank(highestSeverity)) {
        highestSeverity = item.severity;
      }
      if (item.protectedOverlap) {
        hasProtectedOverlap = true;
      }
      if (item.kind === 'ambiguous-homonym') {
        hasAmbiguousHomonym = true;
      }
      if (!primarySurface && item.observedSurface) {
        primarySurface = item.observedSurface;
      }
    }

    return {
      groupId,
      segmentId: first.segmentId ?? null,
      sourceSpan: first.sourceSpan ?? null,
      targetSpan: first.targetSpan ?? null,
      primarySurface: primarySurface || 'segment',
      highestSeverity,
      hasProtectedOverlap,
      hasAmbiguousHomonym,
      findings: items,
    };
  });
}
