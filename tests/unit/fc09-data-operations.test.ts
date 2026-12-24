import { describe, expect, it } from 'vitest';
import {
  escapeCsvCell,
  formatExport,
  parseBackupFileText,
  selectExportRows,
} from '@/application/exchange';
import {
  buildAdditiveImportPlan,
  ImportPlanningError,
} from '@/application/import-planner';
import {
  captureConsistentWorkspaceBundle,
  createWorkspaceBundleEnvelope,
  extractIndependentlyRestorableFiles,
  parseAndValidateWorkspaceBundle,
  serializeWorkspaceBundleEnvelope,
} from '@/application/workspace-bundle';
import { digest, evaluateChangeOnSnapshot, type ApplyResult } from '@/domain/changes';
import {
  DELIMITED_INTAKE_LIMITS,
  DelimitedParseError,
  SyntheticImportPolicyError,
  parseDelimitedText,
} from '@/domain/delimited-intake';
import {
  CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS,
  GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED,
  getControlledSyntheticQualificationPreset,
  neutralizeCsvFormulaCell,
  planReviewedAdditiveImportBatches,
  stageControlledSyntheticQualificationPreset,
} from '@/domain/general-delimited-intake';
import { createEmptyPhraseEditorialWorkspace } from '@/domain/phrasebank';
import { parseAndVerifyPhraseEditorialPortableText } from '@/domain/phrasebank-portable';
import {
  createValidatedPreCommitBackupOffer,
  verifyPreCommitCommitAuthorization,
} from '@/domain/review-guard';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import {
  applyStagingMapping,
  STAGING_MAPPING_SCHEMA_VERSION,
  type StagingMappingSpec,
} from '@/domain/staging-mapping';
import {
  buildSuggestedInitialDecisions,
  evaluateStagingReview,
  type StagedRowUserDecision,
} from '@/domain/staging-review';
import {
  DataOperationsSessionController,
  type DataOperationsViewState,
} from '@/features/exchange/data-operations-controller';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-04T04:00:00.000Z';

function createInitialViewState(): DataOperationsViewState {
  return {
    rawStage: null,
    mappingSpec: null,
    rowDecisions: {},
    plannedImport: null,
    reviewIntentDigest: null,
    backupProof: null,
    preCommitAckChecked: false,
    applyingImport: false,
    intakeError: null,
    intakeNotice: null,
    planningError: null,
    commitNotice: null,
    preCommitBackupNotice: null,
    intakeMode: null,
    formulaFindings: [],
    batchPlan: [],
    activeBatchIndex: 0,
    committedRowIds: [],
    committedOperationCount: 0,
    committedBatchCount: 0,
    multiBatchReReviewRequiredReason: null,
  };
}

function createGatewayBackedController(initialSnapshot: LibrarySnapshot) {
  let snapshot = initialSnapshot;
  let viewState = createInitialViewState();
  const downloadedFiles: Array<{ filename: string; content: string; mimeType: string }> = [];

  const controller = new DataOperationsSessionController({
    getSnapshot: () => snapshot,
    getViewState: () => viewState,
    patchViewState: (patch) => {
      viewState = { ...viewState, ...patch };
    },
    readAuthoritativeSnapshot: async () => snapshot,
    onSnapshotChanged: async (next) => {
      if (next) {
        snapshot = next;
      }
    },
    downloadFile: (filename, content, mimeType) => {
      downloadedFiles.push({ filename, content, mimeType });
    },
    applyBatch: async (proposal, approval): Promise<ApplyResult> => {
      const outcome = evaluateChangeOnSnapshot(snapshot, proposal.payload, approval);
      if (outcome.kind === 'apply') {
        snapshot = outcome.nextSnapshot;
        return {
          status: 'applied',
          revision: outcome.nextRevision,
          generation: outcome.nextSnapshot.libraryGeneration,
        };
      }
      if (outcome.kind === 'replay') {
        return {
          status: 'replay',
          revision: outcome.revision,
          generation: outcome.generation,
        };
      }
      return outcome.result;
    },
    readFileTextHook: async (input) => input.rawText ?? '',
  });

  return {
    controller,
    getSnapshot: () => snapshot,
    setSnapshot: (next: LibrarySnapshot) => {
      snapshot = next;
    },
    getViewState: () => viewState,
    downloadedFiles,
  };
}

describe('FC-B09 §1: Controlled generated synthetic qualification vs public SHA-256 allowlist', () => {
  it('keeps GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED false and rejects unallowlisted public uploads even if they match a generated qualification preset', async () => {
    expect(GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED).toBe(false);
    expect(CONTROLLED_SYNTHETIC_QUALIFICATION_PRESETS.length).toBeGreaterThanOrEqual(3);

    const preset = getControlledSyntheticQualificationPreset(
      'synth-qual-multibatch-160groups-csv-v1',
    );
    const harness = createGatewayBackedController(createEmptySnapshot('gen-fc09-intake'));

    // 1. Controlled generated qualification succeeds for closed preset ID
    await harness.controller.stageControlledGeneratedQualification(preset.id, 'skip');
    expect(harness.getViewState().intakeError).toBeNull();
    expect(harness.getViewState().intakeMode).toBe('bounded-general-synthetic-qualification');
    expect(harness.getViewState().rawStage?.rows).toHaveLength(320);
    expect(harness.getViewState().batchPlan).toHaveLength(2);

    // 2. Unknown preset ID is rejected fail-closed
    await harness.controller.stageControlledGeneratedQualification('arbitrary-user-preset', 'skip');
    expect(harness.getViewState().intakeError).toMatch(/rejected unknown controlled synthetic/i);

    // 3. Public file upload with the EXACT generated preset bytes MUST STILL FAIL CLOSED
    await harness.controller.stageUploadedFile({
      name: preset.filename,
      size: new TextEncoder().encode(preset.rawText).byteLength,
      delimiter: preset.delimiter,
      blankLinePolicy: 'skip',
      rawText: preset.rawText,
    });
    expect(harness.getViewState().intakeError).toMatch(/not in the approved WP03 synthetic fixture allowlist/i);
    expect(harness.getViewState().plannedImport).toBeNull();
  });

  it('inspects formula-trigger cells during staging, preserves legitimate scientific +/- in canonical storage, and neutralizes formula triggers on CSV/TSV export', async () => {
    const report = await stageControlledSyntheticQualificationPreset(
      'synth-qual-edge-cases-tsv-v1',
    );
    expect(report.stage.delimiter).toBe('\t');
    expect(report.stage.rows).toHaveLength(10);

    // Exactly the 4 formula-prefixed rows (=, +, -, @) are flagged; CD4+, Na+/K+-ATPase, TNF-α, Turkish İ/I/ı/i are clean
    expect(report.formulaFindings.map((f) => f.leadingChar)).toEqual(['=', '+', '-', '@']);

    const harness = createGatewayBackedController(createEmptySnapshot('gen-fc09-formula'));
    await harness.controller.stageControlledGeneratedQualification(
      'synth-qual-edge-cases-tsv-v1',
      'skip',
    );
    expect(harness.getViewState().formulaFindings).toHaveLength(4);

    await harness.controller.buildProposal();
    expect(harness.getViewState().plannedImport?.summary.totalOperations).toBe(10);

    await harness.controller.offerPreCommitBackup();
    harness.controller.setPreCommitAck(true);
    await harness.controller.approveAndApply();

    const postSnap = harness.getSnapshot();
    const texts = postSnap.expressions.map((e) => e.text);
    // Canonical storage preserves raw literal strings without leading apostrophe mutation
    expect(texts).toContain('CD4+ T lymphocyte');
    expect(texts).toContain('Na+/K+-ATPase pump');
    expect(texts).toContain('İyon kanalı regülasyonu');
    expect(texts).toContain('Işık mikroskobu ıslak yayma');
    expect(texts).toContain('=SUM(A1:B2)+ATP hydrolysis');
    expect(texts).toContain('+1.5 mM Ca2+ threshold');
    expect(texts).toContain('-40 mV resting potential');
    expect(texts).toContain('@synthetic_annotation_marker');

    // CSV export neutralizes leading formula prefixes while keeping internal scientific +/- untouched
    const exportRows = selectExportRows(postSnap, null, {
      scope: 'library-expressions',
      sort: 'alphabetical',
      language: 'all',
      includeKnown: true,
    });
    const csvOut = formatExport(exportRows, 'csv');
    expect(csvOut).toContain("'=SUM(A1:B2)+ATP hydrolysis");
    expect(csvOut).toContain("'+1.5 mM Ca2+ threshold");
    expect(csvOut).toContain("'-40 mV resting potential");
    expect(csvOut).toContain("'@synthetic_annotation_marker");
    expect(csvOut).toContain('CD4+ T lymphocyte');
    expect(csvOut).not.toContain("'CD4+ T lymphocyte");
    expect(csvOut).toContain('Na+/K+-ATPase pump');
    expect(escapeCsvCell('  =SUM(A1:B2)')).toBe("'  =SUM(A1:B2)");
    expect(neutralizeCsvFormulaCell('=SUM(A1:B2)')).toBe("'=SUM(A1:B2)");
    expect(neutralizeCsvFormulaCell('CD4+')).toBe('CD4+');
  });
});

describe('FC-B09 §2 & §4: Reviewed sequential multi-batch additive import, generation binding, and conflict safeguards', () => {
  it('executes a real 320-row (160 two-row groups) >250-op multi-batch import sequentially through the canonical gateway without splitting groups or re-importing committed rows', async () => {
    const harness = createGatewayBackedController(createEmptySnapshot('gen-fc09-multibatch'));
    await harness.controller.stageControlledGeneratedQualification(
      'synth-qual-multibatch-160groups-csv-v1',
      'skip',
    );

    const initialPlan = harness.getViewState().batchPlan ?? [];
    expect(initialPlan).toHaveLength(2);
    expect(initialPlan[0]!.actualOperationCount).toBeLessThanOrEqual(
      DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations,
    );
    expect(initialPlan[1]!.actualOperationCount).toBeLessThanOrEqual(
      DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations,
    );
    expect(initialPlan[0]!.actualOperationCount + initialPlan[1]!.actualOperationCount).toBe(320);

    // Batch 1: Build -> Offer Backup -> Ack -> Apply
    await harness.controller.buildProposal();
    const batch1Proposal = harness.getViewState().plannedImport!;
    expect(batch1Proposal).not.toBeNull();
    expect(batch1Proposal.summary.batchIndex).toBe(0);
    expect(batch1Proposal.summary.totalBatches).toBe(2);
    expect(batch1Proposal.summary.totalOperations).toBe(166); // 83 groups * 2 rows
    expect(batch1Proposal.proposal.payload.ops).toHaveLength(166);
    expect(harness.getViewState().batchPlan?.[0]?.status).toBe('previewed');

    await harness.controller.offerPreCommitBackup();
    expect(harness.getViewState().backupProof?.snapshotGeneration).toBe('gen-fc09-multibatch');
    harness.controller.setPreCommitAck(true);
    await harness.controller.approveAndApply();

    // After Batch 1: Rev 1 persisted, staging session stays open for Batch 2, NO pre-approval!
    expect(harness.getSnapshot().libraryRevision).toBe(1);
    expect(harness.getSnapshot().concepts).toHaveLength(83);
    expect(harness.getSnapshot().expressions).toHaveLength(166);
    expect(harness.getViewState().rawStage).not.toBeNull();
    expect(harness.getViewState().plannedImport).toBeNull();
    expect(harness.getViewState().backupProof).toBeNull();
    expect(harness.getViewState().preCommitAckChecked).toBe(false);
    expect(harness.getViewState().committedRowIds).toHaveLength(166);
    expect(harness.getViewState().committedBatchCount).toBe(1);
    expect(harness.getViewState().batchPlan?.[0]?.status).toBe('committed');
    expect(harness.getViewState().batchPlan?.[0]?.appliedRevision).toBe(1);
    expect(harness.getViewState().batchPlan?.[1]?.status).toBe('pending');
    expect(harness.getViewState().activeBatchIndex).toBe(1);

    // Guard: modifying an already-committed row or mapping mid-sequence fails closed
    harness.controller.setRowDecision('row-1', { action: 'skip' });
    expect(harness.getViewState().planningError).toMatch(/already committed/i);
    harness.controller.updateMapping((m) => ({ ...m, textTransform: 'none' }));
    expect(harness.getViewState().planningError).toMatch(/mapping cannot be changed mid-sequence/i);

    // Batch 2: Build against updated Rev 1 -> Offer fresh Rev 1 Backup -> Ack -> Apply
    await harness.controller.buildProposal();
    const batch2Proposal = harness.getViewState().plannedImport!;
    expect(batch2Proposal).not.toBeNull();
    expect(batch2Proposal.summary.batchIndex).toBe(1);
    expect(batch2Proposal.summary.totalBatches).toBe(2);
    expect(batch2Proposal.summary.baseLibraryRevision).toBe(1);
    expect(batch2Proposal.summary.totalOperations).toBe(154); // 77 groups * 2 rows

    // Disjoint row IDs between Batch 1 and Batch 2
    const b1Set = new Set(batch1Proposal.summary.batchRowIds);
    for (const rid of batch2Proposal.summary.batchRowIds) {
      expect(b1Set.has(rid)).toBe(false);
    }

    await harness.controller.offerPreCommitBackup();
    expect(harness.getViewState().backupProof?.snapshotRevision).toBe(1);
    harness.controller.setPreCommitAck(true);
    await harness.controller.approveAndApply();

    // After Batch 2: Rev 2 persisted with all 160 concepts & 320 expressions, session cleared cleanly
    expect(harness.getSnapshot().libraryRevision).toBe(2);
    expect(harness.getSnapshot().concepts).toHaveLength(160);
    expect(harness.getSnapshot().expressions).toHaveLength(320);
    expect(harness.getViewState().rawStage).toBeNull();
    expect(harness.getViewState().commitNotice).toMatch(/final reviewed additive import batch 2 of 2/i);
    expect(harness.downloadedFiles).toHaveLength(2);
  });

  it('partitions 480-row 3-row groups into 3 batches <=250 ops, fails closed on indivisible >250 group, and rejects split-group batchRowIds', async () => {
    const report480 = await stageControlledSyntheticQualificationPreset(
      'synth-qual-multibatch-480ops-csv-v1',
    );
    const snap = createEmptySnapshot('gen-fc09-480');
    const spec: StagingMappingSpec = {
      mappingVersion: STAGING_MAPPING_SCHEMA_VERSION,
      termColumnIndex: 1,
      languageSource: { kind: 'column', columnIndex: 2, missingPolicy: 'error' },
      roleSource: { kind: 'column', columnIndex: 3, missingPolicy: 'unspecified' },
      groupKeyColumnIndex: 0,
      textTransform: 'trim-collapse-spaces',
    };
    const mapped480 = applyStagingMapping(
      report480.stage,
      spec,
      snap.libraryRevision,
      snap.libraryGeneration,
    );
    const review480 = evaluateStagingReview(
      mapped480,
      snap,
      buildSuggestedInitialDecisions(mapped480, snap),
    );
    const batches = planReviewedAdditiveImportBatches(review480);
    expect(batches.length).toBe(3);
    for (const b of batches) {
      expect(b.actualOperationCount).toBeLessThanOrEqual(250);
      expect(b.rowIds.length % 3).toBe(0); // never splits 3-row groups
    }

    // Attempt to build a plan with batchRowIds that splits G001 (only row-1, omitting row-2 & row-3)
    await expect(
      buildAdditiveImportPlan(review480, snap, {
        importFormat: 'csv',
        batchRowIds: ['row-1'],
      }),
    ).rejects.toThrowError(ImportPlanningError);

    // Indivisible single group with 251 rows fails closed
    const oversizedLines = ['grp,term,lang,role'];
    const oversizedDecisions: Record<string, StagedRowUserDecision> = {};
    for (let i = 1; i <= 251; i += 1) {
      oversizedLines.push(`HUGE_GRP,Term_${i},en,alternative`);
      oversizedDecisions[`row-${i}`] =
        i === 1
          ? { action: 'create-new-concept' }
          : { action: 'link-staged-group', groupKey: 'HUGE_GRP' };
    }
    const rawOversized = await parseDelimitedText(oversizedLines.join('\n'), { delimiter: ',' });
    const mappedOversized = applyStagingMapping(
      rawOversized,
      spec,
      snap.libraryRevision,
      snap.libraryGeneration,
    );
    const reviewOversized = evaluateStagingReview(mappedOversized, snap, oversizedDecisions);
    expect(() => planReviewedAdditiveImportBatches(reviewOversized)).toThrowError(
      DelimitedParseError,
    );
  });

  it('rejects equal-revision different-libraryGeneration states across planning, backup proof, and commit authorization', async () => {
    const snapGenA: LibrarySnapshot = {
      ...createEmptySnapshot('gen-alpha'),
      libraryRevision: 2,
    };
    const snapGenB: LibrarySnapshot = {
      ...createEmptySnapshot('gen-beta'),
      libraryRevision: 2, // Same revision number, different generation after reset/restore!
    };

    const raw = await parseDelimitedText('grp,term,lang,role\nG1,CD4+ cell,en,preferred', {
      delimiter: ',',
      rawByteSha256: 'a'.repeat(64),
    });
    const spec: StagingMappingSpec = {
      mappingVersion: STAGING_MAPPING_SCHEMA_VERSION,
      termColumnIndex: 1,
      languageSource: { kind: 'column', columnIndex: 2, missingPolicy: 'error' },
      roleSource: { kind: 'column', columnIndex: 3, missingPolicy: 'unspecified' },
      groupKeyColumnIndex: 0,
      textTransform: 'trim-collapse-spaces',
    };

    const mappedA = applyStagingMapping(raw, spec, snapGenA.libraryRevision, snapGenA.libraryGeneration);
    const reviewA = evaluateStagingReview(mappedA, snapGenA, {
      'row-1': { action: 'create-new-concept' },
    });
    expect(reviewA.canBuildProposal).toBe(true);

    // 1. Stale generation in buildAdditiveImportPlan rejected even though libraryRevision === 2
    await expect(
      buildAdditiveImportPlan(reviewA, snapGenB, { importFormat: 'csv' }),
    ).rejects.toThrowError(/generation/i);

    // 2. Stale generation in evaluateStagingReview fails closed
    const crossGenReview = evaluateStagingReview(mappedA, snapGenB, {
      'row-1': { action: 'create-new-concept' },
    });
    expect(crossGenReview.canBuildProposal).toBe(false);
    expect(crossGenReview.blockingReasons.join(' ')).toMatch(/generation/i);

    // 3. Stale generation in verifyPreCommitCommitAuthorization rejected fail-closed
    const planA = await buildAdditiveImportPlan(reviewA, snapGenA, { importFormat: 'csv' });
    const backupA = await createValidatedPreCommitBackupOffer({
      snapshot: snapGenA,
      proposalDigest: planA.proposal.digest,
      batchId: planA.proposal.payload.batchId,
      reviewIntentDigest: 'b'.repeat(64),
      filenamePrefix: 'test',
    });

    const authCrossGen = verifyPreCommitCommitAuthorization({
      plannedProposal: {
        digest: planA.proposal.digest,
        batchId: planA.proposal.payload.batchId,
        baseLibraryRevision: planA.proposal.payload.baseLibraryRevision,
        libraryGeneration: planA.proposal.payload.libraryGeneration,
      },
      expectedReviewIntentDigest: 'b'.repeat(64),
      actualReviewIntentDigest: 'b'.repeat(64),
      authoritativeSnapshot: snapGenB,
      backupProof: backupA.proof,
      preCommitAckChecked: true,
      freshnessConfirmed: true,
    });
    expect(authCrossGen.ok).toBe(false);
    if (!authCrossGen.ok) {
      expect(authCrossGen.reason).toMatch(/generation/i);
    }
  });

  it('halts Batch 2 on external classification drift while preserving Batch 1 commits, and preserves partial progress on cancel/discard', async () => {
    const harness = createGatewayBackedController(createEmptySnapshot('gen-fc09-drift'));
    await harness.controller.stageControlledGeneratedQualification(
      'synth-qual-multibatch-160groups-csv-v1',
      'skip',
    );

    // Commit Batch 1
    await harness.controller.buildProposal();
    await harness.controller.offerPreCommitBackup();
    harness.controller.setPreCommitAck(true);
    await harness.controller.approveAndApply();
    expect(harness.getSnapshot().libraryRevision).toBe(1);
    expect(harness.getSnapshot().concepts).toHaveLength(83);

    // Simulate external write at Rev 2 introducing an existing concept with exact same text as a Batch 2 row
    const current = harness.getSnapshot();
    const externalSnapshot: LibrarySnapshot = {
      ...current,
      libraryRevision: 2,
      concepts: [
        ...current.concepts,
        conceptFixture('c-external-100', { createdAt: TS, updatedAt: TS }),
      ],
      expressions: [
        ...current.expressions,
        expressionFixture(
          'e-external-100',
          'c-external-100',
          'Synthetic receptor complex 100 (CD4+/ATP)',
          { createdAt: TS, updatedAt: TS },
        ),
      ],
      provenance: [
        ...current.provenance,
        provenanceFixture('p-external-100', 'e-external-100', { createdAt: TS }),
      ],
    };
    harness.setSnapshot(externalSnapshot);

    // Attempt to build Batch 2 -> must detect drift and fail closed!
    await harness.controller.buildProposal();
    expect(harness.getViewState().plannedImport).toBeNull();
    expect(harness.getViewState().multiBatchReReviewRequiredReason).toMatch(
      /Synthetic receptor complex 100/i,
    );
    expect(harness.getViewState().batchPlan?.[0]?.status).toBe('committed');
    expect(harness.getViewState().batchPlan?.[1]?.status).toBe('failed');

    // User explicitly confirms remaining decisions -> Batch 2 can now be previewed
    harness.controller.confirmRemainingMultiBatchDecisions();
    expect(harness.getViewState().multiBatchReReviewRequiredReason).toBeNull();
    await harness.controller.buildProposal();
    expect(harness.getViewState().plannedImport?.summary.batchIndex).toBe(1);

    // User cancels Batch 2 and discards session -> Batch 1 commits remain persisted & disclosed truthfully
    harness.controller.cancelProposal();
    expect(harness.getViewState().batchPlan?.[1]?.status).toBe('cancelled');
    expect(harness.getViewState().batchPlan?.[0]?.status).toBe('committed');
    harness.controller.clearStagingSession();
    expect(harness.getViewState().commitNotice).toMatch(/1 committed batch \(166 operations\)/i);
    expect(harness.getSnapshot().concepts).toHaveLength(84); // 83 from Batch 1 + 1 external
  });
});

describe('FC-B09 §3: Workspace bundle capture authority, tamper rejection, and independent round-trip recovery', () => {
  it('requires complete authoritative Phrasebank identity when present and catches same-revision Lexicon content mutation across capture windows', async () => {
    const lexBase: LibrarySnapshot = {
      ...createEmptySnapshot('gen-bundle-1'),
      libraryRevision: 4,
      concepts: [conceptFixture('c-1', { createdAt: TS, updatedAt: TS })],
      expressions: [expressionFixture('e-1', 'c-1', 'CD4+ T cell', { createdAt: TS, updatedAt: TS })],
      provenance: [provenanceFixture('p-1', 'e-1', { createdAt: TS })],
    };
    const pb = createEmptyPhraseEditorialWorkspace();

    // 1. Missing authoritative Phrasebank workspaceGeneration/snapshotDigest fails closed
    await expect(
      captureConsistentWorkspaceBundle({
        snapshot: async () => lexBase,
        readPhrasebankWorkspace: async () => ({ snapshot: pb }),
      }),
    ).rejects.toThrow(/missing authoritative identity metadata/i);

    // 2. Same-revision same-generation Lexicon content mutation between capture windows is caught
    let lexCalls = 0;
    await expect(
      captureConsistentWorkspaceBundle(
        {
          snapshot: async () => {
            lexCalls += 1;
            if (lexCalls % 2 === 1) return lexBase;
            return {
              ...lexBase,
              expressions: [
                expressionFixture('e-1', 'c-1', 'Mutated same-rev text', {
                  createdAt: TS,
                  updatedAt: TS,
                }),
              ],
            };
          },
          readPhrasebankWorkspace: async () => null,
        },
        { maxAttempts: 1 },
      ),
    ).rejects.toThrow(/STALE_SNAPSHOT/i);

    // 3. Complete authoritative Phrasebank identity succeeds and round-trips independently
    const pbDigest = await digest(pb);
    const captured = await captureConsistentWorkspaceBundle({
      snapshot: async () => lexBase,
      readPhrasebankWorkspace: async () => ({
        workspaceId: 'default',
        workspaceGeneration: 'pb-gen-auth-1',
        workspaceRevision: pb.workspaceRevision,
        snapshotDigest: pbDigest,
        snapshot: pb,
      }),
    });

    expect(captured.phrasebankState).toBe('present');
    expect(captured.bundle.coverage.excludedSessionOnlyData).toEqual([
      'temporary-document-session',
      'ai-review-drafts',
    ]);
    expect(captured.bundle.coverage.excludedOptionalPersistentStores).toEqual([
      'termforge-staging-v1',
      'termforge-review-inbox-v1',
    ]);
    expect(captured.bundle.restorePolicy.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);

    const validated = await parseAndValidateWorkspaceBundle(
      serializeWorkspaceBundleEnvelope(captured.bundle),
    );
    expect(validated.coverage.excludedOptionalPersistentStores).toEqual([
      'termforge-staging-v1',
      'termforge-review-inbox-v1',
    ]);
    const extracted = extractIndependentlyRestorableFiles(validated);
    expect(extracted.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);

    const parsedLex = await parseBackupFileText(extracted.lexiconBackupJson);
    expect(parsedLex.digest).toBe(extracted.lexiconDigest);
    expect(parsedLex.snapshot.expressions[0]?.text).toBe('CD4+ T cell');

    const parsedPb = await parseAndVerifyPhraseEditorialPortableText(extracted.phrasebankBackupJson!);
    expect(parsedPb.digest).toBe(extracted.phrasebankDigest);
  });

  it('accepts legacy v1 bundles omitting excludedOptionalPersistentStores and rejects tampered excludedOptionalPersistentStores even with recomputed digest', async () => {
    const lex = createEmptySnapshot('gen-legacy-v1');
    const pb = createEmptyPhraseEditorialWorkspace();
    const bundle = await createWorkspaceBundleEnvelope({
      lexiconSnapshot: lex,
      phrasebankSnapshot: pb,
      exportedAt: TS,
    });

    // 1. Legacy v1 bundle omitting excludedOptionalPersistentStores preserves exact payload & SHA-256 digest across parse -> serialize -> reparse
    const legacy = JSON.parse(serializeWorkspaceBundleEnvelope(bundle)) as Record<string, unknown>;
    const legacyCoverage = legacy.coverage as Record<string, unknown>;
    delete legacyCoverage.excludedOptionalPersistentStores;
    const { bundleDigest: _oldLegacy, ...unsignedLegacy } = legacy;
    legacy.bundleDigest = await digest(unsignedLegacy);

    const validatedLegacy = await parseAndValidateWorkspaceBundle(JSON.stringify(legacy));
    expect(validatedLegacy.bundleDigest).toBe(legacy.bundleDigest);
    expect(validatedLegacy.coverage.excludedSessionOnlyData).toEqual([
      'temporary-document-session',
      'ai-review-drafts',
    ]);
    expect(validatedLegacy.coverage.excludedOptionalPersistentStores).toBeUndefined();
    expect(
      Object.prototype.hasOwnProperty.call(
        validatedLegacy.coverage,
        'excludedOptionalPersistentStores',
      ),
    ).toBe(false);
    expect(validatedLegacy.restorePolicy.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);

    const reparsedLegacy = await parseAndValidateWorkspaceBundle(
      serializeWorkspaceBundleEnvelope(validatedLegacy),
    );
    expect(reparsedLegacy.bundleDigest).toBe(legacy.bundleDigest);
    expect(reparsedLegacy.coverage.excludedOptionalPersistentStores).toBeUndefined();

    // 2. New v1 bundle preserves exact parse -> serialize -> reparse round-trip and older-reader top-level key & raw-payload digest contract
    const rawNew = serializeWorkspaceBundleEnvelope(bundle);
    const parsedNew = await parseAndValidateWorkspaceBundle(rawNew);
    const reparsedNew = await parseAndValidateWorkspaceBundle(
      serializeWorkspaceBundleEnvelope(parsedNew),
    );
    expect(reparsedNew.bundleDigest).toBe(bundle.bundleDigest);
    expect(reparsedNew.coverage.excludedOptionalPersistentStores).toEqual([
      'termforge-staging-v1',
      'termforge-review-inbox-v1',
    ]);
    const rawObj = JSON.parse(rawNew) as Record<string, unknown>;
    expect(Object.keys(rawObj).sort()).toEqual([
      'bundleDigest',
      'coverage',
      'exportedAt',
      'format',
      'lexiconBackup',
      'phrasebankBackup',
      'restorePolicy',
      'version',
    ]);
    const { bundleDigest: rawDigest, ...rawUnsigned } = rawObj;
    expect(await digest(rawUnsigned)).toBe(rawDigest);

    // 3. Tampered excludedOptionalPersistentStores with recomputed outer digest fails closed
    for (const tamperedValue of [
      ['termforge-staging-v1'],
      ['termforge-review-inbox-v1', 'termforge-staging-v1'],
      ['termforge-staging-v1', 'tampered-store-v1'],
      ['termforge-staging-v1', 'termforge-review-inbox-v1', 'extra-store'],
      null,
      'termforge-staging-v1',
    ]) {
      const tampered = JSON.parse(serializeWorkspaceBundleEnvelope(bundle)) as Record<
        string,
        unknown
      >;
      (tampered.coverage as Record<string, unknown>).excludedOptionalPersistentStores =
        tamperedValue;
      const { bundleDigest: _oldTampered, ...unsignedTampered } = tampered;
      tampered.bundleDigest = await digest(unsignedTampered);
      await expect(
        parseAndValidateWorkspaceBundle(JSON.stringify(tampered)),
      ).rejects.toThrow(/excludedOptionalPersistentStores/i);
    }
  });

  it('rejects nested tamper even with recomputed outer digest, prototype keys, unexpected top keys, and enabled combined cross-store destructive restore', async () => {
    const lex = createEmptySnapshot('gen-tamper');
    const pb = createEmptyPhraseEditorialWorkspace();
    const bundle = await createWorkspaceBundleEnvelope({
      lexiconSnapshot: lex,
      phrasebankSnapshot: pb,
      exportedAt: TS,
    });

    // 1. Nested lexicon tamper WITH recomputed outer digest -> still fails nested verification
    const cloned = JSON.parse(serializeWorkspaceBundleEnvelope(bundle)) as Record<string, unknown>;
    const lexBackup = cloned.lexiconBackup as { snapshot: { libraryRevision: number } };
    lexBackup.snapshot.libraryRevision = 999;
    const { bundleDigest: _old, ...unsignedTampered } = cloned;
    cloned.bundleDigest = await digest(unsignedTampered);
    await expect(parseAndValidateWorkspaceBundle(JSON.stringify(cloned))).rejects.toThrow();

    // 2. combinedCrossStoreDestructiveRestoreEnabled: true -> rejected even with valid outer digest
    const clonedPolicy = JSON.parse(serializeWorkspaceBundleEnvelope(bundle)) as Record<
      string,
      unknown
    >;
    (clonedPolicy.restorePolicy as { combinedCrossStoreDestructiveRestoreEnabled: boolean })
      .combinedCrossStoreDestructiveRestoreEnabled = true;
    const { bundleDigest: _old2, ...unsignedPolicy } = clonedPolicy;
    clonedPolicy.bundleDigest = await digest(unsignedPolicy);
    await expect(parseAndValidateWorkspaceBundle(JSON.stringify(clonedPolicy))).rejects.toThrow(
      /combined cross-store destructive restore/i,
    );

    // 3. Forbidden prototype key rejected
    await expect(
      parseAndValidateWorkspaceBundle('{"__proto__":{"polluted":true}}'),
    ).rejects.toThrow(/forbidden prototype/i);
  });
});
