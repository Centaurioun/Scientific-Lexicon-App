import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiFieldProposalDto,
  type DiscoverAiGroupRecommendation,
  type DiscoverAiMissingTermProposal,
  type DiscoverAiProviderId,
  type DiscoverAiRecommendedAction,
  type DiscoverAiRelationProposal,
  type DiscoverAiReviewPacketV1,
  type DiscoverAiReviewResponseV1,
} from '../../domain/discover-ai-review';
import { evaluateCandidateDuplicatePreflight } from '../../domain/duplicate-policy';
import type { ExtractionRun } from '../../domain/extraction';
import type {
  Concept,
  ConceptRelationKind,
  Expression,
  ExpressionRole,
  LanguageTag,
  LibrarySnapshot,
} from '../../domain/schema';
import type { SuitabilityClassification } from '../../domain/shared-terminology-review';
import type { ReviewGroup } from '../review-groups';
import { resolvePreferredConceptLabel } from '../semantic-similarity';
import {
  detectPromptInjectionAttempt,
  verifyProtectedScientificNotation,
} from '../shared-terminology-review';
import {
  inferDiscoverLanguageTag,
  toDiscoverLanguageUse,
  type EvaluatedDiscoverAiReview,
  type GroundedAiGroupRecommendation,
  type GroundedAiMissingTermProposal,
  type GroundedAiRelationProposal,
} from './contracts';

const VALID_ACTIONS = new Set<DiscoverAiRecommendedAction>([
  'approve-create-concept',
  'approve-link-existing',
  'link-variant-to-group',
  'propose-phrasebank',
  'dismiss-noise',
]);

function validateDiscoverResponseEnvelope(params: {
  readonly rawJsonText: string;
  readonly expectedPacket: DiscoverAiReviewPacketV1;
  readonly snapshot: LibrarySnapshot;
}):
  | { readonly ok: true; readonly parsedResponse: Partial<DiscoverAiReviewResponseV1> }
  | { readonly ok: false; readonly error: string } {
  const byteLength = new TextEncoder().encode(params.rawJsonText).byteLength;
  if (byteLength > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES) {
    return {
      ok: false,
      error: `AI review response exceeds maximum size of 256 KiB (${byteLength} bytes).`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(params.rawJsonText);
  } catch {
    return {
      ok: false,
      error: 'Invalid JSON syntax in AI review response.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'AI review response must be a JSON object.' };
  }

  const obj = parsed as Partial<DiscoverAiReviewResponseV1>;
  if (obj.schemaVersion !== DISCOVER_AI_REVIEW_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported schemaVersion "${String(obj.schemaVersion)}". Expected "${DISCOVER_AI_REVIEW_SCHEMA_VERSION}".`,
    };
  }

  if (obj.packetDigest !== params.expectedPacket.packetDigest) {
    return {
      ok: false,
      error: `Stale or mismatched packetDigest: response digest "${String(obj.packetDigest)}" does not match active packet digest "${params.expectedPacket.packetDigest}".`,
    };
  }

  if (
    params.expectedPacket.libraryGeneration !== params.snapshot.libraryGeneration ||
    params.expectedPacket.baseLibraryRevision !== params.snapshot.libraryRevision
  ) {
    return {
      ok: false,
      error: `Stale library snapshot: packet was created for generation ${params.expectedPacket.libraryGeneration.slice(0, 8)} (Rev ${params.expectedPacket.baseLibraryRevision}), but active Lexicon is generation ${params.snapshot.libraryGeneration.slice(0, 8)} (Rev ${params.snapshot.libraryRevision}).`,
    };
  }

  if (!Array.isArray(obj.groupRecommendations)) {
    return {
      ok: false,
      error: 'AI review response is missing "groupRecommendations" array.',
    };
  }

  return { ok: true, parsedResponse: obj };
}

function groundGroupRecommendationItem(params: {
  readonly rawRec: DiscoverAiGroupRecommendation;
  readonly groupsByKey: ReadonlyMap<string, ReviewGroup>;
  readonly packetGroupLangByKey: ReadonlyMap<string, LanguageTag>;
  readonly packetGroupKeysSet: ReadonlySet<string>;
  readonly seenGroupKeys: Set<string>;
  readonly conceptsById: ReadonlyMap<string, Concept>;
  readonly exprsByConcept: ReadonlyMap<string, readonly Expression[]>;
  readonly snapshot: LibrarySnapshot;
  readonly sourceLanguage?: 'en' | 'tr' | 'mixed';
}): GroundedAiGroupRecommendation | null {
  const { rawRec } = params;
  if (!rawRec || typeof rawRec !== 'object') return null;
  const recAny = rawRec as unknown as Record<string, unknown>;
  const groupKey =
    typeof recAny.groupKey === 'string'
      ? recAny.groupKey
      : typeof recAny.groupId === 'string'
        ? recAny.groupId
        : '';
  if (!groupKey) return null;
  // Reject out-of-scope groupKeys not present in expectedPacket.candidateGroups and duplicate groupKeys
  if (!params.packetGroupKeysSet.has(groupKey) || params.seenGroupKeys.has(groupKey)) return null;
  const group = params.groupsByKey.get(groupKey);
  if (!group) return null;

  const action = rawRec.recommendedAction;
  if (!VALID_ACTIONS.has(action)) return null;
  params.seenGroupKeys.add(groupKey);

  const langTag =
    params.packetGroupLangByKey.get(groupKey) ??
    inferDiscoverLanguageTag(group.displaySurface, params.sourceLanguage);
  const langUse = toDiscoverLanguageUse(langTag);

  const proposedSurface =
    typeof rawRec.suggestedSurface === 'string' && rawRec.suggestedSurface.trim()
      ? rawRec.suggestedSurface.trim()
      : group.displaySurface;

  const notationCheck = verifyProtectedScientificNotation({
    originalSurface: group.displaySurface,
    proposedSurface,
    languageTag: langTag,
  });
  const injectionInSurface = detectPromptInjectionAttempt(group.displaySurface);
  const injectionInOutput =
    detectPromptInjectionAttempt(proposedSurface).detected ||
    detectPromptInjectionAttempt(rawRec.rationale ?? '').detected ||
    detectPromptInjectionAttempt(rawRec.suggestedDefinition ?? '').detected;

  const preflight = evaluateCandidateDuplicatePreflight({
    snapshot: params.snapshot,
    mode:
      action === 'approve-link-existing' && rawRec.targetConceptId
        ? { kind: 'add-expression', targetConceptId: rawRec.targetConceptId }
        : { kind: 'create-concept' },
    text: group.displaySurface,
    language: langUse,
  });

  const createPreflight = evaluateCandidateDuplicatePreflight({
    snapshot: params.snapshot,
    mode: { kind: 'create-concept' },
    text: group.displaySurface,
    language: langUse,
  });
  const activeMatchingConceptsCount = createPreflight.matchingConcepts.filter(
    (c) => c.hasExactActiveMatch || c.hasSafeCaseActiveMatch,
  ).length;

  let isValid = true;
  let hasConflictOrRisk =
    group.hasMixedAssociations ||
    group.states.includes('ambiguous') ||
    activeMatchingConceptsCount > 1 ||
    notationCheck.hasViolation ||
    injectionInSurface.detected ||
    injectionInOutput;
  let validationNote = rawRec.rationale || 'Verified against current extraction group.';
  let humanStatusLabel: GroundedAiGroupRecommendation['humanStatusLabel'] = 'New term';

  if (notationCheck.hasViolation && notationCheck.reason) {
    validationNote = notationCheck.reason;
  } else if (injectionInSurface.detected || injectionInOutput) {
    validationNote =
      'Untrusted instruction-override pattern detected in candidate or response; flagged for manual review.';
  }

  if (action === 'dismiss-noise') {
    humanStatusLabel = 'Not recommended';
  } else if (action === 'approve-link-existing') {
    const targetConcept = rawRec.targetConceptId
      ? params.conceptsById.get(rawRec.targetConceptId)
      : undefined;
    if (!targetConcept) {
      isValid = false;
      hasConflictOrRisk = true;
      humanStatusLabel = 'Needs review';
      validationNote = `Target concept "${String(rawRec.targetConceptId)}" does not exist in active Lexicon.`;
    } else if (preflight.status === 'same-concept-exact-duplicate') {
      isValid = false;
      hasConflictOrRisk = false;
      humanStatusLabel = 'Already saved';
      validationNote = `Already saved on concept "${resolvePreferredConceptLabel(targetConcept, params.exprsByConcept.get(targetConcept.id) ?? [])}" (${targetConcept.id.slice(0, 8)}).`;
    } else if (activeMatchingConceptsCount > 1) {
      hasConflictOrRisk = true;
      humanStatusLabel = 'Needs review';
    }
  } else if (action === 'approve-create-concept') {
    if (preflight.blocking) {
      hasConflictOrRisk = true;
      humanStatusLabel = activeMatchingConceptsCount > 1 ? 'Needs review' : 'Already saved';
      validationNote = preflight.message;
    }
  }

  if (hasConflictOrRisk && humanStatusLabel === 'New term') {
    humanStatusLabel = 'Needs review';
  }

  const defaultSelected =
    isValid &&
    !hasConflictOrRisk &&
    (action === 'approve-create-concept' ||
      action === 'approve-link-existing' ||
      action === 'propose-phrasebank');

  return {
    recommendation: {
      groupKey,
      recommendedAction: action,
      suggestedSurface: notationCheck.hasViolation ? group.displaySurface : proposedSurface,
      ...(typeof rawRec.suggestedEnExpression === 'string'
        ? { suggestedEnExpression: rawRec.suggestedEnExpression.trim() }
        : {}),
      ...(typeof rawRec.suggestedTrExpression === 'string'
        ? { suggestedTrExpression: rawRec.suggestedTrExpression.trim() }
        : {}),
      ...(typeof rawRec.suggestedAbbreviation === 'string'
        ? { suggestedAbbreviation: rawRec.suggestedAbbreviation.trim() }
        : {}),
      suggestedSubjectField: rawRec.suggestedSubjectField,
      ...(typeof rawRec.suggestedDefinition === 'string'
        ? { suggestedDefinition: rawRec.suggestedDefinition.trim() }
        : {}),
      suggestedRole: (rawRec.suggestedRole as ExpressionRole) || 'preferred',
      targetConceptId: rawRec.targetConceptId,
      targetGroupKey: rawRec.targetGroupKey,
      homonymOverrideReason: rawRec.homonymOverrideReason,
      ...(typeof rawRec.suitabilityClassification === 'string'
        ? {
            suitabilityClassification:
              rawRec.suitabilityClassification as SuitabilityClassification,
          }
        : {}),
      ...(typeof rawRec.suitabilityRationale === 'string'
        ? { suitabilityRationale: rawRec.suitabilityRationale }
        : {}),
      ...(Array.isArray(rawRec.fieldProposals)
        ? { fieldProposals: rawRec.fieldProposals as readonly DiscoverAiFieldProposalDto[] }
        : {}),
      rationale: rawRec.rationale || '',
    },
    group,
    isValid,
    hasConflictOrRisk,
    defaultSelected,
    humanStatusLabel,
    validationNote,
  };
}

function groundMissingTermProposalItem(params: {
  readonly raw: DiscoverAiMissingTermProposal;
  readonly index: number;
  readonly run: ExtractionRun;
  readonly snapshot: LibrarySnapshot;
}): GroundedAiMissingTermProposal | null {
  const { raw, index } = params;
  if (!raw || typeof raw !== 'object' || typeof raw.surface !== 'string') return null;

  const surface = raw.surface.trim();
  const languageTag: LanguageTag =
    raw.languageTag === 'tr' ||
    raw.languageTag === 'en' ||
    raw.languageTag === 'en-US' ||
    raw.languageTag === 'en-GB'
      ? raw.languageTag
      : inferDiscoverLanguageTag(surface);

  if (surface.length === 0 || surface.length > 512) {
    return {
      proposal: {
        proposalId: raw.proposalId || `missing-${index + 1}`,
        surface,
        languageTag,
        rationale: raw.rationale || '',
      },
      isSourceGrounded: false,
      hasDuplicateCollision: false,
      collidingConceptIds: [],
      defaultSelected: false,
      validationNote: 'Rejected: empty or oversized term surface.',
    };
  }

  let verifiedSpan: { start: number; end: number } | undefined;
  if (
    raw.span &&
    typeof raw.span.start === 'number' &&
    typeof raw.span.end === 'number' &&
    raw.span.start >= 0 &&
    raw.span.end <= params.run.text.length &&
    params.run.text.slice(raw.span.start, raw.span.end) === surface
  ) {
    verifiedSpan = { start: raw.span.start, end: raw.span.end };
  } else {
    const idx = params.run.text.indexOf(surface);
    if (idx !== -1) {
      verifiedSpan = { start: idx, end: idx + surface.length };
    }
  }

  const preflight = evaluateCandidateDuplicatePreflight({
    snapshot: params.snapshot,
    mode: { kind: 'create-concept' },
    text: surface,
    language: toDiscoverLanguageUse(languageTag),
  });

  const collidingConceptIds = preflight.matchingConcepts
    .filter((c) => c.hasExactActiveMatch || c.hasSafeCaseActiveMatch)
    .map((c) => c.conceptId);
  const hasDuplicateCollision = collidingConceptIds.length > 0;

  if (!verifiedSpan) {
    return {
      proposal: {
        proposalId: raw.proposalId || `missing-${index + 1}`,
        surface,
        languageTag,
        suggestedRole: raw.suggestedRole,
        targetConceptId: raw.targetConceptId,
        rationale: raw.rationale || '',
      },
      isSourceGrounded: false,
      hasDuplicateCollision,
      collidingConceptIds,
      defaultSelected: false,
      validationNote:
        'Unresolved: proposed surface does not match an exact UTF-16 span in the current document text and cannot be selected for commit.',
    };
  }

  const snippetStart = Math.max(0, verifiedSpan.start - 40);
  const snippetEnd = Math.min(params.run.text.length, verifiedSpan.end + 40);
  const verifiedContextSnippet = params.run.text.slice(snippetStart, snippetEnd);

  return {
    proposal: {
      proposalId: raw.proposalId || `missing-${index + 1}`,
      surface,
      languageTag,
      suggestedRole: (raw.suggestedRole as ExpressionRole) || 'preferred',
      targetConceptId: raw.targetConceptId,
      span: verifiedSpan,
      rationale: raw.rationale || 'Verified exact source span in document.',
    },
    isSourceGrounded: true,
    verifiedSpan,
    verifiedContextSnippet,
    hasDuplicateCollision,
    collidingConceptIds,
    defaultSelected: !hasDuplicateCollision,
    validationNote: hasDuplicateCollision
      ? `Grounded at [${verifiedSpan.start}, ${verifiedSpan.end}), but collides with existing concept(s).`
      : `Verified exact UTF-16 source span [${verifiedSpan.start}, ${verifiedSpan.end}).`,
  };
}

function groundRelationProposalItem(params: {
  readonly rel: DiscoverAiRelationProposal;
  readonly index: number;
  readonly conceptsById: ReadonlyMap<string, Concept>;
  readonly exprsByConcept: ReadonlyMap<string, readonly Expression[]>;
}): GroundedAiRelationProposal | null {
  const { rel, index } = params;
  if (!rel || typeof rel !== 'object') return null;
  const fromConcept = params.conceptsById.get(rel.fromConceptId);
  const toConcept = params.conceptsById.get(rel.toConceptId);
  const relKind: ConceptRelationKind =
    rel.relationKind === 'broader' ? 'broader' : 'related';
  const isNotSelf = rel.fromConceptId !== rel.toConceptId;
  const isValid = Boolean(fromConcept && toConcept && isNotSelf);

  const fromLabel = fromConcept
    ? resolvePreferredConceptLabel(fromConcept, params.exprsByConcept.get(fromConcept.id) ?? [])
    : String(rel.fromConceptId);
  const toLabel = toConcept
    ? resolvePreferredConceptLabel(toConcept, params.exprsByConcept.get(toConcept.id) ?? [])
    : String(rel.toConceptId);

  return {
    proposal: {
      proposalId: rel.proposalId || `rel-${index + 1}`,
      fromConceptId: rel.fromConceptId,
      toConceptId: rel.toConceptId,
      relationKind: relKind,
      rationale: rel.rationale || '',
    },
    fromPreferredLabel: fromLabel,
    toPreferredLabel: toLabel,
    isValid,
    defaultSelected: isValid,
    validationNote: isValid
      ? `Proposed ${relKind} relation between active concepts.`
      : 'Invalid relation proposal (missing endpoint or self-reference).',
  };
}

/**
 * Verifies a raw JSON response (from a provider or imported JSON file) against
 * the active packet, grounds every recommendation and missing term against
 * `run.text` and `snapshot`, and computes human-readable status labels and safe recommendation flags.
 */
export function validateAndGroundDiscoverAiReviewResponse(params: {
  readonly rawJsonText: string;
  readonly expectedPacket: DiscoverAiReviewPacketV1;
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
  readonly snapshot: LibrarySnapshot;
  readonly sourceLanguage?: 'en' | 'tr' | 'mixed';
}):
  | { readonly ok: true; readonly evaluated: EvaluatedDiscoverAiReview }
  | { readonly ok: false; readonly error: string } {
  const envelope = validateDiscoverResponseEnvelope({
    rawJsonText: params.rawJsonText,
    expectedPacket: params.expectedPacket,
    snapshot: params.snapshot,
  });
  if (!envelope.ok) {
    return envelope;
  }
  const obj = envelope.parsedResponse;

  const groupsByKey = new Map(params.groups.map((g) => [g.key, g]));
  const packetGroupLangByKey = new Map(
    params.expectedPacket.candidateGroups.map((g) => [g.groupKey, g.languageTag]),
  );
  const packetGroupKeysSet = new Set(
    params.expectedPacket.candidateGroups.map((g) => g.groupKey),
  );
  const seenGroupKeys = new Set<string>();
  const conceptsById = new Map(params.snapshot.concepts.map((c) => [c.id, c]));
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of params.snapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const groundedGroups: GroundedAiGroupRecommendation[] = [];
  for (const rawRec of obj.groupRecommendations!) {
    const item = groundGroupRecommendationItem({
      rawRec,
      groupsByKey,
      packetGroupLangByKey,
      packetGroupKeysSet,
      seenGroupKeys,
      conceptsById,
      exprsByConcept,
      snapshot: params.snapshot,
      sourceLanguage: params.sourceLanguage,
    });
    if (item) {
      groundedGroups.push(item);
    }
  }

  // Validate and source-ground missing-term proposals
  const rawMissing = Array.isArray(obj.missingTerms) ? obj.missingTerms : [];
  const groundedMissingTerms: GroundedAiMissingTermProposal[] = [];
  for (let i = 0; i < rawMissing.length; i++) {
    const item = groundMissingTermProposalItem({
      raw: rawMissing[i]!,
      index: i,
      run: params.run,
      snapshot: params.snapshot,
    });
    if (item) {
      groundedMissingTerms.push(item);
    }
  }

  // Validate optional relation proposals (for PR13 Concept Graph integration)
  const rawRelations = Array.isArray(obj.relationProposals) ? obj.relationProposals : [];
  const groundedRelations: GroundedAiRelationProposal[] = [];
  for (let i = 0; i < rawRelations.length; i++) {
    const item = groundRelationProposalItem({
      rel: rawRelations[i]!,
      index: i,
      conceptsById,
      exprsByConcept,
    });
    if (item) {
      groundedRelations.push(item);
    }
  }

  const normalizedResponse: DiscoverAiReviewResponseV1 = {
    schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
    packetDigest: obj.packetDigest!,
    providerId: (obj.providerId as DiscoverAiProviderId) || 'manual-packet',
    modelId: obj.modelId || 'imported-response',
    generatedAtIso: obj.generatedAtIso || new Date().toISOString(),
    summaryNote: obj.summaryNote,
    groupRecommendations: groundedGroups.map((g) => g.recommendation),
    missingTerms: groundedMissingTerms.map((m) => m.proposal),
    relationProposals: groundedRelations.map((r) => r.proposal),
  };

  return {
    ok: true,
    evaluated: {
      packet: params.expectedPacket,
      response: normalizedResponse,
      groundedGroups,
      groundedMissingTerms,
      groundedRelations,
    },
  };
}
