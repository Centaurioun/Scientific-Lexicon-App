import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  DexieLibraryRepository,
  getBrowserLibraryRepository,
} from '@/adapters/storage/dexie-library';
import {
  DexieStagingCollectionsStore,
  getBrowserStagingCollectionsStore,
} from '@/adapters/storage/staging-collections-store';
import {
  applyChange,
  approveChange,
  listLibrary,
  proposeChange,
} from '@/application/library';
import {
  approveStagingPromotionPlan,
  buildStagingPromotionPlan,
  createStagingPromotionBackupOffer,
  executeStagingPromotionPlan,
} from '@/application/staging-promotion';
import { reconcileStagingCollection } from '@/application/staging-reconciliation';
import { stageBoundedGeneralSyntheticDelimitedInput } from '@/domain/general-delimited-intake';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  appendMappedSourceToCollection,
  computeStagedRowWorkingDigestSync,
  createEmptyStagingCollection,
  inferDefaultCollectionColumnMapping,
  mapDelimitedStageToCollectionRows,
  updateStagedRowReconciliationDecision,
  type StagingCollectionRecord,
} from '@/domain/staging-collections';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { StagingPromotionAndAiPanel } from '@/features/exchange/StagingPromotionAndAiPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import {
  conceptFixture,
  expressionFixture,
  provenanceFixture,
} from '../fixtures/canonical-v2';

const NOW = '2026-12-08T12:00:00.000Z';

async function buildCsvCollection(name: string, csvText: string): Promise<StagingCollectionRecord> {
  let col = await createEmptyStagingCollection({ name, nowIso: NOW });
  const stageReport = await stageBoundedGeneralSyntheticDelimitedInput(csvText, {
    delimiter: ',',
    sourceName: `${name.toLowerCase().replace(/\s+/g, '-')}.csv`,
    allowGeneralSyntheticQualification: true,
  });
  const mapping = inferDefaultCollectionColumnMapping(stageReport.stage.headers);
  const mapped = await mapDelimitedStageToCollectionRows({
    collectionId: col.collectionId,
    rawStage: stageReport.stage,
    mapping,
    intakeMode: stageReport.mode,
    nowIso: NOW,
  });
  col = await appendMappedSourceToCollection({
    collection: col,
    sourceReceipt: mapped.sourceReceipt,
    incomingRows: mapped.rows,
    nowIso: NOW,
  });
  return col;
}

/**
 * Q01-B (1): Exercises the REAL executeStagingPromotionPlan + REAL DexieLibraryRepository
 * + REAL DexieStagingCollectionsStore in Chromium IndexedDB with test-owned fault injection
 * ONLY at persistCollectionUpdate (after canonical applyChange succeeds and before receipt save).
 * Leaves the real pre-commit pendingPromotionManifest intact in IndexedDB without any
 * post-commit reconstruction so a closed/reopened Playwright page exercises real auto-recovery.
 */
async function runExecutorInterruptionSetup() {
  const repo = getBrowserLibraryRepository();
  const store = getBrowserStagingCollectionsStore();

  const initialSnap = await listLibrary(repo);
  let col = await buildCsvCollection(
    'Q01B Real Executor Fault Injection',
    [
      'en_term,tr_term,abbr,subject_field,definition',
      'Periodontal pocket,Periodontal cep,PP,Periodontology,Pathologically deepened gingival sulcus.',
      'Alveolar bone loss,Alveoler kemik kaybı,ABL,Periodontology,Resorption of supporting alveolar bone.',
    ].join('\n'),
  );

  const fallbackDecision = {
    kind: 'prepare-new-concept' as const,
    selectedTargetConceptId: null,
    selectedComplementaryFields: [] as const,
    decisionNote: 'Q01-B crash fallback',
    decidedAtIso: NOW,
    decidedAgainstLibraryGeneration: initialSnap.libraryGeneration,
    decidedAgainstLibraryRevision: initialSnap.libraryRevision,
    decidedAgainstRowDigest: null,
  };
  col = await updateStagedRowReconciliationDecision({
    collection: col,
    rowIds: col.rows.map((r) => r.rowId),
    decision: fallbackDecision,
    decisionResolver: (row) => ({
      kind: 'prepare-new-concept',
      selectedTargetConceptId: null,
      selectedComplementaryFields: [],
      decisionNote: `Q01-B real crash boundary row #${row.rowNumber}`,
      decidedAtIso: NOW,
      decidedAgainstLibraryGeneration: initialSnap.libraryGeneration,
      decidedAgainstLibraryRevision: initialSnap.libraryRevision,
      decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
      decidedAgainstSourceId: row.sourceId,
      decidedAgainstMappingDigest: col.sources[0]!.mappingDigest,
      decidedAgainstCollectionGeneration: col.collectionGeneration,
    }),
    nowIso: NOW,
  });

  const enabled = await store.enableSavedModeWithCollections({
    collections: [col],
    expectedStoreEpoch: 0,
    expectedPersistenceMode: 'ram-only',
    nowIso: NOW,
  });
  if (!enabled.ok) {
    throw new Error(`enableSavedModeWithCollections failed: ${enabled.errorMessage}`);
  }
  let storeEpoch = enabled.data.meta.storeEpoch;

  const basePlan = buildStagingPromotionPlan({
    collection: col,
    snapshot: initialSnap,
    reconciliationReport: reconcileStagingCollection({ collection: col, snapshot: initialSnap }),
    evaluationsByRowIdRAM: new Map(),
    nowIso: NOW,
  });
  const offer = await createStagingPromotionBackupOffer({
    plan: basePlan,
    snapshot: initialSnap,
    nowIso: NOW,
  });
  const plan = {
    ...basePlan,
    backupProofAvailable: true,
    existingBackupCount: 1,
    backupProof: offer.proof,
  };
  const approval = approveStagingPromotionPlan({
    plan,
    collection: col,
    snapshot: initialSnap,
    backupProof: offer.proof,
    preCommitBackupAcknowledged: true,
    retentionMode: 'saved-local-collections',
    storeEpoch,
  });

  let manifestPersistCalls = 0;
  let receiptPersistAttempted = 0;

  const execRes = await executeStagingPromotionPlan({
    repo,
    plan,
    collection: col,
    planApproval: approval,
    requireVerifiedBackupProof: true,
    withCoordinationLock: (fn) => store.withCoordinationLock(fn),
    readAuthoritativeCollectionState: async () => {
      const state = await store.readAll();
      if (!state.ok) return { exists: false, collection: null };
      const found = state.data.collections.find((c) => c.collectionId === col.collectionId) ?? null;
      return {
        exists: found !== null,
        collection: found,
        retentionMode: state.data.meta.persistenceMode,
        storeEpoch: state.data.meta.storeEpoch,
      };
    },
    persistPendingManifest: async (nextCol, expectedRev) => {
      manifestPersistCalls += 1;
      const saved = await store.saveCollection({
        expectedStoreEpoch: storeEpoch,
        expectedCollectionRevision: expectedRev,
        expectedCollectionGeneration: nextCol.collectionGeneration,
        writeMode: 'update-existing',
        collection: nextCol,
        coordinationLockHeld: true,
      });
      if (!saved.ok) return { ok: false as const, errorMessage: saved.errorMessage };
      storeEpoch = saved.data.storeEpoch;
      return {
        ok: true as const,
        collection: nextCol,
        storeEpoch: saved.data.storeEpoch,
      };
    },
    // Test-owned fault injection ONLY at receipt completion (runs AFTER applyChange succeeds)
    persistCollectionUpdate: async () => {
      receiptPersistAttempted += 1;
      return {
        ok: false as const,
        errorMessage: 'TEST FAULT INJECTION: simulated failure after canonical commit before receipt save',
      };
    },
  });

  // Read REAL IndexedDB state directly right after the interruption
  const idbStagingAfterFault = await store.readAll();
  if (!idbStagingAfterFault.ok) {
    throw new Error(`Staging readAll failed: ${idbStagingAfterFault.errorMessage}`);
  }
  const persistedCol = idbStagingAfterFault.data.collections[0]!;
  const canonicalSnapAfterFault = await listLibrary(repo);
  const committedBatch = canonicalSnapAfterFault.batches.find(
    (b) => b.batchId === plan.batches[0]!.batchId,
  );

  return {
    execStatus: execRes.status,
    execErrorMessage: execRes.errorMessage ?? null,
    manifestPersistCalls,
    receiptPersistAttempted,
    hasPendingManifestInIdb: Boolean(persistedCol.pendingPromotionManifest),
    manifestBatchCount: persistedCol.pendingPromotionManifest?.batches.length ?? 0,
    manifestBatchId: persistedCol.pendingPromotionManifest?.batches[0]?.batchId ?? null,
    manifestPayloadDigest:
      persistedCol.pendingPromotionManifest?.batches[0]?.batchPayloadDigest ?? null,
    stagingReceiptsCountInIdb: (persistedCol.promotionReceipts ?? []).length,
    promotedRowStatusesInIdb: persistedCol.rows.map(
      (r) => r.reconciliationDecision.promotionStatus ?? 'not-promoted',
    ),
    canonicalLibraryRevisionAfterFault: canonicalSnapAfterFault.libraryRevision,
    canonicalBatchPresentInIdb: Boolean(committedBatch),
    canonicalBatchDigest: committedBatch?.digest ?? null,
    expectedBatchDigest: plan.batches[0]!.batchPayloadDigest ?? null,
    canonicalAuditOpsForBatch: canonicalSnapAfterFault.audit.filter(
      (a) => a.batchId === plan.batches[0]!.batchId,
    ).length,
    createdExpressionsCount: canonicalSnapAfterFault.expressions.filter(
      (e) => e.text === 'Periodontal pocket' || e.text === 'Alveolar bone loss',
    ).length,
  };
}

/**
 * Q01-B (2): Deterministic same-origin restoreCollections vs promotion critical section
 * in real Chromium IndexedDB using actual executor + DexieStagingCollectionsStore.withCoordinationLock
 * + authoritative storeEpoch CAS.
 */
async function runRestoreVsPromotionCriticalSection() {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const libDbName = `termforge-q01b-lib-${suffix}`;
  const stgDbName = `termforge-q01b-stg-${suffix}`;
  const repo = new DexieLibraryRepository(libDbName);
  const store = new DexieStagingCollectionsStore(stgDbName);

  try {
    // --- Scenario A: restoreCollections acquires withCoordinationLock ahead of Batch 1 prepare critical section ---
    const snapA0 = await listLibrary(repo);
    let promoColA = await buildCsvCollection(
      'Q01B Promo Col A',
      [
        'en_term,tr_term,abbr,subject_field,definition',
        'Furcation defect,Furkasyon defekti,FD,Periodontology,Bone loss at multirooted furcation.',
      ].join('\n'),
    );
    promoColA = await updateStagedRowReconciliationDecision({
      collection: promoColA,
      rowIds: [promoColA.rows[0]!.rowId],
      decision: {
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'Promo A',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapA0.libraryGeneration,
        decidedAgainstLibraryRevision: snapA0.libraryRevision,
        decidedAgainstRowDigest: null,
      },
      decisionResolver: (row) => ({
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'Promo A',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapA0.libraryGeneration,
        decidedAgainstLibraryRevision: snapA0.libraryRevision,
        decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
        decidedAgainstSourceId: row.sourceId,
        decidedAgainstMappingDigest: promoColA.sources[0]!.mappingDigest,
        decidedAgainstCollectionGeneration: promoColA.collectionGeneration,
      }),
      nowIso: NOW,
    });

    const replacementCol = await buildCsvCollection(
      'Q01B Replacement Collection',
      [
        'en_term,tr_term,abbr,subject_field,definition',
        'Cementum tear,Sement yırtığı,CT,Periodontology,Detachment of root cementum fragment.',
      ].join('\n'),
    );

    const enA = await store.enableSavedModeWithCollections({
      collections: [promoColA],
      expectedStoreEpoch: 0,
      expectedPersistenceMode: 'ram-only',
      nowIso: NOW,
    });
    if (!enA.ok) throw new Error(enA.errorMessage);
    let epochA = enA.data.meta.storeEpoch;

    const planA = buildStagingPromotionPlan({
      collection: promoColA,
      snapshot: snapA0,
      reconciliationReport: reconcileStagingCollection({ collection: promoColA, snapshot: snapA0 }),
      evaluationsByRowIdRAM: new Map(),
      nowIso: NOW,
    });
    const offerA = await createStagingPromotionBackupOffer({ plan: planA, snapshot: snapA0, nowIso: NOW });
    const fullPlanA = {
      ...planA,
      backupProofAvailable: true,
      existingBackupCount: 1,
      backupProof: offerA.proof,
    };
    const approvalA = approveStagingPromotionPlan({
      plan: fullPlanA,
      collection: promoColA,
      snapshot: snapA0,
      backupProof: offerA.proof,
      preCommitBackupAcknowledged: true,
      retentionMode: 'saved-local-collections',
      storeEpoch: epochA,
    });

    const timelineA: Array<{ readonly event: string; readonly t: number }> = [];
    const t0A = performance.now();
    let restoreAPromise: Promise<Awaited<ReturnType<typeof store.restoreCollections>>> | null = null;
    const lockedExecResA = await executeStagingPromotionPlan({
      repo,
      plan: fullPlanA,
      collection: promoColA,
      planApproval: approvalA,
      requireVerifiedBackupProof: true,
      withCoordinationLock: (fn) =>
        store.withCoordinationLock(async () => {
          timelineA.push({ event: 'promo-lock-enter', t: performance.now() - t0A });
          const r = await fn();
          timelineA.push({ event: 'promo-lock-exit', t: performance.now() - t0A });
          return r;
        }),
      readAuthoritativeCollectionState: async () => {
        const state = await store.readAll();
        if (!state.ok) return { exists: false, collection: null };
        const found = state.data.collections.find((c) => c.collectionId === promoColA.collectionId) ?? null;
        return {
          exists: found !== null,
          collection: found,
          retentionMode: state.data.meta.persistenceMode,
          storeEpoch: state.data.meta.storeEpoch,
        };
      },
      // Fire concurrent restoreCollections AFTER manifest persists while outside critical section,
      // competing cleanly via withCoordinationLock before Batch 1 canonical apply!
      persistPendingManifest: async (nextCol, expectedRev) => {
        const saved = await store.saveCollection({
          expectedStoreEpoch: epochA,
          expectedCollectionRevision: expectedRev,
          expectedCollectionGeneration: nextCol.collectionGeneration,
          writeMode: 'update-existing',
          collection: nextCol,
          coordinationLockHeld: true,
        });
        if (!saved.ok) return { ok: false as const, errorMessage: saved.errorMessage };
        epochA = saved.data.storeEpoch;
        // Queue concurrent restoreCollections in Chromium's FIFO Web Locks queue WITHOUT awaiting inside
        // persistPendingManifest (Web Locks are non-reentrant). As soon as persistPendingManifest returns
        // and exits its lock, restoreCollections acquires the lock ahead of Batch 1!
        restoreAPromise = store
          .restoreCollections({
            expectedStoreEpoch: epochA,
            collections: [replacementCol],
            mode: 'replace-all',
            nowIso: NOW,
          })
          .then((r) => {
            timelineA.push({ event: 'restore-done', t: performance.now() - t0A });
            return r;
          });
        return {
          ok: true as const,
          collection: nextCol,
          storeEpoch: saved.data.storeEpoch,
        };
      },
      persistCollectionUpdate: async () => {
        throw new Error('persistCollectionUpdate should never run when restore wins ahead of Batch 1');
      },
    });
    const restoreARes = await restoreAPromise!;
    const snapAAfter = await listLibrary(repo);
    const storeAAfter = await store.readAll();

    // --- Scenario B: 2-batch promotion: Batch 1 commits, stale restore is rejected (EPOCH_CONFLICT), valid restore wins critical section before Batch 2 ---
    const snapB0 = await listLibrary(repo);
    const linesB = ['en_term,tr_term,abbr,subject_field,definition'];
    for (let i = 1; i <= 84; i += 1) {
      linesB.push(`CritSec ${i},Kritik ${i},CS${i},Dentistry,Synthetic def ${i}`);
    }
    let promoColB = await buildCsvCollection('Q01B TwoBatch Race', linesB.join('\n'));
    promoColB = await updateStagedRowReconciliationDecision({
      collection: promoColB,
      rowIds: promoColB.rows.map((r) => r.rowId),
      decision: {
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'TwoBatch',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapB0.libraryGeneration,
        decidedAgainstLibraryRevision: snapB0.libraryRevision,
        decidedAgainstRowDigest: null,
      },
      decisionResolver: (row) => ({
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'TwoBatch',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapB0.libraryGeneration,
        decidedAgainstLibraryRevision: snapB0.libraryRevision,
        decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
        decidedAgainstSourceId: row.sourceId,
        decidedAgainstMappingDigest: promoColB.sources[0]!.mappingDigest,
        decidedAgainstCollectionGeneration: promoColB.collectionGeneration,
      }),
      nowIso: NOW,
    });

    const restoreBSetup = await store.restoreCollections({
      expectedStoreEpoch: storeAAfter.ok ? storeAAfter.data.meta.storeEpoch : epochA,
      collections: [promoColB],
      mode: 'replace-all',
      nowIso: NOW,
    });
    if (!restoreBSetup.ok) throw new Error(restoreBSetup.errorMessage);
    let epochB = restoreBSetup.data.storeEpoch;

    const planB = buildStagingPromotionPlan({
      collection: promoColB,
      snapshot: snapB0,
      reconciliationReport: reconcileStagingCollection({ collection: promoColB, snapshot: snapB0 }),
      evaluationsByRowIdRAM: new Map(),
      nowIso: NOW,
    });
    const offerB = await createStagingPromotionBackupOffer({ plan: planB, snapshot: snapB0, nowIso: NOW });
    const fullPlanB = {
      ...planB,
      backupProofAvailable: true,
      existingBackupCount: 1,
      backupProof: offerB.proof,
    };
    const approvalB = approveStagingPromotionPlan({
      plan: fullPlanB,
      collection: promoColB,
      snapshot: snapB0,
      backupProof: offerB.proof,
      preCommitBackupAcknowledged: true,
      retentionMode: 'saved-local-collections',
      storeEpoch: epochB,
    });

    let staleRestorePromise: Promise<Awaited<ReturnType<typeof store.restoreCollections>>> | null = null;
    let validRestorePromise: Promise<Awaited<ReturnType<typeof store.restoreCollections>>> | null = null;
    let lockWaitObservedMs = 0;

    const execResB = await executeStagingPromotionPlan({
      repo,
      plan: fullPlanB,
      collection: promoColB,
      planApproval: approvalB,
      requireVerifiedBackupProof: true,
      withCoordinationLock: (fn) => store.withCoordinationLock(fn),
      readAuthoritativeCollectionState: async () => {
        const state = await store.readAll();
        if (!state.ok) return { exists: false, collection: null };
        const found = state.data.collections.find((c) => c.collectionId === promoColB.collectionId) ?? null;
        return {
          exists: found !== null,
          collection: found,
          retentionMode: state.data.meta.persistenceMode,
          storeEpoch: state.data.meta.storeEpoch,
        };
      },
      persistPendingManifest: async (nextCol, expectedRev) => {
        const saved = await store.saveCollection({
          expectedStoreEpoch: epochB,
          expectedCollectionRevision: expectedRev,
          expectedCollectionGeneration: nextCol.collectionGeneration,
          writeMode: 'update-existing',
          collection: nextCol,
          coordinationLockHeld: true,
        });
        if (!saved.ok) return { ok: false as const, errorMessage: saved.errorMessage };
        epochB = saved.data.storeEpoch;
        return { ok: true as const, collection: nextCol, storeEpoch: saved.data.storeEpoch };
      },
      persistCollectionUpdate: async (nextCol, expectedRev) => {
        const saved = await store.saveCollection({
          expectedStoreEpoch: epochB,
          expectedCollectionRevision: expectedRev,
          expectedCollectionGeneration: nextCol.collectionGeneration,
          writeMode: 'update-existing',
          collection: nextCol,
          coordinationLockHeld: true,
        });
        if (!saved.ok) return { ok: false as const, errorMessage: saved.errorMessage };
        epochB = saved.data.storeEpoch;

        // While Batch 1 STILL holds the Web Lock, queue both:
        // 1) a stale-epoch restoreCollections (approval epoch -> must reject EPOCH_CONFLICT once lock releases), then
        // 2) a valid-epoch restoreCollections (updated epoch -> must win lock ahead of Batch 2 & commit replace-all).
        const startQueue = performance.now();
        staleRestorePromise = store
          .restoreCollections({
            expectedStoreEpoch: approvalB.storeEpoch!,
            collections: [replacementCol],
            mode: 'replace-all',
            nowIso: NOW,
          })
          .then((r) => {
            lockWaitObservedMs = performance.now() - startQueue;
            return r;
          });
        validRestorePromise = store.restoreCollections({
          expectedStoreEpoch: saved.data.storeEpoch,
          collections: [replacementCol],
          mode: 'replace-all',
          nowIso: NOW,
        });

        return { ok: true as const, collection: nextCol, storeEpoch: saved.data.storeEpoch };
      },
    });
    const staleRes = await staleRestorePromise!;
    const validRes = await validRestorePromise!;
    const staleRestoreWhileHeldOutcome = {
      ok: staleRes.ok,
      errorCode: staleRes.ok ? undefined : staleRes.errorCode,
    };
    const validRestoreBetweenBatchesOutcome = {
      ok: validRes.ok,
      storeEpoch: validRes.ok ? validRes.data.storeEpoch : undefined,
    };

    const snapBAfter = await listLibrary(repo);
    const storeBAfter = await store.readAll();

    // --- Scenario C: restoreCollections (merge-by-id keeping promoColC present) bumps storeEpoch ahead of Batch 1 ---
    const snapC0 = await listLibrary(repo);
    let promoColC = await buildCsvCollection(
      'Q01B Promo Col C',
      [
        'en_term,tr_term,abbr,subject_field,definition',
        'Occlusal trauma,Oklüzal travma,OT,Periodontology,Injury resulting in tissue changes.',
      ].join('\n'),
    );
    promoColC = await updateStagedRowReconciliationDecision({
      collection: promoColC,
      rowIds: [promoColC.rows[0]!.rowId],
      decision: {
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'Promo C',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapC0.libraryGeneration,
        decidedAgainstLibraryRevision: snapC0.libraryRevision,
        decidedAgainstRowDigest: null,
      },
      decisionResolver: (row) => ({
        kind: 'prepare-new-concept',
        selectedTargetConceptId: null,
        selectedComplementaryFields: [],
        decisionNote: 'Promo C',
        decidedAtIso: NOW,
        decidedAgainstLibraryGeneration: snapC0.libraryGeneration,
        decidedAgainstLibraryRevision: snapC0.libraryRevision,
        decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
        decidedAgainstSourceId: row.sourceId,
        decidedAgainstMappingDigest: promoColC.sources[0]!.mappingDigest,
        decidedAgainstCollectionGeneration: promoColC.collectionGeneration,
      }),
      nowIso: NOW,
    });
    const rCSetup = await store.restoreCollections({
      expectedStoreEpoch: storeBAfter.ok ? storeBAfter.data.meta.storeEpoch : epochB,
      collections: [promoColC],
      mode: 'replace-all',
      nowIso: NOW,
    });
    if (!rCSetup.ok) throw new Error(rCSetup.errorMessage);
    let epochC = rCSetup.data.storeEpoch;
    const planC = buildStagingPromotionPlan({
      collection: promoColC,
      snapshot: snapC0,
      reconciliationReport: reconcileStagingCollection({ collection: promoColC, snapshot: snapC0 }),
      evaluationsByRowIdRAM: new Map(),
      nowIso: NOW,
    });
    const offerC = await createStagingPromotionBackupOffer({ plan: planC, snapshot: snapC0, nowIso: NOW });
    const fullPlanC = {
      ...planC,
      backupProofAvailable: true,
      existingBackupCount: 1,
      backupProof: offerC.proof,
    };
    const approvalC = approveStagingPromotionPlan({
      plan: fullPlanC,
      collection: promoColC,
      snapshot: snapC0,
      backupProof: offerC.proof,
      preCommitBackupAcknowledged: true,
      retentionMode: 'saved-local-collections',
      storeEpoch: epochC,
    });
    let restoreCPromise: Promise<Awaited<ReturnType<typeof store.restoreCollections>>> | null = null;
    const execResC = await executeStagingPromotionPlan({
      repo,
      plan: fullPlanC,
      collection: promoColC,
      planApproval: approvalC,
      requireVerifiedBackupProof: true,
      withCoordinationLock: (fn) => store.withCoordinationLock(fn),
      readAuthoritativeCollectionState: async () => {
        const state = await store.readAll();
        if (!state.ok) return { exists: false, collection: null };
        const found = state.data.collections.find((c) => c.collectionId === promoColC.collectionId) ?? null;
        return {
          exists: found !== null,
          collection: found,
          retentionMode: state.data.meta.persistenceMode,
          storeEpoch: state.data.meta.storeEpoch,
        };
      },
      persistPendingManifest: async (nextCol, expectedRev) => {
        const saved = await store.saveCollection({
          expectedStoreEpoch: epochC,
          expectedCollectionRevision: expectedRev,
          expectedCollectionGeneration: nextCol.collectionGeneration,
          writeMode: 'update-existing',
          collection: nextCol,
          coordinationLockHeld: true,
        });
        if (!saved.ok) return { ok: false as const, errorMessage: saved.errorMessage };
        epochC = saved.data.storeEpoch;
        // Keep nextCol present alongside replacementCol via merge-by-id so epoch CAS fires on present collection
        restoreCPromise = store.restoreCollections({
          expectedStoreEpoch: epochC,
          collections: [nextCol, replacementCol],
          mode: 'merge-by-id',
          nowIso: NOW,
        });
        return { ok: true as const, collection: nextCol, storeEpoch: saved.data.storeEpoch };
      },
      persistCollectionUpdate: async () => {
        throw new Error('persistCollectionUpdate should not run on storeEpoch CAS mismatch');
      },
    });
    const restoreCRes = await restoreCPromise!;
    const snapCAfter = await listLibrary(repo);

    return {
      scenarioA: {
        exercisedSeam:
          'executeStagingPromotionPlan + DexieStagingCollectionsStore.withCoordinationLock + store.restoreCollections + readAuthoritativeCollectionState',
        restoreOk: restoreARes.ok,
        restoreEpoch: restoreARes.ok ? restoreARes.data.storeEpoch : null,
        execStatus: lockedExecResA.status,
        execErrorMessage: lockedExecResA.errorMessage ?? null,
        canonicalRevisionAfter: snapAAfter.libraryRevision,
        stagingCollectionsAfter: storeAAfter.ok
          ? storeAAfter.data.collections.map((c) => c.collectionId)
          : [],
        replacementCollectionIntact:
          storeAAfter.ok &&
          storeAAfter.data.collections.length === 1 &&
          storeAAfter.data.collections[0]!.collectionId === replacementCol.collectionId,
        timelineOrdered:
          timelineA.map((e) => e.event),
      },
      scenarioB: {
        execStatus: execResB.status,
        committedReceiptsCount: execResB.committedReceipts.length,
        failedBatchId: execResB.failedBatchId ?? null,
        batch1Id: planB.batches[0]!.batchId,
        batch2Id: planB.batches[1]!.batchId,
        staleRestoreOutcome: staleRestoreWhileHeldOutcome,
        validRestoreOutcome: validRestoreBetweenBatchesOutcome,
        lockWaitObservedMs,
        canonicalBatchesAfter: snapBAfter.batches.map((b) => b.batchId),
        canonicalRevisionAfter: snapBAfter.libraryRevision,
        replacementCollectionIntact:
          storeBAfter.ok &&
          storeBAfter.data.collections.length === 1 &&
          storeBAfter.data.collections[0]!.collectionId === replacementCol.collectionId &&
          (storeBAfter.data.collections[0]!.promotionReceipts ?? []).length === 0,
      },
      scenarioC: {
        restoreOk: restoreCRes.ok,
        execStatus: execResC.status,
        execErrorMessage: execResC.errorMessage ?? null,
        canonicalRevisionBefore: snapC0.libraryRevision,
        canonicalRevisionAfter: snapCAfter.libraryRevision,
      },
    };
  } finally {
    repo.close();
    await repo.deleteDatabaseForTest();
    await store.setPersistenceMode({ mode: 'ram-only' }).catch(() => undefined);
    indexedDB.deleteDatabase(stgDbName);
  }
}

interface MountedPanelHostProps {
  readonly initialCollection: StagingCollectionRecord;
  readonly initialSnapshot: LibrarySnapshot;
  readonly duplicateConceptId: string;
}

function MountedChangedDigestPanelHost({
  initialCollection,
  initialSnapshot,
  duplicateConceptId,
}: MountedPanelHostProps) {
  const [collection, setCollection] = useState<StagingCollectionRecord>(initialCollection);
  const collectionRef = React.useRef<StagingCollectionRecord>(initialCollection);
  const [snapshot, setSnapshot] = useState<LibrarySnapshot>(initialSnapshot);
  const [checkedRowIds] = useState<ReadonlySet<string>>(new Set());
  const emptySet = useState<ReadonlySet<string>>(new Set())[0];
  const [ramEvals] = useState(() => new Map());

  const report = React.useMemo(
    () => reconcileStagingCollection({ collection, snapshot }),
    [collection, snapshot],
  );

  // Expose helper on window so Playwright simulates user narrowing row #84 to en-expression only
  React.useEffect(() => {
    collectionRef.current = collection;
    (window as unknown as Record<string, unknown>).__q01bPanel = {
      narrowLastRowToEnExpressionOnly: async () => {
        const currentCol = collectionRef.current;
        const lastRow = currentCol.rows[currentCol.rows.length - 1]!;
        const updated = await updateStagedRowReconciliationDecision({
          collection: currentCol,
          rowIds: [lastRow.rowId],
          decision: {
            kind: 'prepare-complementary-fields',
            selectedTargetConceptId: duplicateConceptId,
            selectedComplementaryFields: ['en-expression'],
            decisionNote: 'Adjusted to en-expression-only after Batch 2 metadata digest divergence',
            decidedAtIso: '2026-12-08T12:10:00.000Z',
            decidedAgainstLibraryGeneration: snapshot.libraryGeneration,
            decidedAgainstLibraryRevision: snapshot.libraryRevision,
            decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(lastRow),
            decidedAgainstSourceId: lastRow.sourceId,
            decidedAgainstMappingDigest: currentCol.sources[0]!.mappingDigest,
            decidedAgainstCollectionGeneration: currentCol.collectionGeneration,
          },
          nowIso: '2026-12-08T12:10:00.000Z',
        });
        collectionRef.current = updated;
        setCollection(updated);
      },
      getState: () => ({
        receiptCount: (collectionRef.current.promotionReceipts ?? []).length,
        receipts: (collectionRef.current.promotionReceipts ?? []).map((r) => r.batchId),
        canonicalRevision: snapshot.libraryRevision,
        canonicalConceptCount: snapshot.concepts.length,
        hasAltExprOnSeededConcept: snapshot.expressions.some(
          (e) => e.conceptId === duplicateConceptId && e.text === 'Periodontal ligament alt',
        ),
      }),
    };
  }, [collection, snapshot, duplicateConceptId]);

  return (
    <StagingPromotionAndAiPanel
      collection={collection}
      snapshot={snapshot}
      reconciliationReport={report}
      checkedRowIds={checkedRowIds}
      currentPageRowIds={emptySet}
      filteredRowIds={emptySet}
      persistenceMode="saved-local-collections"
      storeEpoch={1}
      getMutationEpoch={() => 0}
      getExecutionEpoch={() => 0}
      readAuthoritativeCollectionState={async () => ({
        exists: true,
        collection: collectionRef.current,
        retentionMode: 'saved-local-collections',
        storeEpoch: 1,
        mutationEpoch: 0,
        executionEpoch: 0,
      })}
      ramEvaluationsByRowId={ramEvals}
      ramCoveredCoverageKeys={emptySet}
      onUpsertRamEvaluations={() => {}}
      onClearRamEvaluations={() => {}}
      onPersistCollectionUpdate={async (nextCol) => {
        collectionRef.current = nextCol;
        setCollection(nextCol);
        return { ok: true as const, collection: nextCol, storeEpoch: 1 };
      }}
      onCanonicalSnapshotChanged={async (providedSnap) => {
        if (providedSnap) {
          setSnapshot(providedSnap);
        } else {
          const fresh = await listLibrary(getBrowserLibraryRepository());
          setSnapshot(fresh);
        }
      }}
    />
  );
}

let mountedRoot: Root | null = null;

async function mountChangedDigestPanel() {
  const repo = getBrowserLibraryRepository();
  const baseSnap = await listLibrary(repo);
  const duplicateConceptId = 'c-dup-subject';
  // Seed canonical concept with duplicate subjectFields ['Periodontology', 'Periodontology']
  // so reconcileSharedReviewBatchAgainstSnapshot deduplicates it and alters Batch 2's final digest!
  const seedProp = await proposeChange(baseSnap, {
    schemaVersion: 2,
    libraryGeneration: baseSnap.libraryGeneration,
    batchId: 'q01b-seed-dup-subject',
    baseLibraryRevision: baseSnap.libraryRevision,
    ops: [
      {
        kind: 'createConcept',
        opId: 'op-seed-dup',
        concept: conceptFixture(duplicateConceptId, {
          subjectFields: ['Periodontology', 'Periodontology'],
          createdAt: NOW,
        }),
        firstExpression: expressionFixture(
          'e-seed-dup',
          duplicateConceptId,
          'Periodontal ligament',
          { language: { kind: 'language', tag: 'en' }, role: 'preferred', createdAt: NOW },
        ),
        provenance: provenanceFixture('p-seed-dup', 'e-seed-dup', { createdAt: NOW }),
      },
    ],
  });
  const seedRes = await applyChange(repo, seedProp, approveChange(seedProp));
  if (seedRes.status !== 'applied') {
    throw new Error(`Failed seeding duplicate-subject concept: ${seedRes.status}`);
  }
  const snap0 = await listLibrary(repo);

  const csvLines = ['en_term,tr_term,abbr,subject_field,definition'];
  for (let i = 1; i <= 83; i += 1) {
    csvLines.push(`CleanPanelTerm ${i},TemizPanel ${i},CP${i},Dentistry,Synthetic panel def ${i}`);
  }
  // Row #84 enriches seeded Periodontal ligament with EN alt + metadata = 2 ops -> 249 + 2 = 251 ops (>250 -> 2 Batches!)
  csvLines.push(
    'Periodontal ligament alt,,,Oral Surgery,Collagen fibers attaching cementum to alveolar bone.',
  );

  let col = await buildCsvCollection('Q01B Panel Digest Stop', csvLines.join('\n'));
  const lastRowId = col.rows[col.rows.length - 1]!.rowId;
  col = await updateStagedRowReconciliationDecision({
    collection: col,
    rowIds: col.rows.map((r) => r.rowId),
    decision: {
      kind: 'prepare-new-concept',
      selectedTargetConceptId: null,
      selectedComplementaryFields: [],
      decisionNote: 'Batch 1 create',
      decidedAtIso: NOW,
      decidedAgainstLibraryGeneration: snap0.libraryGeneration,
      decidedAgainstLibraryRevision: snap0.libraryRevision,
      decidedAgainstRowDigest: null,
    },
    decisionResolver: (row) =>
      row.rowId === lastRowId
        ? {
            kind: 'prepare-complementary-fields',
            selectedTargetConceptId: duplicateConceptId,
            selectedComplementaryFields: ['en-expression', 'subject-field', 'definition'],
            decisionNote: 'Batch 2 enrichment triggering genuine digest divergence',
            decidedAtIso: NOW,
            decidedAgainstLibraryGeneration: snap0.libraryGeneration,
            decidedAgainstLibraryRevision: snap0.libraryRevision,
            decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
            decidedAgainstSourceId: row.sourceId,
            decidedAgainstMappingDigest: col.sources[0]!.mappingDigest,
            decidedAgainstCollectionGeneration: col.collectionGeneration,
          }
        : {
            kind: 'prepare-new-concept',
            selectedTargetConceptId: null,
            selectedComplementaryFields: [],
            decisionNote: 'Batch 1 create',
            decidedAtIso: NOW,
            decidedAgainstLibraryGeneration: snap0.libraryGeneration,
            decidedAgainstLibraryRevision: snap0.libraryRevision,
            decidedAgainstRowDigest: computeStagedRowWorkingDigestSync(row),
            decidedAgainstSourceId: row.sourceId,
            decidedAgainstMappingDigest: col.sources[0]!.mappingDigest,
            decidedAgainstCollectionGeneration: col.collectionGeneration,
          },
    nowIso: NOW,
  });

  const rootEl = document.getElementById('q01b-root')!;
  mountedRoot?.unmount();
  mountedRoot = createRoot(rootEl);
  mountedRoot.render(
    <UiLocaleProvider>
      <AiSessionProvider>
        <MountedChangedDigestPanelHost
          initialCollection={col}
          initialSnapshot={snap0}
          duplicateConceptId={duplicateConceptId}
        />
      </AiSessionProvider>
    </UiLocaleProvider>,
  );
}

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__q01bHarness = {
    runExecutorInterruptionSetup,
    runRestoreVsPromotionCriticalSection,
    mountChangedDigestPanel,
  };
}
