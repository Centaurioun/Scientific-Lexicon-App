import type {
  EvaluatedDiscoverAiReview,
  GroundedAiGroupRecommendation,
} from '../discover-ai-review';
import type { ReviewGroup } from '../review-groups';
import {
  detectPromptInjectionAttempt,
  verifyProtectedScientificNotation,
} from '../shared-terminology-review';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiGroupRecommendation,
  type DiscoverAiRecommendedAction,
  type DiscoverAiReviewPacketV1,
  type DiscoverAiReviewResponseV1,
} from '../../domain/discover-ai-review';
import type { LibrarySnapshot } from '../../domain/schema';
import {
  computeStagedRowWorkingDigestSync,
  type StagingCollectionRecord,
} from '../../domain/staging-collections';
import type { StagingAiReviewTarget } from './contracts';

const VALID_ACTIONS = new Set<DiscoverAiRecommendedAction>([
  'approve-create-concept',
  'approve-link-existing',
  'link-variant-to-group',
  'propose-phrasebank',
  'dismiss-noise',
]);

function clipBoundedText(value: string | null | undefined, maxChars = 320): string {
  const clean = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '—';
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

export function buildMinimalStagingContextSnippet(target: StagingAiReviewTarget): string {
  const { row, reconciliation, omittedCompatibleFields, outboundGapFields } = target;
  const parts: string[] = [
    `[STAGING:${target.collectionId.slice(0, 12)}#r${row.rowNumber}]`,
    `Local=${reconciliation.classification}`,
  ];
  if (row.groupKey) parts.push(`Group=${clipBoundedText(row.groupKey, 48)}`);
  if (row.workingValues.enExpression) {
    parts.push(`WorkEN=${clipBoundedText(row.workingValues.enExpression, 120)}`);
  }
  if (row.workingValues.trExpression) {
    parts.push(`WorkTR=${clipBoundedText(row.workingValues.trExpression, 120)}`);
  }
  if (row.workingValues.abbreviation) {
    parts.push(`Abbr=${clipBoundedText(row.workingValues.abbreviation, 40)}`);
  }
  if (row.workingValues.subjectField) {
    parts.push(`Subj=${clipBoundedText(row.workingValues.subjectField, 80)}`);
  }
  if (row.workingValues.definition) {
    parts.push(`Def=${clipBoundedText(row.workingValues.definition, 160)}`);
  }
  if (omittedCompatibleFields.length > 0) {
    parts.push(`OmitCompatible=[${omittedCompatibleFields.join(',')}]`);
  }
  if (outboundGapFields.length > 0) {
    parts.push(`AskFields=[${outboundGapFields.join(',')}]`);
  } else {
    parts.push(`AskFields=[assessment-only]`);
  }
  return parts.join(' | ');
}

export function buildSyntheticReviewGroupForTarget(target: StagingAiReviewTarget): ReviewGroup {
  const matchedIds = target.reconciliation.canonicalMatches.map((m) => m.conceptId);
  const state = matchedIds.length > 0 ? ('known-form' as const) : ('new-candidate' as const);
  return {
    key: target.row.rowId,
    scopeId: target.collectionId,
    familyKind: 'exact',
    displaySurface: target.displaySurface,
    normalizedSurface: target.displaySurface.trim().toLowerCase(),
    occurrenceCount: 1,
    firstStart: target.row.rowNumber,
    firstEnd: target.row.rowNumber,
    variants: [{ surface: target.displaySurface, count: 1, firstStart: target.row.rowNumber }],
    states: [state],
    countsByState:
      matchedIds.length > 0
        ? { 'known-form': 1 }
        : { 'new-candidate': 1 },
    hasMixedState: false,
    hasMixedAssociations:
      target.reconciliation.classification === 'ambiguous-multi-concept-match' ||
      target.reconciliation.classification === 'possible-homonym',
    subgroups: [
      {
        subgroupKey: `${target.row.rowId}:0`,
        surface: target.displaySurface,
        state,
        conceptIds: matchedIds,
        expressionIds: [],
        occurrences: [],
        count: 1,
        firstStart: target.row.rowNumber,
        firstEnd: target.row.rowNumber,
        rankedCandidate: null,
        rankIndex: null,
      },
    ],
    occurrences: [],
    primaryRankedCandidate: null,
    primaryRankIndex: null,
  };
}

/**
 * Validates and grounds a raw provider JSON response for a staged collection packet.
 * Rejects stale snapshots, mismatched packetDigest, oversized payloads, malformed JSON,
 * and out-of-scope fabricated `groupKey` IDs not present in `expectedPacket.candidateGroups`.
 */
export function validateAndGroundStagingAiReviewResponse(params: {
  readonly rawJsonText: string;
  readonly expectedPacket: DiscoverAiReviewPacketV1;
  readonly targetsByRowId: ReadonlyMap<string, StagingAiReviewTarget>;
  readonly reviewGroups: readonly ReviewGroup[];
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
}):
  | {
      readonly ok: true;
      readonly evaluated: EvaluatedDiscoverAiReview;
      readonly rejectedUnknownTargetIds: readonly string[];
    }
  | { readonly ok: false; readonly error: string } {
  const byteLength = new TextEncoder().encode(params.rawJsonText).byteLength;
  if (byteLength > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES) {
    return {
      ok: false,
      error: `Staging AI review response exceeds maximum 256 KiB limit (${byteLength} bytes).`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(params.rawJsonText);
  } catch {
    return {
      ok: false,
      error: 'Provider response is not valid JSON.',
    };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Provider response must be a JSON object.' };
  }

  const obj = parsed as Partial<DiscoverAiReviewResponseV1>;
  if (obj.schemaVersion !== DISCOVER_AI_REVIEW_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unexpected schemaVersion "${String(obj.schemaVersion)}".`,
    };
  }
  if (obj.packetDigest !== params.expectedPacket.packetDigest) {
    return {
      ok: false,
      error: 'Response packetDigest does not match the sent staging review packet.',
    };
  }
  if (
    params.expectedPacket.libraryGeneration !== params.snapshot.libraryGeneration ||
    params.expectedPacket.baseLibraryRevision !== params.snapshot.libraryRevision
  ) {
    return {
      ok: false,
      error: 'Canonical Lexicon changed since this staging packet was prepared.',
    };
  }

  const expectedCollectionRunPrefix = `staging:${params.collection.collectionId}:${params.collection.collectionGeneration}:rev-${params.collection.collectionRevision}`;
  if (params.expectedPacket.runId !== expectedCollectionRunPrefix) {
    return {
      ok: false,
      error: 'Staging collection generation or revision changed since this packet was prepared.',
    };
  }

  if (!Array.isArray(obj.groupRecommendations)) {
    return {
      ok: false,
      error: 'Provider response is missing "groupRecommendations" array.',
    };
  }

  const allowedRowIds = new Set(
    params.expectedPacket.candidateGroups.map((cg) => cg.groupKey),
  );
  const groupsByKey = new Map(params.reviewGroups.map((g) => [g.key, g]));
  const seenRowIds = new Set<string>();
  const groundedGroups: GroundedAiGroupRecommendation[] = [];
  const rejectedUnknownTargetIds: string[] = [];

  for (const rawRec of obj.groupRecommendations) {
    if (!rawRec || typeof rawRec !== 'object') continue;
    const groupKey = typeof rawRec.groupKey === 'string' ? rawRec.groupKey : '';
    if (!groupKey || !allowedRowIds.has(groupKey)) {
      if (groupKey) rejectedUnknownTargetIds.push(groupKey);
      continue;
    }
    if (seenRowIds.has(groupKey)) continue;

    const target = params.targetsByRowId.get(groupKey);
    const group = groupsByKey.get(groupKey);
    if (!target || !group) {
      rejectedUnknownTargetIds.push(groupKey);
      continue;
    }

    seenRowIds.add(groupKey);
    const liveDigest = computeStagedRowWorkingDigestSync(target.row);
    if (liveDigest !== target.rowWorkingDigest) {
      return {
        ok: false,
        error: `Staged row "${target.displaySurface}" was edited while AI review was in flight.`,
      };
    }

    const action: DiscoverAiRecommendedAction = VALID_ACTIONS.has(rawRec.recommendedAction)
      ? rawRec.recommendedAction
      : target.reconciliation.primaryTargetConceptId
        ? 'approve-link-existing'
        : 'approve-create-concept';

    const notationCheck = verifyProtectedScientificNotation({
      originalSurface: target.displaySurface,
      proposedSurface:
        typeof rawRec.suggestedSurface === 'string' && rawRec.suggestedSurface.trim()
          ? rawRec.suggestedSurface.trim()
          : target.displaySurface,
      languageTag: target.languageTag,
    });
    const injectionDetected =
      detectPromptInjectionAttempt(target.displaySurface).detected ||
      detectPromptInjectionAttempt(rawRec.rationale ?? '').detected ||
      detectPromptInjectionAttempt(rawRec.suggestedDefinition ?? '').detected;

    const normalizedRec: DiscoverAiGroupRecommendation = {
      ...rawRec,
      groupKey,
      recommendedAction: action,
    };

    groundedGroups.push({
      recommendation: normalizedRec,
      group,
      isValid: !notationCheck.hasViolation && !injectionDetected,
      hasConflictOrRisk:
        notationCheck.hasViolation ||
        injectionDetected ||
        target.reconciliation.classification === 'conflicting-field-values' ||
        target.reconciliation.classification === 'ambiguous-multi-concept-match' ||
        target.reconciliation.classification === 'possible-homonym',
      defaultSelected: false,
      humanStatusLabel:
        target.reconciliation.classification === 'exact-potential-overlap'
          ? 'Already saved'
          : target.reconciliation.classification === 'potentially-new'
            ? 'New term'
            : action === 'dismiss-noise'
              ? 'Not recommended'
              : 'Needs review',
      validationNote: injectionDetected
        ? 'Blocked instruction-like text in AI output.'
        : notationCheck.hasViolation
          ? notationCheck.reason || 'Protected notation conflict.'
          : normalizedRec.rationale || 'Grounded to staged row working content.',
    });
  }

  const response: DiscoverAiReviewResponseV1 = {
    schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
    packetDigest: params.expectedPacket.packetDigest,
    providerId:
      obj.providerId === 'gemini' ||
      obj.providerId === 'chatgpt-siwc' ||
      obj.providerId === 'claude' ||
      obj.providerId === 'manual-packet'
        ? obj.providerId
        : 'manual-packet',
    modelId: typeof obj.modelId === 'string' ? obj.modelId : 'unknown-model',
    generatedAtIso:
      typeof obj.generatedAtIso === 'string' ? obj.generatedAtIso : new Date().toISOString(),
    summaryNote: typeof obj.summaryNote === 'string' ? obj.summaryNote : '',
    groupRecommendations: groundedGroups.map((g) => g.recommendation),
    missingTerms: [],
    relationProposals: [],
  };

  return {
    ok: true,
    rejectedUnknownTargetIds,
    evaluated: {
      packet: params.expectedPacket,
      response,
      groundedGroups,
      groundedMissingTerms: [],
      groundedRelations: [],
    },
  };
}
