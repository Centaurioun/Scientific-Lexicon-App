import {
  isExpressionProtected,
  type EvidenceRecord,
  type Expression,
  type Provenance,
  type RetainedDocument,
  type StructuredProvenanceRef,
  type VerificationAssertion,
} from '@/domain/schema';

export interface ProvenanceDisplayLabels {
  readonly retainedSource: string;
  readonly row: string;
  readonly packet: string;
  readonly task: string;
  readonly digest?: string;
}

export type ExternalProvenanceRefInput =
  | (Extract<StructuredProvenanceRef, { readonly origin: 'staged-import' }> & {
      readonly fieldOrigin?: string;
    })
  | Extract<StructuredProvenanceRef, { readonly origin: 'reviewed-enrichment' }>
  | {
      readonly origin: 'shared-ai-review';
      readonly providerId: string;
      readonly modelId: string;
      readonly responseDigest: string;
      readonly objective?: string;
      readonly sourceLabel: string;
    }
  | {
      readonly origin: string;
      readonly sourceLabel?: string;
    };

export type InvalidSourceSpanReason =
  | 'empty-document'
  | 'non-integer-offset'
  | 'out-of-bounds'
  | 'empty-or-inverted-span'
  | 'surrogate-boundary';

export type RetainedSourceExcerpt =
  | {
      readonly status: 'valid';
      readonly exactSpan: string;
      readonly exactSpanTruncated: boolean;
      readonly beforeContext: string;
      readonly afterContext: string;
      readonly hasLeadingClip: boolean;
      readonly hasTrailingClip: boolean;
    }
  | {
      readonly status: 'invalid-span';
      readonly reason: InvalidSourceSpanReason;
    }
  | {
      readonly status: 'missing-document';
    };

export interface ProvenanceDisplayItem {
  readonly id: string;
  readonly kind: Provenance['kind'];
  readonly sourceSummary: string | null;
  readonly sourceExcerpt: RetainedSourceExcerpt | null;
  readonly externalRefSummary: string | null;
  readonly hasAnySource: boolean;
}

export interface ResolvedDefinitionEvidence {
  readonly id: string;
  readonly record: EvidenceRecord | null;
}

const DEFAULT_CONTEXT_WINDOW = 40;
const DEFAULT_MAX_EXACT_SPAN_LENGTH = 160;

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function splitsSurrogatePairAt(text: string, index: number): boolean {
  return (
    index > 0 &&
    index < text.length &&
    isHighSurrogate(text.charCodeAt(index - 1)) &&
    isLowSurrogate(text.charCodeAt(index))
  );
}

/** Slices `text.slice(0, maxLength)` without splitting a UTF-16 surrogate pair. */
function truncateUtf16Safe(
  text: string,
  maxLength: number,
): { readonly value: string; readonly truncated: boolean } {
  if (text.length <= maxLength) {
    return { value: text, truncated: false };
  }
  let cut = maxLength;
  if (cut > 0 && splitsSurrogatePairAt(text, cut)) {
    cut -= 1;
  }
  return { value: text.slice(0, cut), truncated: true };
}

/**
 * Counts expressions protected by an active, field- and value-matching user-confirmed
 * assertion using the authoritative `isExpressionProtected` predicate from `schema.ts`.
 * Excludes revoked, value-mismatched, field-mismatched, orphaned, and duplicate assertions.
 */
export function countProtectedExpressions(
  expressions: readonly Pick<Expression, 'id' | 'text'>[],
  assertions: readonly VerificationAssertion[],
): number {
  const assertionsByExpr = new Map<string, VerificationAssertion[]>();
  for (const assertion of assertions) {
    const bucket = assertionsByExpr.get(assertion.expressionId);
    if (bucket) {
      bucket.push(assertion);
    } else {
      assertionsByExpr.set(assertion.expressionId, [assertion]);
    }
  }

  let count = 0;
  for (const expr of expressions) {
    const exprAssertions = assertionsByExpr.get(expr.id);
    if (exprAssertions && isExpressionProtected(expr, exprAssertions)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Extracts a verbatim source span and separated surrounding context from
 * `RetainedDocument.text` using strict UTF-16 offset validation.
 *
 * Invalid spans (empty document, non-integer/non-finite offsets, out-of-bounds,
 * empty/inverted `[start, end)`, or offsets splitting a UTF-16 surrogate pair)
 * are explicitly flagged as `status: 'invalid-span'` rather than silently clamped.
 */
export function extractRetainedSourceExcerpt(
  text: string,
  start: number,
  end: number,
  contextWindow: number = DEFAULT_CONTEXT_WINDOW,
  maxExactSpanLength: number = DEFAULT_MAX_EXACT_SPAN_LENGTH,
): RetainedSourceExcerpt {
  if (!text || text.length === 0) {
    return { status: 'invalid-span', reason: 'empty-document' };
  }

  if (!Number.isInteger(start) || !Number.isInteger(end)) {
    return { status: 'invalid-span', reason: 'non-integer-offset' };
  }

  if (start < 0 || end > text.length) {
    return { status: 'invalid-span', reason: 'out-of-bounds' };
  }

  if (end <= start) {
    return { status: 'invalid-span', reason: 'empty-or-inverted-span' };
  }

  if (splitsSurrogatePairAt(text, start) || splitsSurrogatePairAt(text, end)) {
    return { status: 'invalid-span', reason: 'surrogate-boundary' };
  }

  const safeWindow = Math.max(
    0,
    Number.isFinite(contextWindow) ? Math.floor(contextWindow) : DEFAULT_CONTEXT_WINDOW,
  );
  const safeMaxExact = Math.max(
    1,
    Number.isFinite(maxExactSpanLength)
      ? Math.floor(maxExactSpanLength)
      : DEFAULT_MAX_EXACT_SPAN_LENGTH,
  );

  const rawExact = text.slice(start, end);
  const { value: exactSpan, truncated: exactSpanTruncated } = truncateUtf16Safe(
    rawExact,
    safeMaxExact,
  );

  let windowStart = Math.max(0, start - safeWindow);
  if (splitsSurrogatePairAt(text, windowStart)) {
    windowStart += 1;
  }

  let windowEnd = Math.min(text.length, end + safeWindow);
  if (splitsSurrogatePairAt(text, windowEnd)) {
    windowEnd -= 1;
  }

  const beforeContext = text.slice(windowStart, start);
  const afterContext = text.slice(end, windowEnd);

  return {
    status: 'valid',
    exactSpan,
    exactSpanTruncated,
    beforeContext,
    afterContext,
    hasLeadingClip: windowStart > 0,
    hasTrailingClip: windowEnd < text.length,
  };
}

/**
 * Formats structured `externalRef` metadata with explicit `origin` dispatch.
 * Supports `staged-import` (including optional PR #34 `fieldOrigin`),
 * `reviewed-enrichment`, forward-compatible `shared-ai-review` (PR #34),
 * and a safe fallback for unknown future origins.
 */
export function formatExternalRefSummary(
  externalRef: ExternalProvenanceRefInput,
  labels: Pick<ProvenanceDisplayLabels, 'row' | 'packet' | 'task' | 'digest'>,
): string {
  const sourceLabel = (externalRef.sourceLabel ?? '').trim();

  if (externalRef.origin === 'staged-import' && 'importFormat' in externalRef) {
    const parts = [
      externalRef.importFormat.toUpperCase(),
      `${labels.row} ${externalRef.rowIndex + 1}`,
    ];
    if (externalRef.reviewedAction) {
      parts.push(externalRef.reviewedAction);
    }
    if (externalRef.fieldOrigin) {
      parts.push(externalRef.fieldOrigin);
    }
    return `${sourceLabel} (${parts.join(', ')})`;
  }

  if (externalRef.origin === 'reviewed-enrichment' && 'packetId' in externalRef) {
    const shortPacketId = externalRef.packetId.slice(0, 8);
    const shortTaskId = externalRef.taskId.slice(0, 8);
    return `${sourceLabel} (${labels.packet} ${shortPacketId}, ${labels.task} ${shortTaskId})`;
  }

  if (externalRef.origin === 'shared-ai-review' && 'providerId' in externalRef) {
    const parts = [`${externalRef.providerId} / ${externalRef.modelId}`];
    if (externalRef.objective) {
      parts.push(externalRef.objective);
    }
    const digestLabel = labels.digest ?? 'digest';
    parts.push(`${digestLabel} ${externalRef.responseDigest.slice(0, 8)}`);
    return `${sourceLabel} (${parts.join(', ')})`;
  }

  return sourceLabel ? `${sourceLabel} (${externalRef.origin})` : externalRef.origin;
}

/** Formats a canonical `Provenance` record into structured display fields and a validated excerpt. */
export function formatProvenanceDisplay(
  prov: Provenance,
  docsById: ReadonlyMap<string, RetainedDocument>,
  labels: ProvenanceDisplayLabels,
): ProvenanceDisplayItem {
  let sourceSummary: string | null = null;
  let sourceExcerpt: RetainedSourceExcerpt | null = null;

  if (prov.source) {
    const doc = docsById.get(prov.source.documentId);
    const titleOrId = doc ? `"${doc.title}"` : prov.source.documentId.slice(0, 8);
    sourceSummary = `${labels.retainedSource} ${titleOrId} [${prov.source.start}, ${prov.source.end})`;
    sourceExcerpt = doc
      ? extractRetainedSourceExcerpt(doc.text, prov.source.start, prov.source.end)
      : { status: 'missing-document' };
  }

  const externalRefSummary = prov.externalRef
    ? formatExternalRefSummary(prov.externalRef, labels)
    : null;

  return {
    id: prov.id,
    kind: prov.kind,
    sourceSummary,
    sourceExcerpt,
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
