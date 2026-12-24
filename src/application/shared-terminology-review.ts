import { normalizeDecisionKey } from './decision-memory';
export { normalizeDecisionKey };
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
  const trimmedSurface = params.surface.trim();
  if (!trimmedSurface || params.snapshot.decisions.length === 0) return undefined;

  for (const dec of params.snapshot.decisions) {
    if (dec.status !== 'active') continue;
    if (params.languageTag && dec.language.kind === 'language') {
      const decLangBase = dec.language.tag.split('-')[0]?.toLowerCase();
      const paramLangBase = params.languageTag.split('-')[0]?.toLowerCase();
      if (decLangBase && paramLangBase && decLangBase !== paramLangBase) continue;
    }
    const effectiveLanguage =
      dec.language.kind === 'language' ? dec.language : params.languageTag;
    const normalized = normalizeDecisionKey(trimmedSurface, effectiveLanguage);
    const decNormalized = normalizeDecisionKey(
      dec.normalizedKey || dec.observedSurface,
      effectiveLanguage,
    );
    const decObservedNormalized = normalizeDecisionKey(
      dec.observedSurface,
      effectiveLanguage,
    );
    const surfaceMatches =
      decNormalized === normalized ||
      decObservedNormalized === normalized;
    if (!surfaceMatches) continue;
    if (
      params.subjectFields &&
      params.subjectFields.length > 0 &&
      dec.domainScope &&
      dec.domainScope.toLowerCase() !== 'general' &&
      dec.domainScope.toLowerCase() !== 'all'
    ) {
      const domainNormalized = normalizeDecisionKey(dec.domainScope, effectiveLanguage);
      const hasOverlap = params.subjectFields.some(
        (sf) => normalizeDecisionKey(sf, effectiveLanguage) === domainNormalized,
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


export type {
  SharedReviewBatchGroup,
  SharedReviewCanonicalApplicationPlan,
} from './shared-terminology-review/planning-contracts';
export { planSharedReviewCanonicalApplication } from './shared-terminology-review/canonical-planning';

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
