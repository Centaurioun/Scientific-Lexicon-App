import type { StagedRowReconciliationResult } from '../staging-reconciliation';
import type {
  LanguageTag,
  LanguageUse,
  LibrarySnapshot,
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
  type ResolvedHumanSelectedField,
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


function resolveNonAiFieldOrigin(
  workingClean: string | null,
  originalValue?: string | null,
): 'raw-import' | 'human-edited' | null {
  if (workingClean === null) return null;
  if (originalValue !== undefined) {
    const originalClean = originalValue?.trim() || null;
    if (workingClean !== originalClean) {
      return 'human-edited';
    }
  }
  return 'raw-import';
}

export function resolveHumanSelectedFieldWithOrigin(params: {
  readonly fieldKind: ReviewFieldKind;
  readonly workingValue: string | null;
  readonly originalValue?: string | null;
  readonly evaluation: SharedReviewTargetEvaluation | null;
  readonly selectedComplementaryFields: readonly ReviewFieldKind[];
  readonly restrictByComplementarySelection: boolean;
}): ResolvedHumanSelectedField {
  const workingClean = params.workingValue?.trim() || null;
  const empty: ResolvedHumanSelectedField = {
    value: null,
    fieldOrigin: null,
    attributionKind: null,
    providerId: null,
    modelId: null,
    proposalId: null,
  };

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
        return empty;
      }
      // Explicit human "Keep Original / Working Value" selection preserves Layer 2 working value.
      if (fp.humanDecision === 'keep-original') {
        if (
          params.restrictByComplementarySelection &&
          !params.selectedComplementaryFields.includes(params.fieldKind)
        ) {
          return empty;
        }
        return {
          value: workingClean,
          fieldOrigin: resolveNonAiFieldOrigin(workingClean, params.originalValue),
          attributionKind: null,
          providerId: null,
          modelId: null,
          proposalId: null,
        };
      }
      if (fp.humanDecision === 'edit') {
        const edited = fp.editedValue?.trim() || null;
        if (!edited) return empty;
        return {
          value: edited,
          fieldOrigin: 'human-edited',
          attributionKind: 'staging-ai-edited',
          providerId: params.evaluation.providerId,
          modelId: params.evaluation.modelId,
          proposalId: fp.proposalId,
        };
      }
      if (fp.humanDecision === 'accept') {
        const aiProposed = fp.proposedValue?.trim() || null;
        if (aiProposed) {
          return {
            value: aiProposed,
            fieldOrigin: 'staging-ai-accepted',
            attributionKind: 'staging-ai-accepted',
            providerId: params.evaluation.providerId,
            modelId: params.evaluation.modelId,
            proposalId: fp.proposalId,
          };
        }
        const editedFallback = fp.editedValue?.trim() || null;
        if (editedFallback) {
          return {
            value: editedFallback,
            fieldOrigin: 'human-edited',
            attributionKind: 'staging-ai-edited',
            providerId: params.evaluation.providerId,
            modelId: params.evaluation.modelId,
            proposalId: fp.proposalId,
          };
        }
        return {
          value: workingClean,
          fieldOrigin: resolveNonAiFieldOrigin(workingClean, params.originalValue),
          attributionKind: null,
          providerId: null,
          modelId: null,
          proposalId: null,
        };
      }
      // Pending AI decision: NEVER auto-apply any unapproved AI `proposedValue`,
      // and NEVER erase an existing Layer 2 working value when AI abstained/omitted/flagged.
      if (
        params.restrictByComplementarySelection &&
        !params.selectedComplementaryFields.includes(params.fieldKind)
      ) {
        return empty;
      }
      return {
        value: workingClean,
        fieldOrigin: resolveNonAiFieldOrigin(workingClean, params.originalValue),
        attributionKind: null,
        providerId: null,
        modelId: null,
        proposalId: null,
      };
    }
  }

  if (
    params.restrictByComplementarySelection &&
    !params.selectedComplementaryFields.includes(params.fieldKind)
  ) {
    return empty;
  }
  return {
    value: workingClean,
    fieldOrigin: resolveNonAiFieldOrigin(workingClean, params.originalValue),
    attributionKind: null,
    providerId: null,
    modelId: null,
    proposalId: null,
  };
}

export function resolveHumanSelectedFieldValue(params: {
  readonly fieldKind: ReviewFieldKind;
  readonly workingValue: string | null;
  readonly evaluation: SharedReviewTargetEvaluation | null;
  readonly selectedComplementaryFields: readonly ReviewFieldKind[];
  readonly restrictByComplementarySelection: boolean;
}): string | null {
  return resolveHumanSelectedFieldWithOrigin(params).value;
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

  const resolvedEn = resolveHumanSelectedFieldWithOrigin({
    fieldKind: 'en-expression',
    workingValue: row.workingValues.enExpression,
    originalValue: row.originalValues.enExpression,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const resolvedTr = resolveHumanSelectedFieldWithOrigin({
    fieldKind: 'tr-expression',
    workingValue: row.workingValues.trExpression,
    originalValue: row.originalValues.trExpression,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const resolvedAbbr = resolveHumanSelectedFieldWithOrigin({
    fieldKind: 'abbreviation',
    workingValue: row.workingValues.abbreviation,
    originalValue: row.originalValues.abbreviation,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const resolvedSubj = resolveHumanSelectedFieldWithOrigin({
    fieldKind: 'subject-field',
    workingValue: row.workingValues.subjectField,
    originalValue: row.originalValues.subjectField,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const resolvedDef = resolveHumanSelectedFieldWithOrigin({
    fieldKind: 'definition',
    workingValue: row.workingValues.definition,
    originalValue: row.originalValues.definition,
    evaluation,
    selectedComplementaryFields: dec.selectedComplementaryFields,
    restrictByComplementarySelection: restrictComplementary,
  });
  const finalEn = resolvedEn.value;
  const finalTr = resolvedTr.value;
  const finalAbbr = resolvedAbbr.value;
  const finalSubj = resolvedSubj.value;
  const finalDef = resolvedDef.value;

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
      decisionKind: dec.kind,
      suitabilityDecision,
      readiness,
      readinessReason,
      fieldOrigins: {
        'en-expression': resolvedEn,
        'tr-expression': resolvedTr,
        abbreviation: resolvedAbbr,
        'subject-field': resolvedSubj,
        definition: resolvedDef,
      },
    },
  };
}

export function buildStagedImportProvenanceRef(params: {
  readonly sourceReceipt: StagingSourceReceipt;
  readonly row: StagedCollectionRow;
  readonly reviewedAction: 'create-new-concept' | 'link-existing-concept';
  readonly targetConceptId?: string;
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
    sourceLabel: (params.sourceReceipt.sourceName || params.row.sourceName).slice(0, 512),
  };
}

