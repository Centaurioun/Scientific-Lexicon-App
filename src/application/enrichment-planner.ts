import type { SourceEvidenceCandidate } from '@/adapters/sources/synthetic-source-adapter';
import { proposeChange } from './library';
import {
  deepFreeze,
  type ChangeOp,
  type ChangePayload,
  type ProposedChange,
} from '@/domain/changes';
import {
  areLanguagesDuplicateCompatible,
  computeConservativeDuplicateKey,
} from '@/domain/duplicate-policy';
import type { ReviewComparisonSummary } from '@/domain/review-comparison';
import { REVIEW_EXCHANGE_LIMITS, type ReviewTaskPacketV1 } from '@/domain/review-exchange';
import {
  computeEnrichmentReviewIntentDigest,
  type EnrichmentSelectedProposalItem,
} from '@/domain/review-guard';
import {
  formatLanguageUse,
  isExpressionProtected,
  parseLibrarySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  type ExpressionRole,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';

export class EnrichmentPlanningError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnrichmentPlanningError';
  }
}

export interface EnrichmentProposalSelectionItem {
  readonly operation: 'addExpression';
  readonly targetConceptId: string;
  readonly expectedConceptRevision: number;
  readonly text: string;
  readonly language: LanguageUse;
  readonly role: ExpressionRole;
  readonly responseDigest: string;
  readonly suggestionId: string;
  readonly slotId: string;
}

export interface EnrichmentBeforeAfterPreview {
  readonly operation: 'addExpression';
  readonly targetConceptId: string;
  readonly beforeExpressions: readonly {
    readonly id: string;
    readonly text: string;
    readonly language: string;
    readonly role: ExpressionRole;
    readonly protected: boolean;
  }[];
  readonly afterExpression: {
    readonly text: string;
    readonly language: string;
    readonly role: ExpressionRole;
  };
}

export interface PlannedEnrichmentChange {
  readonly proposal: ProposedChange;
  readonly reviewIntentDigest: string;
  readonly selectedItems: readonly EnrichmentSelectedProposalItem[];
  readonly beforeAfterPreviews: readonly EnrichmentBeforeAfterPreview[];
  readonly provenanceLimitationDisclosure: string;
}

export const ENRICHMENT_PROVENANCE_LIMITATION_DISCLOSURE =
  'Approved enrichment expressions retain the canonical response digest, task packet ID, reviewer slot, and a content-derived suggestion ID as structured provenance. Raw responses, prompts, model claims, and source excerpts are not persisted; this provenance does not establish scientific validity.';

const FORBIDDEN_EXTERNAL_ID_KEYS = new Set([
  'id',
  'expressionId',
  'conceptId',
  'provenanceId',
  'assertionId',
  'opId',
  'batchId',
]);

function assertNoExternalCanonicalIds(item: unknown): void {
  if (typeof item !== 'object' || item === null) {
    throw new EnrichmentPlanningError('Selection item must be a plain object.');
  }
  for (const key of Object.keys(item as Record<string, unknown>)) {
    if (FORBIDDEN_EXTERNAL_ID_KEYS.has(key)) {
      throw new EnrichmentPlanningError(
        `Forbidden externally supplied canonical ID field "${key}" rejected fail-closed; TermForge allocates all canonical IDs locally.`,
      );
    }
  }
}

function allocateUniqueId(
  existingIds: Set<string>,
  idGenerator: () => string,
  label: string,
): string {
  const id = idGenerator();
  if (!id || existingIds.has(id)) {
    throw new EnrichmentPlanningError(
      `ID collision: generated ${label} ID "${id}" already exists in snapshot or batch.`,
    );
  }
  existingIds.add(id);
  return id;
}

/**
 * Pure additive enrichment ChangeSet planner (WP04 F7 + T3 narrowing).
 * Produces an immutable `ProposedChange` containing ONLY `addExpression` operations
 * targeting concepts inside the active ReviewTaskPacket, with `kind: 'reviewed-enrichment',
 * source: null`, structured `reviewed-enrichment` `externalRef` provenance (while raw
 * prompts, responses, model claims, and source excerpts remain non-canonical),
 * zero assertions, zero externally supplied canonical IDs, and max 250 operations.
 */
export async function buildEnrichmentProposalPlan(params: {
  readonly snapshot: LibrarySnapshot;
  readonly packet: ReviewTaskPacketV1;
  readonly selectedItems: readonly EnrichmentProposalSelectionItem[];
  readonly timestamp?: string;
  readonly idGenerator?: () => string;
}): Promise<PlannedEnrichmentChange> {
  const validSnapshot = parseLibrarySnapshot(params.snapshot);
  const { packet, selectedItems } = params;

  if (packet.baseLibraryRevision !== validSnapshot.libraryRevision) {
    throw new EnrichmentPlanningError(
      `Stale ReviewTaskPacket: packet revision ${packet.baseLibraryRevision} does not match current library revision ${validSnapshot.libraryRevision}.`,
    );
  }

  if (selectedItems.length === 0) {
    throw new EnrichmentPlanningError(
      'Select at least one reviewed additive suggestion before building an enrichment proposal.',
    );
  }
  if (selectedItems.length > REVIEW_EXCHANGE_LIMITS.maxEnrichmentOperations) {
    throw new EnrichmentPlanningError(
      `Enrichment proposal exceeds maximum ${REVIEW_EXCHANGE_LIMITS.maxEnrichmentOperations} atomic operations (selected ${selectedItems.length}).`,
    );
  }

  const now = params.timestamp ?? new Date().toISOString();
  const idGenerator = params.idGenerator ?? (() => globalThis.crypto.randomUUID());

  const existingExprIds = new Set(validSnapshot.expressions.map((e) => e.id));
  const existingProvIds = new Set(validSnapshot.provenance.map((p) => p.id));
  const existingBatchIds = new Set(validSnapshot.batches.map((b) => b.batchId));
  const existingOpIds = new Set(validSnapshot.audit.map((a) => a.opId));

  const conceptMap = new Map(validSnapshot.concepts.map((c) => [c.id, c]));
  const runningConceptRevision = new Map(validSnapshot.concepts.map((c) => [c.id, c.revision]));
  const exprsByConcept = new Map<string, typeof validSnapshot.expressions>();
  for (const expr of validSnapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const packetTargetIds = new Set(packet.selectedTargets.map((t) => t.conceptId));
  const batchId = allocateUniqueId(existingBatchIds, idGenerator, 'batch');

  const ops: ChangeOp[] = [];
  const normalizedSelected: EnrichmentSelectedProposalItem[] = [];
  const beforeAfterPreviews: EnrichmentBeforeAfterPreview[] = [];
  const batchSeenConceptSurface = new Set<string>();

  for (const item of selectedItems) {
    assertNoExternalCanonicalIds(item);
    if ((item as { operation?: unknown }).operation !== 'addExpression') {
      throw new EnrichmentPlanningError(
        `Unsupported enrichment operation "${String((item as { operation?: unknown }).operation)}": only "addExpression" against active ReviewTaskPacket targets is permitted.`,
      );
    }

    if (!item.targetConceptId) {
      throw new EnrichmentPlanningError('addExpression requires an explicit targetConceptId.');
    }
    if (!packetTargetIds.has(item.targetConceptId)) {
      throw new EnrichmentPlanningError(
        `Target concept ${item.targetConceptId} is outside active ReviewTaskPacket scope.`,
      );
    }
    const concept = conceptMap.get(item.targetConceptId);
    if (!concept) {
      throw new EnrichmentPlanningError(
        `Target concept ${item.targetConceptId} no longer exists in snapshot.`,
      );
    }
    if (item.expectedConceptRevision !== concept.revision) {
      throw new EnrichmentPlanningError(
        `Stale concept ${concept.id} revision: expected ${item.expectedConceptRevision}, current is ${concept.revision}.`,
      );
    }

    const itemKeyInfo = computeConservativeDuplicateKey(item.text, item.language);
    const existingConceptExprs = exprsByConcept.get(concept.id) ?? [];
    for (const existing of existingConceptExprs) {
      if (existing.text === item.text) {
        if (isExpressionProtected(existing, validSnapshot.assertions)) {
          throw new EnrichmentPlanningError(
            `Protected duplicate blocked on concept ${concept.id}: expression "${existing.text}" already exists with an active user-confirmed assertion.`,
          );
        }
        throw new EnrichmentPlanningError(
          `Duplicate expression blocked on concept ${concept.id}: exact form "${item.text}" already exists.`,
        );
      }
      if (
        itemKeyInfo.kind !== 'exact' &&
        areLanguagesDuplicateCompatible(existing.language, item.language)
      ) {
        const existingKey = computeConservativeDuplicateKey(existing.text, existing.language);
        if (
          existingKey.kind === itemKeyInfo.kind &&
          existingKey.canonicalKey === itemKeyInfo.canonicalKey
        ) {
          throw new EnrichmentPlanningError(
            `Duplicate case-variant blocked on concept ${concept.id}: "${item.text}" collides with existing expression "${existing.text}" under conservative case policy.`,
          );
        }
      }
    }

    const intraKey = `${concept.id}\u0000${itemKeyInfo.kind}:${itemKeyInfo.canonicalKey}`;
    if (batchSeenConceptSurface.has(intraKey)) {
      throw new EnrichmentPlanningError(
        `Duplicate selection in batch: concept ${concept.id} already includes "${item.text}".`,
      );
    }
    batchSeenConceptSurface.add(intraKey);

    const expectedRevForOp = runningConceptRevision.get(concept.id)!;
    runningConceptRevision.set(concept.id, expectedRevForOp + 1);

    const opId = allocateUniqueId(existingOpIds, idGenerator, 'op');
    const exprId = allocateUniqueId(existingExprIds, idGenerator, 'expression');
    const provId = allocateUniqueId(existingProvIds, idGenerator, 'provenance');

    ops.push({
      kind: 'addExpression',
      opId,
      expectedConceptRevision: expectedRevForOp,
      expression: createExpressionRecord({
        id: exprId,
        conceptId: concept.id,
        text: item.text,
        language: item.language,
        role: item.role,
        createdAt: now,
        updatedAt: now,
      }),
      provenance: createProvenanceRecord({
        id: provId,
        expressionId: exprId,
        kind: 'reviewed-enrichment',
        createdAt: now,
        source: null,
        externalRef: {
          origin: 'reviewed-enrichment',
          packetId: packet.taskId,
          taskId: packet.taskId,
          slotId: item.slotId,
          responseDigest: item.responseDigest,
          suggestionId: item.suggestionId,
          sourceLabel: 'Reviewed synthetic enrichment suggestion',
        },
      }),
    });

    normalizedSelected.push({
      operation: 'addExpression',
      targetConceptId: concept.id,
      expectedConceptRevision: item.expectedConceptRevision,
      text: item.text,
      language: item.language,
      role: item.role,
      responseDigest: item.responseDigest,
      suggestionId: item.suggestionId,
      slotId: item.slotId,
    });

    beforeAfterPreviews.push({
      operation: 'addExpression',
      targetConceptId: concept.id,
      beforeExpressions: existingConceptExprs.map((e) => ({
        id: e.id,
        text: e.text,
        language: formatLanguageUse(e.language),
        role: e.role,
        protected: isExpressionProtected(e, validSnapshot.assertions),
      })),
      afterExpression: {
        text: item.text,
        language: formatLanguageUse(item.language),
        role: item.role,
      },
    });
  }

  const payload: ChangePayload = {
    schemaVersion: 2,
    libraryGeneration: validSnapshot.libraryGeneration,
    batchId,
    baseLibraryRevision: validSnapshot.libraryRevision,
    ops,
  };

  const proposal = await proposeChange(validSnapshot, payload);
  const reviewIntentDigest = await computeEnrichmentReviewIntentDigest({
    taskId: packet.taskId,
    taskDigest: packet.taskDigest,
    baseLibraryRevision: validSnapshot.libraryRevision,
    selectedItems: normalizedSelected,
  });

  return deepFreeze({
    proposal,
    reviewIntentDigest,
    selectedItems: normalizedSelected,
    beforeAfterPreviews,
    provenanceLimitationDisclosure: ENRICHMENT_PROVENANCE_LIMITATION_DISCLOSURE,
  });
}

/**
 * Builds an explicit non-canonical session evidence report for optional user download.
 * Never persisted into canonical LibrarySnapshot v2 or portable backup.
 */
export function buildSessionEvidenceReport(params: {
  readonly packet: ReviewTaskPacketV1;
  readonly comparison: ReviewComparisonSummary | null;
  readonly evidenceCandidates: readonly SourceEvidenceCandidate[];
  readonly generatedAt?: string;
}): string {
  const report = {
    reportFormat: 'NON_CANONICAL_SESSION_EVIDENCE_REPORT',
    version: 1,
    warning: `Non-canonical session evidence export only. NOT a portable TermForge backup and NOT durable canonical provenance. Approved enrichment commits retain structured reviewed-enrichment provenance. ${ENRICHMENT_PROVENANCE_LIMITATION_DISCLOSURE}`,
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    taskId: params.packet.taskId,
    taskDigest: params.packet.taskDigest,
    baseLibraryRevision: params.packet.baseLibraryRevision,
    sourceEvidenceCandidates: params.evidenceCandidates,
    comparisonSummary: params.comparison,
  };
  return JSON.stringify(report, null, 2);
}
