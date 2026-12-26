import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  captureConsistentWorkspaceBundle,
  createWorkspaceBundleEnvelope,
  extractIndependentlyRestorableFiles,
  MAX_WORKSPACE_BUNDLE_BYTES,
  parseAndValidateWorkspaceBundle,
  serializeWorkspaceBundleEnvelope,
} from '@/application/workspace-bundle';
import {
  buildDiscoverAiReviewPacketPlan,
  runCompleteLocalRuleReview,
} from '@/application/discover-ai-review';
import { projectReviewGroups } from '@/application/review-groups';
import { assessReviewGroupsScientificQuality } from '@/application/candidate-quality';
import { analyzeText } from '@/application/extraction';
import { WinkNlpEngine } from '@/adapters/nlp/wink-engine';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { createEmptyPhraseEditorialWorkspace } from '@/domain/phrasebank';
import { digest } from '@/domain/changes';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import {
  DiscoverAiPlanExecutionController,
  createInitialAiReviewLedger,
  summarizeAiReviewLedger,
  type AiReviewLiveIdentity,
} from '@/features/extraction/ai-review-controller';
import {
  resetServerTransportStateForTests,
} from '@/server/ai-provider-transport';
import { POST as geminiReviewPost } from '@/app/api/ai-review/gemini/route';
import { POST as geminiEmbedPost } from '@/app/api/embeddings/gemini/route';
import { GET as statusGet } from '@/app/api/ai-review/status/route';
import { NextRequest } from 'next/server';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';

const TS = '2026-12-03T12:00:00.000Z';

function makeSnapshot(rev = 1, gen = 'gen-a'): LibrarySnapshot {
  return {
    ...createEmptySnapshot(gen),
    libraryRevision: rev,
    concepts: [conceptFixture('c1', { createdAt: TS, updatedAt: TS })],
    expressions: [expressionFixture('e1', 'c1', 'TNF-α', { createdAt: TS, updatedAt: TS })],
  };
}

describe('R1 (H01): Workspace bundle consistency, error handling, validation, and safe extraction', () => {
  it('captures valid bundle when Phrasebank is absent, rejects on Phrasebank read error, and aborts on stale concurrent snapshot change', async () => {
    const snap = makeSnapshot(2, 'gen-lex-1');

    // 1. Absent Phrasebank -> valid bundle
    const absentRes = await captureConsistentWorkspaceBundle({
      snapshot: async () => snap,
      readPhrasebankWorkspace: async () => null,
    });
    expect(absentRes.phrasebankState).toBe('absent');
    expect(absentRes.bundle.coverage.phrasebankIncluded).toBe(false);
    expect(absentRes.bundle.coverage.phrasebankDigest).toBeNull();
    expect(absentRes.bundle.restorePolicy.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);

    // 2. Phrasebank read throws -> aborts cleanly (never swallows error to null!)
    await expect(
      captureConsistentWorkspaceBundle({
        snapshot: async () => snap,
        readPhrasebankWorkspace: async () => {
          throw new Error('IndexedDB transaction aborted');
        },
      }),
    ).rejects.toThrow(/failed to read local Phrasebank store/i);

    // 3. Stale concurrent Lexicon change across reads -> aborts with STALE_SNAPSHOT
    let calls = 0;
    await expect(
      captureConsistentWorkspaceBundle(
        {
          snapshot: async () => {
            calls += 1;
            return makeSnapshot(calls, 'gen-lex-1');
          },
          readPhrasebankWorkspace: async () => null,
        },
        { maxAttempts: 2 },
      ),
    ).rejects.toThrow(/STALE_SNAPSHOT/i);
  });

  it('validates outer and nested digests, rejects tampered/oversized/malformed bundles, and extracts independently restorable files', async () => {
    const lex = makeSnapshot(3, 'gen-lex-3');
    const pb = createEmptyPhraseEditorialWorkspace();
    const bundle = await createWorkspaceBundleEnvelope({
      lexiconSnapshot: lex,
      phrasebankSnapshot: pb,
      exportedAt: TS,
    });
    const raw = serializeWorkspaceBundleEnvelope(bundle);

    // Valid roundtrip
    const validated = await parseAndValidateWorkspaceBundle(raw);
    expect(validated.bundleDigest).toBe(bundle.bundleDigest);
    expect(validated.coverage.phrasebankIncluded).toBe(true);
    expect(validated.coverage.excludedSessionOnlyData).toEqual([
      'temporary-document-session',
      'ai-review-drafts',
    ]);
    expect(validated.coverage.excludedOptionalPersistentStores).toEqual([
      'termforge-staging-v1',
      'termforge-review-inbox-v1',
    ]);
    expect(validated.restorePolicy.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);

    // Legacy v1 bundle omitting excludedOptionalPersistentStores remains valid with original SHA-256 digest across parse -> serialize -> reparse
    const legacy = JSON.parse(raw) as Record<string, unknown>;
    delete (legacy.coverage as Record<string, unknown>).excludedOptionalPersistentStores;
    const { bundleDigest: _legacyDigest, ...legacyUnsigned } = legacy;
    legacy.bundleDigest = await digest(legacyUnsigned);
    const validatedLegacy = await parseAndValidateWorkspaceBundle(JSON.stringify(legacy));
    expect(validatedLegacy.bundleDigest).toBe(legacy.bundleDigest);
    expect(validatedLegacy.coverage.excludedOptionalPersistentStores).toBeUndefined();
    const reparsedLegacy = await parseAndValidateWorkspaceBundle(
      serializeWorkspaceBundleEnvelope(validatedLegacy),
    );
    expect(reparsedLegacy.bundleDigest).toBe(legacy.bundleDigest);
    expect(reparsedLegacy.coverage.excludedOptionalPersistentStores).toBeUndefined();

    // Tampered excludedOptionalPersistentStores fails closed even when outer digest is recomputed
    const tamperedStores = JSON.parse(raw) as Record<string, unknown>;
    (tamperedStores.coverage as Record<string, unknown>).excludedOptionalPersistentStores = [
      'termforge-staging-v1',
      'tampered-inbox',
    ];
    const { bundleDigest: _storesDigest, ...tamperedStoresUnsigned } = tamperedStores;
    tamperedStores.bundleDigest = await digest(tamperedStoresUnsigned);
    await expect(
      parseAndValidateWorkspaceBundle(JSON.stringify(tamperedStores)),
    ).rejects.toThrow(/excludedOptionalPersistentStores/i);

    // Enabling combinedCrossStoreDestructiveRestoreEnabled fails closed even with recomputed digest
    const tamperedPolicy = JSON.parse(raw) as Record<string, unknown>;
    (
      tamperedPolicy.restorePolicy as { combinedCrossStoreDestructiveRestoreEnabled: boolean }
    ).combinedCrossStoreDestructiveRestoreEnabled = true;
    const { bundleDigest: _policyDigest, ...tamperedPolicyUnsigned } = tamperedPolicy;
    tamperedPolicy.bundleDigest = await digest(tamperedPolicyUnsigned);
    await expect(
      parseAndValidateWorkspaceBundle(JSON.stringify(tamperedPolicy)),
    ).rejects.toThrow(/combined cross-store destructive restore/i);

    // Safe independent file extraction (no combined cross-store destructive restore)
    const extracted = extractIndependentlyRestorableFiles(validated);
    expect(extracted.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);
    expect(extracted.lexiconDigest).toBe(bundle.lexiconBackup.digest);
    expect(extracted.phrasebankDigest).toBe(bundle.phrasebankBackup?.digest);
    expect(extracted.phrasebankBackupJson).not.toBeNull();

    // Tampered envelope digest
    const tamperedOuter = JSON.parse(raw);
    tamperedOuter.exportedAt = '2026-12-04T00:00:00.000Z';
    await expect(parseAndValidateWorkspaceBundle(JSON.stringify(tamperedOuter))).rejects.toThrow(
      /digest mismatch/i,
    );

    // Tampered nested lexicon payload with recomputed outer digest fails nested validation
    const tamperedNested = JSON.parse(raw);
    tamperedNested.lexiconBackup.snapshot.libraryRevision = 999;
    await expect(parseAndValidateWorkspaceBundle(JSON.stringify(tamperedNested))).rejects.toThrow();

    // Oversized bundle rejected before JSON.parse
    const huge = ' '.repeat(MAX_WORKSPACE_BUNDLE_BYTES + 16);
    await expect(parseAndValidateWorkspaceBundle(huge)).rejects.toThrow(/exceeds maximum allowed size/i);

    // Prototype pollution rejected
    await expect(
      parseAndValidateWorkspaceBundle('{"__proto__":{"polluted":true}}'),
    ).rejects.toThrow(/forbidden prototype/i);
  });
});

describe('R1 (H02/H13): Shared server transport boundary across Gemini review, embeddings, and status routes', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetServerTransportStateForTests();
    process.env = { ...originalEnv };
    delete process.env.TERMFORGE_EXTERNAL_AI_ENABLED;
    delete process.env.TERMFORGE_AI_ACCESS_TOKEN;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_REVIEW_MODEL;
    delete process.env.GEMINI_EMBEDDING_MODEL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  async function buildValidPacket() {
    const snap = makeSnapshot(1, 'gen-t');
    const run = await analyzeText(
      'Periodontal ligament stem cells express TNF-α and CD4+ markers.',
      snap,
      new WinkNlpEngine(),
      new RevisionCachedRegisteredMatcher(),
    );
    const groups = projectReviewGroups({ scopeId: run.id, occurrences: run.occurrences });
    const quality = assessReviewGroupsScientificQuality(groups, run.text);
    const plan = await buildDiscoverAiReviewPacketPlan({
      run,
      groups,
      qualityByGroupKey: quality,
      snapshot: snap,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
    });
    return plan.packets[0]!.packet;
  }

  it('fails closed when caller authorization gate is unconfigured and distinguishes configured vs blocked-auth-unconfigured in status', async () => {
    process.env.GEMINI_API_KEY = 'synthetic-test-key';
    const statusRes = await statusGet();
    const statusBody = await statusRes.json();
    expect(statusBody.providers.gemini.configured).toBe(true);
    expect(statusBody.providers.gemini.authorizedEndpointEnabled).toBe(false);
    expect(statusBody.providers.gemini.reachabilityStatus).toBe('blocked-auth-unconfigured');

    const packet = await buildValidPacket();
    const req = new NextRequest('http://localhost:3000/api/ai-review/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ packet, userConsented: true }),
    });
    const res = await geminiReviewPost(req);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.errorCode).toBe('EXTERNAL_AI_AUTH_UNCONFIGURED');
  });

  it('rejects unauthorized caller, missing consent, invalid model/default, tampered digest, oversized streaming body, and HTML gateway responses', async () => {
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = 'synthetic-caller-token-123456';
    process.env.GEMINI_API_KEY = 'synthetic-gemini-key';

    const packet = await buildValidPacket();

    // 1. Unauthorized caller (consent alone is NOT auth)
    const unauthRes = await geminiReviewPost(
      new NextRequest('http://localhost:3000/api/ai-review/gemini', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ packet, userConsented: true }),
      }),
    );
    expect(unauthRes.status).toBe(401);
    expect((await unauthRes.json()).errorCode).toBe('UNAUTHORIZED_CALLER');

    const authHeaders = {
      'Content-Type': 'application/json',
      'x-termforge-ai-token': 'synthetic-caller-token-123456',
    };

    // 2. Missing consent
    const noConsentRes = await geminiReviewPost(
      new NextRequest('http://localhost:3000/api/ai-review/gemini', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ packet, userConsented: false }),
      }),
    );
    expect(noConsentRes.status).toBe(400);
    expect((await noConsentRes.json()).errorCode).toBe('CONSENT_REQUIRED');

    // 3. Invalid requested model rejected (no silent fallback)
    const badModelRes = await geminiReviewPost(
      new NextRequest('http://localhost:3000/api/ai-review/gemini', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ packet, userConsented: true, modelId: 'evil-model-999' }),
      }),
    );
    expect(badModelRes.status).toBe(400);
    expect((await badModelRes.json()).errorCode).toBe('INVALID_MODEL');

    // 4. Invalid configured default model rejected
    process.env.GEMINI_REVIEW_MODEL = 'not-allowlisted-default';
    const badDefaultRes = await geminiReviewPost(
      new NextRequest('http://localhost:3000/api/ai-review/gemini', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ packet, userConsented: true }),
      }),
    );
    expect(badDefaultRes.status).toBe(500);
    expect((await badDefaultRes.json()).errorCode).toBe('INVALID_CONFIGURED_MODEL');
    delete process.env.GEMINI_REVIEW_MODEL;

    // 5. Tampered packet digest rejected on server
    const tamperedPacket = { ...packet, packetDigest: 'f'.repeat(64) };
    const badDigestRes = await geminiReviewPost(
      new NextRequest('http://localhost:3000/api/ai-review/gemini', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ packet: tamperedPacket, userConsented: true }),
      }),
    );
    expect(badDigestRes.status).toBe(400);
    expect((await badDigestRes.json()).errorCode).toBe('PACKET_DIGEST_MISMATCH');

    // 6. Oversized embedding body rejected before JSON parse
    const hugeEmbedRes = await geminiEmbedPost(
      new NextRequest('http://localhost:3000/api/embeddings/gemini', {
        method: 'POST',
        headers: authHeaders,
        body: 'x'.repeat(140 * 1024),
      }),
    );
    expect(hugeEmbedRes.status).toBe(413);
    expect((await hugeEmbedRes.json()).errorCode).toBe('PAYLOAD_TOO_LARGE');

    // 7. Mocked HTML 200 / 401 / 502 upstream gateway intercept classified cleanly without raw HTML leak
    for (const status of [200, 401, 502]) {
      globalThis.fetch = vi.fn(async () =>
        new Response('<!DOCTYPE html><html><body>Proxy Login Secret</body></html>', {
          status,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ) as typeof fetch;

      const htmlRes = await geminiReviewPost(
        new NextRequest('http://localhost:3000/api/ai-review/gemini', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ packet, userConsented: true }),
        }),
      );
      expect(htmlRes.status).toBe(502);
      const body = await htmlRes.json();
      expect(body.errorCode).toBe('UPSTREAM_HTML_INTERCEPTED');
      expect(body.errorBoundary).toBe('upstream-gateway-or-proxy');
      expect(body.errorMessage).not.toContain('Proxy Login Secret');
    }

    // 8. Valid mocked Gemini JSON response succeeds and records reachability
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      summaryNote: 'Synthetic ok',
                      groupRecommendations: [],
                      missingTerms: [],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ) as typeof fetch;

    const okRes = await geminiReviewPost(
      new NextRequest('http://localhost:3000/api/ai-review/gemini', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ packet, userConsented: true }),
      }),
    );
    expect(okRes.status).toBe(200);
    const okBody = await okRes.json();
    expect(okBody.ok).toBe(true);
    expect(okBody.reachabilityStatus).toBe('reachable');
  });
});

describe('R1 (H03): DiscoverAiPlanExecutionController concurrency, cancellation, retry, and 433-group partial ledger', () => {
  it('aborts mid-request on cancel, discards late resolution, never leaves running on fetch reject, skips completed packets on resume, and handles 433 groups + generation switch', async () => {
    // Build a 433-group synthetic document (4 packets of <= 120 groups)
    const snap = makeSnapshot(1, 'gen-1');
    const text433 = Array.from({ length: 433 }, (_, i) => `BIO${i + 100}+.`).join(' ');
    const run = await analyzeText(
      text433,
      snap,
      new WinkNlpEngine(),
      new RevisionCachedRegisteredMatcher(),
    );
    const groups = projectReviewGroups({ scopeId: run.id, occurrences: run.occurrences });
    expect(groups.length).toBe(433);
    const quality = assessReviewGroupsScientificQuality(groups, run.text);
    const plan = await buildDiscoverAiReviewPacketPlan({
      run,
      groups,
      qualityByGroupKey: quality,
      snapshot: snap,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
    });
    expect(plan.packets.length).toBeGreaterThanOrEqual(4);

    let liveIdentity: AiReviewLiveIdentity = {
      run,
      groups,
      snapshot: snap,
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
      refinementInstruction: '',
    };

    const controller = new DiscoverAiPlanExecutionController();
    const publishedSnapshots: ReturnType<typeof summarizeAiReviewLedger>[] = [];

    // 1. Packet 0 succeeds, Packet 1 rejects -> packet 1 marked failed (never left running!), completed packet 0 preserved
    let callCount = 0;
    const fetchPartial = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      callCount += 1;
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      const pkt = parsedBody.packet;
      if (callCount === 1) {
        const localEval = await runCompleteLocalRuleReview({
          run,
          groups: groups.filter((g) => pkt.candidateGroups.some((cg: { groupKey: string }) => cg.groupKey === g.key)),
          qualityByGroupKey: quality,
          snapshot: snap,
        });
        return new Response(
          JSON.stringify({
            ok: true,
            configured: true,
            providerId: 'gemini',
            modelId: 'gemini-2.5-flash',
            rawResponseJson: JSON.stringify({
              ...localEval.response,
              packetDigest: pkt.packetDigest,
              providerId: 'gemini',
              modelId: 'gemini-2.5-flash',
            }),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error('Synthetic network drop');
    }) as unknown as typeof fetch;

    const partialOutcome = await controller.execute({
      plan,
      mode: 'start-or-resume',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      fetchImpl: fetchPartial,
      onLedgerUpdate: (_ledger, summary) => publishedSnapshots.push(summary),
    });

    expect(partialOutcome.status).toBe('partial');
    expect(partialOutcome.summary.runningGroups).toBe(0);
    expect(partialOutcome.summary.reviewedGroups).toBe(plan.packets[0]!.groupCount);
    expect(partialOutcome.summary.unknownGroups).toBe(plan.packets[1]!.groupCount);
    expect(
      partialOutcome.summary.reviewedGroups +
        partialOutcome.summary.failedGroups +
        partialOutcome.summary.unknownGroups +
        partialOutcome.summary.pendingGroups +
        partialOutcome.summary.runningGroups +
        partialOutcome.summary.cancelledGroups +
        partialOutcome.summary.excludedOrOmittedGroups,
    ).toBe(433);

    // 2. Retry unknown with explicit consent -> does NOT retransmit completed packet 0, cancels mid-flight on packet 1 via AbortSignal
    let resolveDeferred!: (res: Response) => void;
    let observedAbort = false;
    const retryCalls: number[] = [];
    const fetchDeferred = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      const parsedBody = JSON.parse(String(init?.body ?? '{}'));
      retryCalls.push(parsedBody.packet.candidateGroups.length);
      return new Promise<Response>((resolve, reject) => {
        resolveDeferred = resolve;
        init?.signal?.addEventListener('abort', () => {
          observedAbort = true;
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    }) as unknown as typeof fetch;

    const retryPromise = controller.execute({
      plan: partialOutcome.ledger.plan,
      initialLedger: partialOutcome.ledger,
      mode: 'retry-unknown-consented',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      explicitUnknownRetryConsented: true,
      fetchImpl: fetchDeferred,
      onLedgerUpdate: () => {},
    });

    // Wait a tick for fetch to start, then cancel immediately
    await Promise.resolve();
    controller.invalidateAndAbort();
    const cancelOutcome = await retryPromise;
    expect(observedAbort).toBe(true);
    expect(cancelOutcome.status).toBe('cancelled');
    expect(retryCalls).toHaveLength(1); // Only packet 1 was retried, NOT completed packet 0!
    // Late resolution after cancel has no effect
    resolveDeferred(new Response('{}', { status: 200 }));

    // 3. Same count/rev but DIFFERENT libraryGeneration -> stale-discarded without publishing
    liveIdentity = {
      ...liveIdentity,
      snapshot: makeSnapshot(1, 'gen-2-different'),
    };
    let publishedAfterGenSwitch = 0;
    const staleOutcome = await controller.execute({
      plan: createInitialAiReviewLedger(plan).plan,
      mode: 'start-or-resume',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      fetchImpl: fetchPartial,
      onLedgerUpdate: () => {
        publishedAfterGenSwitch += 1;
      },
    });
    expect(staleOutcome.status).toBe('stale-discarded');
    expect(publishedAfterGenSwitch).toBe(0);
  });
});
