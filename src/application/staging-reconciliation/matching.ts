import { compareCodeUnits, type LibrarySnapshot } from '../../domain/schema';
import type { ReviewFieldKind } from '../../domain/shared-terminology-review';
import {
  computeStagedRowWorkingDigestSync,
  getPrimaryDisplaySurface,
  hasProtectedScientificNotationInValues,
  type StagedCollectionRow,
  type StagingCollectionRecord,
  type StagingFieldValues,
  type StagingSourceReceipt,
} from '../../domain/staging-collections';
import {
  getRowMatchKeys,
  makeCaseInsensitiveAdvisoryKey,
  makeFieldConservativeKey,
  makeIntraRowSignature,
  normalizeComparableSubject,
  resolveCanonicalConceptIndex,
} from './canonical-index';
import type {
  CanonicalCandidateMatchEvidence,
  CanonicalConceptIndex,
  CrossCollectionMatchEvidence,
  IntraCollectionMatchEvidence,
  OptionalLocalSemanticSuggestion,
  OtherCollectionRowEntry,
  ReconciliationFieldDiff,
  StagedRowReconciliationResult,
  StagingCollectionReconciliationReport,
  StagingReconciliationClassification,
  StagingReconciliationCounts,
} from './contracts';
import { buildFieldDiffsForConcept } from './field-diffs';

interface IntraCollectionIndexes {
  readonly intraBySignature: ReadonlyMap<string, readonly StagedCollectionRow[]>;
  readonly intraByAbbrKey: ReadonlyMap<string, readonly StagedCollectionRow[]>;
  readonly intraByGroupKey: ReadonlyMap<string, readonly StagedCollectionRow[]>;
  readonly distinctGroups: ReadonlySet<string>;
  readonly conflictingGroupKeys: ReadonlySet<string>;
}

interface CrossCollectionIndexes {
  readonly otherByEnKey: ReadonlyMap<string, readonly OtherCollectionRowEntry[]>;
  readonly otherByTrKey: ReadonlyMap<string, readonly OtherCollectionRowEntry[]>;
  readonly otherByAbbrKey: ReadonlyMap<string, readonly OtherCollectionRowEntry[]>;
}

function buildIntraCollectionIndexes(rows: readonly StagedCollectionRow[]): IntraCollectionIndexes {
  const intraBySignature = new Map<string, StagedCollectionRow[]>();
  const intraByEnKey = new Map<string, StagedCollectionRow[]>();
  const intraByTrKey = new Map<string, StagedCollectionRow[]>();
  const intraByAbbrKey = new Map<string, StagedCollectionRow[]>();
  const intraByGroupKey = new Map<string, StagedCollectionRow[]>();
  const distinctGroups = new Set<string>();

  for (const row of rows) {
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

  const conflictingGroupKeys = new Set<string>();
  for (const [gk, groupRows] of intraByGroupKey.entries()) {
    if (groupRows.length < 2) continue;
    const distinctEn = new Set<string>();
    const distinctTr = new Set<string>();
    const distinctSubj = new Set<string>();
    for (const r of groupRows) {
      if (r.workingValues.enExpression?.trim()) {
        distinctEn.add(
          makeFieldConservativeKey(r.workingValues.enExpression.trim(), {
            kind: 'language',
            tag: 'en',
          }),
        );
      }
      if (r.workingValues.trExpression?.trim()) {
        distinctTr.add(
          makeFieldConservativeKey(r.workingValues.trExpression.trim(), {
            kind: 'language',
            tag: 'tr',
          }),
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

  return {
    intraBySignature,
    intraByAbbrKey,
    intraByGroupKey,
    distinctGroups,
    conflictingGroupKeys,
  };
}

function buildCrossCollectionIndexes(
  compareCollections: readonly StagingCollectionRecord[],
): CrossCollectionIndexes {
  const otherByEnKey = new Map<string, OtherCollectionRowEntry[]>();
  const otherByTrKey = new Map<string, OtherCollectionRowEntry[]>();
  const otherByAbbrKey = new Map<string, OtherCollectionRowEntry[]>();

  for (const otherCol of compareCollections) {
    for (const r of otherCol.rows) {
      if (!r.isValid) continue;
      const keys = getRowMatchKeys(r.workingValues);
      const entry: OtherCollectionRowEntry = {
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

  return { otherByEnKey, otherByTrKey, otherByAbbrKey };
}

function evaluateRowDecisionFreshness(params: {
  readonly row: StagedCollectionRow;
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly sourcesById: ReadonlyMap<string, StagingSourceReceipt>;
  readonly canonIdx: CanonicalConceptIndex;
}): {
  readonly decided: boolean;
  readonly isDecisionStale: boolean;
  readonly staleDecisionReason: string | null;
} {
  const { row, collection, snapshot, sourcesById, canonIdx } = params;
  const dec = row.reconciliationDecision;
  if (dec.kind === 'unresolved') {
    return { decided: false, isDecisionStale: false, staleDecisionReason: null };
  }

  const currentRowDigest = computeStagedRowWorkingDigestSync(row);
  const currentSource = sourcesById.get(row.sourceId);
  const boundTargetId = dec.decidedAgainstTargetConceptId ?? dec.selectedTargetConceptId;
  const boundTargetCanon = boundTargetId ? canonIdx.byId.get(boundTargetId) : undefined;

  let isDecisionStale = false;
  let staleDecisionReason: string | null = null;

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

  return { decided: true, isDecisionStale, staleDecisionReason };
}

function collectIntraCollectionMatches(params: {
  readonly row: StagedCollectionRow;
  readonly values: StagingFieldValues;
  readonly keys: ReturnType<typeof getRowMatchKeys>;
  readonly intraIdx: IntraCollectionIndexes;
}): {
  readonly intraMatches: readonly IntraCollectionMatchEvidence[];
  readonly hasIntraCollectionDuplicate: boolean;
  readonly hasConflictingGroup: boolean;
} {
  const { row, values, keys, intraIdx } = params;
  const intraMatches: IntraCollectionMatchEvidence[] = [];
  const seenPeerIds = new Set<string>();
  const sig = makeIntraRowSignature(values);
  const sigPeers = intraIdx.intraBySignature.get(sig) ?? [];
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

  const hasConflictingGroup = Boolean(row.groupKey && intraIdx.conflictingGroupKeys.has(row.groupKey));
  if (hasConflictingGroup && row.groupKey) {
    const groupPeers = intraIdx.intraByGroupKey.get(row.groupKey) ?? [];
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
    const abbrPeers = intraIdx.intraByAbbrKey.get(keys.abbrKey) ?? [];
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
  return { intraMatches, hasIntraCollectionDuplicate, hasConflictingGroup };
}

function collectCrossCollectionMatches(params: {
  readonly values: StagingFieldValues;
  readonly keys: ReturnType<typeof getRowMatchKeys>;
  readonly crossIdx: CrossCollectionIndexes;
}): readonly CrossCollectionMatchEvidence[] {
  const { values, keys, crossIdx } = params;
  const crossMatches: CrossCollectionMatchEvidence[] = [];
  const seenCrossKey = new Set<string>();
  const inspectOtherEntries = (
    entries: readonly OtherCollectionRowEntry[] | undefined,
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
  if (keys.enKey) inspectOtherEntries(crossIdx.otherByEnKey.get(keys.enKey), 'en-expression');
  if (keys.trKey) inspectOtherEntries(crossIdx.otherByTrKey.get(keys.trKey), 'tr-expression');
  if (keys.abbrKey) inspectOtherEntries(crossIdx.otherByAbbrKey.get(keys.abbrKey), 'abbreviation');
  return crossMatches;
}

function collectCanonicalAndSemanticMatches(params: {
  readonly rowId: string;
  readonly values: StagingFieldValues;
  readonly keys: ReturnType<typeof getRowMatchKeys>;
  readonly canonIdx: CanonicalConceptIndex;
  readonly semanticByRowId: ReadonlyMap<string, readonly OptionalLocalSemanticSuggestion[]>;
}): {
  readonly canonicalMatches: readonly CanonicalCandidateMatchEvidence[];
  readonly protectedCaseAdvisoryNotes: readonly string[];
} {
  const { rowId, values, keys, canonIdx, semanticByRowId } = params;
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
  for (const sem of semanticByRowId.get(rowId) ?? []) {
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

  return { canonicalMatches, protectedCaseAdvisoryNotes };
}

function classifyCanonicalAndGroupMatch(params: {
  readonly row: StagedCollectionRow;
  readonly values: StagingFieldValues;
  readonly canonicalMatches: readonly CanonicalCandidateMatchEvidence[];
  readonly intraMatches: readonly IntraCollectionMatchEvidence[];
  readonly protectedCaseAdvisoryNotes: readonly string[];
  readonly hasConflictingGroup: boolean;
  readonly canonIdx: CanonicalConceptIndex;
}): {
  readonly classification: StagingReconciliationClassification;
  readonly primaryTargetConceptId: string | null;
  readonly fieldDiffs: readonly ReconciliationFieldDiff[];
  readonly complementaryFieldsInStaged: readonly ReviewFieldKind[];
  readonly missingFieldsInStaged: readonly ReviewFieldKind[];
  readonly conflictingFields: readonly ReconciliationFieldDiff[];
  readonly inactiveCanonicalTarget: boolean;
  readonly rationale: string;
} {
  const {
    row,
    values,
    canonicalMatches,
    intraMatches,
    protectedCaseAdvisoryNotes,
    hasConflictingGroup,
    canonIdx,
  } = params;

  // Determine primary classification strictly from grounded exact/lexical matches (NOT advisory semantic scores)
  const groundedMatches = canonicalMatches.filter((m) => m.matchStrength !== 'advisory-semantic');
  const activeGrounded = groundedMatches.filter((m) => !m.isInactiveTarget);
  const inactiveCanonicalTarget =
    groundedMatches.length > 0 && groundedMatches.some((m) => m.isInactiveTarget);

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

  return {
    classification,
    primaryTargetConceptId,
    fieldDiffs,
    complementaryFieldsInStaged,
    missingFieldsInStaged,
    conflictingFields,
    inactiveCanonicalTarget,
    rationale,
  };
}

export function reconcileStagingCollectionCore(params: {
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

  // 3. Index intra-collection rows once — O(N) & 5. conflicting group keys
  const intraIdx = buildIntraCollectionIndexes(collection.rows);

  // 4. Index explicitly selected other Staging Collections once — O(K)
  const crossIdx = buildCrossCollectionIndexes(compareCollections);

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
    const freshness = evaluateRowDecisionFreshness({
      row,
      collection,
      snapshot,
      sourcesById,
      canonIdx,
    });
    if (freshness.decided) {
      decidedCount += 1;
      if (freshness.isDecisionStale) staleDecisionCount += 1;
    } else {
      unresolvedDecisionCount += 1;
    }
    const { isDecisionStale, staleDecisionReason } = freshness;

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
    const { intraMatches, hasIntraCollectionDuplicate, hasConflictingGroup } =
      collectIntraCollectionMatches({ row, values, keys, intraIdx });
    if (hasIntraCollectionDuplicate) intraCollectionDuplicateCount += 1;
    if (hasConflictingGroup) conflictingGroupCount += 1;

    // B. Cross-collection comparisons (explicitly selected other collections only)
    const crossMatches = collectCrossCollectionMatches({ values, keys, crossIdx });
    const hasCrossCollectionOverlap = crossMatches.length > 0;
    if (hasCrossCollectionOverlap) crossCollectionOverlapCount += 1;

    // C. Canonical Lexicon conservative matching & optional semantic advisory suggestions
    const { canonicalMatches, protectedCaseAdvisoryNotes } = collectCanonicalAndSemanticMatches({
      rowId: row.rowId,
      values,
      keys,
      canonIdx,
      semanticByRowId,
    });

    const classified = classifyCanonicalAndGroupMatch({
      row,
      values,
      canonicalMatches,
      intraMatches,
      protectedCaseAdvisoryNotes,
      hasConflictingGroup,
      canonIdx,
    });
    if (classified.inactiveCanonicalTarget) inactiveTargetCount += 1;

    const countsDeltaClassification = classified.classification;
    switch (countsDeltaClassification) {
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
      classification: classified.classification,
      primaryTargetConceptId: classified.primaryTargetConceptId,
      canonicalMatches,
      fieldDiffs: classified.fieldDiffs,
      missingFieldsInStaged: classified.missingFieldsInStaged,
      complementaryFieldsInStaged: classified.complementaryFieldsInStaged,
      conflictingFields: classified.conflictingFields,
      intraCollectionMatches: intraMatches,
      crossCollectionMatches: crossMatches,
      protectedNotation,
      protectedCaseAdvisoryNotes,
      inactiveCanonicalTarget: classified.inactiveCanonicalTarget,
      hasIntraCollectionDuplicate,
      hasCrossCollectionOverlap,
      hasConflictingGroup,
      hasFormulaWarning: row.hasFormulaWarning,
      isDecisionStale,
      staleDecisionReason,
      rationale: classified.rationale,
    };

    rowsById[row.rowId] = result;
    orderedResults.push(result);
  }

  const endMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const counts: StagingReconciliationCounts = {
    totalRows: collection.rows.length,
    conceptGroupCount: intraIdx.distinctGroups.size,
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
  };

  return {
    collectionId: collection.collectionId,
    collectionRevision: collection.collectionRevision,
    collectionContentDigest: collection.contentDigest,
    libraryGeneration: snapshot.libraryGeneration,
    libraryRevision: snapshot.libraryRevision,
    comparedCollectionIds: compareCollections.map((c) => c.collectionId),
    rowsById,
    orderedResults,
    counts,
    elapsedMs: Math.max(0, Math.round((endMs - startMs) * 100) / 100),
  };
}
