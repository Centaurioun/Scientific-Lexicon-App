import type {
  EvidenceRecord,
  Provenance,
  RetainedDocument,
  StructuredProvenanceRef,
  VerificationAssertion,
} from '@/domain/schema';

export interface ProvenanceDisplayLabels {
  readonly retainedSource: string;
  readonly row: string;
  readonly packet: string;
  readonly task: string;
}

export interface ProvenanceDisplayItem {
  readonly id: string;
  readonly kind: Provenance['kind'];
  readonly sourceSummary: string | null;
  readonly sourceQuote: string | null;
  readonly externalRefSummary: string | null;
  readonly hasAnySource: boolean;
}

export interface ResolvedDefinitionEvidence {
  readonly id: string;
  readonly record: EvidenceRecord | null;
}

const DEFAULT_CONTEXT_WINDOW = 40;
const DEFAULT_MAX_QUOTE_LENGTH = 160;

/** Counts only active user-confirmed assertions, matching `isExpressionProtected`. */
export function countActiveAssertions(
  assertions: readonly VerificationAssertion[],
): number {
  return assertions.filter((assertion) => assertion.status === 'active').length;
}

/**
 * Extracts a bounded, whitespace-normalized excerpt around `[start, end)` from
 * `RetainedDocument.text`, clamping out-of-range offsets without throwing.
 */
export function buildBoundedSourceQuote(
  text: string,
  start: number,
  end: number,
  contextWindow: number = DEFAULT_CONTEXT_WINDOW,
  maxQuoteLength: number = DEFAULT_MAX_QUOTE_LENGTH,
): string | null {
  if (!text || text.length === 0) return null;

  const length = text.length;
  const safeWindow = Math.max(0, Number.isFinite(contextWindow) ? Math.floor(contextWindow) : DEFAULT_CONTEXT_WINDOW);
  const safeMax = Math.max(16, Number.isFinite(maxQuoteLength) ? Math.floor(maxQuoteLength) : DEFAULT_MAX_QUOTE_LENGTH);

  const rawStart = Number.isFinite(start) ? Math.floor(start) : 0;
  const rawEnd = Number.isFinite(end) ? Math.floor(end) : rawStart;

  const clampedStart = Math.max(0, Math.min(length, rawStart));
  const clampedEnd = Math.max(clampedStart, Math.min(length, rawEnd));

  const windowStart = Math.max(0, clampedStart - safeWindow);
  const windowEnd = Math.min(length, clampedEnd + safeWindow);

  const normalized = text.slice(windowStart, windowEnd).replace(/\s+/g, ' ').trim();
  if (normalized.length === 0) return null;

  const hasLeadingClip = windowStart > 0;
  const truncated = normalized.length > safeMax;
  const body = truncated ? normalized.slice(0, safeMax).trimEnd() : normalized;
  const hasTrailingClip = windowEnd < length || truncated;

  return `${hasLeadingClip ? '…' : ''}${body}${hasTrailingClip ? '…' : ''}`;
}

/** Formats structured `externalRef` metadata for `staged-import` and `reviewed-enrichment`. */
export function formatExternalRefSummary(
  externalRef: StructuredProvenanceRef,
  labels: Pick<ProvenanceDisplayLabels, 'row' | 'packet' | 'task'>,
): string {
  if (externalRef.origin === 'staged-import') {
    const parts = [
      externalRef.importFormat.toUpperCase(),
      `${labels.row} ${externalRef.rowIndex + 1}`,
    ];
    if (externalRef.reviewedAction) {
      parts.push(externalRef.reviewedAction);
    }
    return `${externalRef.sourceLabel} (${parts.join(', ')})`;
  }

  const shortPacketId = externalRef.packetId.slice(0, 8);
  const shortTaskId = externalRef.taskId.slice(0, 8);
  return `${externalRef.sourceLabel} (${labels.packet} ${shortPacketId}, ${labels.task} ${shortTaskId})`;
}

/** Formats a canonical `Provenance` record into structured display fields and a bounded quote. */
export function formatProvenanceDisplay(
  prov: Provenance,
  docsById: ReadonlyMap<string, RetainedDocument>,
  labels: ProvenanceDisplayLabels,
): ProvenanceDisplayItem {
  let sourceSummary: string | null = null;
  let sourceQuote: string | null = null;

  if (prov.source) {
    const doc = docsById.get(prov.source.documentId);
    const titleOrId = doc ? `"${doc.title}"` : prov.source.documentId.slice(0, 8);
    sourceSummary = `${labels.retainedSource} ${titleOrId} [${prov.source.start}, ${prov.source.end})`;
    if (doc) {
      sourceQuote = buildBoundedSourceQuote(doc.text, prov.source.start, prov.source.end);
    }
  }

  const externalRefSummary = prov.externalRef
    ? formatExternalRefSummary(prov.externalRef, labels)
    : null;

  return {
    id: prov.id,
    kind: prov.kind,
    sourceSummary,
    sourceQuote,
    externalRefSummary,
    hasAnySource: prov.source !== null || prov.externalRef !== null,
  };
}

/** Filters `snapshot.evidence` to records linked to the focused concept or any of its expressions. */
export function selectConceptEvidence(
  evidence: readonly EvidenceRecord[],
  conceptId: string,
  expressionIds: ReadonlySet<string>,
): EvidenceRecord[] {
  return evidence.filter(
    (record) =>
      (record.targetKind === 'concept-metadata' && record.targetId === conceptId) ||
      (record.targetKind === 'expression' && expressionIds.has(record.targetId)),
  );
}

/** Resolves definition `evidenceIds` against `snapshot.evidence` by ID. */
export function resolveDefinitionEvidence(
  evidenceIds: readonly string[],
  evidenceById: ReadonlyMap<string, EvidenceRecord>,
): ResolvedDefinitionEvidence[] {
  return evidenceIds.map((id) => ({
    id,
    record: evidenceById.get(id) ?? null,
  }));
}
