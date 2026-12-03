import { describe, expect, it, vi } from 'vitest';
import type { ProviderReviewInvokeResponse } from '@/application/ai-providers';
import {
  buildDiscoverAiReviewPacketPlan,
  computeAiReviewCoverageSummary,
  resolveDiscoverAiReviewScope,
  runCompleteLocalRuleReview,
} from '@/application/discover-ai-review';
import { assessReviewGroupsScientificQuality } from '@/application/candidate-quality';
import {
  createInitialAiReviewLedger,
  DiscoverAiPlanExecutionController,
  summarizeAiReviewLedger,
  type AiReviewLiveIdentity,
} from '@/features/extraction/ai-review-controller';
import { captureConsistentWorkspaceBundle } from '@/application/workspace-bundle';
import type { DiscoverAiReviewPacketV1 } from '@/domain/discover-ai-review';
import { createEmptyPhraseEditorialWorkspace } from '@/domain/phrasebank';
import type { PhrasebankWorkspaceRecord } from '@/domain/phrasebank-persistence';
import { createEmptySnapshot, type Occurrence } from '@/domain/schema';
import type { ExtractionRun } from '@/domain/extraction';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';

function createSyntheticRunAndGroups(groupCount: number): {
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
  readonly libraryGeneration: string;
} {
  const segments: string[] = [];
  const occurrences: Occurrence[] = [];
  let cursor = 0;

  for (let i = 0; i < groupCount; i += 1) {
    const surface = `CytokineMarker${i + 1}`;
    const sentence = `Observed elevated ${surface} activity in clinical cohort ${i + 1}. `;
    const surfaceOffset = sentence.indexOf(surface);
    const start = cursor + surfaceOffset;
    const end = start + surface.length;
    segments.push(sentence);
    cursor += sentence.length;

    occurrences.push({
      id: `occ-${i + 1}`,
      start,
      end,
      surface,
      state: 'new-candidate',
      conceptIds: [],
      expressionIds: [],
      resolvedConceptId: null,
    });
  }

  const libraryGeneration = 'gen-fc01';
  const text = segments.join('');
  const run: ExtractionRun = {
    id: 'run-fc01-synthetic',
    algorithmVersion: 'extract-v2',
    libraryGeneration,
    libraryRevision: 1,
    text,
    tokens: [],
    occurrences,
    evidenceBySpan: new Map(),
    packSuggestionsBySpan: new Map(),
  };

  const groups = projectReviewGroups({
    scopeId: run.id,
    occurrences,
  });

  return { run, groups, libraryGeneration };
}

function buildProviderSuccessResponse(
  packet: DiscoverAiReviewPacketV1,
  omitFirstGroup = false,
): Response {
  const recs = packet.candidateGroups
    .slice(omitFirstGroup ? 1 : 0)
    .map((g) => ({
      groupKey: g.groupKey,
      recommendedAction: 'approve-create-concept' as const,
      suggestedSurface: g.displaySurface,
      suggestedRole: 'preferred' as const,
      rationale: 'Grounded scientific candidate.',
    }));

  const payload: ProviderReviewInvokeResponse = {
    ok: true,
    configured: true,
    providerId: 'gemini',
    modelId: 'gemini-2.5-flash',
    rawResponseJson: JSON.stringify({
      schemaVersion: packet.schemaVersion,
      packetDigest: packet.packetDigest,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
      generatedAtIso: '2026-12-03T00:00:00.000Z',
      groupRecommendations: recs,
      missingTerms: [],
      relationProposals: [],
    }),
  };

  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('FC01 — Verified Residual Closure & Safety', () => {
  it('resolves full-run AI review scope independent of table view filters and accounts zero and nonzero session rejections without double counting', async () => {
    const { run, groups, libraryGeneration } = createSyntheticRunAndGroups(433);
    const snapshot = {
      ...createEmptySnapshot(libraryGeneration),
      libraryRevision: run.libraryRevision,
    };

    // Simulate table view filter hiding 383 groups (leaving only 50 visible in table)
    const allEligibleScope = resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      visibleFilteredGroupCount: 50,
      scopeMode: 'all-eligible',
    });

    expect(allEligibleScope.fullRunGroupCount).toBe(433);
    expect(allEligibleScope.visibleFilteredGroupCount).toBe(50);
    expect(allEligibleScope.eligibleGroupsForReview).toHaveLength(433);
    expect(allEligibleScope.excludedBySessionRejectionCount).toBe(0);
    expect(allEligibleScope.outsideSelectedSubsetCount).toBe(0);

    const zeroRejectionSummary = computeAiReviewCoverageSummary({
      totalEligibleGroups: allEligibleScope.eligibleGroupsForReview.length,
      scope: allEligibleScope,
    });
    expect(zeroRejectionSummary.excludedBySessionRejectionCount).toBe(0);
    expect(zeroRejectionSummary.fullRunGroupCount).toBe(433);

    const qualityMap = assessReviewGroupsScientificQuality(
      allEligibleScope.eligibleGroupsForReview,
      run.text,
    );
    const plan = await buildDiscoverAiReviewPacketPlan({
      run,
      groups: allEligibleScope.eligibleGroupsForReview,
      qualityByGroupKey: qualityMap,
      snapshot,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
    });

    expect(plan.totalEligibleGroups).toBe(433);
    expect(plan.packets).toHaveLength(4);
    expect(plan.packets.map((p) => p.groupCount)).toEqual([120, 120, 120, 73]);

    // Explicit selected subset + nonzero session rejections must NOT double-count exclusions
    const rejectedIds = new Set(groups.slice(0, 8).flatMap((g) => g.occurrences.map((o) => o.id)));
    const subsetKeys = new Set(groups.slice(8, 33).map((g) => g.key));
    const subsetScope = resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      visibleFilteredGroupCount: 10,
      scopeMode: 'selected-subset',
      selectedGroupKeys: subsetKeys,
      rejectedOccurrenceIds: rejectedIds,
    });

    expect(subsetScope.fullRunGroupCount).toBe(433);
    expect(subsetScope.excludedBySessionRejectionCount).toBe(8);
    expect(subsetScope.eligibleGroupsForReview).toHaveLength(25);
    expect(subsetScope.outsideSelectedSubsetCount).toBe(433 - 8 - 25);

    const nonzeroRejectionSummary = computeAiReviewCoverageSummary({
      totalEligibleGroups: subsetScope.eligibleGroupsForReview.length,
      scope: subsetScope,
    });
    expect(nonzeroRejectionSummary.excludedBySessionRejectionCount).toBe(8);
    expect(nonzeroRejectionSummary.outsideSelectedSubsetCount).toBe(400);
    expect(nonzeroRejectionSummary.fullRunGroupCount).toBe(433);
  });

  it('evaluates 2,000 candidate groups locally with zero network requests and 100% accounting', async () => {
    const { run, groups, libraryGeneration } = createSyntheticRunAndGroups(2000);
    const snapshot = {
      ...createEmptySnapshot(libraryGeneration),
      libraryRevision: run.libraryRevision,
    };
    const qualityMap = assessReviewGroupsScientificQuality(groups, run.text);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => {
        throw new Error('Unexpected network request during local rule review.');
      });

    try {
      const evaluated = await runCompleteLocalRuleReview({
        run,
        groups,
        qualityByGroupKey: qualityMap,
        snapshot,
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(evaluated.groundedGroups).toHaveLength(2000);
      expect(evaluated.packet.candidateGroups).toHaveLength(2000);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('retries only failed packets without retransmitting completed packets and discards stale deferred responses with zero running packets left', async () => {
    const { run, groups, libraryGeneration } = createSyntheticRunAndGroups(250);
    const snapshot = {
      ...createEmptySnapshot(libraryGeneration),
      libraryRevision: run.libraryRevision,
    };
    const qualityMap = assessReviewGroupsScientificQuality(groups, run.text);

    const plan = await buildDiscoverAiReviewPacketPlan({
      run,
      groups,
      qualityByGroupKey: qualityMap,
      snapshot,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
    });
    expect(plan.packets).toHaveLength(3);

    // 1. Mid-flight failure on packet 2, then retry-failed-only
    const initialSentDigests: string[] = [];
    const controller = new DiscoverAiPlanExecutionController();
    const initialFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        packet: DiscoverAiReviewPacketV1;
      };
      const packet = body.packet;
      initialSentDigests.push(packet.packetDigest);

      if (packet.packetDigest === plan.packets[1]!.packet.packetDigest) {
        const failPayload: ProviderReviewInvokeResponse = {
          ok: false,
          configured: true,
          providerId: 'gemini',
          modelId: 'gemini-2.5-flash',
          errorMessage: 'Upstream timeout on packet 2',
        };
        return new Response(JSON.stringify(failPayload), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        });
      }

      // Omit 1 group on packet 1 to verify explicit omitted accounting
      return buildProviderSuccessResponse(
        packet,
        packet.packetDigest === plan.packets[0]!.packet.packetDigest,
      );
    };

    let latestLedger = createInitialAiReviewLedger(plan);
    const liveIdentity: AiReviewLiveIdentity = {
      run,
      groups,
      snapshot,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
      refinementInstruction: '',
    };

    const firstOutcome = await controller.execute({
      plan,
      initialLedger: latestLedger,
      mode: 'start-or-resume',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      fetchImpl: initialFetch,
      onLedgerUpdate: (next) => {
        latestLedger = next;
      },
      onStatusMessage: () => {},
      onErrorMessage: () => {},
    });

    expect(firstOutcome.status).toBe('partial');
    expect(initialSentDigests).toEqual([
      plan.packets[0]!.packet.packetDigest,
      plan.packets[1]!.packet.packetDigest,
    ]);

    const summaryAfterFail = summarizeAiReviewLedger(latestLedger);
    // Packet 1: 119 reviewed + 1 omitted; Packet 2: 120 failed; Packet 3: 10 pending
    expect(summaryAfterFail.reviewedGroups).toBe(119);
    expect(summaryAfterFail.excludedOrOmittedGroups).toBe(1);
    expect(summaryAfterFail.failedGroups).toBe(120);
    expect(summaryAfterFail.pendingGroups).toBe(10);
    expect(summaryAfterFail.runningGroups).toBe(0);
    expect(
      summaryAfterFail.reviewedGroups +
        summaryAfterFail.excludedOrOmittedGroups +
        summaryAfterFail.failedGroups +
        summaryAfterFail.pendingGroups,
    ).toBe(250);

    // Retry failed packet only -> ONLY packet 2 is sent (completed packet 1 not retransmitted, pending packet 3 untouched)
    const retrySentDigests: string[] = [];
    const retryFetch: typeof fetch = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        packet: DiscoverAiReviewPacketV1;
      };
      retrySentDigests.push(body.packet.packetDigest);
      return buildProviderSuccessResponse(body.packet, false);
    };

    const retryOutcome = await controller.execute({
      plan,
      initialLedger: latestLedger,
      mode: 'retry-failed',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      fetchImpl: retryFetch,
      onLedgerUpdate: (next) => {
        latestLedger = next;
      },
      onStatusMessage: () => {},
      onErrorMessage: () => {},
    });

    expect(retrySentDigests).toEqual([plan.packets[1]!.packet.packetDigest]);
    // Packet 3 (10 groups) is still pending and 1 group was omitted -> status must be partial, not completed
    expect(retryOutcome.status).toBe('partial');
    const summaryAfterRetry = summarizeAiReviewLedger(latestLedger);
    expect(summaryAfterRetry.reviewedGroups).toBe(239);
    expect(summaryAfterRetry.excludedOrOmittedGroups).toBe(1);
    expect(summaryAfterRetry.failedGroups).toBe(0);
    expect(summaryAfterRetry.pendingGroups).toBe(10);
    expect(summaryAfterRetry.runningGroups).toBe(0);
    expect(summaryAfterRetry.isPartial).toBe(true);
    expect(summaryAfterRetry.isComplete).toBe(false);

    // 2. Deferred mocked response: live identity mutates during await -> stale-discarded, no evaluation published, no running packet left
    let currentIdentity: AiReviewLiveIdentity = {
      ...liveIdentity,
      snapshot: { ...snapshot },
    };
    let staleLedger = createInitialAiReviewLedger(plan);
    let resolveDeferredFetch!: (res: Response) => void;
    let observedInFlightPacket: DiscoverAiReviewPacketV1 | null = null;
    const deferredFetch: typeof fetch = (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        packet: DiscoverAiReviewPacketV1;
      };
      observedInFlightPacket = body.packet;
      return new Promise<Response>((resolve) => {
        resolveDeferredFetch = resolve;
      });
    };

    const staleExecPromise = controller.execute({
      plan,
      initialLedger: staleLedger,
      mode: 'start-or-resume',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => currentIdentity,
      userConsented: true,
      fetchImpl: deferredFetch,
      onLedgerUpdate: (next) => {
        staleLedger = next;
      },
    });

    // Wait for MARK_RUNNING and fetch invocation
    await Promise.resolve();
    await Promise.resolve();
    expect(observedInFlightPacket).not.toBeNull();
    expect(staleLedger.plan.packets[0]!.status).toBe('running');

    // Mutate live generation while request is in flight
    currentIdentity = {
      ...currentIdentity,
      snapshot: {
        ...snapshot,
        libraryGeneration: 'gen-fc01-mutated-in-flight',
      },
    };
    resolveDeferredFetch(buildProviderSuccessResponse(observedInFlightPacket!, false));

    const staleOutcome = await staleExecPromise;
    expect(staleOutcome.status).toBe('stale-discarded');
    expect(staleOutcome.summary.runningGroups).toBe(0);
    expect(staleOutcome.summary.reviewedGroups).toBe(0);
    expect(staleOutcome.ledger.mergedEvaluation).toBeNull();
    expect(staleOutcome.ledger.plan.packets.some((p) => p.status === 'running')).toBe(false);
    expect(staleLedger.mergedEvaluation).toBeNull();
    expect(staleLedger.plan.packets.some((p) => p.status === 'running')).toBe(false);
  });

  it('detects Phrasebank generation or digest mutation during workspace bundle capture', async () => {
    const lex = createEmptySnapshot('gen-fc01');
    const pb = createEmptyPhraseEditorialWorkspace();
    let pbReads = 0;

    await expect(
      captureConsistentWorkspaceBundle(
        {
          snapshot: async () => lex,
          readPhrasebankWorkspace: async (): Promise<PhrasebankWorkspaceRecord> => {
            pbReads += 1;
            return {
              schemaVersion: 1,
              workspaceId: 'default',
              workspaceGeneration: pbReads % 2 === 1 ? 'pb-gen-1' : 'pb-gen-2',
              workspaceRevision: pb.workspaceRevision,
              snapshotDigest: `digest-${pbReads}`,
              snapshot: pb,
              updatedAt: '2026-12-03T00:00:00.000Z',
            };
          },
        },
        { maxAttempts: 1 },
      ),
    ).rejects.toThrow(/changed while.*bundle/i);
  });
});
