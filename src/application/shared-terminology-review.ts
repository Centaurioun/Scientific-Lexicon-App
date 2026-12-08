import { digest, type ChangeOp, type ChangePayload } from '../domain/changes';
import type {
  DiscoverAiFieldProposalDto,
  DiscoverAiProviderId,
} from '../domain/discover-ai-review';
import type { ExtractionRun } from '../domain/extraction';
import {
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
  type Expression,
  type ExpressionRole,
  type LanguageTag,
  type LanguageUse,
  type LibrarySnapshot,
} from '../domain/schema';
import {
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
 * TF-AI-01 G01 — Shared Terminology Review Engine & Field Decision Planner
 *
 * Implements:
 * - Deterministic target identity & content digesting
 * - Protected scientific notation & Turkish casing verification (p53/P53, Co/CO, CD4+/CD4++, TNF-α, İ/I/ı/i)
 * - Untrusted text prompt-injection defense
 * - Objective-aware field proposal projection (fill-missing, audit-existing, comprehensive, assessment-only)
 * - Independent suitability assessment
 * - Selective field-level human decisions (Accept / Edit / Reject / Defer)
 * - Risk-aware bulk field decisions (excluding conflicts from default selection)
 * - Canonical v2 gateway operation & CurationCartItemDraft planning (<= 250 ops/batch)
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

  if (hasGreek && !GREEK_SCIENTIFIC_CHARS.test(prop)) {
    return {
      isProtected: true,
      hasViolation: true,
      reason: `Protected Greek symbol conflict: "${orig}" must preserve exact Greek Unicode characters rather than ASCII substitution "${prop}".`,
    };
  }

  if (hasChargeOrSuperscript) {
    const origPluses = (orig.match(/\+/g) ?? []).length;
    const propPluses = (prop.match(/\+/g) ?? []).length;
    if (origPluses !== propPluses) {
      return {
        isProtected: true,
        hasViolation: true,
        reason: `Protected charge/marker notation conflict: "${orig}" charge multiplicity differs from "${prop}".`,
      };
    }
  }

  if (hasTurkishI) {
    // Detect invalid ASCII folding of Turkish İ -> I or ı -> i when surfaces are otherwise identical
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

  if (rec.recommendedAction === 'dismiss-noise') {
    return {
      classification: 'possibly-non-term',
      rationale: rec.rationale || grounded.validationNote,
    };
  }

  if (rec.recommendedAction === 'propose-phrasebank') {
    return {
      classification: 'academic-phrasebank',
      rationale:
        rec.rationale ||
        'Recurring scholarly discourse phrasing better suited for Academic Phrasebank than Lexicon concepts.',
    };
  }

  if (grounded.humanStatusLabel === 'Already saved') {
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

function buildDefaultFieldProposalsForDiscoverGroup(params: {
  readonly targetId: string;
  readonly grounded: GroundedAiGroupRecommendation;
  readonly snapshot: LibrarySnapshot;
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
  const explicitByKind = new Map<ReviewFieldKind, DiscoverAiFieldProposalDto>();
  if (Array.isArray(rec.fieldProposals)) {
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
    readonly rawAbstention?: FieldAbstentionReason;
    readonly rationale: string;
    readonly targetConceptId?: string;
  }): FieldProposal => {
    const proposalId = `${targetId}::${spec.fieldKind}`;
    const explicit = explicitByKind.get(spec.fieldKind);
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
        rationale: 'Assessment-only objective selected; field enrichment skipped.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: false,
        isProtectedNotation: notationCheck.isProtected,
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
        rationale:
          injectionCheck.reason ??
          'Candidate surface contains untrusted instruction-like text; proposal blocked.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: true,
        isProtectedNotation: notationCheck.isProtected,
        conflictReason: 'Prompt-injection / untrusted instruction safeguard.',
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
          rationale: `Fill-missing objective preserves existing non-empty value "${spec.originalValue}" (provider suggestion "${candidateProposed}" not auto-applied).`,
          evidenceSnippet: contextSnippet,
          verifiedSpan: representativeSpan,
          hasConflict: notationCheck.hasViolation,
          isProtectedNotation: notationCheck.isProtected,
          ...(notationCheck.reason ? { conflictReason: notationCheck.reason } : {}),
          humanDecision:
            rec.recommendedAction === 'approve-create-concept' &&
            spec.fieldKind === primaryFieldKind &&
            !grounded.hasConflictOrRisk
              ? 'accept'
              : 'pending',
        };
      }

      // Primary surface on a new candidate group under fill-missing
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
        rationale: 'Existing non-empty value preserved under fill-missing objective.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: false,
        isProtectedNotation: notationCheck.isProtected,
        humanDecision: 'pending',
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
        rationale:
          candidateRationale ||
          'No grounded value proposed from bounded document and Lexicon context.',
        evidenceSnippet: contextSnippet,
        verifiedSpan: representativeSpan,
        hasConflict: false,
        isProtectedNotation: notationCheck.isProtected,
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
        rationale: rec.rationale || grounded.validationNote,
        targetConceptId: rec.targetConceptId,
      }),
    );
  }

  void counterpartFieldKind;
  return proposals;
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
      objective,
      deepReview,
      researchField: params.researchField,
      contextSnippet,
      representativeSpan,
      surfaceInjectionDetected: surfaceInjection.detected,
    });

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
      hasAnyConflict,
      isProtected,
      humanTargetStatus: computeHumanTargetStatus(suitability, fieldProposals),
      sourceRecommendation: grounded.recommendation,
    });
  }

  return evaluations;
}

export function computeHumanTargetStatus(
  suitability: SuitabilityAssessment,
  fieldProposals: readonly FieldProposal[],
): HumanTargetReviewStatus {
  if (
    suitability.humanDecision === 'reject-session' ||
    suitability.humanDecision === 'route-phrasebank'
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
  return {
    ...evaluation,
    fieldProposals: nextProposals,
    humanTargetStatus: computeHumanTargetStatus(evaluation.suitability, nextProposals),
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
  return {
    ...evaluation,
    suitability: nextSuitability,
    humanTargetStatus: computeHumanTargetStatus(nextSuitability, evaluation.fieldProposals),
  };
}

/**
 * Risk-aware bulk decision by field kind across evaluations.
 * By default (`excludeConflicts: true`), conflicting or protected-notation proposals
 * are excluded from bulk acceptance so researchers must inspect them explicitly.
 */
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
      if (fp.status === 'abstained' && fp.humanDecision !== 'edit') {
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
      humanTargetStatus: computeHumanTargetStatus(evalItem.suitability, nextProposals),
    };
  });
}

function toLanguageUse(tag: LanguageTag): LanguageUse {
  return { kind: 'language', tag };
}

export interface SharedReviewCanonicalApplicationPlan {
  readonly drafts: readonly CurationCartItemDraft[];
  readonly changeBatches: readonly ChangePayload[];
  readonly phrasebankItems: ReadonlyArray<{
    readonly targetId: string;
    readonly surface: string;
    readonly rationale: string;
  }>;
  readonly rejectedTargetIds: readonly string[];
  readonly previewRows: readonly SharedReviewFieldPreviewRow[];
  readonly totalOperationsCount: number;
}

/**
 * Translates accepted/edited field proposals on SharedReviewTargetEvaluations into:
 * 1) CurationCartItemDraft[] for Discover's staged cart / bulk sequence
 * 2) Canonical v2 ChangePayload[] batches (<= 250 ops per batch) that preserve selective
 *    field-level approvals (e.g., accepting 3 of 5 field proposals on a target without
 *    modifying or committing the 2 rejected/deferred fields).
 */
export function planSharedReviewCanonicalApplication(params: {
  readonly evaluations: readonly SharedReviewTargetEvaluation[];
  readonly run: ExtractionRun;
  readonly snapshot: LibrarySnapshot;
  readonly nowIso?: string;
}): SharedReviewCanonicalApplicationPlan {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const drafts: CurationCartItemDraft[] = [];
  const allOps: ChangeOp[] = [];
  const phrasebankItems: Array<{
    readonly targetId: string;
    readonly surface: string;
    readonly rationale: string;
  }> = [];
  const rejectedTargetIds: string[] = [];
  const previewRows: SharedReviewFieldPreviewRow[] = [];

  const conceptsById = new Map(params.snapshot.concepts.map((c) => [c.id, c]));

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

    for (const fp of acceptedProposals) {
      const effectiveValue = (fp.editedValue ?? fp.proposedValue ?? '').trim();
      previewRows.push({
        targetId: evaluation.identity.targetId,
        displaySurface: evaluation.displaySurface,
        proposalId: fp.proposalId,
        fieldKind: fp.fieldKind,
        fieldLabel: fp.fieldLabel,
        beforeValue: fp.originalValue,
        afterValue: effectiveValue,
        operationSummary:
          fp.fieldKind === 'concept-link'
            ? `Link "${evaluation.displaySurface}" to concept ${fp.targetConceptId?.slice(0, 8) ?? ''}`
            : `Apply ${fp.fieldLabel}: "${effectiveValue}"`,
      });
    }

    const span = evaluation.identity.representativeSpan ?? { start: 0, end: 0 };
    const occId = evaluation.representativeOccurrenceId || `occ-${evaluation.identity.targetId}`;

    const linkProposal = acceptedProposals.find((fp) => fp.fieldKind === 'concept-link');
    const explicitTargetConceptId =
      linkProposal?.targetConceptId ??
      (evaluation.recommendedAction === 'approve-link-existing'
        ? evaluation.sourceRecommendation?.targetConceptId
        : undefined);
    const existingTargetConcept = explicitTargetConceptId
      ? conceptsById.get(explicitTargetConceptId)
      : undefined;

    const acceptedEn = acceptedProposals.find((fp) => fp.fieldKind === 'en-expression');
    const acceptedTr = acceptedProposals.find((fp) => fp.fieldKind === 'tr-expression');
    const acceptedAbbrev = acceptedProposals.find((fp) => fp.fieldKind === 'abbreviation');
    const acceptedSubject = acceptedProposals.find((fp) => fp.fieldKind === 'subject-field');
    const acceptedDefinition = acceptedProposals.find((fp) => fp.fieldKind === 'definition');

    if (existingTargetConcept) {
      // Linking / enriching an existing active Lexicon concept with only the accepted fields
      let expectedRevision = existingTargetConcept.revision;

      const exprCandidates: Array<{
        readonly text: string;
        readonly lang: LanguageTag;
        readonly role: ExpressionRole;
      }> = [];

      if (acceptedEn) {
        const text = (acceptedEn.editedValue ?? acceptedEn.proposedValue ?? '').trim();
        if (text) exprCandidates.push({ text, lang: 'en', role: acceptedEn.expressionRole ?? 'alternative' });
      }
      if (acceptedTr) {
        const text = (acceptedTr.editedValue ?? acceptedTr.proposedValue ?? '').trim();
        if (text) exprCandidates.push({ text, lang: 'tr', role: acceptedTr.expressionRole ?? 'alternative' });
      }
      if (acceptedAbbrev) {
        const text = (acceptedAbbrev.editedValue ?? acceptedAbbrev.proposedValue ?? '').trim();
        if (text && !exprCandidates.some((e) => e.text === text)) {
          exprCandidates.push({ text, lang: evaluation.languageTag, role: 'abbreviation' });
        }
      }
      if (exprCandidates.length === 0 && linkProposal) {
        exprCandidates.push({
          text: evaluation.displaySurface,
          lang: evaluation.languageTag,
          role: 'alternative',
        });
      }

      for (const exprItem of exprCandidates) {
        drafts.push({
          kind: 'addExpression',
          occurrenceId: occId,
          start: span.start,
          end: span.end,
          surface: exprItem.text,
          targetConceptId: existingTargetConcept.id,
          language: toLanguageUse(exprItem.lang),
          role: exprItem.role,
        });

        const exprId = `expr-${evaluation.identity.targetId}-${exprItem.lang}-${exprItem.role}`;
        allOps.push({
          kind: 'addExpression',
          opId: `op-add-expr-${exprId}`,
          expectedConceptRevision: expectedRevision,
          expression: createExpressionRecord({
            id: exprId,
            conceptId: existingTargetConcept.id,
            text: exprItem.text,
            language: toLanguageUse(exprItem.lang),
            role: exprItem.role,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
          provenance: createProvenanceRecord({
            id: `prov-${exprId}`,
            expressionId: exprId,
            kind: 'reviewed-candidate',
            createdAt: nowIso,
            source: null,
          }),
        });
        expectedRevision += 1;
      }

      if (acceptedSubject || acceptedDefinition) {
        const nextSubjectFields = acceptedSubject
          ? Array.from(
              new Set([
                ...existingTargetConcept.subjectFields,
                (acceptedSubject.editedValue ?? acceptedSubject.proposedValue ?? '').trim(),
              ]),
            ).filter(Boolean)
          : [...existingTargetConcept.subjectFields];

        const nextDefinitions = acceptedDefinition
          ? [
              ...existingTargetConcept.definitions,
              {
                id: `def-${evaluation.identity.targetId}`,
                language: toLanguageUse('en'),
                text: (acceptedDefinition.editedValue ?? acceptedDefinition.proposedValue ?? '').trim(),
                evidenceIds: [],
              },
            ]
          : [...existingTargetConcept.definitions];

        allOps.push({
          kind: 'updateConceptMetadata',
          opId: `op-meta-${existingTargetConcept.id}-${evaluation.identity.targetId}`,
          conceptId: existingTargetConcept.id,
          expectedRevision: expectedRevision,
          labels: [...existingTargetConcept.labels],
          subjectFields: nextSubjectFields,
          definitions: nextDefinitions,
          notes: existingTargetConcept.notes,
          domainProfileIds: [...existingTargetConcept.domainProfileIds],
        });
      }
      continue;
    }

    // Creating a new Lexicon concept from the accepted field proposals
    const primaryProposal =
      (evaluation.languageTag === 'tr' ? acceptedTr ?? acceptedEn : acceptedEn ?? acceptedTr) ??
      acceptedAbbrev;
    const primarySurface = primaryProposal
      ? (primaryProposal.editedValue ?? primaryProposal.proposedValue ?? '').trim()
      : evaluation.displaySurface;
    const primaryLang: LanguageTag =
      primaryProposal?.languageTag ?? evaluation.languageTag;
    const primaryRole: ExpressionRole =
      primaryProposal?.expressionRole ?? 'preferred';

    const subjectFieldText = acceptedSubject
      ? (acceptedSubject.editedValue ?? acceptedSubject.proposedValue ?? '').trim()
      : '';
    const definitionText = acceptedDefinition
      ? (acceptedDefinition.editedValue ?? acceptedDefinition.proposedValue ?? '').trim()
      : '';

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
    const conceptRecord = createConceptRecord({
      id: conceptId,
      subjectFields: subjectFieldText ? [subjectFieldText] : [],
      definitions: definitionText
        ? [
            {
              id: `def-${evaluation.identity.targetId}`,
              language: toLanguageUse(primaryLang),
              text: definitionText,
              evidenceIds: [],
            },
          ]
        : [],
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    allOps.push({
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
    });

    let nextConceptRevision = 1;

    // Add secondary accepted expressions (counterpart translation or abbreviation) if distinct from primarySurface
    const secondaryExprs: Array<{
      readonly text: string;
      readonly lang: LanguageTag;
      readonly role: ExpressionRole;
    }> = [];

    if (acceptedEn) {
      const enText = (acceptedEn.editedValue ?? acceptedEn.proposedValue ?? '').trim();
      if (enText && (enText !== primarySurface || primaryLang !== 'en')) {
        secondaryExprs.push({ text: enText, lang: 'en', role: 'preferred' });
      }
    }
    if (acceptedTr) {
      const trText = (acceptedTr.editedValue ?? acceptedTr.proposedValue ?? '').trim();
      if (trText && (trText !== primarySurface || primaryLang !== 'tr')) {
        secondaryExprs.push({ text: trText, lang: 'tr', role: 'preferred' });
      }
    }
    if (acceptedAbbrev) {
      const abbrevText = (acceptedAbbrev.editedValue ?? acceptedAbbrev.proposedValue ?? '').trim();
      if (
        abbrevText &&
        abbrevText !== primarySurface &&
        !secondaryExprs.some((s) => s.text === abbrevText)
      ) {
        secondaryExprs.push({
          text: abbrevText,
          lang: evaluation.languageTag,
          role: 'abbreviation',
        });
      }
    }

    for (const sec of secondaryExprs) {
      const secExprId = `expr-sec-${evaluation.identity.targetId}-${sec.lang}-${sec.role}`;
      allOps.push({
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
      });
      nextConceptRevision += 1;
    }
  }

  // Partition allOps into bounded ChangePayload batches of <= 250 operations
  const changeBatches: ChangePayload[] = [];
  for (let i = 0; i < allOps.length; i += MAX_CURATION_CART_OPS) {
    const slice = allOps.slice(i, i + MAX_CURATION_CART_OPS);
    changeBatches.push({
      schemaVersion: 2,
      libraryGeneration: params.snapshot.libraryGeneration,
      batchId: `shared-review-batch-${Math.floor(i / MAX_CURATION_CART_OPS) + 1}`,
      baseLibraryRevision: params.snapshot.libraryRevision,
      ops: slice,
    });
  }

  return {
    drafts,
    changeBatches,
    phrasebankItems,
    rejectedTargetIds,
    previewRows,
    totalOperationsCount: allOps.length,
  };
}
