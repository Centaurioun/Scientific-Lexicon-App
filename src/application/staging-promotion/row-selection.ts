import type { StagedRowReconciliationResult } from '../staging-reconciliation';
import type {
  LanguageTag,
  LanguageUse,
  LibrarySnapshot,
  StagedImportFieldOrigin,
  StructuredProvenanceRef,
} from '@/domain/schema';
import type {
  FieldProposal,
  HumanSuitabilityDecision,
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import {
  computeStagedRowWorkingDigestSync,
  type StagedCollectionRow,
  type StagingFieldValues,
  type StagingSourceReceipt,
} from '@/domain/staging-collections';
import {
  PROMOTION_CREATE_DECISIONS,
  PROMOTION_ENRICH_DECISIONS,
  PROMOTION_SKIP_DUPLICATE_DECISIONS,
  type FiveLayerRowInspectorView,
} from './contracts';

export function toLangUse(tag: LanguageTag): LanguageUse {
  return { kind: 'language', tag };
}

export function inferRowLang(values: StagingFieldValues): LanguageTag {
  if (values.languageTag === 'tr') return 'tr';
  if (values.languageTag === 'en') return 'en';
  if (values.trExpression && !values.enExpression) return 'tr';
  const probe = values.enExpression || values.trExpression || values.abbreviation || '';
  return /[ğüşıöçĞÜŞİÖÇ]/.test(probe) ? 'tr' : 'en';
}

export function computeStagingEvaluationCompositeKey(params: {
  readonly collectionId: string;
  readonly collectionGeneration: string;
  readonly row: Pick<StagedCollectionRow, 'rowId' | 'groupKey' | 'originalValues' | 'workingValues'>;
}): string {
  const rowWorkingDigest = computeStagedRowWorkingDigestSync(params.row);
  return `${params.collectionId}::${params.collectionGeneration}::${params.row.rowId}::${rowWorkingDigest}`;
}

export function isStagingRowEvaluationFresh(params: {
  readonly evaluation: SharedReviewTargetEvaluation | null | undefined;
  readonly row: StagedCollectionRow;
  readonly collectionGeneration?: string;
  readonly snapshot: LibrarySnapshot;
}): boolean {
  const ev = params.evaluation;
  if (!ev) return false;
  if (ev.identity.targetId !== params.row.rowId) return false;
  if (
    ev.identity.libraryGeneration &&
    ev.identity.libraryGeneration !== params.snapshot.libraryGeneration
  ) {
    return false;
  }
  if (
    ev.identity.sourceRunId &&
    params.row.collectionId &&
    ev.identity.sourceRunId !== params.row.collectionId
  ) {
    return false;
  }
  if (
    params.collectionGeneration &&
    ev.identity.sourceTextDigest &&
    ev.identity.sourceTextDigest !== params.collectionGeneration
  ) {
    return false;
  }
  if (ev.identity.contentDigest) {
    const currentRowDigest = computeStagedRowWorkingDigestSync(params.row);
    if (ev.identity.contentDigest !== currentRowDigest) {
      return false;
    }
  }
  return true;
}

export function hasValidStagingSourceProvenance(
  sourceReceipt: StagingSourceReceipt | undefined,
): sourceReceipt is StagingSourceReceipt {
  return Boolean(
    sourceReceipt &&
      typeof sourceReceipt.rawByteSha256 === 'string' &&
      /^[0-9a-f]{64}$/i.test(sourceReceipt.rawByteSha256) &&
      typeof sourceReceipt.mappingDigest === 'string' &&
      /^[0-9a-f]{64}$/i.test(sourceReceipt.mappingDigest),
  );
}


export interface ResolvedHumanSelectedField {
  readonly value: string | null;
  readonly fieldOrigin: StagedImportFieldOrigin | null;
}

function resolveWorkingFieldOrigin(
  workingClean: string | null,
  originalValue: string | null | undefined,
): StagedImportFieldOrigin | null {
  if (!workingClean) return null;
  if (originalValue !== undefined) {
    const originalClean = originalValue?.trim() || null;
    if (workingClean !== originalClean) {
      return 'human-edited';
    }
  }
  return 'raw-import';
}

export function resolveHumanSelectedFieldSelection(params: {
  readonly fieldKind: ReviewFieldKind;
  readonly originalValue?: string | null;
  readonly workingValue: string | null;
  readonly evaluation: SharedReviewTargetEvaluation | null;
  readonly selectedComplementaryFields: readonly ReviewFieldKind[];
  readonly restrictByComplementarySelection: boolean;
}): ResolvedHumanSelectedField {
  const workingClean = params.workingValue?.trim() || null;
  const workingOrigin = resolveWorkingFieldOrigin(workingClean, params.originalValue);

  if (params.evaluation) {
    const fp = params.evaluation.fieldProposals.find(
      (p) => p.fieldKind === params.fieldKind,
    );
    if (fp) {
      // N03: Reject, Exclude, and Defer cleanly omit the field from Layer 5 / promotion
      // while leaving immutable Layer 1 originalValues untouched.
      if (
        fp.humanDecision === 'reject' ||
        fp.humanDecision === 'exclude' ||
        fp.humanDecision === 'defer'
      ) {
        return { value: null, fieldOrigin: null };
      }
      // Explicit human "Keep Original / Working Value" selection preserves Layer 2 working value.
      if (fp.humanDecision === 'keep-original') {
        if (
          params.restrictByComplementarySelection &&
          !params.selectedComplementaryFields.includes(params.fieldKind)
        ) {
          return { value: null, fieldOrigin: null };
        }
        return { value: workingClean, fieldOrigin: workingOrigin };
      }
      if (fp.humanDecision === 'edit') {
        const editedClean = fp.editedValue?.trim() || null;
        return {
          value: editedClean,
          fieldOrigin: editedClean ? 'human-edited' : null,
        };
      }
      if (fp.humanDecision === 'accept') {
        const proposedClean = fp.proposedValue?.trim() || null;
        if (proposedClean) {
          return { value: proposedClean, fieldOrigin: 'ai-accepted' };
        }
        const editedClean = fp.editedValue?.trim() || null;
        if (editedClean) {
          return { value: editedClean, fieldOrigin: 'human-edited' };
        }
        return { value: workingClean, fieldOrigin: workingOrigin };
      }
      // Pending AI decision: NEVER auto-apply any unapproved AI `proposedValue`,
      // and NEVER erase an existing Layer 2 working value when AI abstained/omitted/flagged.
      if (
        params.restrictByComplementarySelection &&
        !params.selectedComplementaryFields.includes(params.fieldKind)
      ) {
        return { value: null, fieldOrigin: null };
      }
      return { value: workingClean, fieldOrigin: workingOrigin };
    }
  }

  if (
    params.restrictByComplementarySelection &&
    !params.selectedComplementaryFields.includes(params.fieldKind)
  ) {
    return { value: null, fieldOrigin: null };
  }
  return { value: workingClean, fieldOrigin: workingOrigin };
}

export function resolveHumanSelectedFieldValue(params: {
  readonly fieldKind: ReviewFieldKind;
  readonly originalValue?: string | null;
  readonly workingValue: string | null;
  readonly evaluation: SharedReviewTargetEvaluation | null;
  readonly selectedComplementaryFields: readonly ReviewFieldKind[];
  readonly restrictByComplementarySelection: boolean;
}): string | null {
  return resolveHumanSelectedFieldSelection(params).value;
}

/**
 * Projects a staged row into its exact 5-layer inspection structure:
 * 1. Original immutable values
 * 2. Editable working values
 * 3. Canonical Lexicon match & field diffs
 * 4. RAM-only AI review proposals (never stored in Inbox/canonical)
 * 5. Final human-selected values & promotion readiness
 */
export function projectRowToFiveLayerInspector(params: {
  readonly row: StagedCollectionRow;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly evaluation?: SharedReviewTargetEvaluation | null;
  readonly collectionGeneration?: string;
  readonly sourceReceipt?: StagingSourceReceipt;
  readonly snapshot: LibrarySnapshot;
}): FiveLayerRowInspectorView {
  const { row, reconciliation, snapshot } = params;
  const evaluation = isStagingRowEvaluationFresh({
    evaluation: params.evaluation,
    row,
    collectionGeneration: params.collectionGeneration,
    snapshot,
  })
    ? (params.evaluation ?? null)
    : null;
  const dec = row.reconciliationDecision;

  const primaryMatch =
    reconciliation.canonicalMatches.find(
      (m) => m.conceptId === (dec.selectedTargetConceptId ?? reconciliation.primaryTargetConceptId),
    ) ??
    reconciliation.canonicalMatches[0] ??
    null;

  const proposalsByField: Record<string, FieldProposal> = {};
  if (evaluation) {
    for (const fp of evaluation.fieldProposals) {
      proposalsByField[fp.fieldKind] = fp;
    }
  }

  const suitabilityDecision: HumanSuitabilityDecision =
    evaluation?.suitability.humanDecision ?? 'pending';

  const restrictComplementary =
    dec.kind === 'prepare-complementary-fields' && dec.selectedComplementaryFields.length > 0;

  const finalEnSel = resolveHumanSelectedFieldSelection({
    fieldKind: 'en-expression',
    originalValue: row.originalValues.enExpression,
    workingValue: row.workingValues.enExpression,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalTrSel = resolveHumanSelectedFieldSelection({
    fieldKind: 'tr-expression',
    originalValue: row.originalValues.trExpression,
    workingValue: row.workingValues.trExpression,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalAbbrSel = resolveHumanSelectedFieldSelection({
    fieldKind: 'abbreviation',
    originalValue: row.originalValues.abbreviation,
    workingValue: row.workingValues.abbreviation,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalSubjSel = resolveHumanSelectedFieldSelection({
    fieldKind: 'subject-field',
    originalValue: row.originalValues.subjectField,
    workingValue: row.workingValues.subjectField,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalDefSel = resolveHumanSelectedFieldSelection({
    fieldKind: 'definition',
    originalValue: row.originalValues.definition,
    workingValue: row.workingValues.definition,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });

  const finalEn = finalEnSel.value;
  const finalTr = finalTrSel.value;
  const finalAbbr = finalAbbrSel.value;
  const finalSubj = finalSubjSel.value;
  const finalDef = finalDefSel.value;

  // Determine readiness
  let readiness: FiveLayerRowInspectorView['layer5FinalSelected']['readiness'] = 'excluded';
  let readinessReason = '';

  const targetId = dec.selectedTargetConceptId ?? reconciliation.primaryTargetConceptId;
  const targetConcept = targetId
    ? snapshot.concepts.find((c) => c.id === targetId) ?? null
    : null;

  if (
    dec.promotionStatus === 'promoted-new' ||
    dec.promotionStatus === 'promoted-enriched'
  ) {
    readiness = 'already-promoted';
    readinessReason = `Already promoted to canonical Lexicon in batch ${dec.promotedBatchId ?? 'recorded'}.`;
  } else if (!row.isValid) {
    readiness = 'excluded';
    readinessReason = 'Row is invalid or blank.';
  } else if (reconciliation.isDecisionStale) {
    readiness = 'excluded';
    readinessReason =
      reconciliation.staleDecisionReason ||
      'Decision is stale against current Lexicon or row edits; re-confirm required.';
  } else if (
    suitabilityDecision === 'reject-session' ||
    suitabilityDecision === 'route-phrasebank' ||
    suitabilityDecision === 'defer'
  ) {
    readiness = 'excluded';
    readinessReason = `Excluded by suitability decision (${suitabilityDecision}).`;
  } else if (PROMOTION_SKIP_DUPLICATE_DECISIONS.has(dec.kind)) {
    readiness = 'skip-duplicate';
    readinessReason = 'Confirmed duplicate / keep-existing: will not overwrite canonical Lexicon.';
  } else if (dec.kind === 'unresolved' || dec.kind === 'defer' || dec.kind === 'defer-conflict') {
    readiness = 'excluded';
    readinessReason = 'Unresolved or deferred: remains in staging until explicitly decided.';
  } else if (PROMOTION_ENRICH_DECISIONS.has(dec.kind)) {
    if (!targetId || !targetConcept || targetConcept.lifecycleStatus !== 'active') {
      readiness = 'excluded';
      readinessReason = 'Selected canonical target concept is missing or inactive (archived/merged).';
    } else if (!finalEn && !finalTr && !finalAbbr && !finalSubj && !finalDef) {
      readiness = 'excluded';
      readinessReason = 'No human-approved complementary or replacement fields selected.';
    } else {
      readiness = 'ready-enrich';
      readinessReason = `Ready to enrich existing active concept "${primaryMatch?.preferredLabel ?? targetId}".`;
    }
  } else if (PROMOTION_CREATE_DECISIONS.has(dec.kind)) {
    const hasPrimaryExpr = Boolean(finalEn || finalTr || finalAbbr);
    if (!hasPrimaryExpr) {
      readiness = 'excluded';
      readinessReason =
        'Cannot create a new concept without at least one explicitly approved expression (EN, TR, or Abbreviation).';
    } else {
      readiness = 'ready-create';
      readinessReason =
        dec.kind === 'retain-distinct-concept'
          ? 'Ready to create distinct homonym/protected concept with explicit rationale.'
          : 'Ready to create new canonical concept with staged-import provenance.';
    }
  }

  return {
    rowId: row.rowId,
    rowNumber: row.rowNumber,
    sourceName: row.sourceName,
    layer1Original: row.originalValues,
    layer2Working: row.workingValues,
    layer3CanonicalMatch: {
      classification: reconciliation.classification,
      primaryTargetConceptId: targetId,
      primaryTargetLabel: primaryMatch?.preferredLabel ?? null,
      primaryTargetRevision:
        targetConcept?.revision ?? primaryMatch?.conceptRevision ?? null,
      primaryMatch,
      isDecisionStale: reconciliation.isDecisionStale,
      staleReason: reconciliation.staleDecisionReason,
      intraCollectionOverlapCount: reconciliation.intraCollectionMatches.length,
      crossCollectionOverlapCount: reconciliation.crossCollectionMatches.length,
    },
    layer4AiProposals: {
      present: evaluation !== null,
      ramOnly: true,
      providerId: evaluation?.providerId ?? null,
      modelId: evaluation?.modelId ?? null,
      objective: evaluation?.objective ?? null,
      evaluation,
      proposalsByField,
    },
    layer5FinalSelected: {
      enExpression: finalEn,
      trExpression: finalTr,
      abbreviation: finalAbbr,
      subjectField: finalSubj,
      definition: finalDef,
      fieldOrigins: {
        enExpression: finalEnSel.fieldOrigin,
        trExpression: finalTrSel.fieldOrigin,
        abbreviation: finalAbbrSel.fieldOrigin,
        subjectField: finalSubjSel.fieldOrigin,
        definition: finalDefSel.fieldOrigin,
      },
      decisionKind: dec.kind,
      suitabilityDecision,
      readiness,
      readinessReason,
    },
  };
}

export function buildStagedImportProvenanceRef(params: {
  readonly sourceReceipt: StagingSourceReceipt;
  readonly row: StagedCollectionRow;
  readonly reviewedAction: 'create-new-concept' | 'link-existing-concept';
  readonly targetConceptId?: string;
  readonly fieldOrigin?: StagedImportFieldOrigin;
}): StructuredProvenanceRef {
  if (!hasValidStagingSourceProvenance(params.sourceReceipt)) {
    throw new Error(
      `Cannot build canonical staged-import provenance for row "${params.row.rowId}" without a verified source receipt (rawByteSha256 and mappingDigest required).`,
    );
  }
  return {
    origin: 'staged-import',
    importFormat: params.sourceReceipt.delimiter === '\t' ? 'tsv' : 'csv',
    fileDigest: params.sourceReceipt.rawByteSha256,
    mappingDigest: params.sourceReceipt.mappingDigest,
    rowIndex: params.row.rowNumber,
    rowId: params.row.rowId,
    reviewedAction: params.reviewedAction,
    ...(params.targetConceptId ? { targetConceptId: params.targetConceptId } : {}),
    ...(params.fieldOrigin ? { fieldOrigin: params.fieldOrigin } : {}),
    sourceLabel: (params.sourceReceipt.sourceName || params.row.sourceName).slice(0, 512),
  };
}

