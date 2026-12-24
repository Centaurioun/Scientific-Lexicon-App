import {
  activeCanonicalExpressions,
  compareCodeUnits,
  isConceptActive,
  isExpressionProtected,
  parseLibrarySnapshot,
  type AssertionStatus,
  type ConceptLifecycleStatus,
  type ExpressionLifecycleStatus,
  type ExpressionRole,
  type LibrarySnapshot,
} from '@/domain/schema';

export const QUALITY_INSPECTOR_PAGE_SIZE = 50;

const FORMULA_TRIGGER_REGEX = /^[ \t\r\n]*[=+\-@\t\r\n]/;

export function hasFormulaLeadingChar(text: string): boolean {
  if (!text) return false;
  return FORMULA_TRIGGER_REGEX.test(text);
}

export type ConceptCoverageFlag =
  | 'EMPTY_CONCEPT'
  | 'MISSING_EN_EXPRESSION'
  | 'MISSING_TR_EXPRESSION'
  | 'NO_PREFERRED_EXPRESSION';

export type ExpressionAdvisoryFlag =
  | 'UNDETERMINED_LANGUAGE'
  | 'UNSPECIFIED_ROLE'
  | 'FORMULA_LEADING_TEXT'
  | 'EXTERIOR_OR_REPEATED_WHITESPACE'
  | 'REPEATED_PUNCTUATION';

export type QualityLanguageCategory = 'en' | 'tr' | 'shared' | 'undetermined';

export interface ExactSameConceptDuplicateItem {
  conceptId: string;
  text: string;
  language: QualityLanguageCategory;
  role: ExpressionRole;
  expressionIds: string[];
  lifecycleStatus: ConceptLifecycleStatus;
  expressionLifecycleStatuses: Record<string, ExpressionLifecycleStatus>;
}

export interface HomonymGroupItem {
  surface: string;
  conceptIds: string[];
  expressionCount: number;
  isError: false;
  lifecycleStatus: ConceptLifecycleStatus;
  conceptLifecycleStatuses: Record<string, ConceptLifecycleStatus>;
  expressionLifecycleStatuses: ExpressionLifecycleStatus[];
}

export interface ConceptCoverageItem {
  conceptId: string;
  lifecycleStatus: ConceptLifecycleStatus;
  expressionCount: number;
  enCount: number;
  trCount: number;
  sharedCount: number;
  undeterminedCount: number;
  preferredCount: number;
  flags: ConceptCoverageFlag[];
}

export interface ExpressionAdvisoryItem {
  expressionId: string;
  conceptId: string;
  text: string;
  language: QualityLanguageCategory;
  role: ExpressionRole;
  lifecycleStatus: ExpressionLifecycleStatus;
  conceptLifecycleStatus: ConceptLifecycleStatus;
  flags: ExpressionAdvisoryFlag[];
}

export interface ProtectedExpressionItem {
  expressionId: string;
  conceptId: string;
  text: string;
  assertionId: string;
  actor: string;
  assertedAt: string;
  lifecycleStatus: ExpressionLifecycleStatus;
  conceptLifecycleStatus: ConceptLifecycleStatus;
  assertionStatus: AssertionStatus;
}

export interface ReferentialIntegrityStatus {
  status: 'valid' | 'invalid-fail-closed';
  errorMessage: string | null;
}

export interface InspectLibraryQualityOptions {
  includeInactive?: boolean;
}

export interface LibraryQualityReport {
  libraryRevision: number;
  totalConcepts: number;
  totalExpressions: number;
  activeConcepts: number;
  activeExpressions: number;
  includeInactive: boolean;
  referentialIntegrity: ReferentialIntegrityStatus;
  exactSameConceptDuplicates: ExactSameConceptDuplicateItem[];
  homonymGroups: HomonymGroupItem[];
  conceptCoverageItems: ConceptCoverageItem[];
  expressionAdvisoryItems: ExpressionAdvisoryItem[];
  protectedExpressionItems: ProtectedExpressionItem[];
}

export interface PaginatedQualityPage<T> {
  items: T[];
  currentPage: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

function getLanguageKey(
  lang: LibrarySnapshot['expressions'][number]['language']
): QualityLanguageCategory {
  if (lang.kind === 'shared') return 'shared';
  if (lang.kind === 'undetermined') return 'undetermined';
  if (lang.tag === 'tr') return 'tr';
  return 'en';
}

export function inspectLibraryQuality(
  rawSnapshot: unknown,
  options: InspectLibraryQualityOptions = {}
): LibraryQualityReport {
  const includeInactive = options.includeInactive === true;

  let snapshot: LibrarySnapshot;
  try {
    snapshot = parseLibrarySnapshot(rawSnapshot);
  } catch (err) {
    const fallbackRev =
      typeof rawSnapshot === 'object' &&
      rawSnapshot !== null &&
      'libraryRevision' in rawSnapshot &&
      typeof (rawSnapshot as { libraryRevision?: unknown }).libraryRevision === 'number'
        ? (rawSnapshot as { libraryRevision: number }).libraryRevision
        : 0;
    return {
      libraryRevision: fallbackRev,
      totalConcepts: 0,
      totalExpressions: 0,
      activeConcepts: 0,
      activeExpressions: 0,
      includeInactive,
      referentialIntegrity: {
        status: 'invalid-fail-closed',
        errorMessage:
          err instanceof Error
            ? err.message
            : 'Canonical library snapshot referential integrity check failed.',
      },
      exactSameConceptDuplicates: [],
      homonymGroups: [],
      conceptCoverageItems: [],
      expressionAdvisoryItems: [],
      protectedExpressionItems: [],
    };
  }

  const activeConcepts = snapshot.concepts.filter(isConceptActive);
  const activeExpressions = activeCanonicalExpressions(snapshot);
  const activeConceptsCount = activeConcepts.length;
  const activeExpressionsCount = activeExpressions.length;

  const scopedConcepts = includeInactive ? snapshot.concepts : activeConcepts;
  const scopedExpressions = includeInactive ? snapshot.expressions : activeExpressions;

  // 1. Group scoped expressions by conceptId and index exact duplicates / homonyms
  const conceptById = new Map<string, LibrarySnapshot['concepts'][number]>();
  for (const concept of snapshot.concepts) {
    conceptById.set(concept.id, concept);
  }

  const expressionsByConcept = new Map<string, LibrarySnapshot['expressions']>();
  for (const concept of scopedConcepts) {
    expressionsByConcept.set(concept.id, []);
  }

  const sameConceptTupleMap = new Map<
    string,
    {
      conceptId: string;
      text: string;
      language: QualityLanguageCategory;
      role: ExpressionRole;
      expressionIds: string[];
    }
  >();

  const surfaceToConcepts = new Map<
    string,
    {
      conceptIds: Set<string>;
      expressionCount: number;
      expressionLifecycleStatuses: Set<ExpressionLifecycleStatus>;
    }
  >();

  const expressionById = new Map<string, LibrarySnapshot['expressions'][number]>();
  const expressionAdvisoryItems: ExpressionAdvisoryItem[] = [];

  for (const expr of scopedExpressions) {
    expressionById.set(expr.id, expr);
    const list = expressionsByConcept.get(expr.conceptId);
    if (list) {
      list.push(expr);
    }

    const langKey = getLanguageKey(expr.language);
    const tupleKey = `${expr.conceptId}\u0000${langKey}\u0000${expr.role}\u0000${expr.text}`;
    const existingTuple = sameConceptTupleMap.get(tupleKey);
    if (existingTuple) {
      existingTuple.expressionIds.push(expr.id);
    } else {
      sameConceptTupleMap.set(tupleKey, {
        conceptId: expr.conceptId,
        text: expr.text,
        language: langKey,
        role: expr.role,
        expressionIds: [expr.id],
      });
    }

    const existingSurface = surfaceToConcepts.get(expr.text);
    if (existingSurface) {
      existingSurface.conceptIds.add(expr.conceptId);
      existingSurface.expressionCount += 1;
      existingSurface.expressionLifecycleStatuses.add(expr.lifecycleStatus);
    } else {
      surfaceToConcepts.set(expr.text, {
        conceptIds: new Set([expr.conceptId]),
        expressionCount: 1,
        expressionLifecycleStatuses: new Set([expr.lifecycleStatus]),
      });
    }

    // Advisory checks on expression
    const advFlags: ExpressionAdvisoryFlag[] = [];
    if (langKey === 'undetermined') {
      advFlags.push('UNDETERMINED_LANGUAGE');
    }
    if (expr.role === 'unspecified') {
      advFlags.push('UNSPECIFIED_ROLE');
    }
    if (hasFormulaLeadingChar(expr.text)) {
      advFlags.push('FORMULA_LEADING_TEXT');
    }
    if (expr.text.trim() !== expr.text || /[ \t]{2,}/.test(expr.text)) {
      advFlags.push('EXTERIOR_OR_REPEATED_WHITESPACE');
    }
    if (/[.,;:!?]{2,}/.test(expr.text)) {
      advFlags.push('REPEATED_PUNCTUATION');
    }

    if (advFlags.length > 0) {
      expressionAdvisoryItems.push({
        expressionId: expr.id,
        conceptId: expr.conceptId,
        text: expr.text,
        language: langKey,
        role: expr.role,
        lifecycleStatus: expr.lifecycleStatus,
        conceptLifecycleStatus: conceptById.get(expr.conceptId)?.lifecycleStatus ?? 'active',
        flags: advFlags,
      });
    }
  }

  const exactSameConceptDuplicates: ExactSameConceptDuplicateItem[] = [];
  for (const entry of sameConceptTupleMap.values()) {
    if (entry.expressionIds.length > 1) {
      const sortedExpressionIds = [...entry.expressionIds].sort(compareCodeUnits);
      const expressionLifecycleStatuses: Record<string, ExpressionLifecycleStatus> = {};
      for (const id of sortedExpressionIds) {
        expressionLifecycleStatuses[id] = expressionById.get(id)?.lifecycleStatus ?? 'active';
      }
      exactSameConceptDuplicates.push({
        conceptId: entry.conceptId,
        text: entry.text,
        language: entry.language,
        role: entry.role,
        expressionIds: sortedExpressionIds,
        lifecycleStatus: conceptById.get(entry.conceptId)?.lifecycleStatus ?? 'active',
        expressionLifecycleStatuses,
      });
    }
  }
  exactSameConceptDuplicates.sort(
    (a, b) =>
      compareCodeUnits(a.conceptId, b.conceptId) ||
      compareCodeUnits(a.text, b.text) ||
      compareCodeUnits(a.language, b.language) ||
      compareCodeUnits(a.role, b.role)
  );

  const homonymGroups: HomonymGroupItem[] = [];
  for (const [surface, group] of surfaceToConcepts.entries()) {
    if (group.conceptIds.size > 1) {
      const sortedConceptIds = [...group.conceptIds].sort(compareCodeUnits);
      const conceptLifecycleStatuses: Record<string, ConceptLifecycleStatus> = {};
      let hasActiveConcept = false;
      for (const cid of sortedConceptIds) {
        const status = conceptById.get(cid)?.lifecycleStatus ?? 'active';
        conceptLifecycleStatuses[cid] = status;
        if (status === 'active') {
          hasActiveConcept = true;
        }
      }
      const lifecycleStatus: ConceptLifecycleStatus = hasActiveConcept
        ? 'active'
        : conceptLifecycleStatuses[sortedConceptIds[0]] ?? 'archived';
      homonymGroups.push({
        surface,
        conceptIds: sortedConceptIds,
        expressionCount: group.expressionCount,
        isError: false,
        lifecycleStatus,
        conceptLifecycleStatuses,
        expressionLifecycleStatuses: [...group.expressionLifecycleStatuses].sort(
          compareCodeUnits
        ) as ExpressionLifecycleStatus[],
      });
    }
  }
  homonymGroups.sort((a, b) => compareCodeUnits(a.surface, b.surface));

  const conceptCoverageItems: ConceptCoverageItem[] = [];
  for (const concept of scopedConcepts) {
    const exprs = expressionsByConcept.get(concept.id) ?? [];
    let enCount = 0;
    let trCount = 0;
    let sharedCount = 0;
    let undeterminedCount = 0;
    let preferredCount = 0;

    for (const expr of exprs) {
      const langKey = getLanguageKey(expr.language);
      if (langKey === 'en') enCount += 1;
      else if (langKey === 'tr') trCount += 1;
      else if (langKey === 'shared') sharedCount += 1;
      else undeterminedCount += 1;

      if (expr.role === 'preferred') {
        preferredCount += 1;
      }
    }

    const isPureSharedConcept =
      sharedCount > 0 && enCount === 0 && trCount === 0 && undeterminedCount === 0;

    const flags: ConceptCoverageFlag[] = [];
    if (exprs.length === 0) {
      flags.push('EMPTY_CONCEPT');
    }
    if (enCount === 0 && !isPureSharedConcept) {
      flags.push('MISSING_EN_EXPRESSION');
    }
    if (trCount === 0 && !isPureSharedConcept) {
      flags.push('MISSING_TR_EXPRESSION');
    }
    if (preferredCount === 0) {
      flags.push('NO_PREFERRED_EXPRESSION');
    }

    if (flags.length > 0) {
      conceptCoverageItems.push({
        conceptId: concept.id,
        lifecycleStatus: concept.lifecycleStatus,
        expressionCount: exprs.length,
        enCount,
        trCount,
        sharedCount,
        undeterminedCount,
        preferredCount,
        flags,
      });
    }
  }
  conceptCoverageItems.sort((a, b) => compareCodeUnits(a.conceptId, b.conceptId));

  expressionAdvisoryItems.sort((a, b) => compareCodeUnits(a.expressionId, b.expressionId));

  const protectedExpressionItems: ProtectedExpressionItem[] = [];
  for (const assertion of snapshot.assertions) {
    const expr = expressionById.get(assertion.expressionId);
    if (!expr || !isExpressionProtected(expr, [assertion])) {
      continue;
    }
    protectedExpressionItems.push({
      expressionId: expr.id,
      conceptId: expr.conceptId,
      text: expr.text,
      assertionId: assertion.id,
      actor: assertion.actor,
      assertedAt: assertion.assertedAt,
      lifecycleStatus: expr.lifecycleStatus,
      conceptLifecycleStatus: conceptById.get(expr.conceptId)?.lifecycleStatus ?? 'active',
      assertionStatus: assertion.status,
    });
  }
  protectedExpressionItems.sort((a, b) =>
    compareCodeUnits(a.expressionId, b.expressionId) ||
    compareCodeUnits(a.assertionId, b.assertionId)
  );

  return {
    libraryRevision: snapshot.libraryRevision,
    totalConcepts: snapshot.concepts.length,
    totalExpressions: snapshot.expressions.length,
    activeConcepts: activeConceptsCount,
    activeExpressions: activeExpressionsCount,
    includeInactive,
    referentialIntegrity: {
      status: 'valid',
      errorMessage: null,
    },
    exactSameConceptDuplicates,
    homonymGroups,
    conceptCoverageItems,
    expressionAdvisoryItems,
    protectedExpressionItems,
  };
}

export function paginateQualityItems<T>(
  items: readonly T[],
  requestedPage: number,
  pageSize: number = QUALITY_INSPECTOR_PAGE_SIZE
): PaginatedQualityPage<T> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(Math.max(1, Math.floor(requestedPage)), totalPages);
  const startIndex = (currentPage - 1) * safePageSize;
  return {
    items: items.slice(startIndex, startIndex + safePageSize),
    currentPage,
    pageSize: safePageSize,
    totalItems,
    totalPages,
  };
}
