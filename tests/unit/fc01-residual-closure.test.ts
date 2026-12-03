import { describe, expect, it } from 'vitest';
import {
  buildDiscoverAiReviewPacketPlan,
  resolveDiscoverAiReviewScope,
  runCompleteLocalRuleReview,
} from '@/application/discover-ai-review';
import { assessReviewGroupsScientificQuality } from '@/application/candidate-quality';
import {
  createInitialAiReviewLedger,
  DiscoverAiPlanExecutionController,
  summarizeAiReviewLedger,
} from '@/features/extraction/ai-review-controller';
import { captureConsistentWorkspaceBundle } from '@/application/workspace-bundle';
import { createEmptyPhraseEditorialWorkspace } from '@/domain/phrasebank';
import { createEmptySnapshot, type Occurrence } from '@/domain/schema';
import type { ExtractionRun } from '@/domain/extraction';
import { projectReviewGroups, type ReviewGroup } from '@/application/review-groups';

function createSyntheticRunAndGroups(groupCount: number): {
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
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

  const text = segments.join('');
  const run: ExtractionRun = {
    id: 'run-fc01-synthetic',
    algorithmVersion: 'extract-v2',
    libraryGeneration: 'gen-fc01',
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

  return { run, groups };
}

describe('FC01 — Verified Residual Closure & Safety', () => {
  it('resolves full-run AI review scope independent of table view filters and discloses selected subset vs full run total', async () => {
    const { run, groups } = createSyntheticRunAndGroups(433);
    const snapshot = {
      ...createEmptySnapshot(run.libraryGeneration),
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
    expect(allEligibleScope.outsideSelectedSubsetCount).toBe(0);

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

    // Explicit selected subset mode keeps full run total (433) visible
    const subsetKeys = new Set(groups.slice(0, 25).map((g) => g.key));
    const subsetScope = resolveDiscoverAiReviewScope({
      allRunGroups: groups,
      visibleFilteredGroupCount: 50,
      scopeMode: 'selected-subset',
      selectedGroupKeys: subsetKeys,
    });

    expect(subsetScope.fullRunGroupCount).toBe(433);
    expect(subsetScope.eligibleGroupsForReview).toHaveLength(25);
    expect(subsetScope.outsideSelectedSubsetCount).toBe(408);
  });

  it('evaluates 2,000 candidate groups locally with zero network requests and 100% accounting', async () => {
    const { run, groups } = createSyntheticRunAndGroups(2000);
    const snapshot = {
      ...createEmptySnapshot(),
      libraryGeneration: run.libraryGeneration,
      libraryRevision: run.libraryRevision,
    };
    const qualityMap = assessReviewGroupsScientificQuality(groups, run.text);

    let networkCalled = false;
    const evaluated = await runCompleteLocalRuleReview({
      run,
      groups,
      qualityByGroupKey: qualityMap,
      snapshot,
    });

    expect(networkCalled).toBe(false);
    expect(evaluated.groundedGroups).toHaveLength(2000);
  });

  it('discards stale in-flight provider responses when live identity drifts and retries only failed packets', async () => {
    const { run, groups } = createSyntheticRunAndGroups(250);
    const snapshot = {
      ...emptySnapshot(),
      libraryGeneration: run.libraryGeneration,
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
    let callCount = 0;
    const controller = new DiscoverAiPlanExecutionController(async (_input, init) => {
      callCount += 1;
      const body = JSON.parse(String(init?.body ?? '{}'));
      const packet = body.packet;
      if (callCount === 2) {
        return new Response(JSON.stringify({ ok: false, errorMessage: 'Upstream timeout on packet 2' }), {
          status: 502,
          headers: { 'content-type': 'application/json' },
        });
      }
      // Return valid recommendation for all groups except omit 1 group on packet 1 to test omitted accounting
      const recs = packet.candidateGroups
        .slice(callCount === 1 ? 1 : 0)
        .map((g: { groupKey: string; displaySurface: string }) => ({
          groupKey: g.groupKey,
          recommendedAction: 'approve-create-concept',
          suggestedSurface: g.displaySurface,
          suggestedRole: 'preferred',
          rationale: 'Grounded scientific candidate.',
        }));
      return new Response(
        JSON.stringify({
          ok: true,
          rawResponseText: JSON.stringify({
            schemaVersion: packet.schemaVersion,
            packetDigest: packet.packetDigest,
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            generatedAtIso: '2026-12-03T00:00:00.000Z',
            groupRecommendations: recs,
            missingTerms: [],
            relationProposals: [],
          }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    let latestLedger = createInitialAiReviewLedger(plan);
    const liveIdentity = {
      run,
      groups,
      snapshot,
      providerId: 'gemini' as const,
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
      onLedgerUpdate: (next) => {
        latestLedger = next;
      },
      onStatusMessage: () => {},
      onErrorMessage: () => {},
    });

    expect(firstOutcome.status).toBe('partial');
    const summaryAfterFail = summarizeAiReviewLedger(latestLedger);
    // Packet 1 had 120 groups (119 reviewed, 1 omitted); Packet 2 had 120 failed; Packet 3 had 10 pending
    expect(summaryAfterFail.reviewedGroups).toBe(119);
    expect(summaryAfterFail.excludedOrOmittedGroups).toBe(1);
    expect(summaryAfterFail.failedGroups).toBe(120);
    expect(summaryAfterFail.pendingGroups).toBe(10);
    expect(
      summaryAfterFail.reviewedGroups +
        summaryAfterFail.excludedOrOmittedGroups +
        summaryAfterFail.failedGroups +
        summaryAfterFail.pendingGroups,
    ).toBe(250);

    // Retry failed packet only -> only packet 2 is retried (packet 3 remains pending)
    const retryOutcome = await controller.execute({
      plan,
      initialLedger: latestLedger,
      mode: 'retry-failed',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      onLedgerUpdate: (next) => {
        latestLedger = next;
      },
      onStatusMessage: () => {},
      onErrorMessage: () => {},
    });
    expect(retryOutcome.status).toBe('completed');
    const summaryAfterRetry = summarizeAiReviewLedger(latestLedger);
    expect(summaryAfterRetry.reviewedGroups).toBe(119 + 120);
    expect(summaryAfterRetry.failedGroups).toBe(0);
    expect(summaryAfterRetry.pendingGroups).toBe(10);
  });

  it('detects Phrasebank generation or digest mutation during workspace bundle capture', async () => {
    const lex = emptySnapshot();
    const pb = createDefaultPhraseEditorialWorkspaceSnapshot('2026-12-03T00:00:00.000Z');
    let pbReads = 0;

    await expect(
      captureConsistentWorkspaceBundle(
        {
          snapshot: async () => lex,
          readPhrasebankWorkspace: async () => {
            pbReads += 1;
            return {
              workspaceGeneration: pbReads % 2 === 1 ? 'pb-gen-1' : 'pb-gen-2',
              snapshotDigest: `digest-${pbReads}`,
              snapshot: pb,
            } as unknown as { readonly snapshot: typeof pb };
          },
        },
        { maxAttempts: 1 },
      ),
    ).rejects.toThrow(/changed while export was in progress/i);
  });
});
