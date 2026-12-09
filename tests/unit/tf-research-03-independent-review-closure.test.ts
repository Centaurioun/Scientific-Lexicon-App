import { describe, expect, it } from 'vitest';
import {
  buildStagingCollectionExportEnvelope,
  DexieStagingCollectionsStore,
  InMemoryStagingCollectionsStore,
  parseAndValidateStagingRecoveryBundle,
  validateAndBuildAllowlistedCollection,
} from '@/adapters/storage/staging-collections-store';
import {
  applyChange,
  approveChange,
  listLibrary,
  proposeChange,
} from '@/application/library';
import {
  attachPlannedCanonicalBatchesToReceipt,
  buildCoverageReceiptFromEvaluation,
  reconcileInboxReceiptsWithSnapshot,
} from '@/application/review-inbox';
import { reconcileSharedReviewBatchAgainstSnapshot } from '@/application/shared-terminology-review';
import {
  approveStagingPromotionPlan,
  buildStagingPromotionPlan,
  createStagingPromotionBackupOffer,
  executeStagingPromotionPlan,
  reconcileStagingPromotionWithCanonicalSnapshot,
  recoverPendingPromotionManifestFromSnapshot,
  verifyRecordedStagingPromotionStatusAgainstSnapshot,
  type StagingPromotionPlan,
} from '@/application/staging-promotion';
import { reconcileStagingCollection } from '@/application/staging-reconciliation';
import {
  buildExpectedCanonicalOpSpecs,
  computeCanonicalProposalDigestSync,
} from '@/domain/canonical-audit-ownership';
import {
  evaluateChangeOnSnapshot,
  type ApplyResult,
  type Approval,
  type ChangePayload,
  type ProposedChange,
} from '@/domain/changes';
import { stageBoundedGeneralSyntheticDelimitedInput } from '@/domain/general-delimited-intake';
import type { LibraryRepository } from '@/domain/repository';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
  createProvenanceRecord,
  type LibrarySnapshot,
} from '@/domain/schema';
import {
  appendMappedSourceToCollection,
  attachPendingPromotionManifestToCollection,
  computeStagedRowWorkingDigestSync,
  computeStagingCollectionContentDigest,
  createEmptyStagingCollection,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
  recordStagingPromotionBatchReceiptOnCollection,
  sha256Utf8Sync,
  updateStagedRowReconciliationDecision,
  updateStagedRowWorkingValues,
  type StagingCollectionRecord,
  type StagingPendingPromotionManifest,
} from '@/domain/staging-collections';

class InMemoryLibraryRepo implements LibraryRepository {
  public current: LibrarySnapshot;
  constructor(initial?: LibrarySnapshot) {
    this.current = initial ?? createEmptySnapshot();
  }
  async snapshot(): Promise<LibrarySnapshot> {
    return this.current;
  }
  async apply(proposal: ProposedChange, approval: Approval): Promise<ApplyResult> {
    const decision = evaluateChangeOnSnapshot(this.current, proposal.payload, approval);
    if (decision.kind === 'apply') {
      this.current = decision.nextSnapshot;
      return {
        status: 'applied',
        revision: decision.nextSnapshot.libraryRevision,
        generation: decision.nextSnapshot.libraryGeneration,
      };
    }
    if (decision.kind === 'replay') {
      return {
        status: 'replay',
        revision: decision.revision,
        generation: decision.generation,
      };
    }
    return decision.result;
  }
}

async function createSeededRepoWithConcept(options?: {
  readonly duplicateSubjectFields?: boolean;
}): Promise<{
  readonly repo: InMemoryLibraryRepo;
  readonly snapshot: LibrarySnapshot;
  readonly conceptId: string;
}> {
  const repo = new InMemoryLibraryRepo(createEmptySnapshot());
  const base = await listLibrary(repo);
  const conceptId = 'c-seed-pdl';
  const exprId = 'e-seed-pdl-en';
  const provId = 'pv-seed-pdl-en';
  const now = '2026-12-08T09:00:00.000Z';
  const payload: ChangePayload = {
    schemaVersion: 2,
    libraryGeneration: base.libraryGeneration,
    batchId: 'seed-batch-1',
    baseLibraryRevision: base.libraryRevision,
    ops: [
      {
        kind: 'createConcept',
        opId: 'seed-op-1',
        concept: createConceptRecord({
          id: conceptId,
          subjectFields: options?.duplicateSubjectFields
            ? ['Periodontology', 'Periodontology']
            : ['Periodontology'],
          createdAt: now,
          updatedAt: now,
        }),
        firstExpression: createExpressionRecord({
          id: exprId,
          conceptId,
          text: 'Periodontal ligament',
          language: { kind: 'language', tag: 'en' },
          role: 'preferred',
          createdAt: now,
          updatedAt: now,
        }),
        provenance: createProvenanceRecord({
          id: provId,
          expressionId: exprId,
          kind: 'manual',
          createdAt: now,
          source: null,
        }),
      },
    ],
  };
  const prop = await proposeChange(base, payload);
  const res = await applyChange(repo, prop, approveChange(prop));
  expect(res.status).toBe('applied');
  return { repo, snapshot: await listLibrary(repo), conceptId };
}

async function buildCollectionFromCsv(params: {
  readonly name: string;
  readonly csvText: string;
  readonly nowIso?: string;
}): Promise<StagingCollectionRecord> {
  const nowIso = params.nowIso ?? '2026-12-08T10:00:00.000Z';
  const stageReport = await stageBoundedGeneralSyntheticDelimitedInput(params.csvText, {
    sourceName: `${params.name.toLowerCase().replace(/\s+/g, '-')}.csv`,
    delimiter: ',',
    allowGeneralSyntheticQualification: true,
  });
  const emptyCol = await createEmptyStagingCollection({ name: params.name, nowIso });
  const mapping = inferDefaultCollectionColumnMapping(stageReport.stage.headers);
  const { sourceReceipt, rows } = await mapDelimitedStageToCollectionRows({
    rawStage: stageReport.stage,
    mapping,
    collectionId: emptyCol.collectionId,
    intakeMode: 'bounded-general-synthetic-qualification',
    nowIso,
  });
  return await appendMappedSourceToCollection({
    collection: emptyCol,
    sourceReceipt,
    incomingRows: rows,
    nowIso,
  });
}

function makeDecision(params: {
  readonly kind: 'prepare-new-concept' | 'prepare-complementary-fields';
  readonly selectedTargetConceptId: string | null;
  readonly snapshot: LibrarySnapshot;
  readonly note: string;
  readonly decidedAtIso: string;
}) {
  return {
    kind: params.kind,
    selectedTargetConceptId: params.selectedTargetConceptId,
    selectedComplementaryFields: [] as readonly ('en-expression' | 'tr-expression' | 'abbreviation' | 'subject-field' | 'definition')[],
    decisionNote: params.note,
    decidedAtIso: params.decidedAtIso,
    decidedAgainstLibraryGeneration: params.snapshot.libraryGeneration,
    decidedAgainstLibraryRevision: params.snapshot.libraryRevision,
    decidedAgainstRowDigest: null,
  };
}

describe('TF-HARDEN-01 Independent Review Closure — IC-01, IC-02, IC-03 & Section 6', () => {
  describe('IC-01 / FC-R01: Independent canonical row -> operation -> target/field attribution', () => {
    it('recovers valid createConcept + addExpression crash manifest cleanly and clears manifest', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'IC01 Valid Create',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Apexification,Apeksifikasyon,APX,Endodontics,Induction of calcified apical barrier.',
          'Pulpotomy,Pulpotomi,PLP,Endodontics,Removal of coronal pulp tissue.',
        ].join('\n'),
      });
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: col.rows.map((r) => r.rowId),
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve both rows',
          decidedAtIso: '2026-12-08T10:01:00.000Z',
        }),
        nowIso: '2026-12-08T10:01:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      expect(plan.batches).toHaveLength(1);
      const b0 = plan.batches[0]!;
      const prop = await proposeChange(snap0, b0.batchPayload);
      const res = await applyChange(repo, prop, approveChange(prop));
      expect(res.status).toBe('applied');
      const snapAfter = await listLibrary(repo);

      const manifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-08T10:01:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: snapAfter.libraryRevision,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: b0.rowIds,
            createdConceptIds: b0.createdConceptIds,
            updatedConceptIds: b0.updatedConceptIds,
            rowOutcomes: Object.entries(b0.rowOutcomes).map(([rowId, ro]) => ({
              rowId,
              status: ro.status,
              conceptId: ro.conceptId,
            })),
          },
        ],
      };

      const colWithManifest = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest,
      });
      const rec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colWithManifest,
        snapshot: snapAfter,
      });

      expect(rec.recoveredReceipts).toHaveLength(1);
      expect(rec.unresolvedBatchIds ?? []).toHaveLength(0);
      expect(rec.collection.pendingPromotionManifest).toBeUndefined();
      expect(rec.collection.rows.every((r) => r.reconciliationDecision.promotionStatus === 'promoted-new')).toBe(
        true,
      );
    });

    it('rejects tampered rowOutcomes pointing a committed concept to an innocent unpromoted row without corrupting canonical history', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'IC01 Tampered RowOutcomes',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Apexogenesis,Apeksogenez,APG,Endodontics,Physiological root development.',
          'Innocent row,Masum satır,INN,Endodontics,Unpromoted row.',
        ].join('\n'),
      });
      const rowA = col.rows[0]!;
      const rowB = col.rows[1]!;

      // Only approve Row A
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [rowA.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve Row A only',
          decidedAtIso: '2026-12-08T10:02:00.000Z',
        }),
        nowIso: '2026-12-08T10:02:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const b0 = plan.batches[0]!;
      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);
      const createdConceptId = b0.createdConceptIds[0]!;

      // Tamper manifest: claim Row B was promoted with Row A's created conceptId
      const tamperedManifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-08T10:02:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: snapAfter.libraryRevision,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: [rowB.rowId],
            createdConceptIds: [createdConceptId],
            updatedConceptIds: [],
            rowOutcomes: [{ rowId: rowB.rowId, status: 'promoted-new', conceptId: createdConceptId }],
          },
        ],
      };

      const colTampered = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: tamperedManifest,
      });
      const rec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colTampered,
        snapshot: snapAfter,
      });

      expect(rec.recoveredReceipts).toHaveLength(0);
      expect(rec.unresolvedBatchIds).toEqual([b0.batchId]);
      const finalRowB = rec.collection.rows.find((r) => r.rowId === rowB.rowId)!;
      expect(finalRowB.reconciliationDecision.promotionStatus ?? 'not-promoted').toBe('not-promoted');
      expect(finalRowB.reconciliationDecision.promotedConceptId ?? null).toBeNull();
      // Canonical history completely intact
      expect((await listLibrary(repo)).concepts.some((c) => c.id === createdConceptId)).toBe(true);
    });

    it('rejects tampered expectedOps[].rowId misattributing an operation to a different row', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'IC01 Tampered ExpectedOps RowId',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Odontoblast,Odontoblast,ODB,Histology,Dentin-forming cell.',
          'Ameloblast,Ameloblast,AMB,Histology,Enamel-forming cell.',
        ].join('\n'),
      });
      const rowA = col.rows[0]!;
      const rowB = col.rows[1]!;

      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [rowA.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve Row A',
          decidedAtIso: '2026-12-08T10:03:00.000Z',
        }),
        nowIso: '2026-12-08T10:03:00.000Z',
      });
      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const b0 = plan.batches[0]!;
      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);

      const tamperedExpectedOps = (b0.expectedOps ?? []).map((spec) => ({
        ...spec,
        rowId: rowB.rowId,
      }));
      const colTampered = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: {
          schemaVersion: 2,
          promotionRunId: plan.promotionRunId,
          planDigest: plan.planDigest,
          collectionGeneration: col.collectionGeneration,
          libraryGeneration: snap0.libraryGeneration,
          createdAtIso: '2026-12-08T10:03:05.000Z',
          batches: [
            {
              batchId: b0.batchId,
              batchIndex: 1,
              batchPayloadDigest: prop.digest,
              expectedAppliedRevision: snapAfter.libraryRevision,
              opIds: b0.batchPayload.ops.map((o) => o.opId),
              expectedOps: tamperedExpectedOps,
              promotedRowIds: b0.rowIds,
              createdConceptIds: b0.createdConceptIds,
              updatedConceptIds: [],
              rowOutcomes: Object.entries(b0.rowOutcomes).map(([rowId, ro]) => ({
                rowId,
                status: ro.status,
                conceptId: ro.conceptId,
              })),
            },
          ],
        },
      });

      const rec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colTampered,
        snapshot: snapAfter,
      });
      expect(rec.recoveredReceipts).toHaveLength(0);
      expect(rec.unresolvedBatchIds).toEqual([b0.batchId]);
      expect(rec.collection.rows.every((r) => (r.reconciliationDecision.promotionStatus ?? 'not-promoted') === 'not-promoted')).toBe(
        true,
      );
    });

    it('supports partial recovery of independently provable rows while excluding tampered rows and never auto-replaying the committed batch', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'IC01 Partial Recovery',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Furcation,Furkasyon,FRC,Periodontology,Root bifurcation area.',
          'Gingivectomy,Gingivektomi,GNV,Periodontology,Excision of gingival tissue.',
        ].join('\n'),
      });
      const rowA = col.rows[0]!;
      const rowB = col.rows[1]!;

      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [rowA.rowId, rowB.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve both rows',
          decidedAtIso: '2026-12-08T10:04:00.000Z',
        }),
        nowIso: '2026-12-08T10:04:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const b0 = plan.batches[0]!;
      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);

      // Tamper ONLY Row B's claimed conceptId in rowOutcomes while Row A remains completely intact
      const tamperedManifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-08T10:04:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: snapAfter.libraryRevision,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: [rowA.rowId, rowB.rowId],
            createdConceptIds: b0.createdConceptIds,
            updatedConceptIds: [],
            rowOutcomes: [
              {
                rowId: rowA.rowId,
                status: b0.rowOutcomes[rowA.rowId]!.status,
                conceptId: b0.rowOutcomes[rowA.rowId]!.conceptId,
              },
              {
                rowId: rowB.rowId,
                status: 'promoted-new',
                conceptId: 'c-tampered-wrong-concept',
              },
            ],
          },
        ],
      };

      const colTampered = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: tamperedManifest,
      });
      const rec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colTampered,
        snapshot: snapAfter,
      });

      // Row A recovered cleanly; Row B rejected; batch flagged unresolved (never auto-replayed)
      expect(rec.recoveredReceipts).toHaveLength(1);
      expect(rec.recoveredReceipts[0]!.promotedRowIds).toEqual([rowA.rowId]);
      expect(rec.unresolvedBatchIds).toEqual([b0.batchId]);
      expect(rec.collection.rows.find((r) => r.rowId === rowA.rowId)!.reconciliationDecision.promotionStatus).toBe(
        'promoted-new',
      );
      expect(
        rec.collection.rows.find((r) => r.rowId === rowB.rowId)!.reconciliationDecision.promotionStatus ??
          'not-promoted',
      ).toBe('not-promoted');

      // Reconciling the original plan against snapAfter with the partial receipt must NOT auto-replay b0!
      const check = reconcileStagingPromotionWithCanonicalSnapshot({
        collection: rec.collection,
        plan,
        snapshot: snapAfter,
      });
      expect(check.pendingBatches).toHaveLength(0);
      expect(check.ambiguousCommittedBatchIds).toEqual([b0.batchId]);
    });

    it('verifies enrich-existing-concept (addExpression cleanly from manifest; addExpression+updateConceptMetadata safely refused without payload & verified in-session) and rejects tampered enrich attribution, mappingDigest drift, or invalid direct receipts', async () => {
      const { repo, snapshot: snap0, conceptId } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'IC01 Enrich Collection',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Periodontal ligament,Periodontal bağ,PDL,Periodontology,Connective tissue anchoring root cementum.',
        ].join('\n'),
      });
      const row0 = col.rows[0]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [row0.rowId],
        decision: {
          ...makeDecision({
            kind: 'prepare-complementary-fields',
            selectedTargetConceptId: conceptId,
            snapshot: snap0,
            note: 'Enrich existing periodontal ligament expressions only',
            decidedAtIso: '2026-12-08T10:05:00.000Z',
          }),
          selectedComplementaryFields: ['tr-expression', 'abbreviation'],
        },
        nowIso: '2026-12-08T10:05:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      expect(plan.batches).toHaveLength(1);
      const b0 = plan.batches[0]!;
      expect(b0.batchPayload.ops.some((o) => o.kind === 'addExpression')).toBe(true);
      expect(b0.batchPayload.ops.some((o) => o.kind === 'updateConceptMetadata')).toBe(false);

      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);

      const validManifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-08T10:05:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: snapAfter.libraryRevision,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: [row0.rowId],
            createdConceptIds: [],
            updatedConceptIds: [conceptId],
            rowOutcomes: [{ rowId: row0.rowId, status: 'promoted-enriched', conceptId }],
          },
        ],
      };

      const colWithValid = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: validManifest,
      });
      const recValid = await recoverPendingPromotionManifestFromSnapshot({
        collection: colWithValid,
        snapshot: snapAfter,
      });
      expect(recValid.recoveredReceipts).toHaveLength(1);
      expect(recValid.unresolvedBatchIds ?? []).toHaveLength(0);
      expect(recValid.collection.rows[0]!.reconciliationDecision.promotionStatus).toBe('promoted-enriched');
      expect(recValid.collection.rows[0]!.reconciliationDecision.promotedConceptId).toBe(conceptId);

      // Tampered enrich status fails closed
      const colTampered = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: {
          ...validManifest,
          batches: [
            {
              ...validManifest.batches[0]!,
              rowOutcomes: [{ rowId: row0.rowId, status: 'promoted-new', conceptId }],
            },
          ],
        },
      });
      const recTampered = await recoverPendingPromotionManifestFromSnapshot({
        collection: colTampered,
        snapshot: snapAfter,
      });
      expect(recTampered.recoveredReceipts).toHaveLength(0);
      expect(recTampered.unresolvedBatchIds).toEqual([b0.batchId]);

      // Changed source.mappingDigest fails closed
      const colDriftedMapping: StagingCollectionRecord = {
        ...colWithValid,
        sources: colWithValid.sources.map((s) => ({
          ...s,
          mappingDigest: sha256Utf8Sync('drifted-mapping'),
        })),
      };
      const recDrifted = await recoverPendingPromotionManifestFromSnapshot({
        collection: colDriftedMapping,
        snapshot: snapAfter,
      });
      expect(recDrifted.recoveredReceipts).toHaveLength(0);
      expect(recDrifted.unresolvedBatchIds).toEqual([b0.batchId]);

      // Direct receipt writer rejects duplicate and foreign rows
      await expect(
        recordStagingPromotionBatchReceiptOnCollection({
          collection: col,
          receipt: {
            promotionRunId: plan.promotionRunId,
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: [row0.rowId, row0.rowId],
            createdConceptIds: [],
            updatedConceptIds: [conceptId],
            committedLibraryGeneration: snapAfter.libraryGeneration,
            committedLibraryRevision: snapAfter.libraryRevision,
            committedAtIso: '2026-12-08T10:05:10.000Z',
          },
          rowOutcomes: new Map([[row0.rowId, { status: 'promoted-enriched', conceptId }]]),
        }),
      ).rejects.toThrow(/duplicate/i);

      await expect(
        recordStagingPromotionBatchReceiptOnCollection({
          collection: col,
          receipt: {
            promotionRunId: plan.promotionRunId,
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: [row0.rowId],
            createdConceptIds: [],
            updatedConceptIds: [conceptId],
            committedLibraryGeneration: snapAfter.libraryGeneration,
            committedLibraryRevision: snapAfter.libraryRevision,
            committedAtIso: '2026-12-08T10:05:10.000Z',
          },
          rowOutcomes: new Map<
            string,
            { readonly status: 'promoted-new' | 'promoted-enriched'; readonly conceptId: string }
          >([
            [row0.rowId, { status: 'promoted-enriched', conceptId }],
            ['foreign-row-id', { status: 'promoted-new', conceptId: 'c-foreign' }],
          ]),
        }),
      ).rejects.toThrow(/foreign|not in/i);
    });

    it('rejects malformed pendingPromotionManifest with duplicate/foreign rowIds in storage validator', async () => {
      const col = await buildCollectionFromCsv({
        name: 'IC01 Validator Collection',
        csvText: 'en_term,tr_term,abbr,subject_field,definition\nOsteoblast,Osteoblast,OB,Histology,Bone-forming cell.',
      });
      const fakeDigest = sha256Utf8Sync('fake-payload');
      const malformed: StagingCollectionRecord = {
        ...col,
        pendingPromotionManifest: {
          schemaVersion: 2,
          promotionRunId: 'run-1',
          planDigest: fakeDigest,
          collectionGeneration: col.collectionGeneration,
          libraryGeneration: 'lib-gen-1',
          createdAtIso: '2026-12-08T10:06:00.000Z',
          batches: [
            {
              batchId: 'b-1',
              batchIndex: 1,
              batchPayloadDigest: fakeDigest,
              opIds: ['op-1'],
              expectedOps: [{ opId: 'op-1', kind: 'createConcept', recordIds: ['c-1'] }],
              promotedRowIds: [col.rows[0]!.rowId, col.rows[0]!.rowId],
              createdConceptIds: ['c-1'],
              updatedConceptIds: [],
              rowOutcomes: [
                { rowId: col.rows[0]!.rowId, status: 'promoted-new', conceptId: 'c-1' },
                { rowId: 'foreign-row', status: 'not-promoted', conceptId: null },
              ],
            },
          ],
        },
      };
      const digest = await computeStagingCollectionContentDigest(malformed);
      const res = validateAndBuildAllowlistedCollection({ ...malformed, contentDigest: digest });
      expect(res.ok).toBe(false);
    });
  });

  describe('IC-02 / FC-R03: Exact final canonical payload authorization', () => {
    it('commits a clean 250-op two-batch control with exact approved digests', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      const lines = ['en_term,tr_term,abbr,subject_field,definition'];
      for (let i = 1; i <= 84; i += 1) {
        lines.push(`CleanTerm ${i},TemizTerim ${i},CT${i},Dentistry,Synthetic definition ${i}`);
      }
      let col = await buildCollectionFromCsv({
        name: 'IC02 Clean Two Batch',
        csvText: lines.join('\n'),
      });
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: col.rows.map((r) => r.rowId),
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve 84 rows (252 ops -> 249 + 3)',
          decidedAtIso: '2026-12-08T10:10:00.000Z',
        }),
        nowIso: '2026-12-08T10:10:00.000Z',
      });

      const basePlan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      expect(basePlan.batches).toHaveLength(2);
      const offer = await createStagingPromotionBackupOffer({ plan: basePlan, snapshot: snap0 });
      const plan: StagingPromotionPlan = {
        ...basePlan,
        backupProofAvailable: true,
        existingBackupCount: 1,
        backupProof: offer.proof,
      };
      const approval = approveStagingPromotionPlan({
        plan,
        collection: col,
        snapshot: snap0,
        backupProof: offer.proof,
        preCommitBackupAcknowledged: true,
        retentionMode: 'saved-local-collections',
        storeEpoch: 1,
      });

      const execRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: col,
        planApproval: approval,
        requireVerifiedBackupProof: true,
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });

      expect(execRes.status).toBe('completed');
      expect(execRes.committedReceipts).toHaveLength(2);
      const snapAfter = await listLibrary(repo);
      expect(snapAfter.batches.some((b) => b.batchId === plan.batches[0]!.batchId && b.digest === plan.batches[0]!.batchPayloadDigest)).toBe(true);
      expect(snapAfter.batches.some((b) => b.batchId === plan.batches[1]!.batchId && b.digest === plan.batches[1]!.batchPayloadDigest)).toBe(true);
    });

    it('blocks execution when reconciliation changes the final canonical payload digest (genuine divergence + deliberate Batch-2 changed-payload control)', async () => {
      // (A) Genuine divergence: existing canonical concept has duplicate subjectFields ['Periodontology', 'Periodontology']
      // which reconcileSharedReviewBatchAgainstSnapshot deduplicates, changing final ProposedChange.digest!
      const { repo: repoA, snapshot: snapA, conceptId } = await createSeededRepoWithConcept({
        duplicateSubjectFields: true,
      });
      let colA = await buildCollectionFromCsv({
        name: 'IC02 Genuine Divergence',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Periodontal ligament,Periodontal bağ,PDL,Oral Surgery,Attaches tooth root to alveolar bone.',
        ].join('\n'),
      });
      colA = await updateStagedRowReconciliationDecision({
        collection: colA,
        rowIds: [colA.rows[0]!.rowId],
        decision: {
          ...makeDecision({
            kind: 'prepare-complementary-fields',
            selectedTargetConceptId: conceptId,
            snapshot: snapA,
            note: 'Enrich subjectField on duplicate-field concept',
            decidedAtIso: '2026-12-08T10:11:00.000Z',
          }),
          selectedComplementaryFields: ['subject-field', 'definition'],
        },
        nowIso: '2026-12-08T10:11:00.000Z',
      });
      const basePlanA = buildStagingPromotionPlan({
        collection: colA,
        snapshot: snapA,
        reconciliationReport: reconcileStagingCollection({ collection: colA, snapshot: snapA }),
        evaluationsByRowIdRAM: new Map(),
      });
      const offerA = await createStagingPromotionBackupOffer({ plan: basePlanA, snapshot: snapA });
      const planA: StagingPromotionPlan = {
        ...basePlanA,
        backupProofAvailable: true,
        existingBackupCount: 1,
        backupProof: offerA.proof,
      };
      const approvalA = approveStagingPromotionPlan({
        plan: planA,
        collection: colA,
        snapshot: snapA,
        backupProof: offerA.proof,
        preCommitBackupAcknowledged: true,
        retentionMode: 'saved-local-collections',
        storeEpoch: 1,
      });
      const resA = await executeStagingPromotionPlan({
        repo: repoA,
        plan: planA,
        collection: colA,
        planApproval: approvalA,
        requireVerifiedBackupProof: true,
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });
      expect(resA.status).toBe('stale-blocked');
      expect(resA.committedReceipts).toHaveLength(0);
      expect((await listLibrary(repoA)).libraryRevision).toBe(snapA.libraryRevision);

      // (B) Deliberate Batch-2 changed-payload control: Batch 1 commits cleanly, Batch 2 digest diverges -> stops with partial-failed & 0 Batch-2 writes
      const { repo: repoB, snapshot: snapB } = await createSeededRepoWithConcept();
      const lines = ['en_term,tr_term,abbr,subject_field,definition'];
      for (let i = 1; i <= 84; i += 1) {
        lines.push(`BatchTwoDiv ${i},İkiBölüm ${i},BD${i},Dentistry,Synthetic def ${i}`);
      }
      let colB = await buildCollectionFromCsv({
        name: 'IC02 Batch2 Divergence Control',
        csvText: lines.join('\n'),
      });
      colB = await updateStagedRowReconciliationDecision({
        collection: colB,
        rowIds: colB.rows.map((r) => r.rowId),
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snapB,
          note: 'Approve 2 batches',
          decidedAtIso: '2026-12-08T10:12:00.000Z',
        }),
        nowIso: '2026-12-08T10:12:00.000Z',
      });
      const basePlanB = buildStagingPromotionPlan({
        collection: colB,
        snapshot: snapB,
        reconciliationReport: reconcileStagingCollection({ collection: colB, snapshot: snapB }),
        evaluationsByRowIdRAM: new Map(),
      });
      // Mutate Batch 2's baseLibraryRevision in the plan so reconciliation rewrites it and changes its final digest!
      const b2StaleBase: ChangePayload = {
        ...basePlanB.batches[1]!.batchPayload,
        baseLibraryRevision: snapB.libraryRevision, // stale: after Batch 1 commits, actual revision is snapB.libraryRevision + 1!
      };
      const mutatedPlanB: StagingPromotionPlan = {
        ...basePlanB,
        batches: [
          basePlanB.batches[0]!,
          {
            ...basePlanB.batches[1]!,
            batchPayload: b2StaleBase,
            batchPayloadDigest: computeCanonicalProposalDigestSync(b2StaleBase),
          },
        ],
      };
      const offerB = await createStagingPromotionBackupOffer({ plan: mutatedPlanB, snapshot: snapB });
      const planB: StagingPromotionPlan = {
        ...mutatedPlanB,
        backupProofAvailable: true,
        existingBackupCount: 1,
        backupProof: offerB.proof,
      };
      const approvalB = approveStagingPromotionPlan({
        plan: planB,
        collection: colB,
        snapshot: snapB,
        backupProof: offerB.proof,
        preCommitBackupAcknowledged: true,
        retentionMode: 'saved-local-collections',
        storeEpoch: 1,
      });

      const resB = await executeStagingPromotionPlan({
        repo: repoB,
        plan: planB,
        collection: colB,
        planApproval: approvalB,
        requireVerifiedBackupProof: true,
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });

      expect(resB.status).toBe('partial-failed');
      expect(resB.committedReceipts).toHaveLength(1);
      expect(resB.failedBatchId).toBe(planB.batches[1]!.batchId);
      const snapAfterB = await listLibrary(repoB);
      expect(snapAfterB.batches.some((b) => b.batchId === planB.batches[0]!.batchId)).toBe(true);
      expect(snapAfterB.batches.some((b) => b.batchId === planB.batches[1]!.batchId)).toBe(false);
    });

    it('invokes confirmBatchApproval strictly outside the cooperative coordination lock and writes 0 ops/manifests if declined', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'IC02 Unlocked Confirm',
        csvText: 'en_term,tr_term,abbr,subject_field,definition\nPulpitis,Pulpit,PLP,Endodontics,Inflammation of dental pulp.',
      });
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [col.rows[0]!.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve',
          decidedAtIso: '2026-12-08T10:13:00.000Z',
        }),
        nowIso: '2026-12-08T10:13:00.000Z',
      });
      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });

      // Declined confirmation -> 0 ops, 0 manifests
      let manifestCount = 0;
      const declineRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: col,
        confirmBatchApproval: async () => null,
        persistPendingManifest: async (nextCol) => {
          manifestCount += 1;
          return { ok: true, collection: nextCol };
        },
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });
      expect(declineRes.status).toBe('stale-blocked');
      expect(declineRes.committedReceipts).toHaveLength(0);
      expect(manifestCount).toBe(0);
      expect((await listLibrary(repo)).libraryRevision).toBe(snap0.libraryRevision);

      // Approved confirmation -> lockDepth MUST be 0 during callback
      let lockDepth = 0;
      let lockHeldDuringConfirmation = false;
      const approveRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: col,
        withCoordinationLock: async (fn) => {
          lockDepth += 1;
          try {
            return await fn();
          } finally {
            lockDepth -= 1;
          }
        },
        confirmBatchApproval: async ({ proposal }) => {
          if (lockDepth > 0) lockHeldDuringConfirmation = true;
          return approveChange(proposal);
        },
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });
      expect(approveRes.status).toBe('completed');
      expect(lockHeldDuringConfirmation).toBe(false);
    });

    it('blocks execution when concurrent staging mutation occurs while awaiting unlocked confirmBatchApproval', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'IC02 Concurrent Mutation',
        csvText: 'en_term,tr_term,abbr,subject_field,definition\nCementum,Sement,CEM,Periodontology,Root surface layer.',
      });
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [col.rows[0]!.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve',
          decidedAtIso: '2026-12-08T10:14:00.000Z',
        }),
        nowIso: '2026-12-08T10:14:00.000Z',
      });
      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });

      let liveCollection = col;
      let liveEpoch = 10;
      let manifestCount = 0;
      const res = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: col,
        readAuthoritativeCollectionState: async () => ({
          exists: true,
          collection: liveCollection,
          retentionMode: 'saved-local-collections',
          storeEpoch: liveEpoch,
        }),
        confirmBatchApproval: async ({ proposal }) => {
          liveEpoch = 11;
          liveCollection = await updateStagedRowWorkingValues({
            collection: liveCollection,
            rowId: liveCollection.rows[0]!.rowId,
            workingValuesPatch: { definition: 'Edited concurrently in another tab' },
            nowIso: '2026-12-08T10:14:30.000Z',
          });
          return approveChange(proposal);
        },
        persistPendingManifest: async (nextCol) => {
          manifestCount += 1;
          return { ok: true, collection: nextCol };
        },
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });

      expect(res.status).toBe('stale-blocked');
      expect(res.committedReceipts).toHaveLength(0);
      expect(manifestCount).toBe(0);
      expect((await listLibrary(repo)).libraryRevision).toBe(snap0.libraryRevision);
    });

    it('halts Batch 2 on mid-batch external storeEpoch bump or missing predecessor canonical audit while preserving Batch 1', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      const lines = ['en_term,tr_term,abbr,subject_field,definition'];
      for (let i = 1; i <= 84; i += 1) {
        lines.push(`MidDrift Term ${i},Orta Terim ${i},MD${i},Dentistry,Synthetic def ${i}`);
      }
      let col = await buildCollectionFromCsv({
        name: 'IC02 MidBatch Guards',
        csvText: lines.join('\n'),
      });
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: col.rows.map((r) => r.rowId),
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve two batches',
          decidedAtIso: '2026-12-08T10:15:00.000Z',
        }),
        nowIso: '2026-12-08T10:15:00.000Z',
      });
      const basePlan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const offer = await createStagingPromotionBackupOffer({ plan: basePlan, snapshot: snap0 });
      const plan: StagingPromotionPlan = {
        ...basePlan,
        backupProofAvailable: true,
        existingBackupCount: 1,
        backupProof: offer.proof,
      };
      const approval = approveStagingPromotionPlan({
        plan,
        collection: col,
        snapshot: snap0,
        backupProof: offer.proof,
        preCommitBackupAcknowledged: true,
        retentionMode: 'saved-local-collections',
        storeEpoch: 20,
      });

      let currentCol = col;
      let currentEpoch = 20;
      const midDriftRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: col,
        planApproval: approval,
        requireVerifiedBackupProof: true,
        readAuthoritativeCollectionState: async () => ({
          exists: true,
          collection: currentCol,
          retentionMode: 'saved-local-collections',
          storeEpoch: currentEpoch,
        }),
        persistPendingManifest: async (nextCol) => {
          currentCol = nextCol;
          return { ok: true, collection: nextCol, storeEpoch: currentEpoch };
        },
        persistCollectionUpdate: async (nextCol) => {
          currentCol = nextCol;
          // External tab bumps storeEpoch right after Batch 1 receipt is persisted
          currentEpoch = 21;
          return { ok: true, collection: nextCol, storeEpoch: 20 };
        },
      });

      expect(midDriftRes.status).toBe('partial-failed');
      expect(midDriftRes.committedReceipts).toHaveLength(1);
      expect(midDriftRes.failedBatchId).toBe(plan.batches[1]!.batchId);
      expect((await listLibrary(repo)).batches.some((b) => b.batchId === plan.batches[0]!.batchId)).toBe(true);
      expect((await listLibrary(repo)).batches.some((b) => b.batchId === plan.batches[1]!.batchId)).toBe(false);

      // Now tamper Batch 1 canonical audit in repo and try resuming Batch 2 -> predecessor check must block!
      const snapWithTamperedAudit: LibrarySnapshot = {
        ...repo.current,
        audit: repo.current.audit.filter((a) => a.batchId !== plan.batches[0]!.batchId),
      };
      repo.current = snapWithTamperedAudit;
      const predFailRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: midDriftRes.updatedCollection,
        planApproval: approval,
        requireVerifiedBackupProof: true,
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });
      expect(predFailRes.status === 'stale-blocked' || predFailRes.status === 'partial-failed').toBe(true);
      expect(predFailRes.committedReceipts).toHaveLength(0);
      expect((await listLibrary(repo)).batches.some((b) => b.batchId === plan.batches[1]!.batchId)).toBe(false);
    });
  });

  describe('IC-03 / FC-R02: Cooperative restore coordination and authoritative storeEpoch verification', () => {
    it('routes DexieStagingCollectionsStore.restoreCollections through global staging lock and blocks promotion on external storeEpoch bump', async () => {
      const colA = await buildCollectionFromCsv({
        name: 'IC03 Restore Col A',
        csvText: 'en_term,tr_term,abbr,subject_field,definition\nDentin,Dentin,DEN,Endodontics,Calcified tissue.',
      });
      const colB = await buildCollectionFromCsv({
        name: 'IC03 Restore Col B',
        csvText: 'en_term,tr_term,abbr,subject_field,definition\nEnamel,Mine,ENA,Endodontics,Outer crown layer.',
      });

      const observedLockNames: string[] = [];
      const origNavigator = globalThis.navigator;
      const fakeLocks = {
        request: async <T>(name: string, cb: () => Promise<T>): Promise<T> => {
          observedLockNames.push(name);
          return await cb();
        },
      };
      Object.defineProperty(globalThis, 'navigator', {
        value: { ...(origNavigator ?? {}), locks: fakeLocks },
        configurable: true,
      });
      try {
        const dexieStore = new DexieStagingCollectionsStore();
        await dexieStore
          .restoreCollections({
            expectedStoreEpoch: 1,
            collections: [colB],
            mode: 'replace-all',
          })
          .catch(() => null);

        expect(observedLockNames.length).toBeGreaterThanOrEqual(1);
        expect(observedLockNames[0]).toContain('termforge-staging-lock-v1:');
      } finally {
        Object.defineProperty(globalThis, 'navigator', {
          value: origNavigator,
          configurable: true,
        });
      }

      // Verify executeStagingPromotionPlan rejects external storeEpoch bump instead of adopting it
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      const colWithDecision = await updateStagedRowReconciliationDecision({
        collection: colA,
        rowIds: [colA.rows[0]!.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve',
          decidedAtIso: '2026-12-08T10:16:00.000Z',
        }),
        nowIso: '2026-12-08T10:16:00.000Z',
      });
      const basePlan = buildStagingPromotionPlan({
        collection: colWithDecision,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: colWithDecision, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const backupOffer = await createStagingPromotionBackupOffer({ plan: basePlan, snapshot: snap0 });
      const plan: StagingPromotionPlan = {
        ...basePlan,
        backupProofAvailable: true,
        existingBackupCount: 1,
        backupProof: backupOffer.proof,
      };
      const approval = approveStagingPromotionPlan({
        plan,
        collection: colWithDecision,
        snapshot: snap0,
        backupProof: backupOffer.proof,
        preCommitBackupAcknowledged: true,
        retentionMode: 'saved-local-collections',
        storeEpoch: 5,
      });

      const epochDriftRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: colWithDecision,
        planApproval: approval,
        requireVerifiedBackupProof: true,
        readAuthoritativeCollectionState: async () => ({
          exists: true,
          collection: colWithDecision,
          retentionMode: 'saved-local-collections',
          storeEpoch: 6,
        }),
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });

      expect(epochDriftRes.status).toBe('stale-blocked');
      expect(epochDriftRes.committedReceipts).toHaveLength(0);
    });

    it('validates restore inputs outside the lock, avoids re-entrant deadlock with coordinationLockHeld, and serializes restore vs save/mode-switch cleanly', async () => {
      const colA = await buildCollectionFromCsv({
        name: 'IC03 Mutex Col A',
        csvText: 'en_term,tr_term,abbr,subject_field,definition\nAlveolus,Alveol,ALV,Anatomy,Tooth socket.',
      });
      const colB = await buildCollectionFromCsv({
        name: 'IC03 Mutex Col B',
        csvText: 'en_term,tr_term,abbr,subject_field,definition\nGingiva,Diş eti,GIN,Periodontology,Oral mucosa.',
      });

      const memStore = new InMemoryStagingCollectionsStore();
      const enable = await memStore.enableSavedModeWithCollections({
        expectedStoreEpoch: 0,
        collections: [colA],
      });
      expect(enable.ok).toBe(true);
      if (!enable.ok) return;
      const startEpoch = enable.data.meta.storeEpoch;

      // (a) Invalid restore payload fails outside the lock (0 lock acquisitions)
      const invalidCol: StagingCollectionRecord = { ...colB, contentDigest: 'not-a-valid-digest' };
      const origNavigator = globalThis.navigator;
      let lockAcquireCount = 0;
      const fakeLocks = {
        request: async <T>(
          _name: string,
          cbOrOpts: (() => Promise<T>) | { readonly mode?: string },
          maybeCb?: () => Promise<T>,
        ): Promise<T> => {
          lockAcquireCount += 1;
          const cb = typeof cbOrOpts === 'function' ? cbOrOpts : maybeCb!;
          return await cb();
        },
      };
      Object.defineProperty(globalThis, 'navigator', {
        value: { ...(origNavigator ?? {}), locks: fakeLocks },
        configurable: true,
      });
      try {
        const invalidRes = await memStore.restoreCollections({
          expectedStoreEpoch: startEpoch,
          collections: [invalidCol],
          mode: 'replace-all',
        });
        expect(invalidRes.ok).toBe(false);
        expect(lockAcquireCount).toBe(0);

        // (b) coordinationLockHeld: true avoids nested lock acquisition (no deadlock)
        const heldRes = await memStore.withCoordinationLock(async () => {
          return await memStore.restoreCollections({
            expectedStoreEpoch: startEpoch,
            collections: [colB],
            mode: 'merge-by-id',
            coordinationLockHeld: true,
          });
        });
        expect(heldRes.ok).toBe(true);
        expect(lockAcquireCount).toBe(1);
      } finally {
        Object.defineProperty(globalThis, 'navigator', {
          value: origNavigator,
          configurable: true,
        });
      }

      // (c) Race restoreCollections (replace-all) against saveCollection & setPersistenceMode under exclusive lock serialization
      const snapRead = await memStore.readAll();
      expect(snapRead.ok).toBe(true);
      if (!snapRead.ok) return;
      const raceEpoch = snapRead.data.meta.storeEpoch;

      const updatedColA = await updateStagedRowWorkingValues({
        collection: colA,
        rowId: colA.rows[0]!.rowId,
        workingValuesPatch: { definition: 'Updated definition' },
        nowIso: '2026-12-08T10:20:00.000Z',
      });

      let queueTail = Promise.resolve();
      let restoreLocked = false;
      let releaseRestoreSignal: (() => void) | null = null;
      const restoreEnteredLock = new Promise<void>((resolve) => {
        releaseRestoreSignal = resolve;
      });
      const mutexFakeLocks = {
        request: async <T>(
          _name: string,
          cbOrOpts: (() => Promise<T>) | { readonly mode?: string },
          maybeCb?: () => Promise<T>,
        ): Promise<T> => {
          const cb = typeof cbOrOpts === 'function' ? cbOrOpts : maybeCb!;
          const prev = queueTail;
          let unlock!: () => void;
          queueTail = prev.then(
            () =>
              new Promise<void>((resolve) => {
                unlock = resolve;
              }),
          );
          await prev;
          if (!restoreLocked) {
            restoreLocked = true;
            releaseRestoreSignal?.();
          }
          try {
            return await cb();
          } finally {
            unlock();
          }
        },
      };

      Object.defineProperty(globalThis, 'navigator', {
        value: { ...(origNavigator ?? {}), locks: mutexFakeLocks },
        configurable: true,
      });
      try {
        const p1 = memStore.restoreCollections({
          expectedStoreEpoch: raceEpoch,
          collections: [colB],
          mode: 'replace-all',
        });
        await restoreEnteredLock;
        const p2 = memStore.saveCollection({
          collection: updatedColA,
          expectedCollectionRevision: colA.collectionRevision,
          expectedStoreEpoch: raceEpoch,
        });
        const p3 = memStore.setPersistenceMode({
          mode: 'ram-only',
          expectedStoreEpoch: raceEpoch,
        });

        const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
        expect(r1.ok).toBe(true);
        expect(r2.ok).toBe(false);
        if (!r2.ok) expect(r2.errorCode).toBe('EPOCH_CONFLICT');
        expect(r3.ok).toBe(false);
        if (!r3.ok) expect(r3.errorCode).toBe('EPOCH_CONFLICT');
      } finally {
        Object.defineProperty(globalThis, 'navigator', {
          value: origNavigator,
          configurable: true,
        });
      }

      const finalRead = await memStore.readAll();
      expect(finalRead.ok).toBe(true);
      if (!finalRead.ok) return;
      expect(finalRead.data.collections.map((c) => c.collectionId)).toEqual([colB.collectionId]);
      expect(finalRead.data.meta.storeEpoch).toBe(raceEpoch + 1);
    });
  });

  describe('Section 6 Adjacent Shared-Contract Regression', () => {
    it('re-registering reconciled Batch 2 digest before applyChange enables crash recovery in ReviewInbox', async () => {
      const { repo, snapshot: snap0, conceptId } = await createSeededRepoWithConcept();

      const batch1Payload: ChangePayload = {
        schemaVersion: 2,
        libraryGeneration: snap0.libraryGeneration,
        batchId: 'lex-batch-1',
        baseLibraryRevision: snap0.libraryRevision,
        ops: [
          {
            kind: 'updateConceptMetadata',
            opId: 'lex-op-1',
            conceptId,
            expectedRevision: 0,
            labels: snap0.concepts[0]!.labels,
            subjectFields: ['Periodontology', 'Oral Biology'],
            definitions: snap0.concepts[0]!.definitions,
            notes: snap0.concepts[0]!.notes,
            domainProfileIds: snap0.concepts[0]!.domainProfileIds,
          },
        ],
      };
      const batch2InitialPayload: ChangePayload = {
        schemaVersion: 2,
        libraryGeneration: snap0.libraryGeneration,
        batchId: 'lex-batch-2',
        baseLibraryRevision: snap0.libraryRevision,
        ops: [
          {
            kind: 'updateConceptMetadata',
            opId: 'lex-op-2',
            conceptId,
            expectedRevision: 0,
            labels: snap0.concepts[0]!.labels,
            subjectFields: ['Periodontology', 'Oral Biology', 'Implantology'],
            definitions: snap0.concepts[0]!.definitions,
            notes: snap0.concepts[0]!.notes,
            domainProfileIds: snap0.concepts[0]!.domainProfileIds,
          },
        ],
      };

      const baseReceipt = buildCoverageReceiptFromEvaluation({
        evaluation: {
          identity: {
            sourceKind: 'saved-lexicon',
            targetId: conceptId,
            libraryGeneration: snap0.libraryGeneration,
            baseLibraryRevision: snap0.libraryRevision,
            conceptRevision: 0,
            contentDigest: sha256Utf8Sync('target-v0'),
          },
          displaySurface: 'Periodontal ligament',
          normalizedSurface: 'periodontal ligament',
          languageTag: 'en',
          occurrenceCount: 1,
          representativeOccurrenceId: 'occ-1',
          contextSnippet: 'Periodontal ligament',
          recommendedAction: 'approve-link-existing',
          objective: 'fill-missing',
          deepReview: false,
          providerId: 'manual-packet',
          modelId: 'manual-packet',
          suitability: {
            targetId: conceptId,
            classification: 'suitable',
            rationale: 'Valid synthetic scientific term',
            independentOfEnrichment: true,
            humanDecision: 'keep-for-lexicon',
          },
          fieldProposals: [],
          requestedFields: ['subject-field'],
          coveredFields: ['subject-field'],
          uncoveredFields: [],
          isFullyFieldCovered: true,
          hasAnyConflict: false,
          isProtected: false,
          humanTargetStatus: 'decided',
          canonicalApplicationStatus: 'not-applied',
        },
        queueStatus: 'completed',
        hasRetainedPendingProposals: false,
        ttlDays: 7,
      });

      const plannedInitial = attachPlannedCanonicalBatchesToReceipt({
        receipt: baseReceipt,
        targetBatchSpecs: [
          {
            batchId: batch1Payload.batchId,
            canonicalProposalDigest: computeCanonicalProposalDigestSync(batch1Payload),
            batchTotalOpCount: 1,
            opIds: ['lex-op-1'],
            expectedOps: buildExpectedCanonicalOpSpecs(batch1Payload, snap0).map((s) => ({
              opId: s.opId,
              kind: s.kind,
              recordIds: [...s.recordIds],
            })),
            proposalIds: ['p-1'],
          },
          {
            batchId: batch2InitialPayload.batchId,
            canonicalProposalDigest: computeCanonicalProposalDigestSync(batch2InitialPayload),
            batchTotalOpCount: 1,
            opIds: ['lex-op-2'],
            expectedOps: buildExpectedCanonicalOpSpecs(batch2InitialPayload, snap0).map((s) => ({
              opId: s.opId,
              kind: s.kind,
              recordIds: [...s.recordIds],
            })),
            proposalIds: ['p-2'],
          },
        ],
      });

      const prop1 = await proposeChange(snap0, batch1Payload);
      expect((await applyChange(repo, prop1, approveChange(prop1))).status).toBe('applied');
      const snap1 = await listLibrary(repo);

      const rec2 = reconcileSharedReviewBatchAgainstSnapshot(batch2InitialPayload, snap1);
      expect(rec2.ok).toBe(true);
      if (!rec2.ok) return;
      const prop2 = await proposeChange(snap1, rec2.payload);
      expect(prop2.digest).not.toBe(computeCanonicalProposalDigestSync(batch2InitialPayload));

      expect((await applyChange(repo, prop2, approveChange(prop2))).status).toBe('applied');
      const snap2 = await listLibrary(repo);

      // Without pre-commit re-registration of reconciled Batch 2 digest, Batch 2 fails closed
      const staleRecovery = reconcileInboxReceiptsWithSnapshot({
        receipts: [plannedInitial],
        snapshot: snap2,
      });
      expect(staleRecovery[0]!.committedBatchIds).toEqual(['lex-batch-1']);
      expect(staleRecovery[0]!.canonicalApplicationStatus).toBe('partial-commit');

      // With pre-commit re-registration (matching LibraryWorkspace.handleApproveAndSave), Batch 2 recovers cleanly
      const reRegistered = attachPlannedCanonicalBatchesToReceipt({
        receipt: plannedInitial,
        targetBatchSpecs: [
          {
            batchId: rec2.payload.batchId,
            canonicalProposalDigest: prop2.digest,
            batchTotalOpCount: rec2.payload.ops.length,
            opIds: ['lex-op-2'],
            expectedOps: buildExpectedCanonicalOpSpecs(rec2.payload, snap1).map((s) => ({
              opId: s.opId,
              kind: s.kind,
              recordIds: [...s.recordIds],
            })),
            proposalIds: ['p-2'],
          },
        ],
      });
      const cleanRecovery = reconcileInboxReceiptsWithSnapshot({
        receipts: [reRegistered],
        snapshot: snap2,
      });
      expect(cleanRecovery[0]!.committedBatchIds).toEqual(['lex-batch-1', 'lex-batch-2']);
      expect(cleanRecovery[0]!.canonicalApplicationStatus).toBe('committed');
    });
  });

  describe('Q01-A — Historical row-content, selected-field binding, and unprovable attribution safeguards', () => {
    it('rejects createConcept/addExpression crash recovery and reconciliation when staging workingValues are altered and mutable digests recomputed', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'Q01A Tampered Create WorkingValues',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Dental follicle,Diş folikülü,DF,Embryology,Sac enveloping developing tooth.',
        ].join('\n'),
      });
      const row0 = col.rows[0]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [row0.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve Dental follicle create',
          decidedAtIso: '2026-12-08T11:00:00.000Z',
        }),
        nowIso: '2026-12-08T11:00:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const b0 = plan.batches[0]!;
      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);
      const revAfter = snapAfter.libraryRevision;

      const manifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-08T11:00:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: revAfter,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: b0.rowIds,
            createdConceptIds: b0.createdConceptIds,
            updatedConceptIds: [],
            rowOutcomes: Object.entries(b0.rowOutcomes).map(([rowId, ro]) => ({
              rowId,
              status: ro.status,
              conceptId: ro.conceptId,
            })),
          },
        ],
      };

      // Alter workingValues (both trExpression & definition) and recompute decidedAgainstRowDigest + contentDigest while keeping rowId and sourceReceipt
      let alteredCol = await updateStagedRowWorkingValues({
        collection: col,
        rowId: row0.rowId,
        workingValuesPatch: {
          trExpression: 'SAHTE DEĞİŞTİRİLMİŞ TERİM',
          definition: 'Tampered definition after canonical commit.',
        },
        nowIso: '2026-12-08T11:01:00.000Z',
      });
      const alteredRow = alteredCol.rows[0]!;
      alteredCol = {
        ...alteredCol,
        pendingPromotionManifest: manifest,
        rows: [
          {
            ...alteredRow,
            reconciliationDecision: {
              ...alteredRow.reconciliationDecision,
              decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(alteredRow),
            },
          },
        ],
      };
      alteredCol = {
        ...alteredCol,
        contentDigest: await computeStagingCollectionContentDigest(alteredCol),
      };

      // Pass through normal validated import/recovery envelope path
      const exported = await buildStagingCollectionExportEnvelope({
        collections: [alteredCol],
        nowIso: '2026-12-08T11:01:05.000Z',
      });
      expect(exported.ok).toBe(true);
      if (!exported.ok) return;
      const imported = await parseAndValidateStagingRecoveryBundle(
        JSON.stringify(exported.data),
        { allowSyntheticQualificationSources: true },
      );
      expect(imported.ok).toBe(true);
      if (!imported.ok) return;
      const importedAltered = imported.data.collections[0]!;

      // 1) Manifest crash recovery must refuse attribution for the altered row
      const rec = await recoverPendingPromotionManifestFromSnapshot({
        collection: importedAltered,
        snapshot: snapAfter,
      });
      expect(rec.recoveredReceipts).toHaveLength(0);
      expect(rec.unresolvedBatchIds).toEqual([b0.batchId]);
      expect(
        rec.collection.rows[0]!.reconciliationDecision.promotionStatus ?? 'not-promoted',
      ).toBe('not-promoted');

      // 2) Even in-session reconcile against original plan must flag altered row ambiguous and never replay
      const recon = reconcileStagingPromotionWithCanonicalSnapshot({
        collection: importedAltered,
        plan,
        snapshot: snapAfter,
      });
      expect(recon.recoveredReceipts).toHaveLength(0);
      expect(recon.pendingBatches).toHaveLength(0);
      expect(recon.ambiguousCommittedBatchIds).toEqual([b0.batchId]);
      expect((await listLibrary(repo)).libraryRevision).toBe(revAfter);
    });

    it('refuses unprovable metadata-only updateConceptMetadata without verified batchPayload, verifies with authentic in-session batchPayload even after subsequent canonical edits, and rejects altered metadata workingValues', async () => {
      const { repo, snapshot: snap0, conceptId } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'Q01A Metadata Enrich',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Periodontal ligament,,,Oral Histology,Specialized fibrous joint suspending tooth root.',
        ].join('\n'),
      });
      const row0 = col.rows[0]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [row0.rowId],
        decision: {
          ...makeDecision({
            kind: 'prepare-complementary-fields',
            selectedTargetConceptId: conceptId,
            snapshot: snap0,
            note: 'Enrich metadata only',
            decidedAtIso: '2026-12-08T11:02:00.000Z',
          }),
          selectedComplementaryFields: ['subject-field', 'definition'],
        },
        nowIso: '2026-12-08T11:02:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      expect(plan.batches).toHaveLength(1);
      const b0 = plan.batches[0]!;
      expect(b0.batchPayload.ops.map((o) => o.kind)).toEqual(['updateConceptMetadata']);

      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);

      const manifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-08T11:02:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: snapAfter.libraryRevision,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: b0.rowIds,
            createdConceptIds: [],
            updatedConceptIds: [conceptId],
            rowOutcomes: [{ rowId: row0.rowId, status: 'promoted-enriched', conceptId }],
          },
        ],
      };

      // 1) Manifest-only recovery (no verifiedBatchPayload) has no historical field/value proof for mutable Concept metadata -> safely refuses
      const colManifest = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest,
      });
      const recManifestOnly = await recoverPendingPromotionManifestFromSnapshot({
        collection: colManifest,
        snapshot: snapAfter,
      });
      expect(recManifestOnly.recoveredReceipts).toHaveLength(0);
      expect(recManifestOnly.unresolvedBatchIds).toEqual([b0.batchId]);

      // 2) Subsequent valid canonical edit changes concept definition/revision AFTER b0 committed
      const targetConceptNow = snapAfter.concepts.find((c) => c.id === conceptId)!;
      const laterEditProp = await proposeChange(snapAfter, {
        schemaVersion: 2,
        libraryGeneration: snapAfter.libraryGeneration,
        batchId: 'later-valid-edit-batch',
        baseLibraryRevision: snapAfter.libraryRevision,
        ops: [
          {
            opId: 'op-later-edit',
            kind: 'updateConceptMetadata',
            conceptId,
            expectedRevision: targetConceptNow.revision,
            labels: targetConceptNow.labels,
            subjectFields: ['Periodontics Updated'],
            definitions: [
              {
                id: 'later-def-1',
                language: { kind: 'language', tag: 'en' },
                text: 'Subsequently revised canonical definition.',
                evidenceIds: [],
              },
            ],
            notes: targetConceptNow.notes,
            domainProfileIds: targetConceptNow.domainProfileIds,
          },
        ],
      });
      expect((await applyChange(repo, laterEditProp, approveChange(laterEditProp))).status).toBe(
        'applied',
      );
      const snapAfterLaterEdit = await listLibrary(repo);

      // Authentic untouched col + original in-session plan (verifiedBatchPayload matching snapshot.batches[].digest) STILL recovers positively!
      const inSessionPositive = reconcileStagingPromotionWithCanonicalSnapshot({
        collection: col,
        plan,
        snapshot: snapAfterLaterEdit,
      });
      expect(inSessionPositive.recoveredReceipts).toHaveLength(1);
      expect(inSessionPositive.ambiguousCommittedBatchIds ?? []).toHaveLength(0);
      expect(inSessionPositive.pendingBatches).toHaveLength(0);

      // 3) Altered workingValues (changed definition & subjectField + recomputed digests) rejected even against original plan
      let alteredCol = await updateStagedRowWorkingValues({
        collection: col,
        rowId: row0.rowId,
        workingValuesPatch: {
          subjectField: 'Tampered Field',
          definition: 'Tampered Definition',
        },
        nowIso: '2026-12-08T11:03:00.000Z',
      });
      const alteredRow = alteredCol.rows[0]!;
      alteredCol = {
        ...alteredCol,
        rows: [
          {
            ...alteredRow,
            reconciliationDecision: {
              ...alteredRow.reconciliationDecision,
              decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(alteredRow),
            },
          },
        ],
      };
      alteredCol = {
        ...alteredCol,
        contentDigest: await computeStagingCollectionContentDigest(alteredCol),
      };
      const alteredRecon = reconcileStagingPromotionWithCanonicalSnapshot({
        collection: alteredCol,
        plan,
        snapshot: snapAfterLaterEdit,
      });
      expect(alteredRecon.recoveredReceipts).toHaveLength(0);
      expect(alteredRecon.pendingBatches).toHaveLength(0);
      expect(alteredRecon.ambiguousCommittedBatchIds).toEqual([b0.batchId]);
      expect((await listLibrary(repo)).libraryRevision).toBe(snapAfterLaterEdit.libraryRevision);
    });

    it('rejects missing optional freshness fields (null digests/source/mapping/collectionGen/targetId) and contradicted expectedOps.fieldKind or selectedComplementaryFields', async () => {
      const { repo, snapshot: snap0, conceptId } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'Q01A Freshness And FieldKind',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Periodontal ligament,Periodontal bağ,,,',
        ].join('\n'),
      });
      const row0 = col.rows[0]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [row0.rowId],
        decision: {
          ...makeDecision({
            kind: 'prepare-complementary-fields',
            selectedTargetConceptId: conceptId,
            snapshot: snap0,
            note: 'Enrich tr expression only',
            decidedAtIso: '2026-12-08T11:05:00.000Z',
          }),
          selectedComplementaryFields: ['tr-expression'],
        },
        nowIso: '2026-12-08T11:05:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const b0 = plan.batches[0]!;
      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);

      const validManifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-08T11:05:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: snapAfter.libraryRevision,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: b0.rowIds,
            createdConceptIds: [],
            updatedConceptIds: [conceptId],
            rowOutcomes: [{ rowId: row0.rowId, status: 'promoted-enriched', conceptId }],
          },
        ],
      };

      // Positive control succeeds (addExpression only, revision === 0)
      const colManifest = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: validManifest,
      });
      const cleanRec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colManifest,
        snapshot: snapAfter,
      });
      expect(cleanRec.recoveredReceipts).toHaveLength(1);
      expect(cleanRec.unresolvedBatchIds).toEqual([]);

      // Omit/null optional freshness fields -> MUST NOT bypass freshness verification
      const missingFreshnessVariants: Array<Partial<StagingCollectionRecord['rows'][number]['reconciliationDecision']>> = [
        { decidedAgainstRowDigest: null },
        { decidedAgainstSourceId: null },
        { decidedAgainstMappingDigest: null },
        { decidedAgainstCollectionGeneration: null },
        { selectedTargetConceptId: null },
        // Contradicted selectedComplementaryFields claiming only 'en-expression' while addExpression committed 'tr-expression'
        { selectedComplementaryFields: ['en-expression'] },
      ];
      for (const patch of missingFreshnessVariants) {
        const mutatedCol: StagingCollectionRecord = {
          ...colManifest,
          rows: [
            {
              ...colManifest.rows[0]!,
              reconciliationDecision: {
                ...colManifest.rows[0]!.reconciliationDecision,
                ...patch,
              },
            },
          ],
        };
        const res = await recoverPendingPromotionManifestFromSnapshot({
          collection: mutatedCol,
          snapshot: snapAfter,
        });
        expect(res.recoveredReceipts).toHaveLength(0);
        expect(res.unresolvedBatchIds).toEqual([b0.batchId]);
      }

      // Contradicted expectedOps[].fieldKind must fail closed
      const contradictedOpsCol = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: {
          ...validManifest,
          batches: [
            {
              ...validManifest.batches[0]!,
              expectedOps: (validManifest.batches[0]!.expectedOps ?? []).map((spec) => ({
                ...spec,
                fieldKind: 'abbreviation' as const,
              })),
            },
          ],
        },
      });
      const contradictedRes = await recoverPendingPromotionManifestFromSnapshot({
        collection: contradictedOpsCol,
        snapshot: snapAfter,
      });
      expect(contradictedRes.recoveredReceipts).toHaveLength(0);
      expect(contradictedRes.unresolvedBatchIds).toEqual([b0.batchId]);
    });

    it('verifyRecordedStagingPromotionStatusAgainstSnapshot separates verified receipts from unverified imported/tampered claims without mutating canonical history', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'Q01A Recorded Receipt Audit',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Dental follicle,Diş folikülü,DF,Embryology,Sac surrounding developing tooth germ.',
        ].join('\n'),
      });
      const row0 = col.rows[0]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [row0.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve Dental follicle',
          decidedAtIso: '2026-12-08T11:10:00.000Z',
        }),
        nowIso: '2026-12-08T11:10:00.000Z',
      });

      const basePlan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const offer = await createStagingPromotionBackupOffer({ plan: basePlan, snapshot: snap0 });
      const plan: StagingPromotionPlan = {
        ...basePlan,
        backupProofAvailable: true,
        existingBackupCount: 1,
        backupProof: offer.proof,
      };
      const approval = approveStagingPromotionPlan({
        plan,
        collection: col,
        snapshot: snap0,
        backupProof: offer.proof,
        preCommitBackupAcknowledged: true,
      });
      const execRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: col,
        planApproval: approval,
        requireVerifiedBackupProof: true,
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });
      expect(execRes.status).toBe('completed');
      const snapAfter = execRes.latestSnapshot;
      const promotedCol = execRes.updatedCollection;

      // 1) Authentic promoted collection verifies positively against snapAfter
      const verifiedRes = verifyRecordedStagingPromotionStatusAgainstSnapshot({
        collection: promotedCol,
        snapshot: snapAfter,
      });
      expect(verifiedRes.verifiedBatchIds.has(basePlan.batches[0]!.batchId)).toBe(true);
      expect(verifiedRes.verifiedPromotedRowIds.has(row0.rowId)).toBe(true);
      expect(verifiedRes.unverifiedBatchIds.size).toBe(0);
      expect(verifiedRes.unverifiedPromotedRowIds.size).toBe(0);

      // 2) Imported collection evaluated against a clean/unrelated canonical snapshot -> unverified ('no-canonical-batch') without touching canonical state
      const unrelatedCheck = verifyRecordedStagingPromotionStatusAgainstSnapshot({
        collection: promotedCol,
        snapshot: snap0,
      });
      expect(unrelatedCheck.verifiedBatchIds.size).toBe(0);
      expect(unrelatedCheck.verifiedPromotedRowIds.size).toBe(0);
      expect(unrelatedCheck.unverifiedBatchIds.has(basePlan.batches[0]!.batchId)).toBe(true);
      expect(unrelatedCheck.unverifiedReasonByBatchId[basePlan.batches[0]!.batchId]).toBe(
        'no-canonical-batch',
      );
      expect(unrelatedCheck.unverifiedPromotedRowIds.has(row0.rowId)).toBe(true);

      // 3) Altered workingValues (with recomputed digest) on persisted receipt -> marked unverified ('unverified-attribution')
      const tamperedCol = await updateStagedRowWorkingValues({
        collection: promotedCol,
        rowId: row0.rowId,
        workingValuesPatch: { trExpression: 'SAHTE DEĞİŞTİRİLMİŞ FOLİKÜL' },
        nowIso: '2026-12-08T11:12:00.000Z',
      });
      const tamperedRow = tamperedCol.rows[0]!;
      const tamperedWithFreshRowDigest: StagingCollectionRecord = {
        ...tamperedCol,
        rows: [
          {
            ...tamperedRow,
            reconciliationDecision: {
              ...tamperedRow.reconciliationDecision,
              decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(tamperedRow),
            },
          },
        ],
      };
      const tamperedAudit = verifyRecordedStagingPromotionStatusAgainstSnapshot({
        collection: tamperedWithFreshRowDigest,
        snapshot: snapAfter,
      });
      expect(tamperedAudit.verifiedBatchIds.size).toBe(0);
      expect(tamperedAudit.verifiedPromotedRowIds.size).toBe(0);
      expect(tamperedAudit.unverifiedBatchIds.has(basePlan.batches[0]!.batchId)).toBe(true);
      expect(tamperedAudit.unverifiedReasonByBatchId[basePlan.batches[0]!.batchId]).toBe(
        'unverified-attribution',
      );
      expect(tamperedAudit.unverifiedPromotedRowIds.has(row0.rowId)).toBe(true);
    });
  });

  describe('CS-A1a-00 — Baseline Characterization of Canonical Staging Batch Attribution', () => {
    it('characterizes retain-distinct-concept (homonym override recordCurationDecision + createConcept + secondary addExpression) and exact sanitizedExpectedOps property omission across all three public routes', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'CSA1a00 Homonym Create',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          // Same English surface 'Periodontal ligament' as seeded concept triggers duplicate preflight -> retain-distinct-concept emits recordCurationDecision
          'Periodontal ligament,Periodontal lif sistemi,PLS,Implantology,Distinct implant-adjacent ligamentous complex.',
        ].join('\n'),
      });
      const row0 = col.rows[0]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [row0.rowId],
        decision: {
          kind: 'retain-distinct-concept',
          selectedTargetConceptId: null,
          selectedComplementaryFields: [],
          decisionNote: 'Distinct anatomical sense in implantology.',
          decidedAtIso: '2026-12-09T07:00:00.000Z',
          decidedAgainstLibraryGeneration: snap0.libraryGeneration,
          decidedAgainstLibraryRevision: snap0.libraryRevision,
          decidedAgainstRowDigest: null,
        },
        nowIso: '2026-12-09T07:00:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      expect(plan.batches).toHaveLength(1);
      const b0 = plan.batches[0]!;
      expect(b0.batchPayload.ops.map((o) => o.kind)).toEqual([
        'createConcept',
        'recordCurationDecision',
        'addExpression',
        'addExpression',
      ]);

      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);
      const createdConceptId = b0.createdConceptIds[0]!;

      // 1) In-session reconcileStagingPromotionWithCanonicalSnapshot (with trusted batchPayload)
      const recon = reconcileStagingPromotionWithCanonicalSnapshot({
        collection: col,
        plan,
        snapshot: snapAfter,
      });
      expect(recon.recoveredReceipts).toHaveLength(1);
      expect(recon.ambiguousCommittedBatchIds).toBeUndefined();
      const recReceipt = recon.recoveredReceipts[0]!.receipt;
      expect(recReceipt.promotedRowIds).toEqual([row0.rowId]);
      expect(recReceipt.createdConceptIds).toEqual([createdConceptId]);
      expect(recReceipt.updatedConceptIds).toEqual([]);
      // Exact sanitizedExpectedOps: createConcept & recordCurationDecision omit fieldKind; addExpression includes fieldKind
      expect(recReceipt.expectedOps).toEqual([
        {
          opId: b0.expectedOps![0]!.opId,
          kind: 'createConcept',
          recordIds: [...b0.expectedOps![0]!.recordIds],
          rowId: row0.rowId,
        },
        {
          opId: b0.expectedOps![1]!.opId,
          kind: 'recordCurationDecision',
          recordIds: [...b0.expectedOps![1]!.recordIds],
          rowId: row0.rowId,
        },
        {
          opId: b0.expectedOps![2]!.opId,
          kind: 'addExpression',
          recordIds: [...b0.expectedOps![2]!.recordIds],
          rowId: row0.rowId,
          fieldKind: 'tr-expression',
        },
        {
          opId: b0.expectedOps![3]!.opId,
          kind: 'addExpression',
          recordIds: [...b0.expectedOps![3]!.recordIds],
          rowId: row0.rowId,
          fieldKind: 'abbreviation',
        },
      ]);
      expect('fieldKind' in recReceipt.expectedOps![0]!).toBe(false);
      expect('fieldKind' in recReceipt.expectedOps![1]!).toBe(false);

      // 2) Durable recoverPendingPromotionManifestFromSnapshot (without batchPayload)
      const manifest: StagingPendingPromotionManifest = {
        schemaVersion: 2,
        promotionRunId: plan.promotionRunId,
        planDigest: plan.planDigest,
        collectionGeneration: col.collectionGeneration,
        libraryGeneration: snap0.libraryGeneration,
        createdAtIso: '2026-12-09T07:00:05.000Z',
        batches: [
          {
            batchId: b0.batchId,
            batchIndex: 1,
            batchPayloadDigest: prop.digest,
            expectedAppliedRevision: snapAfter.libraryRevision,
            opIds: b0.batchPayload.ops.map((o) => o.opId),
            expectedOps: b0.expectedOps,
            promotedRowIds: [row0.rowId],
            createdConceptIds: [createdConceptId],
            updatedConceptIds: [],
            rowOutcomes: [{ rowId: row0.rowId, status: 'promoted-new', conceptId: createdConceptId }],
          },
        ],
      };
      const colWithManifest = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest,
      });
      const durableRec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colWithManifest,
        snapshot: snapAfter,
      });
      expect(durableRec.recoveredReceipts).toHaveLength(1);
      expect(durableRec.unresolvedBatchIds).toEqual([]);
      expect(durableRec.recoveredReceipts[0]!.expectedOps).toEqual(recReceipt.expectedOps);

      // 3) verifyRecordedStagingPromotionStatusAgainstSnapshot on recovered collection
      const statusCheck = verifyRecordedStagingPromotionStatusAgainstSnapshot({
        collection: durableRec.collection,
        snapshot: snapAfter,
      });
      expect(Array.from(statusCheck.verifiedBatchIds)).toEqual([b0.batchId]);
      expect(Array.from(statusCheck.verifiedPromotedRowIds)).toEqual([row0.rowId]);
      expect(statusCheck.unverifiedBatchIds.size).toBe(0);

      // 4) In-session homonym decisionNote mismatch against trusted batchPayload fails closed
      const noteDriftedCol: StagingCollectionRecord = {
        ...col,
        rows: [
          {
            ...row0,
            reconciliationDecision: {
              ...row0.reconciliationDecision,
              decisionNote: 'Drifted homonym rationale note.',
            },
          },
        ],
      };
      const noteDriftRecon = reconcileStagingPromotionWithCanonicalSnapshot({
        collection: noteDriftedCol,
        plan,
        snapshot: snapAfter,
      });
      expect(noteDriftRecon.recoveredReceipts).toHaveLength(0);
      expect(noteDriftRecon.ambiguousCommittedBatchIds).toEqual([b0.batchId]);
    });

    it('characterizes batchId collection/generation prefix mismatch vs outer canonical ownership gates, provenance mismatches, and duplicate/foreign claim inconsistencies', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'CSA1a00 Prefix And Provenance',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Cementoblast,Sementoblast,CMB,Periodontology,Cementum-forming cell.',
          'Periodontal fiber,Periodontal lif,PF,Periodontology,Principal collagen fiber bundle.',
        ].join('\n'),
      });
      const rowA = col.rows[0]!;
      const rowB = col.rows[1]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [rowA.rowId, rowB.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve both',
          decidedAtIso: '2026-12-09T07:05:00.000Z',
        }),
        nowIso: '2026-12-09T07:05:00.000Z',
      });

      const plan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const b0 = plan.batches[0]!;
      const prop = await proposeChange(snap0, b0.batchPayload);
      expect((await applyChange(repo, prop, approveChange(prop))).status).toBe('applied');
      const snapAfter = await listLibrary(repo);

      const baseManifestBatch = {
        batchId: b0.batchId,
        batchIndex: 1,
        batchPayloadDigest: prop.digest,
        expectedAppliedRevision: snapAfter.libraryRevision,
        opIds: b0.batchPayload.ops.map((o) => o.opId),
        expectedOps: b0.expectedOps,
        promotedRowIds: b0.rowIds,
        createdConceptIds: b0.createdConceptIds,
        updatedConceptIds: b0.updatedConceptIds,
        rowOutcomes: Object.entries(b0.rowOutcomes).map(([rowId, ro]) => ({
          rowId,
          status: ro.status,
          conceptId: ro.conceptId,
        })),
      };

      // (a) Wrong collectionGeneration prefix: batch was committed for collectionGeneration 1,
      // but collection + row decisions + manifest claim collectionGeneration 2 -> rejected by prefix check inside attribution
      const colGen2: StagingCollectionRecord = {
        ...col,
        collectionGeneration: col.collectionGeneration + 1,
        rows: col.rows.map((r) => ({
          ...r,
          reconciliationDecision: {
            ...r.reconciliationDecision,
            decidedAgainstCollectionGeneration: col.collectionGeneration + 1,
          },
        })),
        pendingPromotionManifest: {
          schemaVersion: 2,
          promotionRunId: plan.promotionRunId,
          planDigest: plan.planDigest,
          collectionGeneration: col.collectionGeneration + 1,
          libraryGeneration: snap0.libraryGeneration,
          createdAtIso: '2026-12-09T07:05:05.000Z',
          batches: [baseManifestBatch],
        },
      };
      const prefixRec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colGen2,
        snapshot: snapAfter,
      });
      expect(prefixRec.recoveredReceipts).toHaveLength(0);
      expect(prefixRec.unresolvedBatchIds).toEqual([b0.batchId]);

      // (b) Outer gate rejection when expectedOps count or opId membership does not match canonical audit
      const colTruncatedExpectedOps = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: {
          schemaVersion: 2,
          promotionRunId: plan.promotionRunId,
          planDigest: plan.planDigest,
          collectionGeneration: col.collectionGeneration,
          libraryGeneration: snap0.libraryGeneration,
          createdAtIso: '2026-12-09T07:05:05.000Z',
          batches: [
            {
              ...baseManifestBatch,
              opIds: baseManifestBatch.opIds.slice(0, 1),
              expectedOps: baseManifestBatch.expectedOps!.slice(0, 1),
            },
          ],
        },
      });
      const outerGateRec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colTruncatedExpectedOps,
        snapshot: snapAfter,
      });
      expect(outerGateRec.recoveredReceipts).toHaveLength(0);
      expect(outerGateRec.unresolvedBatchIds).toEqual([b0.batchId]);

      // (c) Provenance rowNumber mismatch on Row A only -> Row A excluded as ambiguous, Row B still partially recovered with exact sanitizedExpectedOps
      const colRowNumberMismatch: StagingCollectionRecord = {
        ...col,
        rows: col.rows.map((r, idx) => (idx === 0 ? { ...r, rowNumber: 999 } : r)),
        pendingPromotionManifest: {
          schemaVersion: 2,
          promotionRunId: plan.promotionRunId,
          planDigest: plan.planDigest,
          collectionGeneration: col.collectionGeneration,
          libraryGeneration: snap0.libraryGeneration,
          createdAtIso: '2026-12-09T07:05:05.000Z',
          batches: [baseManifestBatch],
        },
      };
      const partialProvRec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colRowNumberMismatch,
        snapshot: snapAfter,
      });
      expect(partialProvRec.recoveredReceipts).toHaveLength(1);
      expect(partialProvRec.recoveredReceipts[0]!.promotedRowIds).toEqual([rowB.rowId]);
      expect(partialProvRec.unresolvedBatchIds).toEqual([b0.batchId]);
      // In sanitizedExpectedOps, Row A's ops omit rowId/fieldKind while Row B's ops retain rowId/fieldKind
      const recoveredOps = partialProvRec.recoveredReceipts[0]!.expectedOps!;
      const rowAOps = recoveredOps.filter((_, i) => b0.expectedOps![i]!.rowId === rowA.rowId);
      const rowBOps = recoveredOps.filter((_, i) => b0.expectedOps![i]!.rowId === rowB.rowId);
      expect(rowAOps.length).toBeGreaterThan(0);
      expect(rowBOps.length).toBeGreaterThan(0);
      expect(rowAOps.every((op) => !('rowId' in op) && !('fieldKind' in op))).toBe(true);
      expect(rowBOps.every((op) => op.rowId === rowB.rowId)).toBe(true);

      // (d) Duplicate claimedPromotedRowIds for Row A excludes Row A while preserving valid Row B in partial recovery
      const colDupClaimedRowA = await attachPendingPromotionManifestToCollection({
        collection: col,
        manifest: {
          schemaVersion: 2,
          promotionRunId: plan.promotionRunId,
          planDigest: plan.planDigest,
          collectionGeneration: col.collectionGeneration,
          libraryGeneration: snap0.libraryGeneration,
          createdAtIso: '2026-12-09T07:05:05.000Z',
          batches: [
            {
              ...baseManifestBatch,
              promotedRowIds: [rowA.rowId, rowA.rowId, rowB.rowId],
            },
          ],
        },
      });
      const dupClaimRec = await recoverPendingPromotionManifestFromSnapshot({
        collection: colDupClaimedRowA,
        snapshot: snapAfter,
      });
      expect(dupClaimRec.recoveredReceipts).toHaveLength(1);
      expect(dupClaimRec.recoveredReceipts[0]!.promotedRowIds).toEqual([rowB.rowId]);
      expect(dupClaimRec.unresolvedBatchIds).toEqual([b0.batchId]);
    });

    it('characterizes post-commit canonical edits on created concepts: no-payload or forged-payload verification fails closed while authentic digest-verified payload succeeds', async () => {
      const { repo, snapshot: snap0 } = await createSeededRepoWithConcept();
      let col = await buildCollectionFromCsv({
        name: 'CSA1a00 PostCommit Create Edit',
        csvText: [
          'en_term,tr_term,abbr,subject_field,definition',
          'Sharpey fibers,Sharpey lifleri,SHF,Histology,Terminal collagen fibers embedded in cementum.',
        ].join('\n'),
      });
      const row0 = col.rows[0]!;
      col = await updateStagedRowReconciliationDecision({
        collection: col,
        rowIds: [row0.rowId],
        decision: makeDecision({
          kind: 'prepare-new-concept',
          selectedTargetConceptId: null,
          snapshot: snap0,
          note: 'Approve Sharpey fibers',
          decidedAtIso: '2026-12-09T07:10:00.000Z',
        }),
        nowIso: '2026-12-09T07:10:00.000Z',
      });

      const basePlan = buildStagingPromotionPlan({
        collection: col,
        snapshot: snap0,
        reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: snap0 }),
        evaluationsByRowIdRAM: new Map(),
      });
      const offer = await createStagingPromotionBackupOffer({ plan: basePlan, snapshot: snap0 });
      const plan: StagingPromotionPlan = {
        ...basePlan,
        backupProofAvailable: true,
        existingBackupCount: 1,
        backupProof: offer.proof,
      };
      const approval = approveStagingPromotionPlan({
        plan,
        collection: col,
        snapshot: snap0,
        backupProof: offer.proof,
        preCommitBackupAcknowledged: true,
      });
      const execRes = await executeStagingPromotionPlan({
        repo,
        plan,
        collection: col,
        planApproval: approval,
        requireVerifiedBackupProof: true,
        persistCollectionUpdate: async (nextCol) => ({ ok: true, collection: nextCol }),
      });
      expect(execRes.status).toBe('completed');
      const b0 = basePlan.batches[0]!;
      const createdConceptId = b0.createdConceptIds[0]!;
      const snapAfterCommit = execRes.latestSnapshot;
      const promotedCol = execRes.updatedCollection;

      // Apply a subsequent canonical metadata update to the created concept so concept.revision increases
      const createdConceptNow = snapAfterCommit.concepts.find((c) => c.id === createdConceptId)!;
      const laterProp = await proposeChange(snapAfterCommit, {
        schemaVersion: 2,
        libraryGeneration: snapAfterCommit.libraryGeneration,
        batchId: 'later-edit-created-concept',
        baseLibraryRevision: snapAfterCommit.libraryRevision,
        ops: [
          {
            opId: 'op-later-created-meta',
            kind: 'updateConceptMetadata',
            conceptId: createdConceptId,
            expectedRevision: createdConceptNow.revision,
            labels: createdConceptNow.labels,
            subjectFields: ['Histology', 'Periodontology'],
            definitions: createdConceptNow.definitions,
            notes: createdConceptNow.notes,
            domainProfileIds: createdConceptNow.domainProfileIds,
          },
        ],
      });
      expect((await applyChange(repo, laterProp, approveChange(laterProp))).status).toBe('applied');
      const snapAfterLaterEdit = await listLibrary(repo);

      // 1) Without verifiedPayloadsByBatchId, concept.revision !== secAddAttrs.length so no-payload check fails closed
      const noPayloadAudit = verifyRecordedStagingPromotionStatusAgainstSnapshot({
        collection: promotedCol,
        snapshot: snapAfterLaterEdit,
      });
      expect(noPayloadAudit.verifiedBatchIds.size).toBe(0);
      expect(noPayloadAudit.unverifiedBatchIds.has(b0.batchId)).toBe(true);
      expect(noPayloadAudit.unverifiedReasonByBatchId[b0.batchId]).toBe('unverified-attribution');

      // 2) With a FORGED payload (whose digest does not match snapshot.batches[].digest), trustedBatchPayload is rejected -> fails closed
      const forgedPayload: ChangePayload = {
        ...b0.batchPayload,
        baseLibraryRevision: b0.batchPayload.baseLibraryRevision + 999,
      };
      const forgedPayloadAudit = verifyRecordedStagingPromotionStatusAgainstSnapshot({
        collection: promotedCol,
        snapshot: snapAfterLaterEdit,
        verifiedPayloadsByBatchId: new Map([[b0.batchId, forgedPayload]]),
      });
      expect(forgedPayloadAudit.verifiedBatchIds.size).toBe(0);
      expect(forgedPayloadAudit.unverifiedBatchIds.has(b0.batchId)).toBe(true);

      // 3) With the AUTHENTIC payload (digest matches immutable snapshot.batches[].digest), verifies positively!
      const authenticPayloadAudit = verifyRecordedStagingPromotionStatusAgainstSnapshot({
        collection: promotedCol,
        snapshot: snapAfterLaterEdit,
        verifiedPayloadsByBatchId: new Map([[b0.batchId, b0.batchPayload]]),
      });
      expect(Array.from(authenticPayloadAudit.verifiedBatchIds)).toEqual([b0.batchId]);
      expect(Array.from(authenticPayloadAudit.verifiedPromotedRowIds)).toEqual([row0.rowId]);
      expect(authenticPayloadAudit.unverifiedBatchIds.size).toBe(0);
    });
  });
});

