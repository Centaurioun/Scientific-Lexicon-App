import { digest } from '../domain/changes';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiGroupRecommendation,
  type DiscoverAiMissingTermProposal,
  type DiscoverAiPacketCandidateGroup,
  type DiscoverAiPacketLexiconConceptSummary,
  type DiscoverAiProviderId,
  type DiscoverAiRecommendedAction,
  type DiscoverAiRelationProposal,
  type DiscoverAiReviewPacketV1,
  type DiscoverAiReviewResponseV1,
} from '../domain/discover-ai-review';
import { evaluateCandidateDuplicatePreflight } from '../domain/duplicate-policy';
import type { ExtractionRun } from '../domain/extraction';
import {
  isExpressionProtected,
  type ConceptRelationKind,
  type Expression,
  type ExpressionRole,
  type LanguageTag,
  type LanguageUse,
  type LibrarySnapshot,
} from '../domain/schema';
import type { ScientificCandidateAssessment } from './candidate-quality';
import type { ReviewGroup } from './review-groups';
import { resolvePreferredConceptLabel } from './semantic-similarity';

/**
 * PR06 — Discover AI Review Packet Builder, Validator & Local Grounding Engine
 */

export interface GroundedAiGroupRecommendation {
  readonly recommendation: DiscoverAiGroupRecommendation;
  readonly group: ReviewGroup;
  readonly isValid: boolean;
  readonly hasConflictOrRisk: boolean;
  readonly defaultSelected: boolean;
  readonly validationNote: string;
}

export interface GroundedAiMissingTermProposal {
  readonly proposal: DiscoverAiMissingTermProposal;
  readonly isSourceGrounded: boolean;
  readonly verifiedSpan?: { readonly start: number; readonly end: number };
  readonly verifiedContextSnippet?: string;
  readonly hasDuplicateCollision: boolean;
  readonly collidingConceptIds: readonly string[];
  readonly defaultSelected: boolean;
  readonly validationNote: string;
}

export interface GroundedAiRelationProposal {
  readonly proposal: DiscoverAiRelationProposal;
  readonly fromPreferredLabel: string;
  readonly toPreferredLabel: string;
  readonly isValid: boolean;
  readonly defaultSelected: boolean;
  readonly validationNote: string;
}

export interface EvaluatedDiscoverAiReview {
  readonly packet: DiscoverAiReviewPacketV1;
  readonly response: DiscoverAiReviewResponseV1;
  readonly groundedGroups: readonly GroundedAiGroupRecommendation[];
  readonly groundedMissingTerms: readonly GroundedAiMissingTermProposal[];
  readonly groundedRelations: readonly GroundedAiRelationProposal[];
}

const VALID_ACTIONS = new Set<DiscoverAiRecommendedAction>([
  'approve-create-concept',
  'approve-link-existing',
  'link-variant-to-group',
  'propose-phrasebank',
  'dismiss-noise',
]);

function inferLanguageTag(surface: string): LanguageTag {
  return /[ğüşıöçĞÜŞİÖÇ]/.test(surface) ? 'tr' : 'en';
}

function toLanguageUse(tag: LanguageTag): LanguageUse {
  return { kind: 'language', tag };
}

/**
 * Builds a bounded, canonical Discover AI Review packet from the current extraction run,
 * unique review groups, quality assessments, and active Lexicon snapshot.
 */
export async function buildDiscoverAiReviewPacket(params: {
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
  readonly qualityByGroupKey: ReadonlyMap<string, ScientificCandidateAssessment>;
  readonly snapshot: LibrarySnapshot;
  readonly refinementInstruction?: string;
  readonly maxCandidateGroups?: number;
  readonly maxLexiconConcepts?: number;
}): Promise<{ packet: DiscoverAiReviewPacketV1; byteLength: number }> {
  const sourceTextDigest = await digest(params.run.text);
  const maxGroups = params.maxCandidateGroups ?? 120;
  const maxConcepts = params.maxLexiconConcepts ?? 120;

  const candidateGroups: DiscoverAiPacketCandidateGroup[] = params.groups
    .slice(0, maxGroups)
    .map((group) => {
      const quality = params.qualityByGroupKey.get(group.key);
      const repOcc = group.occurrences[0];
      const start = Math.max(0, group.firstStart - 50);
      const end = Math.min(params.run.text.length, group.firstEnd + 50);
      const contextSnippet = params.run.text.slice(start, end);
      const matchedConceptIds = Array.from(
        new Set(group.occurrences.flatMap((o) => o.conceptIds)),
      );

      return {
        groupKey: group.key,
        displaySurface: group.displaySurface,
        normalizedSurface: group.normalizedSurface,
        languageTag: inferLanguageTag(group.displaySurface),
        occurrenceCount: group.occurrenceCount,
        representativeOccurrenceId: repOcc?.id ?? `occ:${group.firstStart}:${group.firstEnd}`,
        representativeSpan: { start: group.firstStart, end: group.firstEnd },
        variants: group.variants.map((v) => ({
          surface: v.surface,
          count: v.count,
        })),
        states: [...group.states],
        matchedConceptIds,
        qualityCategory: quality?.category ?? 'domain-terminology',
        priorityTier: quality?.priorityTier ?? 'standard-priority',
        contextSnippet,
      };
    });

  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of params.snapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const lexiconConcepts: DiscoverAiPacketLexiconConceptSummary[] = params.snapshot.concepts
    .filter((c) => c.lifecycleStatus === 'active')
    .slice(0, maxConcepts)
    .map((c) => {
      const exprs = (exprsByConcept.get(c.id) ?? []).filter(
        (e) => e.lifecycleStatus === 'active',
      );
      const preferredLabel = resolvePreferredConceptLabel(c, exprs);
      const hasProtectedExpressions = exprs.some((e) =>
        isExpressionProtected(e, params.snapshot.assertions),
      );
      return {
        conceptId: c.id,
        preferredLabel,
        subjectFields: c.subjectFields,
        lifecycleStatus: c.lifecycleStatus,
        hasProtectedExpressions,
        expressions: exprs.map((e) => e.text).slice(0, 8),
      };
    });

  const packetDigest = await digest({
    schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
    runId: params.run.id,
    sourceTextDigest,
    libraryGeneration: params.snapshot.libraryGeneration,
    baseLibraryRevision: params.snapshot.libraryRevision,
    refinementInstruction: (params.refinementInstruction ?? '').trim(),
    candidateGroupKeys: candidateGroups.map((g) => g.groupKey),
    lexiconConceptIds: lexiconConcepts.map((c) => c.conceptId),
  });

  const packet: DiscoverAiReviewPacketV1 = {
    schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
    packetDigest,
    exportedAtIso: new Date().toISOString(),
    runId: params.run.id,
    sourceTextDigest,
    libraryGeneration: params.snapshot.libraryGeneration,
    baseLibraryRevision: params.snapshot.libraryRevision,
    ...(params.refinementInstruction?.trim()
      ? { refinementInstruction: params.refinementInstruction.trim() }
      : {}),
    candidateGroups,
    lexiconConcepts,
  };

  const serialized = JSON.stringify(packet);
  const byteLength = new TextEncoder().encode(serialized).byteLength;
  if (byteLength > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES) {
    throw new Error(
      `Discover AI Review packet exceeds 256 KiB bound (${byteLength} bytes). Reduce candidate group limit before export.`,
    );
  }

  return { packet, byteLength };
}

/**
 * Generates a deterministic local baseline AI review response using PR10 scientific
 * quality and PR03 duplicate policy.
 */
export function buildLocalHeuristicAiReviewResponse(
  packet: DiscoverAiReviewPacketV1,
  snapshot: LibrarySnapshot,
): DiscoverAiReviewResponseV1 {
  const groupRecommendations: DiscoverAiGroupRecommendation[] = [];
  const instructionLower = (packet.refinementInstruction ?? '').toLowerCase();
  const focusAbbreviationsOnly =
    instructionLower.includes('abbreviation') || instructionLower.includes('acronym');
  const excludeGeneralAcademic =
    instructionLower.includes('ignore general') ||
    instructionLower.includes('exclude academic');

  for (const group of packet.candidateGroups) {
    if (
      focusAbbreviationsOnly &&
      group.qualityCategory !== 'abbreviation-or-symbol'
    ) {
      groupRecommendations.push({
        groupKey: group.groupKey,
        recommendedAction: 'dismiss-noise',
        rationale: 'Deselected per refinement instruction focusing on abbreviations/symbols.',
      });
      continue;
    }

    if (group.qualityCategory === 'low-priority-fragment-or-noise') {
      groupRecommendations.push({
        groupKey: group.groupKey,
        recommendedAction: 'dismiss-noise',
        rationale:
          'Classified as low-priority boundary fragment or citation/measurement artifact.',
      });
      continue;
    }

    if (group.qualityCategory === 'academic-phraseology') {
      groupRecommendations.push({
        groupKey: group.groupKey,
        recommendedAction: excludeGeneralAcademic ? 'dismiss-noise' : 'propose-phrasebank',
        rationale: excludeGeneralAcademic
          ? 'Excluded general academic phrasing per refinement instruction.'
          : 'Recurring academic discourse phrasing; route to Academic Phrasebank review.',
      });
      continue;
    }

    const preflight = evaluateCandidateDuplicatePreflight({
      snapshot,
      mode: { kind: 'create-concept' },
      text: group.displaySurface,
      language: toLanguageUse(group.languageTag),
    });

    const activeMatches = preflight.matchingConcepts.filter(
      (c) => c.hasExactActiveMatch || c.hasSafeCaseActiveMatch,
    );

    if (activeMatches.length === 1) {
      const target = activeMatches[0]!;
      groupRecommendations.push({
        groupKey: group.groupKey,
        recommendedAction: 'approve-link-existing',
        targetConceptId: target.conceptId,
        suggestedRole:
          group.qualityCategory === 'abbreviation-or-symbol' ? 'abbreviation' : 'alternative',
        rationale: `Matches existing active concept "${target.preferredLabel}" (${target.conceptId.slice(0, 8)}).`,
      });
    } else if (activeMatches.length > 1) {
      groupRecommendations.push({
        groupKey: group.groupKey,
        recommendedAction: 'approve-link-existing',
        targetConceptId: activeMatches[0]!.conceptId,
        rationale: `Ambiguous match across ${activeMatches.length} concepts (${activeMatches.map((m) => m.preferredLabel).join(', ')}). Requires explicit researcher confirmation.`,
      });
    } else {
      groupRecommendations.push({
        groupKey: group.groupKey,
        recommendedAction: 'approve-create-concept',
        suggestedSurface: group.displaySurface,
        suggestedRole:
          group.qualityCategory === 'abbreviation-or-symbol' ? 'abbreviation' : 'preferred',
        rationale: `High-priority scientific terminology (${group.occurrenceCount} occurrence${group.occurrenceCount === 1 ? '' : 's'}).`,
      });
    }
  }

  return {
    schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
    packetDigest: packet.packetDigest,
    providerId: 'manual-packet',
    modelId: 'local-scientific-prioritizer-v1',
    generatedAtIso: new Date().toISOString(),
    summaryNote:
      'Structured review generated against active extraction packet and Lexicon duplicate policy.',
    groupRecommendations,
    missingTerms: [],
    relationProposals: [],
  };
}

/**
 * Verifies a raw JSON response (from a provider or imported JSON file) against
 * the active packet, grounds every recommendation and missing term against
 * `run.text` and `snapshot`, and computes safe default checkboxes.
 */
export function validateAndGroundDiscoverAiReviewResponse(params: {
  readonly rawJsonText: string;
  readonly expectedPacket: DiscoverAiReviewPacketV1;
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
  readonly snapshot: LibrarySnapshot;
}):
  | { readonly ok: true; readonly evaluated: EvaluatedDiscoverAiReview }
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

  if (!Array.isArray(obj.groupRecommendations)) {
    return {
      ok: false,
      error: 'AI review response is missing "groupRecommendations" array.',
    };
  }

  const groupsByKey = new Map(params.groups.map((g) => [g.key, g]));
  const conceptsById = new Map(params.snapshot.concepts.map((c) => [c.id, c]));
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of params.snapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId) ?? [];
    list.push(expr);
    exprsByConcept.set(expr.conceptId, list);
  }

  const groundedGroups: GroundedAiGroupRecommendation[] = [];
  for (const rawRec of obj.groupRecommendations) {
    if (!rawRec || typeof rawRec !== 'object') continue;
    const recAny = rawRec as unknown as Record<string, unknown>;
    const groupKey =
      typeof recAny.groupKey === 'string'
        ? recAny.groupKey
        : typeof recAny.groupId === 'string'
          ? recAny.groupId
          : '';
    if (!groupKey) continue;
    const group = groupsByKey.get(groupKey);
    if (!group) continue;

    const action = rawRec.recommendedAction;
    if (!VALID_ACTIONS.has(action)) continue;

    const langTag = inferLanguageTag(group.displaySurface);
    const langUse = toLanguageUse(langTag);

    const preflight = evaluateCandidateDuplicatePreflight({
      snapshot: params.snapshot,
      mode:
        action === 'approve-link-existing' && rawRec.targetConceptId
          ? { kind: 'add-expression', targetConceptId: rawRec.targetConceptId }
          : { kind: 'create-concept' },
      text: group.displaySurface,
      language: langUse,
    });

    let isValid = true;
    let hasConflictOrRisk = group.hasMixedAssociations || group.states.includes('ambiguous');
    let validationNote = rawRec.rationale || 'Verified against current extraction group.';

    if (action === 'approve-link-existing') {
      const targetConcept = rawRec.targetConceptId
        ? conceptsById.get(rawRec.targetConceptId)
        : undefined;
      if (!targetConcept) {
        isValid = false;
        hasConflictOrRisk = true;
        validationNote = `Target concept "${String(rawRec.targetConceptId)}" does not exist in active Lexicon.`;
      } else if (preflight.status === 'same-concept-exact-duplicate') {
        isValid = false;
        hasConflictOrRisk = true;
        validationNote = `Surface "${group.displaySurface}" is already registered on concept ${targetConcept.id.slice(0, 8)}.`;
      }
    } else if (action === 'approve-create-concept') {
      if (preflight.blocking) {
        hasConflictOrRisk = true;
        validationNote = preflight.message;
      }
    }

    const defaultSelected =
      isValid &&
      !hasConflictOrRisk &&
      (action === 'approve-create-concept' ||
        action === 'approve-link-existing' ||
        action === 'propose-phrasebank');

    groundedGroups.push({
      recommendation: {
        groupKey,
        recommendedAction: action,
        suggestedSurface: rawRec.suggestedSurface || group.displaySurface,
        suggestedSubjectField: rawRec.suggestedSubjectField,
        suggestedRole: (rawRec.suggestedRole as ExpressionRole) || 'preferred',
        targetConceptId: rawRec.targetConceptId,
        targetGroupKey: rawRec.targetGroupKey,
        homonymOverrideReason: rawRec.homonymOverrideReason,
        rationale: rawRec.rationale || '',
      },
      group,
      isValid,
      hasConflictOrRisk,
      defaultSelected,
      validationNote,
    });
  }

  // Validate and source-ground missing-term proposals
  const rawMissing = Array.isArray(obj.missingTerms) ? obj.missingTerms : [];
  const groundedMissingTerms: GroundedAiMissingTermProposal[] = [];

  for (let i = 0; i < rawMissing.length; i++) {
    const raw = rawMissing[i];
    if (!raw || typeof raw !== 'object' || typeof raw.surface !== 'string') continue;

    const surface = raw.surface.trim();
    const languageTag: LanguageTag =
      raw.languageTag === 'tr' ||
      raw.languageTag === 'en' ||
      raw.languageTag === 'en-US' ||
      raw.languageTag === 'en-GB'
        ? raw.languageTag
        : inferLanguageTag(surface);

    if (surface.length === 0 || surface.length > 512) {
      groundedMissingTerms.push({
        proposal: {
          proposalId: raw.proposalId || `missing-${i + 1}`,
          surface,
          languageTag,
          rationale: raw.rationale || '',
        },
        isSourceGrounded: false,
        hasDuplicateCollision: false,
        collidingConceptIds: [],
        defaultSelected: false,
        validationNote: 'Rejected: empty or oversized term surface.',
      });
      continue;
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
      language: toLanguageUse(languageTag),
    });

    const collidingConceptIds = preflight.matchingConcepts
      .filter((c) => c.hasExactActiveMatch || c.hasSafeCaseActiveMatch)
      .map((c) => c.conceptId);
    const hasDuplicateCollision = collidingConceptIds.length > 0;

    if (!verifiedSpan) {
      groundedMissingTerms.push({
        proposal: {
          proposalId: raw.proposalId || `missing-${i + 1}`,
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
      });
      continue;
    }

    const snippetStart = Math.max(0, verifiedSpan.start - 40);
    const snippetEnd = Math.min(params.run.text.length, verifiedSpan.end + 40);
    const verifiedContextSnippet = params.run.text.slice(snippetStart, snippetEnd);

    groundedMissingTerms.push({
      proposal: {
        proposalId: raw.proposalId || `missing-${i + 1}`,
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
    });
  }

  // Validate optional relation proposals (for PR13 Concept Graph integration)
  const rawRelations = Array.isArray(obj.relationProposals) ? obj.relationProposals : [];
  const groundedRelations: GroundedAiRelationProposal[] = [];

  for (let i = 0; i < rawRelations.length; i++) {
    const rel = rawRelations[i];
    if (!rel || typeof rel !== 'object') continue;
    const fromConcept = conceptsById.get(rel.fromConceptId);
    const toConcept = conceptsById.get(rel.toConceptId);
    const relKind: ConceptRelationKind =
      rel.relationKind === 'broader' ? 'broader' : 'related';
    const isNotSelf = rel.fromConceptId !== rel.toConceptId;
    const isValid = Boolean(fromConcept && toConcept && isNotSelf);

    const fromLabel = fromConcept
      ? resolvePreferredConceptLabel(fromConcept, exprsByConcept.get(fromConcept.id) ?? [])
      : String(rel.fromConceptId);
    const toLabel = toConcept
      ? resolvePreferredConceptLabel(toConcept, exprsByConcept.get(toConcept.id) ?? [])
      : String(rel.toConceptId);

    groundedRelations.push({
      proposal: {
        proposalId: rel.proposalId || `rel-${i + 1}`,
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
    });
  }

  const normalizedResponse: DiscoverAiReviewResponseV1 = {
    schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
    packetDigest: obj.packetDigest,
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

/**
 * Builds the provider prompt instructing an LLM (Gemini, ChatGPT, or Claude)
 * to return strict JSON conforming to `DiscoverAiReviewResponseV1`.
 */
export function buildProviderReviewPrompt(packet: DiscoverAiReviewPacketV1): string {
  return [
    'You are a scientific terminology curator assisting a researcher in TermForge.',
    'Analyze the provided DiscoverAiReviewPacketV1 JSON and return ONLY a single valid JSON object conforming to DiscoverAiReviewResponseV1.',
    '',
    'CRITICAL RULES:',
    `1. Set "schemaVersion" to "${DISCOVER_AI_REVIEW_SCHEMA_VERSION}" and "packetDigest" to "${packet.packetDigest}".`,
    '2. For each candidate group in "candidateGroups", output an item in "groupRecommendations" with:',
    '   - "groupKey": exact groupKey from the packet',
    '   - "recommendedAction": one of "approve-create-concept", "approve-link-existing", "link-variant-to-group", "propose-phrasebank", or "dismiss-noise"',
    '   - "suggestedSurface", "suggestedRole" ("preferred" | "alternative" | "abbreviation" | "acronym")',
    '   - "targetConceptId" (if linking to an existing concept in "lexiconConcepts")',
    '   - "rationale": concise scientific justification',
    '3. Preserve scientific symbols, short biomedical codes (p53, IL-6, CD4+, TNF-α), and legitimate long multi-word terms.',
    '4. Route general scholarly discourse phrases to "propose-phrasebank" and fragments/citations to "dismiss-noise".',
    '5. If you identify missing scientific terms from the context snippets, include them in "missingTerms" ONLY if the exact surface substring appears verbatim in the snippet.',
    packet.refinementInstruction
      ? `6. Researcher refinement instruction: "${packet.refinementInstruction}"`
      : '',
    '',
    'INPUT PACKET JSON:',
    JSON.stringify(packet),
  ]
    .filter(Boolean)
    .join('\n');
}
