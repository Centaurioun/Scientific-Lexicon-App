/**
 * Shared exact outbound consent architecture for Discover and Saved Lexicon AI Review.
 *
 * G02-F01: Both workspaces bind human dispatch authorization to the exact prepared
 * bounded packet plan digest, serialized packet content digests, ordered target
 * selection, requested fields, objective, deep-review flag, custom instructions,
 * provider, model, connection mode, account, credential epoch, session epoch,
 * and source/library freshness identity. Any change invalidates consent.
 */

import type { DiscoverAiMultiPacketPlan } from './discover-ai-review';
import type { DiscoverAiProviderId } from '../domain/discover-ai-review';
import type {
  ReviewFieldKind,
  ReviewObjective,
  ReviewTargetSourceKind,
} from '../domain/shared-terminology-review';

export interface AiReviewConsentContext {
  readonly sourceKind: ReviewTargetSourceKind;
  readonly planDigest: string;
  readonly packetContentDigests: readonly string[];
  readonly orderedTargetIds: readonly string[];
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly objective: ReviewObjective;
  readonly deepReview: boolean;
  readonly customInstruction: string;
  readonly provider: DiscoverAiProviderId;
  readonly model: string;
  readonly connectionMode: string;
  readonly accountIdentifier: string;
  readonly credentialEpoch: number;
  readonly sessionEpoch: number;
  readonly sourceFingerprint: string;
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly researchField?: string;
}

export interface AiReviewConsentValidationResult {
  readonly valid: boolean;
  readonly reason: string | null;
  readonly expectedKey: string;
}

function stableNormalizedInstruction(raw: string): string {
  return raw.trim();
}

function stableSortedFields(
  fields: readonly ReviewFieldKind[],
): readonly ReviewFieldKind[] {
  return Array.from(new Set(fields)).sort();
}

/**
 * Extracts ordered target IDs directly from a prepared packet plan.
 */
export function extractOrderedTargetIdsFromPlan(
  plan: DiscoverAiMultiPacketPlan,
): readonly string[] {
  const ordered: string[] = [];
  for (const item of plan.packets) {
    for (const candidate of item.packet.candidateGroups) {
      ordered.push(candidate.groupKey);
    }
  }
  return ordered;
}

/**
 * Extracts serialized packet content digests directly from a prepared packet plan.
 */
export function extractPacketContentDigestsFromPlan(
  plan: DiscoverAiMultiPacketPlan,
): readonly string[] {
  return plan.packets.map(
    (item) =>
      `${item.packetIndex}:${item.serializedContentDigest ?? item.packet.packetDigest}:${item.byteLength}`,
  );
}

/**
 * Computes a deterministic, exact consent binding string for a prepared outbound
 * AI review packet plan. Any change to the serialized packets, ordered target
 * selection, requested fields, objective, instructions, provider/model/account,
 * credential/session epoch, or library state yields a strictly different key.
 */
export function computeAiReviewConsentKey(ctx: AiReviewConsentContext): string {
  return JSON.stringify({
    v: 2,
    sourceKind: ctx.sourceKind,
    planDigest: ctx.planDigest,
    packetContentDigests: ctx.packetContentDigests,
    orderedTargetIds: ctx.orderedTargetIds,
    requestedFields: stableSortedFields(ctx.requestedFields),
    objective: ctx.objective,
    deepReview: ctx.deepReview,
    customInstruction: stableNormalizedInstruction(ctx.customInstruction),
    provider: ctx.provider,
    model: ctx.model.trim(),
    connectionMode: ctx.connectionMode.trim(),
    accountIdentifier: ctx.accountIdentifier.trim(),
    credentialEpoch: ctx.credentialEpoch,
    sessionEpoch: ctx.sessionEpoch,
    sourceFingerprint: ctx.sourceFingerprint,
    libraryGeneration: ctx.libraryGeneration,
    libraryRevision: ctx.libraryRevision,
    researchField: (ctx.researchField ?? '').trim(),
  });
}

/**
 * Verifies that the currently held human consent key matches the EXACT prepared
 * plan and live context immediately prior to dispatch. Fails closed on any mismatch.
 */
export function validateAiReviewConsentForDispatch(input: {
  readonly consentedKey: string | null;
  readonly activePlan: DiscoverAiMultiPacketPlan | null;
  readonly context: AiReviewConsentContext | null;
}): AiReviewConsentValidationResult {
  if (!input.activePlan || !input.context) {
    return {
      valid: false,
      reason:
        'Outbound packet plan is not prepared. Prepare and inspect the packet plan before dispatch.',
      expectedKey: '',
    };
  }
  if (input.activePlan.packets.length === 0) {
    return {
      valid: false,
      reason: 'Prepared packet plan contains zero outbound packets.',
      expectedKey: '',
    };
  }
  if (input.context.planDigest !== input.activePlan.planDigest) {
    return {
      valid: false,
      reason:
        'Prepared packet plan digest changed after consent; re-inspect and re-authorize before sending.',
      expectedKey: '',
    };
  }
  const actualDigests = extractPacketContentDigestsFromPlan(input.activePlan);
  if (
    actualDigests.length !== input.context.packetContentDigests.length ||
    actualDigests.some((d, i) => d !== input.context!.packetContentDigests[i])
  ) {
    return {
      valid: false,
      reason:
        'Serialized outbound packet content changed after consent; re-inspect and re-authorize before sending.',
      expectedKey: '',
    };
  }
  const actualOrderedIds = extractOrderedTargetIdsFromPlan(input.activePlan);
  if (
    actualOrderedIds.length !== input.context.orderedTargetIds.length ||
    actualOrderedIds.some((id, i) => id !== input.context!.orderedTargetIds[i])
  ) {
    return {
      valid: false,
      reason:
        'Ordered target selection changed after consent; re-inspect and re-authorize before sending.',
      expectedKey: '',
    };
  }

  const expectedKey = computeAiReviewConsentKey(input.context);
  if (!input.consentedKey || input.consentedKey !== expectedKey) {
    return {
      valid: false,
      reason:
        'Explicit human consent for the exact current outbound packet plan is required before sending any request.',
      expectedKey,
    };
  }
  return {
    valid: true,
    reason: null,
    expectedKey,
  };
}
