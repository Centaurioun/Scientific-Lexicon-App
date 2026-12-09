import type { DiscoverAiProviderId } from '../../domain/discover-ai-review';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type ReviewFieldKind,
  type ReviewObjective,
  type SharedReviewTargetEvaluation,
} from '../../domain/shared-terminology-review';
import {
  computeStagedRowWorkingDigestSync,
  type StagedCollectionRow,
} from '../../domain/staging-collections';
import type {
  StagingAiPerTargetCoverageSummary,
  StagingAiReviewCoverageSummary,
  StagingAiReviewTarget,
} from './contracts';

export function resolveRequestedFieldsForStagingObjective(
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

/**
 * Computes a deterministic per-row AI coverage identity bound to:
 * - collectionId + collectionGeneration
 * - staged row identity + working/original content digest (`rowWorkingDigest`)
 * - sourceId + source mapping digest
 * - canonical libraryGeneration + matched primary target conceptId & revision
 * - objective, deepReview, sorted requested fields, providerId, and modelId
 *
 * Unrelated edits in OTHER rows bump `collectionRevision` without invalidating
 * unchanged already-covered rows, while editing THIS row, its collection, its
 * source mapping, the matched canonical concept revision, objective, deepReview,
 * requested fields, or provider/model immediately invalidates coverage.
 */
export function computeStagingAiCoverageKey(params: {
  readonly collectionId?: string;
  readonly row: StagedCollectionRow;
  readonly rowWorkingDigest?: string;
  readonly collectionGeneration: string;
  readonly mappingDigest?: string;
  readonly libraryGeneration: string;
  readonly matchedConceptId?: string | null;
  readonly matchedConceptRevision?: number | null;
  readonly objective: ReviewObjective;
  readonly deepReview?: boolean;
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
    params.collectionId ?? 'no-collection',
    params.collectionGeneration,
    params.row.rowId,
    rowDigest,
    params.row.sourceId,
    params.mappingDigest ?? 'no-map',
    params.libraryGeneration,
    params.matchedConceptId ?? 'no-concept',
    params.matchedConceptRevision ?? 'no-rev',
    params.objective,
    params.deepReview ? 'deep' : 'standard',
    sortedFields,
    params.providerId,
    params.modelId.trim() || 'default',
  ].join('::');
}

/**
 * Computes a per-field coverage identity separate from the aggregate requested
 * field set so partial responses (e.g. 3/5 fields covered, 2/5 omitted) can
 * preserve valid covered fields and request only remaining uncovered fields on
 * follow-up review without invalidating unaffected rows or collections.
 */
export function computeStagingAiFieldCoverageKey(params: {
  readonly collectionId?: string;
  readonly row: StagedCollectionRow;
  readonly rowWorkingDigest?: string;
  readonly collectionGeneration: string;
  readonly mappingDigest?: string;
  readonly libraryGeneration: string;
  readonly matchedConceptId?: string | null;
  readonly matchedConceptRevision?: number | null;
  readonly objective: ReviewObjective;
  readonly deepReview?: boolean;
  readonly fieldKind: ReviewFieldKind;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
}): string {
  const rowDigest = params.rowWorkingDigest ?? computeStagedRowWorkingDigestSync(params.row);
  return [
    'field',
    params.collectionId ?? 'no-collection',
    params.collectionGeneration,
    params.row.rowId,
    rowDigest,
    params.row.sourceId,
    params.mappingDigest ?? 'no-map',
    params.libraryGeneration,
    params.matchedConceptId ?? 'no-concept',
    params.matchedConceptRevision ?? 'no-rev',
    params.objective,
    params.deepReview ? 'deep' : 'standard',
    params.fieldKind,
    params.providerId,
    params.modelId.trim() || 'default',
  ].join('::');
}

/**
 * Produces a truthful field-level coverage summary distinguishing AI-reviewed,
 * locally verified compatible, local deterministic, omitted, and invalid-blocked
 * fields so UI and callers never equate packet completion with full review.
 */
export function summarizeStagingAiReviewCoverage(
  evaluations: readonly SharedReviewTargetEvaluation[],
): StagingAiReviewCoverageSummary {
  let groundedTargets = 0;
  let omittedTargets = 0;
  let fullyCoveredTargets = 0;
  let partialTargets = 0;
  let requestedFieldCount = 0;
  let aiReviewedFieldCount = 0;
  let locallyCompatibleFieldCount = 0;
  let localDeterministicFieldCount = 0;
  let omittedFieldCount = 0;
  let invalidBlockedFieldCount = 0;
  const perTarget: StagingAiPerTargetCoverageSummary[] = [];

  for (const ev of evaluations) {
    const isLocalDet =
      ev.fieldProposals.some((fp) => fp.coverageOrigin === 'local-deterministic') ||
      ev.modelId === 'g04-local-reconciler-v1';
    const wasGrounded = isLocalDet || ev.sourceRecommendation !== undefined;
    if (wasGrounded) groundedTargets += 1;
    else omittedTargets += 1;

    let aiCount = 0;
    let localCompatCount = 0;
    let localDetCount = 0;
    let omittedCount = 0;
    let invalidCount = 0;

    for (const fp of ev.fieldProposals) {
      if (fp.coverageOrigin === 'ai-reviewed') aiCount += 1;
      else if (fp.coverageOrigin === 'locally-verified-compatible') localCompatCount += 1;
      else if (fp.coverageOrigin === 'local-deterministic') localDetCount += 1;
      else if (fp.coverageOrigin === 'invalid-blocked') invalidCount += 1;
      else omittedCount += 1;
    }

    const reqCount = ev.requestedFields?.length ?? 0;
    requestedFieldCount += reqCount;
    aiReviewedFieldCount += aiCount;
    locallyCompatibleFieldCount += localCompatCount;
    localDeterministicFieldCount += localDetCount;
    omittedFieldCount += omittedCount;
    invalidBlockedFieldCount += invalidCount;

    const isFullyCovered = ev.isFullyFieldCovered === true;
    if (isFullyCovered) {
      fullyCoveredTargets += 1;
    } else if (wasGrounded || aiCount > 0 || localCompatCount > 0) {
      partialTargets += 1;
    }

    perTarget.push({
      targetId: ev.identity.targetId,
      wasGrounded,
      requestedCount: reqCount,
      aiReviewedCount: aiCount,
      locallyCompatibleCount: localCompatCount,
      localDeterministicCount: localDetCount,
      omittedCount,
      invalidBlockedCount: invalidCount,
      isFullyFieldCovered: isFullyCovered,
    });
  }

  let reviewCompleteness: 'complete' | 'partial' | 'unreviewed' = 'unreviewed';
  if (evaluations.length > 0) {
    if (fullyCoveredTargets === evaluations.length && omittedTargets === 0) {
      reviewCompleteness = 'complete';
    } else if (groundedTargets > 0 || aiReviewedFieldCount > 0 || locallyCompatibleFieldCount > 0) {
      reviewCompleteness = 'partial';
    }
  }

  return {
    totalTargets: evaluations.length,
    groundedTargets,
    omittedTargets,
    fullyCoveredTargets,
    partialTargets,
    requestedFieldCount,
    aiReviewedFieldCount,
    locallyCompatibleFieldCount,
    localDeterministicFieldCount,
    omittedFieldCount,
    invalidBlockedFieldCount,
    reviewCompleteness,
    perTarget,
  };
}

/**
 * Collects verified aggregate and per-field coverage keys from grounded
 * external/manual AI evaluations ONLY:
 * - Never marks omitted targets or omitted/invalid-blocked fields as covered.
 * - Never treats local deterministic runs as covering external AI providers.
 * - Emits aggregate target coverage key ONLY when grounded and fully covered.
 */
export function collectVerifiedStagingAiCoverageKeys(params: {
  readonly targets: readonly StagingAiReviewTarget[];
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly libraryGeneration: string;
  readonly objective: ReviewObjective;
  readonly deepReview: boolean;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
}): {
  readonly coveredTargetKeys: readonly string[];
  readonly coveredFieldKeys: readonly string[];
} {
  const evalByRowId = new Map(params.evaluations.map((e) => [e.identity.targetId, e]));
  const coveredTargetKeys: string[] = [];
  const coveredFieldKeys: string[] = [];

  for (const target of params.targets) {
    const ev = evalByRowId.get(target.row.rowId);
    if (!ev) continue;
    // Never mark local deterministic runs or ungrounded/omitted targets as AI-covered
    if (!ev.sourceRecommendation) continue;
    if (ev.fieldProposals.some((fp) => fp.coverageOrigin === 'local-deterministic')) {
      continue;
    }

    const primaryMatch =
      target.reconciliation.canonicalMatches.find(
        (m) => m.conceptId === target.reconciliation.primaryTargetConceptId,
      ) ?? target.reconciliation.canonicalMatches[0];

    for (const fp of ev.fieldProposals) {
      if (
        fp.coveredByReview &&
        (fp.coverageOrigin === 'ai-reviewed' ||
          fp.coverageOrigin === 'locally-verified-compatible')
      ) {
        coveredFieldKeys.push(
          computeStagingAiFieldCoverageKey({
            collectionId: target.collectionId,
            row: target.row,
            rowWorkingDigest: target.rowWorkingDigest,
            collectionGeneration: target.collectionGeneration,
            mappingDigest: target.sourceReceipt?.mappingDigest,
            libraryGeneration: params.libraryGeneration,
            matchedConceptId: target.reconciliation.primaryTargetConceptId,
            matchedConceptRevision: primaryMatch?.conceptRevision ?? null,
            objective: params.objective,
            deepReview: params.deepReview,
            fieldKind: fp.fieldKind,
            providerId: params.providerId,
            modelId: params.modelId,
          }),
        );
      }
    }

    const hasUncoveredOrInvalidField = ev.fieldProposals.some(
      (fp) =>
        !fp.coveredByReview ||
        fp.coverageOrigin === 'omitted' ||
        fp.coverageOrigin === 'invalid-blocked' ||
        fp.coverageOrigin === 'local-deterministic',
    );
    if (ev.isFullyFieldCovered && !hasUncoveredOrInvalidField) {
      coveredTargetKeys.push(target.coverageKey);
    }
  }

  return { coveredTargetKeys, coveredFieldKeys };
}
