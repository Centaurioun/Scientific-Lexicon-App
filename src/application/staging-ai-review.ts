import {
  DEFAULT_EXTERNAL_CHATGPT_MAX_GROUPS_PER_PACKET,
  DEFAULT_LOCAL_MAX_GROUPS_PER_PACKET,
  DIAGNOSTIC_SINGLE_GROUP_PACKET_CAP,
  computeDiscoverPacketSerializedContentDigest,
  resolveDiscoverAiPacketOperatingCap,
  type DiscoverAiMultiPacketPlan,
  type DiscoverAiPacketPlanItem,
  type EvaluatedDiscoverAiReview,
  type GroundedAiGroupRecommendation,
} from './discover-ai-review';
import type { ReviewGroup } from './review-groups';
import {
  computeFieldCoverageSummary,
  detectPromptInjectionAttempt,
  matchDecisionMemoryAdvisory,
  verifyProtectedScientificNotation,
} from './shared-terminology-review';
import {
  type StagedRowReconciliationResult,
  type StagingCollectionReconciliationReport,
  projectStagedRowToSharedReviewTarget,
} from './staging-reconciliation';
import { digest } from '@/domain/changes';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiFieldProposalDto,
  type DiscoverAiGroupRecommendation,
  type DiscoverAiPacketCandidateGroup,
  type DiscoverAiPacketLexiconConceptSummary,
  type DiscoverAiProviderId,
  type DiscoverAiRecommendedAction,
  type DiscoverAiReviewPacketV1,
  type DiscoverAiReviewResponseV1,
} from '@/domain/discover-ai-review';
import type { ExpressionRole, LanguageTag, LibrarySnapshot } from '@/domain/schema';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type FieldAbstentionReason,
  type FieldProposal,
  type ReviewFieldKind,
  type ReviewObjective,
  type SharedReviewTargetEvaluation,
  type SuitabilityClassification,
} from '@/domain/shared-terminology-review';
import {
  computeStagedRowWorkingDigestSync,
  type StagedCollectionRow,
  type StagingCollectionRecord,
  type StagingSourceReceipt,
} from '@/domain/staging-collections';

/**
 * TF-AI-01 G05 — Staging Collection AI Review Adapter for the Shared Review Engine
 *
 * Reuses the unified Shared Terminology Review contracts, Discover bounded packet
 * transport, AiReviewConsentContext, and DiscoverAiPlanExecutionController without
 * creating a third independent review framework or persisting staging AI proposals
 * into `termforge-review-inbox-v1` or `termforge-library-v1`.
 */

export type StagingAiReviewScopeMode =
  | 'selected-rows'
  | 'current-page'
  | 'filtered-rows'
  | 'unresolved-or-partial'
  | 'all-valid';

export interface StagingAiReviewTarget {
  readonly row: StagedCollectionRow;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly sourceReceipt?: StagingSourceReceipt;
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly collectionRevision: number;
  readonly rowWorkingDigest: string;
  readonly coverageKey: string;
  readonly displaySurface: string;
  readonly languageTag: LanguageTag;
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly omittedCompatibleFields: readonly ReviewFieldKind[];
  readonly outboundGapFields: readonly ReviewFieldKind[];
  readonly sharedTargetProjection: SharedReviewTargetEvaluation;
}

export interface StagingAiScopeSelectionResult {
  readonly scopeMode: StagingAiReviewScopeMode;
  readonly totalCollectionRows: number;
  readonly validRowCount: number;
  readonly excludedInvalidRowCount: number;
  readonly alreadyCoveredExcludedCount: number;
  readonly cappedCount: number;
  readonly selectedTargets: readonly StagingAiReviewTarget[];
}

export interface StagingAiPacketPlanBuildResult {
  readonly plan: DiscoverAiMultiPacketPlan;
  readonly targetsByRowId: ReadonlyMap<string, StagingAiReviewTarget>;
  readonly reviewGroups: readonly ReviewGroup[];
  readonly omittedCompatibleFieldsByRowId: ReadonlyMap<string, readonly ReviewFieldKind[]>;
  readonly outboundGapFieldsByRowId: ReadonlyMap<string, readonly ReviewFieldKind[]>;
}

const VALID_ACTIONS = new Set<DiscoverAiRecommendedAction>([
  'approve-create-concept',
  'approve-link-existing',
  'link-variant-to-group',
  'propose-phrasebank',
  'dismiss-noise',
]);

function resolveRequestedFieldsForStagingObjective(
  objective: ReviewObjective,
  requestedFields?: readonly ReviewFieldKind[],
): readonly ReviewFieldKind[] {
  if (objective === 'assessment-only') {
    return [];
  }
  const filtered = (requestedFields ?? STANDARD_ENRICHMENT_FIELD_KINDS).filter((f) =>
    STANDARD_ENRICHMENT_FIELD_KINDS.includes(f),
  );
  return filtered.length > 0 ? Array.from(new Set(filtered)) : [...STANDARD_ENRICHMENT_FIELD_KINDS];
}

function inferStagingRowLanguage(row: StagedCollectionRow): LanguageTag {
  if (row.workingValues.languageTag === 'tr') return 'tr';
  if (row.workingValues.languageTag === 'en') return 'en';
  if (row.workingValues.trExpression && !row.workingValues.enExpression) return 'tr';
  const probe =
    row.workingValues.enExpression ||
    row.workingValues.trExpression ||
    row.workingValues.abbreviation ||
    '';
  return /[ğüşıöçĞÜŞİÖÇ]/.test(probe) ? 'tr' : 'en';
}

function resolveStagingRowDisplaySurface(row: StagedCollectionRow): string {
  return (
    row.workingValues.enExpression?.trim() ||
    row.workingValues.trExpression?.trim() ||
    row.workingValues.abbreviation?.trim() ||
    `Row #${row.rowNumber}`
  );
}

/**
 * Computes a deterministic per-row AI coverage identity bound to:
 * - staged row working + original content digest (`rowWorkingDigest`)
 * - collection generation + source mapping digest
 * - canonical libraryGeneration + matched primary target conceptId & revision
 * - objective, sorted requested fields, providerId, and modelId
 *
 * Notice: unrelated edits in OTHER rows bump `collectionRevision` without
 * invalidating unchanged already-covered rows, while editing THIS row, its
 * mapping, the matched canonical concept, objective, fields, or provider/model
 * immediately invalidates coverage so stale proposals are never reused!
 */
export function computeStagingAiCoverageKey(params: {
  readonly row: StagedCollectionRow;
  readonly rowWorkingDigest?: string;
  readonly collectionGeneration: string;
  readonly mappingDigest?: string;
  readonly libraryGeneration: string;
  readonly matchedConceptId?: string | null;
  readonly matchedConceptRevision?: number | null;
  readonly objective: ReviewObjective;
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
}): string {
  const rowDigest = params.rowWorkingDigest ?? computeStagedRowWorkingDigestSync(params.row);
  const fields = resolveRequestedFieldsForStagingObjective(
    params.objective,
    params.requestedFields,
  );
  const sortedFields = [...fields].sort().join(',');
  return [
    params.collectionGeneration,
    params.row.rowId,
    rowDigest,
    params.mappingDigest ?? 'no-map',
    params.libraryGeneration,
    params.matchedConceptId ?? 'no-concept',
    params.matchedConceptRevision ?? 'no-rev',
    params.objective,
    sortedFields,
    params.providerId,
    params.modelId.trim() || 'default',
  ].join('::');
}

function getWorkingValueForField(
  row: StagedCollectionRow,
  fieldKind: ReviewFieldKind,
): string | null {
  switch (fieldKind) {
    case 'en-expression':
      return row.workingValues.enExpression?.trim() || null;
    case 'tr-expression':
      return row.workingValues.trExpression?.trim() || null;
    case 'abbreviation':
      return row.workingValues.abbreviation?.trim() || null;
    case 'subject-field':
      return row.workingValues.subjectField?.trim() || null;
    case 'definition':
      return row.workingValues.definition?.trim() || null;
    default:
      return null;
  }
}

/**
 * Determines which requested fields are already compatibly satisfied by local
 * reconciliation + existing canonical target (and therefore omitted from
 * `fill-missing` outbound AI requests), vs which fields represent genuine gaps
 * or audit/assessment targets.
 */
export function partitionStagingFieldsAfterLocalReconciliation(params: {
  readonly row: StagedCollectionRow;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly objective: ReviewObjective;
  readonly requestedFields: readonly ReviewFieldKind[];
}): {
  readonly omittedCompatibleFields: readonly ReviewFieldKind[];
  readonly outboundGapFields: readonly ReviewFieldKind[];
} {
  const effectiveFields = resolveRequestedFieldsForStagingObjective(
    params.objective,
    params.requestedFields,
  );
  if (params.objective === 'assessment-only') {
    return { omittedCompatibleFields: [], outboundGapFields: [] };
  }
  if (params.objective !== 'fill-missing') {
    // Audit-existing and comprehensive explicitly send requested fields to audit/compare.
    return {
      omittedCompatibleFields: [],
      outboundGapFields: effectiveFields,
    };
  }

  const diffByField = new Map(
    params.reconciliation.fieldDiffs.map((d) => [d.fieldKind, d]),
  );

  const omittedCompatibleFields: ReviewFieldKind[] = [];
  const outboundGapFields: ReviewFieldKind[] = [];

  for (const field of effectiveFields) {
    const workingVal = getWorkingValueForField(params.row, field);
    const diff = diffByField.get(field);
    const isMatchedWithCanonical = diff?.status === 'matched';
    const isMissingOnlyInStaged = diff?.status === 'missing-in-staged';
    const hasCompatibleCanonical = Boolean(diff?.existingValue);

    if (
      isMatchedWithCanonical ||
      isMissingOnlyInStaged ||
      (workingVal !== null && (!diff || diff.status === 'complementary')) ||
      (hasCompatibleCanonical && diff?.status !== 'conflict')
    ) {
      omittedCompatibleFields.push(field);
    } else {
      outboundGapFields.push(field);
    }
  }

  return {
    omittedCompatibleFields,
    outboundGapFields,
  };
}

/**
 * Resolves the authoritative staged row selection for bounded AI review AFTER
 * local reconciliation, enforcing:
 * - exclusion of invalid/blank staged rows
 * - exclusion of already-covered rows (for identical content + mapping + target + objective + fields)
 * - preservation of exact UI order without hidden network calls
 */
export function selectStagingAiReviewScope(params: {
  readonly collection: StagingCollectionRecord;
  readonly reconciliationReport: StagingCollectionReconciliationReport;
  readonly snapshot: LibrarySnapshot;
  readonly scopeMode: StagingAiReviewScopeMode;
  readonly objective: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
  readonly selectedRowIds?: ReadonlySet<string>;
  readonly currentPageRowIds?: ReadonlySet<string>;
  readonly filteredRowIds?: ReadonlySet<string>;
  readonly excludeAlreadyCovered?: boolean;
  readonly coveredCoverageKeys?: ReadonlySet<string>;
  readonly maxCount?: number;
}): StagingAiScopeSelectionResult {
  const effectiveFields = resolveRequestedFieldsForStagingObjective(
    params.objective,
    params.requestedFields,
  );
  const sourcesById = new Map(params.collection.sources.map((s) => [s.sourceId, s]));
  const rowsById = params.reconciliationReport.rowsById;

  let validRowCount = 0;
  let excludedInvalidRowCount = 0;
  let alreadyCoveredExcludedCount = 0;
  let cappedCount = 0;

  const candidateTargets: StagingAiReviewTarget[] = [];

  for (const row of params.collection.rows) {
    if (!row.isValid) {
      excludedInvalidRowCount += 1;
      continue;
    }
    validRowCount += 1;

    const rec = rowsById[row.rowId];
    if (!rec) continue;

    if (params.scopeMode === 'selected-rows') {
      if (!params.selectedRowIds || !params.selectedRowIds.has(row.rowId)) continue;
    } else if (params.scopeMode === 'current-page') {
      if (!params.currentPageRowIds || !params.currentPageRowIds.has(row.rowId)) continue;
    } else if (params.scopeMode === 'filtered-rows') {
      if (params.filteredRowIds && !params.filteredRowIds.has(row.rowId)) continue;
    } else if (params.scopeMode === 'unresolved-or-partial') {
      const dec = row.reconciliationDecision.kind;
      const isSkippedOrDone = dec === 'keep-existing' || dec === 'skip-duplicate';
      if (isSkippedOrDone && !rec.isDecisionStale) continue;
    }

    const src = sourcesById.get(row.sourceId);
    const rowWorkingDigest = computeStagedRowWorkingDigestSync(row);
    const primaryMatch =
      rec.canonicalMatches.find(
        (m) => m.conceptId === rec.primaryTargetConceptId,
      ) ?? rec.canonicalMatches[0];
    const coverageKey = computeStagingAiCoverageKey({
      row,
      rowWorkingDigest,
      collectionGeneration: params.collection.collectionGeneration,
      mappingDigest: src?.mappingDigest,
      libraryGeneration: params.snapshot.libraryGeneration,
      matchedConceptId: rec.primaryTargetConceptId,
      matchedConceptRevision: primaryMatch?.conceptRevision ?? null,
      objective: params.objective,
      requestedFields: effectiveFields,
      providerId: params.providerId,
      modelId: params.modelId,
    });

    if (
      params.excludeAlreadyCovered !== false &&
      params.coveredCoverageKeys?.has(coverageKey)
    ) {
      alreadyCoveredExcludedCount += 1;
      continue;
    }

    const { omittedCompatibleFields, outboundGapFields } =
      partitionStagingFieldsAfterLocalReconciliation({
        row,
        reconciliation: rec,
        objective: params.objective,
        requestedFields: effectiveFields,
      });

    const sharedTargetProjection = projectStagedRowToSharedReviewTarget({
      collection: params.collection,
      row,
      reconciliation: rec,
      snapshot: params.snapshot,
    });

    candidateTargets.push({
      row,
      reconciliation: rec,
      sourceReceipt: src,
      collectionId: params.collection.collectionId,
      collectionGeneration: params.collection.collectionGeneration,
      collectionRevision: params.collection.collectionRevision,
      rowWorkingDigest,
      coverageKey,
      displaySurface: resolveStagingRowDisplaySurface(row),
      languageTag: inferStagingRowLanguage(row),
      requestedFields: effectiveFields,
      omittedCompatibleFields,
      outboundGapFields,
      sharedTargetProjection,
    });
  }

  let selectedTargets = candidateTargets;
  if (
    typeof params.maxCount === 'number' &&
    Number.isFinite(params.maxCount) &&
    params.maxCount >= 0 &&
    params.maxCount < candidateTargets.length
  ) {
    const cap = Math.floor(params.maxCount);
    selectedTargets = candidateTargets.slice(0, cap);
    cappedCount = candidateTargets.length - selectedTargets.length;
  }

  return {
    scopeMode: params.scopeMode,
    totalCollectionRows: params.collection.rows.length,
    validRowCount,
    excludedInvalidRowCount,
    alreadyCoveredExcludedCount,
    cappedCount,
    selectedTargets,
  };
}

function clipBoundedText(value: string | null | undefined, maxChars = 320): string {
  const clean = (value ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '—';
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1)}…`;
}

function buildMinimalStagingContextSnippet(target: StagingAiReviewTarget): string {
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

function buildSyntheticReviewGroupForTarget(target: StagingAiReviewTarget): ReviewGroup {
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

/**
 * Converts grounded staging AI recommendations into `SharedReviewTargetEvaluation[]`
 * stored strictly in RAM (`sourceKind: 'staging-collection'`).
 * Enforces:
 * - Fill-missing non-overwrite over compatible working OR canonical values
 * - Protected scientific notation checks (`p53`/`P53`, `Co`/`CO`, `CD4+`/`CD4++`, `TNF-α`, `İ`/`ı`)
 * - Prompt-injection blocking
 * - Independent suitability decision (kept separate from field proposals)
 * - Unreviewed/omitted coverage honesty (omitted fields stay `unreviewed`, never covered)
 */
export function buildSharedReviewEvaluationsFromStagingReview(params: {
  readonly collection: StagingCollectionRecord;
  readonly recommendations: readonly DiscoverAiGroupRecommendation[];
  readonly targets: readonly StagingAiReviewTarget[];
  readonly snapshot: LibrarySnapshot;
  readonly objective: ReviewObjective;
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly deepReview: boolean;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId?: string;
  readonly isLocalDeterministic?: boolean;
}): readonly SharedReviewTargetEvaluation[] {
  const requestedFields = resolveRequestedFieldsForStagingObjective(
    params.objective,
    params.requestedFields,
  );
  const recByRowId = new Map<string, DiscoverAiGroupRecommendation>(
    params.recommendations.map((r) => [r.groupKey, r]),
  );

  const evaluations: SharedReviewTargetEvaluation[] = [];

  for (const target of params.targets) {
    const { row, reconciliation } = target;
    const rec = recByRowId.get(row.rowId);
    const surfaceInjection = detectPromptInjectionAttempt(target.displaySurface);

    const baseSuitabilityMap: Record<
      StagedRowReconciliationResult['classification'],
      SuitabilityClassification
    > = {
      'exact-potential-overlap': 'possible-duplicate',
      'imported-less-complete': 'suitable',
      'imported-more-complete': 'suitable',
      'conflicting-field-values': 'context-dependent',
      'ambiguous-multi-concept-match': 'uncertain',
      'possible-homonym': 'context-dependent',
      'potentially-new': 'suitable',
      'invalid-or-incomplete': 'possibly-non-term',
    };

    let suitabilityClassification: SuitabilityClassification =
      baseSuitabilityMap[reconciliation.classification];
    let suitabilityRationale =
      rec?.suitabilityRationale || rec?.rationale || reconciliation.rationale;

    if (surfaceInjection.detected) {
      suitabilityClassification = 'possibly-non-term';
      suitabilityRationale =
        'Staged term surface contains instruction-like prose; kept strictly as inert specimen text.';
    } else if (rec?.suitabilityClassification) {
      suitabilityClassification = rec.suitabilityClassification;
    } else if (rec?.recommendedAction === 'dismiss-noise') {
      suitabilityClassification = 'possibly-non-term';
    } else if (rec?.recommendedAction === 'propose-phrasebank') {
      suitabilityClassification = 'academic-phrasebank';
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

    const primaryMatch =
      reconciliation.canonicalMatches.find(
        (m) => m.conceptId === reconciliation.primaryTargetConceptId,
      ) ?? reconciliation.canonicalMatches[0];
    const diffByField = new Map(
      reconciliation.fieldDiffs.map((d) => [d.fieldKind, d]),
    );

    const fieldProposals: FieldProposal[] = [];

    const addFieldProposal = (spec: {
      readonly fieldKind: ReviewFieldKind;
      readonly fieldLabel: string;
      readonly languageTag?: LanguageTag;
      readonly expressionRole?: ExpressionRole;
      readonly workingValue: string | null;
      readonly rawProposedValue: string | null | undefined;
      readonly hasTopLevelSignal: boolean;
    }) => {
      if (
        params.objective === 'assessment-only' ||
        (requestedFields.length > 0 && !requestedFields.includes(spec.fieldKind))
      ) {
        return;
      }

      const proposalId = `stg::${target.collectionId}::${row.rowId}::${spec.fieldKind}`;
      const explicit = explicitByKind.get(spec.fieldKind);
      const isLocalDeterministic = Boolean(params.isLocalDeterministic);
      const canonicalDiff = diffByField.get(spec.fieldKind);
      const wasCompatibleOmitted = target.omittedCompatibleFields.includes(spec.fieldKind);

      const wasEvaluatedByProvider =
        isLocalDeterministic ||
        wasCompatibleOmitted ||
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
        originalSurface: spec.workingValue ?? target.displaySurface,
        proposedSurface: trimmedCandidate,
        languageTag: spec.languageTag ?? target.languageTag,
      });

      const advisoryMatch = matchDecisionMemoryAdvisory({
        surface: trimmedCandidate ?? spec.workingValue ?? target.displaySurface,
        languageTag: spec.languageTag ?? target.languageTag,
        subjectFields: row.workingValues.subjectField
          ? [row.workingValues.subjectField]
          : [],
        conceptId: reconciliation.primaryTargetConceptId ?? undefined,
        snapshot: params.snapshot,
      });

      const hasWorking = spec.workingValue !== null && spec.workingValue.trim().length > 0;
      const canonicalExisting = canonicalDiff?.existingValue ?? null;
      const effectiveOriginal = canonicalExisting ?? spec.workingValue;
      const isSameAsWorking =
        hasWorking &&
        trimmedCandidate !== null &&
        spec.workingValue!.trim() === trimmedCandidate;
      const isSameAsCanonical =
        canonicalExisting !== null &&
        trimmedCandidate !== null &&
        canonicalExisting.trim() === trimmedCandidate;

      let proposedValue: string | null = trimmedCandidate;
      let abstentionReason: FieldAbstentionReason | undefined = explicit?.abstentionReason;
      let hasConflict = canonicalDiff?.status === 'conflict';
      let conflictReason: string | undefined =
        canonicalDiff?.status === 'conflict'
          ? `Canonical "${canonicalExisting}" differs from staged working "${spec.workingValue}".`
          : undefined;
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
      } else if (wasCompatibleOmitted && params.objective === 'fill-missing') {
        proposedValue = null;
        if (trimmedCandidate !== null && !isSameAsWorking && !isSameAsCanonical) {
          hasConflict = true;
          conflictReason = notationCheck.hasViolation
            ? notationCheck.reason
            : `Compatible field already present locally (${effectiveOriginal ?? 'staged'}); AI change ignored in fill-missing mode.`;
          status = 'conflict-flagged';
        } else {
          status = 'kept-existing';
        }
      } else if (hasWorking && params.objective === 'fill-missing') {
        proposedValue = null;
        if (trimmedCandidate !== null && !isSameAsWorking) {
          hasConflict = true;
          conflictReason = notationCheck.hasViolation
            ? notationCheck.reason
            : `Working value "${spec.workingValue}" preserved in fill-missing mode (provider suggested "${trimmedCandidate}").`;
          status = 'conflict-flagged';
        } else if (hasConflict) {
          status = 'conflict-flagged';
        } else {
          status = 'kept-existing';
        }
      } else if (isSameAsCanonical || isSameAsWorking) {
        proposedValue = null;
        status = 'kept-existing';
      } else if ((hasWorking || canonicalExisting !== null) && trimmedCandidate !== null) {
        hasConflict = true;
        conflictReason =
          row.isProtectedNotation || notationCheck.hasViolation
            ? notationCheck.reason ??
              `Protected scientific notation present; confirm before replacing "${effectiveOriginal}".`
            : `Existing value "${effectiveOriginal}" differs from AI proposal "${trimmedCandidate}"; decide explicitly.`;
        status = 'conflict-flagged';
      } else if (!trimmedCandidate) {
        if (hasWorking && !hasConflict) {
          status = 'kept-existing';
        } else {
          abstentionReason =
            abstentionReason ??
            (isLocalDeterministic ? 'unknown' : 'insufficient-evidence');
          status = hasConflict ? 'conflict-flagged' : 'abstained';
        }
      } else {
        status = hasConflict ? 'conflict-flagged' : 'proposed';
      }

      if (
        notationCheck.hasViolation &&
        (proposedValue ||
          (effectiveOriginal !== null && trimmedCandidate !== null && trimmedCandidate !== effectiveOriginal))
      ) {
        hasConflict = true;
        conflictReason = notationCheck.reason;
        status = 'conflict-flagged';
      }

      fieldProposals.push({
        proposalId,
        targetId: row.rowId,
        fieldKind: spec.fieldKind,
        fieldLabel: spec.fieldLabel,
        languageTag: spec.languageTag,
        expressionRole: spec.expressionRole,
        originalValue: effectiveOriginal,
        proposedValue,
        status,
        coveredByReview,
        abstentionReason,
        rationale:
          explicit?.rationale ||
          (status === 'unreviewed'
            ? 'Provider omitted this requested field from its structured response.'
            : status === 'kept-existing'
              ? wasCompatibleOmitted
                ? 'Already compatibly populated in local reconciliation (omitted from AI gap request).'
                : 'Existing staged/canonical value preserved under fill-missing mode.'
              : rec?.rationale || reconciliation.rationale),
        hasConflict,
        isProtectedNotation:
          notationCheck.isProtected ||
          notationCheck.hasViolation ||
          row.isProtectedNotation,
        conflictReason,
        targetConceptId:
          reconciliation.primaryTargetConceptId ?? undefined,
        decisionMemoryAdvisory: advisoryMatch,
        humanDecision: 'pending',
      });
    };

    addFieldProposal({
      fieldKind: 'en-expression',
      fieldLabel: 'English Expression',
      languageTag: 'en',
      expressionRole: primaryMatch?.canonicalEnExpressions.length ? 'alternative' : 'preferred',
      workingValue: row.workingValues.enExpression?.trim() || null,
      rawProposedValue: rec?.suggestedEnExpression,
      hasTopLevelSignal: typeof rec?.suggestedEnExpression === 'string',
    });

    addFieldProposal({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish Expression',
      languageTag: 'tr',
      expressionRole: primaryMatch?.canonicalTrExpressions.length ? 'alternative' : 'preferred',
      workingValue: row.workingValues.trExpression?.trim() || null,
      rawProposedValue: rec?.suggestedTrExpression,
      hasTopLevelSignal: typeof rec?.suggestedTrExpression === 'string',
    });

    addFieldProposal({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation / Symbol',
      languageTag: target.languageTag,
      expressionRole: 'abbreviation',
      workingValue: row.workingValues.abbreviation?.trim() || null,
      rawProposedValue: rec?.suggestedAbbreviation,
      hasTopLevelSignal: typeof rec?.suggestedAbbreviation === 'string',
    });

    addFieldProposal({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      workingValue: row.workingValues.subjectField?.trim() || null,
      rawProposedValue: rec?.suggestedSubjectField,
      hasTopLevelSignal: typeof rec?.suggestedSubjectField === 'string',
    });

    addFieldProposal({
      fieldKind: 'definition',
      fieldLabel: 'Concept Definition',
      languageTag: target.languageTag,
      workingValue: row.workingValues.definition?.trim() || null,
      rawProposedValue: rec?.suggestedDefinition,
      hasTopLevelSignal: typeof rec?.suggestedDefinition === 'string',
    });

    const coverage = computeFieldCoverageSummary(
      fieldProposals,
      params.objective,
      requestedFields,
    );

    evaluations.push({
      identity: {
        sourceKind: 'staging-collection',
        targetId: row.rowId,
        libraryGeneration: params.snapshot.libraryGeneration,
        baseLibraryRevision: params.snapshot.libraryRevision,
        ...(primaryMatch?.conceptRevision !== undefined
          ? { conceptRevision: primaryMatch.conceptRevision }
          : {}),
        sourceRunId: target.collectionId,
        sourceTextDigest: target.collectionGeneration,
        contentDigest: target.rowWorkingDigest,
      },
      displaySurface: target.displaySurface,
      normalizedSurface: target.displaySurface.trim().toLowerCase(),
      languageTag: target.languageTag,
      occurrenceCount: 1,
      representativeOccurrenceId: row.rowId,
      contextSnippet: buildMinimalStagingContextSnippet(target),
      recommendedAction:
        rec?.recommendedAction ??
        (reconciliation.primaryTargetConceptId
          ? 'approve-link-existing'
          : 'approve-create-concept'),
      objective: params.objective,
      deepReview: params.deepReview,
      providerId: params.providerId,
      modelId: params.modelId ?? 'local-reconciler-v1',
      suitability: {
        targetId: row.rowId,
        classification: suitabilityClassification,
        rationale: suitabilityRationale,
        independentOfEnrichment: true,
        humanDecision: 'pending',
        ...(reconciliation.primaryTargetConceptId
          ? { duplicateTargetConceptId: reconciliation.primaryTargetConceptId }
          : {}),
      },
      fieldProposals,
      requestedFields: coverage.requestedFields,
      coveredFields: coverage.coveredFields,
      uncoveredFields: coverage.uncoveredFields,
      isFullyFieldCovered: coverage.isFullyFieldCovered,
      hasAnyConflict: fieldProposals.some((fp) => fp.hasConflict),
      isProtected:
        row.isProtectedNotation ||
        reconciliation.protectedNotation ||
        fieldProposals.some((fp) => fp.isProtectedNotation),
      humanTargetStatus: 'awaiting-review',
      canonicalApplicationStatus: 'staged',
      ...(rec ? { sourceRecommendation: rec } : {}),
    });
  }

  return evaluations;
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
