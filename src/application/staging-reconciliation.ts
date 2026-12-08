import { computeConservativeDuplicateKey } from '@/domain/duplicate-policy';
import {
  compareCodeUnits,
  formatLanguageUse,
  isExpressionProtected,
  type Concept,
  type ConceptLifecycleStatus,
  type Expression,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';
import type {
  FieldProposal,
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
  SuitabilityClassification,
} from '@/domain/shared-terminology-review';
import {
  computeStagedRowReviewTargetDigestSync,
  computeStagedRowWorkingDigestSync,
  getPrimaryDisplaySurface,
  hasProtectedScientificNotationInValues,
  type StagedCollectionRow,
  type StagingCollectionRecord,
  type StagingFieldValues,
} from '@/domain/staging-collections';
import { deepFreeze } from '@/domain/changes';

/**
 * TF-AI-01 G04 — Local Reconciliation Engine & G05 Shared Review Adapter Boundary
 *
 * Pure O(N + M) indexed local comparison engine across:
 * 1. Within the active Staging Collection (intra-collection duplicates, conflicting groups, homonyms).
 * 2. Against the current Canonical Lexicon (`LibrarySnapshot`) using conservative
 *    language/case/symbol-aware matching (preserving p53/P53, Co/CO, CD4+/CD4++, TNF-α, İ/I/ı/i).
 * 3. Against explicitly selected other Staging Collections (`compareCollections`).
 * 4. Optional compatible local semantic advisory suggestions (strictly advisory, no model
 *    auto-download, no external AI, no canonical semantic index pollution).
 *
 * Matching text NEVER proves identical scientific meaning.
 * Never merges, overwrites, links, rejects, deletes, or writes canonical data automatically.
 */

export type StagingReconciliationClassification =
  | 'exact-potential-overlap'
  | 'imported-less-complete'
  | 'imported-more-complete'
  | 'conflicting-field-values'
  | 'ambiguous-multi-concept-match'
  | 'possible-homonym'
  | 'potentially-new'
  | 'invalid-or-incomplete';

export interface ReconciliationFieldDiff {
  readonly fieldKind: ReviewFieldKind;
  readonly fieldLabel: string;
  readonly existingValue: string | null;
  readonly stagedValue: string | null;
  readonly status: 'matched' | 'complementary' | 'missing-in-staged' | 'conflict' | 'both-empty';
}

export interface CanonicalCandidateMatchEvidence {
  readonly conceptId: string;
  readonly conceptRevision: number;
  readonly conceptLifecycleStatus: ConceptLifecycleStatus;
  readonly preferredLabel: string;
  readonly canonicalEnExpressions: readonly string[];
  readonly canonicalTrExpressions: readonly string[];
  readonly canonicalAbbreviations: readonly string[];
  readonly canonicalSubjectFields: readonly string[];
  readonly canonicalDefinitions: readonly string[];
  readonly matchedFields: readonly ReviewFieldKind[];
  readonly matchStrength: 'exact-surface' | 'conservative-case-fold' | 'advisory-semantic';
  readonly hasProtectedExpression: boolean;
  readonly isInactiveTarget: boolean;
  readonly semanticAdvisoryScore?: number;
  readonly rationale: string;
}

export interface CrossCollectionMatchEvidence {
  readonly collectionId: string;
  readonly collectionName: string;
  readonly rowId: string;
  readonly rowNumber: number;
  readonly displaySurface: string;
  readonly hasFieldConflict: boolean;
  readonly matchedFields: readonly ReviewFieldKind[];
}

export interface IntraCollectionMatchEvidence {
  readonly peerRowId: string;
  readonly peerRowNumber: number;
  readonly peerGroupKey: string | null;
  readonly relationKind: 'exact-duplicate' | 'conflicting-group-values' | 'cross-group-homonym';
  readonly detail: string;
}

export interface OptionalLocalSemanticSuggestion {
  readonly rowId: string;
  readonly conceptId: string;
  readonly similarityScore: number;
  readonly advisoryNote: string;
}

export interface StagedRowReconciliationResult {
  readonly rowId: string;
  readonly classification: StagingReconciliationClassification;
  readonly primaryTargetConceptId: string | null;
  readonly canonicalMatches: readonly CanonicalCandidateMatchEvidence[];
  readonly fieldDiffs: readonly ReconciliationFieldDiff[];
  readonly missingFieldsInStaged: readonly ReviewFieldKind[];
  readonly complementaryFieldsInStaged: readonly ReviewFieldKind[];
  readonly conflictingFields: readonly ReconciliationFieldDiff[];
  readonly intraCollectionMatches: readonly IntraCollectionMatchEvidence[];
  readonly crossCollectionMatches: readonly CrossCollectionMatchEvidence[];
  readonly protectedNotation: boolean;
  readonly protectedCaseAdvisoryNotes: readonly string[];
  readonly inactiveCanonicalTarget: boolean;
  readonly hasIntraCollectionDuplicate: boolean;
  readonly hasCrossCollectionOverlap: boolean;
  readonly hasConflictingGroup: boolean;
  readonly hasFormulaWarning: boolean;
  readonly isDecisionStale: boolean;
  readonly staleDecisionReason: string | null;
  readonly rationale: string;
}

export interface StagingReconciliationCounts {
  readonly totalRows: number;
  readonly conceptGroupCount: number;
  readonly validRows: number;
  readonly invalidRows: number;
  readonly exactOverlapCount: number;
  readonly lessCompleteCount: number;
  readonly moreCompleteCount: number;
  readonly conflictingCount: number;
  readonly ambiguousCount: number;
  readonly homonymCount: number;
  readonly potentiallyNewCount: number;
  readonly protectedNotationCount: number;
  readonly inactiveTargetCount: number;
  readonly intraCollectionDuplicateCount: number;
  readonly crossCollectionOverlapCount: number;
  readonly conflictingGroupCount: number;
  readonly unresolvedDecisionCount: number;
  readonly decidedCount: number;
  readonly staleDecisionCount: number;
}

export interface StagingCollectionReconciliationReport {
  readonly collectionId: string;
  readonly collectionRevision: number;
  readonly collectionContentDigest: string;
  readonly libraryGeneration: string;
  readonly libraryRevision: number;
  readonly comparedCollectionIds: readonly string[];
  readonly rowsById: Readonly<Record<string, StagedRowReconciliationResult>>;
  readonly orderedResults: readonly StagedRowReconciliationResult[];
  readonly counts: StagingReconciliationCounts;
  readonly elapsedMs: number;
}

interface IndexedCanonicalConcept {
  readonly concept: Concept;
  readonly isActive: boolean;
  readonly preferredLabel: string;
  readonly enValues: readonly string[];
  readonly trValues: readonly string[];
  readonly abbrValues: readonly string[];
  readonly subjectFields: readonly string[];
  readonly definitions: readonly string[];
  readonly hasProtectedExpression: boolean;
  readonly enKeys: ReadonlySet<string>;
  readonly trKeys: ReadonlySet<string>;
  readonly abbrKeys: ReadonlySet<string>;
  readonly subjectKeys: ReadonlySet<string>;
}

function makeFieldConservativeKey(text: string, lang: LanguageUse): string {
  const info = computeConservativeDuplicateKey(text, lang);
  return `${info.kind}:${info.canonicalKey}`;
}

function makeCaseInsensitiveAdvisoryKey(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/I\u0307/g, 'i')
    .replace(/\u0130/g, 'i')
    .replace(/i\u0307/g, 'i')
    .toLowerCase()
    .replace(/\u0307/g, '');
}

function normalizeComparableSubject(text: string): string {
  return makeCaseInsensitiveAdvisoryKey(text);
}

function resolveCanonicalConceptIndex(snapshot: LibrarySnapshot): {
  readonly byId: ReadonlyMap<string, IndexedCanonicalConcept>;
  readonly byEnKey: ReadonlyMap<string, readonly string[]>;
  readonly byTrKey: ReadonlyMap<string, readonly string[]>;
  readonly byAbbrKey: ReadonlyMap<string, readonly string[]>;
  readonly byAdvisoryLower: ReadonlyMap<string, readonly { conceptId: string; surface: string }[]>;
} {
  const exprsByConcept = new Map<string, Expression[]>();
  for (const expr of snapshot.expressions) {
    const list = exprsByConcept.get(expr.conceptId);
    if (list) list.push(expr);
    else exprsByConcept.set(expr.conceptId, [expr]);
  }

  const byId = new Map<string, IndexedCanonicalConcept>();
  const byEnKey = new Map<string, string[]>();
  const byTrKey = new Map<string, string[]>();
  const byAbbrKey = new Map<string, string[]>();
  const byAdvisoryLower = new Map<string, { conceptId: string; surface: string }[]>();

  const pushUnique = (map: Map<string, string[]>, key: string, cid: string) => {
    const list = map.get(key);
    if (!list) map.set(key, [cid]);
    else if (!list.includes(cid)) list.push(cid);
  };

  for (const concept of snapshot.concepts) {
    const exprs = (exprsByConcept.get(concept.id) ?? []).sort((a, b) =>
      compareCodeUnits(a.id, b.id),
    );
    const activeExprs = exprs.filter((e) => e.lifecycleStatus === 'active');
    const sourceExprs = activeExprs.length > 0 ? activeExprs : exprs;
    const isActive = concept.lifecycleStatus === 'active' && activeExprs.length > 0;

    const enValues: string[] = [];
    const trValues: string[] = [];
    const abbrValues: string[] = [];
    const enKeys = new Set<string>();
    const trKeys = new Set<string>();
    const abbrKeys = new Set<string>();

    let hasProtected = false;

    for (const e of sourceExprs) {
      if (isExpressionProtected(e, snapshot.assertions)) hasProtected = true;
      const trimmed = e.text.trim();
      if (!trimmed) continue;

      const advKey = makeCaseInsensitiveAdvisoryKey(trimmed);
      const advList = byAdvisoryLower.get(advKey);
      if (!advList) byAdvisoryLower.set(advKey, [{ conceptId: concept.id, surface: trimmed }]);
      else if (!advList.some((x) => x.conceptId === concept.id && x.surface === trimmed)) {
        advList.push({ conceptId: concept.id, surface: trimmed });
      }

      if (e.role === 'abbreviation' || e.role === 'acronym') {
        if (!abbrValues.includes(trimmed)) abbrValues.push(trimmed);
        // Abbreviations/symbols are ALWAYS matched strictly case- and symbol-sensitively
        const k = `exact:${trimmed}`;
        abbrKeys.add(k);
        pushUnique(byAbbrKey, k, concept.id);
      }

      if (e.language.kind === 'language' && e.language.tag === 'tr') {
        if (!trValues.includes(trimmed)) trValues.push(trimmed);
        const k = makeFieldConservativeKey(trimmed, e.language);
        trKeys.add(k);
        pushUnique(byTrKey, k, concept.id);
      } else if (e.language.kind === 'language' && e.language.tag.startsWith('en')) {
        if (e.role !== 'abbreviation' && e.role !== 'acronym') {
          if (!enValues.includes(trimmed)) enValues.push(trimmed);
        }
        const k = makeFieldConservativeKey(trimmed, e.language);
        enKeys.add(k);
        pushUnique(byEnKey, k, concept.id);
      } else {
        // shared / undetermined
        if (e.role !== 'abbreviation' && e.role !== 'acronym') {
          if (!enValues.includes(trimmed)) enValues.push(trimmed);
        }
        const k = `exact:${trimmed}`;
        enKeys.add(k);
        pushUnique(byEnKey, k, concept.id);
        if (e.role === 'abbreviation' || e.role === 'acronym') {
          abbrKeys.add(k);
          pushUnique(byAbbrKey, k, concept.id);
        }
      }
    }

    // Also include concept labels if expressions are sparse
    for (const lbl of concept.labels) {
      const trimmed = lbl.text.trim();
      if (!trimmed) continue;
      const isTr = lbl.language.kind === 'language' && lbl.language.tag === 'tr';
      if (isTr && !trValues.includes(trimmed)) {
        trValues.push(trimmed);
        const k = makeFieldConservativeKey(trimmed, { kind: 'language', tag: 'tr' });
        trKeys.add(k);
        pushUnique(byTrKey, k, concept.id);
      } else if (!isTr && !enValues.includes(trimmed)) {
        enValues.push(trimmed);
        const k = makeFieldConservativeKey(trimmed, { kind: 'language', tag: 'en' });
        enKeys.add(k);
        pushUnique(byEnKey, k, concept.id);
      }
    }

    const preferredLabel =
      sourceExprs.find((e) => e.role === 'preferred')?.text ??
      enValues[0] ??
      trValues[0] ??
      abbrValues[0] ??
      concept.labels[0]?.text ??
      concept.id.slice(0, 8);

    const subjectFields = concept.subjectFields.map((s) => s.trim()).filter((s) => s.length > 0);
    const subjectKeys = new Set(subjectFields.map(normalizeComparableSubject));
    const definitions = concept.definitions.map((d) => d.text.trim()).filter((d) => d.length > 0);

    byId.set(concept.id, {
      concept,
      isActive,
      preferredLabel,
      enValues,
      trValues,
      abbrValues,
      subjectFields,
      definitions,
      hasProtectedExpression: hasProtected,
      enKeys,
      trKeys,
      abbrKeys,
      subjectKeys,
    });
  }

  return { byId, byEnKey, byTrKey, byAbbrKey, byAdvisoryLower };
}

function buildFieldDiffsForConcept(
  values: StagingFieldValues,
  canonical: IndexedCanonicalConcept,
): {
  readonly diffs: readonly ReconciliationFieldDiff[];
  readonly complementary: readonly ReviewFieldKind[];
  readonly missingInStaged: readonly ReviewFieldKind[];
  readonly conflicts: readonly ReconciliationFieldDiff[];
} {
  const diffs: ReconciliationFieldDiff[] = [];
  const complementary: ReviewFieldKind[] = [];
  const missingInStaged: ReviewFieldKind[] = [];
  const conflicts: ReconciliationFieldDiff[] = [];

  const enStaged = values.enExpression?.trim() || null;
  const trStaged = values.trExpression?.trim() || null;
  const abbrStaged = values.abbreviation?.trim() || null;
  const subjStaged = values.subjectField?.trim() || null;
  const defStaged = values.definition?.trim() || null;

  const enExisting = canonical.enValues.length > 0 ? canonical.enValues.join(' / ') : null;
  const trExisting = canonical.trValues.length > 0 ? canonical.trValues.join(' / ') : null;
  const abbrExisting = canonical.abbrValues.length > 0 ? canonical.abbrValues.join(' / ') : null;
  const subjExisting = canonical.subjectFields.length > 0 ? canonical.subjectFields.join('; ') : null;
  const defExisting = canonical.definitions.length > 0 ? canonical.definitions[0] : null;

  // 1. EN expression
  if (enStaged && enExisting) {
    const enKey = makeFieldConservativeKey(enStaged, { kind: 'language', tag: 'en' });
    const exactOrSafe =
      canonical.enValues.includes(enStaged) || canonical.enKeys.has(enKey);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: enExisting,
      stagedValue: enStaged,
      status: exactOrSafe ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactOrSafe) conflicts.push(diff);
  } else if (enStaged && !enExisting) {
    diffs.push({
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: null,
      stagedValue: enStaged,
      status: 'complementary',
    });
    complementary.push('en-expression');
  } else if (!enStaged && enExisting) {
    diffs.push({
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: enExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('en-expression');
  } else {
    diffs.push({
      fieldKind: 'en-expression',
      fieldLabel: 'English (EN)',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 2. TR expression
  if (trStaged && trExisting) {
    const trKey = makeFieldConservativeKey(trStaged, { kind: 'language', tag: 'tr' });
    const exactOrSafe =
      canonical.trValues.includes(trStaged) || canonical.trKeys.has(trKey);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: trExisting,
      stagedValue: trStaged,
      status: exactOrSafe ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactOrSafe) conflicts.push(diff);
  } else if (trStaged && !trExisting) {
    diffs.push({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: null,
      stagedValue: trStaged,
      status: 'complementary',
    });
    complementary.push('tr-expression');
  } else if (!trStaged && trExisting) {
    diffs.push({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: trExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('tr-expression');
  } else {
    diffs.push({
      fieldKind: 'tr-expression',
      fieldLabel: 'Turkish (TR)',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 3. Abbreviation (always strict case-sensitive match!)
  if (abbrStaged && abbrExisting) {
    const exactMatch = canonical.abbrValues.includes(abbrStaged);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: abbrExisting,
      stagedValue: abbrStaged,
      status: exactMatch ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactMatch) conflicts.push(diff);
  } else if (abbrStaged && !abbrExisting) {
    diffs.push({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: null,
      stagedValue: abbrStaged,
      status: 'complementary',
    });
    complementary.push('abbreviation');
  } else if (!abbrStaged && abbrExisting) {
    diffs.push({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: abbrExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('abbreviation');
  } else {
    diffs.push({
      fieldKind: 'abbreviation',
      fieldLabel: 'Abbreviation',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 4. Subject Field
  if (subjStaged && subjExisting) {
    const normalized = normalizeComparableSubject(subjStaged);
    const exactMatch = canonical.subjectKeys.has(normalized);
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: subjExisting,
      stagedValue: subjStaged,
      status: exactMatch ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactMatch) conflicts.push(diff);
  } else if (subjStaged && !subjExisting) {
    diffs.push({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: null,
      stagedValue: subjStaged,
      status: 'complementary',
    });
    complementary.push('subject-field');
  } else if (!subjStaged && subjExisting) {
    diffs.push({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: subjExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('subject-field');
  } else {
    diffs.push({
      fieldKind: 'subject-field',
      fieldLabel: 'Subject Field',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  // 5. Definition
  if (defStaged && defExisting) {
    const exactMatch = canonical.definitions.some(
      (d) => d.trim().toLowerCase() === defStaged.toLowerCase(),
    );
    const diff: ReconciliationFieldDiff = {
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: defExisting,
      stagedValue: defStaged,
      status: exactMatch ? 'matched' : 'conflict',
    };
    diffs.push(diff);
    if (!exactMatch) conflicts.push(diff);
  } else if (defStaged && !defExisting) {
    diffs.push({
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: null,
      stagedValue: defStaged,
      status: 'complementary',
    });
    complementary.push('definition');
  } else if (!defStaged && defExisting) {
    diffs.push({
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: defExisting,
      stagedValue: null,
      status: 'missing-in-staged',
    });
    missingInStaged.push('definition');
  } else {
    diffs.push({
      fieldKind: 'definition',
      fieldLabel: 'Definition',
      existingValue: null,
      stagedValue: null,
      status: 'both-empty',
    });
  }

  return { diffs, complementary, missingInStaged, conflicts };
}

function makeIntraRowSignature(values: StagingFieldValues): string {
  const enKey = values.enExpression?.trim()
    ? makeFieldConservativeKey(values.enExpression.trim(), { kind: 'language', tag: 'en' })
    : '';
  const trKey = values.trExpression?.trim()
    ? makeFieldConservativeKey(values.trExpression.trim(), { kind: 'language', tag: 'tr' })
    : '';
  const abbrKey = values.abbreviation?.trim() ? `exact:${values.abbreviation.trim()}` : '';
  return `${enKey}\u0000${trKey}\u0000${abbrKey}`;
}

function getRowMatchKeys(values: StagingFieldValues): {
  readonly enKey: string | null;
  readonly trKey: string | null;
  readonly abbrKey: string | null;
} {
  const enTrim = values.enExpression?.trim() || null;
  const trTrim = values.trExpression?.trim() || null;
  const abbrTrim = values.abbreviation?.trim() || null;
  return {
    enKey: enTrim ? makeFieldConservativeKey(enTrim, { kind: 'language', tag: 'en' }) : null,
    trKey: trTrim ? makeFieldConservativeKey(trTrim, { kind: 'language', tag: 'tr' }) : null,
    abbrKey: abbrTrim ? `exact:${abbrTrim}` : null,
  };
}

/**
 * Pure O(N + M) local reconciliation engine for G04.
 * Runs completely offline without external AI, model auto-downloads, or canonical mutations.
 */
export function reconcileStagingCollection(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly compareCollections?: readonly StagingCollectionRecord[];
  readonly optionalSemanticSuggestions?: readonly OptionalLocalSemanticSuggestion[];
}): StagingCollectionReconciliationReport {
  const startMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const { collection, snapshot } = params;
  const compareCollections = (params.compareCollections ?? []).filter(
    (c) => c.collectionId !== collection.collectionId,
  );

  // 1. Index canonical Lexicon once — O(M)
  const canonIdx = resolveCanonicalConceptIndex(snapshot);

  // 2. Index optional semantic suggestions by rowId (strictly advisory)
  const semanticByRowId = new Map<string, OptionalLocalSemanticSuggestion[]>();
  for (const sug of params.optionalSemanticSuggestions ?? []) {
    const list = semanticByRowId.get(sug.rowId);
    if (list) list.push(sug);
    else semanticByRowId.set(sug.rowId, [sug]);
  }

  // 3. Index intra-collection rows once — O(N)
  const intraBySignature = new Map<string, StagedCollectionRow[]>();
  const intraByEnKey = new Map<string, StagedCollectionRow[]>();
  const intraByTrKey = new Map<string, StagedCollectionRow[]>();
  const intraByAbbrKey = new Map<string, StagedCollectionRow[]>();
  const intraByGroupKey = new Map<string, StagedCollectionRow[]>();
  const distinctGroups = new Set<string>();

  for (const row of collection.rows) {
    if (row.groupKey) {
      distinctGroups.add(row.groupKey);
      const gl = intraByGroupKey.get(row.groupKey);
      if (gl) gl.push(row);
      else intraByGroupKey.set(row.groupKey, [row]);
    } else {
      distinctGroups.add(`__row:${row.rowId}`);
    }

    if (!row.isValid) continue;

    const sig = makeIntraRowSignature(row.workingValues);
    if (sig !== '\u0000\u0000') {
      const sl = intraBySignature.get(sig);
      if (sl) sl.push(row);
      else intraBySignature.set(sig, [row]);
    }

    const keys = getRowMatchKeys(row.workingValues);
    if (keys.enKey) {
      const l = intraByEnKey.get(keys.enKey);
      if (l) l.push(row);
      else intraByEnKey.set(keys.enKey, [row]);
    }
    if (keys.trKey) {
      const l = intraByTrKey.get(keys.trKey);
      if (l) l.push(row);
      else intraByTrKey.set(keys.trKey, [row]);
    }
    if (keys.abbrKey) {
      const l = intraByAbbrKey.get(keys.abbrKey);
      if (l) l.push(row);
      else intraByAbbrKey.set(keys.abbrKey, [row]);
    }
  }

  // 4. Index explicitly selected other Staging Collections once — O(K)
  interface OtherColEntry {
    readonly collectionId: string;
    readonly collectionName: string;
    readonly row: StagedCollectionRow;
  }
  const otherByEnKey = new Map<string, OtherColEntry[]>();
  const otherByTrKey = new Map<string, OtherColEntry[]>();
  const otherByAbbrKey = new Map<string, OtherColEntry[]>();

  for (const otherCol of compareCollections) {
    for (const r of otherCol.rows) {
      if (!r.isValid) continue;
      const keys = getRowMatchKeys(r.workingValues);
      const entry: OtherColEntry = {
        collectionId: otherCol.collectionId,
        collectionName: otherCol.name,
        row: r,
      };
      if (keys.enKey) {
        const l = otherByEnKey.get(keys.enKey);
        if (l) l.push(entry);
        else otherByEnKey.set(keys.enKey, [entry]);
      }
      if (keys.trKey) {
        const l = otherByTrKey.get(keys.trKey);
        if (l) l.push(entry);
        else otherByTrKey.set(keys.trKey, [entry]);
      }
      if (keys.abbrKey) {
        const l = otherByAbbrKey.get(keys.abbrKey);
        if (l) l.push(entry);
        else otherByAbbrKey.set(keys.abbrKey, [entry]);
      }
    }
  }

  // 5. Detect conflicting group keys within the collection
  const conflictingGroupKeys = new Set<string>();
  for (const [gk, groupRows] of intraByGroupKey.entries()) {
    if (groupRows.length < 2) continue;
    const distinctEn = new Set<string>();
    const distinctTr = new Set<string>();
    const distinctSubj = new Set<string>();
    for (const r of groupRows) {
      if (r.workingValues.enExpression?.trim()) {
        distinctEn.add(
          makeFieldConservativeKey(r.workingValues.enExpression.trim(), { kind: 'language', tag: 'en' }),
        );
      }
      if (r.workingValues.trExpression?.trim()) {
        distinctTr.add(
          makeFieldConservativeKey(r.workingValues.trExpression.trim(), { kind: 'language', tag: 'tr' }),
        );
      }
      if (r.workingValues.subjectField?.trim()) {
        distinctSubj.add(normalizeComparableSubject(r.workingValues.subjectField));
      }
    }
    if (distinctEn.size > 1 || distinctTr.size > 1 || distinctSubj.size > 1) {
      conflictingGroupKeys.add(gk);
    }
  }

  // 6. Reconcile each row in O(1) amortized lookups
  const rowsById: Record<string, StagedRowReconciliationResult> = {};
  const orderedResults: StagedRowReconciliationResult[] = [];

  let validRows = 0;
  let invalidRows = 0;
  let exactOverlapCount = 0;
  let lessCompleteCount = 0;
  let moreCompleteCount = 0;
  let conflictingCount = 0;
  let ambiguousCount = 0;
  let homonymCount = 0;
  let potentiallyNewCount = 0;
  let protectedNotationCount = 0;
  let inactiveTargetCount = 0;
  let intraCollectionDuplicateCount = 0;
  let crossCollectionOverlapCount = 0;
  let conflictingGroupCount = 0;
  let unresolvedDecisionCount = 0;
  let decidedCount = 0;
  let staleDecisionCount = 0;

  const sourcesById = new Map(collection.sources.map((s) => [s.sourceId, s]));

  for (const row of collection.rows) {
    const values = row.workingValues;
    const protectedNotation =
      row.isProtectedNotation || hasProtectedScientificNotationInValues(values);
    if (protectedNotation) protectedNotationCount += 1;

    // Decision freshness check against row digest, source/mapping, collection generation,
    // target concept existence/revision, and canonical Lexicon generation/revision
    const dec = row.reconciliationDecision;
    let isDecisionStale = false;
    let staleDecisionReason: string | null = null;
    if (dec.kind !== 'unresolved') {
      decidedCount += 1;
      const currentRowDigest = computeStagedRowWorkingDigestSync(row);
      const currentSource = sourcesById.get(row.sourceId);
      const boundTargetId = dec.decidedAgainstTargetConceptId ?? dec.selectedTargetConceptId;
      const boundTargetCanon = boundTargetId ? canonIdx.byId.get(boundTargetId) : undefined;

      if (
        dec.decidedAgainstLibraryGeneration !== null &&
        dec.decidedAgainstLibraryGeneration !== snapshot.libraryGeneration
      ) {
        isDecisionStale = true;
        staleDecisionReason = `Decision was recorded against Lexicon generation "${dec.decidedAgainstLibraryGeneration.slice(0, 8)}", but current generation is "${snapshot.libraryGeneration.slice(0, 8)}".`;
      } else if (
        dec.decidedAgainstCollectionGeneration !== undefined &&
        dec.decidedAgainstCollectionGeneration !== null &&
        dec.decidedAgainstCollectionGeneration !== collection.collectionGeneration
      ) {
        isDecisionStale = true;
        staleDecisionReason = `Decision belonged to collection generation "${dec.decidedAgainstCollectionGeneration.slice(0, 12)}", which differs from "${collection.collectionGeneration.slice(0, 12)}".`;
      } else if (
        dec.decidedAgainstSourceId !== undefined &&
        dec.decidedAgainstSourceId !== null &&
        dec.decidedAgainstSourceId !== row.sourceId
      ) {
        isDecisionStale = true;
        staleDecisionReason = `Decision source "${dec.decidedAgainstSourceId}" no longer matches row source "${row.sourceId}".`;
      } else if (
        dec.decidedAgainstMappingDigest !== undefined &&
        dec.decidedAgainstMappingDigest !== null &&
        dec.decidedAgainstMappingDigest !== (currentSource?.mappingDigest ?? null)
      ) {
        isDecisionStale = true;
        staleDecisionReason = 'Source column mapping digest changed since this decision was recorded.';
      } else if (
        dec.decidedAgainstRowDigest !== null &&
        dec.decidedAgainstRowDigest !== currentRowDigest
      ) {
        isDecisionStale = true;
        staleDecisionReason = 'Row working values were edited after this decision was recorded.';
      } else if (boundTargetId && !boundTargetCanon) {
        isDecisionStale = true;
        staleDecisionReason = `Selected canonical target "${boundTargetId}" no longer exists in the Lexicon.`;
      } else if (boundTargetId && boundTargetCanon && !boundTargetCanon.isActive) {
        isDecisionStale = true;
        staleDecisionReason = `Selected canonical target "${boundTargetCanon.preferredLabel}" is now ${boundTargetCanon.concept.lifecycleStatus}.`;
      } else if (
        boundTargetCanon &&
        dec.decidedAgainstTargetRevision !== undefined &&
        dec.decidedAgainstTargetRevision !== null &&
        boundTargetCanon.concept.revision !== dec.decidedAgainstTargetRevision
      ) {
        isDecisionStale = true;
        staleDecisionReason = `Target concept "${boundTargetCanon.preferredLabel}" changed from rev ${dec.decidedAgainstTargetRevision} to rev ${boundTargetCanon.concept.revision}.`;
      } else if (
        dec.decidedAgainstLibraryRevision !== null &&
        dec.decidedAgainstLibraryRevision !== snapshot.libraryRevision
      ) {
        isDecisionStale = true;
        staleDecisionReason = `Decision was recorded at Lexicon Rev ${dec.decidedAgainstLibraryRevision}, but Lexicon is now at Rev ${snapshot.libraryRevision}. Re-verify before promotion.`;
      }
      if (isDecisionStale) staleDecisionCount += 1;
    } else {
      unresolvedDecisionCount += 1;
    }

    // Invalid or incomplete row check
    if (!row.isValid) {
      invalidRows += 1;
      const result: StagedRowReconciliationResult = {
        rowId: row.rowId,
        classification: 'invalid-or-incomplete',
        primaryTargetConceptId: null,
        canonicalMatches: [],
        fieldDiffs: [],
        missingFieldsInStaged: [],
        complementaryFieldsInStaged: [],
        conflictingFields: [],
        intraCollectionMatches: [],
        crossCollectionMatches: [],
        protectedNotation,
        protectedCaseAdvisoryNotes: [],
        inactiveCanonicalTarget: false,
        hasIntraCollectionDuplicate: false,
        hasCrossCollectionOverlap: false,
        hasConflictingGroup: false,
        hasFormulaWarning: row.hasFormulaWarning,
        isDecisionStale,
        staleDecisionReason,
        rationale:
          row.issues.map((i) => i.message).join(' ') ||
          'Row is incomplete or invalid and requires correction or exclusion.',
      };
      rowsById[row.rowId] = result;
      orderedResults.push(result);
      continue;
    }

    validRows += 1;
    const keys = getRowMatchKeys(values);

    // A. Intra-collection comparisons
    const intraMatches: IntraCollectionMatchEvidence[] = [];
    const seenPeerIds = new Set<string>();
    const sig = makeIntraRowSignature(values);
    const sigPeers = intraBySignature.get(sig) ?? [];
    for (const peer of sigPeers) {
      if (peer.rowId === row.rowId || seenPeerIds.has(peer.rowId)) continue;
      seenPeerIds.add(peer.rowId);
      intraMatches.push({
        peerRowId: peer.rowId,
        peerRowNumber: peer.rowNumber,
        peerGroupKey: peer.groupKey,
        relationKind: 'exact-duplicate',
        detail: `Matches row #${peer.rowNumber} in this collection with identical mapped expressions.`,
      });
    }

    const hasConflictingGroup = Boolean(row.groupKey && conflictingGroupKeys.has(row.groupKey));
    if (hasConflictingGroup && row.groupKey) {
      const groupPeers = intraByGroupKey.get(row.groupKey) ?? [];
      for (const peer of groupPeers) {
        if (peer.rowId === row.rowId || seenPeerIds.has(peer.rowId)) continue;
        seenPeerIds.add(peer.rowId);
        intraMatches.push({
          peerRowId: peer.rowId,
          peerRowNumber: peer.rowNumber,
          peerGroupKey: peer.groupKey,
          relationKind: 'conflicting-group-values',
          detail: `Group "${row.groupKey}" contains conflicting EN/TR/subject values with row #${peer.rowNumber}.`,
        });
      }
    }

    // Intra-collection cross-group homonym (same abbreviation or expression in distinct groups with different full forms)
    if (keys.abbrKey) {
      const abbrPeers = intraByAbbrKey.get(keys.abbrKey) ?? [];
      for (const peer of abbrPeers) {
        if (peer.rowId === row.rowId || seenPeerIds.has(peer.rowId)) continue;
        const differentEn =
          Boolean(values.enExpression && peer.workingValues.enExpression) &&
          makeFieldConservativeKey(values.enExpression!, { kind: 'language', tag: 'en' }) !==
            makeFieldConservativeKey(peer.workingValues.enExpression!, {
              kind: 'language',
              tag: 'en',
            });
        if (differentEn) {
          seenPeerIds.add(peer.rowId);
          intraMatches.push({
            peerRowId: peer.rowId,
            peerRowNumber: peer.rowNumber,
            peerGroupKey: peer.groupKey,
            relationKind: 'cross-group-homonym',
            detail: `Abbreviation "${values.abbreviation}" is shared with row #${peer.rowNumber} ("${peer.workingValues.enExpression}"), indicating a potential homonym.`,
          });
        }
      }
    }

    const hasIntraCollectionDuplicate = intraMatches.some(
      (m) => m.relationKind === 'exact-duplicate',
    );
    if (hasIntraCollectionDuplicate) intraCollectionDuplicateCount += 1;
    if (hasConflictingGroup) conflictingGroupCount += 1;

    // B. Cross-collection comparisons (explicitly selected other collections only)
    const crossMatches: CrossCollectionMatchEvidence[] = [];
    const seenCrossKey = new Set<string>();
    const inspectOtherEntries = (
      entries: readonly OtherColEntry[] | undefined,
      matchedField: ReviewFieldKind,
    ) => {
      if (!entries) return;
      for (const entry of entries) {
        const key = `${entry.collectionId}::${entry.row.rowId}`;
        if (seenCrossKey.has(key)) continue;
        seenCrossKey.add(key);
        const otherVals = entry.row.workingValues;
        const trConflict =
          Boolean(values.trExpression && otherVals.trExpression) &&
          makeFieldConservativeKey(values.trExpression!, { kind: 'language', tag: 'tr' }) !==
            makeFieldConservativeKey(otherVals.trExpression!, { kind: 'language', tag: 'tr' });
        const enConflict =
          Boolean(values.enExpression && otherVals.enExpression) &&
          makeFieldConservativeKey(values.enExpression!, { kind: 'language', tag: 'en' }) !==
            makeFieldConservativeKey(otherVals.enExpression!, { kind: 'language', tag: 'en' });
        crossMatches.push({
          collectionId: entry.collectionId,
          collectionName: entry.collectionName,
          rowId: entry.row.rowId,
          rowNumber: entry.row.rowNumber,
          displaySurface: getPrimaryDisplaySurface(otherVals),
          hasFieldConflict: trConflict || enConflict,
          matchedFields: [matchedField],
        });
      }
    };
    if (keys.enKey) inspectOtherEntries(otherByEnKey.get(keys.enKey), 'en-expression');
    if (keys.trKey) inspectOtherEntries(otherByTrKey.get(keys.trKey), 'tr-expression');
    if (keys.abbrKey) inspectOtherEntries(otherByAbbrKey.get(keys.abbrKey), 'abbreviation');
    const hasCrossCollectionOverlap = crossMatches.length > 0;
    if (hasCrossCollectionOverlap) crossCollectionOverlapCount += 1;

    // C. Canonical Lexicon conservative matching
    const matchedFieldsByConcept = new Map<string, Set<ReviewFieldKind>>();
    const addCanonHit = (cids: readonly string[] | undefined, field: ReviewFieldKind) => {
      if (!cids) return;
      for (const cid of cids) {
        let s = matchedFieldsByConcept.get(cid);
        if (!s) {
          s = new Set<ReviewFieldKind>();
          matchedFieldsByConcept.set(cid, s);
        }
        s.add(field);
      }
    };

    if (keys.enKey) {
      addCanonHit(canonIdx.byEnKey.get(keys.enKey), 'en-expression');
      // Also check if an abbreviation was placed in EN column (e.g., "CAL" in EN column)
      if (values.enExpression) {
        addCanonHit(canonIdx.byAbbrKey.get(`exact:${values.enExpression.trim()}`), 'abbreviation');
      }
    }
    if (keys.trKey) {
      addCanonHit(canonIdx.byTrKey.get(keys.trKey), 'tr-expression');
    }
    if (keys.abbrKey) {
      addCanonHit(canonIdx.byAbbrKey.get(keys.abbrKey), 'abbreviation');
    }

    // Protected notation advisory notes (e.g., p53 vs P53, Co vs CO, CD4+ vs CD4++):
    // NEVER treated as an exact match — kept distinct and surfaced as advisory!
    const protectedCaseAdvisoryNotes: string[] = [];
    const stagedSurfaces = [values.enExpression, values.trExpression, values.abbreviation].filter(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    for (const s of stagedSurfaces) {
      const trimmed = s.trim();
      const advHits = canonIdx.byAdvisoryLower.get(makeCaseInsensitiveAdvisoryKey(trimmed)) ?? [];
      for (const hit of advHits) {
        if (hit.surface !== trimmed && !matchedFieldsByConcept.has(hit.conceptId)) {
          protectedCaseAdvisoryNotes.push(
            `Protected case/symbol distinction: staged "${trimmed}" differs scientifically from canonical "${hit.surface}" (not merged).`,
          );
        }
      }
    }

    // Build canonical candidate evidence list
    const canonicalMatches: CanonicalCandidateMatchEvidence[] = [];
    for (const [cid, fieldSet] of matchedFieldsByConcept.entries()) {
      const canon = canonIdx.byId.get(cid);
      if (!canon) continue;
      const fields = Array.from(fieldSet);
      const exactSurfaceHit =
        (values.enExpression && canon.enValues.includes(values.enExpression.trim())) ||
        (values.trExpression && canon.trValues.includes(values.trExpression.trim())) ||
        (values.abbreviation && canon.abbrValues.includes(values.abbreviation.trim())) ||
        (values.enExpression && canon.abbrValues.includes(values.enExpression.trim()));

      canonicalMatches.push({
        conceptId: cid,
        conceptRevision: canon.concept.revision,
        conceptLifecycleStatus: canon.concept.lifecycleStatus,
        preferredLabel: canon.preferredLabel,
        canonicalEnExpressions: canon.enValues,
        canonicalTrExpressions: canon.trValues,
        canonicalAbbreviations: canon.abbrValues,
        canonicalSubjectFields: canon.subjectFields,
        canonicalDefinitions: canon.definitions,
        matchedFields: fields,
        matchStrength: exactSurfaceHit ? 'exact-surface' : 'conservative-case-fold',
        hasProtectedExpression: canon.hasProtectedExpression,
        isInactiveTarget: !canon.isActive,
        rationale: !canon.isActive
          ? `Matched ${canon.concept.lifecycleStatus} canonical concept "${canon.preferredLabel}" on ${fields.join(', ')} (inactive/restricted target).`
          : `Conservative ${exactSurfaceHit ? 'exact' : 'case-folded'} match on ${fields.join(', ')} against canonical concept "${canon.preferredLabel}".`,
      });
    }

    // Attach optional compatible local semantic advisory suggestions (strictly advisory; NEVER asserts identity!)
    for (const sem of semanticByRowId.get(row.rowId) ?? []) {
      if (matchedFieldsByConcept.has(sem.conceptId)) continue;
      const canon = canonIdx.byId.get(sem.conceptId);
      if (!canon) continue;
      canonicalMatches.push({
        conceptId: sem.conceptId,
        conceptRevision: canon.concept.revision,
        conceptLifecycleStatus: canon.concept.lifecycleStatus,
        preferredLabel: canon.preferredLabel,
        canonicalEnExpressions: canon.enValues,
        canonicalTrExpressions: canon.trValues,
        canonicalAbbreviations: canon.abbrValues,
        canonicalSubjectFields: canon.subjectFields,
        canonicalDefinitions: canon.definitions,
        matchedFields: [],
        matchStrength: 'advisory-semantic',
        hasProtectedExpression: canon.hasProtectedExpression,
        isInactiveTarget: !canon.isActive,
        semanticAdvisoryScore: sem.similarityScore,
        rationale: `Advisory local semantic similarity (${sem.similarityScore.toFixed(2)}): ${sem.advisoryNote} (score does not establish scientific equivalence).`,
      });
    }

    canonicalMatches.sort((a, b) => {
      // Exact/lexical matches before advisory semantic
      const aSem = a.matchStrength === 'advisory-semantic' ? 1 : 0;
      const bSem = b.matchStrength === 'advisory-semantic' ? 1 : 0;
      if (aSem !== bSem) return aSem - bSem;
      if (a.isInactiveTarget !== b.isInactiveTarget) return a.isInactiveTarget ? 1 : -1;
      if (b.matchedFields.length !== a.matchedFields.length) {
        return b.matchedFields.length - a.matchedFields.length;
      }
      return compareCodeUnits(a.conceptId, b.conceptId);
    });

    // Determine primary classification strictly from grounded exact/lexical matches (NOT advisory semantic scores)
    const groundedMatches = canonicalMatches.filter((m) => m.matchStrength !== 'advisory-semantic');
    const activeGrounded = groundedMatches.filter((m) => !m.isInactiveTarget);
    const inactiveCanonicalTarget =
      groundedMatches.length > 0 && groundedMatches.some((m) => m.isInactiveTarget);
    if (inactiveCanonicalTarget) inactiveTargetCount += 1;

    let classification: StagingReconciliationClassification = 'potentially-new';
    let primaryTargetConceptId: string | null = null;
    let fieldDiffs: readonly ReconciliationFieldDiff[] = [];
    let complementaryFieldsInStaged: readonly ReviewFieldKind[] = [];
    let missingFieldsInStaged: readonly ReviewFieldKind[] = [];
    let conflictingFields: readonly ReconciliationFieldDiff[] = [];
    let rationale = '';

    // Check if an active grounded match uniquely resolves by full EN/TR expression even when abbreviation is shared
    const strongFullTermMatches = activeGrounded.filter(
      (m) => m.matchedFields.includes('en-expression') || m.matchedFields.includes('tr-expression'),
    );

    const effectivePool =
      strongFullTermMatches.length === 1 && activeGrounded.length > 1
        ? strongFullTermMatches
        : activeGrounded.length > 0
          ? activeGrounded
          : groundedMatches;

    if (effectivePool.length === 0) {
      if (hasConflictingGroup) {
        classification = 'conflicting-field-values';
        rationale = `Staged group "${row.groupKey}" contains conflicting values across rows in this collection; resolve before G05 review.`;
      } else if (intraMatches.some((m) => m.relationKind === 'cross-group-homonym')) {
        classification = 'possible-homonym';
        rationale = `Possible homonym within this collection: abbreviation "${values.abbreviation}" appears with distinct full expressions.`;
      } else {
        classification = 'potentially-new';
        rationale =
          protectedCaseAdvisoryNotes.length > 0
            ? `No exact canonical match found. Classified as potentially new (not scientifically validated). ${protectedCaseAdvisoryNotes[0]}`
            : 'No grounded existing Lexicon match found. Classified as potentially new (requires human scientific verification; not yet validated).';
      }
    } else if (effectivePool.length > 1) {
      // Case E: Ambiguous / multiple potential concept matches (e.g., CAL -> Clinical attachment loss & Clinical attachment level)
      classification = 'ambiguous-multi-concept-match';
      primaryTargetConceptId = null;
      const topCanon = canonIdx.byId.get(effectivePool[0].conceptId);
      if (topCanon) {
        const diffRes = buildFieldDiffsForConcept(values, topCanon);
        fieldDiffs = diffRes.diffs;
        complementaryFieldsInStaged = diffRes.complementary;
        missingFieldsInStaged = diffRes.missingInStaged;
        conflictingFields = diffRes.conflicts;
      }
      rationale = `Ambiguous match across ${effectivePool.length} canonical concepts (${effectivePool.map((m) => `"${m.preferredLabel}"`).join(', ')}). Distinct meanings must be preserved; explicit human disambiguation is required.`;
    } else {
      // Single grounded candidate concept
      const single = effectivePool[0];
      primaryTargetConceptId = single.conceptId;
      const canon = canonIdx.byId.get(single.conceptId)!;
      const diffRes = buildFieldDiffsForConcept(values, canon);
      fieldDiffs = diffRes.diffs;
      complementaryFieldsInStaged = diffRes.complementary;
      missingFieldsInStaged = diffRes.missingInStaged;
      conflictingFields = diffRes.conflicts;

      // Detect homonym: matched ONLY on abbreviation while full EN or TR expression disagrees with canonical
      const matchedOnlyOnAbbr =
        single.matchedFields.length === 1 && single.matchedFields[0] === 'abbreviation';
      const hasFullTermDisagreement = conflictingFields.some(
        (c) => c.fieldKind === 'en-expression' || c.fieldKind === 'tr-expression',
      );

      if (matchedOnlyOnAbbr && hasFullTermDisagreement) {
        classification = 'possible-homonym';
        rationale = `Possible homonym: abbreviation "${values.abbreviation}" matches canonical "${canon.preferredLabel}", but full expression differs (${conflictingFields.map((c) => `"${c.stagedValue}" vs "${c.existingValue}"`).join('; ')}). Preserve distinct concepts unless confirmed equivalent.`;
      } else if (conflictingFields.length > 0 || hasConflictingGroup) {
        // Case D: Conflicting field values (e.g., TR "Klinik bağlantı kaybı" vs "Klinik ataşman kaybı")
        classification = 'conflicting-field-values';
        rationale =
          conflictingFields.length > 0
            ? `Potential match to "${canon.preferredLabel}" with conflicting field value(s): ${conflictingFields.map((c) => `${c.fieldLabel} ("${c.stagedValue}" vs existing "${c.existingValue}")`).join('; ')}. Existing canonical values are never overwritten automatically.`
            : `Staged group "${row.groupKey}" has conflicting values across rows in this collection.`;
      } else if (complementaryFieldsInStaged.length > 0) {
        // Case C: More complete imported record (supplies compatible missing fields)
        classification = 'imported-more-complete';
        rationale = `Compatible potential match to "${canon.preferredLabel}" with ${complementaryFieldsInStaged.length} complementary field(s) missing from canonical Lexicon (${complementaryFieldsInStaged.join(', ')}). Stage complementary fields for review without creating a duplicate concept.`;
      } else if (missingFieldsInStaged.length > 0) {
        // Case B: Less complete imported record (canonical already has richer data)
        classification = 'imported-less-complete';
        rationale = `Imported row matches "${canon.preferredLabel}" but is less complete (canonical Lexicon already contains richer ${missingFieldsInStaged.join(', ')}). Preserve all existing canonical information.`;
      } else {
        // Case A: Exact potential overlap
        classification = 'exact-potential-overlap';
        rationale = `Exact potential overlap with canonical concept "${canon.preferredLabel}" (${single.matchedFields.join(', ')}). Matching text does not prove identical scientific meaning; human confirmation required.`;
      }

      if (single.isInactiveTarget) {
        rationale += ` Warning: matched canonical concept is "${single.conceptLifecycleStatus}" (inactive/restricted target).`;
      }
    }

    // Increment summary counters
    switch (classification) {
      case 'exact-potential-overlap':
        exactOverlapCount += 1;
        break;
      case 'imported-less-complete':
        lessCompleteCount += 1;
        break;
      case 'imported-more-complete':
        moreCompleteCount += 1;
        break;
      case 'conflicting-field-values':
        conflictingCount += 1;
        break;
      case 'ambiguous-multi-concept-match':
        ambiguousCount += 1;
        break;
      case 'possible-homonym':
        homonymCount += 1;
        break;
      case 'potentially-new':
        potentiallyNewCount += 1;
        break;
      default:
        break;
    }

    const result: StagedRowReconciliationResult = {
      rowId: row.rowId,
      classification,
      primaryTargetConceptId,
      canonicalMatches,
      fieldDiffs,
      missingFieldsInStaged,
      complementaryFieldsInStaged,
      conflictingFields,
      intraCollectionMatches: intraMatches,
      crossCollectionMatches: crossMatches,
      protectedNotation,
      protectedCaseAdvisoryNotes,
      inactiveCanonicalTarget,
      hasIntraCollectionDuplicate,
      hasCrossCollectionOverlap,
      hasConflictingGroup,
      hasFormulaWarning: row.hasFormulaWarning,
      isDecisionStale,
      staleDecisionReason,
      rationale,
    };

    rowsById[row.rowId] = result;
    orderedResults.push(result);
  }

  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    collectionId: collection.collectionId,
    collectionRevision: collection.collectionRevision,
    collectionContentDigest: collection.contentDigest,
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    comparedCollectionIds: compareCollections.map((c) => c.collectionId),
    rowsById,
    orderedResults,
    counts: {
      totalRows: collection.rows.length,
      conceptGroupCount: distinctGroups.size,
      validRows,
      invalidRows,
      exactOverlapCount,
      lessCompleteCount,
      moreCompleteCount,
      conflictingCount,
      ambiguousCount,
      homonymCount,
      potentiallyNewCount,
      protectedNotationCount,
      inactiveTargetCount,
      intraCollectionDuplicateCount,
      crossCollectionOverlapCount,
      conflictingGroupCount,
      unresolvedDecisionCount,
      decidedCount,
      staleDecisionCount,
    },
    elapsedMs: Math.max(0, Math.round((endMs - startMs) * 100) / 100),
  };
}

/**
 * Clean G05 Adapter Boundary: projects a reconciled G04 `StagedCollectionRow` into the
 * established `SharedReviewTargetEvaluation` contract (`sourceKind: 'staging-collection'`).
 *
 * Strictly read-only projection in G04: performs ZERO AI execution and ZERO canonical writes.
 */
export function projectStagedRowToSharedReviewTarget(params: {
  readonly collection: StagingCollectionRecord;
  readonly row: StagedCollectionRow;
  readonly reconciliation: StagedRowReconciliationResult;
  readonly snapshot: LibrarySnapshot;
}): SharedReviewTargetEvaluation {
  const { collection, row, reconciliation, snapshot } = params;
  const targetId = `${collection.collectionId}::${row.rowId}`;

  const suitabilityMap: Record<StagingReconciliationClassification, SuitabilityClassification> = {
    'exact-potential-overlap': 'possible-duplicate',
    'imported-less-complete': 'possible-duplicate',
    'imported-more-complete': 'suitable',
    'conflicting-field-values': 'context-dependent',
    'ambiguous-multi-concept-match': 'context-dependent',
    'possible-homonym': 'context-dependent',
    'potentially-new': 'suitable',
    'invalid-or-incomplete': 'possibly-non-term',
  };

  const fieldProposals: FieldProposal[] = reconciliation.fieldDiffs
    .filter((d) => d.status !== 'both-empty')
    .map((d) => ({
      proposalId: `${targetId}::${d.fieldKind}`,
      targetId,
      fieldKind: d.fieldKind,
      fieldLabel: d.fieldLabel,
      originalValue: d.existingValue,
      proposedValue: d.stagedValue,
      status:
        d.status === 'conflict'
          ? 'conflict-flagged'
          : d.status === 'matched' || d.status === 'missing-in-staged'
            ? 'kept-existing'
            : 'proposed',
      coveredByReview: false,
      rationale: reconciliation.rationale,
      hasConflict: d.status === 'conflict' || reconciliation.inactiveCanonicalTarget,
      isProtectedNotation: reconciliation.protectedNotation,
      ...(d.status === 'conflict'
        ? {
            conflictReason: `Staged "${d.stagedValue}" conflicts with existing "${d.existingValue}".`,
          }
        : {}),
      ...(reconciliation.primaryTargetConceptId
        ? { targetConceptId: reconciliation.primaryTargetConceptId }
        : {}),
      humanDecision: 'pending',
    }));

  const displaySurface = getPrimaryDisplaySurface(row.workingValues);
  const languageTag =
    row.workingValues.languageTag === 'tr'
      ? 'tr'
      : row.workingValues.languageTag === 'en-GB'
        ? 'en-GB'
        : row.workingValues.languageTag === 'en-US'
          ? 'en-US'
          : 'en';

  const recommendedAction =
    reconciliation.classification === 'invalid-or-incomplete'
      ? 'dismiss-noise'
      : reconciliation.primaryTargetConceptId
        ? 'approve-link-existing'
        : 'approve-create-concept';

  const sourceReceipt = collection.sources.find((s) => s.sourceId === row.sourceId);
  const perRowDigest = computeStagedRowReviewTargetDigestSync({
    collectionId: collection.collectionId,
    collectionGeneration: collection.collectionGeneration,
    sourceId: row.sourceId,
    mappingDigest: sourceReceipt?.mappingDigest ?? '',
    row,
  });

  return {
    identity: {
      sourceKind: 'staging-collection',
      targetId,
      libraryGeneration: snapshot.libraryGeneration,
      baseLibraryRevision: snapshot.libraryRevision,
      contentDigest: perRowDigest,
      sourceRunId: collection.collectionId,
      sourceTextDigest: `${collection.collectionGeneration}:${sourceReceipt?.mappingDigest ?? 'none'}`,
    },
    displaySurface,
    normalizedSurface: displaySurface.trim().toLowerCase(),
    languageTag,
    occurrenceCount: 1,
    representativeOccurrenceId: row.rowId,
    contextSnippet: row.workingValues.definition ?? row.workingValues.notes ?? row.sourceName,
    recommendedAction,
    objective: 'fill-missing',
    deepReview: false,
    providerId: 'manual-packet',
    modelId: 'g04-local-reconciler-v1',
    suitability: {
      targetId,
      classification: suitabilityMap[reconciliation.classification],
      rationale: reconciliation.rationale,
      independentOfEnrichment: true,
      humanDecision: 'pending',
      ...(reconciliation.primaryTargetConceptId
        ? { duplicateTargetConceptId: reconciliation.primaryTargetConceptId }
        : {}),
    },
    fieldProposals,
    requestedFields: ['en-expression', 'tr-expression', 'abbreviation', 'subject-field', 'definition'],
    coveredFields: [],
    isFullyFieldCovered: false,
    hasAnyConflict:
      reconciliation.conflictingFields.length > 0 ||
      reconciliation.hasConflictingGroup ||
      reconciliation.inactiveCanonicalTarget,
    isProtected: reconciliation.protectedNotation,
    humanTargetStatus: 'awaiting-review',
    canonicalApplicationStatus: 'staged',
  };
}

// --- Controlled G04 Synthetic Fixtures & Multi-File 2,000-Row Scale Generator ---

export const G04_SCIENTIFIC_CASES_FIXTURE_ID = 'g04-synth-scientific-reconciliation-cases-v1' as const;

export const G04_SCIENTIFIC_CASES_CSV_TEXT = [
  'concept_group,en_expression,tr_expression,abbreviation,subject_field,definition,notes',
  // Case A: Exact potential overlap (EN + TR + abbr + subject match canonical)
  'G04-A,Clinical attachment loss,Klinik ataşman kaybı,CAL,Periodontology,Loss of periodontal connective tissue attachment,Case A exact overlap',
  // Case B: Less complete imported record (EN only where canonical has EN + TR + CAL + Periodontology)
  'G04-B,Clinical attachment loss,,,,,Case B less complete imported record',
  // Case C: More complete imported record (canonical has EN + TR; imported adds GCF + Periodontology)
  'G04-C,Gingival crevicular fluid,Dişeti oluğu sıvısı,GCF,Periodontology,Inflammatory exudate collected from the gingival sulcus,Case C complementary fields',
  // Case D: Conflicting Turkish translation
  'G04-D,Clinical attachment loss,Klinik bağlantı kaybı,CAL,Periodontology,,Case D conflicting Turkish translation',
  // Case E: Ambiguous abbreviation (CAL matches both Clinical attachment loss and Clinical attachment level)
  'G04-E,,,CAL,Periodontology,,Case E ambiguous abbreviation CAL',
  // Case F: Potentially new concept (no canonical match)
  'G04-F,Supracrestal tissue attachment,Suprakrestal doku ataşmanı,STA,Periodontology,Combined dimension of junctional epithelium and supracrestal connective tissue attachment,Case F potentially new',
  // Turkish-only record
  'G04-TR-ONLY,,Dişeti çekilmesi,,Periodontoloji,Dişeti kenarının mine-sement sınırının apikaline yer değiştirmesi,Turkish-only scientific record',
  // Protected scientific notation pairs (distinct from p53 / Co / CD4+ in canonical)
  'G04-P53-PROT,P53,,,Molecular oncology,Tumor protein P53 (distinct case from p53 gene symbol),Protected case P53',
  'G04-CO-GAS,CO,Karbon monoksit,CO,Toxicology,Carbon monoxide (distinct from Co cobalt symbol),Protected symbol CO',
  'G04-CD4PP,CD4++,,,Immunology,High-density CD4++ T cell subset (distinct from CD4+),Protected CD4++',
  'G04-TNF,TNF-α,Tümör nekroz faktörü alfa,TNF-α,Immunology,,Protected Greek TNF-α',
  'G04-TR-DOT,İnflamasyon belirteci,Işık mikroskobu / ıslak yayma,,Histoloji,,Turkish İ/I/ı/i preservation',
  // Formula-like inert cell
  'G04-FORM,=SUM(A1:B2)+TNF-α,,,Biochemistry,,Inert formula-leading literal string',
  // Intra-collection duplicate (exact repeat of Case F)
  'G04-F-DUP,Supracrestal tissue attachment,Suprakrestal doku ataşmanı,STA,Periodontology,,Intra-collection duplicate of Case F',
  // Conflicting group (two rows sharing G04-CONFLICT-GRP with different translations)
  'G04-CONFLICT-GRP,Alveolar bone resorption,Alveoler kemik rezorpsiyonu,,Periodontology,,Group conflict row 1',
  'G04-CONFLICT-GRP,Alveolar bone resorption,Alveoler kemik erimesi,,Periodontology,,Group conflict row 2',
].join('\n');

export interface G04SyntheticScaleFile {
  readonly fileIndex: number;
  readonly filename: string;
  readonly delimiter: ',';
  readonly rowCount: number;
  readonly rawText: string;
}

/**
 * Generates a deterministic 2,000-row synthetic reconciliation workload partitioned across
 * 3 individually bounded files (700 + 700 + 600 = 2,000 rows; each <= 1,000 rows & < 2 MiB)
 * with exact verifiable distribution against a matching synthetic baseline Lexicon:
 * - 300 exact potential overlaps
 * - 100 more-complete (complementary) records
 * - 70 conflicting-translation records
 * - 30 ambiguous multi-concept abbreviation records
 * - 1,500 potentially new records
 */
export function buildG04Synthetic2000RowWorkload(): {
  readonly files: readonly G04SyntheticScaleFile[];
  readonly expectedCounts: {
    readonly totalRows: 2000;
    readonly exactOverlap: 300;
    readonly moreComplete: 100;
    readonly conflicting: 70;
    readonly ambiguous: 30;
    readonly potentiallyNew: 1500;
  };
} {
  const header = 'concept_group,en_expression,tr_expression,abbreviation,subject_field,definition';
  const allDataLines: string[] = [];

  // 1..300: Exact potential overlaps
  for (let i = 1; i <= 300; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `OV-${code},Synthetic exact term ${code},Sentetik tam terim ${code},SET${code},Biomedical Engineering,Synthetic overlap definition ${code}`,
    );
  }

  // 301..400 (100): More complete / complementary records (Lexicon has EN + TR only; staged adds Abbr + Subject)
  for (let i = 1; i <= 100; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `CP-${code},Synthetic complementary term ${code},Sentetik tamamlayıcı terim ${code},SCT${code},Clinical Immunology,`,
    );
  }

  // 401..470 (70): Conflicting Turkish translation
  for (let i = 1; i <= 70; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `CF-${code},Synthetic conflict term ${code},Alternatif çakışan çeviri ${code},,,`,
    );
  }

  // 471..500 (30): Ambiguous abbreviations (each AMBxxxx exists on TWO distinct canonical concepts)
  for (let i = 1; i <= 30; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(`AM-${code},,,AMB${code},Periodontology,`);
  }

  // 501..2000 (1,500): Potentially new records
  for (let i = 1; i <= 1500; i += 1) {
    const code = String(i).padStart(4, '0');
    allDataLines.push(
      `NW-${code},Synthetic novel scientific term ${code},Sentetik yeni bilimsel terim ${code},SNT${code},Translational Medicine,`,
    );
  }

  const slices: Array<{ filename: string; rows: string[] }> = [
    { filename: 'g04-synth-scale-part1-700.csv', rows: allDataLines.slice(0, 700) },
    { filename: 'g04-synth-scale-part2-700.csv', rows: allDataLines.slice(700, 1400) },
    { filename: 'g04-synth-scale-part3-600.csv', rows: allDataLines.slice(1400, 2000) },
  ];

  const files: G04SyntheticScaleFile[] = slices.map((s, idx) => ({
    fileIndex: idx + 1,
    filename: s.filename,
    delimiter: ',',
    rowCount: s.rows.length,
    rawText: [header, ...s.rows].join('\n'),
  }));

  return deepFreeze({
    files,
    expectedCounts: {
      totalRows: 2000,
      exactOverlap: 300,
      moreComplete: 100,
      conflicting: 70,
      ambiguous: 30,
      potentiallyNew: 1500,
    },
  });
}

/**
 * Helper summarizing which canonical expressions belong to a matched concept for clean UI display.
 */
export function formatCanonicalSummaryLabel(match: CanonicalCandidateMatchEvidence): string {
  const parts: string[] = [match.preferredLabel];
  if (match.canonicalTrExpressions.length > 0) {
    parts.push(`TR: ${match.canonicalTrExpressions[0]}`);
  }
  if (match.canonicalAbbreviations.length > 0) {
    parts.push(`[${match.canonicalAbbreviations.join(', ')}]`);
  }
  if (match.isInactiveTarget) {
    parts.push(`(${match.conceptLifecycleStatus})`);
  }
  return parts.join(' · ');
}

export function formatLanguageUseCompact(lang: LanguageUse | null): string {
  if (!lang) return '—';
  return formatLanguageUse(lang);
}
