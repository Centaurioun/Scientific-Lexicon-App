import {
  activeCanonicalExpressions,
  isExpressionProtected,
  type LibrarySnapshot,
  type Provenance,
  type RetainedDocument,
  type StructuredProvenanceRef,
} from '@/domain/schema';

export interface ExternalProvenanceLabels {
  readonly row: string;
  readonly packet: string;
  readonly task: string;
}

export interface ProvenanceDisplayLabels extends ExternalProvenanceLabels {
  readonly retainedSource: string;
  readonly externalAttribution: string;
  readonly noRetainedSource: string;
}

const DEFAULT_EXTERNAL_PROVENANCE_LABELS: ExternalProvenanceLabels = {
  row: 'row',
  packet: 'packet',
  task: 'task',
};

/**
 * Counts unique active expressions (in active concepts) that are effectively
 * protected under the canonical `isExpressionProtected` predicate.
 */
export function countProtectedActiveExpressions(snapshot: LibrarySnapshot): number {
  let count = 0;
  for (const expr of activeCanonicalExpressions(snapshot)) {
    if (isExpressionProtected(expr, snapshot.assertions)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Formats a structured `externalRef` provenance record for compact display in `/library`.
 * Dispatches explicitly on known origins and falls back safely for additive schema
 * extensions (such as `'shared-ai-review'` or future origins) without throwing.
 */
export function formatExternalProvenanceRef(
  ref: StructuredProvenanceRef,
  labels: ExternalProvenanceLabels = DEFAULT_EXTERNAL_PROVENANCE_LABELS,
): string {
  const label = ref.sourceLabel.trim();
  if (ref.origin === 'staged-import') {
    return `${label} (${ref.importFormat.toUpperCase()}, ${labels.row} ${ref.rowIndex + 1})`;
  }
  if (ref.origin === 'reviewed-enrichment') {
    return `${label} (${labels.packet} ${ref.packetId.slice(0, 8)}, ${labels.task} ${ref.taskId.slice(0, 8)})`;
  }
  const extensible = ref as {
    origin?: unknown;
    providerId?: unknown;
    modelId?: unknown;
  };
  if (
    extensible.origin === 'shared-ai-review' &&
    typeof extensible.providerId === 'string' &&
    typeof extensible.modelId === 'string'
  ) {
    return `${label} (${extensible.providerId} / ${extensible.modelId})`;
  }
  const originText =
    typeof extensible.origin === 'string' && extensible.origin.trim().length > 0
      ? extensible.origin.trim()
      : null;
  return originText ? `${label} (${originText})` : label;
}

/**
 * Formats a provenance record's retained source evidence and/or external attribution,
 * explicitly distinguishing retained source spans (`prov.source`) from non-retained
 * external attribution (`prov.externalRef`).
 */
export function formatProvenanceAttribution(
  prov: Pick<Provenance, 'source' | 'externalRef'>,
  docsById: ReadonlyMap<string, Pick<RetainedDocument, 'title'>>,
  labels: ProvenanceDisplayLabels,
): string {
  const parts: string[] = [];
  if (prov.source) {
    const title = docsById.get(prov.source.documentId)?.title ?? prov.source.documentId.slice(0, 8);
    parts.push(`${labels.retainedSource} "${title}" [${prov.source.start}, ${prov.source.end})`);
  }
  if (prov.externalRef) {
    parts.push(
      `${labels.externalAttribution} ${formatExternalProvenanceRef(prov.externalRef, labels)}`,
    );
  }
  if (parts.length === 0) {
    return labels.noRetainedSource;
  }
  return parts.join(' · ');
}
