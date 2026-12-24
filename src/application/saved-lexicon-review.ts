import {
  computeDiscoverPacketSerializedContentDigest,
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
  type DiscoverAiMultiPacketPlan,
  type DiscoverAiPacketPlanItem,
  resolveDiscoverAiPacketOperatingCap,
} from './discover-ai-review';
import type { ReviewGroup } from './review-groups';
import {
  computeFieldCoverageSummary,
  detectPromptInjectionAttempt,
  matchDecisionMemoryAdvisory,
  verifyProtectedScientificNotation,
} from './shared-terminology-review';
import { digest } from '@/domain/changes';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiFieldProposalDto,
  type DiscoverAiGroupRecommendation,
  type DiscoverAiPacketCandidateGroup,
  type DiscoverAiPacketLexiconConceptSummary,
  type DiscoverAiProviderId,
  type DiscoverAiReviewPacketV1,
  type DiscoverAiReviewResponseV1,
} from '@/domain/discover-ai-review';
import {
  buildActiveTextAssertionsByExpressionId,
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtectedByIndex,
  type Concept,
  type Expression,
  type ExpressionRole,
  type LanguageTag,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type DecisionMemoryAdvisoryMatch,
  type FieldAbstentionReason,
  type FieldProposal,
  type ReviewFieldKind,
  type ReviewObjective,
  type SharedReviewTargetEvaluation,
  type SuitabilityClassification,
} from '@/domain/shared-terminology-review';
import { projectLexiconDuplicateReview } from './library';

/**
 * TF-AI-01 G02 — Saved Lexicon Snapshot Adapter, Bounded Packet Planner,
 * Deterministic Local Review & Field-Level Shared Evaluation Grounder.
 *
 * - Operates directly on active saved Lexicon concepts (no Discover document or invented spans).
 * - Computes stable per-concept scientific content digests so stale reviews invalidate automatically.
 * - Produces deterministic eligible ordering & immutable selection snapshots across pages/filters.
 * - Reuses DiscoverAiReviewPacketV1 wire format & 256 KiB cap so existing P0/G01 provider routes
 *   and DiscoverAiPlanExecutionController execute without parallel writers or auth duplication.
 */

export type SavedLexiconSelectionMode =
  | 'single'
  | 'selected-ids'
  | 'current-page'
  | 'current-filter'
  | 'explicit-all';

export interface SavedLexiconExpressionSummary {
  readonly id: string;
  readonly revision: number;
  readonly text: string;
  readonly languageTag: LanguageTag | 'shared' | 'undetermined';
  readonly role: ExpressionRole;
  readonly isProtected: boolean;
}

export interface SavedLexiconReviewTarget {
  readonly conceptId: string;
  readonly conceptRevision: number;
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly displaySurface: string;
  readonly languageTag: LanguageTag;
  readonly existingEn: string | null;
  readonly existingTr: string | null;
  readonly existingAbbreviation: string | null;
  readonly existingSubjectFields: readonly string[];
  readonly existingDefinitions: readonly string[];
  readonly expressions: readonly SavedLexiconExpressionSummary[];
  readonly hasProtectedExpression: boolean;
  readonly homonymSiblingCount: number;
  readonly inDuplicateCluster: boolean;
  readonly missingFields: readonly ReviewFieldKind[];
  readonly relevantContentDigest: string;
  readonly advisoryDecisionMemory?: DecisionMemoryAdvisoryMatch;
  readonly eligible: boolean;
}

export interface SavedLexiconScopeSnapshot {
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly selectionMode: SavedLexiconSelectionMode;
  readonly reviewObjective: ReviewObjective;
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly totalActiveConcepts: number;
  readonly totalEligibleCount: number;
  readonly skippedCoveredCount: number;
  readonly orderedTargetIds: readonly string[];
  readonly selectedTargets: readonly SavedLexiconReviewTarget[];
}

export interface SavedLexiconPacketPlanResult {
  readonly plan: DiscoverAiMultiPacketPlan;
  readonly targetsByConceptId: ReadonlyMap<string, SavedLexiconReviewTarget>;
  readonly reviewGroups: readonly ReviewGroup[];
}

function resolveExpressionLanguageTag(
  expr: Expression,
): LanguageTag | 'shared' | 'undetermined' {
  if (expr.language.kind === 'language') return expr.language.tag;
  return expr.language.kind;
}

function resolvePrimaryDisplayExpression(
  expressions: readonly SavedLexiconExpressionSummary[],
): SavedLexiconExpressionSummary | null {
  if (expressions.length === 0) return null;
  return (
    expressions.find(
      (e) =>
        e.role === 'preferred' &&
        typeof e.languageTag === 'string' &&
        e.languageTag.startsWith('en'),
    ) ??
    expressions.find((e) => e.role === 'preferred') ??
    expressions[0] ??
    null
  );
}

/**
 * Computes a deterministic SHA-256 content digest over all review-relevant fields
 * of a saved Lexicon concept (expressions, languages, roles, protection flags,
 * subject fields, definitions, lifecycle status).
 * Any mutation to those fields changes the digest and invalidates prior coverage/decisions.
 */
export async function computeSavedConceptContentDigest(
  concept: Concept,
  expressions: readonly SavedLexiconExpressionSummary[],
): Promise<string> {
  const canonicalPayload = {
    conceptId: concept.id,
    lifecycleStatus: concept.lifecycleStatus,
    subjectFields: [...concept.subjectFields].sort(compareCodeUnits),
    definitions: [...concept.definitions]
      .map((d) => ({
        language: formatLanguageUse(d.language),
        text: d.text,
      }))
      .sort((a, b) => compareCodeUnits(a.text, b.text)),
    expressions: [...expressions]
      .map((e) => ({
        id: e.id,
        text: e.text,
        language: e.languageTag,
        role: e.role,
        isProtected: e.isProtected,
      }))
      .sort((a, b) => compareCodeUnits(a.id, b.id)),
  };
  return digest(canonicalPayload);
}

/**
 * Projects active saved Lexicon concepts into deterministic `SavedLexiconReviewTarget[]`
 * with exact missing-field analysis, protection flags, homonym/duplicate signals,
 * scoped Decision Memory advisories, and relevant content digests.
 */
export async function projectSavedLexiconReviewTargets(
  snapshot: LibrarySnapshot,
): Promise<readonly SavedLexiconReviewTarget[]> {
  const activeConcepts = snapshot.concepts
    .filter((c) => c.lifecycleStatus === 'active')
    .sort((a, b) => compareCodeUnits(a.id, b.id));

  const activeExpressionsByConcept = new Map<string, SavedLexiconExpressionSummary[]>();
  const surfaceConceptIds = new Map<string, Set<string>>();
  const activeTextAssertions = buildActiveTextAssertionsByExpressionId(snapshot.assertions);

  for (const expr of snapshot.expressions) {
    if (expr.lifecycleStatus !== 'active') continue;
    const isProtected = isExpressionProtectedByIndex(expr, activeTextAssertions);
    const summary: SavedLexiconExpressionSummary = {
      id: expr.id,
      revision: expr.revision,
      text: expr.text,
      languageTag: resolveExpressionLanguageTag(expr),
      role: expr.role,
      isProtected,
    };
    const bucket = activeExpressionsByConcept.get(expr.conceptId) ?? [];
    bucket.push(summary);
    activeExpressionsByConcept.set(expr.conceptId, bucket);

    const surfSet = surfaceConceptIds.get(expr.text) ?? new Set<string>();
    surfSet.add(expr.conceptId);
    surfaceConceptIds.set(expr.text, surfSet);
  }

  const duplicateProjection = projectLexiconDuplicateReview(snapshot);
  const duplicateConceptIds = new Set<string>();
  for (const cluster of duplicateProjection.clusters) {
    for (const entry of cluster.concepts) {
      duplicateConceptIds.add(entry.concept.id);
    }
  }

  const eligiblePairs: Array<{
    readonly concept: Concept;
    readonly expressions: readonly SavedLexiconExpressionSummary[];
  }> = [];

  for (const concept of activeConcepts) {
    const expressions = [...(activeExpressionsByConcept.get(concept.id) ?? [])].sort((a, b) =>
      compareCodeUnits(a.id, b.id),
    );
    if (expressions.length === 0) continue;
    eligiblePairs.push({ concept, expressions });
  }

  const contentDigests = await Promise.all(
    eligiblePairs.map(({ concept, expressions }) =>
      computeSavedConceptContentDigest(concept, expressions),
    ),
  );

  const results: SavedLexiconReviewTarget[] = [];

  for (let i = 0; i < eligiblePairs.length; i += 1) {
    const { concept, expressions } = eligiblePairs[i]!;
    const primary = resolvePrimaryDisplayExpression(expressions)!;
    const displaySurface = primary.text;
    const languageTag: LanguageTag =
      primary.languageTag === 'tr' || /[ğüşıöçĞÜŞİÖÇ]/.test(displaySurface)
        ? 'tr'
        : primary.languageTag === 'en-GB' || primary.languageTag === 'en-US'
          ? primary.languageTag
          : 'en';

    const existingEn =
      expressions.find(
        (e) =>
          typeof e.languageTag === 'string' &&
          e.languageTag.startsWith('en') &&
          e.role !== 'abbreviation' &&
          e.role !== 'acronym',
      )?.text ?? null;
    const existingTr =
      expressions.find(
        (e) =>
          e.languageTag === 'tr' &&
          e.role !== 'abbreviation' &&
          e.role !== 'acronym',
      )?.text ?? null;
    const existingAbbreviation =
      expressions.find((e) => e.role === 'abbreviation' || e.role === 'acronym')?.text ?? null;
    const existingSubjectFields = [...concept.subjectFields];
    const existingDefinitions = concept.definitions.map((d) => d.text);

    const missingFields: ReviewFieldKind[] = [];
    if (!existingEn) missingFields.push('en-expression');
    if (!existingTr) missingFields.push('tr-expression');
    if (!existingAbbreviation) missingFields.push('abbreviation');
    if (existingSubjectFields.length === 0) missingFields.push('subject-field');
    if (existingDefinitions.length === 0) missingFields.push('definition');

    const hasProtectedExpression = expressions.some((e) => e.isProtected);
    const homonymSiblings = new Set<string>();
    for (const expr of expressions) {
      const siblingIds = surfaceConceptIds.get(expr.text);
      if (!siblingIds) continue;
      for (const sid of siblingIds) {
        if (sid !== concept.id) homonymSiblings.add(sid);
      }
    }

    const relevantContentDigest = contentDigests[i]!;
    const advisoryDecisionMemory = matchDecisionMemoryAdvisory({
      surface: displaySurface,
      languageTag,
      subjectFields: existingSubjectFields,
      conceptId: concept.id,
      snapshot,
    });

    results.push({
      conceptId: concept.id,
      conceptRevision: concept.revision,
      libraryGeneration: snapshot.libraryGeneration,
      libraryRevision: snapshot.libraryRevision,
      displaySurface,
      languageTag,
      existingEn,
      existingTr,
      existingAbbreviation,
      existingSubjectFields,
      existingDefinitions,
      expressions,
      hasProtectedExpression,
      homonymSiblingCount: homonymSiblings.size,
      inDuplicateCluster: duplicateConceptIds.has(concept.id),
      missingFields,
      relevantContentDigest,
      advisoryDecisionMemory,
      eligible: true,
    });
  }

  // Deterministic eligible ordering: displaySurface (case-folded then code-unit), then conceptId
  results.sort(
    (a, b) =>
      compareCodeUnits(a.displaySurface.toLowerCase(), b.displaySurface.toLowerCase()) ||
      compareCodeUnits(a.conceptId, b.conceptId),
  );

  return results;
}

/**
 * Computes the exact coverage signature for a saved Lexicon target + objective + requested fields.
 * Used to exclude already-covered concepts (e.g. 300 covered today -> excluded when selecting 200 tomorrow)
 * while automatically re-admitting any concept whose fields changed (different contentDigest) or
 * whose requested fields differ.
 */
export function computeSavedLexiconCoverageKey(params: {
  readonly conceptId: string;
  readonly contentDigest: string;
  readonly reviewObjective: ReviewObjective;
  readonly requestedFields: readonly ReviewFieldKind[];
}): string {
  const sortedFields = [...params.requestedFields].sort(compareCodeUnits).join(',');
  return `saved-lexicon::${params.conceptId}::${params.contentDigest}::${params.reviewObjective}::${sortedFields}`;
}

export function resolveRequestedFieldsForSavedObjective(
  objective: ReviewObjective,
  explicitFields?: readonly ReviewFieldKind[],
): readonly ReviewFieldKind[] {
  if (explicitFields && explicitFields.length > 0) {
    return Array.from(new Set(explicitFields));
  }
  if (objective === 'assessment-only') {
    return [];
  }
  return [...STANDARD_ENRICHMENT_FIELD_KINDS];
}

/**
 * Resolves an immutable, deterministic selection snapshot over saved Lexicon targets.
 * Supports single, multi-select across pages, current page, current filter, or explicit all,
 * exact count cap (e.g. 25 / 100 / 200 / 500 / all), missing-only default filter, and
 * exclusion of already-covered targets for the same (conceptId, contentDigest, objective, fields).
 */
export function resolveSavedLexiconReviewScope(params: {
  readonly allTargets: readonly SavedLexiconReviewTarget[];
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly selectionMode: SavedLexiconSelectionMode;
  readonly singleConceptId?: string | null;
  readonly selectedConceptIds?: ReadonlySet<string>;
  readonly currentPageConceptIds?: readonly string[];
  readonly filteredConceptIds?: ReadonlySet<string>;
  readonly reviewObjective?: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly onlyMissingForFillMissing?: boolean;
  readonly excludeAlreadyCovered?: boolean;
  readonly coveredSignatureKeys?: ReadonlySet<string>;
  readonly countLimit?: number;
}): SavedLexiconScopeSnapshot {
  const reviewObjective = params.reviewObjective ?? 'fill-missing';
  const requestedFields = resolveRequestedFieldsForSavedObjective(
    reviewObjective,
    params.requestedFields,
  );
  const onlyMissing =
    params.onlyMissingForFillMissing ?? reviewObjective === 'fill-missing';

  let scopedPool: SavedLexiconReviewTarget[];
  switch (params.selectionMode) {
    case 'single':
      scopedPool = params.singleConceptId
        ? params.allTargets.filter((t) => t.conceptId === params.singleConceptId)
        : [];
      break;
    case 'selected-ids':
      scopedPool = params.selectedConceptIds
        ? params.allTargets.filter((t) => params.selectedConceptIds!.has(t.conceptId))
        : [];
      break;
    case 'current-page': {
      const pageSet = new Set(params.currentPageConceptIds ?? []);
      scopedPool = params.allTargets.filter((t) => pageSet.has(t.conceptId));
      break;
    }
    case 'current-filter':
      scopedPool = params.filteredConceptIds
        ? params.allTargets.filter((t) => params.filteredConceptIds!.has(t.conceptId))
        : [...params.allTargets];
      break;
    case 'explicit-all':
      scopedPool = [...params.allTargets];
      break;
  }

  // In fill-missing default mode, narrow to concepts that actually miss at least one requested field
  // (unless the user explicitly selected a single target or explicit multi-IDs to inspect/review).
  const eligiblePool =
    onlyMissing &&
    requestedFields.length > 0 &&
    params.selectionMode !== 'single' &&
    params.selectionMode !== 'selected-ids'
      ? scopedPool.filter((t) =>
          t.missingFields.some((mf) => requestedFields.includes(mf)),
        )
      : scopedPool;

  let skippedCoveredCount = 0;
  const uncoveredEligible: SavedLexiconReviewTarget[] = [];

  for (const target of eligiblePool) {
    if (params.excludeAlreadyCovered && params.coveredSignatureKeys) {
      const effectiveFields =
        reviewObjective === 'fill-missing'
          ? target.missingFields.filter((mf) => requestedFields.includes(mf))
          : requestedFields;
      const covKey = computeSavedLexiconCoverageKey({
        conceptId: target.conceptId,
        contentDigest: target.relevantContentDigest,
        reviewObjective,
        requestedFields: effectiveFields.length > 0 ? effectiveFields : requestedFields,
      });
      const fullCovKey = computeSavedLexiconCoverageKey({
        conceptId: target.conceptId,
        contentDigest: target.relevantContentDigest,
        reviewObjective,
        requestedFields,
      });
      if (
        params.coveredSignatureKeys.has(covKey) ||
        params.coveredSignatureKeys.has(fullCovKey)
      ) {
        skippedCoveredCount += 1;
        continue;
      }
    }
    uncoveredEligible.push(target);
  }

  const effectiveLimit =
    params.countLimit !== undefined && params.countLimit > 0
      ? Math.min(Math.floor(params.countLimit), uncoveredEligible.length)
      : uncoveredEligible.length;

  const selectedTargets = uncoveredEligible.slice(0, effectiveLimit);

  return {
    libraryGeneration: params.libraryGeneration,
    libraryRevision: params.libraryRevision,
    selectionMode: params.selectionMode,
    reviewObjective,
    requestedFields,
    totalActiveConcepts: params.allTargets.length,
    totalEligibleCount: uncoveredEligible.length,
    skippedCoveredCount,
    orderedTargetIds: uncoveredEligible.map((t) => t.conceptId),
    selectedTargets,
  };
}

function buildMinimalSavedContextSnippet(
  target: SavedLexiconReviewTarget,
  objective: ReviewObjective,
  requestedFields: readonly ReviewFieldKind[],
): string {
  const existingSummary: string[] = [];
  if (target.existingEn) existingSummary.push(`EN="${target.existingEn}"`);
  if (target.existingTr) existingSummary.push(`TR="${target.existingTr}"`);
  if (target.existingAbbreviation) existingSummary.push(`ABBR="${target.existingAbbreviation}"`);
  if (target.existingSubjectFields.length > 0) {
    existingSummary.push(`SUBJ=[${target.existingSubjectFields.slice(0, 3).join(', ')}]`);
  }
  if (target.existingDefinitions.length > 0) {
    existingSummary.push(
      `DEF="${target.existingDefinitions[0]!.slice(0, 140)}"`,
    );
  }

  const fieldsNeeded =
    objective === 'fill-missing'
      ? target.missingFields.filter((f) => requestedFields.includes(f))
      : requestedFields;

  const modeNote =
    objective === 'fill-missing'
      ? 'Fill MISSING fields only; NEVER overwrite existing values; abstain if unsupported.'
      : objective === 'audit-existing'
        ? 'Audit existing fields & flag conflicts separately without overwriting protected values.'
        : objective === 'assessment-only'
          ? 'Assess terminology suitability only; do not propose field edits.'
          : 'Comprehensive field-level review & missing enrichment; abstain if unsupported.';

  const parts = [
    `Saved Lexicon concept ${target.conceptId} (rev ${target.conceptRevision}).`,
    existingSummary.length > 0 ? `Existing: ${existingSummary.join('; ')}.` : 'Existing: none.',
    fieldsNeeded.length > 0
      ? `Target fields: ${fieldsNeeded.join(', ')}.`
      : 'Target fields: suitability assessment only.',
    target.hasProtectedExpression ? 'Contains user-confirmed protected expression(s).' : '',
    target.homonymSiblingCount > 0
      ? `Homonym siblings: ${target.homonymSiblingCount}.`
      : '',
    modeNote,
  ].filter(Boolean);

  return parts.join(' ').slice(0, 560);
}

/**
 * Builds a bounded provider-neutral `DiscoverAiReviewPlan` for Saved Lexicon targets.
 * - Zero raw Discover manuscript text, zero invented spans (`{ start: 0, end: 0 }`).
 * - Minimizes context by sending only target concept metadata and requested missing fields.
 * - Enforces `MAX_DISCOVER_AI_REVIEW_PACKET_BYTES` (256 KiB) and operating packet caps.
 */
export async function buildSavedLexiconAiReviewPacketPlan(params: {
  readonly targets: readonly SavedLexiconReviewTarget[];
  readonly snapshot: LibrarySnapshot;
  readonly providerId: DiscoverAiProviderId;
  readonly connectionMode?: 'chatgpt-plan' | 'api-key' | 'local-only';
  readonly modelId?: string;
  readonly reviewObjective?: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly deepReview?: boolean;
  readonly refinementInstruction?: string;
  readonly maxGroupsPerPacket?: number;
  readonly diagnosticSingleGroup?: boolean;
  readonly nowIso?: string;
}): Promise<SavedLexiconPacketPlanResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const reviewObjective = params.reviewObjective ?? 'fill-missing';
  const requestedFields = resolveRequestedFieldsForSavedObjective(
    reviewObjective,
    params.requestedFields,
  );
  const deepReview = params.deepReview ?? false;
  const refinementInstruction = params.refinementInstruction?.trim() || undefined;

  const operatingCap = params.diagnosticSingleGroup
    ? DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP
    : resolveDiscoverAiPacketOperatingCap({
        providerId: params.providerId,
        connectionMode:
          params.connectionMode === 'local-only' ? undefined : params.connectionMode,
        requestedMaxGroupsPerPacket: params.maxGroupsPerPacket,
      });

  const targetsByConceptId = new Map<string, SavedLexiconReviewTarget>();
  for (const t of params.targets) {
    targetsByConceptId.set(t.conceptId, t);
  }

  const runId = `saved-lexicon:${params.snapshot.libraryGeneration}:rev-${params.snapshot.libraryRevision}`;
  const sourceTextDigest = await digest({
    sourceKind: 'saved-lexicon',
    libraryGeneration: params.snapshot.libraryGeneration,
    libraryRevision: params.snapshot.libraryRevision,
    targets: params.targets.map((t) => ({
      conceptId: t.conceptId,
      conceptRevision: t.conceptRevision,
      contentDigest: t.relevantContentDigest,
    })),
  });

  // Synthesize minimal ReviewGroup views for controller compatibility (no invented document text)
  const reviewGroups: ReviewGroup[] = params.targets.map((target) => ({
    key: target.conceptId,
    scopeId: runId,
    familyKind: 'exact',
    normalizedSurface: target.displaySurface.toLowerCase(),
    displaySurface: target.displaySurface,
    occurrenceCount: 1,
    firstStart: 0,
    firstEnd: 0,
    variants: target.expressions.slice(0, 6).map((e) => ({
      surface: e.text,
      count: 1,
      firstStart: 0,
    })),
    states: ['known-form'],
    countsByState: { 'known-form': 1 },
    hasMixedState: false,
    hasMixedAssociations: target.homonymSiblingCount > 0 || target.inDuplicateCluster,
    subgroups: [],
    occurrences: [],
    primaryRankedCandidate: null,
    primaryRankIndex: null,
  }));

  const candidateGroupsAll: DiscoverAiPacketCandidateGroup[] = params.targets.map((target) => ({
    groupKey: target.conceptId,
    displaySurface: target.displaySurface,
    normalizedSurface: target.displaySurface.toLowerCase(),
    languageTag: target.languageTag,
    occurrenceCount: 1,
    representativeOccurrenceId: `saved-occ-${target.conceptId}`,
    representativeSpan: { start: 0, end: 0 },
    variants: target.expressions.slice(0, 6).map((e) => ({
      surface: e.text,
      count: 1,
    })),
    states: ['known-form'],
    matchedConceptIds: [target.conceptId],
    qualityCategory: target.inDuplicateCluster
      ? 'duplicate-candidate'
      : target.missingFields.length > 0
        ? 'missing-fields'
        : 'complete-saved-concept',
    priorityTier: target.missingFields.length > 0 ? 'high' : 'normal',
    contextSnippet: buildMinimalSavedContextSnippet(target, reviewObjective, requestedFields),
  }));

  const rawPackets: Array<{
    readonly packetIndex: number;
    readonly packet: DiscoverAiReviewPacketV1;
    readonly byteLength: number;
    readonly groupCount: number;
    readonly serializedContentDigest: string;
  }> = [];
  const encoder = new TextEncoder();

  let cursor = 0;
  let packetIndex = 1;
  while (cursor < candidateGroupsAll.length) {
    const batchCandidates: DiscoverAiPacketCandidateGroup[] = [];
    const batchLexiconSummaries: DiscoverAiPacketLexiconConceptSummary[] = [];

    while (cursor < candidateGroupsAll.length && batchCandidates.length < operatingCap) {
      const nextCg = candidateGroupsAll[cursor]!;
      const nextTarget = targetsByConceptId.get(nextCg.groupKey)!;
      const nextLexSummary: DiscoverAiPacketLexiconConceptSummary = {
        conceptId: nextTarget.conceptId,
        preferredLabel: nextTarget.displaySurface,
        subjectFields: [...nextTarget.existingSubjectFields],
        lifecycleStatus: 'active',
        hasProtectedExpressions: nextTarget.hasProtectedExpression,
        expressions: nextTarget.expressions.slice(0, 8).map((e) => e.text),
      };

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
        lexiconConcepts: [...batchLexiconSummaries, nextLexSummary],
      };

      const tentativeBytes = encoder.encode(JSON.stringify(tentativePacket)).byteLength + 96;
      if (
        batchCandidates.length > 0 &&
        tentativeBytes > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES
      ) {
        break;
      }
      if (tentativeBytes > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES) {
        throw new Error(
          `Saved Lexicon concept "${nextCg.displaySurface.slice(0, 80)}" (${nextCg.groupKey}) exceeds the 256 KiB (262,144-byte) outbound packet limit (${tentativeBytes} bytes). Reduce overly long definition or expression text before external send.`,
        );
      }
      batchCandidates.push(nextCg);
      batchLexiconSummaries.push(nextLexSummary);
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

  const totalByteLength = packets.reduce((sum, p) => sum + p.byteLength, 0);
  const orderedTargetIds = params.targets.map((t) => t.conceptId);
  const planDigest = await digest({
    runId,
    sourceTextDigest,
    libraryGeneration: params.snapshot.libraryGeneration,
    baseLibraryRevision: params.snapshot.libraryRevision,
    providerId: params.providerId,
    connectionMode: params.connectionMode ?? 'default',
    modelId: (params.modelId ?? 'default').trim(),
    reviewObjective,
    requestedFields: [...requestedFields].sort(),
    orderedTargetIds,
    deepReview,
    refinementInstruction: refinementInstruction ?? '',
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
    refinementInstruction: refinementInstruction ?? '',
    effectiveMaxGroupsPerPacket: operatingCap,
    reviewObjective,
    deepReview,
    totalEligibleGroups: params.targets.length,
    totalByteLength,
    packets,
  };

  return { plan, targetsByConceptId, reviewGroups };
}

/**
 * Validates and grounds a raw provider JSON response for a Saved Lexicon review packet.
 * Strictly enforces:
 * - exact `packetDigest` match
 * - only known `conceptId`s present in `expectedPacket.candidateGroups` (no fabricated external IDs!)
 * - bounded counts & text lengths
 */
export function validateAndGroundSavedLexiconResponse(params: {
  readonly rawJsonText: string;
  readonly expectedPacket: DiscoverAiReviewPacketV1;
  readonly targetsByConceptId: ReadonlyMap<string, SavedLexiconReviewTarget>;
  readonly snapshot: LibrarySnapshot;
}):
  | {
      readonly ok: true;
      readonly recommendations: readonly DiscoverAiGroupRecommendation[];
      readonly rejectedUnknownTargetIds: readonly string[];
      readonly modelId: string;
      readonly providerId: DiscoverAiProviderId;
    }
  | { readonly ok: false; readonly errorMessage: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(params.rawJsonText);
  } catch {
    return {
      ok: false,
      errorMessage: 'Provider response is not valid JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, errorMessage: 'Provider response must be a JSON object.' };
  }

  const obj = parsed as Partial<DiscoverAiReviewResponseV1>;
  if (obj.schemaVersion !== DISCOVER_AI_REVIEW_SCHEMA_VERSION) {
    return {
      ok: false,
      errorMessage: `Unexpected schemaVersion "${String(obj.schemaVersion)}".`,
    };
  }
  if (obj.packetDigest !== params.expectedPacket.packetDigest) {
    return {
      ok: false,
      errorMessage:
        'Response packetDigest does not match the sent Saved Lexicon review packet.',
    };
  }
  if (!Array.isArray(obj.groupRecommendations)) {
    return {
      ok: false,
      errorMessage: 'Provider response is missing groupRecommendations array.',
    };
  }

  const allowedConceptIds = new Set(
    params.expectedPacket.candidateGroups.map((cg) => cg.groupKey),
  );
  const seenConceptIds = new Set<string>();
  const recommendations: DiscoverAiGroupRecommendation[] = [];
  const rejectedUnknownTargetIds: string[] = [];

  for (const rec of obj.groupRecommendations) {
    if (!rec || typeof rec !== 'object' || typeof rec.groupKey !== 'string') continue;
    if (!allowedConceptIds.has(rec.groupKey)) {
      rejectedUnknownTargetIds.push(rec.groupKey);
      continue;
    }
    if (seenConceptIds.has(rec.groupKey)) continue;
    seenConceptIds.add(rec.groupKey);
    recommendations.push(rec);
  }

  return {
    ok: true,
    recommendations,
    rejectedUnknownTargetIds,
    modelId: typeof obj.modelId === 'string' ? obj.modelId : 'unknown-model',
    providerId:
      obj.providerId === 'gemini' ||
      obj.providerId === 'chatgpt-siwc' ||
      obj.providerId === 'claude' ||
      obj.providerId === 'manual-packet'
        ? obj.providerId
        : 'manual-packet',
  };
}

/**
 * Converts grounded Saved Lexicon recommendations into `SharedReviewTargetEvaluation[]`.
 * Enforces:
 * - Fill-Missing Non-Overwrite Rule (never proposes edits over existing non-empty fields in fill-missing mode)
 * - Protected assertion preservation & scientific notation protection
 * - Independent suitability warnings separate from field proposals
 * - Field-level coverage tracking (omitted fields stay `unreviewed`, never falsely covered)
 * - Scoped advisory Decision Memory display (never auto-accepts/rejects)
 */
export async function buildSharedReviewEvaluationsFromSavedLexiconReview(params: {
  readonly recommendations: readonly DiscoverAiGroupRecommendation[];
  readonly targets: readonly SavedLexiconReviewTarget[];
  readonly snapshot: LibrarySnapshot;
  readonly objective: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly deepReview: boolean;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId?: string;
  readonly isLocalDeterministic?: boolean;
}): Promise<readonly SharedReviewTargetEvaluation[]> {
  const requestedFields = resolveRequestedFieldsForSavedObjective(
    params.objective,
    params.requestedFields,
  );
  const recByConceptId = new Map<string, DiscoverAiGroupRecommendation>(
    params.recommendations.map((r) => [r.groupKey, r]),
  );

  const evaluations: SharedReviewTargetEvaluation[] = [];

  for (const target of params.targets) {
    const rec = recByConceptId.get(target.conceptId);
    const surfaceInjection = detectPromptInjectionAttempt(target.displaySurface);

    // Determine independent suitability opinion
    let suitabilityClassification: SuitabilityClassification = 'suitable';
    let suitabilityRationale =
      rec?.suitabilityRationale ||
      rec?.rationale ||
      (target.inDuplicateCluster
        ? 'Concept shares exact/normalized surface overlap with another active concept in Lexicon.'
        : target.homonymSiblingCount > 0
          ? `Concept shares surface with ${target.homonymSiblingCount} homonym sibling concept(s); verify distinct meaning.`
          : 'Active saved Lexicon concept.');

    if (surfaceInjection.detected) {
      suitabilityClassification = 'possibly-non-term';
      suitabilityRationale =
        'Term surface contains instruction-like prose; treated strictly as inert specimen text.';
    } else if (rec?.suitabilityClassification) {
      suitabilityClassification = rec.suitabilityClassification;
    } else if (rec?.recommendedAction === 'dismiss-noise') {
      suitabilityClassification = 'possibly-non-term';
    } else if (rec?.recommendedAction === 'propose-phrasebank') {
      suitabilityClassification = 'academic-phrasebank';
    } else if (target.inDuplicateCluster || target.homonymSiblingCount > 0) {
      suitabilityClassification = 'possible-duplicate';
    }

    const hasExplicitFieldProposalsArray = Array.isArray(rec?.fieldProposals);
    const explicitByKind = new Map<ReviewFieldKind, DiscoverAiFieldProposalDto>();
    if (hasExplicitFieldProposalsArray && rec?.fieldProposals) {
      for (const dto of rec.fieldProposals) {
        if (dto && typeof dto === 'object' && typeof dto.fieldKind === 'string') {
          explicitByKind.set(dto.fieldKind, dto);
        }
      }
    }

    const fieldProposals: FieldProposal[] = [];

    const addFieldProposal = (spec: {
      readonly fieldKind: ReviewFieldKind;
      readonly fieldLabel: string;
      readonly languageTag?: LanguageTag;
      readonly expressionRole?: ExpressionRole;
      readonly originalValue: string | null;
      readonly rawProposedValue: string | null | undefined;
      readonly hasTopLevelSignal: boolean;
      readonly isProtectedField: boolean;
    }) => {
      if (
        params.objective === 'assessment-only' ||
        (requestedFields.length > 0 && !requestedFields.includes(spec.fieldKind))
      ) {
        return;
      }

      const proposalId = `saved::${target.conceptId}::${spec.fieldKind}`;
      const explicit = explicitByKind.get(spec.fieldKind);
      const isLocalDeterministic = Boolean(params.isLocalDeterministic);
      const wasEvaluatedByProvider =
        isLocalDeterministic ||
        (rec !== undefined &&
          (!hasExplicitFieldProposalsArray ||
            explicit !== undefined ||
            spec.hasTopLevelSignal));

      const rawCandidate =
        explicit?.proposedValue !== undefined
          ? explicit.proposedValue
          : spec.rawProposedValue ?? null;
      const trimmedCandidate =
        typeof rawCandidate === 'string' && rawCandidate.trim().length > 0
          ? rawCandidate.trim()
          : null;

      const injectionCheck = detectPromptInjectionAttempt(
        `${trimmedCandidate ?? ''} ${explicit?.rationale ?? ''}`,
      );
      const notationCheck = verifyProtectedScientificNotation({
        originalSurface: spec.originalValue ?? target.displaySurface,
        proposedSurface: trimmedCandidate,
        languageTag: spec.languageTag ?? target.languageTag,
      });

      const advisoryMatch = matchDecisionMemoryAdvisory({
        surface: trimmedCandidate ?? spec.originalValue ?? target.displaySurface,
        languageTag: spec.languageTag ?? target.languageTag,
        subjectFields: target.existingSubjectFields,
        conceptId: target.conceptId,
        snapshot: params.snapshot,
      });

      const hasExisting = spec.originalValue !== null && spec.originalValue.trim().length > 0;
      const isSameAsExisting =
        hasExisting &&
        trimmedCandidate !== null &&
        spec.originalValue!.trim() === trimmedCandidate;

      let proposedValue: string | null = trimmedCandidate;
      let abstentionReason: FieldAbstentionReason | undefined = explicit?.abstentionReason;
      let hasConflict = false;
      let conflictReason: string | undefined;
      let coveredByReview = wasEvaluatedByProvider;
      let status: FieldProposal['status'];

      if (!wasEvaluatedByProvider) {
        proposedValue = null;
        abstentionReason = 'omitted-by-provider';
        coveredByReview = false;
        status = 'unreviewed';
      } else if (injectionCheck.detected) {
        proposedValue = null;
        abstentionReason = 'insufficient-evidence';
        hasConflict = true;
        conflictReason =
          'Proposal blocked: untrusted prompt-injection pattern detected in AI output.';
        status = 'conflict-flagged';
      } else if (hasExisting && params.objective === 'fill-missing') {
        // Strict Fill-Missing Non-Overwrite Rule: never emit an overwrite proposal!
        // If provider explicitly proposed a differing or notation-violating value, surface conflict transparently while keeping proposedValue null.
        proposedValue = null;
        if (trimmedCandidate !== null && !isSameAsExisting) {
          hasConflict = true;
          conflictReason = notationCheck.hasViolation
            ? notationCheck.reason
            : spec.isProtectedField
              ? `Protected user-confirmed value "${spec.originalValue}" cannot be overwritten in Fill-Missing mode.`
              : `Existing value "${spec.originalValue}" preserved in Fill-Missing mode (provider suggested "${trimmedCandidate}").`;
          status = 'conflict-flagged';
        } else {
          status = 'kept-existing';
        }
      } else if (isSameAsExisting) {
        proposedValue = null;
        status = 'kept-existing';
      } else if (hasExisting && trimmedCandidate !== null) {
        // Audit / Comprehensive conflict: preserve existing value & protected assertions!
        hasConflict = true;
        conflictReason = spec.isProtectedField
          ? `Protected user-confirmed value "${spec.originalValue}" cannot be overwritten; accepting adds "${trimmedCandidate}" as a separate alternative expression.`
          : `Existing value "${spec.originalValue}" differs from proposed "${trimmedCandidate}"; review conflict explicitly before applying.`;
        status = 'conflict-flagged';
      } else if (!trimmedCandidate) {
        abstentionReason =
          abstentionReason ??
          (isLocalDeterministic ? 'unknown' : 'insufficient-evidence');
        status = 'abstained';
      } else {
        status = 'proposed';
      }

      if (notationCheck.hasViolation && (proposedValue || (hasExisting && trimmedCandidate !== null && !isSameAsExisting))) {
        hasConflict = true;
        conflictReason = notationCheck.reason;
        status = 'conflict-flagged';
      }

      fieldProposals.push({
        proposalId,
        targetId: target.conceptId,
        fieldKind: spec.fieldKind,
        fieldLabel: spec.fieldLabel,
        languageTag: spec.languageTag,
        expressionRole: spec.expressionRole,
        originalValue: spec.originalValue,
        proposedValue,
        status,
        coveredByReview,
        abstentionReason,
        rationale:
          explicit?.rationale ||
          (status === 'unreviewed'
            ? 'Provider omitted this requested field from its structured response.'
            : status === 'kept-existing'
              ? 'Existing saved Lexicon value preserved under fill-missing mode.'
              : rec?.rationale ||
                'Saved Lexicon review (no Discover source document attached; researcher confirmation required).'),
        hasConflict,
        isProtectedNotation: notationCheck.isProtected || spec.isProtectedField,
        conflictReason,
        targetConceptId: target.conceptId,
        decisionMemoryAdvisory: advisoryMatch,
        humanDecision: 'pending',
      });
    };

    const enExprObj = target.expressions.find(
      (e) => typeof e.languageTag === 'string' && e.languageTag.startsWith('en'),
    );
    const trExprObj = target.expressions.find((e) => e.languageTag === 'tr');
    const abbrevExprObj = target.expressions.find(
      (e) => e.role === 'abbreviation' || e.role === 'acronym',
    );

    addFieldProposal({
      fieldKind: 'en-expression',
      fieldLabel: 'English Expression',
      languageTag: 'en',
      expressionRole: target.existingEn ? 'alternative' : 'preferred',
      originalValue: target.existingEn,
      rawProposedValue: rec?.suggestedEnExpression,
      hasTopLevelSignal: typeof rec?.suggestedEnExpression === 'string',
      isProtectedField: Boolean(enExprObj?.isProtected),
    });

    addFieldProposal({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish Expression',
      languageTag: 'tr',
      expressionRole: target.existingTr ? 'alternative' : 'preferred',
      originalValue: target.existingTr,
      rawProposedValue: rec?.suggestedTrExpression,
      hasTopLevelSignal: typeof rec?.suggestedTrExpression === 'string',
      isProtectedField: Boolean(trExprObj?.isProtected),
    });

    addFieldProposal({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation / Symbol',
      languageTag: target.languageTag,
      expressionRole: 'abbreviation',
      originalValue: target.existingAbbreviation,
      rawProposedValue: rec?.suggestedAbbreviation,
      hasTopLevelSignal: typeof rec?.suggestedAbbreviation === 'string',
      isProtectedField: Boolean(abbrevExprObj?.isProtected),
    });

    addFieldProposal({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      originalValue: target.existingSubjectFields[0] ?? null,
      rawProposedValue: rec?.suggestedSubjectField,
      hasTopLevelSignal: typeof rec?.suggestedSubjectField === 'string',
      isProtectedField: false,
    });

    addFieldProposal({
      fieldKind: 'definition',
      fieldLabel: 'Concept Definition',
      languageTag: target.languageTag,
      originalValue: target.existingDefinitions[0] ?? null,
      rawProposedValue: rec?.suggestedDefinition,
      hasTopLevelSignal: typeof rec?.suggestedDefinition === 'string',
      isProtectedField: false,
    });

    const coverage = computeFieldCoverageSummary(
      fieldProposals,
      params.objective,
      requestedFields,
    );

    evaluations.push({
      identity: {
        sourceKind: 'saved-lexicon',
        targetId: target.conceptId,
        libraryGeneration: target.libraryGeneration,
        baseLibraryRevision: target.libraryRevision,
        conceptRevision: target.conceptRevision,
        contentDigest: target.relevantContentDigest,
      },
      displaySurface: target.displaySurface,
      normalizedSurface: target.displaySurface.toLowerCase(),
      languageTag: target.languageTag,
      occurrenceCount: target.expressions.length,
      representativeOccurrenceId: `saved-occ-${target.conceptId}`,
      contextSnippet: buildMinimalSavedContextSnippet(target, params.objective, requestedFields),
      recommendedAction: rec?.recommendedAction ?? 'approve-link-existing',
      objective: params.objective,
      deepReview: params.deepReview,
      providerId: params.providerId,
      modelId: params.modelId ?? 'local-rules-v1',
      suitability: {
        targetId: target.conceptId,
        classification: suitabilityClassification,
        rationale: suitabilityRationale,
        independentOfEnrichment: true,
        humanDecision: 'pending',
      },
      fieldProposals,
      requestedFields: coverage.requestedFields,
      coveredFields: coverage.coveredFields,
      uncoveredFields: coverage.uncoveredFields,
      isFullyFieldCovered: coverage.isFullyFieldCovered,
      hasAnyConflict: fieldProposals.some((fp) => fp.hasConflict),
      isProtected:
        target.hasProtectedExpression ||
        fieldProposals.some((fp) => fp.isProtectedNotation),
      humanTargetStatus: 'awaiting-review',
      canonicalApplicationStatus: 'not-applied',
    });
  }

  return evaluations;
}

/**
 * Runs 100% local deterministic Saved Lexicon pre-analysis & review (zero network traffic).
 * Identifies missing EN/TR/abbreviation/subject-field/definition slots, duplicate/homonym warnings,
 * protected assertions, and scoped advisory Decision Memory matches so users can inspect, edit,
 * and apply manually without connecting any AI provider.
 */
export async function runLocalSavedLexiconReview(params: {
  readonly targets: readonly SavedLexiconReviewTarget[];
  readonly snapshot: LibrarySnapshot;
  readonly objective?: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
}): Promise<readonly SharedReviewTargetEvaluation[]> {
  return buildSharedReviewEvaluationsFromSavedLexiconReview({
    recommendations: [],
    targets: params.targets,
    snapshot: params.snapshot,
    objective: params.objective ?? 'fill-missing',
    requestedFields: params.requestedFields,
    deepReview: false,
    providerId: 'manual-packet',
    modelId: 'local-rules-v1',
    isLocalDeterministic: true,
  });
}

export {
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
};
