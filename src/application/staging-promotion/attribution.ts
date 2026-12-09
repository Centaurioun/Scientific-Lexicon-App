import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
  isSha256HexDigest,
  type ExpectedCanonicalOpSpec,
} from '@/domain/canonical-audit-ownership';
import type { ChangeOp, ChangePayload } from '@/domain/changes';
import { formatLanguageUse, type LibrarySnapshot } from '@/domain/schema';
import type {
  ReviewFieldKind,
  SharedReviewTargetEvaluation,
} from '@/domain/shared-terminology-review';
import {
  computeStagedRowWorkingDigestSync,
  sha256Utf8Sync,
  type StagedCollectionRow,
  type StagingCollectionRecord,
  type StagingExpectedCanonicalOpSpec,
  type StagingRowPromotionStatus,
  type StagingSourceReceipt,
} from '@/domain/staging-collections';
import {
  PROMOTION_CREATE_DECISIONS,
  PROMOTION_ENRICH_DECISIONS,
  type StagingApprovedRowSpec,
} from './contracts';
import {
  deriveExpectedCreateExprSpecs,
  isStagedImportExternalRef,
  VALID_EXPRESSION_FIELD_KINDS,
} from './expression-spec';
import {
  hasValidStagingSourceProvenance,
  resolveHumanSelectedFieldValue,
  toLangUse,
} from './row-selection';

export interface CanonicalStagingBatchAttributionResult {
  readonly verifiedRowOutcomes: Readonly<
    Record<
      string,
      {
        readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
        readonly conceptId: string;
      }
    >
  >;
  readonly verifiedPromotedRowIds: readonly string[];
  readonly verifiedCreatedConceptIds: readonly string[];
  readonly verifiedUpdatedConceptIds: readonly string[];
  readonly sanitizedExpectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly allBatchRowsVerified: boolean;
  readonly ambiguousRowIds: readonly string[];
  readonly reason?: string;
}


interface CanonicalStagingBatchAttributionInput {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly batchId: string;
  readonly expectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly claimedPromotedRowIds: readonly string[];
  readonly claimedRowOutcomes: readonly {
    readonly rowId: string;
    readonly status: StagingRowPromotionStatus;
    readonly conceptId: string | null;
  }[];
  readonly verifiedBatchPayload?: ChangePayload;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
}

interface PreparedCanonicalStagingAttributionEvidence {
  readonly auditByOpId: ReadonlyMap<string, LibrarySnapshot['audit'][number]>;
  readonly provById: ReadonlyMap<string, LibrarySnapshot['provenance'][number]>;
  readonly conceptById: ReadonlyMap<string, LibrarySnapshot['concepts'][number]>;
  readonly expressionById: ReadonlyMap<string, LibrarySnapshot['expressions'][number]>;
  readonly rowById: ReadonlyMap<string, StagedCollectionRow>;
  readonly sourceById: ReadonlyMap<string, StagingSourceReceipt>;
  readonly trustedBatchPayload: ChangePayload | null;
  readonly trustedPayloadOpsByOpId: ReadonlyMap<string, ChangeOp>;
}

type CanonicalStagingAttributionEvidencePreparationResult =
  | {
      readonly ok: true;
      readonly evidence: PreparedCanonicalStagingAttributionEvidence;
    }
  | {
      readonly ok: false;
      readonly reason: string;
    };

function buildEmptyCanonicalStagingBatchAttributionFailure(
  expectedOps: readonly StagingExpectedCanonicalOpSpec[],
  reason: string,
): CanonicalStagingBatchAttributionResult {
  return {
    verifiedRowOutcomes: {},
    verifiedPromotedRowIds: [],
    verifiedCreatedConceptIds: [],
    verifiedUpdatedConceptIds: [],
    sanitizedExpectedOps: expectedOps.map((spec) => ({
      opId: spec.opId,
      kind: spec.kind,
      recordIds: [...spec.recordIds],
    })),
    allBatchRowsVerified: false,
    ambiguousRowIds: [],
    reason,
  };
}

function prepareCanonicalStagingAttributionEvidence(
  input: CanonicalStagingBatchAttributionInput,
): CanonicalStagingAttributionEvidencePreparationResult {
  const { collection, snapshot, batchId, expectedOps } = input;

  // 1. Cryptographically bind batchId to this exact (collectionId, collectionGeneration).
  const expectedColGenHash = sha256Utf8Sync(
    `${collection.collectionId}:${collection.collectionGeneration}`,
  ).slice(0, 10);
  if (!batchId.startsWith(`stg-batch-${expectedColGenHash}-`)) {
    return {
      ok: false,
      reason:
        'Canonical batchId prefix does not match this staging collectionId and collectionGeneration.',
    };
  }

  const auditEntries = snapshot.audit.filter((a) => a.batchId === batchId);
  if (auditEntries.length === 0 || auditEntries.length !== expectedOps.length) {
    return {
      ok: false,
      reason: 'Canonical audit entry count does not match expected batch operations.',
    };
  }
  const auditByOpId = new Map<string, LibrarySnapshot['audit'][number]>();
  for (const a of auditEntries) {
    if (auditByOpId.has(a.opId)) {
      return {
        ok: false,
        reason: `Duplicate canonical audit opId "${a.opId}" in batch "${batchId}".`,
      };
    }
    auditByOpId.set(a.opId, a);
  }

  const provById = new Map(snapshot.provenance.map((p) => [p.id, p]));
  const conceptById = new Map(snapshot.concepts.map((c) => [c.id, c]));
  const expressionById = new Map(snapshot.expressions.map((e) => [e.id, e]));
  const rowById = new Map(collection.rows.map((r) => [r.rowId, r]));
  const sourceById = new Map(collection.sources.map((s) => [s.sourceId, s]));

  const canonicalBatchRecord = snapshot.batches.find(
    (cb) => cb.batchId === batchId && cb.generation === snapshot.libraryGeneration,
  );
  const trustedBatchPayload: ChangePayload | null =
    input.verifiedBatchPayload &&
    canonicalBatchRecord &&
    input.verifiedBatchPayload.batchId === batchId &&
    input.verifiedBatchPayload.libraryGeneration === snapshot.libraryGeneration &&
    computeCanonicalProposalDigestSync(input.verifiedBatchPayload) === canonicalBatchRecord.digest
      ? input.verifiedBatchPayload
      : null;
  const trustedPayloadOpsByOpId = new Map(
    (trustedBatchPayload?.ops ?? []).map((op) => [op.opId, op]),
  );

  return {
    ok: true,
    evidence: {
      auditByOpId,
      provById,
      conceptById,
      expressionById,
      rowById,
      sourceById,
      trustedBatchPayload,
      trustedPayloadOpsByOpId,
    },
  };
}

interface DerivedOpAttribution {
  readonly opId: string;
  readonly rowId: string;
  readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
  readonly conceptId: string;
  readonly kind: string;
  readonly fieldKind?: ReviewFieldKind;
}

interface DerivedRowAttributionAggregate {
  readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
  readonly conceptId: string;
  hasCreateOp: boolean;
  readonly ops: DerivedOpAttribution[];
}

type SingleOpDerivationResult =
  | {
      readonly ok: true;
      readonly derived: DerivedOpAttribution;
      readonly createdConceptRowBinding?: {
        readonly conceptId: string;
        readonly rowId: string;
      };
    }
  | {
      readonly ok: false;
      readonly ambiguousDerivedRowId?: string;
    };

function verifyStagedRowAndSourceProvenance(params: {
  readonly rowId: string;
  readonly ext: {
    readonly fileDigest: string;
    readonly mappingDigest: string;
    readonly rowIndex: number;
  };
  readonly rowById: ReadonlyMap<string, StagedCollectionRow>;
  readonly sourceById: ReadonlyMap<string, StagingSourceReceipt>;
}): boolean {
  const row = params.rowById.get(params.rowId);
  if (!row || row.rowNumber !== params.ext.rowIndex) return false;
  const src = params.sourceById.get(row.sourceId);
  if (!hasValidStagingSourceProvenance(src)) return false;
  return src.rawByteSha256 === params.ext.fileDigest && src.mappingDigest === params.ext.mappingDigest;
}

function deriveCreateConceptOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly collectionId: string;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): SingleOpDerivationResult {
  const { spec, audit, collectionId, evidence } = params;
  if (audit.recordIds.length !== 3) {
    return { ok: false };
  }
  const [conceptId, firstExprId, firstProvId] = audit.recordIds as [string, string, string];
  const prov = evidence.provById.get(firstProvId);
  if (
    !prov ||
    prov.kind !== 'staged-import' ||
    prov.expressionId !== firstExprId ||
    !isStagedImportExternalRef(prov.externalRef) ||
    prov.externalRef.reviewedAction !== 'create-new-concept'
  ) {
    return { ok: false };
  }
  const derivedRowId = prov.externalRef.rowId;
  const expectedConceptId = `stg-c-${sha256Utf8Sync(`${collectionId}:${derivedRowId}`).slice(0, 16)}`;
  const expectedFirstExprId = `stg-e0-${sha256Utf8Sync(`${conceptId}:0`).slice(0, 14)}`;
  const expectedFirstProvId = `stg-pv0-${sha256Utf8Sync(firstExprId).slice(0, 14)}`;
  const expectedOpId = `op-cc-${sha256Utf8Sync(conceptId).slice(0, 14)}`;

  if (
    conceptId !== expectedConceptId ||
    firstExprId !== expectedFirstExprId ||
    firstProvId !== expectedFirstProvId ||
    audit.opId !== expectedOpId ||
    !verifyStagedRowAndSourceProvenance({
      rowId: derivedRowId,
      ext: prov.externalRef,
      rowById: evidence.rowById,
      sourceById: evidence.sourceById,
    })
  ) {
    return { ok: false, ambiguousDerivedRowId: derivedRowId };
  }

  return {
    ok: true,
    createdConceptRowBinding: { conceptId, rowId: derivedRowId },
    derived: {
      opId: spec.opId,
      rowId: derivedRowId,
      status: 'promoted-new',
      conceptId,
      kind: audit.kind,
    },
  };
}

function deriveAddExpressionOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly collectionId: string;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): SingleOpDerivationResult {
  const { spec, audit, collectionId, evidence } = params;
  if (audit.recordIds.length !== 3) {
    return { ok: false };
  }
  const [conceptId, exprId, provId] = audit.recordIds as [string, string, string];
  const prov = evidence.provById.get(provId);
  if (
    !prov ||
    prov.kind !== 'staged-import' ||
    prov.expressionId !== exprId ||
    !isStagedImportExternalRef(prov.externalRef)
  ) {
    return { ok: false };
  }
  const derivedRowId = prov.externalRef.rowId;
  const expectedProvId = `stg-pv-${sha256Utf8Sync(exprId).slice(0, 14)}`;
  const expectedOpId = `op-ae-${sha256Utf8Sync(exprId).slice(0, 14)}`;
  if (
    provId !== expectedProvId ||
    audit.opId !== expectedOpId ||
    !verifyStagedRowAndSourceProvenance({
      rowId: derivedRowId,
      ext: prov.externalRef,
      rowById: evidence.rowById,
      sourceById: evidence.sourceById,
    })
  ) {
    return { ok: false, ambiguousDerivedRowId: derivedRowId };
  }

  if (prov.externalRef.reviewedAction === 'create-new-concept') {
    const expectedConceptId = `stg-c-${sha256Utf8Sync(`${collectionId}:${derivedRowId}`).slice(0, 16)}`;
    let matchedFieldKind: ReviewFieldKind | undefined;
    for (const idx of [1, 2]) {
      for (const fk of VALID_EXPRESSION_FIELD_KINDS) {
        if (exprId === `stg-e${idx}-${sha256Utf8Sync(`${conceptId}:${idx}:${fk}`).slice(0, 14)}`) {
          matchedFieldKind = fk;
          break;
        }
      }
      if (matchedFieldKind) break;
    }
    if (conceptId !== expectedConceptId || !matchedFieldKind) {
      return { ok: false, ambiguousDerivedRowId: derivedRowId };
    }
    return {
      ok: true,
      derived: {
        opId: spec.opId,
        rowId: derivedRowId,
        status: 'promoted-new',
        conceptId,
        kind: audit.kind,
        fieldKind: matchedFieldKind,
      },
    };
  }

  if (prov.externalRef.reviewedAction === 'link-existing-concept') {
    let matchedFieldKind: ReviewFieldKind | undefined;
    for (const fk of VALID_EXPRESSION_FIELD_KINDS) {
      if (exprId === `stg-add-${sha256Utf8Sync(`${conceptId}:${derivedRowId}:${fk}`).slice(0, 14)}`) {
        matchedFieldKind = fk;
        break;
      }
    }
    if (prov.externalRef.targetConceptId !== conceptId || !matchedFieldKind) {
      return { ok: false, ambiguousDerivedRowId: derivedRowId };
    }
    return {
      ok: true,
      derived: {
        opId: spec.opId,
        rowId: derivedRowId,
        status: 'promoted-enriched',
        conceptId,
        kind: audit.kind,
        fieldKind: matchedFieldKind,
      },
    };
  }

  return { ok: false, ambiguousDerivedRowId: derivedRowId };
}

function deriveUpdateConceptMetadataOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly collectionRows: readonly StagedCollectionRow[];
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): SingleOpDerivationResult {
  const { spec, audit, collectionRows, evidence } = params;
  if (audit.recordIds.length !== 1) {
    return { ok: false };
  }
  const [conceptId] = audit.recordIds as [string];
  const matchingRows = collectionRows.filter(
    (r) => audit.opId === `op-um-${sha256Utf8Sync(`${conceptId}:${r.rowId}`).slice(0, 14)}`,
  );
  if (matchingRows.length !== 1) {
    return { ok: false };
  }
  const matchedRow = matchingRows[0]!;
  const src = evidence.sourceById.get(matchedRow.sourceId);
  if (!hasValidStagingSourceProvenance(src)) {
    return { ok: false, ambiguousDerivedRowId: matchedRow.rowId };
  }
  // Q01-A: Canonical storage records neither staged-import provenance nor pre/post
  // per-row field diffs for mutable Concept metadata updates. Without an authentic
  // ChangePayload verified against immutable snapshot.batches[].digest, safely refuse
  // automatic attribution rather than relying on opId hash + mutable Concept state.
  const payloadOp = evidence.trustedPayloadOpsByOpId.get(audit.opId);
  if (
    !evidence.trustedBatchPayload ||
    !payloadOp ||
    payloadOp.kind !== 'updateConceptMetadata' ||
    payloadOp.conceptId !== conceptId
  ) {
    return { ok: false, ambiguousDerivedRowId: matchedRow.rowId };
  }
  return {
    ok: true,
    derived: {
      opId: spec.opId,
      rowId: matchedRow.rowId,
      status: 'promoted-enriched',
      conceptId,
      kind: audit.kind,
    },
  };
}

function deriveHomonymCurationDecisionOpAttribution(params: {
  readonly spec: StagingExpectedCanonicalOpSpec;
  readonly audit: LibrarySnapshot['audit'][number];
  readonly decisions: LibrarySnapshot['decisions'];
  readonly createdConceptToRow: ReadonlyMap<string, string>;
}): SingleOpDerivationResult {
  const { spec, audit, decisions, createdConceptToRow } = params;
  if (audit.recordIds.length !== 1) {
    return { ok: false };
  }
  const [decisionId] = audit.recordIds as [string];
  const decision = decisions.find((d) => d.id === decisionId);
  const conceptId = decision?.conceptId ?? '';
  const derivedRowId = conceptId ? createdConceptToRow.get(conceptId) : undefined;
  const expectedOpId = conceptId ? `op-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}` : '';
  const expectedDecisionId = conceptId
    ? `dec-hom-${sha256Utf8Sync(`${conceptId}:hom`).slice(0, 12)}`
    : '';
  if (
    !decision ||
    !conceptId ||
    !derivedRowId ||
    decision.policyVersion !== 'duplicate-homonym-override-v1' ||
    audit.opId !== expectedOpId ||
    decisionId !== expectedDecisionId
  ) {
    return {
      ok: false,
      ...(derivedRowId ? { ambiguousDerivedRowId: derivedRowId } : {}),
    };
  }
  return {
    ok: true,
    derived: {
      opId: spec.opId,
      rowId: derivedRowId,
      status: 'promoted-new',
      conceptId,
      kind: audit.kind,
    },
  };
}

function deriveCanonicalStagingOperationAttributions(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly expectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): {
  readonly derivedByOpId: ReadonlyMap<string, DerivedOpAttribution>;
  readonly unresolvedOpIds: readonly string[];
  readonly ambiguousRowIds: Set<string>;
} {
  const { collection, snapshot, expectedOps, evidence } = params;
  const derivedByOpId = new Map<string, DerivedOpAttribution>();
  const createdConceptToRow = new Map<string, string>();
  const unresolvedOpIds: string[] = [];
  const ambiguousRowIds = new Set<string>();

  const recordOpFailure = (
    spec: StagingExpectedCanonicalOpSpec,
    ambiguousDerivedRowId?: string,
  ): void => {
    unresolvedOpIds.push(spec.opId);
    if (ambiguousDerivedRowId) ambiguousRowIds.add(ambiguousDerivedRowId);
    if (spec.rowId) ambiguousRowIds.add(spec.rowId);
  };

  // Pass 1: derive createConcept, addExpression, updateConceptMetadata independently from canonical data.
  for (const spec of expectedOps) {
    const audit = evidence.auditByOpId.get(spec.opId);
    if (!audit || audit.kind !== spec.kind) {
      recordOpFailure(spec);
      continue;
    }

    if (audit.kind === 'createConcept') {
      const res = deriveCreateConceptOpAttribution({
        spec,
        audit,
        collectionId: collection.collectionId,
        evidence,
      });
      if (!res.ok) {
        recordOpFailure(spec, res.ambiguousDerivedRowId);
        continue;
      }
      if (res.createdConceptRowBinding) {
        createdConceptToRow.set(
          res.createdConceptRowBinding.conceptId,
          res.createdConceptRowBinding.rowId,
        );
      }
      derivedByOpId.set(spec.opId, res.derived);
    } else if (audit.kind === 'addExpression') {
      const res = deriveAddExpressionOpAttribution({
        spec,
        audit,
        collectionId: collection.collectionId,
        evidence,
      });
      if (!res.ok) {
        recordOpFailure(spec, res.ambiguousDerivedRowId);
        continue;
      }
      derivedByOpId.set(spec.opId, res.derived);
    } else if (audit.kind === 'updateConceptMetadata') {
      const res = deriveUpdateConceptMetadataOpAttribution({
        spec,
        audit,
        collectionRows: collection.rows,
        evidence,
      });
      if (!res.ok) {
        recordOpFailure(spec, res.ambiguousDerivedRowId);
        continue;
      }
      derivedByOpId.set(spec.opId, res.derived);
    } else if (audit.kind === 'recordCurationDecision') {
      // Resolved in Pass 2 after all createConcept ops are derived.
      continue;
    } else {
      recordOpFailure(spec);
    }
  }

  // Pass 2: resolve homonym override recordCurationDecision ops against proven createConcept ops.
  for (const spec of expectedOps) {
    const audit = evidence.auditByOpId.get(spec.opId);
    if (!audit || audit.kind !== 'recordCurationDecision') continue;
    const res = deriveHomonymCurationDecisionOpAttribution({
      spec,
      audit,
      decisions: snapshot.decisions,
      createdConceptToRow,
    });
    if (!res.ok) {
      recordOpFailure(spec, res.ambiguousDerivedRowId);
      continue;
    }
    derivedByOpId.set(spec.opId, res.derived);
  }

  // Cross-check staging expectedOps metadata for contradictions (tampered expectedOps[].rowId / fieldKind).
  for (const spec of expectedOps) {
    const derived = derivedByOpId.get(spec.opId);
    if (!derived) continue;
    if (spec.rowId !== undefined && spec.rowId !== derived.rowId) {
      ambiguousRowIds.add(derived.rowId);
      ambiguousRowIds.add(spec.rowId);
    }
    if (spec.fieldKind !== undefined) {
      if (derived.kind === 'addExpression') {
        if (spec.fieldKind !== derived.fieldKind) {
          ambiguousRowIds.add(derived.rowId);
        }
      } else if (derived.kind === 'updateConceptMetadata') {
        if (spec.fieldKind !== 'subject-field' && spec.fieldKind !== 'definition') {
          ambiguousRowIds.add(derived.rowId);
        }
      } else {
        ambiguousRowIds.add(derived.rowId);
      }
    }
  }

  return { derivedByOpId, unresolvedOpIds, ambiguousRowIds };
}

function aggregateDerivedAttributionsByRow(
  derivedByOpId: ReadonlyMap<string, DerivedOpAttribution>,
  ambiguousRowIds: Set<string>,
): Map<string, DerivedRowAttributionAggregate> {
  const derivedByRowId = new Map<string, DerivedRowAttributionAggregate>();

  for (const d of derivedByOpId.values()) {
    const existing = derivedByRowId.get(d.rowId);
    if (!existing) {
      derivedByRowId.set(d.rowId, {
        status: d.status,
        conceptId: d.conceptId,
        hasCreateOp: d.kind === 'createConcept',
        ops: [d],
      });
    } else {
      if (existing.status !== d.status || existing.conceptId !== d.conceptId) {
        ambiguousRowIds.add(d.rowId);
      }
      if (d.kind === 'createConcept') {
        existing.hasCreateOp = true;
      }
      existing.ops.push(d);
    }
  }

  return derivedByRowId;
}

interface ResolvedRowSelectedFields {
  readonly selEn: string | null;
  readonly selTr: string | null;
  readonly selAbbr: string | null;
  readonly selSubj: string | null;
  readonly selDef: string | null;
}

function resolveStagedRowSelectedFieldValues(params: {
  readonly row: StagedCollectionRow;
  readonly derivedStatus: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
  readonly evaluation: SharedReviewTargetEvaluation | null;
}): ResolvedRowSelectedFields {
  const { row, derivedStatus, evaluation } = params;
  const dec = row.reconciliationDecision;
  const restrictComplementary =
    derivedStatus === 'promoted-enriched' && dec.kind === 'prepare-complementary-fields';
  return {
    selEn: resolveHumanSelectedFieldValue({
      fieldKind: 'en-expression',
      workingValue: row.workingValues.enExpression,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selTr: resolveHumanSelectedFieldValue({
      fieldKind: 'tr-expression',
      workingValue: row.workingValues.trExpression,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selAbbr: resolveHumanSelectedFieldValue({
      fieldKind: 'abbreviation',
      workingValue: row.workingValues.abbreviation,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selSubj: resolveHumanSelectedFieldValue({
      fieldKind: 'subject-field',
      workingValue: row.workingValues.subjectField,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
    selDef: resolveHumanSelectedFieldValue({
      fieldKind: 'definition',
      workingValue: row.workingValues.definition,
      evaluation,
      selectedComplementaryFields: dec.selectedComplementaryFields,
      restrictByComplementarySelection: restrictComplementary,
    }),
  };
}

function verifyCreatedStagedRowAgainstTrustedPayload(params: {
  readonly dec: StagedCollectionRow['reconciliationDecision'];
  readonly derived: DerivedRowAttributionAggregate;
  readonly expectedExprSpecs: ReturnType<typeof deriveExpectedCreateExprSpecs>;
  readonly createOpAttr: DerivedOpAttribution;
  readonly secAddAttrs: readonly DerivedOpAttribution[];
  readonly homAttrs: readonly DerivedOpAttribution[];
  readonly expectedSubj: string | null;
  readonly expectedDef: string | null;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const {
    dec,
    derived,
    expectedExprSpecs,
    createOpAttr,
    secAddAttrs,
    homAttrs,
    expectedSubj,
    expectedDef,
    evidence,
  } = params;
  const pCreate = evidence.trustedPayloadOpsByOpId.get(createOpAttr.opId);
  if (!pCreate || pCreate.kind !== 'createConcept' || pCreate.concept.id !== derived.conceptId) {
    return false;
  }
  const primaryExp = expectedExprSpecs[0]!;
  if (
    pCreate.firstExpression.text.trim() !== primaryExp.text ||
    formatLanguageUse(pCreate.firstExpression.language) !==
      formatLanguageUse(toLangUse(primaryExp.lang)) ||
    pCreate.firstExpression.role !== primaryExp.role
  ) {
    return false;
  }
  const actualSubj = pCreate.concept.subjectFields.map((s) => s.trim()).filter(Boolean);
  if (
    (expectedSubj === null && actualSubj.length !== 0) ||
    (expectedSubj !== null && (actualSubj.length !== 1 || actualSubj[0] !== expectedSubj))
  ) {
    return false;
  }
  const actualDefs = pCreate.concept.definitions.map((d) => d.text.trim()).filter(Boolean);
  if (
    (expectedDef === null && actualDefs.length !== 0) ||
    (expectedDef !== null && (actualDefs.length !== 1 || actualDefs[0] !== expectedDef))
  ) {
    return false;
  }

  const secAddByExprId = new Map<string, (typeof secAddAttrs)[number]>();
  for (const sa of secAddAttrs) {
    const auditEntry = evidence.auditByOpId.get(sa.opId);
    const eid = auditEntry?.recordIds[1];
    if (eid) secAddByExprId.set(eid, sa);
  }
  for (let i = 1; i < expectedExprSpecs.length; i += 1) {
    const secSpec = expectedExprSpecs[i]!;
    const expectedSecExprId = `stg-e${i}-${sha256Utf8Sync(`${derived.conceptId}:${i}:${secSpec.fieldKind}`).slice(0, 14)}`;
    const attr = secAddByExprId.get(expectedSecExprId);
    const pAdd = attr ? evidence.trustedPayloadOpsByOpId.get(attr.opId) : undefined;
    if (
      !attr ||
      !pAdd ||
      pAdd.kind !== 'addExpression' ||
      pAdd.expression.id !== expectedSecExprId ||
      pAdd.expression.text.trim() !== secSpec.text ||
      formatLanguageUse(pAdd.expression.language) !==
        formatLanguageUse(toLangUse(secSpec.lang)) ||
      pAdd.expression.role !== secSpec.role
    ) {
      return false;
    }
  }
  if (homAttrs.length > 0 || dec.kind === 'retain-distinct-concept') {
    if (homAttrs.length !== 1 || dec.kind !== 'retain-distinct-concept') {
      return false;
    }
    const pHom = evidence.trustedPayloadOpsByOpId.get(homAttrs[0]!.opId);
    if (
      !pHom ||
      pHom.kind !== 'recordCurationDecision' ||
      pHom.decision.reason.trim() !== dec.decisionNote.trim()
    ) {
      return false;
    }
  }
  return true;
}

function verifyCreatedStagedRowAgainstImmutableSnapshot(params: {
  readonly derived: DerivedRowAttributionAggregate;
  readonly expectedExprSpecs: ReturnType<typeof deriveExpectedCreateExprSpecs>;
  readonly createOpAttr: DerivedOpAttribution;
  readonly secAddAttrs: readonly DerivedOpAttribution[];
  readonly expectedSubj: string | null;
  readonly expectedDef: string | null;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const {
    derived,
    expectedExprSpecs,
    createOpAttr,
    secAddAttrs,
    expectedSubj,
    expectedDef,
    evidence,
  } = params;
  // Without trustedBatchPayload: require immutable unedited creation evidence (revision === 0
  // on created expressions, concept.revision === secAddAttrs.length). Never trust mutable
  // canonical equality after subsequent edits!
  const conceptRec = evidence.conceptById.get(derived.conceptId);
  const createAudit = evidence.auditByOpId.get(createOpAttr.opId);
  const firstExprRec = createAudit
    ? evidence.expressionById.get(createAudit.recordIds[1] ?? '')
    : undefined;
  if (
    !conceptRec ||
    conceptRec.revision !== secAddAttrs.length ||
    !firstExprRec ||
    firstExprRec.revision !== 0
  ) {
    return false;
  }
  const primaryExp = expectedExprSpecs[0]!;
  if (
    firstExprRec.text.trim() !== primaryExp.text ||
    formatLanguageUse(firstExprRec.language) !==
      formatLanguageUse(toLangUse(primaryExp.lang)) ||
    firstExprRec.role !== primaryExp.role
  ) {
    return false;
  }
  const actualSubj = conceptRec.subjectFields.map((s) => s.trim()).filter(Boolean);
  if (
    (expectedSubj === null && actualSubj.length !== 0) ||
    (expectedSubj !== null && (actualSubj.length !== 1 || actualSubj[0] !== expectedSubj))
  ) {
    return false;
  }
  const actualDefs = conceptRec.definitions.map((d) => d.text.trim()).filter(Boolean);
  if (
    (expectedDef === null && actualDefs.length !== 0) ||
    (expectedDef !== null && (actualDefs.length !== 1 || actualDefs[0] !== expectedDef))
  ) {
    return false;
  }
  const secAddByExprId = new Map<string, (typeof secAddAttrs)[number]>();
  for (const sa of secAddAttrs) {
    const auditEntry = evidence.auditByOpId.get(sa.opId);
    const eid = auditEntry?.recordIds[1];
    if (eid) secAddByExprId.set(eid, sa);
  }
  for (let i = 1; i < expectedExprSpecs.length; i += 1) {
    const secSpec = expectedExprSpecs[i]!;
    const expectedSecExprId = `stg-e${i}-${sha256Utf8Sync(`${derived.conceptId}:${i}:${secSpec.fieldKind}`).slice(0, 14)}`;
    const attr = secAddByExprId.get(expectedSecExprId);
    const secExpr = evidence.expressionById.get(expectedSecExprId);
    if (
      !attr ||
      !secExpr ||
      secExpr.revision !== 0 ||
      secExpr.text.trim() !== secSpec.text ||
      formatLanguageUse(secExpr.language) !==
        formatLanguageUse(toLangUse(secSpec.lang)) ||
      secExpr.role !== secSpec.role
    ) {
      return false;
    }
  }
  return true;
}

function verifyCreatedStagedRowHistoricalContent(params: {
  readonly row: StagedCollectionRow;
  readonly derived: DerivedRowAttributionAggregate;
  readonly selectedFields: ResolvedRowSelectedFields;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { row, derived, selectedFields, evidence } = params;
  const dec = row.reconciliationDecision;
  if (!PROMOTION_CREATE_DECISIONS.has(dec.kind)) {
    return false;
  }

  const expectedExprSpecs = deriveExpectedCreateExprSpecs({
    rowWorkingValues: row.workingValues,
    enExpression: selectedFields.selEn,
    trExpression: selectedFields.selTr,
    abbreviation: selectedFields.selAbbr,
  });
  if (expectedExprSpecs.length === 0) {
    return false;
  }
  const createOpAttr = derived.ops.find((o) => o.kind === 'createConcept');
  const secAddAttrs = derived.ops.filter((o) => o.kind === 'addExpression');
  const homAttrs = derived.ops.filter((o) => o.kind === 'recordCurationDecision');
  if (!createOpAttr || secAddAttrs.length !== expectedExprSpecs.length - 1) {
    return false;
  }
  const expectedSubj = selectedFields.selSubj?.trim() || null;
  const expectedDef = selectedFields.selDef?.trim() || null;

  if (evidence.trustedBatchPayload) {
    return verifyCreatedStagedRowAgainstTrustedPayload({
      dec,
      derived,
      expectedExprSpecs,
      createOpAttr,
      secAddAttrs,
      homAttrs,
      expectedSubj,
      expectedDef,
      evidence,
    });
  }

  return verifyCreatedStagedRowAgainstImmutableSnapshot({
    derived,
    expectedExprSpecs,
    createOpAttr,
    secAddAttrs,
    expectedSubj,
    expectedDef,
    evidence,
  });
}

function verifyEnrichedStagedRowAgainstTrustedPayload(params: {
  readonly rowId: string;
  readonly derived: DerivedRowAttributionAggregate;
  readonly selectedFields: ResolvedRowSelectedFields;
  readonly addOps: readonly DerivedOpAttribution[];
  readonly metaOps: readonly DerivedOpAttribution[];
  readonly expectedByExprField: Record<'en-expression' | 'tr-expression' | 'abbreviation', string | null>;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { rowId, derived, selectedFields, addOps, metaOps, expectedByExprField, evidence } = params;
  for (const ao of addOps) {
    const fk = ao.fieldKind;
    const expectedText =
      fk === 'en-expression' || fk === 'tr-expression' || fk === 'abbreviation'
        ? expectedByExprField[fk]
        : null;
    const pAdd = evidence.trustedPayloadOpsByOpId.get(ao.opId);
    if (
      !expectedText ||
      !pAdd ||
      pAdd.kind !== 'addExpression' ||
      pAdd.expression.text.trim() !== expectedText
    ) {
      return false;
    }
  }
  for (const mo of metaOps) {
    const pMeta = evidence.trustedPayloadOpsByOpId.get(mo.opId);
    if (!pMeta || pMeta.kind !== 'updateConceptMetadata' || pMeta.conceptId !== derived.conceptId) {
      return false;
    }
    const expectedSubj = selectedFields.selSubj?.trim() || null;
    const expectedDef = selectedFields.selDef?.trim() || null;
    if (!expectedSubj && !expectedDef) {
      return false;
    }
    if (expectedSubj && !pMeta.subjectFields.some((s) => s.trim() === expectedSubj)) {
      return false;
    }
    const expectedDefId = `stg-def-${sha256Utf8Sync(`${derived.conceptId}:${rowId}`).slice(0, 14)}`;
    const rowDefEntry = pMeta.definitions.find((d) => d.id === expectedDefId);
    if (rowDefEntry) {
      if (!expectedDef || rowDefEntry.text.trim() !== expectedDef) {
        return false;
      }
    } else if (expectedDef && !pMeta.definitions.some((d) => d.text.trim() === expectedDef)) {
      return false;
    }
  }
  return true;
}

function verifyEnrichedStagedRowAgainstImmutableSnapshot(params: {
  readonly addOps: readonly DerivedOpAttribution[];
  readonly metaOps: readonly DerivedOpAttribution[];
  readonly expectedByExprField: Record<'en-expression' | 'tr-expression' | 'abbreviation', string | null>;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { addOps, metaOps, expectedByExprField, evidence } = params;
  if (metaOps.length > 0) {
    return false;
  }
  for (const ao of addOps) {
    const fk = ao.fieldKind;
    const expectedText =
      fk === 'en-expression' || fk === 'tr-expression' || fk === 'abbreviation'
        ? expectedByExprField[fk]
        : null;
    const auditEntry = evidence.auditByOpId.get(ao.opId);
    const exprRec = auditEntry ? evidence.expressionById.get(auditEntry.recordIds[1] ?? '') : undefined;
    if (
      !expectedText ||
      !exprRec ||
      exprRec.revision !== 0 ||
      exprRec.text.trim() !== expectedText
    ) {
      return false;
    }
  }
  return true;
}

function verifyEnrichedStagedRowHistoricalContent(params: {
  readonly rowId: string;
  readonly row: StagedCollectionRow;
  readonly derived: DerivedRowAttributionAggregate;
  readonly selectedFields: ResolvedRowSelectedFields;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
}): boolean {
  const { rowId, row, derived, selectedFields, evidence } = params;
  const dec = row.reconciliationDecision;
  if (
    !PROMOTION_ENRICH_DECISIONS.has(dec.kind) ||
    !dec.selectedTargetConceptId ||
    dec.selectedTargetConceptId !== derived.conceptId ||
    (dec.decidedAgainstTargetConceptId !== undefined &&
      dec.decidedAgainstTargetConceptId !== null &&
      dec.decidedAgainstTargetConceptId !== derived.conceptId)
  ) {
    return false;
  }

  if (dec.kind === 'prepare-complementary-fields') {
    const selectedSet = new Set(dec.selectedComplementaryFields);
    const addOps = derived.ops.filter((o) => o.kind === 'addExpression');
    const hasMetaOp = derived.ops.some((o) => o.kind === 'updateConceptMetadata');
    if (addOps.some((o) => !o.fieldKind || !selectedSet.has(o.fieldKind))) {
      return false;
    }
    if (hasMetaOp && !selectedSet.has('subject-field') && !selectedSet.has('definition')) {
      return false;
    }
  }

  const addOps = derived.ops.filter((o) => o.kind === 'addExpression');
  const metaOps = derived.ops.filter((o) => o.kind === 'updateConceptMetadata');
  const expectedByExprField: Record<'en-expression' | 'tr-expression' | 'abbreviation', string | null> = {
    'en-expression': selectedFields.selEn?.trim() || null,
    'tr-expression': selectedFields.selTr?.trim() || null,
    abbreviation: selectedFields.selAbbr?.trim() || null,
  };

  if (evidence.trustedBatchPayload) {
    return verifyEnrichedStagedRowAgainstTrustedPayload({
      rowId,
      derived,
      selectedFields,
      addOps,
      metaOps,
      expectedByExprField,
      evidence,
    });
  }

  return verifyEnrichedStagedRowAgainstImmutableSnapshot({
    addOps,
    metaOps,
    expectedByExprField,
    evidence,
  });
}

function verifyDerivedStagingRowsHistoricalProof(params: {
  readonly collection: StagingCollectionRecord;
  readonly snapshot: LibrarySnapshot;
  readonly evaluationsByRowIdRAM?: ReadonlyMap<string, SharedReviewTargetEvaluation>;
  readonly evidence: PreparedCanonicalStagingAttributionEvidence;
  readonly derivedByRowId: ReadonlyMap<string, DerivedRowAttributionAggregate>;
  readonly ambiguousRowIds: Set<string>;
}): void {
  const {
    collection,
    snapshot,
    evaluationsByRowIdRAM,
    evidence,
    derivedByRowId,
    ambiguousRowIds,
  } = params;

  for (const [rowId, derived] of derivedByRowId.entries()) {
    if (derived.status === 'promoted-new' && !derived.hasCreateOp) {
      ambiguousRowIds.add(rowId);
      continue;
    }
    const row = evidence.rowById.get(rowId);
    const src = row ? evidence.sourceById.get(row.sourceId) : undefined;
    if (!row || !hasValidStagingSourceProvenance(src)) {
      ambiguousRowIds.add(rowId);
      continue;
    }
    const dec = row.reconciliationDecision;
    // Q01-A: All freshness binding fields are mandatory (null/omitted fields must NOT bypass checks).
    if (
      !dec.decidedAgainstCollectionGeneration ||
      dec.decidedAgainstCollectionGeneration !== collection.collectionGeneration ||
      !dec.decidedAgainstSourceId ||
      dec.decidedAgainstSourceId !== row.sourceId ||
      !dec.decidedAgainstMappingDigest ||
      dec.decidedAgainstMappingDigest !== src.mappingDigest ||
      !dec.decidedAgainstLibraryGeneration ||
      dec.decidedAgainstLibraryGeneration !== snapshot.libraryGeneration ||
      !dec.decidedAgainstRowDigest ||
      dec.decidedAgainstRowDigest !== computeStagedRowWorkingDigestSync(row)
    ) {
      ambiguousRowIds.add(rowId);
      continue;
    }

    const evaluation = evaluationsByRowIdRAM?.get(rowId) ?? null;
    const selectedFields = resolveStagedRowSelectedFieldValues({
      row,
      derivedStatus: derived.status,
      evaluation,
    });

    const rowVerified =
      derived.status === 'promoted-new'
        ? verifyCreatedStagedRowHistoricalContent({
            row,
            derived,
            selectedFields,
            evidence,
          })
        : verifyEnrichedStagedRowHistoricalContent({
            rowId,
            row,
            derived,
            selectedFields,
            evidence,
          });

    if (!rowVerified) {
      ambiguousRowIds.add(rowId);
    }
  }
}

function finalizeCanonicalStagingAttribution(params: {
  readonly expectedOps: readonly StagingExpectedCanonicalOpSpec[];
  readonly claimedPromotedRowIds: readonly string[];
  readonly claimedRowOutcomes: CanonicalStagingBatchAttributionInput['claimedRowOutcomes'];
  readonly rowById: ReadonlyMap<string, StagedCollectionRow>;
  readonly derivedByOpId: ReadonlyMap<string, DerivedOpAttribution>;
  readonly derivedByRowId: ReadonlyMap<string, DerivedRowAttributionAggregate>;
  readonly unresolvedOpIds: readonly string[];
  readonly ambiguousRowIds: Set<string>;
}): CanonicalStagingBatchAttributionResult {
  const {
    expectedOps,
    claimedPromotedRowIds,
    claimedRowOutcomes,
    rowById,
    derivedByOpId,
    derivedByRowId,
    unresolvedOpIds,
    ambiguousRowIds,
  } = params;

  // Validate claimedPromotedRowIds and claimedRowOutcomes against canonically derived per-row attribution.
  let hasClaimedInconsistency = false;
  const seenClaimedPromoted = new Set<string>();
  const duplicateClaimedPromoted = new Set<string>();
  for (const rid of claimedPromotedRowIds) {
    if (seenClaimedPromoted.has(rid)) {
      duplicateClaimedPromoted.add(rid);
      ambiguousRowIds.add(rid);
      hasClaimedInconsistency = true;
    }
    seenClaimedPromoted.add(rid);
    if (!rowById.has(rid)) {
      hasClaimedInconsistency = true;
    }
  }

  const claimedOutcomeByRowId = new Map<
    string,
    { readonly status: StagingRowPromotionStatus; readonly conceptId: string | null }
  >();
  const duplicateClaimedOutcomes = new Set<string>();
  for (const ro of claimedRowOutcomes) {
    if (claimedOutcomeByRowId.has(ro.rowId)) {
      duplicateClaimedOutcomes.add(ro.rowId);
      ambiguousRowIds.add(ro.rowId);
      hasClaimedInconsistency = true;
    }
    claimedOutcomeByRowId.set(ro.rowId, { status: ro.status, conceptId: ro.conceptId });
    if (!rowById.has(ro.rowId) || !seenClaimedPromoted.has(ro.rowId)) {
      ambiguousRowIds.add(ro.rowId);
      hasClaimedInconsistency = true;
    }
    const derived = derivedByRowId.get(ro.rowId);
    if (
      !derived ||
      ro.status !== derived.status ||
      ro.conceptId !== derived.conceptId
    ) {
      ambiguousRowIds.add(ro.rowId);
      hasClaimedInconsistency = true;
    }
  }

  for (const rid of seenClaimedPromoted) {
    if (!claimedOutcomeByRowId.has(rid) || !derivedByRowId.has(rid)) {
      ambiguousRowIds.add(rid);
      hasClaimedInconsistency = true;
    }
  }

  // Partial recovery: retain ONLY rows that are independently canonically proven AND free of any ambiguity/tampering.
  const verifiedRowOutcomes: Record<
    string,
    {
      readonly status: Extract<StagingRowPromotionStatus, 'promoted-new' | 'promoted-enriched'>;
      readonly conceptId: string;
    }
  > = {};
  const verifiedPromotedRowIds: string[] = [];
  const verifiedCreatedSet = new Set<string>();
  const verifiedUpdatedSet = new Set<string>();

  for (const rid of claimedPromotedRowIds) {
    if (
      duplicateClaimedPromoted.has(rid) ||
      duplicateClaimedOutcomes.has(rid) ||
      ambiguousRowIds.has(rid) ||
      verifiedRowOutcomes[rid]
    ) {
      continue;
    }
    const derived = derivedByRowId.get(rid);
    const claimed = claimedOutcomeByRowId.get(rid);
    if (!derived || !claimed) continue;
    if (claimed.status !== derived.status || claimed.conceptId !== derived.conceptId) {
      continue;
    }
    verifiedRowOutcomes[rid] = {
      status: derived.status,
      conceptId: derived.conceptId,
    };
    verifiedPromotedRowIds.push(rid);
    if (derived.status === 'promoted-new') {
      verifiedCreatedSet.add(derived.conceptId);
    } else {
      verifiedUpdatedSet.add(derived.conceptId);
    }
  }

  const sanitizedExpectedOps: StagingExpectedCanonicalOpSpec[] = expectedOps.map((spec) => {
    const derived = derivedByOpId.get(spec.opId);
    const verifiedRowId =
      derived && verifiedRowOutcomes[derived.rowId] ? derived.rowId : undefined;
    return {
      opId: spec.opId,
      kind: spec.kind,
      recordIds: [...spec.recordIds],
      ...(verifiedRowId ? { rowId: verifiedRowId } : {}),
      ...(verifiedRowId && derived?.fieldKind ? { fieldKind: derived.fieldKind } : {}),
    };
  });

  const allBatchRowsVerified =
    unresolvedOpIds.length === 0 &&
    ambiguousRowIds.size === 0 &&
    !hasClaimedInconsistency &&
    derivedByRowId.size > 0 &&
    verifiedPromotedRowIds.length === derivedByRowId.size;

  return {
    verifiedRowOutcomes,
    verifiedPromotedRowIds,
    verifiedCreatedConceptIds: Array.from(verifiedCreatedSet),
    verifiedUpdatedConceptIds: Array.from(verifiedUpdatedSet),
    sanitizedExpectedOps,
    allBatchRowsVerified,
    ambiguousRowIds: Array.from(ambiguousRowIds),
    ...(allBatchRowsVerified
      ? {}
      : {
          reason:
            verifiedPromotedRowIds.length === 0
              ? 'Canonical attribution verification failed for all claimed rows in this batch.'
              : 'Canonical attribution verification succeeded only partially; ambiguous/tampered rows were excluded.',
        }),
  };
}

/**
 * IC-01 / FC-R01 / Q01-A: Independently derives and verifies exact
 * `row -> operation -> target/field -> authorized content` attribution from canonical
 * snapshot evidence (`snapshot.batches`, `snapshot.audit`, `snapshot.provenance`, immutable
 * creation revision-0 state, and optional cryptographically verified `batchPayload`), rather
 * than trusting mutable staging `rowOutcomes`, `expectedOps[].rowId`, or locally recomputed
 * decision/collection digests.
 */
export function verifyAndDeriveCanonicalStagingBatchAttribution(
  params: CanonicalStagingBatchAttributionInput,
): CanonicalStagingBatchAttributionResult {
  const { collection, snapshot, expectedOps, claimedPromotedRowIds, claimedRowOutcomes } = params;

  const prepared = prepareCanonicalStagingAttributionEvidence(params);
  if (!prepared.ok) {
    return buildEmptyCanonicalStagingBatchAttributionFailure(expectedOps, prepared.reason);
  }

  const { derivedByOpId, unresolvedOpIds, ambiguousRowIds } =
    deriveCanonicalStagingOperationAttributions({
      collection,
      snapshot,
      expectedOps,
      evidence: prepared.evidence,
    });

  const derivedByRowId = aggregateDerivedAttributionsByRow(derivedByOpId, ambiguousRowIds);

  verifyDerivedStagingRowsHistoricalProof({
    collection,
    snapshot,
    evaluationsByRowIdRAM: params.evaluationsByRowIdRAM,
    evidence: prepared.evidence,
    derivedByRowId,
    ambiguousRowIds,
  });

  return finalizeCanonicalStagingAttribution({
    expectedOps,
    claimedPromotedRowIds,
    claimedRowOutcomes,
    rowById: prepared.evidence.rowById,
    derivedByOpId,
    derivedByRowId,
    unresolvedOpIds,
    ambiguousRowIds,
  });
}

