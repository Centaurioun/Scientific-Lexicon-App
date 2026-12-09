import {
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
  computeDiscoverPacketSerializedContentDigest,
  resolveDiscoverAiPacketOperatingCap,
  type DiscoverAiMultiPacketPlan,
  type DiscoverAiPacketPlanItem,
} from './discover-ai-review';
import type { ReviewGroup } from './review-groups';
import { digest } from '@/domain/changes';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiPacketCandidateGroup,
  type DiscoverAiPacketLexiconConceptSummary,
  type DiscoverAiProviderId,
  type DiscoverAiReviewPacketV1,
} from '@/domain/discover-ai-review';
import type { LibrarySnapshot } from '@/domain/schema';
import type {
  ReviewFieldKind,
  ReviewObjective,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import type { StagingCollectionRecord } from '@/domain/staging-collections';
import type {
  StagingAiPacketPlanBuildResult,
  StagingAiPerTargetCoverageSummary,
  StagingAiReviewCoverageSummary,
  StagingAiReviewScopeMode,
  StagingAiReviewTarget,
  StagingAiScopeSelectionResult,
} from './staging-ai-review/contracts';
import {
  collectVerifiedStagingAiCoverageKeys,
  computeStagingAiCoverageKey,
  computeStagingAiFieldCoverageKey,
  resolveRequestedFieldsForStagingObjective,
  summarizeStagingAiReviewCoverage,
} from './staging-ai-review/coverage';
import { buildSharedReviewEvaluationsFromStagingReview } from './staging-ai-review/evaluations';
import {
  buildMinimalStagingContextSnippet,
  buildSyntheticReviewGroupForTarget,
  validateAndGroundStagingAiReviewResponse,
} from './staging-ai-review/grounding';
import {
  partitionStagingFieldsAfterLocalReconciliation,
  selectStagingAiReviewScope,
} from './staging-ai-review/scope';

/**
 * TF-AI-01 G05 — Staging Collection AI Review Adapter for the Shared Review Engine
 *
 * Reuses the unified Shared Terminology Review contracts, Discover bounded packet
 * transport, AiReviewConsentContext, and DiscoverAiPlanExecutionController without
 * creating a third independent review framework or persisting staging AI proposals
 * into `termforge-review-inbox-v1` or `termforge-library-v1`.
 */

export type {
  StagingAiPacketPlanBuildResult,
  StagingAiPerTargetCoverageSummary,
  StagingAiReviewCoverageSummary,
  StagingAiReviewScopeMode,
  StagingAiReviewTarget,
  StagingAiScopeSelectionResult,
};

export {
  buildSharedReviewEvaluationsFromStagingReview,
  collectVerifiedStagingAiCoverageKeys,
  computeStagingAiCoverageKey,
  computeStagingAiFieldCoverageKey,
  partitionStagingFieldsAfterLocalReconciliation,
  selectStagingAiReviewScope,
  summarizeStagingAiReviewCoverage,
  validateAndGroundStagingAiReviewResponse,
};

/**
 * Prepares the EXACT bounded outbound packet plan for staged rows BEFORE consent.
 * - Never includes raw unmapped file columns, raw CSV strings, or secrets.
 * - Omits compatible existing canonical fields from `fill-missing` gap requests.
 * - Attaches only compact canonical summaries of candidate matches per packet.
 * - Respects provider packet group cap and 256 KiB per-packet byte bound.
 */
export async function buildStagingAiReviewPacketPlan(params: {
  readonly collection: StagingCollectionRecord;
  readonly targets: readonly StagingAiReviewTarget[];
  readonly snapshot: LibrarySnapshot;
  readonly providerId: DiscoverAiProviderId;
  readonly connectionMode?: 'chatgpt-plan' | 'api-key' | 'local-only';
  readonly modelId?: string;
  readonly reviewObjective?: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly deepReview?: boolean;
  readonly refinementInstruction?: string;
  readonly maxGroupsPerPacket?: number;
}): Promise<StagingAiPacketPlanBuildResult> {
  const reviewObjective: ReviewObjective = params.reviewObjective ?? 'fill-missing';
  const requestedFields = resolveRequestedFieldsForStagingObjective(
    reviewObjective,
    params.requestedFields,
  );
  const deepReview = Boolean(params.deepReview);
  const refinementInstruction = (params.refinementInstruction ?? '').trim();
  const operatingCap = resolveDiscoverAiPacketOperatingCap({
    providerId: params.providerId,
    connectionMode:
      params.connectionMode === 'local-only' ? undefined : params.connectionMode,
    requestedMaxGroupsPerPacket: params.maxGroupsPerPacket,
  });

  const nowIso = new Date().toISOString();
  const runId = `staging:${params.collection.collectionId}:${params.collection.collectionGeneration}:rev-${params.collection.collectionRevision}`;
  const orderedTargetDigests = params.targets.map(
    (t) => `${t.row.rowId}@${t.rowWorkingDigest}`,
  );
  const sourceTextDigest = await digest({
    collectionId: params.collection.collectionId,
    collectionGeneration: params.collection.collectionGeneration,
    collectionRevision: params.collection.collectionRevision,
    orderedTargetDigests,
    reviewObjective,
    requestedFields,
  });

  const targetsByRowId = new Map<string, StagingAiReviewTarget>();
  const omittedCompatibleFieldsByRowId = new Map<string, readonly ReviewFieldKind[]>();
  const outboundGapFieldsByRowId = new Map<string, readonly ReviewFieldKind[]>();
  const reviewGroups: ReviewGroup[] = [];
  const candidateGroupsAll: DiscoverAiPacketCandidateGroup[] = [];

  for (const target of params.targets) {
    targetsByRowId.set(target.row.rowId, target);
    omittedCompatibleFieldsByRowId.set(target.row.rowId, target.omittedCompatibleFields);
    outboundGapFieldsByRowId.set(target.row.rowId, target.outboundGapFields);
    reviewGroups.push(buildSyntheticReviewGroupForTarget(target));

    const matchedIds = target.reconciliation.canonicalMatches.map((m) => m.conceptId);
    const variants: Array<{ readonly surface: string; readonly count: number }> = [];
    for (const s of [
      target.row.workingValues.enExpression,
      target.row.workingValues.trExpression,
      target.row.workingValues.abbreviation,
    ]) {
      const clean = s?.trim();
      if (clean && !variants.some((v) => v.surface === clean)) {
        variants.push({ surface: clean, count: 1 });
      }
    }

    candidateGroupsAll.push({
      groupKey: target.row.rowId,
      displaySurface: target.displaySurface,
      normalizedSurface: target.displaySurface.trim().toLowerCase(),
      languageTag: target.languageTag,
      occurrenceCount: 1,
      representativeOccurrenceId: target.row.rowId,
      representativeSpan: { start: 0, end: 0 },
      variants,
      states: matchedIds.length > 0 ? ['known-form'] : ['new-candidate'],
      matchedConceptIds: matchedIds,
      qualityCategory: target.reconciliation.classification,
      priorityTier:
        target.reconciliation.classification === 'conflicting-field-values' ||
        target.reconciliation.classification === 'imported-more-complete' ||
        target.reconciliation.classification === 'potentially-new'
          ? 'high'
          : 'normal',
      contextSnippet: buildMinimalStagingContextSnippet(target),
    });
  }

  const conceptsById = new Map(params.snapshot.concepts.map((c) => [c.id, c]));
  const exprsByConcept = new Map<string, string[]>();
  for (const e of params.snapshot.expressions) {
    if (e.lifecycleStatus !== 'active') continue;
    const list = exprsByConcept.get(e.conceptId) ?? [];
    list.push(e.text);
    exprsByConcept.set(e.conceptId, list);
  }

  const encoder = new TextEncoder();
  const rawPackets: Array<{
    readonly packetIndex: number;
    readonly packet: DiscoverAiReviewPacketV1;
    readonly byteLength: number;
    readonly groupCount: number;
    readonly serializedContentDigest: string;
  }> = [];

  let cursor = 0;
  let packetIndex = 1;
  while (cursor < candidateGroupsAll.length) {
    const batchCandidates: DiscoverAiPacketCandidateGroup[] = [];
    const seenLexIds = new Set<string>();
    const batchLexiconSummaries: DiscoverAiPacketLexiconConceptSummary[] = [];

    while (cursor < candidateGroupsAll.length && batchCandidates.length < operatingCap) {
      const nextCg = candidateGroupsAll[cursor]!;
      const nextAddedSummaries: DiscoverAiPacketLexiconConceptSummary[] = [];

      for (const cid of nextCg.matchedConceptIds) {
        if (seenLexIds.has(cid)) continue;
        const c = conceptsById.get(cid);
        if (!c || c.lifecycleStatus !== 'active') continue;
        seenLexIds.add(cid);
        const exprTexts = exprsByConcept.get(cid) ?? [];
        nextAddedSummaries.push({
          conceptId: cid,
          preferredLabel: exprTexts[0] ?? cid,
          subjectFields: [...c.subjectFields],
          lifecycleStatus: c.lifecycleStatus,
          hasProtectedExpressions: false,
          expressions: exprTexts.slice(0, 8),
        });
      }

      const tentativePacket: Omit<DiscoverAiReviewPacketV1, 'packetDigest'> = {
        schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
        exportedAtIso: nowIso,
        runId,
        sourceTextDigest,
        libraryGeneration: params.snapshot.libraryGeneration,
        baseLibraryRevision: params.snapshot.libraryRevision,
        reviewObjective,
        deepReview,
        ...(refinementInstruction ? { refinementInstruction } : {}),
        candidateGroups: [...batchCandidates, nextCg],
        lexiconConcepts: [...batchLexiconSummaries, ...nextAddedSummaries],
      };

      const tentativeBytes = encoder.encode(JSON.stringify(tentativePacket)).byteLength + 96;
      if (
        batchCandidates.length > 0 &&
        tentativeBytes > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES
      ) {
        for (const s of nextAddedSummaries) {
          seenLexIds.delete(s.conceptId);
        }
        break;
      }

      if (tentativeBytes > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES) {
        throw new Error(
          `Staged row "${nextCg.displaySurface}" exceeds the 256 KiB per-packet payload limit (${tentativeBytes} bytes). Reduce large definition/note length before external send.`,
        );
      }

      batchCandidates.push(nextCg);
      batchLexiconSummaries.push(...nextAddedSummaries);
      cursor += 1;
    }

    const packetBody: Omit<DiscoverAiReviewPacketV1, 'packetDigest'> = {
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      exportedAtIso: nowIso,
      runId,
      sourceTextDigest,
      libraryGeneration: params.snapshot.libraryGeneration,
      baseLibraryRevision: params.snapshot.libraryRevision,
      reviewObjective,
      deepReview,
      ...(refinementInstruction ? { refinementInstruction } : {}),
      candidateGroups: batchCandidates,
      lexiconConcepts: batchLexiconSummaries,
    };

    const packetDigest = await digest(packetBody);
    const fullPacket: DiscoverAiReviewPacketV1 = {
      ...packetBody,
      packetDigest,
    };
    const byteLength = encoder.encode(JSON.stringify(fullPacket)).byteLength;
    const serializedContentDigest =
      await computeDiscoverPacketSerializedContentDigest(fullPacket);

    rawPackets.push({
      packetIndex,
      packet: fullPacket,
      byteLength,
      groupCount: batchCandidates.length,
      serializedContentDigest,
    });
    packetIndex += 1;
  }

  const totalPackets = rawPackets.length;
  const packets: DiscoverAiPacketPlanItem[] = rawPackets.map((rp) => ({
    packetIndex: rp.packetIndex,
    totalPackets,
    packet: rp.packet,
    byteLength: rp.byteLength,
    groupCount: rp.groupCount,
    status: 'pending',
    serializedContentDigest: rp.serializedContentDigest,
  }));

  const orderedRowIds = params.targets.map((t) => t.row.rowId);
  const planDigest = await digest({
    runId,
    sourceTextDigest,
    libraryGeneration: params.snapshot.libraryGeneration,
    baseLibraryRevision: params.snapshot.libraryRevision,
    collectionGeneration: params.collection.collectionGeneration,
    collectionRevision: params.collection.collectionRevision,
    providerId: params.providerId,
    connectionMode: params.connectionMode ?? 'default',
    modelId: (params.modelId ?? 'default').trim(),
    reviewObjective,
    requestedFields: [...requestedFields].sort(),
    orderedRowIds,
    orderedTargetDigests,
    deepReview,
    refinementInstruction,
    packetDigests: packets.map((p) => p.packet.packetDigest),
    packetSerializedContentDigests: packets.map(
      (p) => p.serializedContentDigest ?? p.packet.packetDigest,
    ),
  });

  const plan: DiscoverAiMultiPacketPlan = {
    planDigest,
    runId,
    sourceTextDigest,
    libraryGeneration: params.snapshot.libraryGeneration,
    baseLibraryRevision: params.snapshot.libraryRevision,
    providerId: params.providerId,
    modelId: (params.modelId ?? 'default').trim(),
    refinementInstruction,
    effectiveMaxGroupsPerPacket: operatingCap,
    reviewObjective,
    deepReview,
    totalEligibleGroups: params.targets.length,
    totalByteLength: packets.reduce((sum, p) => sum + p.byteLength, 0),
    packets,
  };

  return {
    plan,
    targetsByRowId,
    reviewGroups,
    omittedCompatibleFieldsByRowId,
    outboundGapFieldsByRowId,
  };
}

/**
 * Runs 100% local deterministic pre-analysis across selected staged rows (0 network calls).
 */
export function runLocalDeterministicStagingReview(params: {
  readonly collection: StagingCollectionRecord;
  readonly targets: readonly StagingAiReviewTarget[];
  readonly snapshot: LibrarySnapshot;
  readonly objective?: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
}): readonly SharedReviewTargetEvaluation[] {
  return buildSharedReviewEvaluationsFromStagingReview({
    collection: params.collection,
    recommendations: [],
    targets: params.targets,
    snapshot: params.snapshot,
    objective: params.objective ?? 'fill-missing',
    requestedFields: params.requestedFields,
    deepReview: false,
    providerId: 'manual-packet',
    modelId: 'g04-local-reconciler-v1',
    isLocalDeterministic: true,
  });
}

export {
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
};
