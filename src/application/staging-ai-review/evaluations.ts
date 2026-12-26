import {
  computeFieldCoverageSummary,
  detectPromptInjectionAttempt,
  matchDecisionMemoryAdvisory,
  verifyProtectedScientificNotation,
} from '../shared-terminology-review';
import type { ReconciliationFieldDiff, StagedRowReconciliationResult } from '../staging-reconciliation';
import type {
  DiscoverAiFieldProposalDto,
  DiscoverAiGroupRecommendation,
  DiscoverAiProviderId,
} from '../../domain/discover-ai-review';
import type { ExpressionRole, LanguageTag, LibrarySnapshot } from '../../domain/schema';
import type {
  FieldAbstentionReason,
  FieldCoverageOrigin,
  FieldProposal,
  ReviewFieldKind,
  ReviewObjective,
  SharedReviewTargetEvaluation,
  SuitabilityClassification,
} from '../../domain/shared-terminology-review';
import {
  hasProtectedScientificNotationInValues,
  isProtectedScientificSymbolSurface,
  type StagingCollectionRecord,
} from '../../domain/staging-collections';
import type { CanonicalCandidateMatchEvidence } from '../staging-reconciliation/contracts';
import type { StagingAiReviewTarget } from './contracts';
import { resolveRequestedFieldsForStagingObjective } from './coverage';
import { buildMinimalStagingContextSnippet } from './grounding';

const BASE_STAGING_SUITABILITY_MAP: Record<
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

function resolveStagingTargetSuitability(params: {
  readonly displaySurface: string;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly rec: DiscoverAiGroupRecommendation | undefined;
}): {
  readonly classification: SuitabilityClassification;
  readonly rationale: string;
} {
  const { displaySurface, reconciliation, rec } = params;
  const surfaceInjection = detectPromptInjectionAttempt(displaySurface);
  let classification: SuitabilityClassification =
    BASE_STAGING_SUITABILITY_MAP[reconciliation.classification];
  let rationale = rec?.suitabilityRationale || rec?.rationale || reconciliation.rationale;

  if (surfaceInjection.detected) {
    classification = 'possibly-non-term';
    rationale =
      'Staged term surface contains instruction-like prose; kept strictly as inert specimen text.';
  } else if (rec?.suitabilityClassification) {
    classification = rec.suitabilityClassification;
  } else if (rec?.recommendedAction === 'dismiss-noise') {
    classification = 'possibly-non-term';
  } else if (rec?.recommendedAction === 'propose-phrasebank') {
    classification = 'academic-phrasebank';
  }

  return { classification, rationale };
}

function evaluateSingleStagingFieldProposal(params: {
  readonly spec: {
    readonly fieldKind: ReviewFieldKind;
    readonly fieldLabel: string;
    readonly languageTag?: LanguageTag;
    readonly expressionRole?: ExpressionRole;
    readonly workingValue: string | null;
    readonly rawProposedValue: string | null | undefined;
    readonly hasTopLevelSignal: boolean;
  };
  readonly target: StagingAiReviewTarget;
  readonly snapshot: LibrarySnapshot;
  readonly objective: ReviewObjective;
  readonly isLocalDeterministic: boolean;
  readonly rec: DiscoverAiGroupRecommendation | undefined;
  readonly recTopLevelInjectionDetected: boolean;
  readonly explicitByKind: ReadonlyMap<ReviewFieldKind, DiscoverAiFieldProposalDto>;
  readonly diffByField: ReadonlyMap<ReviewFieldKind, ReconciliationFieldDiff>;
}): FieldProposal {
  const {
    spec,
    target,
    snapshot,
    objective,
    isLocalDeterministic,
    rec,
    recTopLevelInjectionDetected,
    explicitByKind,
    diffByField,
  } = params;
  const { row, reconciliation } = target;

  const proposalId = `stg::${target.collectionId}::${row.rowId}::${spec.fieldKind}`;
  const explicit = explicitByKind.get(spec.fieldKind);
  const canonicalDiff = diffByField.get(spec.fieldKind);
  const wasCompatibleOmitted = target.omittedCompatibleFields.includes(spec.fieldKind);
  const explicitMarkedOmitted = explicit?.abstentionReason === 'omitted-by-provider';

  // Task D: NEVER assume a field was reviewed merely because the target
  // appeared in the response without a fieldProposals array. Require an
  // explicit fieldProposals entry OR a non-empty top-level suggestion.
  const wasEvaluatedByExternalProvider =
    !isLocalDeterministic &&
    rec !== undefined &&
    !explicitMarkedOmitted &&
    (explicit !== undefined || spec.hasTopLevelSignal);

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
  const isBlockedInvalid =
    !isLocalDeterministic && (injectionCheck.detected || recTopLevelInjectionDetected);

  const hasWorking = spec.workingValue !== null && spec.workingValue.trim().length > 0;
  const canonicalExisting = canonicalDiff?.existingValue ?? null;
  const effectiveOriginal = canonicalExisting ?? spec.workingValue;

  const notationCheck = verifyProtectedScientificNotation({
    originalSurface: spec.workingValue ?? canonicalExisting ?? '',
    proposedSurface: trimmedCandidate,
    languageTag: spec.languageTag ?? target.languageTag,
  });
  const isFieldScientificSymbol =
    notationCheck.isProtected ||
    isProtectedScientificSymbolSurface(spec.workingValue) ||
    isProtectedScientificSymbolSurface(canonicalExisting);

  const advisoryMatch = matchDecisionMemoryAdvisory({
    surface: trimmedCandidate ?? spec.workingValue ?? target.displaySurface,
    languageTag: spec.languageTag ?? target.languageTag,
    subjectFields: row.workingValues.subjectField
      ? [row.workingValues.subjectField]
      : [],
    conceptId: reconciliation.primaryTargetConceptId ?? undefined,
    snapshot,
  });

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
  let coveredByReview = false;
  let coverageOrigin: FieldCoverageOrigin = 'omitted';
  let status: FieldProposal['status'];

  if (isLocalDeterministic) {
    coverageOrigin = 'local-deterministic';
    proposedValue = null;
    if (hasWorking && !hasConflict) {
      coveredByReview = true;
      status = 'kept-existing';
    } else if (wasCompatibleOmitted && objective === 'fill-missing' && !hasConflict) {
      coveredByReview = true;
      status = 'kept-existing';
    } else {
      coveredByReview = false;
      abstentionReason = abstentionReason ?? 'unknown';
      status = hasConflict ? 'conflict-flagged' : 'abstained';
    }
  } else if (isBlockedInvalid) {
    coverageOrigin = 'invalid-blocked';
    proposedValue = null;
    abstentionReason = 'insufficient-evidence';
    coveredByReview = false;
    hasConflict = true;
    conflictReason =
      'Proposal blocked: untrusted prompt-injection pattern detected in AI output.';
    status = 'conflict-flagged';
  } else if (wasCompatibleOmitted && objective === 'fill-missing') {
    coverageOrigin = 'locally-verified-compatible';
    coveredByReview = true;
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
  } else if (!wasEvaluatedByExternalProvider) {
    coverageOrigin = 'omitted';
    proposedValue = null;
    abstentionReason = 'omitted-by-provider';
    coveredByReview = false;
    status = 'unreviewed';
  } else {
    coverageOrigin = 'ai-reviewed';
    coveredByReview = true;
    if (hasWorking && objective === 'fill-missing') {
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
        isFieldScientificSymbol || notationCheck.hasViolation
          ? notationCheck.reason ??
            `Protected scientific notation present; confirm before replacing "${effectiveOriginal}".`
          : `Existing value "${effectiveOriginal}" differs from AI proposal "${trimmedCandidate}"; decide explicitly.`;
      status = 'conflict-flagged';
    } else if (!trimmedCandidate) {
      if (hasWorking && !hasConflict && explicit?.abstentionReason === undefined) {
        status = 'kept-existing';
      } else {
        abstentionReason = abstentionReason ?? 'insufficient-evidence';
        status = hasConflict ? 'conflict-flagged' : 'abstained';
      }
    } else {
      status = hasConflict ? 'conflict-flagged' : 'proposed';
    }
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

  return {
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
    coverageOrigin,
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
    isProtectedNotation: isFieldScientificSymbol || notationCheck.hasViolation,
    conflictReason,
    targetConceptId:
      reconciliation.primaryTargetConceptId ?? undefined,
    decisionMemoryAdvisory: advisoryMatch,
    humanDecision: 'pending',
  };
}

function buildStagingFieldProposalSpecs(params: {
  readonly target: StagingAiReviewTarget;
  readonly primaryMatch: CanonicalCandidateMatchEvidence | undefined;
  readonly rec: DiscoverAiGroupRecommendation | undefined;
}) {
  const { target, primaryMatch, rec } = params;
  const { row } = target;
  return [
    {
      fieldKind: 'en-expression' as const,
      fieldLabel: 'English Expression',
      languageTag: 'en' as LanguageTag,
      expressionRole: (primaryMatch?.canonicalEnExpressions.length ? 'alternative' : 'preferred') as ExpressionRole,
      workingValue: row.workingValues.enExpression?.trim() || null,
      rawProposedValue: rec?.suggestedEnExpression,
      hasTopLevelSignal:
        typeof rec?.suggestedEnExpression === 'string' &&
        rec.suggestedEnExpression.trim().length > 0,
    },
    {
      fieldKind: 'tr-expression' as const,
      fieldLabel: 'Turkish Expression',
      languageTag: 'tr' as LanguageTag,
      expressionRole: (primaryMatch?.canonicalTrExpressions.length ? 'alternative' : 'preferred') as ExpressionRole,
      workingValue: row.workingValues.trExpression?.trim() || null,
      rawProposedValue: rec?.suggestedTrExpression,
      hasTopLevelSignal:
        typeof rec?.suggestedTrExpression === 'string' &&
        rec.suggestedTrExpression.trim().length > 0,
    },
    {
      fieldKind: 'abbreviation' as const,
      fieldLabel: 'Abbreviation / Symbol',
      languageTag: target.languageTag,
      expressionRole: 'abbreviation' as ExpressionRole,
      workingValue: row.workingValues.abbreviation?.trim() || null,
      rawProposedValue: rec?.suggestedAbbreviation,
      hasTopLevelSignal:
        typeof rec?.suggestedAbbreviation === 'string' &&
        rec.suggestedAbbreviation.trim().length > 0,
    },
    {
      fieldKind: 'subject-field' as const,
      fieldLabel: 'Subject Field',
      workingValue: row.workingValues.subjectField?.trim() || null,
      rawProposedValue: rec?.suggestedSubjectField,
      hasTopLevelSignal:
        typeof rec?.suggestedSubjectField === 'string' &&
        rec.suggestedSubjectField.trim().length > 0,
    },
    {
      fieldKind: 'definition' as const,
      fieldLabel: 'Concept Definition',
      languageTag: target.languageTag,
      workingValue: row.workingValues.definition?.trim() || null,
      rawProposedValue: rec?.suggestedDefinition,
      hasTopLevelSignal:
        typeof rec?.suggestedDefinition === 'string' &&
        rec.suggestedDefinition.trim().length > 0,
    },
  ];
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
  const isLocalDeterministic = Boolean(params.isLocalDeterministic);

  const evaluations: SharedReviewTargetEvaluation[] = [];

  for (const target of params.targets) {
    const { row, reconciliation } = target;
    const rec = recByRowId.get(row.rowId);

    const { classification: suitabilityClassification, rationale: suitabilityRationale } =
      resolveStagingTargetSuitability({
        displaySurface: target.displaySurface,
        reconciliation,
        rec,
      });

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

    const recTopLevelInjection = rec
      ? detectPromptInjectionAttempt(`${rec.rationale ?? ''} ${rec.suitabilityRationale ?? ''}`)
      : { detected: false };

    const targetRequestedFields =
      target.requestedFields.length > 0 && params.objective !== 'assessment-only'
        ? target.requestedFields
        : requestedFields;

    const fieldProposals: FieldProposal[] = [];
    if (params.objective !== 'assessment-only') {
      for (const spec of buildStagingFieldProposalSpecs({ target, primaryMatch, rec })) {
        if (targetRequestedFields.length > 0 && !targetRequestedFields.includes(spec.fieldKind)) {
          continue;
        }
        fieldProposals.push(
          evaluateSingleStagingFieldProposal({
            spec,
            target,
            snapshot: params.snapshot,
            objective: params.objective,
            isLocalDeterministic,
            rec,
            recTopLevelInjectionDetected: recTopLevelInjection.detected,
            explicitByKind,
            diffByField,
          }),
        );
      }
    }

    const coverage = computeFieldCoverageSummary(
      fieldProposals,
      params.objective,
      targetRequestedFields,
    );

    // An omitted target (rec === undefined) in an external/manual AI run is
    // NEVER fully covered — even for assessment-only or locally-compatible rows.
    const isTargetGrounded = isLocalDeterministic || rec !== undefined;
    const isFullyFieldCovered =
      isTargetGrounded &&
      !recTopLevelInjection.detected &&
      coverage.isFullyFieldCovered;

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
      isFullyFieldCovered,
      hasAnyConflict: fieldProposals.some((fp) => fp.hasConflict),
      isProtected:
        hasProtectedScientificNotationInValues(row.workingValues) ||
        fieldProposals.some((fp) => fp.isProtectedNotation),
      humanTargetStatus: 'awaiting-review',
      canonicalApplicationStatus: 'staged',
      ...(rec ? { sourceRecommendation: rec } : {}),
    });
  }

  return evaluations;
}
