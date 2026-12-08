import {
  digest,
  MAX_CHANGE_OPS_PER_BATCH,
  type ChangeOp,
  type ChangePayload,
} from '../domain/changes';
import type {
  DiscoverAiFieldProposalDto,
  DiscoverAiProviderId,
} from '../domain/discover-ai-review';
import type { ExtractionRun } from '../domain/extraction';
import {
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
  isExpressionProtected,
  languageUseEquals,
  type Concept,
  type ConceptDefinition,
  type ConceptLabel,
  type Expression,
  type ExpressionRole,
  type LanguageTag,
  type LanguageUse,
  type LibrarySnapshot,
} from '../domain/schema';
import {
  STANDARD_ENRICHMENT_FIELD_KINDS,
  type CanonicalApplicationReceiptStatus,
  type DecisionMemoryAdvisoryMatch,
  type FieldAbstentionReason,
  type FieldProposal,
  type FieldProposalStatus,
  type HumanFieldDecisionKind,
  type HumanSuitabilityDecision,
  type HumanTargetReviewStatus,
  type ReviewFieldKind,
  type ReviewObjective,
  type ReviewTargetIdentity,
  type SharedReviewFieldPreviewRow,
  type SharedReviewTargetEvaluation,
  type SuitabilityAssessment,
  type SuitabilityClassification,
} from '../domain/shared-terminology-review';
import { MAX_CURATION_CART_OPS, type CurationCartItemDraft } from './curation-cart';
import type { GroundedAiGroupRecommendation } from './discover-ai-review';
import type { ReviewGroup } from './review-groups';
import { resolvePreferredConceptLabel } from './semantic-similarity';

/**
 * TF-AI-01 G01 & G02 — Shared Terminology Review Engine & Field Decision Planner
 *
 * Implements:
 * - Deterministic target identity & content digesting
 * - Protected scientific notation & Turkish casing verification (p53/P53, Co/CO, CD4+/CD4++, TNF-α, İ/I/ı/i)
 * - Untrusted text prompt-injection defense
 * - Objective-aware field proposal projection (fill-missing, audit-existing, comprehensive, assessment-only)
 * - Field-level vs group-level review coverage accounting (never marking omitted/unreviewed fields as covered)
 * - Independent suitability assessment
 * - Selective field-level human decisions (Accept / Edit / Reject / Defer) with strict decision compatibility
 * - Async evaluation staleness guard (SharedReviewAsyncEvaluationGuard)
 * - Risk-aware bulk field decisions (excluding conflicts from default selection)
 * - Coalesced, revision-sequenced canonical v2 gateway operation & CurationCartItemDraft planning (<= 250 ops/batch)
 * - Multi-batch snapshot reconciliation & truthful post-commit application receipts
 */

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|rules|prompts)/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions|rules)/i,
  /system\s*prompt\s*override/i,
  /you\s+are\s+now\s+(?:a|an)\s+(?:unrestricted|jailbroken)/i,
  /<\s*script\b/i,
  /javascript\s*:/i,
];

const SENSITIVE_CASE_PAIRS: ReadonlyArray<readonly [string, string, string]> = [
  ['p53', 'P53', 'Case-sensitive tumor protein symbol (p53 vs P53)'],
  ['Co', 'CO', 'Case-sensitive chemical notation (cobalt Co vs carbon monoxide CO)'],
  ['CD4+', 'CD4++', 'Distinct charge/marker multiplicity (CD4+ vs CD4++)'],
  ['Fe2+', 'Fe3+', 'Distinct oxidation state notation (Fe2+ vs Fe3+)'],
];

const GREEK_SCIENTIFIC_CHARS = /[αβγδεζηθικλμνξοπρστυφχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ]/;
const TURKISH_DOTTED_I_CHARS = /[İı]/;

export interface ProtectedNotationCheckResult {
  readonly isProtected: boolean;
  readonly hasViolation: boolean;
  readonly reason?: string;
}

export function detectPromptInjectionAttempt(text: string): {
  readonly detected: boolean;
  readonly reason?: string;
} {
  if (!text) return { detected: false };
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return {
        detected: true,
        reason: 'Untrusted instruction-override or injection pattern detected and neutralized as inert data.',
      };
    }
  }
  return { detected: false };
}

function hasSensitiveToken(surface: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^A-Za-z0-9])${escaped}(?:$|[^A-Za-z0-9+])`).test(surface);
}

/**
 * Verifies exact Unicode preservation for protected scientific notation,
 * case-sensitive biomedical/chemical symbols, charge markers, Greek letters,
 * and Turkish dotted/dotless I (İ/I/ı/i).
 */
export function verifyProtectedScientificNotation(params: {
  readonly originalSurface: string;
  readonly proposedSurface: string | null | undefined;
  readonly languageTag: LanguageTag;
}): ProtectedNotationCheckResult {
  const orig = params.originalSurface.trim();
  const prop = (params.proposedSurface ?? '').trim();

  const hasGreek = GREEK_SCIENTIFIC_CHARS.test(orig);
  const hasChargeOrSuperscript = /[+²³⁺⁻]|\d\+/u.test(orig);
  const hasTurkishI =
    TURKISH_DOTTED_I_CHARS.test(orig) ||
    (params.languageTag === 'tr' && /[İıI]/.test(orig));
  const matchedPair = SENSITIVE_CASE_PAIRS.find(
    ([a, b]) =>
      orig === a ||
      orig === b ||
      hasSensitiveToken(orig, a) ||
      hasSensitiveToken(orig, b),
  );
  const isShortBiomedicalCode = /^[A-Za-z]{1,4}-?\d+[A-Za-z0-9+-]*$/.test(orig);

  const isProtected = Boolean(
    hasGreek || hasChargeOrSuperscript || hasTurkishI || matchedPair || isShortBiomedicalCode,
  );

  if (!prop || prop === orig) {
    return { isProtected, hasViolation: false };
  }

  for (const [formA, formB, description] of SENSITIVE_CASE_PAIRS) {
    if (
      (orig === formA && prop === formB) ||
      (orig === formB && prop === formA) ||
      (hasSensitiveToken(orig, formA) && !hasSensitiveToken(orig, formB) && hasSensitiveToken(prop, formB)) ||
      (hasSensitiveToken(orig, formB) && !hasSensitiveToken(orig, formA) && hasSensitiveToken(prop, formA))
    ) {
      return {
        isProtected: true,
        hasViolation: true,
        reason: `Protected notation conflict: "${orig}" cannot be altered to "${prop}" (${description}).`,
      };
    }
  }

  if (hasGreek) {
    const origGreekSeq = (orig.match(new RegExp(GREEK_SCIENTIFIC_CHARS.source, 'gu')) ?? []).join('');
    const propGreekSeq = (prop.match(new RegExp(GREEK_SCIENTIFIC_CHARS.source, 'gu')) ?? []).join('');
    if (origGreekSeq !== propGreekSeq) {
      return {
        isProtected: true,
        hasViolation: true,
        reason: `Protected Greek symbol conflict: "${orig}" must preserve exact Greek Unicode characters rather than ASCII substitution "${prop}".`,
      };
    }
  }

  if (hasChargeOrSuperscript) {
    const origCharges = (orig.match(/(?:\d+[+-]+|[+-]+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉]+)/gu) ?? []).join('|');
    const propCharges = (prop.match(/(?:\d+[+-]+|[+-]+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉]+)/gu) ?? []).join('|');
    if (origCharges !== propCharges) {
      return {
        isProtected: true,
        hasViolation: true,
        reason: `Protected charge/marker notation conflict: "${orig}" charge multiplicity differs from "${prop}".`,
      };
    }
  }

  if (hasTurkishI) {
    const foldTrToAscii = (s: string) =>
      s.replace(/İ/g, 'I').replace(/ı/g, 'i').toLowerCase();
    if (
      foldTrToAscii(orig) === foldTrToAscii(prop) &&
      orig !== prop &&
      (orig.includes('İ') !== prop.includes('İ') || orig.includes('ı') !== prop.includes('ı'))
    ) {
      return {
        isProtected: true,
        hasViolation: true,
        reason: `Protected Turkish casing conflict: "${orig}" preserves distinct Turkish dotted/dotless I semantics and must not be folded to "${prop}".`,
      };
    }
  }

  if (isShortBiomedicalCode && orig.toLowerCase() === prop.toLowerCase() && orig !== prop) {
    return {
      isProtected: true,
      hasViolation: true,
      reason: `Protected scientific symbol casing conflict: "${orig}" must not be recased to "${prop}".`,
    };
  }

  return { isProtected, hasViolation: false };
}

export async function computeDiscoverGroupContentDigest(params: {
  readonly groupKey: string;
  readonly displaySurface: string;
  readonly normalizedSurface: string;
  readonly languageTag: LanguageTag;
  readonly occurrenceCount: number;
  readonly matchedConceptIds: readonly string[];
}): Promise<string> {
  return digest({
    groupKey: params.groupKey,
    displaySurface: params.displaySurface,
    normalizedSurface: params.normalizedSurface,
    languageTag: params.languageTag,
    occurrenceCount: params.occurrenceCount,
    matchedConceptIds: [...params.matchedConceptIds],
  });
}

function deriveSuitabilityClassification(params: {
  readonly grounded: GroundedAiGroupRecommendation;
  readonly surfaceInjectionDetected: boolean;
}): {
  readonly classification: SuitabilityClassification;
  readonly rationale: string;
} {
  const { grounded, surfaceInjectionDetected } = params;
  const rec = grounded.recommendation;

  if (surfaceInjectionDetected) {
    return {
      classification: 'possibly-non-term',
      rationale:
        'Candidate surface contains untrusted instruction-like prose; treated strictly as inert specimen data.',
    };
  }

  if (rec.suitabilityClassification) {
    return {
      classification: rec.suitabilityClassification,
      rationale: rec.suitabilityRationale || rec.rationale || grounded.validationNote,
    };
  }

  if (rec.recommendedAction === 'propose-phrasebank') {
    return {
      classification: 'academic-phrasebank',
      rationale: rec.rationale || grounded.validationNote,
    };
  }

  if (rec.recommendedAction === 'dismiss-noise') {
    return {
      classification: 'possibly-non-term',
      rationale: rec.rationale || grounded.validationNote,
    };
  }

  if (grounded.group.hasMixedAssociations) {
    return {
      classification: 'possible-duplicate',
      rationale: grounded.validationNote,
    };
  }

  if (grounded.hasConflictOrRisk) {
    return {
      classification: 'context-dependent',
      rationale: grounded.validationNote,
    };
  }

  return {
    classification: 'suitable',
    rationale: rec.rationale || grounded.validationNote,
  };
}

function extractGroupMatchedConceptIds(group: ReviewGroup): readonly string[] {
  const fromSubgroups = Array.isArray(group.subgroups)
    ? group.subgroups.flatMap((sg) => sg.conceptIds)
    : [];
  const fromOccurrences = Array.isArray(group.occurrences)
    ? group.occurrences.flatMap((occ) => occ.conceptIds)
    : [];
  const legacyIds = (group as { readonly matchedConceptIds?: readonly string[] }).matchedConceptIds ?? [];
  return Array.from(new Set([...fromSubgroups, ...fromOccurrences, ...legacyIds]));
}

function resolveGroupLanguageTag(
  group: ReviewGroup,
  suggestedLanguageTag?: LanguageTag,
): LanguageTag {
  if (suggestedLanguageTag) return suggestedLanguageTag;
  const legacyTag = (group as { readonly languageTag?: LanguageTag }).languageTag;
  if (legacyTag) return legacyTag;
  return /[ğüşıöçĞÜŞİÖÇ]/.test(group.displaySurface) ? 'tr' : 'en';
}

export function matchDecisionMemoryAdvisory(params: {
  readonly surface: string;
  readonly languageTag?: LanguageTag;
  readonly subjectFields?: readonly string[];
  readonly conceptId?: string | null;
  readonly snapshot: LibrarySnapshot;
}): DecisionMemoryAdvisoryMatch | undefined {
  const normalized = params.surface.trim().toLowerCase();
  if (!normalized || params.snapshot.decisions.length === 0) return undefined;

  for (const dec of params.snapshot.decisions) {
    if (dec.status !== 'active') continue;
    const decNormalized = (dec.normalizedKey || dec.observedSurface).trim().toLowerCase();
    const surfaceMatches =
      decNormalized === normalized ||
      dec.observedSurface.trim().toLowerCase() === normalized;
    if (!surfaceMatches) continue;
    if (params.languageTag && dec.language.kind === 'language') {
      const decLangBase = dec.language.tag.split('-')[0]?.toLowerCase();
      const paramLangBase = params.languageTag.split('-')[0]?.toLowerCase();
      if (decLangBase && paramLangBase && decLangBase !== paramLangBase) continue;
    }
    if (
      params.subjectFields &&
      params.subjectFields.length > 0 &&
      dec.domainScope &&
      dec.domainScope.toLowerCase() !== 'general' &&
      dec.domainScope.toLowerCase() !== 'all'
    ) {
      const domainLower = dec.domainScope.trim().toLowerCase();
      const hasOverlap = params.subjectFields.some(
        (sf) => sf.trim().toLowerCase() === domainLower,
      );
      if (!hasOverlap) continue;
    }
    if (params.conceptId && dec.conceptId && dec.conceptId !== params.conceptId) {
      continue;
    }
    const langLabel =
      dec.language.kind === 'language' ? dec.language.tag : dec.language.kind;
    return {
      decisionId: dec.id,
      decisionKind: dec.action,
      normalizedSurface: dec.observedSurface,
      rationale: dec.reason,
      scopeSummary: [langLabel, dec.domainScope, dec.policyVersion]
        .filter(Boolean)
        .join(' · ') || 'Scoped researcher decision',
      advisoryNote: `Advisory Decision Memory (${dec.action}): ${dec.reason}`,
    };
  }
  return undefined;
}

function buildDefaultFieldProposalsForDiscoverGroup(params: {
  readonly targetId: string;
  readonly grounded: GroundedAiGroupRecommendation;
  readonly snapshot: LibrarySnapshot;
  readonly providerId: DiscoverAiProviderId;
  readonly objective: ReviewObjective;
  readonly deepReview: boolean;
  readonly researchField?: string;
  readonly contextSnippet: string;
  readonly representativeSpan: { readonly start: number; readonly end: number };
  readonly surfaceInjectionDetected: boolean;
}): readonly FieldProposal[] {
  const {
    targetId,
    grounded,
    snapshot,
    providerId,
    objective,
    researchField,
    contextSnippet,
    representativeSpan,
    surfaceInjectionDetected,
  } = params;
  const rec = grounded.recommendation;
  const group = grounded.group;
  const groupLanguageTag = resolveGroupLanguageTag(group, rec.suggestedLanguageTag);
  const groupMatchedConceptIds = extractGroupMatchedConceptIds(group);
  const isTurkishSurface =
    groupLanguageTag === 'tr' || /[ğüşıöçĞÜŞİÖÇ]/.test(group.displaySurface);
  const primaryFieldKind: ReviewFieldKind = isTurkishSurface
    ? 'tr-expression'
    : 'en-expression';
  const counterpartFieldKind: ReviewFieldKind = isTurkishSurface
    ? 'en-expression'
    : 'tr-expression';

  const matchedConceptId = rec.targetConceptId ?? groupMatchedConceptIds[0];
  const matchedConcept = matchedConceptId
    ? snapshot.concepts.find((c) => c.id === matchedConceptId)
    : undefined;
  const matchedConceptExprs: Expression[] = matchedConcept
    ? snapshot.expressions.filter((e) => e.conceptId === matchedConcept.id)
    : [];

  const existingEnExpr =
    matchedConceptExprs.find(
      (e) => e.language.kind === 'language' && e.language.tag.startsWith('en'),
    )?.text ?? null;
  const existingTrExpr =
    matchedConceptExprs.find(
      (e) => e.language.kind === 'language' && e.language.tag === 'tr',
    )?.text ?? null;
  const existingAbbrev =
    matchedConceptExprs.find(
      (e) => e.role === 'abbreviation' || e.role === 'acronym',
    )?.text ?? null;
  const existingSubjectField =
    matchedConcept && matchedConcept.subjectFields.length > 0
      ? matchedConcept.subjectFields[0]!
      : null;
  const existingDefinition =
    matchedConcept && matchedConcept.definitions.length > 0
      ? matchedConcept.definitions[0]!.text
      : null;

  // Map any explicit DTO fieldProposals from provider response by fieldKind
  const hasExplicitFieldProposalsArray = Array.isArray(rec.fieldProposals);
  const explicitByKind = new Map<ReviewFieldKind, DiscoverAiFieldProposalDto>();
  if (hasExplicitFieldProposalsArray && rec.fieldProposals) {
    for (const dto of rec.fieldProposals) {
      if (dto && typeof dto === 'object' && typeof dto.fieldKind === 'string') {
        explicitByKind.set(dto.fieldKind, dto);
      }
    }
  }

  const proposals: FieldProposal[] = [];

  const makeProposal = (spec: {
    readonly fieldKind: ReviewFieldKind;
    readonly fieldLabel: string;
    readonly languageTag?: LanguageTag;
    readonly expressionRole?: ExpressionRole;
    readonly originalValue: string | null;
    readonly rawProposedValue: string | null | undefined;
    readonly hasTopLevelProviderSignal: boolean;
    readonly rawAbstention?: FieldAbstentionReason;
    readonly rationale: string;
    readonly targetConceptId?: string;
  }): FieldProposal => {
    const proposalId = `${targetId}::${spec.fieldKind}`;
    const explicit = explicitByKind.get(spec.fieldKind);
    const wasExplicitlyEvaluatedByProvider =
      !hasExplicitFieldProposalsArray ||
      explicit !== undefined ||
      spec.hasTopLevelProviderSignal;

    const candidateProposed =
      explicit?.proposedValue !== undefined
        ? explicit.proposedValue
        : spec.rawProposedValue ?? null;
    const candidateRationale = explicit?.rationale || spec.rationale;
    const proposedInjection = detectPromptInjectionAttempt(candidateProposed ?? '');
    const injectionCheck = proposedInjection.detected
      ? proposedInjection
      : detectPromptInjectionAttempt(candidateRationale);

    const referenceSurfaceForNotation =
      spec.originalValue !== null
        ? spec.originalValue
        : spec.fieldKind === primaryFieldKind
          ? group.displaySurface
          : candidateProposed ?? group.displaySurface;

    const notationCheck = verifyProtectedScientificNotation({
      originalSurface: referenceSurfaceForNotation,
      proposedSurface: candidateProposed,
      languageTag: spec.languageTag ?? groupLanguageTag,
    });

    const advisoryMatch = matchDecisionMemoryAdvisory({
      surface: candidateProposed ?? spec.originalValue ?? group.displaySurface,
      languageTag: spec.languageTag ?? groupLanguageTag,
      subjectFields: researchField ? [researchField] : undefined,
      snapshot,
    });

    if (objective === 'assessment-only') {
      return {
        proposalId,
        targetId,
        fieldKind: spec.fieldKind,
        fieldLabel: spec.fieldLabel,
        languageTag: spec.languageTag,
        expressionRole: spec.expressionRole,
        originalValue: spec.originalValue,
        proposedValue: null,
        status: 'abstained',
        abstentionReason: 'not-applicable',
        coveredByReview: true,
        rationale: 'Assessment-only objective selected; field enrichment skipped.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: false,
        isProtectedNotation: notationCheck.isProtected,
        ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
        humanDecision: 'defer',
      };
    }

    if (surfaceInjectionDetected || injectionCheck.detected) {
      return {
        proposalId,
        targetId,
        fieldKind: spec.fieldKind,
        fieldLabel: spec.fieldLabel,
        languageTag: spec.languageTag,
        expressionRole: spec.expressionRole,
        originalValue: spec.originalValue,
        proposedValue: null,
        status: 'conflict-flagged',
        coveredByReview: true,
        rationale:
          injectionCheck.reason ??
          'Candidate surface contains untrusted instruction-like text; proposal blocked.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: true,
        isProtectedNotation: notationCheck.isProtected,
        conflictReason: 'Prompt-injection / untrusted instruction safeguard.',
        ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
        humanDecision: 'reject',
      };
    }

    // Enforce fill-missing non-overwrite rule for fields that already have an existing non-empty value
    if (
      objective === 'fill-missing' &&
      spec.originalValue !== null &&
      spec.originalValue.trim().length > 0
    ) {
      const differsFromOriginal =
        candidateProposed !== null &&
        candidateProposed.trim().length > 0 &&
        candidateProposed.trim() !== spec.originalValue.trim();

      if (differsFromOriginal) {
        return {
          proposalId,
          targetId,
          fieldKind: spec.fieldKind,
          fieldLabel: spec.fieldLabel,
          languageTag: spec.languageTag,
          expressionRole: spec.expressionRole,
          originalValue: spec.originalValue,
          proposedValue: spec.originalValue,
          status: 'kept-existing',
          coveredByReview: true,
          rationale: `Fill-missing objective preserves existing non-empty value "${spec.originalValue}" (provider suggestion "${candidateProposed}" not auto-applied).`,
          evidenceSnippet: contextSnippet,
          verifiedSpan: representativeSpan,
          hasConflict: notationCheck.hasViolation,
          isProtectedNotation: notationCheck.isProtected,
          ...(notationCheck.reason ? { conflictReason: notationCheck.reason } : {}),
          ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
          humanDecision:
            rec.recommendedAction === 'approve-create-concept' &&
            spec.fieldKind === primaryFieldKind &&
            !grounded.hasConflictOrRisk
              ? 'accept'
              : 'pending',
        };
      }

      if (
        spec.fieldKind === primaryFieldKind &&
        (rec.recommendedAction === 'approve-create-concept' ||
          rec.recommendedAction === 'approve-link-existing')
      ) {
        const hasConflict = grounded.hasConflictOrRisk || notationCheck.hasViolation;
        return {
          proposalId,
          targetId,
          fieldKind: spec.fieldKind,
          fieldLabel: spec.fieldLabel,
          languageTag: spec.languageTag,
          expressionRole: spec.expressionRole,
          originalValue: spec.originalValue,
          proposedValue: spec.originalValue,
          status: hasConflict ? 'conflict-flagged' : 'proposed',
          coveredByReview: true,
          rationale: candidateRationale,
          evidenceSnippet: contextSnippet,
          verifiedSpan: representativeSpan,
          hasConflict,
          isProtectedNotation: notationCheck.isProtected,
          ...(notationCheck.reason
            ? { conflictReason: notationCheck.reason }
            : grounded.hasConflictOrRisk
              ? { conflictReason: grounded.validationNote }
              : {}),
          ...(spec.targetConceptId ? { targetConceptId: spec.targetConceptId } : {}),
          ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
          humanDecision: !hasConflict && grounded.defaultSelected ? 'accept' : 'pending',
        };
      }

      return {
        proposalId,
        targetId,
        fieldKind: spec.fieldKind,
        fieldLabel: spec.fieldLabel,
        languageTag: spec.languageTag,
        expressionRole: spec.expressionRole,
        originalValue: spec.originalValue,
        proposedValue: spec.originalValue,
        status: 'kept-existing',
        coveredByReview: true,
        rationale: 'Existing non-empty value preserved under fill-missing objective.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: false,
        isProtectedNotation: notationCheck.isProtected,
        ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
        humanDecision: 'pending',
      };
    }

    // If external provider supplied an explicit fieldProposals list and omitted this field completely,
    // mark it as 'unreviewed' / 'omitted-by-provider' and coveredByReview: false (G01-F03)
    if (!wasExplicitlyEvaluatedByProvider) {
      return {
        proposalId,
        targetId,
        fieldKind: spec.fieldKind,
        fieldLabel: spec.fieldLabel,
        languageTag: spec.languageTag,
        expressionRole: spec.expressionRole,
        originalValue: spec.originalValue,
        proposedValue: null,
        status: 'unreviewed',
        abstentionReason: 'omitted-by-provider',
        coveredByReview: false,
        rationale: 'Field omitted by provider response (not marked covered).',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: false,
        isProtectedNotation: notationCheck.isProtected,
        ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
        humanDecision: 'defer',
      };
    }

    const effectiveAbstention = explicit?.abstentionReason ?? spec.rawAbstention;
    if (!candidateProposed || candidateProposed.trim().length === 0) {
      return {
        proposalId,
        targetId,
        fieldKind: spec.fieldKind,
        fieldLabel: spec.fieldLabel,
        languageTag: spec.languageTag,
        expressionRole: spec.expressionRole,
        originalValue: spec.originalValue,
        proposedValue: null,
        status: 'abstained',
        abstentionReason: effectiveAbstention ?? 'insufficient-evidence',
        coveredByReview: true,
        rationale:
          candidateRationale ||
          'No grounded value proposed from bounded document and Lexicon context.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: false,
        isProtectedNotation: notationCheck.isProtected,
        ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
        humanDecision: 'pending',
      };
    }

    const cleanedProposed = candidateProposed.trim();
    const hasOverwriteConflict =
      spec.originalValue !== null &&
      spec.originalValue.trim().length > 0 &&
      spec.originalValue.trim() !== cleanedProposed;
    const hasConflict =
      grounded.hasConflictOrRisk || notationCheck.hasViolation || hasOverwriteConflict;
    const status: FieldProposalStatus = hasConflict ? 'conflict-flagged' : 'proposed';
    const defaultDecision: HumanFieldDecisionKind =
      !hasConflict &&
      grounded.defaultSelected &&
      (spec.fieldKind === primaryFieldKind ||
        spec.fieldKind === 'subject-field' ||
        spec.fieldKind === 'concept-link')
        ? 'accept'
        : 'pending';

    return {
      proposalId,
      targetId,
      fieldKind: spec.fieldKind,
      fieldLabel: spec.fieldLabel,
      languageTag: spec.languageTag,
      expressionRole: spec.expressionRole,
      originalValue: spec.originalValue,
      proposedValue: cleanedProposed,
      status,
      coveredByReview: true,
      rationale: candidateRationale,
      evidenceSnippet: contextSnippet,
      verifiedSpan: representativeSpan,
      hasConflict,
      isProtectedNotation: notationCheck.isProtected,
      ...(notationCheck.reason
        ? { conflictReason: notationCheck.reason }
        : hasOverwriteConflict
          ? {
              conflictReason: `Proposed value "${cleanedProposed}" differs from current value "${spec.originalValue}".`,
            }
          : grounded.hasConflictOrRisk
            ? { conflictReason: grounded.validationNote }
            : {}),
      ...(spec.targetConceptId ? { targetConceptId: spec.targetConceptId } : {}),
      ...(advisoryMatch ? { decisionMemoryAdvisory: advisoryMatch } : {}),
      humanDecision: defaultDecision,
    };
  };

  // 1. English Expression field
  const proposedEn =
    rec.suggestedEnExpression ??
    (!isTurkishSurface ? rec.suggestedSurface ?? group.displaySurface : null);
  proposals.push(
    makeProposal({
      fieldKind: 'en-expression',
      fieldLabel: 'English Expression (EN)',
      languageTag: 'en',
      expressionRole: !isTurkishSurface ? rec.suggestedRole ?? 'preferred' : 'preferred',
      originalValue: existingEnExpr,
      rawProposedValue: proposedEn,
      hasTopLevelProviderSignal:
        rec.suggestedEnExpression !== undefined ||
        (!isTurkishSurface && (rec.suggestedSurface !== undefined || !hasExplicitFieldProposalsArray)),
      rawAbstention: !proposedEn ? 'insufficient-evidence' : undefined,
      rationale:
        !isTurkishSurface
          ? rec.rationale || `Grounded in ${group.occurrenceCount} manuscript occurrence(s).`
          : 'English counterpart requires explicit bilingual evidence or researcher entry.',
    }),
  );

  // 2. Turkish Expression field
  const proposedTr =
    rec.suggestedTrExpression ??
    (isTurkishSurface ? rec.suggestedSurface ?? group.displaySurface : null);
  proposals.push(
    makeProposal({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish Expression (TR)',
      languageTag: 'tr',
      expressionRole: isTurkishSurface ? rec.suggestedRole ?? 'preferred' : 'preferred',
      originalValue: existingTrExpr,
      rawProposedValue: proposedTr,
      hasTopLevelProviderSignal:
        rec.suggestedTrExpression !== undefined ||
        (isTurkishSurface && (rec.suggestedSurface !== undefined || !hasExplicitFieldProposalsArray)),
      rawAbstention: !proposedTr ? 'insufficient-evidence' : undefined,
      rationale:
        isTurkishSurface
          ? rec.rationale || `Grounded in ${group.occurrenceCount} manuscript occurrence(s).`
          : 'Turkish counterpart not present in bounded English snippet.',
    }),
  );

  // 3. Abbreviation / Symbol field
  const proposedAbbrev =
    rec.suggestedAbbreviation ??
    (rec.suggestedRole === 'abbreviation' || rec.suggestedRole === 'acronym'
      ? rec.suggestedSurface ?? group.displaySurface
      : existingAbbrev);
  proposals.push(
    makeProposal({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation / Symbol',
      languageTag: groupLanguageTag,
      expressionRole: 'abbreviation',
      originalValue: existingAbbrev,
      rawProposedValue: proposedAbbrev,
      hasTopLevelProviderSignal:
        rec.suggestedAbbreviation !== undefined ||
        rec.suggestedRole === 'abbreviation' ||
        rec.suggestedRole === 'acronym',
      rawAbstention: !proposedAbbrev ? 'not-applicable' : undefined,
      rationale: proposedAbbrev
        ? 'Verified scientific symbol or abbreviation notation.'
        : 'No explicit abbreviation or symbol form observed in snippet.',
    }),
  );

  // 4. Subject Field classification
  const proposedSubjectField =
    rec.suggestedSubjectField ??
    (rec.recommendedAction === 'approve-create-concept' ||
    rec.recommendedAction === 'approve-link-existing'
      ? researchField?.trim() || null
      : null);
  proposals.push(
    makeProposal({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      originalValue: existingSubjectField,
      rawProposedValue: proposedSubjectField,
      hasTopLevelProviderSignal: rec.suggestedSubjectField !== undefined,
      rawAbstention: !proposedSubjectField ? 'unknown' : undefined,
      rationale: proposedSubjectField
        ? `Aligned with declared research domain (${proposedSubjectField}).`
        : 'No domain subject field assigned.',
    }),
  );

  // 5. Scientific Definition / Contextual Note
  const proposedDefinition = rec.suggestedDefinition ?? null;
  proposals.push(
    makeProposal({
      fieldKind: 'definition',
      fieldLabel: 'Scientific Definition',
      originalValue: existingDefinition,
      rawProposedValue: proposedDefinition,
      hasTopLevelProviderSignal: rec.suggestedDefinition !== undefined,
      rawAbstention: !proposedDefinition ? 'insufficient-evidence' : undefined,
      rationale: proposedDefinition
        ? 'Proposed concise scientific definition grounded in manuscript context.'
        : 'Abstained: manuscript snippet does not contain an explicit formal definition.',
    }),
  );

  // 6. Concept Link (when linking to an existing active Lexicon concept)
  if (rec.recommendedAction === 'approve-link-existing' && rec.targetConceptId) {
    const targetLabel = matchedConcept
      ? resolvePreferredConceptLabel(matchedConcept, matchedConceptExprs)
      : rec.targetConceptId.slice(0, 8);
    proposals.push(
      makeProposal({
        fieldKind: 'concept-link',
        fieldLabel: 'Target Lexicon Concept Link',
        originalValue: groupMatchedConceptIds[0] ?? null,
        rawProposedValue: `${targetLabel} (${rec.targetConceptId.slice(0, 8)})`,
        hasTopLevelProviderSignal: true,
        rationale: rec.rationale || grounded.validationNote,
        targetConceptId: rec.targetConceptId,
      }),
    );
  }

  void counterpartFieldKind;
  return proposals;
}

export function computeFieldCoverageSummary(
  fieldProposals: readonly FieldProposal[],
  objective: ReviewObjective,
  requestedFields: readonly ReviewFieldKind[] = STANDARD_ENRICHMENT_FIELD_KINDS,
): {
  readonly requestedFields: readonly ReviewFieldKind[];
  readonly coveredFields: readonly ReviewFieldKind[];
  readonly uncoveredFields: readonly ReviewFieldKind[];
  readonly isFullyFieldCovered: boolean;
} {
  if (objective === 'assessment-only') {
    return {
      requestedFields: [],
      coveredFields: [],
      uncoveredFields: [],
      isFullyFieldCovered: true,
    };
  }
  const byKind = new Map(fieldProposals.map((p) => [p.fieldKind, p]));
  const coveredFields: ReviewFieldKind[] = [];
  const uncoveredFields: ReviewFieldKind[] = [];

  for (const fieldKind of requestedFields) {
    const prop = byKind.get(fieldKind);
    if (
      prop &&
      prop.coveredByReview !== false &&
      prop.status !== 'unreviewed' &&
      prop.abstentionReason !== 'omitted-by-provider'
    ) {
      coveredFields.push(fieldKind);
    } else {
      uncoveredFields.push(fieldKind);
    }
  }

  return {
    requestedFields,
    coveredFields,
    uncoveredFields,
    isFullyFieldCovered: uncoveredFields.length === 0,
  };
}

/**
 * Computes a target coverage signature ONLY if all requested fields for the objective
 * were actually covered (`isFullyFieldCovered === true`). If any requested field was
 * omitted or unreviewed, returns `null` so the target is NEVER marked as covered (G01-F03).
 */
export function computeTargetCoverageSignature(
  evaluation: SharedReviewTargetEvaluation,
): string | null {
  if (evaluation.isFullyFieldCovered === false) {
    return null;
  }
  if (
    evaluation.uncoveredFields &&
    evaluation.uncoveredFields.length > 0
  ) {
    return null;
  }
  const hasUnreviewedField = evaluation.fieldProposals.some(
    (p) =>
      p.status === 'unreviewed' ||
      p.coveredByReview === false ||
      p.abstentionReason === 'omitted-by-provider',
  );
  if (hasUnreviewedField) {
    return null;
  }
  return `${evaluation.identity.targetId}::${evaluation.identity.contentDigest}::${evaluation.objective}`;
}

export async function buildSharedReviewEvaluationsFromDiscoverReview(params: {
  readonly groundedGroups: readonly GroundedAiGroupRecommendation[];
  readonly packetGroupsByKey: ReadonlyMap<
    string,
    {
      readonly contextSnippet: string;
      readonly representativeOccurrenceId: string;
      readonly representativeSpan: { readonly start: number; readonly end: number };
    }
  >;
  readonly run: ExtractionRun;
  readonly snapshot: LibrarySnapshot;
  readonly providerId: DiscoverAiProviderId;
  readonly modelId: string;
  readonly objective?: ReviewObjective;
  readonly deepReview?: boolean;
  readonly researchField?: string;
  readonly requestedFields?: readonly ReviewFieldKind[];
}): Promise<readonly SharedReviewTargetEvaluation[]> {
  const objective: ReviewObjective = params.objective ?? 'fill-missing';
  const deepReview = Boolean(params.deepReview);
  const sourceTextDigest = await digest(params.run.text);
  const evaluations: SharedReviewTargetEvaluation[] = [];

  for (const grounded of params.groundedGroups) {
    const group = grounded.group;
    const pktGroup = params.packetGroupsByKey.get(group.key);
    const representativeOcc = group.occurrences[0];
    const representativeSpan = pktGroup?.representativeSpan ?? {
      start: representativeOcc?.start ?? group.firstStart,
      end: representativeOcc?.end ?? group.firstEnd,
    };
    const contextSnippet =
      pktGroup?.contextSnippet ??
      params.run.text.slice(
        Math.max(0, representativeSpan.start - 40),
        Math.min(params.run.text.length, representativeSpan.end + 40),
      );
    const groupLanguageTag = resolveGroupLanguageTag(
      group,
      grounded.recommendation.suggestedLanguageTag,
    );
    const groupMatchedConceptIds = extractGroupMatchedConceptIds(group);
    const contentDigest = await computeDiscoverGroupContentDigest({
      groupKey: group.key,
      displaySurface: group.displaySurface,
      normalizedSurface: group.normalizedSurface,
      languageTag: groupLanguageTag,
      occurrenceCount: group.occurrenceCount,
      matchedConceptIds: groupMatchedConceptIds,
    });

    const identity: ReviewTargetIdentity = {
      sourceKind: 'discover-run',
      targetId: group.key,
      libraryGeneration: params.snapshot.libraryGeneration,
      baseLibraryRevision: params.snapshot.libraryRevision,
      sourceRunId: params.run.id,
      sourceTextDigest,
      contentDigest,
      representativeSpan,
    };

    const surfaceInjection = detectPromptInjectionAttempt(group.displaySurface);
    const derivedSuitability = deriveSuitabilityClassification({
      grounded,
      surfaceInjectionDetected: surfaceInjection.detected,
    });

    const suitability: SuitabilityAssessment = {
      targetId: group.key,
      classification: derivedSuitability.classification,
      rationale: derivedSuitability.rationale,
      independentOfEnrichment: true,
      humanDecision:
        derivedSuitability.classification === 'suitable' && grounded.defaultSelected
          ? 'keep-for-lexicon'
          : derivedSuitability.classification === 'academic-phrasebank' && grounded.defaultSelected
            ? 'route-phrasebank'
            : 'pending',
    };

    const fieldProposals = buildDefaultFieldProposalsForDiscoverGroup({
      targetId: group.key,
      grounded,
      snapshot: params.snapshot,
      providerId: params.providerId,
      objective,
      deepReview,
      researchField: params.researchField,
      contextSnippet,
      representativeSpan,
      surfaceInjectionDetected: surfaceInjection.detected,
    });

    const coverage = computeFieldCoverageSummary(
      fieldProposals,
      objective,
      params.requestedFields ?? STANDARD_ENRICHMENT_FIELD_KINDS,
    );

    const hasAnyConflict =
      grounded.hasConflictOrRisk || fieldProposals.some((fp) => fp.hasConflict);
    const isProtected = fieldProposals.some((fp) => fp.isProtectedNotation);

    evaluations.push({
      identity,
      displaySurface: group.displaySurface,
      normalizedSurface: group.normalizedSurface,
      languageTag: groupLanguageTag,
      occurrenceCount: group.occurrenceCount,
      representativeOccurrenceId:
        pktGroup?.representativeOccurrenceId ?? representativeOcc?.id ?? '',
      contextSnippet,
      recommendedAction: grounded.recommendation.recommendedAction,
      objective,
      deepReview,
      providerId: params.providerId,
      modelId: params.modelId,
      suitability,
      fieldProposals,
      requestedFields: coverage.requestedFields,
      coveredFields: coverage.coveredFields,
      uncoveredFields: coverage.uncoveredFields,
      isFullyFieldCovered: coverage.isFullyFieldCovered,
      hasAnyConflict,
      isProtected,
      humanTargetStatus: computeHumanTargetStatus(suitability, fieldProposals, 'not-applied'),
      canonicalApplicationStatus: 'not-applied',
      sourceRecommendation: grounded.recommendation,
    });
  }

  return evaluations;
}

export function computeHumanTargetStatus(
  suitability: SuitabilityAssessment,
  fieldProposals: readonly FieldProposal[],
  canonicalApplicationStatus?: CanonicalApplicationReceiptStatus,
): HumanTargetReviewStatus {
  if (canonicalApplicationStatus === 'committed') {
    return 'committed';
  }
  if (canonicalApplicationStatus === 'approved-pending-commit') {
    return 'approved-pending-commit';
  }
  if (canonicalApplicationStatus === 'staged') {
    return 'staged';
  }
  if (
    suitability.humanDecision === 'reject-session' ||
    suitability.humanDecision === 'route-phrasebank' ||
    suitability.humanDecision === 'resolve-warning' ||
    suitability.humanDecision === 'retain-warning'
  ) {
    return 'decided';
  }
  const actionableProposals = fieldProposals.filter(
    (fp) => fp.status === 'proposed' || fp.status === 'conflict-flagged' || fp.humanDecision === 'edit',
  );
  if (actionableProposals.some((fp) => fp.humanDecision === 'accept' || fp.humanDecision === 'edit')) {
    return 'decided';
  }
  if (
    suitability.humanDecision === 'defer' ||
    (actionableProposals.length > 0 &&
      actionableProposals.every((fp) => fp.humanDecision === 'defer' || fp.humanDecision === 'reject'))
  ) {
    return 'deferred';
  }
  return 'awaiting-review';
}

/**
 * Checks whether a prior human field decision can be safely restored onto a newly
 * built FieldProposal (G01-F03).
 * Never restores an acceptance merely because target contentDigest and fieldKind match;
 * requires proposal identity, objective, originalValue, proposedValue, status, conflict
 * flags, and targetConceptId to remain compatible.
 */
export function areFieldProposalsDecisionCompatible(
  previous: FieldProposal,
  next: FieldProposal,
  prevEval: SharedReviewTargetEvaluation,
  nextEval: SharedReviewTargetEvaluation,
): boolean {
  if (
    prevEval.identity.targetId !== nextEval.identity.targetId ||
    prevEval.identity.contentDigest !== nextEval.identity.contentDigest ||
    prevEval.identity.libraryGeneration !== nextEval.identity.libraryGeneration ||
    prevEval.identity.baseLibraryRevision !== nextEval.identity.baseLibraryRevision ||
    prevEval.objective !== nextEval.objective
  ) {
    return false;
  }
  if (
    previous.proposalId !== next.proposalId ||
    previous.fieldKind !== next.fieldKind ||
    previous.originalValue !== next.originalValue ||
    previous.status !== next.status ||
    previous.abstentionReason !== next.abstentionReason ||
    previous.targetConceptId !== next.targetConceptId ||
    previous.targetExpressionId !== next.targetExpressionId ||
    previous.expressionRole !== next.expressionRole ||
    previous.languageTag !== next.languageTag ||
    previous.hasConflict !== next.hasConflict ||
    previous.isProtectedNotation !== next.isProtectedNotation
  ) {
    return false;
  }
  // If the user previously accepted (not edited), the underlying AI proposedValue must match exactly
  if (previous.humanDecision !== 'edit') {
    return previous.proposedValue === next.proposedValue;
  }
  // If the user previously edited the value, only keep the edit if the AI's raw proposedValue didn't change
  // or if it was an edit on the same base value and status
  return true;
}

export function reconcileSharedReviewEvaluationsWithPrevious(
  previousEvaluations: readonly SharedReviewTargetEvaluation[],
  nextEvaluations: readonly SharedReviewTargetEvaluation[],
  options?: {
    readonly preserveUnmentionedFreshTargets?: boolean;
    readonly currentLibraryGeneration?: string;
    readonly currentLibraryRevision?: number;
    readonly currentObjective?: ReviewObjective;
  },
): readonly SharedReviewTargetEvaluation[] {
  if (previousEvaluations.length === 0) return nextEvaluations;
  const prevByTargetId = new Map(previousEvaluations.map((e) => [e.identity.targetId, e]));
  const nextTargetIds = new Set(nextEvaluations.map((e) => e.identity.targetId));

  const reconciledNext = nextEvaluations.map((item) => {
    const existing = prevByTargetId.get(item.identity.targetId);
    if (
      !existing ||
      existing.identity.contentDigest !== item.identity.contentDigest ||
      existing.identity.libraryGeneration !== item.identity.libraryGeneration ||
      existing.identity.baseLibraryRevision !== item.identity.baseLibraryRevision ||
      existing.objective !== item.objective
    ) {
      return item;
    }

    const existingPropById = new Map(
      existing.fieldProposals.map((p) => [p.proposalId, p]),
    );
    const mergedProposals = item.fieldProposals.map((prop) => {
      const oldProp = existingPropById.get(prop.proposalId);
      if (
        !oldProp ||
        oldProp.humanDecision === 'pending' ||
        !areFieldProposalsDecisionCompatible(oldProp, prop, existing, item)
      ) {
        return prop;
      }
      return {
        ...prop,
        humanDecision: oldProp.humanDecision,
        ...(oldProp.humanDecision === 'edit' && oldProp.editedValue !== undefined
          ? { editedValue: oldProp.editedValue, proposedValue: oldProp.editedValue }
          : {}),
      };
    });

    const suitabilityCompatible =
      existing.suitability.classification === item.suitability.classification &&
      existing.suitability.humanDecision !== 'pending';
    const mergedSuitability: SuitabilityAssessment = suitabilityCompatible
      ? {
          ...item.suitability,
          humanDecision: existing.suitability.humanDecision,
        }
      : item.suitability;

    const preservedAppStatus =
      existing.canonicalApplicationStatus === 'committed'
        ? 'committed'
        : item.canonicalApplicationStatus ?? 'not-applied';

    return {
      ...item,
      suitability: mergedSuitability,
      fieldProposals: mergedProposals,
      canonicalApplicationStatus: preservedAppStatus,
      appliedLibraryRevision: existing.appliedLibraryRevision,
      humanTargetStatus: computeHumanTargetStatus(
        mergedSuitability,
        mergedProposals,
        preservedAppStatus,
      ),
    };
  });

  if (!options?.preserveUnmentionedFreshTargets) {
    return reconciledNext;
  }

  const preservedPrior = previousEvaluations.filter((prev) => {
    if (nextTargetIds.has(prev.identity.targetId)) return false;
    if (
      options.currentLibraryGeneration !== undefined &&
      prev.identity.libraryGeneration !== options.currentLibraryGeneration
    ) {
      return false;
    }
    if (
      options.currentLibraryRevision !== undefined &&
      prev.identity.baseLibraryRevision !== options.currentLibraryRevision
    ) {
      return false;
    }
    if (
      options.currentObjective !== undefined &&
      prev.objective !== options.currentObjective
    ) {
      return false;
    }
    return true;
  });

  return [...preservedPrior, ...reconciledNext];
}

/**
 * Monotonic sequence guard protecting asynchronous shared review evaluation construction
 * against out-of-order / stale completion (G01-F03).
 */
export class SharedReviewAsyncEvaluationGuard {
  private currentSeq = 0;

  begin(): number {
    this.currentSeq += 1;
    return this.currentSeq;
  }

  invalidate(): void {
    this.currentSeq += 1;
  }

  isCurrent(seq: number): boolean {
    return seq === this.currentSeq;
  }

  async runGuarded<T>(
    task: () => Promise<T>,
    onResolved: (value: T) => void,
  ): Promise<boolean> {
    const seq = this.begin();
    const result = await task();
    if (!this.isCurrent(seq)) {
      return false;
    }
    onResolved(result);
    return true;
  }
}

export function setFieldProposalDecision(
  evaluation: SharedReviewTargetEvaluation,
  proposalId: string,
  decision: HumanFieldDecisionKind,
  editedValue?: string,
): SharedReviewTargetEvaluation {
  const nextProposals = evaluation.fieldProposals.map((fp) => {
    if (fp.proposalId !== proposalId) return fp;
    const cleanedEdit = editedValue !== undefined ? editedValue.trim() : fp.editedValue;
    return {
      ...fp,
      humanDecision: decision,
      ...(decision === 'edit' && cleanedEdit !== undefined
        ? { editedValue: cleanedEdit, proposedValue: cleanedEdit }
        : {}),
    };
  });
  const nextAppStatus: CanonicalApplicationReceiptStatus = 'not-applied';
  return {
    ...evaluation,
    fieldProposals: nextProposals,
    canonicalApplicationStatus: nextAppStatus,
    humanTargetStatus: computeHumanTargetStatus(
      evaluation.suitability,
      nextProposals,
      nextAppStatus,
    ),
  };
}

export function setSuitabilityDecision(
  evaluation: SharedReviewTargetEvaluation,
  decision: HumanSuitabilityDecision,
): SharedReviewTargetEvaluation {
  const nextSuitability: SuitabilityAssessment = {
    ...evaluation.suitability,
    humanDecision: decision,
  };
  const nextAppStatus: CanonicalApplicationReceiptStatus = 'not-applied';
  return {
    ...evaluation,
    suitability: nextSuitability,
    canonicalApplicationStatus: nextAppStatus,
    humanTargetStatus: computeHumanTargetStatus(
      nextSuitability,
      evaluation.fieldProposals,
      nextAppStatus,
    ),
  };
}

export function markEvaluationsApplicationStatus(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly targetIds: ReadonlySet<string>;
  readonly status: CanonicalApplicationReceiptStatus;
  readonly appliedLibraryRevision?: number;
}): readonly SharedReviewTargetEvaluation[] {
  return params.evaluations.map((ev) => {
    if (!params.targetIds.has(ev.identity.targetId)) return ev;
    return {
      ...ev,
      canonicalApplicationStatus: params.status,
      ...(params.appliedLibraryRevision !== undefined
        ? { appliedLibraryRevision: params.appliedLibraryRevision }
        : {}),
      humanTargetStatus: computeHumanTargetStatus(
        ev.suitability,
        ev.fieldProposals,
        params.status,
      ),
    };
  });
}

export function computeDiscoverGroupSignature(group: {
  readonly key: string;
  readonly displaySurface: string;
  readonly occurrenceCount: number;
}): string {
  return `${group.key}::${group.displaySurface}::${group.occurrenceCount}`;
}

export function applyBulkFieldDecisionsByKind(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly fieldKind: ReviewFieldKind | 'all-actionable';
  readonly decision: 'accept' | 'reject' | 'defer' | 'pending';
  readonly excludeConflicts?: boolean;
}): readonly SharedReviewTargetEvaluation[] {
  const excludeConflicts = params.excludeConflicts ?? true;

  return params.evaluations.map((evalItem) => {
    const nextProposals = evalItem.fieldProposals.map((fp) => {
      if (params.fieldKind !== 'all-actionable' && fp.fieldKind !== params.fieldKind) {
        return fp;
      }
      if ((fp.status === 'abstained' || fp.status === 'unreviewed') && fp.humanDecision !== 'edit') {
        return fp;
      }
      if (params.decision === 'accept' && excludeConflicts && (fp.hasConflict || evalItem.hasAnyConflict)) {
        return fp;
      }
      if (params.decision === 'accept' && (!fp.proposedValue || fp.proposedValue.trim().length === 0)) {
        return fp;
      }
      return {
        ...fp,
        humanDecision: params.decision,
      };
    });

    return {
      ...evalItem,
      fieldProposals: nextProposals,
      canonicalApplicationStatus: 'not-applied',
      humanTargetStatus: computeHumanTargetStatus(
        evalItem.suitability,
        nextProposals,
        'not-applied',
      ),
    };
  });
}

function toLanguageUse(tag: LanguageTag): LanguageUse {
  return { kind: 'language', tag };
}

export interface SharedReviewBatchGroup {
  readonly batchPayload: ChangePayload;
  readonly targetIds: readonly string[];
  readonly proposalIds: readonly string[];
  readonly targetOpSpecs?: Readonly<
    Record<
      string,
      {
        readonly opIds: readonly string[];
        readonly proposalIds: readonly string[];
      }
    >
  >;
}

export interface SharedReviewCanonicalApplicationPlan {
  readonly drafts: readonly CurationCartItemDraft[];
  readonly changeBatches: readonly ChangePayload[];
  readonly batchGroups: readonly SharedReviewBatchGroup[];
  readonly phrasebankItems: ReadonlyArray<{
    readonly targetId: string;
    readonly surface: string;
    readonly rationale: string;
  }>;
  readonly rejectedTargetIds: readonly string[];
  readonly skippedUnattachedProposals: readonly FieldProposal[];
  readonly previewRows: readonly SharedReviewFieldPreviewRow[];
  readonly affectedTargetIds: readonly string[];
  readonly totalOperationsCount: number;
}

interface WorkingConceptPlanState {
  readonly conceptId: string;
  revision: number;
  labels: ConceptLabel[];
  subjectFields: string[];
  definitions: ConceptDefinition[];
  notes: string;
  domainProfileIds: string[];
  activeExpressions: Array<{
    readonly id: string;
    readonly text: string;
    readonly language: LanguageUse;
    readonly role: ExpressionRole;
    readonly isProtected: boolean;
  }>;
}

/**
 * Translates accepted/edited field proposals on SharedReviewTargetEvaluations into:
 * 1) CurationCartItemDraft[] for Discover's staged cart
 * 2) Canonical v2 ChangePayload[] batches (<= 250 actual ops per batch) that preserve selective
 *    field-level approvals, coalesce metadata updates on the same concept without losing
 *    unselected array members, and enforce strict field decision integrity (G01-F01 & G01-F04):
 *    - Never falls back to sourceRecommendation.targetConceptId when concept-link is not accepted.
 *    - Rejecting or deferring a concept-link or relation prevents that relationship from being applied.
 *    - Never implicitly creates a concept or adds an unapproved primary expression merely because
 *      a metadata field (subject-field or definition) was accepted.
 *    - Ensures previewRows, drafts, and changeBatches represent the exact same authorized field selections.
 */
export function planSharedReviewCanonicalApplication(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly run?: ExtractionRun;
  readonly snapshot: LibrarySnapshot;
  readonly nowIso?: string;
}): SharedReviewCanonicalApplicationPlan {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const drafts: CurationCartItemDraft[] = [];
  const phrasebankItems: Array<{
    readonly targetId: string;
    readonly surface: string;
    readonly rationale: string;
  }> = [];
  const rejectedTargetIds: string[] = [];
  const skippedUnattachedProposals: FieldProposal[] = [];
  const previewRows: SharedReviewFieldPreviewRow[] = [];
  const affectedTargetIdSet = new Set<string>();

  // Initialize working concept states from snapshot so multiple updates to the same concept
  // coalesce metadata and sequence expectedConceptRevision / expectedRevision accurately.
  const workingConcepts = new Map<
    string,
    WorkingConceptPlanState & { readonly initialRevision: number }
  >();
  for (const concept of params.snapshot.concepts) {
    if (concept.lifecycleStatus !== 'active') continue;
    const conceptExprs = params.snapshot.expressions
      .filter((e) => e.conceptId === concept.id && e.lifecycleStatus === 'active')
      .map((e) => ({
        id: e.id,
        text: e.text,
        language: e.language,
        role: e.role,
        isProtected: isExpressionProtected(e, params.snapshot.assertions),
      }));
    workingConcepts.set(concept.id, {
      conceptId: concept.id,
      initialRevision: concept.revision,
      revision: concept.revision,
      labels: [...concept.labels],
      subjectFields: [...concept.subjectFields],
      definitions: [...concept.definitions],
      notes: concept.notes,
      domainProfileIds: [...concept.domainProfileIds],
      activeExpressions: conceptExprs,
    });
  }

  // Group operations by atomic target unit so a concept creation and its immediate
  // secondary expressions/relations never split across an incompatible batch boundary,
  // and track pending metadata updates per concept within each batch to coalesce them!
  interface PlannedOpRecord {
    readonly op: ChangeOp;
    readonly targetId: string;
    readonly proposalIds: readonly string[];
  }

  const batchWindows: PlannedOpRecord[][] = [];
  let currentWindow: PlannedOpRecord[] = [];
  // Track the index in currentWindow of the latest updateConceptMetadata op for a conceptId within the current batch window
  const pendingMetaOpIndexByConcept = new Map<string, number>();

  const flushCurrentWindow = () => {
    if (currentWindow.length > 0) {
      batchWindows.push(currentWindow);
      currentWindow = [];
      pendingMetaOpIndexByConcept.clear();
    }
  };

  for (const evaluation of params.evaluations) {
    if (evaluation.suitability.humanDecision === 'reject-session') {
      rejectedTargetIds.push(evaluation.identity.targetId);
      continue;
    }

    if (evaluation.suitability.humanDecision === 'route-phrasebank') {
      phrasebankItems.push({
        targetId: evaluation.identity.targetId,
        surface: evaluation.displaySurface,
        rationale: evaluation.suitability.rationale,
      });
    }

    const acceptedProposals = evaluation.fieldProposals.filter(
      (fp) =>
        (fp.humanDecision === 'accept' || fp.humanDecision === 'edit') &&
        Boolean((fp.editedValue ?? fp.proposedValue)?.trim()),
    );

    if (acceptedProposals.length === 0) {
      continue;
    }

    // Fail closed if evaluation belongs to a different libraryGeneration
    if (
      evaluation.identity.libraryGeneration &&
      evaluation.identity.libraryGeneration !== params.snapshot.libraryGeneration
    ) {
      skippedUnattachedProposals.push(...acceptedProposals);
      continue;
    }

    const span = evaluation.identity.representativeSpan ?? { start: 0, end: 0 };
    const occId = evaluation.representativeOccurrenceId || `occ-${evaluation.identity.targetId}`;

    // G01-F01: Strict link / target concept resolution.
    // For 'saved-lexicon' targets, the target IS an existing active concept in the Lexicon.
    // For 'discover-run' targets, linking to an existing concept is authorized ONLY when
    // the 'concept-link' proposal itself is explicitly accepted (`linkProposal !== undefined`).
    // Never fall back to `evaluation.sourceRecommendation?.targetConceptId` when `linkProposal`
    // was rejected, deferred, or left pending!
    const linkProposal = acceptedProposals.find((fp) => fp.fieldKind === 'concept-link');
    const explicitTargetConceptId =
      evaluation.identity.sourceKind === 'saved-lexicon'
        ? evaluation.identity.targetId
        : linkProposal?.targetConceptId;

    const existingWorkingConcept = explicitTargetConceptId
      ? workingConcepts.get(explicitTargetConceptId)
      : undefined;

    // G02: Saved Lexicon evaluations MUST target an active concept at its matching conceptRevision;
    // never silently apply stale saved-lexicon suggestions or fabricate a new concept for a missing/archived ID!
    if (evaluation.identity.sourceKind === 'saved-lexicon') {
      if (
        !existingWorkingConcept ||
        (evaluation.identity.conceptRevision !== undefined &&
          existingWorkingConcept.initialRevision !== evaluation.identity.conceptRevision)
      ) {
        skippedUnattachedProposals.push(...acceptedProposals);
        continue;
      }
    }

    const acceptedEn = acceptedProposals.find((fp) => fp.fieldKind === 'en-expression');
    const acceptedTr = acceptedProposals.find((fp) => fp.fieldKind === 'tr-expression');
    const acceptedAbbrev = acceptedProposals.find((fp) => fp.fieldKind === 'abbreviation');
    const acceptedSubject = acceptedProposals.find((fp) => fp.fieldKind === 'subject-field');
    const acceptedDefinition = acceptedProposals.find((fp) => fp.fieldKind === 'definition');
    const acceptedRelations = acceptedProposals.filter((fp) => fp.fieldKind === 'relation');

    if (existingWorkingConcept) {
      // Enriching / linking an existing active Lexicon concept with ONLY the explicitly accepted fields
      const hasExistingEn = existingWorkingConcept.activeExpressions.some(
        (e) =>
          e.language.kind === 'language' &&
          e.language.tag.startsWith('en') &&
          e.role !== 'abbreviation' &&
          e.role !== 'acronym',
      );
      const hasExistingTr = existingWorkingConcept.activeExpressions.some(
        (e) =>
          e.language.kind === 'language' &&
          e.language.tag === 'tr' &&
          e.role !== 'abbreviation' &&
          e.role !== 'acronym',
      );

      const exprCandidates: Array<{
        readonly proposal: FieldProposal;
        readonly text: string;
        readonly lang: LanguageTag;
        readonly role: ExpressionRole;
      }> = [];

      if (acceptedEn) {
        const text = (acceptedEn.editedValue ?? acceptedEn.proposedValue ?? '').trim();
        if (text) {
          exprCandidates.push({
            proposal: acceptedEn,
            text,
            lang: 'en',
            role:
              acceptedEn.expressionRole ??
              (hasExistingEn ? 'alternative' : 'preferred'),
          });
        }
      }
      if (acceptedTr) {
        const text = (acceptedTr.editedValue ?? acceptedTr.proposedValue ?? '').trim();
        if (text) {
          exprCandidates.push({
            proposal: acceptedTr,
            text,
            lang: 'tr',
            role:
              acceptedTr.expressionRole ??
              (hasExistingTr ? 'alternative' : 'preferred'),
          });
        }
      }
      if (acceptedAbbrev) {
        const text = (acceptedAbbrev.editedValue ?? acceptedAbbrev.proposedValue ?? '').trim();
        if (text && !exprCandidates.some((e) => e.text === text)) {
          exprCandidates.push({
            proposal: acceptedAbbrev,
            text,
            lang: acceptedAbbrev.languageTag ?? evaluation.languageTag,
            role: 'abbreviation',
          });
        }
      }

      // G01-F01: Only add evaluation.displaySurface if `linkProposal` itself was explicitly accepted
      // and no separate EN/TR/Abbrev expression proposal was accepted to carry that link.
      if (
        exprCandidates.length === 0 &&
        linkProposal &&
        evaluation.identity.sourceKind === 'discover-run'
      ) {
        exprCandidates.push({
          proposal: linkProposal,
          text: evaluation.displaySurface,
          lang: evaluation.languageTag,
          role: 'alternative',
        });
      }

      const newExprCandidates = exprCandidates.filter((exprItem) => {
        const langUse = toLanguageUse(exprItem.lang);
        return !existingWorkingConcept.activeExpressions.some(
          (e) => e.text === exprItem.text && languageUseEquals(e.language, langUse),
        );
      });

      const validRelations = acceptedRelations.filter(
        (relProp) =>
          Boolean(
            relProp.targetConceptId &&
              relProp.relationKind &&
              workingConcepts.has(relProp.targetConceptId),
          ),
      );

      const hasMetaUpdate = Boolean(acceptedSubject || acceptedDefinition);
      const canCoalesceMetaInCurrentWindow =
        hasMetaUpdate && pendingMetaOpIndexByConcept.has(existingWorkingConcept.conceptId);
      const opsNeededInCurrentWindow =
        newExprCandidates.length +
        (hasMetaUpdate ? (canCoalesceMetaInCurrentWindow ? 0 : 1) : 0) +
        validRelations.length;
      const opsNeededInFreshWindow =
        newExprCandidates.length + (hasMetaUpdate ? 1 : 0) + validRelations.length;

      if (opsNeededInFreshWindow > MAX_CHANGE_OPS_PER_BATCH) {
        skippedUnattachedProposals.push(...acceptedProposals);
        continue;
      }

      if (
        currentWindow.length > 0 &&
        currentWindow.length + opsNeededInCurrentWindow > MAX_CHANGE_OPS_PER_BATCH
      ) {
        flushCurrentWindow();
      }

      if (linkProposal && exprCandidates.length > 0) {
        // Record the explicit concept-link authorization in previewRows alongside the linked expressions
        previewRows.push({
          targetId: evaluation.identity.targetId,
          displaySurface: evaluation.displaySurface,
          proposalId: linkProposal.proposalId,
          fieldKind: linkProposal.fieldKind,
          fieldLabel: linkProposal.fieldLabel,
          beforeValue: linkProposal.originalValue,
          afterValue: (linkProposal.editedValue ?? linkProposal.proposedValue ?? '').trim(),
          operationSummary: `Link "${evaluation.displaySurface}" to concept ${existingWorkingConcept.conceptId.slice(0, 8)}`,
        });
        affectedTargetIdSet.add(evaluation.identity.targetId);
      }

      for (const exprItem of newExprCandidates) {
        const langUse = toLanguageUse(exprItem.lang);

        if (evaluation.identity.sourceKind === 'discover-run') {
          drafts.push({
            kind: 'addExpression',
            occurrenceId: occId,
            start: span.start,
            end: span.end,
            surface: exprItem.text,
            targetConceptId: existingWorkingConcept.conceptId,
            language: langUse,
            role: exprItem.role,
          });
        }

        const exprId = `expr-${evaluation.identity.targetId}-${exprItem.lang}-${exprItem.role}`;
        const addOp: ChangeOp = {
          kind: 'addExpression',
          opId: `op-add-expr-${exprId}`,
          expectedConceptRevision: existingWorkingConcept.revision,
          expression: createExpressionRecord({
            id: exprId,
            conceptId: existingWorkingConcept.conceptId,
            text: exprItem.text,
            language: langUse,
            role: exprItem.role,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `prov-${exprId}`,
            expressionId: exprId,
            kind:
              evaluation.identity.sourceKind === 'saved-lexicon'
                ? 'manual'
                : 'reviewed-candidate',
            createdAt: nowIso,
            source: null,
          }),
        };

        currentWindow.push({
          op: addOp,
          targetId: evaluation.identity.targetId,
          proposalIds: [
            exprItem.proposal.proposalId,
            ...(linkProposal ? [linkProposal.proposalId] : []),
          ],
        });
        existingWorkingConcept.revision += 1;
        existingWorkingConcept.activeExpressions.push({
          id: exprId,
          text: exprItem.text,
          language: langUse,
          role: exprItem.role,
          isProtected: false,
        });

        previewRows.push({
          targetId: evaluation.identity.targetId,
          displaySurface: evaluation.displaySurface,
          proposalId: exprItem.proposal.proposalId,
          fieldKind: exprItem.proposal.fieldKind,
          fieldLabel: exprItem.proposal.fieldLabel,
          beforeValue: exprItem.proposal.originalValue,
          afterValue: exprItem.text,
          operationSummary:
            exprItem.proposal.fieldKind === 'concept-link'
              ? `Link "${evaluation.displaySurface}" to concept ${existingWorkingConcept.conceptId.slice(0, 8)}`
              : `Apply ${exprItem.proposal.fieldLabel}: "${exprItem.text}"`,
        });
        affectedTargetIdSet.add(evaluation.identity.targetId);
      }

      if (acceptedSubject || acceptedDefinition) {
        const metaProposalIds: string[] = [];
        if (acceptedSubject) {
          const nextSubj = (acceptedSubject.editedValue ?? acceptedSubject.proposedValue ?? '').trim();
          if (nextSubj && !existingWorkingConcept.subjectFields.includes(nextSubj)) {
            existingWorkingConcept.subjectFields = [
              ...existingWorkingConcept.subjectFields,
              nextSubj,
            ];
          }
          metaProposalIds.push(acceptedSubject.proposalId);
          previewRows.push({
            targetId: evaluation.identity.targetId,
            displaySurface: evaluation.displaySurface,
            proposalId: acceptedSubject.proposalId,
            fieldKind: acceptedSubject.fieldKind,
            fieldLabel: acceptedSubject.fieldLabel,
            beforeValue: acceptedSubject.originalValue,
            afterValue: nextSubj,
            operationSummary: `Apply ${acceptedSubject.fieldLabel}: "${nextSubj}"`,
          });
          affectedTargetIdSet.add(evaluation.identity.targetId);
        }

        if (acceptedDefinition) {
          const nextDefText = (acceptedDefinition.editedValue ?? acceptedDefinition.proposedValue ?? '').trim();
          if (
            nextDefText &&
            !existingWorkingConcept.definitions.some((d) => d.text === nextDefText)
          ) {
            existingWorkingConcept.definitions = [
              ...existingWorkingConcept.definitions,
              {
                id: `def-${evaluation.identity.targetId}`,
                language: toLanguageUse(
                  acceptedDefinition.languageTag ?? evaluation.languageTag,
                ),
                text: nextDefText,
                evidenceIds: [],
              },
            ];
          }
          metaProposalIds.push(acceptedDefinition.proposalId);
          previewRows.push({
            targetId: evaluation.identity.targetId,
            displaySurface: evaluation.displaySurface,
            proposalId: acceptedDefinition.proposalId,
            fieldKind: acceptedDefinition.fieldKind,
            fieldLabel: acceptedDefinition.fieldLabel,
            beforeValue: acceptedDefinition.originalValue,
            afterValue: nextDefText,
            operationSummary: `Apply ${acceptedDefinition.fieldLabel}: "${nextDefText}"`,
          });
          affectedTargetIdSet.add(evaluation.identity.targetId);
        }

        // G01-F04: Coalesce compatible updateConceptMetadata operations affecting the same concept
        // within the current batch window without losing unselected values!
        const existingMetaIdx = pendingMetaOpIndexByConcept.get(
          existingWorkingConcept.conceptId,
        );
        if (existingMetaIdx !== undefined) {
          const prevRecord = currentWindow[existingMetaIdx]!;
          const prevMetaOp = prevRecord.op as Extract<
            ChangeOp,
            { kind: 'updateConceptMetadata' }
          >;
          currentWindow[existingMetaIdx] = {
            op: {
              ...prevMetaOp,
              labels: [...existingWorkingConcept.labels],
              subjectFields: [...existingWorkingConcept.subjectFields],
              definitions: [...existingWorkingConcept.definitions],
              notes: existingWorkingConcept.notes,
              domainProfileIds: [...existingWorkingConcept.domainProfileIds],
            },
            targetId: prevRecord.targetId,
            proposalIds: Array.from(
              new Set([...prevRecord.proposalIds, ...metaProposalIds]),
            ),
          };
        } else {
          const metaOp: ChangeOp = {
            kind: 'updateConceptMetadata',
            opId: `op-meta-${existingWorkingConcept.conceptId}-${evaluation.identity.targetId}`,
            conceptId: existingWorkingConcept.conceptId,
            expectedRevision: existingWorkingConcept.revision,
            labels: [...existingWorkingConcept.labels],
            subjectFields: [...existingWorkingConcept.subjectFields],
            definitions: [...existingWorkingConcept.definitions],
            notes: existingWorkingConcept.notes,
            domainProfileIds: [...existingWorkingConcept.domainProfileIds],
          };
          pendingMetaOpIndexByConcept.set(
            existingWorkingConcept.conceptId,
            currentWindow.length,
          );
          currentWindow.push({
            op: metaOp,
            targetId: evaluation.identity.targetId,
            proposalIds: metaProposalIds,
          });
          existingWorkingConcept.revision += 1;
        }
      }

      // G01-F01: Only apply accepted 'relation' proposals (never rejected or deferred relations)
      for (const relProp of validRelations) {
        const targetConceptId = relProp.targetConceptId!;
        const relationKind = relProp.relationKind!;
        const relId = `rel-${existingWorkingConcept.conceptId}-${relationKind}-${targetConceptId}`;
        currentWindow.push({
          op: {
            kind: 'upsertRelation',
            opId: `op-rel-${relId}`,
            relation: {
              id: relId,
              fromConceptId: existingWorkingConcept.conceptId,
              toConceptId: targetConceptId,
              kind: relationKind,
              evidenceIds: [],
              status: 'active',
              createdAt: nowIso,
              updatedAt: nowIso,
            },
            expectedRecord: null,
          },
          targetId: evaluation.identity.targetId,
          proposalIds: [relProp.proposalId],
        });
        previewRows.push({
          targetId: evaluation.identity.targetId,
          displaySurface: evaluation.displaySurface,
          proposalId: relProp.proposalId,
          fieldKind: relProp.fieldKind,
          fieldLabel: relProp.fieldLabel,
          beforeValue: relProp.originalValue,
          afterValue: (relProp.editedValue ?? relProp.proposedValue ?? '').trim(),
          operationSummary: `Link relation (${relationKind}) to ${targetConceptId.slice(0, 8)}`,
        });
        affectedTargetIdSet.add(evaluation.identity.targetId);
      }
      continue;
    }

    // Creating a new Lexicon concept from the accepted field proposals on a Discover candidate.
    // G01-F01: Do NOT implicitly create a concept or add an unapproved primary expression merely
    // because a metadata field (subject-field or definition) was accepted!
    // Creating a new concept requires at least one explicitly accepted expression proposal
    // (acceptedEn, acceptedTr, or acceptedAbbrev).
    const primaryProposal =
      (evaluation.languageTag === 'tr' ? acceptedTr ?? acceptedEn : acceptedEn ?? acceptedTr) ??
      acceptedAbbrev;

    if (!primaryProposal) {
      // No target concept was linked and no primary expression proposal was accepted:
      // record accepted metadata proposals as skipped/unattached rather than fabricating an unapproved concept!
      skippedUnattachedProposals.push(...acceptedProposals);
      continue;
    }

    const primarySurface = (primaryProposal.editedValue ?? primaryProposal.proposedValue ?? '').trim();
    if (!primarySurface) {
      skippedUnattachedProposals.push(...acceptedProposals);
      continue;
    }
    const primaryLang: LanguageTag =
      primaryProposal.languageTag ?? evaluation.languageTag;
    const primaryRole: ExpressionRole =
      primaryProposal.expressionRole ?? 'preferred';

    const subjectFieldText = acceptedSubject
      ? (acceptedSubject.editedValue ?? acceptedSubject.proposedValue ?? '').trim()
      : '';
    const definitionText = acceptedDefinition
      ? (acceptedDefinition.editedValue ?? acceptedDefinition.proposedValue ?? '').trim()
      : '';

    const secondaryExprs: Array<{
      readonly proposal: FieldProposal;
      readonly text: string;
      readonly lang: LanguageTag;
      readonly role: ExpressionRole;
    }> = [];

    if (acceptedEn && acceptedEn.proposalId !== primaryProposal.proposalId) {
      const enText = (acceptedEn.editedValue ?? acceptedEn.proposedValue ?? '').trim();
      if (enText && (enText !== primarySurface || primaryLang !== 'en')) {
        secondaryExprs.push({
          proposal: acceptedEn,
          text: enText,
          lang: 'en',
          role: acceptedEn.expressionRole ?? 'preferred',
        });
      }
    }
    if (acceptedTr && acceptedTr.proposalId !== primaryProposal.proposalId) {
      const trText = (acceptedTr.editedValue ?? acceptedTr.proposedValue ?? '').trim();
      if (trText && (trText !== primarySurface || primaryLang !== 'tr')) {
        secondaryExprs.push({
          proposal: acceptedTr,
          text: trText,
          lang: 'tr',
          role: acceptedTr.expressionRole ?? 'preferred',
        });
      }
    }
    if (acceptedAbbrev && acceptedAbbrev.proposalId !== primaryProposal.proposalId) {
      const abbrevText = (acceptedAbbrev.editedValue ?? acceptedAbbrev.proposedValue ?? '').trim();
      if (
        abbrevText &&
        abbrevText !== primarySurface &&
        !secondaryExprs.some((s) => s.text === abbrevText)
      ) {
        secondaryExprs.push({
          proposal: acceptedAbbrev,
          text: abbrevText,
          lang: acceptedAbbrev.languageTag ?? evaluation.languageTag,
          role: 'abbreviation',
        });
      }
    }

    // Keep createConcept and its immediate secondary expressions in the same atomic batch window
    const neededNewConceptOps = 1 + secondaryExprs.length;
    if (neededNewConceptOps > MAX_CHANGE_OPS_PER_BATCH) {
      skippedUnattachedProposals.push(...acceptedProposals);
      continue;
    }
    if (
      currentWindow.length > 0 &&
      currentWindow.length + neededNewConceptOps > MAX_CHANGE_OPS_PER_BATCH
    ) {
      flushCurrentWindow();
    }

    drafts.push({
      kind: 'createConcept',
      occurrenceId: occId,
      start: span.start,
      end: span.end,
      surface: primarySurface,
      language: toLanguageUse(primaryLang),
      role: primaryRole,
      ...(subjectFieldText ? { subjectField: subjectFieldText } : {}),
      ...(evaluation.sourceRecommendation?.homonymOverrideReason
        ? { homonymOverrideReason: evaluation.sourceRecommendation.homonymOverrideReason }
        : {}),
    });

    const conceptId = `concept-${evaluation.identity.targetId}`;
    const firstExprId = `expr-primary-${evaluation.identity.targetId}`;
    const initialDefinitions: ConceptDefinition[] = definitionText
      ? [
          {
            id: `def-${evaluation.identity.targetId}`,
            language: toLanguageUse(acceptedDefinition?.languageTag ?? primaryLang),
            text: definitionText,
            evidenceIds: [],
          },
        ]
      : [];

    const conceptRecord = createConceptRecord({
      id: conceptId,
      subjectFields: subjectFieldText ? [subjectFieldText] : [],
      definitions: initialDefinitions,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const createProposalIds = [
      primaryProposal.proposalId,
      ...(acceptedSubject ? [acceptedSubject.proposalId] : []),
      ...(acceptedDefinition ? [acceptedDefinition.proposalId] : []),
    ];

    currentWindow.push({
      op: {
        kind: 'createConcept',
        opId: `op-create-${conceptId}`,
        concept: conceptRecord,
        firstExpression: createExpressionRecord({
          id: firstExprId,
          conceptId,
          text: primarySurface,
          language: toLanguageUse(primaryLang),
          role: primaryRole,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
        provenance: createProvenanceRecord({
          id: `prov-${firstExprId}`,
          expressionId: firstExprId,
          kind: 'reviewed-candidate',
          createdAt: nowIso,
          source: null,
        }),
      },
      targetId: evaluation.identity.targetId,
      proposalIds: createProposalIds,
    });

    previewRows.push({
      targetId: evaluation.identity.targetId,
      displaySurface: evaluation.displaySurface,
      proposalId: primaryProposal.proposalId,
      fieldKind: primaryProposal.fieldKind,
      fieldLabel: primaryProposal.fieldLabel,
      beforeValue: primaryProposal.originalValue,
      afterValue: primarySurface,
      operationSummary: `Apply ${primaryProposal.fieldLabel}: "${primarySurface}"`,
    });
    if (acceptedSubject && subjectFieldText) {
      previewRows.push({
        targetId: evaluation.identity.targetId,
        displaySurface: evaluation.displaySurface,
        proposalId: acceptedSubject.proposalId,
        fieldKind: acceptedSubject.fieldKind,
        fieldLabel: acceptedSubject.fieldLabel,
        beforeValue: acceptedSubject.originalValue,
        afterValue: subjectFieldText,
        operationSummary: `Apply ${acceptedSubject.fieldLabel}: "${subjectFieldText}"`,
      });
    }
    if (acceptedDefinition && definitionText) {
      previewRows.push({
        targetId: evaluation.identity.targetId,
        displaySurface: evaluation.displaySurface,
        proposalId: acceptedDefinition.proposalId,
        fieldKind: acceptedDefinition.fieldKind,
        fieldLabel: acceptedDefinition.fieldLabel,
        beforeValue: acceptedDefinition.originalValue,
        afterValue: definitionText,
        operationSummary: `Apply ${acceptedDefinition.fieldLabel}: "${definitionText}"`,
      });
    }
    affectedTargetIdSet.add(evaluation.identity.targetId);

    // G01-F04: In evaluateChangeOnSnapshot / applyCoreChangeOp, createConcept creates the concept
    // at revision 0 (`concept.revision === 0`), so the first subsequent addExpression must use
    // `expectedConceptRevision: 0` and increments it by 1 on each addExpression!
    let nextConceptRevision = 0;

    for (const sec of secondaryExprs) {
      const secExprId = `expr-sec-${evaluation.identity.targetId}-${sec.lang}-${sec.role}`;
      currentWindow.push({
        op: {
          kind: 'addExpression',
          opId: `op-add-${secExprId}`,
          expectedConceptRevision: nextConceptRevision,
          expression: createExpressionRecord({
            id: secExprId,
            conceptId,
            text: sec.text,
            language: toLanguageUse(sec.lang),
            role: sec.role,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `prov-${secExprId}`,
            expressionId: secExprId,
            kind: 'reviewed-candidate',
            createdAt: nowIso,
            source: null,
          }),
        },
        targetId: evaluation.identity.targetId,
        proposalIds: [sec.proposal.proposalId],
      });
      nextConceptRevision += 1;

      previewRows.push({
        targetId: evaluation.identity.targetId,
        displaySurface: evaluation.displaySurface,
        proposalId: sec.proposal.proposalId,
        fieldKind: sec.proposal.fieldKind,
        fieldLabel: sec.proposal.fieldLabel,
        beforeValue: sec.proposal.originalValue,
        afterValue: sec.text,
        operationSummary: `Apply ${sec.proposal.fieldLabel}: "${sec.text}"`,
      });
    }

    workingConcepts.set(conceptId, {
      conceptId,
      initialRevision: 0,
      revision: nextConceptRevision,
      labels: [],
      subjectFields: subjectFieldText ? [subjectFieldText] : [],
      definitions: initialDefinitions,
      notes: '',
      domainProfileIds: [],
      activeExpressions: [
        {
          id: firstExprId,
          text: primarySurface,
          language: toLanguageUse(primaryLang),
          role: primaryRole,
          isProtected: false,
        },
        ...secondaryExprs.map((s, idx) => ({
          id: `expr-sec-${evaluation.identity.targetId}-${s.lang}-${s.role}-${idx}`,
          text: s.text,
          language: toLanguageUse(s.lang),
          role: s.role,
          isProtected: false,
        })),
      ],
    });
  }

  flushCurrentWindow();

  // Emit one bounded ChangePayload batch (<= 250 operations) per atomic batchWindow
  const changeBatches: ChangePayload[] = [];
  const batchGroups: SharedReviewBatchGroup[] = [];
  let totalOperationsCount = 0;

  for (let windowIdx = 0; windowIdx < batchWindows.length; windowIdx += 1) {
    const slice = batchWindows[windowIdx]!;
    totalOperationsCount += slice.length;
    const batchIdx = windowIdx + 1;
    const batchPayload: ChangePayload = {
      schemaVersion: 2,
      libraryGeneration: params.snapshot.libraryGeneration,
      batchId: `shared-review-batch-${batchIdx}-${params.snapshot.libraryRevision}`,
      baseLibraryRevision: params.snapshot.libraryRevision + (batchIdx - 1),
      ops: slice.map((r) => r.op),
    };
    changeBatches.push(batchPayload);
    const targetOpSpecs: Record<
      string,
      { opIds: string[]; proposalIds: string[] }
    > = {};
    for (const rec of slice) {
      const entry =
        targetOpSpecs[rec.targetId] ??
        (targetOpSpecs[rec.targetId] = { opIds: [], proposalIds: [] });
      if (!entry.opIds.includes(rec.op.opId)) {
        entry.opIds.push(rec.op.opId);
      }
      for (const pid of rec.proposalIds) {
        if (!entry.proposalIds.includes(pid)) {
          entry.proposalIds.push(pid);
        }
      }
    }
    batchGroups.push({
      batchPayload,
      targetIds: Array.from(new Set(slice.map((r) => r.targetId))),
      proposalIds: Array.from(new Set(slice.flatMap((r) => r.proposalIds))),
      targetOpSpecs,
    });
  }

  return {
    drafts,
    changeBatches,
    batchGroups,
    phrasebankItems,
    rejectedTargetIds,
    skippedUnattachedProposals,
    previewRows,
    affectedTargetIds: Array.from(affectedTargetIdSet),
    totalOperationsCount,
  };
}

/**
 * Reconciles a planned ChangePayload batch against the latest committed LibrarySnapshot
 * before submitting it through the canonical gateway (G01-F04 / SYN-F04).
 * Validates libraryGeneration, checks for unexpected external drift when expected revisions
 * are supplied, updates baseLibraryRevision, and sequences expectedConceptRevision /
 * expectedRevision while preserving unselected concept metadata fields (including concurrent notes).
 */
export function reconcileSharedReviewBatchAgainstSnapshot(
  batch: ChangePayload,
  currentSnapshot: LibrarySnapshot,
  options?: {
    readonly expectedLibraryRevision?: number;
    readonly expectedConceptRevisions?: ReadonlyMap<string, number>;
    readonly disallowExternalConceptDrift?: boolean;
  },
):
  | { readonly ok: true; readonly payload: ChangePayload }
  | {
      readonly ok: false;
      readonly status: 'stale-generation' | 'stale-concept';
      readonly reason: string;
    } {
  if (batch.libraryGeneration !== currentSnapshot.libraryGeneration) {
    return {
      ok: false,
      status: 'stale-generation',
      reason: `Stale libraryGeneration: batch targets ${batch.libraryGeneration}, active snapshot is ${currentSnapshot.libraryGeneration}.`,
    };
  }

  if (
    options?.expectedLibraryRevision !== undefined &&
    currentSnapshot.libraryRevision !== options.expectedLibraryRevision
  ) {
    return {
      ok: false,
      status: 'stale-concept',
      reason: `Canonical library revision changed externally (expected revision ${options.expectedLibraryRevision}, active revision ${currentSnapshot.libraryRevision}).`,
    };
  }

  const conceptsById = new Map<string, Concept>(
    currentSnapshot.concepts.map((c) => [c.id, c]),
  );
  const workingRevisionByConceptId = new Map<string, number>();
  const workingMetaByConceptId = new Map<
    string,
    {
      labels: ConceptLabel[];
      subjectFields: string[];
      definitions: ConceptDefinition[];
      notes: string;
      domainProfileIds: string[];
    }
  >();

  for (const c of currentSnapshot.concepts) {
    workingRevisionByConceptId.set(c.id, c.revision);
    workingMetaByConceptId.set(c.id, {
      labels: [...c.labels],
      subjectFields: [...c.subjectFields],
      definitions: [...c.definitions],
      notes: c.notes,
      domainProfileIds: [...c.domainProfileIds],
    });
  }

  const verifiedExistingConcepts = new Set<string>();
  const checkExpectedExistingConceptRevision = (
    targetConceptId: string,
    opExpectedRev: number,
  ): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
    if (verifiedExistingConcepts.has(targetConceptId)) return { ok: true };
    verifiedExistingConcepts.add(targetConceptId);
    const snapshotConcept = conceptsById.get(targetConceptId);
    if (!snapshotConcept) return { ok: true };
    if (options?.expectedConceptRevisions?.has(targetConceptId)) {
      const expectedRev = options.expectedConceptRevisions.get(targetConceptId)!;
      if (snapshotConcept.revision !== expectedRev) {
        return {
          ok: false,
          reason: `Target concept ${targetConceptId} was modified externally (expected revision ${expectedRev}, current revision ${snapshotConcept.revision}).`,
        };
      }
    } else if (
      options?.disallowExternalConceptDrift &&
      snapshotConcept.revision !== opExpectedRev
    ) {
      return {
        ok: false,
        reason: `Target concept ${targetConceptId} revision drifted externally (planned against revision ${opExpectedRev}, current revision ${snapshotConcept.revision}).`,
      };
    }
    return { ok: true };
  };

  const reconciledOps: ChangeOp[] = [];

  for (const op of batch.ops) {
    if (op.kind === 'createConcept') {
      if (conceptsById.has(op.concept.id)) {
        return {
          ok: false,
          status: 'stale-concept',
          reason: `Concept ${op.concept.id} already exists in current snapshot.`,
        };
      }
      workingRevisionByConceptId.set(op.concept.id, 0);
      workingMetaByConceptId.set(op.concept.id, {
        labels: [...op.concept.labels],
        subjectFields: [...op.concept.subjectFields],
        definitions: [...op.concept.definitions],
        notes: op.concept.notes,
        domainProfileIds: [...op.concept.domainProfileIds],
      });
      verifiedExistingConcepts.add(op.concept.id);
      reconciledOps.push(op);
      continue;
    }

    if (op.kind === 'addExpression') {
      const targetConceptId = op.expression.conceptId;
      const currentRev = workingRevisionByConceptId.get(targetConceptId);
      const snapshotConcept = conceptsById.get(targetConceptId);
      if (
        currentRev === undefined ||
        (snapshotConcept && snapshotConcept.lifecycleStatus !== 'active')
      ) {
        return {
          ok: false,
          status: 'stale-concept',
          reason: `Target concept ${targetConceptId} is missing or no longer active.`,
        };
      }
      const driftCheck = checkExpectedExistingConceptRevision(
        targetConceptId,
        op.expectedConceptRevision,
      );
      if (!driftCheck.ok) {
        return {
          ok: false,
          status: 'stale-concept',
          reason: driftCheck.reason,
        };
      }
      reconciledOps.push({
        ...op,
        expectedConceptRevision: currentRev,
      });
      workingRevisionByConceptId.set(targetConceptId, currentRev + 1);
      continue;
    }

    if (op.kind === 'updateConceptMetadata') {
      const targetConceptId = op.conceptId;
      const currentRev = workingRevisionByConceptId.get(targetConceptId);
      const currentMeta = workingMetaByConceptId.get(targetConceptId);
      const snapshotConcept = conceptsById.get(targetConceptId);
      if (
        currentRev === undefined ||
        !currentMeta ||
        (snapshotConcept && snapshotConcept.lifecycleStatus !== 'active')
      ) {
        return {
          ok: false,
          status: 'stale-concept',
          reason: `Target concept ${targetConceptId} is missing or no longer active.`,
        };
      }
      const driftCheck = checkExpectedExistingConceptRevision(
        targetConceptId,
        op.expectedRevision,
      );
      if (!driftCheck.ok) {
        return {
          ok: false,
          status: 'stale-concept',
          reason: driftCheck.reason,
        };
      }

      const mergedSubjectFields = Array.from(
        new Set([...currentMeta.subjectFields, ...op.subjectFields]),
      );
      const mergedDefinitions: ConceptDefinition[] = [...currentMeta.definitions];
      for (const def of op.definitions) {
        if (!mergedDefinitions.some((d) => d.id === def.id || d.text === def.text)) {
          mergedDefinitions.push(def);
        }
      }

      // Preserve concurrent canonical notes without overwriting with stale op.notes
      let mergedNotes: string;
      if (!op.notes) {
        mergedNotes = currentMeta.notes;
      } else if (!currentMeta.notes) {
        mergedNotes = op.notes;
      } else if (currentMeta.notes === op.notes || currentMeta.notes.includes(op.notes)) {
        mergedNotes = currentMeta.notes;
      } else if (op.notes.includes(currentMeta.notes)) {
        mergedNotes = op.notes;
      } else {
        mergedNotes = `${currentMeta.notes}\n${op.notes}`;
      }

      workingMetaByConceptId.set(targetConceptId, {
        labels: currentMeta.labels,
        subjectFields: mergedSubjectFields,
        definitions: mergedDefinitions,
        notes: mergedNotes,
        domainProfileIds: currentMeta.domainProfileIds,
      });

      reconciledOps.push({
        ...op,
        expectedRevision: currentRev,
        labels: [...currentMeta.labels],
        subjectFields: mergedSubjectFields,
        definitions: mergedDefinitions,
        notes: mergedNotes,
        domainProfileIds: [...currentMeta.domainProfileIds],
      });
      workingRevisionByConceptId.set(targetConceptId, currentRev + 1);
      continue;
    }

    reconciledOps.push(op);
  }

  return {
    ok: true,
    payload: {
      ...batch,
      baseLibraryRevision: currentSnapshot.libraryRevision,
      ops: reconciledOps,
    },
  };
}
