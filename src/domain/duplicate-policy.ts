import {
  classifyReviewGroupSurface,
  REVIEW_GROUP_CASE_POLICY_VERSION,
} from '@/application/review-groups';
import { deepFreeze, type ChangeOp, type ChangePayload } from './changes';
import {
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtected,
  type Concept,
  type ConceptDefinition,
  type ConceptLabel,
  type ConceptLifecycleStatus,
  type CurationDecision,
  type Expression,
  type ExpressionLifecycleStatus,
  type ExpressionRole,
  type LanguageUse,
  type LibrarySnapshot,
} from './schema';

export const DUPLICATE_POLICY_VERSION = 'duplicate-policy-v1' as const;
export const HOMONYM_OVERRIDE_POLICY_VERSION = 'duplicate-homonym-override-v1' as const;
export const HOMONYM_OVERRIDE_DOMAIN_SCOPE = 'homonym-override' as const;

export type DuplicateMatchKind =
  | 'exact'
  | 'safe-case-variant'
  | 'inactive-lifecycle';

export interface DuplicateExpressionMatch {
  readonly expressionId: string;
  readonly conceptId: string;
  readonly text: string;
  readonly language: LanguageUse;
  readonly role: ExpressionRole;
  readonly lifecycleStatus: ExpressionLifecycleStatus;
  readonly revision: number;
  readonly matchKind: DuplicateMatchKind;
  readonly isProtected: boolean;
}

export interface DuplicateConceptMatch {
  readonly conceptId: string;
  readonly conceptRevision: number;
  readonly conceptLifecycleStatus: ConceptLifecycleStatus;
  readonly mergedIntoConceptId: string | null;
  readonly preferredLabel: string;
  readonly labels: readonly ConceptLabel[];
  readonly definitions: readonly ConceptDefinition[];
  readonly subjectFields: readonly string[];
  readonly matchingExpressions: readonly DuplicateExpressionMatch[];
  readonly allExpressions: readonly Expression[];
  readonly hasExactActiveMatch: boolean;
  readonly hasSafeCaseActiveMatch: boolean;
  readonly hasProtectedExpression: boolean;
}

export interface HomonymOverrideIntent {
  readonly confirmed: boolean;
  readonly reason: string;
  readonly libraryGeneration: string;
  readonly baseLibraryRevision: number;
  readonly observedSurface: string;
  readonly language: LanguageUse;
}

export type DuplicatePreflightStatus =
  | 'clear'
  | 'same-concept-exact-duplicate'
  | 'same-concept-case-variant'
  | 'existing-active-collision'
  | 'existing-inactive-collision'
  | 'homonym-override-ready'
  | 'intra-batch-collision';

export interface DuplicatePreflightResult {
  readonly policyVersion: typeof DUPLICATE_POLICY_VERSION;
  readonly casePolicyVersion: typeof REVIEW_GROUP_CASE_POLICY_VERSION;
  readonly status: DuplicatePreflightStatus;
  readonly blocking: boolean;
  readonly canOverrideAsHomonym: boolean;
  readonly normalizedKey: string;
  readonly keyKind: 'exact' | 'en-case-fold' | 'tr-case-fold';
  readonly message: string;
  readonly matchingConcepts: readonly DuplicateConceptMatch[];
  readonly recommendedTargetConceptId: string | null;
}

const TR_ORDINARY_WORD_RE = /^[\p{Ll}\p{Lu}]+$/u;

/**
 * Computes a conservative language- and symbol-aware lookup key for duplicate preflight.
 * - Preserves protected scientific symbols (p53 vs P53, Co vs CO, CD4+ vs CD4++, TNF-α, etc.).
 * - Never applies English case folding to Turkish expressions (preserving I/İ/ı/i).
 */
export function computeConservativeDuplicateKey(
  surface: string,
  language: LanguageUse,
): { readonly kind: 'exact' | 'en-case-fold' | 'tr-case-fold'; readonly canonicalKey: string } {
  const trimmed = surface.trim();
  if (language.kind === 'language' && language.tag === 'tr') {
    const normalizedTr = trimmed.replace(/I\u0307/g, '\u0130').replace(/i\u0307/g, 'i');
    const tokens = normalizedTr.split(/\s+/).filter((t) => t.length > 0);
    if (tokens.length === 0) {
      return { kind: 'exact', canonicalKey: trimmed };
    }
    const allOrdinaryTurkish = tokens.every((tok) => {
      if (!TR_ORDINARY_WORD_RE.test(tok)) return false;
      const chars = Array.from(tok);
      if (chars.length < 2) return false;
      const allLower = chars.every((c) => /\p{Ll}/u.test(c));
      if (allLower) return true;
      const isTitle =
        /\p{Lu}/u.test(chars[0]) && chars.slice(1).every((c) => /\p{Ll}/u.test(c));
      return isTitle;
    });
    if (allOrdinaryTurkish) {
      return {
        kind: 'tr-case-fold',
        canonicalKey: tokens
          .map((t) =>
            t
              .replace(/I\u0307/g, 'i')
              .replace(/\u0130/g, 'i')
              .replace(/I/g, 'ı')
              .toLocaleLowerCase('tr')
              .replace(/\u0307/g, ''),
          )
          .join(' '),
      };
    }
    return { kind: 'exact', canonicalKey: trimmed };
  }

  const classified = classifyReviewGroupSurface(trimmed);
  return {
    kind: classified.familyKind === 'en-ordinary-case' ? 'en-case-fold' : 'exact',
    canonicalKey: classified.normalizedSurface,
  };
}

export function areLanguagesDuplicateCompatible(a: LanguageUse, b: LanguageUse): boolean {
  if (a.kind === 'shared' || b.kind === 'shared') return true;
  if (a.kind === 'undetermined' || b.kind === 'undetermined') return true;
  const familyA = a.tag.startsWith('en') ? 'en' : a.tag;
  const familyB = b.tag.startsWith('en') ? 'en' : b.tag;
  return familyA === familyB;
}

export function isSameExactLanguageAndSurface(
  textA: string,
  langA: LanguageUse,
  textB: string,
  langB: LanguageUse,
): boolean {
  if (textA !== textB) return false;
  return formatLanguageUse(langA) === formatLanguageUse(langB);
}

function resolveConceptPreferredLabel(concept: Concept, expressions: readonly Expression[]): string {
  const activePreferred = expressions.find(
    (e) => e.lifecycleStatus === 'active' && e.role === 'preferred',
  );
  if (activePreferred) return activePreferred.text;
  const anyPreferred = expressions.find((e) => e.role === 'preferred');
  if (anyPreferred) return anyPreferred.text;
  const anyActive = expressions.find((e) => e.lifecycleStatus === 'active');
  if (anyActive) return anyActive.text;
  if (concept.labels.length > 0) return concept.labels[0].text;
  return expressions[0]?.text ?? concept.id.slice(0, 8);
}

/**
 * Evaluates duplicate and homonym collisions against the authoritative snapshot for a
 * candidate creation or expression addition.
 */
export function evaluateCandidateDuplicatePreflight(params: {
  readonly snapshot: LibrarySnapshot;
  readonly mode:
    | { readonly kind: 'create-concept' }
    | { readonly kind: 'add-expression'; readonly targetConceptId: string }
    | { readonly kind: 'edit-expression'; readonly expressionId: string; readonly targetConceptId: string };
  readonly text: string;
  readonly language: LanguageUse;
  readonly homonymOverride?: HomonymOverrideIntent | null;
}): DuplicatePreflightResult {
  const { snapshot, mode, text, language, homonymOverride } = params;
  const trimmed = text.trim();
  const keyInfo = computeConservativeDuplicateKey(trimmed, language);

  if (trimmed.length === 0) {
    return deepFreeze({
      policyVersion: DUPLICATE_POLICY_VERSION,
      casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
      status: 'clear',
      blocking: false,
      canOverrideAsHomonym: false,
      normalizedKey: keyInfo.canonicalKey,
      keyKind: keyInfo.kind,
      message: '',
      matchingConcepts: [],
      recommendedTargetConceptId: null,
    });
  }

  const conceptsById = new Map<string, Concept>(snapshot.concepts.map((c) => [c.id, c]));
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId);
    if (list) list.push(expr);
    else exprsByConcept.set(expr.conceptId, [expr]);
  }

  const excludeExpressionId = mode.kind === 'edit-expression' ? mode.expressionId : null;
  const matchingByConcept = new Map<string, DuplicateExpressionMatch[]>();

  for (const expr of snapshot.expressions) {
    if (excludeExpressionId && expr.id === excludeExpressionId) continue;
    if (!areLanguagesDuplicateCompatible(language, expr.language)) continue;

    const concept = conceptsById.get(expr.conceptId);
    const isConceptActive = concept?.lifecycleStatus === 'active';
    const isExprActive = expr.lifecycleStatus === 'active' && isConceptActive;

    const isExact = expr.text === trimmed;
    let isSafeCase = false;
    if (!isExact && keyInfo.kind !== 'exact') {
      const exprKey = computeConservativeDuplicateKey(expr.text, expr.language);
      if (exprKey.kind === keyInfo.kind && exprKey.canonicalKey === keyInfo.canonicalKey) {
        isSafeCase = true;
      }
    }

    if (!isExact && !isSafeCase) continue;

    const matchKind: DuplicateMatchKind = !isExprActive
      ? 'inactive-lifecycle'
      : isExact
        ? 'exact'
        : 'safe-case-variant';

    const matchEntry: DuplicateExpressionMatch = {
      expressionId: expr.id,
      conceptId: expr.conceptId,
      text: expr.text,
      language: expr.language,
      role: expr.role,
      lifecycleStatus: expr.lifecycleStatus,
      revision: expr.revision,
      matchKind,
      isProtected: isExpressionProtected(expr, snapshot.assertions),
    };

    const existingList = matchingByConcept.get(expr.conceptId);
    if (existingList) existingList.push(matchEntry);
    else matchingByConcept.set(expr.conceptId, [matchEntry]);
  }

  const matchingConcepts: DuplicateConceptMatch[] = [];
  for (const [conceptId, matches] of matchingByConcept.entries()) {
    const concept = conceptsById.get(conceptId);
    if (!concept) continue;
    const allExpressions = [...(exprsByConcept.get(conceptId) ?? [])].sort((a, b) =>
      compareCodeUnits(a.id, b.id),
    );
    const sortedMatches = [...matches].sort((a, b) => compareCodeUnits(a.expressionId, b.expressionId));
    matchingConcepts.push({
      conceptId,
      conceptRevision: concept.revision,
      conceptLifecycleStatus: concept.lifecycleStatus,
      mergedIntoConceptId: concept.mergedIntoConceptId,
      preferredLabel: resolveConceptPreferredLabel(concept, allExpressions),
      labels: concept.labels,
      definitions: concept.definitions,
      subjectFields: concept.subjectFields,
      matchingExpressions: sortedMatches,
      allExpressions,
      hasExactActiveMatch: sortedMatches.some((m) => m.matchKind === 'exact'),
      hasSafeCaseActiveMatch: sortedMatches.some((m) => m.matchKind === 'safe-case-variant'),
      hasProtectedExpression: sortedMatches.some((m) => m.isProtected),
    });
  }

  matchingConcepts.sort((a, b) => {
    if (a.hasExactActiveMatch !== b.hasExactActiveMatch) return a.hasExactActiveMatch ? -1 : 1;
    if (a.hasSafeCaseActiveMatch !== b.hasSafeCaseActiveMatch) {
      return a.hasSafeCaseActiveMatch ? -1 : 1;
    }
    return compareCodeUnits(a.conceptId, b.conceptId);
  });

  if (mode.kind === 'add-expression' || mode.kind === 'edit-expression') {
    const targetConceptMatch = matchingConcepts.find((m) => m.conceptId === mode.targetConceptId);
    if (targetConceptMatch) {
      const exactSameLang = targetConceptMatch.matchingExpressions.find(
        (m) =>
          m.text === trimmed &&
          formatLanguageUse(m.language) === formatLanguageUse(language) &&
          m.lifecycleStatus === 'active',
      );
      if (exactSameLang) {
        return deepFreeze({
          policyVersion: DUPLICATE_POLICY_VERSION,
          casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
          status: 'same-concept-exact-duplicate',
          blocking: true,
          canOverrideAsHomonym: false,
          normalizedKey: keyInfo.canonicalKey,
          keyKind: keyInfo.kind,
          message: `Concept ${mode.targetConceptId.slice(0, 8)} already contains the active expression "${trimmed}" (${formatLanguageUse(language)}). Same-concept exact duplicates are not permitted.`,
          matchingConcepts,
          recommendedTargetConceptId: mode.targetConceptId,
        });
      }

      if (targetConceptMatch.hasSafeCaseActiveMatch) {
        return deepFreeze({
          policyVersion: DUPLICATE_POLICY_VERSION,
          casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
          status: 'same-concept-case-variant',
          blocking: false,
          canOverrideAsHomonym: false,
          normalizedKey: keyInfo.canonicalKey,
          keyKind: keyInfo.kind,
          message: `Concept ${mode.targetConceptId.slice(0, 8)} already has a case variant (${targetConceptMatch.matchingExpressions.map((m) => `"${m.text}"`).join(', ')}). Adding "${trimmed}" will record an explicit case/role variant on the same concept.`,
          matchingConcepts,
          recommendedTargetConceptId: mode.targetConceptId,
        });
      }
    }

    return deepFreeze({
      policyVersion: DUPLICATE_POLICY_VERSION,
      casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
      status: 'clear',
      blocking: false,
      canOverrideAsHomonym: false,
      normalizedKey: keyInfo.canonicalKey,
      keyKind: keyInfo.kind,
      message:
        matchingConcepts.length > 0
          ? `Note: "${trimmed}" also appears on ${matchingConcepts.length} other concept(s) (${matchingConcepts.map((c) => c.conceptId.slice(0, 8)).join(', ')}).`
          : '',
      matchingConcepts,
      recommendedTargetConceptId: mode.targetConceptId,
    });
  }

  // mode.kind === 'create-concept'
  const activeMatches = matchingConcepts.filter(
    (c) => c.hasExactActiveMatch || c.hasSafeCaseActiveMatch,
  );

  if (activeMatches.length > 0) {
    const recommendedTargetConceptId = activeMatches[0].conceptId;
    const validOverride =
      homonymOverride &&
      homonymOverride.confirmed &&
      homonymOverride.reason.trim().length >= 3 &&
      homonymOverride.libraryGeneration === snapshot.libraryGeneration &&
      homonymOverride.baseLibraryRevision === snapshot.libraryRevision &&
      homonymOverride.observedSurface.trim() === trimmed &&
      formatLanguageUse(homonymOverride.language) === formatLanguageUse(language);

    if (validOverride) {
      return deepFreeze({
        policyVersion: DUPLICATE_POLICY_VERSION,
        casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
        status: 'homonym-override-ready',
        blocking: false,
        canOverrideAsHomonym: true,
        normalizedKey: keyInfo.canonicalKey,
        keyKind: keyInfo.kind,
        message: `Reviewed distinct homonym override active for "${trimmed}" (${formatLanguageUse(language)}): "${homonymOverride.reason.trim()}".`,
        matchingConcepts,
        recommendedTargetConceptId,
      });
    }

    const matchSummary = activeMatches
      .map(
        (c) =>
          `${c.preferredLabel} (${c.conceptId.slice(0, 8)}: ${c.matchingExpressions.map((m) => `"${m.text}" [${formatLanguageUse(m.language)} · ${m.role}]`).join(', ')})`,
      )
      .join('; ');

    return deepFreeze({
      policyVersion: DUPLICATE_POLICY_VERSION,
      casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
      status: 'existing-active-collision',
      blocking: true,
      canOverrideAsHomonym: true,
      normalizedKey: keyInfo.canonicalKey,
      keyKind: keyInfo.kind,
      message: `Duplicate prevention: "${trimmed}" matches existing active Lexicon record(s): ${matchSummary}. Link to the existing concept instead, or explicitly confirm a distinct homonym concept with a reviewed reason.`,
      matchingConcepts,
      recommendedTargetConceptId,
    });
  }

  if (matchingConcepts.length > 0) {
    return deepFreeze({
      policyVersion: DUPLICATE_POLICY_VERSION,
      casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
      status: 'existing-inactive-collision',
      blocking: false,
      canOverrideAsHomonym: true,
      normalizedKey: keyInfo.canonicalKey,
      keyKind: keyInfo.kind,
      message: `Historical lifecycle notice: "${trimmed}" matches inactive/archived record(s) (${matchingConcepts.map((c) => `${c.preferredLabel} [${c.conceptLifecycleStatus}]`).join(', ')}).`,
      matchingConcepts,
      recommendedTargetConceptId: matchingConcepts[0].conceptId,
    });
  }

  return deepFreeze({
    policyVersion: DUPLICATE_POLICY_VERSION,
    casePolicyVersion: REVIEW_GROUP_CASE_POLICY_VERSION,
    status: 'clear',
    blocking: false,
    canOverrideAsHomonym: false,
    normalizedKey: keyInfo.canonicalKey,
    keyKind: keyInfo.kind,
    message: '',
    matchingConcepts: [],
    recommendedTargetConceptId: null,
  });
}

/**
 * Creates a canonical `recordCurationDecision` operation binding a reviewed homonym override
 * into the immutable ChangePayload digest without altering historical schema structures.
 */
export function createHomonymOverrideDecisionOp(params: {
  readonly opId: string;
  readonly decisionId: string;
  readonly conceptId: string;
  readonly observedSurface: string;
  readonly language: LanguageUse;
  readonly reason: string;
  readonly nowIso: string;
}): Extract<ChangeOp, { readonly kind: 'recordCurationDecision' }> {
  const trimmedSurface = params.observedSurface.trim();
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 3) {
    throw new Error(
      'Distinct homonym override requires an explicit non-empty review reason (at least 3 characters).',
    );
  }
  const keyInfo = computeConservativeDuplicateKey(trimmedSurface, params.language);
  const langTag =
    params.language.kind === 'language'
      ? params.language.tag === 'tr'
        ? 'tr'
        : 'en'
      : 'en';

  return {
    kind: 'recordCurationDecision',
    opId: params.opId,
    expectedRevision: null,
    decision: {
      id: params.decisionId,
      revision: 0,
      observedSurface: trimmedSurface,
      normalizedKey: keyInfo.canonicalKey,
      domainScope: HOMONYM_OVERRIDE_DOMAIN_SCOPE,
      language: { kind: 'language', tag: langTag },
      conceptId: params.conceptId,
      action: 'accept',
      reason: trimmedReason,
      policyVersion: HOMONYM_OVERRIDE_POLICY_VERSION,
      status: 'active',
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
    },
  };
}

export interface BatchDuplicateVerificationOptions {
  /**
   * When true, creating a new concept whose firstExpression collides with an existing active
   * concept (exact or conservative safe-case in a compatible language) requires a matching
   * `recordCurationDecision` operation with `policyVersion: 'duplicate-homonym-override-v1'`
   * in the same atomic ChangePayload.
   */
  readonly enforceCrossConceptCreateCollision?: boolean;
}

/**
 * Verifies a ChangePayload sequentially against `snapshot` for:
 * 1. Same-concept exact expression duplicates (`addExpression`, `editExpression`, `moveExpression`).
 * 2. Intra-batch duplicate `createConcept` collisions (two `createConcept` ops in the same batch
 *    creating the same exact or safe-case surface in a compatible language without an explicit
 *    homonym override decision op for the second concept).
 * 3. Validity of any `duplicate-homonym-override-v1` `recordCurationDecision` op in the batch.
 * 4. Optional strict cross-concept `createConcept` duplicate prevention unless accompanied by a
 *    valid `duplicate-homonym-override-v1` decision op in the same batch.
 */
const WILDCARD_LANG_BUCKET = '*';
const ALL_LANG_BUCKET = '__all__';

function getDuplicateLanguageBucket(language: LanguageUse): string {
  if (language.kind === 'shared' || language.kind === 'undetermined') {
    return WILDCARD_LANG_BUCKET;
  }
  return language.tag.startsWith('en') ? 'en' : language.tag;
}

export function verifyBatchDuplicatePolicy(
  snapshot: LibrarySnapshot,
  payload: ChangePayload,
  options: BatchDuplicateVerificationOptions = {},
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  // Index homonym override decisions present in this batch by conceptId
  // and detect which active-expression indexes this batch requires.
  const batchHomonymOverridesByConceptId = new Map<string, CurationDecision>();
  const addExpressionConceptIds = new Set<string>();
  let hasCreateConceptOp = false;
  let hasWildcardCreateConceptOp = false;
  let hasSameConceptCheckOp = false;
  let hasExistingExprMutationOp = false;

  for (const op of payload.ops) {
    if (op.kind === 'createConcept') {
      hasCreateConceptOp = true;
      if (
        op.firstExpression.language.kind === 'shared' ||
        op.firstExpression.language.kind === 'undetermined'
      ) {
        hasWildcardCreateConceptOp = true;
      }
    } else if (op.kind === 'addExpression') {
      hasSameConceptCheckOp = true;
      addExpressionConceptIds.add(op.expression.conceptId);
    } else if (
      op.kind === 'editExpression' ||
      op.kind === 'moveExpression' ||
      op.kind === 'setExpressionLifecycle'
    ) {
      hasSameConceptCheckOp = true;
      hasExistingExprMutationOp = true;
    } else if (
      op.kind === 'recordCurationDecision' &&
      op.decision.policyVersion === HOMONYM_OVERRIDE_POLICY_VERSION
    ) {
      if (
        op.decision.domainScope !== HOMONYM_OVERRIDE_DOMAIN_SCOPE ||
        op.decision.action !== 'accept' ||
        !op.decision.conceptId ||
        op.decision.reason.trim().length < 3
      ) {
        return {
          ok: false,
          reason: `Invalid homonym override decision "${op.decision.id}": must specify target conceptId, domainScope "${HOMONYM_OVERRIDE_DOMAIN_SCOPE}", action "accept", and a non-empty reason.`,
        };
      }
      batchHomonymOverridesByConceptId.set(op.decision.conceptId, op.decision);
    }
  }

  const needsSameConceptIndex = hasSameConceptCheckOp;
  const needsStrictIndexes =
    Boolean(options.enforceCrossConceptCreateCollision) && hasCreateConceptOp;
  const needsStrictAllLangBucket = needsStrictIndexes && hasWildcardCreateConceptOp;
  const needsExprsById = needsSameConceptIndex || needsStrictIndexes || hasExistingExprMutationOp;
  const filterSnapshotByAddConceptIds =
    !needsStrictIndexes && !hasExistingExprMutationOp && needsSameConceptIndex;

  // Track active expressions sequentially across the batch
  interface ActiveExprEntry {
    readonly order: number;
    readonly id: string;
    readonly conceptId: string;
    readonly text: string;
    readonly language: LanguageUse;
    readonly lifecycleStatus: ExpressionLifecycleStatus;
  }

  type ConservativeKeyInfo = {
    readonly kind: 'exact' | 'en-case-fold' | 'tr-case-fold';
    readonly canonicalKey: string;
  };

  type BucketValue = string | Set<string>;

  /**
   * Tracks active expressions (on active concepts) in a strict collision bucket.
   * Maintains `first` (min-order entry) and `second` (min-order entry with a different
   * `conceptId` than `first`) so `findEarliestInStrictBucket` is strictly O(1) even when
   * `excludeConceptId` owns many expressions in the same bucket, while preserving exact
   * `exprsById` insertion-order collision selection.
   */
  interface StrictBucket {
    first: ActiveExprEntry;
    second: ActiveExprEntry | null;
    entries: Map<string, ActiveExprEntry> | null;
  }

  const conceptStatusById = new Map<string, ConceptLifecycleStatus>();
  if (needsStrictIndexes) {
    for (const c of snapshot.concepts) {
      conceptStatusById.set(c.id, c.lifecycleStatus);
    }
  }

  const sameConceptExactIndex = new Map<string, BucketValue>();
  const strictExactIndex = new Map<string, StrictBucket>();
  const strictConservativeIndex = new Map<string, StrictBucket>();
  const conservativeKeyByExprId = new Map<string, ConservativeKeyInfo>();
  const exprIdsByConceptId = new Map<string, Set<string>>();

  const addToBucket = (index: Map<string, BucketValue>, key: string, id: string): void => {
    const existing = index.get(key);
    if (existing === undefined) {
      index.set(key, id);
    } else if (typeof existing === 'string') {
      if (existing !== id) {
        index.set(key, new Set([existing, id]));
      }
    } else {
      existing.add(id);
    }
  };

  const removeFromBucket = (index: Map<string, BucketValue>, key: string, id: string): void => {
    const existing = index.get(key);
    if (existing === undefined) return;
    if (typeof existing === 'string') {
      if (existing === id) {
        index.delete(key);
      }
    } else {
      existing.delete(id);
      if (existing.size === 0) {
        index.delete(key);
      } else if (existing.size === 1) {
        for (const remaining of existing) {
          index.set(key, remaining);
        }
      }
    }
  };

  const addToStrictBucket = (
    index: Map<string, StrictBucket>,
    key: string,
    entry: ActiveExprEntry,
  ): void => {
    const bucket = index.get(key);
    if (!bucket) {
      index.set(key, { first: entry, second: null, entries: null });
      return;
    }
    if (!bucket.entries) {
      if (bucket.first.id === entry.id) {
        bucket.first = entry;
        return;
      }
      const entries = new Map<string, ActiveExprEntry>();
      entries.set(bucket.first.id, bucket.first);
      entries.set(entry.id, entry);
      bucket.entries = entries;
    } else {
      bucket.entries.set(entry.id, entry);
    }

    if (entry.order < bucket.first.order) {
      if (entry.conceptId !== bucket.first.conceptId) {
        bucket.second = bucket.first;
      }
      bucket.first = entry;
    } else if (entry.conceptId !== bucket.first.conceptId) {
      if (!bucket.second || entry.order < bucket.second.order) {
        bucket.second = entry;
      }
    }
  };

  const removeFromStrictBucket = (
    index: Map<string, StrictBucket>,
    key: string,
    id: string,
  ): void => {
    const bucket = index.get(key);
    if (!bucket) return;
    if (!bucket.entries) {
      if (bucket.first.id === id) {
        index.delete(key);
      }
      return;
    }
    if (!bucket.entries.delete(id)) return;
    if (bucket.entries.size === 0) {
      index.delete(key);
      return;
    }
    if (bucket.entries.size === 1) {
      for (const remaining of bucket.entries.values()) {
        bucket.first = remaining;
        bucket.second = null;
        bucket.entries = null;
      }
      return;
    }
    if (bucket.first.id === id || bucket.second?.id === id) {
      let first: ActiveExprEntry | null = null;
      let second: ActiveExprEntry | null = null;
      for (const candidate of bucket.entries.values()) {
        if (!first || candidate.order < first.order) {
          if (first && candidate.conceptId !== first.conceptId) {
            second = first;
          }
          first = candidate;
        } else if (candidate.conceptId !== first.conceptId) {
          if (!second || candidate.order < second.order) {
            second = candidate;
          }
        }
      }
      if (first) {
        bucket.first = first;
        bucket.second = second;
      }
    }
  };

  const trackConceptExpr = (conceptId: string, exprId: string): void => {
    if (!needsStrictIndexes) return;
    let set = exprIdsByConceptId.get(conceptId);
    if (!set) {
      set = new Set<string>();
      exprIdsByConceptId.set(conceptId, set);
    }
    set.add(exprId);
  };

  const untrackConceptExpr = (conceptId: string, exprId: string): void => {
    if (!needsStrictIndexes) return;
    const set = exprIdsByConceptId.get(conceptId);
    if (!set) return;
    set.delete(exprId);
    if (set.size === 0) {
      exprIdsByConceptId.delete(conceptId);
    }
  };

  const makeSameConceptExactKey = (
    conceptId: string,
    language: LanguageUse,
    text: string,
  ): string => `${formatLanguageUse(language)}\0${conceptId.length}:${conceptId}\0${text}`;

  const makeStrictExactKey = (bucket: string, text: string): string => `${bucket}\0${text}`;

  const makeStrictConservativeKey = (
    bucket: string,
    kind: 'en-case-fold' | 'tr-case-fold',
    canonicalKey: string,
  ): string => `${bucket}\0${kind}\0${canonicalKey}`;

  const indexStrictExpression = (
    entry: ActiveExprEntry,
    precomputedKey?: ConservativeKeyInfo,
  ): void => {
    if (!needsStrictIndexes) return;
    if (entry.lifecycleStatus !== 'active') return;
    if (conceptStatusById.get(entry.conceptId) !== 'active') return;

    const langBucket = getDuplicateLanguageBucket(entry.language);
    addToStrictBucket(strictExactIndex, makeStrictExactKey(langBucket, entry.text), entry);
    if (needsStrictAllLangBucket) {
      addToStrictBucket(strictExactIndex, makeStrictExactKey(ALL_LANG_BUCKET, entry.text), entry);
    }
    const keyInfo = precomputedKey ?? computeConservativeDuplicateKey(entry.text, entry.language);
    if (keyInfo.kind !== 'exact') {
      conservativeKeyByExprId.set(entry.id, keyInfo);
      addToStrictBucket(
        strictConservativeIndex,
        makeStrictConservativeKey(langBucket, keyInfo.kind, keyInfo.canonicalKey),
        entry,
      );
      if (needsStrictAllLangBucket) {
        addToStrictBucket(
          strictConservativeIndex,
          makeStrictConservativeKey(ALL_LANG_BUCKET, keyInfo.kind, keyInfo.canonicalKey),
          entry,
        );
      }
    } else {
      conservativeKeyByExprId.delete(entry.id);
    }
  };

  const unindexStrictExpression = (entry: ActiveExprEntry): void => {
    if (!needsStrictIndexes) return;
    if (entry.lifecycleStatus !== 'active') return;

    const langBucket = getDuplicateLanguageBucket(entry.language);
    removeFromStrictBucket(strictExactIndex, makeStrictExactKey(langBucket, entry.text), entry.id);
    if (needsStrictAllLangBucket) {
      removeFromStrictBucket(
        strictExactIndex,
        makeStrictExactKey(ALL_LANG_BUCKET, entry.text),
        entry.id,
      );
    }
    const keyInfo = conservativeKeyByExprId.get(entry.id);
    if (keyInfo && keyInfo.kind !== 'exact') {
      conservativeKeyByExprId.delete(entry.id);
      removeFromStrictBucket(
        strictConservativeIndex,
        makeStrictConservativeKey(langBucket, keyInfo.kind, keyInfo.canonicalKey),
        entry.id,
      );
      if (needsStrictAllLangBucket) {
        removeFromStrictBucket(
          strictConservativeIndex,
          makeStrictConservativeKey(ALL_LANG_BUCKET, keyInfo.kind, keyInfo.canonicalKey),
          entry.id,
        );
      }
    }
  };

  const indexExpression = (
    entry: ActiveExprEntry,
    precomputedKey?: ConservativeKeyInfo,
  ): void => {
    if (entry.lifecycleStatus !== 'active') return;
    if (needsSameConceptIndex) {
      addToBucket(
        sameConceptExactIndex,
        makeSameConceptExactKey(entry.conceptId, entry.language, entry.text),
        entry.id,
      );
    }
    if (needsStrictIndexes) {
      indexStrictExpression(entry, precomputedKey);
    }
  };

  const unindexExpression = (entry: ActiveExprEntry): void => {
    if (entry.lifecycleStatus !== 'active') return;
    if (needsSameConceptIndex) {
      removeFromBucket(
        sameConceptExactIndex,
        makeSameConceptExactKey(entry.conceptId, entry.language, entry.text),
        entry.id,
      );
    }
    if (needsStrictIndexes && conceptStatusById.get(entry.conceptId) === 'active') {
      unindexStrictExpression(entry);
    }
  };

  let nextExprOrder = 0;
  const exprsById = new Map<string, ActiveExprEntry>();
  if (needsExprsById) {
    for (const e of snapshot.expressions) {
      if (filterSnapshotByAddConceptIds && !addExpressionConceptIds.has(e.conceptId)) {
        continue;
      }
      const prev = exprsById.get(e.id);
      if (prev) {
        unindexExpression(prev);
        if (prev.conceptId !== e.conceptId) {
          untrackConceptExpr(prev.conceptId, prev.id);
        }
      }
      const entry: ActiveExprEntry = {
        order: prev ? prev.order : nextExprOrder++,
        id: e.id,
        conceptId: e.conceptId,
        text: e.text,
        language: e.language,
        lifecycleStatus: e.lifecycleStatus,
      };
      exprsById.set(e.id, entry);
      trackConceptExpr(entry.conceptId, entry.id);
      indexExpression(entry);
    }
  }

  const setConceptStatus = (conceptId: string, nextStatus: ConceptLifecycleStatus): void => {
    if (!needsStrictIndexes) return;
    const wasActive = conceptStatusById.get(conceptId) === 'active';
    const isActive = nextStatus === 'active';
    conceptStatusById.set(conceptId, nextStatus);
    if (wasActive === isActive) return;
    const conceptExprIds = exprIdsByConceptId.get(conceptId);
    if (!conceptExprIds) return;
    for (const exprId of conceptExprIds) {
      const entry = exprsById.get(exprId);
      if (!entry || entry.lifecycleStatus !== 'active') continue;
      if (isActive) {
        indexStrictExpression(entry);
      } else {
        unindexStrictExpression(entry);
      }
    }
  };

  // Track concepts created within this batch to prevent accidental intra-batch duplicate concepts
  interface CreatedInBatchEntry {
    order: number;
    conceptId: string;
    text: string;
  }

  let createdOrder = 0;
  const createdConceptIds = new Set<string>();
  const createdByExact = new Map<string, CreatedInBatchEntry>();
  const createdByConservativeKey = new Map<string, CreatedInBatchEntry>();

  const recordCreatedInBatch = (
    conceptId: string,
    trimmed: string,
    language: LanguageUse,
    keyInfo: ConservativeKeyInfo,
  ): void => {
    createdConceptIds.add(conceptId);
    const entry: CreatedInBatchEntry = {
      order: createdOrder++,
      conceptId,
      text: trimmed,
    };
    const langBucket = getDuplicateLanguageBucket(language);
    const exactFamilyKey = makeStrictExactKey(langBucket, trimmed);
    if (!createdByExact.has(exactFamilyKey)) createdByExact.set(exactFamilyKey, entry);
    if (hasWildcardCreateConceptOp) {
      const exactAllKey = makeStrictExactKey(ALL_LANG_BUCKET, trimmed);
      if (!createdByExact.has(exactAllKey)) createdByExact.set(exactAllKey, entry);
    }

    if (keyInfo.kind !== 'exact') {
      const consFamilyKey = makeStrictConservativeKey(
        langBucket,
        keyInfo.kind,
        keyInfo.canonicalKey,
      );
      if (!createdByConservativeKey.has(consFamilyKey)) {
        createdByConservativeKey.set(consFamilyKey, entry);
      }
      if (hasWildcardCreateConceptOp) {
        const consAllKey = makeStrictConservativeKey(
          ALL_LANG_BUCKET,
          keyInfo.kind,
          keyInfo.canonicalKey,
        );
        if (!createdByConservativeKey.has(consAllKey)) {
          createdByConservativeKey.set(consAllKey, entry);
        }
      }
    }
  };

  const findIntraBatchCollision = (
    trimmed: string,
    language: LanguageUse,
    keyInfo: ConservativeKeyInfo,
  ): CreatedInBatchEntry | null => {
    const langBucket = getDuplicateLanguageBucket(language);
    let earliest: CreatedInBatchEntry | null = null;
    const consider = (candidate: CreatedInBatchEntry | undefined): void => {
      if (candidate && (!earliest || candidate.order < earliest.order)) {
        earliest = candidate;
      }
    };

    if (langBucket === WILDCARD_LANG_BUCKET) {
      consider(createdByExact.get(makeStrictExactKey(ALL_LANG_BUCKET, trimmed)));
      if (keyInfo.kind !== 'exact') {
        consider(
          createdByConservativeKey.get(
            makeStrictConservativeKey(ALL_LANG_BUCKET, keyInfo.kind, keyInfo.canonicalKey),
          ),
        );
      }
    } else {
      consider(createdByExact.get(makeStrictExactKey(langBucket, trimmed)));
      consider(createdByExact.get(makeStrictExactKey(WILDCARD_LANG_BUCKET, trimmed)));
      if (keyInfo.kind !== 'exact') {
        consider(
          createdByConservativeKey.get(
            makeStrictConservativeKey(langBucket, keyInfo.kind, keyInfo.canonicalKey),
          ),
        );
        consider(
          createdByConservativeKey.get(
            makeStrictConservativeKey(WILDCARD_LANG_BUCKET, keyInfo.kind, keyInfo.canonicalKey),
          ),
        );
      }
    }

    return earliest;
  };

  const findEarliestInStrictBucket = (
    bucket: StrictBucket | undefined,
    excludeConceptId?: string,
  ): ActiveExprEntry | null => {
    if (!bucket) return null;
    if (!excludeConceptId || bucket.first.conceptId !== excludeConceptId) {
      return bucket.first;
    }
    return bucket.second;
  };

  const hasExistingActiveCollision = (
    text: string,
    language: LanguageUse,
    excludeConceptId?: string,
    precomputedKey?: ConservativeKeyInfo,
  ): ActiveExprEntry | null => {
    const trimmed = text.trim();
    const keyInfo = precomputedKey ?? computeConservativeDuplicateKey(trimmed, language);
    const langBucket = getDuplicateLanguageBucket(language);
    let earliest: ActiveExprEntry | null = null;
    const consider = (candidate: ActiveExprEntry | null): void => {
      if (candidate && (!earliest || candidate.order < earliest.order)) {
        earliest = candidate;
      }
    };

    if (langBucket === WILDCARD_LANG_BUCKET) {
      consider(
        findEarliestInStrictBucket(
          strictExactIndex.get(makeStrictExactKey(ALL_LANG_BUCKET, trimmed)),
          excludeConceptId,
        ),
      );
      if (keyInfo.kind !== 'exact') {
        consider(
          findEarliestInStrictBucket(
            strictConservativeIndex.get(
              makeStrictConservativeKey(ALL_LANG_BUCKET, keyInfo.kind, keyInfo.canonicalKey),
            ),
            excludeConceptId,
          ),
        );
      }
      return earliest;
    }

    consider(
      findEarliestInStrictBucket(
        strictExactIndex.get(makeStrictExactKey(langBucket, trimmed)),
        excludeConceptId,
      ),
    );
    consider(
      findEarliestInStrictBucket(
        strictExactIndex.get(makeStrictExactKey(WILDCARD_LANG_BUCKET, trimmed)),
        excludeConceptId,
      ),
    );

    if (keyInfo.kind !== 'exact') {
      consider(
        findEarliestInStrictBucket(
          strictConservativeIndex.get(
            makeStrictConservativeKey(langBucket, keyInfo.kind, keyInfo.canonicalKey),
          ),
          excludeConceptId,
        ),
      );
      consider(
        findEarliestInStrictBucket(
          strictConservativeIndex.get(
            makeStrictConservativeKey(WILDCARD_LANG_BUCKET, keyInfo.kind, keyInfo.canonicalKey),
          ),
          excludeConceptId,
        ),
      );
    }

    return earliest;
  };

  const hasSameConceptExactActiveDuplicate = (
    conceptId: string,
    text: string,
    language: LanguageUse,
    excludeExpressionId?: string,
  ): ActiveExprEntry | null => {
    const trimmed = text.trim();
    const bucket = sameConceptExactIndex.get(
      makeSameConceptExactKey(conceptId, language, trimmed),
    );
    if (bucket === undefined) return null;
    if (typeof bucket === 'string') {
      if (excludeExpressionId && bucket === excludeExpressionId) return null;
      return exprsById.get(bucket) ?? null;
    }
    for (const exprId of bucket) {
      if (excludeExpressionId && exprId === excludeExpressionId) continue;
      return exprsById.get(exprId) ?? null;
    }
    return null;
  };

  for (const op of payload.ops) {
    if (op.kind === 'createConcept') {
      const expr = op.firstExpression;
      const trimmed = expr.text.trim();
      const keyInfo = computeConservativeDuplicateKey(trimmed, expr.language);
      const overrideDecision = batchHomonymOverridesByConceptId.get(op.concept.id);

      if (overrideDecision) {
        if (overrideDecision.observedSurface.trim() !== trimmed) {
          return {
            ok: false,
            reason: `Homonym override decision surface "${overrideDecision.observedSurface}" does not match created concept expression "${trimmed}".`,
          };
        }
      }

      // Check intra-batch collision against earlier createConcept ops in the same batch
      const intraBatchMatch = findIntraBatchCollision(trimmed, expr.language, keyInfo);

      if (intraBatchMatch && !overrideDecision) {
        return {
          ok: false,
          reason: `Intra-batch duplicate concept prevention: "${trimmed}" collides with earlier concept "${intraBatchMatch.text}" (${intraBatchMatch.conceptId.slice(0, 8)}) in the same batch without an explicit homonym override decision.`,
        };
      }

      if (options.enforceCrossConceptCreateCollision) {
        const existingMatch = hasExistingActiveCollision(
          trimmed,
          expr.language,
          op.concept.id,
          keyInfo,
        );
        if (existingMatch && !overrideDecision) {
          return {
            ok: false,
            reason: `Duplicate concept prevention: "${trimmed}" matches existing active expression "${existingMatch.text}" on concept ${existingMatch.conceptId.slice(0, 8)}. Link to the existing concept or include a reviewed homonym override decision.`,
          };
        }
      }

      if (needsStrictIndexes) {
        setConceptStatus(op.concept.id, op.concept.lifecycleStatus);
      }
      if (needsExprsById) {
        const prevExpr = exprsById.get(expr.id);
        if (prevExpr) {
          unindexExpression(prevExpr);
          if (prevExpr.conceptId !== op.concept.id) {
            untrackConceptExpr(prevExpr.conceptId, prevExpr.id);
          }
        }
        const createdEntry: ActiveExprEntry = {
          order: prevExpr ? prevExpr.order : nextExprOrder++,
          id: expr.id,
          conceptId: op.concept.id,
          text: trimmed,
          language: expr.language,
          lifecycleStatus: expr.lifecycleStatus,
        };
        exprsById.set(expr.id, createdEntry);
        trackConceptExpr(createdEntry.conceptId, createdEntry.id);
        indexExpression(createdEntry, keyInfo);
      }
      recordCreatedInBatch(op.concept.id, trimmed, expr.language, keyInfo);
    } else if (op.kind === 'addExpression') {
      const expr = op.expression;
      const sameConceptDup = hasSameConceptExactActiveDuplicate(
        expr.conceptId,
        expr.text,
        expr.language,
        expr.id,
      );
      if (sameConceptDup) {
        return {
          ok: false,
          reason: `Same-concept exact duplicate rejected: concept ${expr.conceptId.slice(0, 8)} already has active expression "${expr.text}" (${formatLanguageUse(expr.language)}).`,
        };
      }
      const prevExpr = exprsById.get(expr.id);
      if (prevExpr) {
        unindexExpression(prevExpr);
        if (prevExpr.conceptId !== expr.conceptId) {
          untrackConceptExpr(prevExpr.conceptId, prevExpr.id);
        }
      }
      const addedEntry: ActiveExprEntry = {
        order: prevExpr ? prevExpr.order : nextExprOrder++,
        id: expr.id,
        conceptId: expr.conceptId,
        text: expr.text.trim(),
        language: expr.language,
        lifecycleStatus: expr.lifecycleStatus,
      };
      exprsById.set(expr.id, addedEntry);
      trackConceptExpr(addedEntry.conceptId, addedEntry.id);
      indexExpression(addedEntry);
    } else if (op.kind === 'editExpression') {
      const existing = exprsById.get(op.id);
      if (existing) {
        const sameConceptDup = hasSameConceptExactActiveDuplicate(
          existing.conceptId,
          op.text,
          op.language,
          op.id,
        );
        if (sameConceptDup) {
          return {
            ok: false,
            reason: `Same-concept exact duplicate rejected: concept ${existing.conceptId.slice(0, 8)} already has another active expression "${op.text}" (${formatLanguageUse(op.language)}).`,
          };
        }
        unindexExpression(existing);
        const updatedEntry: ActiveExprEntry = {
          order: existing.order,
          id: existing.id,
          conceptId: existing.conceptId,
          text: op.text.trim(),
          language: op.language,
          lifecycleStatus: existing.lifecycleStatus,
        };
        exprsById.set(op.id, updatedEntry);
        indexExpression(updatedEntry);
      }
    } else if (op.kind === 'moveExpression') {
      const existing = exprsById.get(op.expressionId);
      if (existing) {
        const sameConceptDup = hasSameConceptExactActiveDuplicate(
          op.toConceptId,
          existing.text,
          existing.language,
          existing.id,
        );
        if (sameConceptDup) {
          return {
            ok: false,
            reason: `Cannot move expression "${existing.text}" to concept ${op.toConceptId.slice(0, 8)} because that concept already has an active expression with identical text and language.`,
          };
        }
        unindexExpression(existing);
        if (existing.conceptId !== op.toConceptId) {
          untrackConceptExpr(existing.conceptId, existing.id);
        }
        const updatedEntry: ActiveExprEntry = {
          ...existing,
          conceptId: op.toConceptId,
        };
        exprsById.set(op.expressionId, updatedEntry);
        trackConceptExpr(updatedEntry.conceptId, updatedEntry.id);
        indexExpression(updatedEntry);
      }
    } else if (op.kind === 'setExpressionLifecycle') {
      const existing = exprsById.get(op.id);
      if (existing) {
        if (op.lifecycleStatus === 'active') {
          const sameConceptDup = hasSameConceptExactActiveDuplicate(
            existing.conceptId,
            existing.text,
            existing.language,
            existing.id,
          );
          if (sameConceptDup) {
            return {
              ok: false,
              reason: `Cannot reactivate expression "${existing.text}" on concept ${existing.conceptId.slice(0, 8)} because an identical active expression already exists on that concept.`,
            };
          }
        }
        unindexExpression(existing);
        const updatedEntry: ActiveExprEntry = {
          ...existing,
          lifecycleStatus: op.lifecycleStatus,
        };
        exprsById.set(op.id, updatedEntry);
        indexExpression(updatedEntry);
      }
    } else if (op.kind === 'setConceptLifecycle') {
      if (needsStrictIndexes) {
        setConceptStatus(op.id, op.lifecycleStatus);
      }
    }
  }

  for (const [overrideConceptId] of batchHomonymOverridesByConceptId) {
    if (!createdConceptIds.has(overrideConceptId)) {
      return {
        ok: false,
        reason: `Homonym override decision references concept "${overrideConceptId}" which is not created in this batch.`,
      };
    }
  }

  return { ok: true };
}

// --- Lexicon Duplicate Review Projection (PR03) ---

export type LexiconDuplicateClusterKind =
  | 'same-concept-exact-duplicate'
  | 'cross-concept-exact-duplicate'
  | 'safe-case-variant-cluster'
  | 'historical-inactive-duplicate';

export interface LexiconDuplicateClusterConceptEntry {
  readonly concept: Concept;
  readonly preferredLabel: string;
  readonly matchingExpressions: readonly DuplicateExpressionMatch[];
  readonly allExpressions: readonly Expression[];
  readonly hasProtectedExpression: boolean;
}

export interface LexiconDuplicateCluster {
  readonly clusterId: string;
  readonly canonicalKey: string;
  readonly displaySurface: string;
  readonly kind: LexiconDuplicateClusterKind;
  readonly hasActiveRecords: boolean;
  readonly hasInactiveRecords: boolean;
  readonly hasProtectedExpressions: boolean;
  readonly reviewedHomonymDecisions: readonly CurationDecision[];
  readonly concepts: readonly LexiconDuplicateClusterConceptEntry[];
  readonly totalMatchingExpressions: number;
}

export interface LexiconDuplicateReviewSummary {
  readonly policyVersion: typeof DUPLICATE_POLICY_VERSION;
  readonly libraryRevision: number;
  readonly clusters: readonly LexiconDuplicateCluster[];
  readonly counts: {
    readonly totalClusters: number;
    readonly sameConceptDuplicateClusters: number;
    readonly crossConceptExactClusters: number;
    readonly safeCaseVariantClusters: number;
    readonly historicalInactiveClusters: number;
    readonly reviewedHomonymClusters: number;
  };
}

/**
 * Pure read-only O(N) projection of duplicate and case-variant concepts/expressions
 * across the Lexicon snapshot for human-reviewed remediation (merge, move, archive, or
 * homonym documentation).
 */
export function projectLexiconDuplicateReview(
  snapshot: LibrarySnapshot,
): LexiconDuplicateReviewSummary {
  const conceptsById = new Map<string, Concept>(snapshot.concepts.map((c) => [c.id, c]));
  const allExprsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    const list = allExprsByConcept.get(expr.conceptId);
    if (list) list.push(expr);
    else allExprsByConcept.set(expr.conceptId, [expr]);
  }

  // Group expressions by conservative duplicate key (canonicalKey)
  const exprsByKey = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    const keyInfo = computeConservativeDuplicateKey(expr.text, expr.language);
    const bucketKey = `${keyInfo.kind}:${keyInfo.canonicalKey}`;
    const list = exprsByKey.get(bucketKey);
    if (list) list.push(expr);
    else exprsByKey.set(bucketKey, [expr]);
  }

  // Index active homonym override decisions by normalizedKey
  const homonymDecisionsByKey = new Map<string, CurationDecision[]>();
  for (const dec of snapshot.decisions) {
    if (
      dec.status === 'active' &&
      (dec.domainScope === HOMONYM_OVERRIDE_DOMAIN_SCOPE ||
        dec.policyVersion === HOMONYM_OVERRIDE_POLICY_VERSION)
    ) {
      const list = homonymDecisionsByKey.get(dec.normalizedKey);
      if (list) list.push(dec);
      else homonymDecisionsByKey.set(dec.normalizedKey, [dec]);
    }
  }

  const clusters: LexiconDuplicateCluster[] = [];
  let sameConceptDuplicateClusters = 0;
  let crossConceptExactClusters = 0;
  let safeCaseVariantClusters = 0;
  let historicalInactiveClusters = 0;
  let reviewedHomonymClusters = 0;

  for (const [bucketKey, bucketExprs] of exprsByKey.entries()) {
    if (bucketExprs.length < 2) continue;

    const colonIdx = bucketKey.indexOf(':');
    const canonicalKey = colonIdx >= 0 ? bucketKey.slice(colonIdx + 1) : bucketKey;

    // Group bucket expressions by conceptId
    const byConcept = new Map<string, Expression[]>();
    for (const expr of bucketExprs) {
      const list = byConcept.get(expr.conceptId);
      if (list) list.push(expr);
      else byConcept.set(expr.conceptId, [expr]);
    }

    // Determine exact surface counts and active status
    const distinctSurfaces = new Set<string>();
    let hasActiveRecords = false;
    let hasInactiveRecords = false;
    let hasSameConceptExactDup = false;

    for (const [cid, cExprs] of byConcept.entries()) {
      const concept = conceptsById.get(cid);
      const isConceptActive = concept?.lifecycleStatus === 'active';
      const seenSurfaceLang = new Set<string>();
      for (const e of cExprs) {
        distinctSurfaces.add(e.text);
        const isActive = isConceptActive && e.lifecycleStatus === 'active';
        if (isActive) hasActiveRecords = true;
        else hasInactiveRecords = true;

        const slKey = `${e.text}\u0000${formatLanguageUse(e.language)}`;
        if (seenSurfaceLang.has(slKey)) {
          hasSameConceptExactDup = true;
        }
        seenSurfaceLang.add(slKey);
      }
    }

    // Determine if exact surface is shared across >= 2 concepts
    const conceptsByExactSurface = new Map<string, Set<string>>();
    for (const expr of bucketExprs) {
      let cSet = conceptsByExactSurface.get(expr.text);
      if (!cSet) {
        cSet = new Set<string>();
        conceptsByExactSurface.set(expr.text, cSet);
      }
      cSet.add(expr.conceptId);
    }
    const hasCrossConceptExact = Array.from(conceptsByExactSurface.values()).some(
      (set) => set.size > 1,
    );

    let kind: LexiconDuplicateClusterKind;
    if (!hasActiveRecords) {
      kind = 'historical-inactive-duplicate';
      historicalInactiveClusters += 1;
    } else if (hasSameConceptExactDup) {
      kind = 'same-concept-exact-duplicate';
      sameConceptDuplicateClusters += 1;
    } else if (hasCrossConceptExact) {
      kind = 'cross-concept-exact-duplicate';
      crossConceptExactClusters += 1;
    } else {
      kind = 'safe-case-variant-cluster';
      safeCaseVariantClusters += 1;
    }

    // Choose deterministic display surface (most frequent active exact surface, then code-unit order)
    const surfaceCounts = new Map<string, number>();
    for (const expr of bucketExprs) {
      surfaceCounts.set(expr.text, (surfaceCounts.get(expr.text) ?? 0) + 1);
    }
    const sortedSurfaces = Array.from(surfaceCounts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return compareCodeUnits(a[0], b[0]);
    });
    const displaySurface = sortedSurfaces[0]?.[0] ?? canonicalKey;

    const conceptEntries: LexiconDuplicateClusterConceptEntry[] = [];
    let clusterProtected = false;

    for (const [cid, cExprs] of byConcept.entries()) {
      const concept = conceptsById.get(cid);
      if (!concept) continue;
      const allExpressions = [...(allExprsByConcept.get(cid) ?? [])].sort((a, b) =>
        compareCodeUnits(a.id, b.id),
      );
      const matchingExpressions: DuplicateExpressionMatch[] = [...cExprs]
        .sort((a, b) => compareCodeUnits(a.id, b.id))
        .map((e) => {
          const isProtected = isExpressionProtected(e, snapshot.assertions);
          if (isProtected) clusterProtected = true;
          const isActive = concept.lifecycleStatus === 'active' && e.lifecycleStatus === 'active';
          const matchKind: DuplicateMatchKind = !isActive
            ? 'inactive-lifecycle'
            : e.text === displaySurface
              ? 'exact'
              : 'safe-case-variant';
          return {
            expressionId: e.id,
            conceptId: cid,
            text: e.text,
            language: e.language,
            role: e.role,
            lifecycleStatus: e.lifecycleStatus,
            revision: e.revision,
            matchKind,
            isProtected,
          };
        });

      conceptEntries.push({
        concept,
        preferredLabel: resolveConceptPreferredLabel(concept, allExpressions),
        matchingExpressions,
        allExpressions,
        hasProtectedExpression: matchingExpressions.some((m) => m.isProtected),
      });
    }

    conceptEntries.sort((a, b) => compareCodeUnits(a.concept.id, b.concept.id));

    const reviewedHomonymDecisions = [
      ...(homonymDecisionsByKey.get(canonicalKey) ?? []),
      ...(homonymDecisionsByKey.get(displaySurface.toLowerCase()) ?? []),
    ].filter(
      (dec, idx, arr) =>
        arr.findIndex((other) => other.id === dec.id) === idx &&
        (!dec.conceptId || byConcept.has(dec.conceptId)),
    );

    if (reviewedHomonymDecisions.length > 0) {
      reviewedHomonymClusters += 1;
    }

    clusters.push({
      clusterId: `dup-cluster:${bucketKey}`,
      canonicalKey,
      displaySurface,
      kind,
      hasActiveRecords,
      hasInactiveRecords,
      hasProtectedExpressions: clusterProtected,
      reviewedHomonymDecisions,
      concepts: conceptEntries,
      totalMatchingExpressions: bucketExprs.length,
    });
  }

  clusters.sort((a, b) => {
    if (a.hasActiveRecords !== b.hasActiveRecords) return a.hasActiveRecords ? -1 : 1;
    const kindOrder: Record<LexiconDuplicateClusterKind, number> = {
      'same-concept-exact-duplicate': 0,
      'cross-concept-exact-duplicate': 1,
      'safe-case-variant-cluster': 2,
      'historical-inactive-duplicate': 3,
    };
    if (kindOrder[a.kind] !== kindOrder[b.kind]) {
      return kindOrder[a.kind] - kindOrder[b.kind];
    }
    return compareCodeUnits(a.displaySurface, b.displaySurface);
  });

  return deepFreeze({
    policyVersion: DUPLICATE_POLICY_VERSION,
    libraryRevision: snapshot.libraryRevision,
    clusters,
    counts: {
      totalClusters: clusters.length,
      sameConceptDuplicateClusters,
      crossConceptExactClusters,
      safeCaseVariantClusters,
      historicalInactiveClusters,
      reviewedHomonymClusters,
    },
  });
}
