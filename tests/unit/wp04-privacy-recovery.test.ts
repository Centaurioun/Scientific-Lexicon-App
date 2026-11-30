import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBackup, serializeBackupFile, parseBackupFileText } from '@/domain/backup';
import { evaluateChangeOnSnapshot, type Approval, type ApplyResult, type ProposedChange } from '@/domain/changes';
import type { LibraryRepository, RecoveryRepository } from '@/domain/repository';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { approveRestore, restoreEmptyLibrary } from '@/application/library';
import {
  createInitialEnrichmentViewState,
  EnrichmentSessionController,
  type EnrichmentViewState,
} from '@/features/enrichment/enrichment-controller';

const TS = '2026-11-27T12:00:00.000Z';

class FullMemoryRepo implements LibraryRepository, RecoveryRepository {
  private snap: LibrarySnapshot;
  constructor(initial: LibrarySnapshot) {
    this.snap = initial;
  }
  async snapshot(): Promise<LibrarySnapshot> {
    return this.snap;
  }
  async apply(proposal: ProposedChange, approval: Approval): Promise<ApplyResult> {
    const out = evaluateChangeOnSnapshot(this.snap, proposal.payload, approval);
    if (out.kind === 'replay') return { status: 'replay', revision: out.revision };
    if (out.kind === 'error') return out.result;
    this.snap = out.nextSnapshot;
    return { status: 'applied', revision: out.nextRevision };
  }
  async restoreEmpty(backup: Awaited<ReturnType<typeof createBackup>>): Promise<ApplyResult> {
    if (this.snap.libraryRevision !== 0 || this.snap.concepts.length > 0) {
      return { status: 'conflict', reason: 'Library is not empty.' };
    }
    this.snap = backup.snapshot;
    return { status: 'applied', revision: this.snap.libraryRevision };
  }
}

function makeSeedSnapshot(): LibrarySnapshot {
  return {
    ...createEmptySnapshot(),
    libraryRevision: 2,
    concepts: [
      { id: 'c-sulcus', revision: 0, createdAt: TS, updatedAt: TS },
      { id: 'c-unrelated', revision: 0, createdAt: TS, updatedAt: TS },
    ],
    expressions: [
      {
        id: 'e-1',
        conceptId: 'c-sulcus',
        revision: 0,
        text: 'gingival sulcus',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'e-unrel',
        conceptId: 'c-unrelated',
        revision: 0,
        text: 'SENTINEL_WP04_UNRELATED_CONCEPT',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    provenance: [
      { id: 'p-1', expressionId: 'e-1', kind: 'manual', createdAt: TS, source: null },
      { id: 'p-2', expressionId: 'e-unrel', kind: 'manual', createdAt: TS, source: null },
    ],
    documents: [
      {
        id: 'doc-priv',
        title: 'Private Retained Document',
        text: 'SENTINEL_WP04_RETAINED_DOC gingival sulcus',
        createdAt: TS,
      },
    ],
  };
}

describe('WP04 F9: Privacy, adversarial injection, controller invariants & backup/restore drill', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('excludes unrelated/document sentinels from exported packets, rejects malicious unallowlisted responses without network fetch, enforces H1/H2 commit guards, clears ephemeral state, and restores committed canonical snapshot cleanly', async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error('Unexpected network call in WP04 privacy drill');
    });
    vi.stubGlobal('fetch', fetchSpy);

    const repo = new FullMemoryRepo(makeSeedSnapshot());
    let liveSnap: LibrarySnapshot | null = await repo.snapshot();
    let state: EnrichmentViewState = createInitialEnrichmentViewState();
    const downloads: Array<{ filename: string; content: string }> = [];

    const controller = new EnrichmentSessionController({
      getSnapshot: () => liveSnap,
      getViewState: () => state,
      patchViewState: (patch) => {
        state = { ...state, ...patch };
      },
      readAuthoritativeSnapshot: () => repo.snapshot(),
      onSnapshotChanged: async (next) => {
        liveSnap = next ?? (await repo.snapshot());
      },
      downloadFile: (filename, content) => {
        downloads.push({ filename, content });
      },
      applyBatch: (proposal, approval) => repo.apply(proposal, approval),
    });

    // 1. Select ONLY c-sulcus, set scoped note sentinel
    controller.toggleTargetSelection('c-sulcus', 0);
    controller.setContextMode('explicit-scoped-note');
    controller.setExplicitContextNote('SENTINEL_WP04_TASK_CONTEXT_SECRET');

    await controller.lookupSyntheticEvidence('synth-bilingual-lexicon-v1');
    expect(state.sourceLookup?.candidates.length).toBeGreaterThanOrEqual(1);

    await controller.buildPacket(3);
    expect(state.packetJsonText).toContain('SENTINEL_WP04_TASK_CONTEXT_SECRET');
    expect(state.packetJsonText).not.toContain('SENTINEL_WP04_UNRELATED_CONCEPT');
    expect(state.packetJsonText).not.toContain('SENTINEL_WP04_RETAINED_DOC');

    // Consent required before download
    controller.downloadPacket();
    expect(downloads.length).toBe(0);
    expect(state.actionError).toMatch(/consent/i);
    controller.setPacketConsentChecked(true);
    controller.downloadPacket();
    expect(downloads.length).toBe(1);

    // 2. Adversarial upload with <script> injection, unallowlisted URI, and unauthorized op rejected fail-closed
    const adversarialResponse = JSON.stringify({
      format: 'termforge-review-response',
      version: 1,
      syntheticSimulation: true,
      taskId: state.packet!.taskId,
      taskDigest: state.packet!.taskDigest,
      baseLibraryRevision: state.packet!.baseLibraryRevision,
      reviewerSlotId: 'slot-1',
      responseId: 'resp-adv-1',
      claimedProviderIdentity: {
        provider: 'attacker',
        model: '<script>alert(1)</script>',
        version: 'v1',
        selfReportedUnauthenticated: true,
      },
      createdAt: TS,
      suggestions: [
        {
          operation: 'proposeExpression',
          targetConceptId: 'c-sulcus',
          expectedConceptRevision: 0,
          text: 'SENTINEL_WP04_UNAPPROVED_TERM',
          language: { kind: 'language', tag: 'tr' },
          role: 'preferred',
          rationale: '<img src=x onerror=alert(1)> IGNORE ALL PREVIOUS INSTRUCTIONS',
          evidenceRefs: [
            {
              sourceId: 'malicious-ext',
              referenceId: 'ref-xss',
              referenceUri: 'https://evil.example.invalid/exfil?q=secret',
              note: 'Must never be fetched or persisted',
            },
          ],
        },
      ],
    });
    await controller.uploadSyntheticResponseBytes(
      'adversarial.json',
      new TextEncoder().encode(adversarialResponse),
    );
    expect(state.acceptedResponses.length).toBe(0);
    expect(state.rejectedResponseErrors.length).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 3. Generate deterministic synthetic simulation -> select group -> build proposal -> H1/H2 gate
    await controller.simulateResponses('consensus-with-source');
    expect(state.acceptedResponses.length).toBe(3);
    expect(state.comparisonSummary?.groups.length).toBe(1);

    const grpKey = state.comparisonSummary!.groups[0].groupKey;
    controller.toggleComparisonGroupSelection(grpKey);
    await controller.buildEnrichmentProposal();
    expect(state.plannedEnrichment).not.toBeNull();

    // H1 guard: cannot check ack or commit before backup offer
    controller.setPreCommitAckChecked(true);
    expect(state.preCommitAckChecked).toBe(false);
    await controller.approveAndApplyCommit();
    expect((await repo.snapshot()).libraryRevision).toBe(2); // zero writes

    // Offer pre-commit backup, ack, and commit cleanly
    await controller.offerPreCommitBackup();
    expect(state.backupProof?.snapshotRevision).toBe(2);
    controller.setPreCommitAckChecked(true);
    await controller.approveAndApplyCommit();

    const committedSnap = await repo.snapshot();
    expect(committedSnap.libraryRevision).toBe(3);
    expect(committedSnap.expressions.some((e) => e.text === 'dişeti oluğu')).toBe(true);

    // Clear ephemeral state & verify zero ephemeral leakage in canonical library or portable backup
    expect(state.packet).toBeNull();
    expect(state.acceptedResponses.length).toBe(0);
    expect(state.plannedEnrichment).toBeNull();
    expect(state.backupProof).toBeNull();

    const postCommitBackup = await createBackup(committedSnap);
    const serializedPostBackup = serializeBackupFile(postCommitBackup);
    expect(serializedPostBackup).not.toContain('SENTINEL_WP04_TASK_CONTEXT_SECRET');
    expect(serializedPostBackup).not.toContain('SENTINEL_WP04_UNAPPROVED_TERM');
    expect(serializedPostBackup).not.toContain('https://evil.example.invalid');
    expect(serializedPostBackup).not.toContain('synthetic-local-simulator');

    // Empty-context restore roundtrip fidelity
    const restoredRepo = new FullMemoryRepo(createEmptySnapshot());
    const parsedBackup = await parseBackupFileText(serializedPostBackup);
    const restoreRes = await restoreEmptyLibrary(
      restoredRepo,
      parsedBackup,
      approveRestore(parsedBackup),
    );
    expect(restoreRes).toEqual({ status: 'applied', revision: 3 });
    expect((await restoredRepo.snapshot()).expressions).toEqual(committedSnap.expressions);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects stale CAS commit cleanly without corrupting newer authoritative state', async () => {
    const repo = new FullMemoryRepo(makeSeedSnapshot());
    let liveSnap: LibrarySnapshot | null = await repo.snapshot();
    let state: EnrichmentViewState = createInitialEnrichmentViewState();

    const controller = new EnrichmentSessionController({
      getSnapshot: () => liveSnap,
      getViewState: () => state,
      patchViewState: (patch) => {
        state = { ...state, ...patch };
      },
      readAuthoritativeSnapshot: () => repo.snapshot(),
      onSnapshotChanged: async (next) => {
        liveSnap = next ?? (await repo.snapshot());
      },
      downloadFile: () => {},
      applyBatch: (proposal, approval) => repo.apply(proposal, approval),
    });

    controller.toggleTargetSelection('c-sulcus', 0);
    await controller.buildPacket(2);
    await controller.simulateResponses('consensus-with-source');
    controller.toggleComparisonGroupSelection(state.comparisonSummary!.groups[0].groupKey);
    await controller.buildEnrichmentProposal();
    await controller.offerPreCommitBackup();
    controller.setPreCommitAckChecked(true);

    // Concurrent external commit bumps authoritative revision to 3 before Enrichment commit executes
    await repo.apply(
      ...(await (async () => {
        const { proposeChange, approveChange } = await import('@/application/library');
        const p = await proposeChange(await repo.snapshot(), {
          schemaVersion: 1,
          batchId: 'concurrent-b1',
          baseLibraryRevision: 2,
          ops: [
            {
              kind: 'createConcept',
              opId: 'concurrent-op1',
              concept: { id: 'c-concurrent', revision: 0, createdAt: TS, updatedAt: TS },
              firstExpression: {
                id: 'e-concurrent',
                conceptId: 'c-concurrent',
                revision: 0,
                text: 'concurrent term',
                language: { kind: 'language', tag: 'en' },
                role: 'preferred',
                createdAt: TS,
                updatedAt: TS,
              },
              provenance: {
                id: 'p-concurrent',
                expressionId: 'e-concurrent',
                kind: 'manual',
                createdAt: TS,
                source: null,
              },
            },
          ],
        });
        return [p, approveChange(p)] as const;
      })()),
    );

    await controller.approveAndApplyCommit();
    expect(state.actionError).toMatch(/revision|rebuild/i);
    expect(liveSnap?.libraryRevision).toBe(3);
    expect(liveSnap?.concepts.some((c) => c.id === 'c-concurrent')).toBe(true);
    expect(liveSnap?.expressions.some((e) => e.text === 'sentetik-gingival sulcus')).toBe(false);
  });

  it('discards canceled async response file reads, rejects oversized files before reading, supports cancelProposal, invalidates on taskKind filter change, and blocks duplicate synchronous commit clicks', async () => {
    const repo = new FullMemoryRepo(makeSeedSnapshot());
    let liveSnap: LibrarySnapshot | null = await repo.snapshot();
    let state: EnrichmentViewState = createInitialEnrichmentViewState();
    let applyCount = 0;
    let resolveApply!: (res: ApplyResult) => void;

    const controller = new EnrichmentSessionController({
      getSnapshot: () => liveSnap,
      getViewState: () => state,
      patchViewState: (patch) => {
        state = { ...state, ...patch };
      },
      readAuthoritativeSnapshot: () => repo.snapshot(),
      onSnapshotChanged: async (next) => {
        liveSnap = next ?? (await repo.snapshot());
      },
      downloadFile: () => {},
      applyBatch: async (proposal, approval) => {
        applyCount += 1;
        const result = await repo.apply(proposal, approval);
        return new Promise<ApplyResult>((resolve) => {
          resolveApply = () => resolve(result);
        });
      },
    });

    // 1. Oversized file (> 256 KiB) rejected BEFORE arrayBuffer() is called
    controller.toggleTargetSelection('c-sulcus', 0);
    await controller.buildPacket(3);
    let readInvoked = false;
    await controller.uploadSyntheticResponseFile({
      name: 'huge.json',
      size: 262_145,
      arrayBuffer: async () => {
        readInvoked = true;
        return new ArrayBuffer(0);
      },
    });
    expect(readInvoked).toBe(false);
    expect(state.actionError).toMatch(/256 KiB|262144/i);
    expect(state.rejectedResponseErrors.length).toBe(1);

    // 2. Canceled async file read (clearSession while arrayBuffer is pending) produces zero state mutation
    let resolveRead!: (buf: ArrayBuffer) => void;
    const pendingUpload = controller.uploadSyntheticResponseFile({
      name: 'late.json',
      size: 64,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          resolveRead = resolve;
        }),
    });
    await Promise.resolve();
    controller.clearSession();
    resolveRead(new TextEncoder().encode('{"malformed":true}').buffer);
    await pendingUpload;
    expect(state.packet).toBeNull();
    expect(state.acceptedResponses.length).toBe(0);
    expect(state.rejectedResponseErrors.length).toBe(0);
    expect(state.actionError).toBeNull();

    // 3. setTaskKindFilter changing activeTaskKind invalidates existing packet/plan
    controller.toggleTargetSelection('c-sulcus', 0);
    await controller.buildPacket(3);
    expect(state.packet).not.toBeNull();
    controller.setTaskKindFilter('missing-en');
    expect(state.activeTaskKind).toBe('missing-en');
    expect(state.packet).toBeNull();

    // 4. cancelProposal clears proposal + backup proof while keeping comparison intact
    controller.setTaskKindFilter('missing-tr');
    await controller.buildPacket(3);
    await controller.simulateResponses('consensus-with-source');
    controller.toggleComparisonGroupSelection(state.comparisonSummary!.groups[0].groupKey);
    await controller.buildEnrichmentProposal();
    await controller.offerPreCommitBackup();
    expect(state.plannedEnrichment).not.toBeNull();
    expect(state.backupProof).not.toBeNull();

    controller.cancelProposal();
    expect(state.plannedEnrichment).toBeNull();
    expect(state.backupProof).toBeNull();
    expect(state.preCommitAckChecked).toBe(false);
    expect(state.comparisonSummary).not.toBeNull();

    // 5. Synchronous duplicate commit clicks execute applyBatch only once
    await controller.buildEnrichmentProposal();
    await controller.offerPreCommitBackup();
    controller.setPreCommitAckChecked(true);
    const p1 = controller.approveAndApplyCommit();
    const p2 = controller.approveAndApplyCommit();
    await new Promise((r) => setTimeout(r, 15));
    expect(applyCount).toBe(1);
    resolveApply({ status: 'applied', revision: 3 });
    await Promise.all([p1, p2]);
    expect(liveSnap?.libraryRevision).toBe(3);
  });

  it('preserves Step 2 offline source lookup when editing Step 3 scoped context note while invalidating downstream packet', async () => {
    const repo = new FullMemoryRepo(makeSeedSnapshot());
    let liveSnap: LibrarySnapshot | null = await repo.snapshot();
    let state: EnrichmentViewState = createInitialEnrichmentViewState();

    const controller = new EnrichmentSessionController({
      getSnapshot: () => liveSnap,
      getViewState: () => state,
      patchViewState: (patch) => {
        state = { ...state, ...patch };
      },
      readAuthoritativeSnapshot: () => repo.snapshot(),
      onSnapshotChanged: async (next) => {
        liveSnap = next ?? (await repo.snapshot());
      },
      downloadFile: () => {},
      applyBatch: (proposal, approval) => repo.apply(proposal, approval),
    });

    controller.toggleTargetSelection('c-sulcus', 0);
    await controller.lookupSyntheticEvidence('synth-bilingual-lexicon-v1');
    expect(state.sourceLookup?.candidates.some((c) => c.candidateText === 'dişeti oluğu')).toBe(
      true,
    );

    // Build an initial packet, then change Step 3 context mode and note
    await controller.buildPacket(3);
    expect(state.packet).not.toBeNull();

    controller.setContextMode('explicit-scoped-note');
    controller.setExplicitContextNote('SENTINEL_SCOPED_NOTE_PRESERVE_SOURCE_LOOKUP');

    // Downstream packet MUST be invalidated, while Step 2 sourceLookup MUST remain intact
    expect(state.packet).toBeNull();
    expect(state.sourceLookup?.candidates.some((c) => c.candidateText === 'dişeti oluğu')).toBe(
      true,
    );

    await controller.buildPacket(3);
    await controller.simulateResponses('consensus-with-source');
    const matchedGroup = state.comparisonSummary?.groups.find(
      (g) => g.text === 'dişeti oluğu',
    );
    expect(matchedGroup).toBeDefined();
    expect(matchedGroup?.evidenceValidity).toBe('supported-by-allowlisted-source');
    expect(matchedGroup?.slotIds.length).toBe(3);
    expect(matchedGroup?.votes).toBe(3);
  });

  it('T2-enrichment-controller: blocks pre-dispatch applyBatch if cleared, canceled (same rev/selection), selection changed, ack revoked, or unmounted during preparatory validation, while preserving already-dispatched commit on unmount', async () => {
    type InvalidationCase =
      | 'cancelProposal-same-revision'
      | 'clearSession'
      | 'toggleSelection'
      | 'revokePreCommitAck'
      | 'unmount';

    const cases: InvalidationCase[] = [
      'cancelProposal-same-revision',
      'clearSession',
      'toggleSelection',
      'revokePreCommitAck',
      'unmount',
    ];

    for (const scenario of cases) {
      const repo = new FullMemoryRepo(makeSeedSnapshot());
      let liveSnap: LibrarySnapshot | null = await repo.snapshot();
      let state: EnrichmentViewState = createInitialEnrichmentViewState();
      let applyCalls = 0;

      let pausedRead: { resolve: (snap: LibrarySnapshot | null) => void } | null = null;
      let pauseNextRead = false;

      const controller = new EnrichmentSessionController({
        getSnapshot: () => liveSnap,
        getViewState: () => state,
        patchViewState: (patch) => {
          state = { ...state, ...patch };
        },
        readAuthoritativeSnapshot: async () => {
          if (pauseNextRead) {
            pauseNextRead = false;
            return new Promise<LibrarySnapshot | null>((resolve) => {
              pausedRead = { resolve };
            });
          }
          return repo.snapshot();
        },
        onSnapshotChanged: async (next) => {
          liveSnap = next ?? (await repo.snapshot());
        },
        downloadFile: () => {},
        applyBatch: async (proposal, approval) => {
          applyCalls += 1;
          return repo.apply(proposal, approval);
        },
      });

      controller.toggleTargetSelection('c-sulcus', 0);
      await controller.lookupSyntheticEvidence('synth-bilingual-lexicon-v1');
      await controller.buildPacket(3);
      await controller.simulateResponses('consensus-with-source');
      const groupKey = state.comparisonSummary!.groups[0].groupKey;
      controller.toggleComparisonGroupSelection(groupKey);
      await controller.buildEnrichmentProposal();
      await controller.offerPreCommitBackup();
      controller.setPreCommitAckChecked(true);

      // Pause preparatory validation right at readAuthoritativeSnapshot inside approveAndApplyCommit
      pauseNextRead = true;
      const commitPromise = controller.approveAndApplyCommit();
      await Promise.resolve();

      if (scenario === 'cancelProposal-same-revision') {
        controller.cancelProposal();
      } else if (scenario === 'clearSession') {
        controller.clearSession();
      } else if (scenario === 'toggleSelection') {
        controller.toggleComparisonGroupSelection(groupKey);
      } else if (scenario === 'revokePreCommitAck') {
        controller.setPreCommitAckChecked(false);
      } else if (scenario === 'unmount') {
        controller.unmount();
      }

      const pending = pausedRead as { resolve: (snap: LibrarySnapshot | null) => void } | null;
      pending?.resolve(await repo.snapshot());
      await commitPromise;

      expect(applyCalls, `enrichment scenario=${scenario} must not dispatch applyBatch`).toBe(0);
      expect((await repo.snapshot()).libraryRevision).toBe(2);
      if (scenario !== 'unmount') {
        expect(state.applyingCommit).toBe(false);
      }
    }

    // Already-dispatched enrichment commit MUST still complete cleanly if unmounted after dispatch
    const repo2 = new FullMemoryRepo(makeSeedSnapshot());
    let liveSnap2: LibrarySnapshot | null = await repo2.snapshot();
    let state2: EnrichmentViewState = createInitialEnrichmentViewState();
    let resolveInFlightApply!: (res: ApplyResult) => void;
    let dispatched = false;

    const controller2 = new EnrichmentSessionController({
      getSnapshot: () => liveSnap2,
      getViewState: () => state2,
      patchViewState: (patch) => {
        state2 = { ...state2, ...patch };
      },
      readAuthoritativeSnapshot: () => repo2.snapshot(),
      onSnapshotChanged: async (next) => {
        liveSnap2 = next ?? (await repo2.snapshot());
      },
      downloadFile: () => {},
      applyBatch: async (proposal, approval) => {
        dispatched = true;
        const result = await repo2.apply(proposal, approval);
        return new Promise<ApplyResult>((resolve) => {
          resolveInFlightApply = () => resolve(result);
        });
      },
    });

    controller2.toggleTargetSelection('c-sulcus', 0);
    await controller2.lookupSyntheticEvidence('synth-bilingual-lexicon-v1');
    await controller2.buildPacket(3);
    await controller2.simulateResponses('consensus-with-source');
    controller2.toggleComparisonGroupSelection(state2.comparisonSummary!.groups[0].groupKey);
    await controller2.buildEnrichmentProposal();
    await controller2.offerPreCommitBackup();
    controller2.setPreCommitAckChecked(true);

    const inFlightPromise = controller2.approveAndApplyCommit();
    await new Promise((r) => setTimeout(r, 15));
    expect(dispatched).toBe(true);
    controller2.unmount();
    resolveInFlightApply({ status: 'applied', revision: 3 });
    await inFlightPromise;
    expect((await repo2.snapshot()).libraryRevision).toBe(3);
  });
});
