import {
  projectStagedRowToSharedReviewTarget,
  type StagedRowReconciliationResult,
  type StagingCollectionReconciliationReport,
} from '../staging-reconciliation';
import type { DiscoverAiProviderId } from '../../domain/discover-ai-review';
import type { LanguageTag, LibrarySnapshot } from '../../domain/schema';
import type {
  ReviewFieldKind,
  ReviewObjective,
} from '../../domain/shared-terminology-review';
import {
  computeStagedRowWorkingDigestSync,
  type StagedCollectionRow,
  type StagingCollectionRecord,
} from '../../domain/staging-collections';
import type {
  StagingAiReviewScopeMode,
  StagingAiReviewTarget,
  StagingAiScopeSelectionResult,
} from './contracts';
import {
  computeStagingAiCoverageKey,
  computeStagingAiFieldCoverageKey,
  resolveRequestedFieldsForStagingObjective,
} from './coverage';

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
  readonly deepReview?: boolean;
  readonly requestedFields?: readonly ReviewFieldKind[];
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
  readonly selectedRowIds?: ReadonlySet<string>;
  readonly currentPageRowIds?: ReadonlySet<string>;
  readonly filteredRowIds?: ReadonlySet<string>;
  readonly excludeAlreadyCovered?: boolean;
  readonly coveredCoverageKeys?: ReadonlySet<string>;
  readonly coveredFieldKeys?: ReadonlySet<string>;
  readonly maxCount?: number;
}): StagingAiScopeSelectionResult {
  const effectiveFields = resolveRequestedFieldsForStagingObjective(
    params.objective,
    params.requestedFields,
  );
  const deepReview = Boolean(params.deepReview);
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
      collectionId: params.collection.collectionId,
      row,
      rowWorkingDigest,
      collectionGeneration: params.collection.collectionGeneration,
      mappingDigest: src?.mappingDigest,
      libraryGeneration: params.snapshot.libraryGeneration,
      matchedConceptId: rec.primaryTargetConceptId,
      matchedConceptRevision: primaryMatch?.conceptRevision ?? null,
      objective: params.objective,
      deepReview,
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

    let targetRequestedFields: readonly ReviewFieldKind[] = effectiveFields;
    if (
      params.excludeAlreadyCovered !== false &&
      params.coveredFieldKeys &&
      params.coveredFieldKeys.size > 0 &&
      effectiveFields.length > 0
    ) {
      const remaining = effectiveFields.filter(
        (fieldKind) =>
          !params.coveredFieldKeys!.has(
            computeStagingAiFieldCoverageKey({
              collectionId: params.collection.collectionId,
              row,
              rowWorkingDigest,
              collectionGeneration: params.collection.collectionGeneration,
              mappingDigest: src?.mappingDigest,
              libraryGeneration: params.snapshot.libraryGeneration,
              matchedConceptId: rec.primaryTargetConceptId,
              matchedConceptRevision: primaryMatch?.conceptRevision ?? null,
              objective: params.objective,
              deepReview,
              fieldKind,
              providerId: params.providerId,
              modelId: params.modelId,
            }),
          ),
      );
      if (remaining.length === 0) {
        alreadyCoveredExcludedCount += 1;
        continue;
      }
      targetRequestedFields = remaining;
    }

    const { omittedCompatibleFields, outboundGapFields } =
      partitionStagingFieldsAfterLocalReconciliation({
        row,
        reconciliation: rec,
        objective: params.objective,
        requestedFields: targetRequestedFields,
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
      requestedFields: targetRequestedFields,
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
