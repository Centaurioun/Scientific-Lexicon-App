import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as aiStatusGet } from '@/app/api/ai-review/status/route';
import { POST as chatgptReviewPost } from '@/app/api/ai-review/chatgpt/route';
import { POST as geminiEmbedPost } from '@/app/api/embeddings/gemini/route';
import { POST as studioAdvisoryPost } from '@/app/api/writing-qa/advisory/route';
import { buildDiscoverAiReviewPacketPlan } from '@/application/discover-ai-review';
import type { ReviewGroup } from '@/application/review-groups';
import { digest } from '@/domain/changes';
import type { ExtractionRun } from '@/domain/extraction';
import type { LibrarySnapshot } from '@/domain/schema';
import {
  computeStudioAdvisoryPayloadDigest,
  evaluateAndGroundStudioAdvisoryItems,
  extractBoundedPassageWindow,
  STUDIO_ADVISORY_DIGEST_VERSION,
  type StudioAdvisoryCanonicalPayload,
} from '@/domain/writing-qa-advisory';
import {
  applyProviderStatusSuccess,
  buildCallerAuthHeaders,
  clearAiSessionCredentials,
  createInitialAiSessionState,
  describeProviderConnectionBadge,
  setAiSessionCallerToken,
} from '@/features/ai-session/ai-session-store';
import {
  createInitialAiReviewLedger,
  DiscoverAiPlanExecutionController,
} from '@/features/extraction/ai-review-controller';
import {
  StudioAdvisoryExecutionController,
  type StudioAdvisoryLiveIdentity,
} from '@/features/writing-qa/studio-advisory-controller';
import {
  resolveApprovedProviderEndpoint,
  resolveConfiguredProviderDefaultModel,
  resolveStrictProviderModel,
  resolveProviderCredentialForExecution,
  resetServerTransportStateForTests,
} from '@/server/ai-provider-transport';

const SAMPLE_CALLER_TOKEN = 'tf-fc03-caller-token-9876543210';

function makeSyntheticPayload(
  overrides: Partial<StudioAdvisoryCanonicalPayload> = {},
): StudioAdvisoryCanonicalPayload {
  return {
    provider: 'gemini',
    modelId: 'gemini-2.5-flash',
    mode: 'single-document',
    sourceLanguage: 'en',
    declaredSection: 'methods',
    passageText:
      'We measured proteasomal degradation pathway velocity and cytosolic chaperone turnover in synthetic samples.',
    focusedSpan: {
      start: 12,
      end: 43,
      surface: 'proteasomal degradation pathway',
    },
    scopedConcepts: [
      {
        conceptId: 'c_prot',
        preferredLabel: 'proteasomal degradation pathway',
        expressions: ['proteasomal degradation pathway'],
        protectedByAssertion: true,
      },
      {
        conceptId: 'c_chap',
        preferredLabel: 'cytosolic chaperone',
        expressions: ['cytosolic chaperone'],
        protectedByAssertion: false,
      },
    ],
    ...overrides,
  };
}

function makeLiveIdentity(
  payload: StudioAdvisoryCanonicalPayload,
  payloadDigest: string,
  overrides: Partial<StudioAdvisoryLiveIdentity> = {},
): StudioAdvisoryLiveIdentity {
  const sessionEpoch = overrides.sessionEpoch ?? 1;
  return {
    contextKey: `${payloadDigest}|${payload.provider}|${payload.modelId}|${sessionEpoch}`,
    payloadDigest,
    provider: payload.provider,
    modelId: payload.modelId,
    sessionEpoch,
    runDigest: 'run-digest-1',
    libraryGeneration: 'gen-1',
    libraryRevision: 3,
    policyIdentity: 'profile-1:1:dig',
    documentEpoch: 1,
    segmentId: null,
    findingKey: 'finding-1',
    ...overrides,
  };
}

function hasUnpairedSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe('FC03 (FC-B02): Common Guarded Generative AI & Academic Studio Integration', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetServerTransportStateForTests();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    resetServerTransportStateForTests();
  });

  it('maintains RAM-only AI session credentials, bumps sessionEpoch on edit/clear, and reports honest provider badges', () => {
    let state = createInitialAiSessionState();
    expect(state.sessionEpoch).toBe(0);
    expect(buildCallerAuthHeaders(state.callerAccessToken)).toBeUndefined();

    state = setAiSessionCallerToken(state, SAMPLE_CALLER_TOKEN);
    expect(state.sessionEpoch).toBe(1);
    expect(buildCallerAuthHeaders(state.callerAccessToken)).toEqual({
      'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
    });

    state = clearAiSessionCredentials(state);
    expect(state.sessionEpoch).toBe(2);
    expect(state.callerAccessToken).toBe('');
    expect(buildCallerAuthHeaders(state.callerAccessToken)).toBeUndefined();

    const withStatus = {
      ...state,
      providerStatus: {
        providers: {
          'manual-packet': {
            providerId: 'manual-packet' as const,
            displayName: 'Local',
            configured: true,
            authorizedEndpointEnabled: true,
            reachabilityStatus: 'local-offline' as const,
            lastSuccessfulRequestIso: null,
            authMechanism: 'Local',
            defaultModelId: 'local-scientific-prioritizer-v1',
            allowedModels: ['local-scientific-prioritizer-v1'],
            setupRequirementNote: 'Local',
            fallbackModeLabel: 'Local',
            costOrBillingDisclosure: 'Free',
          },
          gemini: {
            providerId: 'gemini' as const,
            displayName: 'Gemini',
            configured: true,
            hasServerCredential: true,
            authorizedEndpointEnabled: true,
            reachabilityStatus: 'unverified' as const,
            lastSuccessfulRequestIso: null,
            authMechanism: 'Key',
            defaultModelId: 'gemini-2.5-flash',
            allowedModels: ['gemini-2.5-flash'],
            setupRequirementNote: 'Gemini',
            fallbackModeLabel: 'Manual',
            costOrBillingDisclosure: 'Quota',
          },
          'chatgpt-siwc': {
            providerId: 'chatgpt-siwc' as const,
            displayName: 'OpenAI',
            configured: false,
            authorizedEndpointEnabled: false,
            reachabilityStatus: 'auth-or-config-missing' as const,
            lastSuccessfulRequestIso: null,
            authMechanism: 'Key',
            defaultModelId: 'gpt-4o-mini',
            allowedModels: ['gpt-4o-mini'],
            setupRequirementNote: 'Missing',
            fallbackModeLabel: 'Manual',
            costOrBillingDisclosure: 'Quota',
          },
          claude: {
            providerId: 'claude' as const,
            displayName: 'Claude',
            configured: false,
            authorizedEndpointEnabled: false,
            reachabilityStatus: 'auth-or-config-missing' as const,
            lastSuccessfulRequestIso: null,
            authMechanism: 'Key',
            defaultModelId: 'claude-3-5-sonnet-latest',
            allowedModels: ['claude-3-5-sonnet-latest'],
            setupRequirementNote: 'Missing',
            fallbackModeLabel: 'Manual',
            costOrBillingDisclosure: 'Quota',
          },
        },
        embeddings: {
          configured: false,
          disabledByPolicy: true,
          authorizedEndpointEnabled: false,
          reachabilityStatus: 'auth-or-config-missing' as const,
          lastSuccessfulRequestIso: null,
          modelId: 'gemini-embedding-2-preview',
          allowedModels: ['gemini-embedding-2-preview'],
          setupRequirementNote: 'Disabled',
        },
      },
    };
    const updated = applyProviderStatusSuccess(
      withStatus,
      'gemini',
      '2026-12-03T10:00:00.000Z',
    );
    expect(updated.providerStatus?.providers.gemini.reachabilityStatus).toBe('reachable');
    expect(updated.providerStatus?.providers.gemini.lastSuccessfulRequestIso).toBe(
      '2026-12-03T10:00:00.000Z',
    );
  });

  it('preserves UTF-16 surrogate pair boundaries and binds SHA-256 digest to canonical outbound excerpt fields', async () => {
    const emojiBlock = '🧬'.repeat(650); // 1300 UTF-16 code units
    const target = 'proteasomal degradation';
    const fullText = `${emojiBlock} ${target} ${emojiBlock}`;
    const spanStart = emojiBlock.length + 1;
    const spanEnd = spanStart + target.length;

    const centered = extractBoundedPassageWindow(fullText, {
      start: spanStart,
      end: spanEnd,
      surface: target,
    });
    expect(hasUnpairedSurrogate(centered.passageText)).toBe(false);
    expect(centered.focusedSpan?.surface).toBe(target);

    const noSpan = extractBoundedPassageWindow(`${'🧬'.repeat(599)}a${'🧬'.repeat(10)}`, null);
    expect(hasUnpairedSurrogate(noSpan.passageText)).toBe(false);

    const payloadA = makeSyntheticPayload({
      mode: 'bilingual-pair',
      targetLanguage: 'tr',
      targetPassageText: 'Sentetik orneklerde proteazomal bozunma yolu hizi olculdu.',
    });
    const payloadB = makeSyntheticPayload({
      mode: 'bilingual-pair',
      targetLanguage: 'tr',
      targetPassageText: 'Sentetik orneklerde farkli bir hedef metin kullanildi.',
    });

    const digestA = await computeStudioAdvisoryPayloadDigest(payloadA);
    const digestB = await computeStudioAdvisoryPayloadDigest(payloadB);
    expect(digestA).toMatch(/^[a-f0-9]{64}$/);
    expect(digestB).not.toBe(digestA);
  });

  it('reports the same API models that the transport will use, without silently replacing explicit choices', async () => {
    delete process.env.GEMINI_REVIEW_MODEL;
    delete process.env.OPENAI_REVIEW_MODEL;
    delete process.env.ANTHROPIC_REVIEW_MODEL;
    const defaults = { gemini: 'gemini-3.5-flash-lite', 'chatgpt-siwc': 'gpt-6-luna', claude: 'claude-sonnet-4-6' };
    const { providers } = await (await aiStatusGet()).json();
    for (const id of ['gemini', 'chatgpt-siwc', 'claude'] as const) {
      expect(providers[id].defaultModelId).toBe(defaults[id]);
      expect(providers[id].allowedModels[0]).toBe(defaults[id]);
      expect(resolveConfiguredProviderDefaultModel(id)).toBe(defaults[id]);
      expect(resolveStrictProviderModel(id, undefined, defaults[id])).toEqual({ ok: true, modelId: defaults[id] });
    }
    process.env.ANTHROPIC_REVIEW_MODEL = 'claude-3-5-sonnet-latest';
    process.env.ANTHROPIC_API_KEY = 'synthetic';
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = SAMPLE_CALLER_TOKEN;
    const { providers: updated } = await (await aiStatusGet()).json();
    expect(updated.claude.authorizedEndpointEnabled).toBe(false);
    expect(resolveStrictProviderModel('claude', undefined, resolveConfiguredProviderDefaultModel('claude')))
      .toMatchObject({ ok: false, errorCode: 'INVALID_CONFIGURED_MODEL' });
  });

  it('does not advertise an unattached Gemini placeholder as a server credential', async () => {
    process.env.GEMINI_API_KEY = 'YOUR_GEMINI_API_KEY';
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = SAMPLE_CALLER_TOKEN;
    expect((await (await aiStatusGet()).json()).providers.gemini).toMatchObject({
      configured: false, hasServerCredential: false, authorizedEndpointEnabled: false,
    });
    expect(resolveProviderCredentialForExecution('gemini')).toMatchObject({
      ok: false, errorCode: 'GEMINI_API_KEY_UNATTACHED',
    });
  });

  it('reports honest /api/ai-review/status distinguishing OPENAI_SIWC_CLIENT_ID from usable credentials and marking paid embeddings disabled', async () => {
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = SAMPLE_CALLER_TOKEN;
    process.env.OPENAI_SIWC_CLIENT_ID = 'app_siwc_public_client_id';
    delete process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    const res = await aiStatusGet();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.providers['chatgpt-siwc'].configured).toBe(false);
    expect(body.providers['chatgpt-siwc'].hasServerCredential).toBe(false);
    expect(body.providers['chatgpt-siwc'].reachabilityStatus).toBe('auth-or-config-missing');
    expect(body.providers['chatgpt-siwc'].authorizedEndpointEnabled).toBe(false);
    expect(body.providers['chatgpt-siwc'].reachabilityStatus).toBe('auth-or-config-missing');

    expect(body.embeddings.configured).toBe(false);
    expect(body.embeddings.disabledByPolicy).toBe(true);
    expect(body.embeddings.authorizedEndpointEnabled).toBe(false);
  });

  it('disables /api/embeddings/gemini fail-closed with 410 PAID_EMBEDDING_RETIRED and zero upstream fetch calls', async () => {
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = SAMPLE_CALLER_TOKEN;
    process.env.GEMINI_API_KEY = 'dummy-gemini-key-not-real';

    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await geminiEmbedPost(
      new NextRequest('http://localhost:3000/api/embeddings/gemini', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
        },
        body: JSON.stringify({
          userConsented: true,
          items: [
            {
              itemId: 'i-1',
              surface: 'proteasomal degradation pathway',
              language: 'en',
              kind: 'candidate-group',
            },
          ],
        }),
      }),
    );

    expect(res.status).toBe(410);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.errorCode).toBe('PAID_EMBEDDING_RETIRED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects payload digest mismatch, disallowed model, and OPENAI_SIWC_CLIENT_ID misuse before any upstream fetch', async () => {
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = SAMPLE_CALLER_TOKEN;
    process.env.GEMINI_API_KEY = 'dummy-gemini-key';
    process.env.OPENAI_SIWC_CLIENT_ID = 'client_id_only_not_a_token';
    delete process.env.OPENAI_API_KEY;

    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const payload = makeSyntheticPayload();
    const realDigest = await computeStudioAdvisoryPayloadDigest(payload);

    // 1. Missing payloadDigest when credentials are configured
    const missingDigestRes = await studioAdvisoryPost(
      new Request('http://localhost:3000/api/writing-qa/advisory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
        },
        body: JSON.stringify({
          userConsented: true,
          ...payload,
        }),
      }),
    );
    expect(missingDigestRes.status).toBe(400);
    expect((await missingDigestRes.json()).errorCode).toBe('PAYLOAD_DIGEST_REQUIRED');

    // 2. Mutated payload with old digest
    const mutatedRes = await studioAdvisoryPost(
      new Request('http://localhost:3000/api/writing-qa/advisory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
        },
        body: JSON.stringify({
          payload: {
            ...payload,
            declaredSection: 'discussion',
          },
          consent: {
            userConsented: true,
            digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
            payloadDigest: realDigest,
          },
        }),
      }),
    );
    expect(mutatedRes.status).toBe(400);
    expect((await mutatedRes.json()).errorCode).toBe('CONSENT_DIGEST_MISMATCH');

    // 3. Disallowed model
    const badModelPayload = makeSyntheticPayload({ modelId: 'unapproved-model-99' });
    const badModelDigest = await computeStudioAdvisoryPayloadDigest(badModelPayload);
    const badModelRes = await studioAdvisoryPost(
      new Request('http://localhost:3000/api/writing-qa/advisory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
        },
        body: JSON.stringify({
          payload: badModelPayload,
          consent: {
            userConsented: true,
            digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
            payloadDigest: badModelDigest,
          },
        }),
      }),
    );
    expect(badModelRes.status).toBe(400);
    expect((await badModelRes.json()).errorCode).toBe('INVALID_MODEL');

    // 4. OpenAI SIWC client ID without session OAuth token (Studio & Discover)
    const openAiPayload = makeSyntheticPayload({
      provider: 'chatgpt-siwc',
      modelId: 'gpt-4o-mini',
    });
    const openAiDigest = await computeStudioAdvisoryPayloadDigest(openAiPayload);
    const siwcNoTokenRes = await studioAdvisoryPost(
      new Request('http://localhost:3000/api/writing-qa/advisory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
        },
        body: JSON.stringify({
          payload: openAiPayload,
          consent: {
            userConsented: true,
            digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
            payloadDigest: openAiDigest,
          },
        }),
      }),
    );
    expect(siwcNoTokenRes.status).toBe(400);
    expect((await siwcNoTokenRes.json()).errorCode).toBe('CHATGPT_CONNECTION_MODE_REQUIRED');

    // 5. Passing OPENAI_SIWC_CLIENT_ID as oauthAccessToken must also fail closed
    const siwcClientIdAsTokenRes = await studioAdvisoryPost(
      new Request('http://localhost:3000/api/writing-qa/advisory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
        },
        body: JSON.stringify({
          payload: openAiPayload,
          consent: {
            userConsented: true,
            digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
            payloadDigest: openAiDigest,
            oauthAccessToken: 'client_id_only_not_a_token',
          },
        }),
      }),
    );
    expect(siwcClientIdAsTokenRes.status).toBe(400);
    expect((await siwcClientIdAsTokenRes.json()).errorCode).toBe('CHATGPT_CONNECTION_MODE_REQUIRED');

    // 6. Discover ChatGPT route also refuses client ID without session token
    const discoverPacketPlan = await buildDiscoverAiReviewPacketPlan({
      run: {
        id: 'run-1',
        documentId: 'doc-1',
        createdAt: '2026-12-03T00:00:00.000Z',
        algorithmVersion: '1.0',
        libraryRevision: 1,
        text: 'proteasomal degradation pathway synthetic test.',
        occurrences: [],
        stats: { totalTokens: 5, matchedOccurrences: 0, candidateCount: 1 },
      } as unknown as ExtractionRun,
      groups: [
        {
          key: 'grp-1',
          displaySurface: 'proteasomal degradation pathway',
          normalizedSurface: 'proteasomal degradation pathway',
          languageTag: 'en',
          occurrenceCount: 1,
          firstStart: 0,
          firstEnd: 31,
          variants: [{ surface: 'proteasomal degradation pathway', count: 1 }],
          states: ['new-candidate'],
          matchedConceptIds: [],
          occurrences: [
            {
              id: 'occ-1',
              surface: 'proteasomal degradation pathway',
              normalized: 'proteasomal degradation pathway',
              start: 0,
              end: 31,
              state: 'new-candidate',
              conceptIds: [],
            },
          ],
        } as unknown as ReviewGroup,
      ],
      qualityByGroupKey: new Map(),
      snapshot: {
        schemaVersion: 2,
        libraryGeneration: 'gen-1',
        libraryRevision: 1,
        concepts: [],
        expressions: [],
        relations: [],
        assertions: [],
      } as unknown as LibrarySnapshot,
      sourceLanguage: 'en',
      providerId: 'chatgpt-siwc',
      modelId: 'gpt-4o-mini',
    });

    const discoverSiwcRes = await chatgptReviewPost(
      new NextRequest('http://localhost:3000/api/ai-review/chatgpt', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
        },
        body: JSON.stringify({
          packet: discoverPacketPlan.packets[0]!.packet,
          modelId: 'gpt-4o-mini',
          userConsented: true,
          planDigest: discoverPacketPlan.planDigest,
          expectedPacketDigest: discoverPacketPlan.packets[0]!.packet.packetDigest,
        }),
      }),
    );
    expect(discoverSiwcRes.status).toBe(400);
    expect((await discoverSiwcRes.json()).errorCode).toBe('CHATGPT_CONNECTION_MODE_REQUIRED');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('constrains outbound endpoints to approved HTTPS origins and rejects disallowed override URLs without fetch', () => {
    const okEndpoint = resolveApprovedProviderEndpoint(
      'chatgpt-siwc',
      undefined,
      'https://api.openai.com/v1/responses',
    );
    expect(okEndpoint.ok).toBe(true);

    const evilHttp = resolveApprovedProviderEndpoint(
      'chatgpt-siwc',
      'http://api.openai.com/v1/responses',
      'https://api.openai.com/v1/responses',
    );
    expect(evilHttp.ok).toBe(false);

    const evilHost = resolveApprovedProviderEndpoint(
      'chatgpt-siwc',
      'https://attacker.example.com/v1/responses',
      'https://api.openai.com/v1/responses',
    );
    expect(evilHost.ok).toBe(false);
    if (!evilHost.ok) {
      expect(evilHost.errorCode).toBe('DISALLOWED_PROVIDER_ORIGIN');
    }
  });

  it('rejects malformed, HTML-intercepted, or all-ungrounded upstream advisory responses fail-closed, and records success only on valid response', async () => {
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = SAMPLE_CALLER_TOKEN;
    process.env.OPENAI_API_KEY = 'sk-dummy-test-key-for-mock';

    const payload = makeSyntheticPayload({
      provider: 'chatgpt-siwc',
      modelId: 'gpt-4o-mini',
    });
    const payloadDigest = await computeStudioAdvisoryPayloadDigest(payload);

    // 1. Direct grounding check rejects malformed envelope & unknown conceptId & autoRewriteApplied: true
    const malformedEval = evaluateAndGroundStudioAdvisoryItems(
      { wrongKey: [] },
      payload,
      'chatgpt-siwc',
      'gpt-4o-mini',
    );
    expect(malformedEval.ok).toBe(false);

    const ungroundedEval = evaluateAndGroundStudioAdvisoryItems(
      {
        items: [
          {
            advisoryId: 'bad-1',
            focusSurface: 'cytosolic chaperone',
            groundedConceptId: 'unknown_concept_id',
            status: 'consistent',
            explanation: 'Unknown concept reference should be rejected.',
            optionalSuggestedPhrasing: null,
            autoRewriteApplied: false,
          },
          {
            advisoryId: 'bad-2',
            focusSurface: 'cytosolic chaperone',
            groundedConceptId: 'c_chap',
            status: 'consistent',
            explanation: 'Auto-rewrite should be rejected.',
            optionalSuggestedPhrasing: null,
            autoRewriteApplied: true,
          },
        ],
      },
      payload,
      'chatgpt-siwc',
      'gpt-4o-mini',
    );
    expect(ungroundedEval.ok).toBe(false);
    if (!ungroundedEval.ok) {
      expect(ungroundedEval.errorCode).toBe('UNGROUNDED_ADVISORY_RESPONSE');
    }

    // 2. HTML gateway response from mocked fetch fails closed without marking provider reachable
    const htmlFetch = vi.fn().mockResolvedValue(
      new Response('<!doctype html><html><body>Login Portal</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }),
    );
    globalThis.fetch = htmlFetch as unknown as typeof fetch;

    const htmlRes = await studioAdvisoryPost(
      new Request('http://localhost:3000/api/writing-qa/advisory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
          'x-termforge-chatgpt-mode': 'api-key',
        },
        body: JSON.stringify({
          payload,
          consent: {
            userConsented: true,
            digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
            payloadDigest,
          },
        }),
      }),
    );
    expect(htmlRes.status).toBe(502);
    expect(htmlFetch).toHaveBeenCalledWith(
      'https://api.openai.com/v1/responses',
      expect.objectContaining({ redirect: 'error' }),
    );
    const statusBeforeSuccess = await (await aiStatusGet()).json();
    expect(statusBeforeSuccess.providers['chatgpt-siwc'].lastSuccessfulRequestIso).toBeNull();
    expect(statusBeforeSuccess.providers['chatgpt-siwc'].reachabilityStatus).toBe('unverified');

    // 3. Valid Responses API JSON succeeds, protects canonical term, filters hallucinated item, and records success
    const validFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            items: [
              {
                advisoryId: 'adv-1',
                focusSurface: 'proteasomal degradation pathway',
                groundedConceptId: 'c_prot',
                status: 'register-advisory',
                explanation: 'Protected canonical term observed.',
                optionalSuggestedPhrasing: 'disallowed replacement',
                autoRewriteApplied: false,
              },
              {
                advisoryId: 'adv-drop',
                focusSurface: 'not in excerpt',
                groundedConceptId: null,
                status: 'consistent',
                explanation: 'Should be dropped.',
                optionalSuggestedPhrasing: null,
                autoRewriteApplied: false,
              },
            ],
          }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    globalThis.fetch = validFetch as unknown as typeof fetch;

    const okRes = await studioAdvisoryPost(
      new Request('http://localhost:3000/api/writing-qa/advisory', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-termforge-ai-token': SAMPLE_CALLER_TOKEN,
          'x-termforge-chatgpt-mode': 'api-key',
        },
        body: JSON.stringify({
          payload,
          consent: {
            userConsented: true,
            digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
            payloadDigest,
          },
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.ok).toBe(true);
    expect(okJson.payloadDigest).toBe(payloadDigest);
    expect(okJson.rejectedItemCount).toBe(1);
    expect(okJson.advisory.items).toHaveLength(1);
    expect(okJson.advisory.items[0].status).toBe('protected-term-notice');
    expect(okJson.advisory.items[0].optionalSuggestedPhrasing).toBeNull();

    const statusAfterSuccess = await (await aiStatusGet()).json();
    expect(statusAfterSuccess.providers['chatgpt-siwc'].lastSuccessfulRequestIso).not.toBeNull();
    expect(statusAfterSuccess.providers['chatgpt-siwc'].reachabilityStatus).toBe('reachable');
  });

  it('StudioAdvisoryExecutionController blocks missing caller token, discards stale responses, handles cancel/timeout/HTML/malformed JSON, and supports retry', async () => {
    const payload = makeSyntheticPayload();
    const payloadDigest = await computeStudioAdvisoryPayloadDigest(payload);
    let liveIdentity = makeLiveIdentity(payload, payloadDigest);

    const controller = new StudioAdvisoryExecutionController();
    const fetchSpy = vi.fn();

    // 1. Missing caller token blocks without fetch
    const blocked = await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: liveIdentity,
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });
    expect(blocked.status).toBe('blocked');
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Stale discard when sessionEpoch changes while fetch is in flight
    const staleSuccessSpy = vi.fn();
    const staleFetch = vi.fn().mockImplementation(async () => {
      liveIdentity = makeLiveIdentity(payload, payloadDigest, { sessionEpoch: 2 });
      return new Response(
        JSON.stringify({
          ok: true,
          payloadDigest,
          advisory: {
            schemaVersion: 1,
            provider: 'gemini',
            modelId: 'gemini-2.5-flash',
            advisoryOnly: true,
            autoRewriteForbidden: true,
            items: [],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    const staleOutcome = await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: liveIdentity,
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      fetchImpl: staleFetch as unknown as typeof fetch,
      onSuccess: staleSuccessSpy,
    });
    expect(staleOutcome.status).toBe('stale-discarded');
    expect(staleSuccessSpy).not.toHaveBeenCalled();

    // 3. Cancellation via invalidateAndAbort()
    const abortFetch = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );
    const pendingCancel = controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: liveIdentity,
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      fetchImpl: abortFetch as unknown as typeof fetch,
    });
    controller.invalidateAndAbort();
    const cancelledOutcome = await pendingCancel;
    expect(cancelledOutcome.status).toBe('cancelled');

    // 4. HTML gateway rejection without leaking raw HTML
    const htmlGatewayOutcome = await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: liveIdentity,
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      fetchImpl: vi.fn().mockResolvedValue(
        new Response('<!doctype html><html><body>SECRET_INTERNAL_HTML</body></html>', {
          status: 502,
          headers: { 'content-type': 'text/html' },
        }),
      ) as unknown as typeof fetch,
    });
    expect(htmlGatewayOutcome.status).toBe('failed');
    expect(htmlGatewayOutcome.category).toBe('gateway-html');
    expect(htmlGatewayOutcome.errorMessage).not.toContain('SECRET_INTERNAL_HTML');

    // 5. Malformed response envelope (200 OK with wrong schema)
    const malformedOutcome = await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: liveIdentity,
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, advisory: { wrongKey: 1 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ) as unknown as typeof fetch,
    });
    expect(malformedOutcome.status).toBe('failed');
    expect(malformedOutcome.category).toBe('malformed-response');

    // 6. Timeout rejection + clean same-context retry
    const timeoutOutcome = await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: liveIdentity,
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      fetchImpl: vi
        .fn()
        .mockRejectedValue(new DOMException('Timed out', 'TimeoutError')) as unknown as typeof fetch,
    });
    expect(timeoutOutcome.status).toBe('failed');
    expect(timeoutOutcome.category).toBe('timeout');

    const retryOutcome = await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: liveIdentity,
      getLiveIdentity: () => liveIdentity,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            ok: true,
            payloadDigest,
            advisory: {
              schemaVersion: 1,
              provider: 'gemini',
              modelId: 'gemini-2.5-flash',
              advisoryOnly: true,
              autoRewriteForbidden: true,
              items: [
                {
                  advisoryId: 'adv-1',
                  focusSurface: 'cytosolic chaperone',
                  groundedConceptId: 'c_chap',
                  status: 'consistent',
                  explanation: 'Matches canonical Lexicon label.',
                  optionalSuggestedPhrasing: null,
                  autoRewriteApplied: false,
                },
              ],
            },
            rejectedItemCount: 0,
            rejectionReasons: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ) as unknown as typeof fetch,
    });
    expect(retryOutcome.status).toBe('completed');
    expect(retryOutcome.advisory?.items).toHaveLength(1);
    controller.dispose();
  });

  it('DiscoverAiPlanExecutionController blocks missing caller token when requireCallerToken is true and enforces sessionEpoch staleness', async () => {
    const runText = 'proteasomal degradation pathway assay';
    const run = {
      id: 'run-discover-1',
      documentId: 'doc-1',
      createdAt: '2026-12-03T00:00:00.000Z',
      algorithmVersion: '1.0',
      libraryRevision: 2,
      text: runText,
      textDigest: await digest(runText),
      occurrences: [
        {
          id: 'occ-1',
          surface: 'proteasomal degradation pathway',
          normalized: 'proteasomal degradation pathway',
          start: 0,
          end: 31,
          state: 'new-candidate',
          conceptIds: [],
        },
      ],
      stats: { totalTokens: 4, matchedOccurrences: 0, candidateCount: 1 },
    } as unknown as ExtractionRun;

    const groups: ReviewGroup[] = [
      {
        key: 'grp-1',
        displaySurface: 'proteasomal degradation pathway',
        normalizedSurface: 'proteasomal degradation pathway',
        languageTag: 'en',
        occurrenceCount: 1,
        firstStart: 0,
        firstEnd: 31,
        variants: [{ surface: 'proteasomal degradation pathway', count: 1 }],
        states: ['new-candidate'],
        matchedConceptIds: [],
        occurrences: run.occurrences,
      } as unknown as ReviewGroup,
    ];

    const snapshot = {
      schemaVersion: 2,
      libraryGeneration: 'gen-1',
      libraryRevision: 2,
      concepts: [],
      expressions: [],
      relations: [],
      assertions: [],
    } as unknown as LibrarySnapshot;

    const plan = await buildDiscoverAiReviewPacketPlan({
      run,
      groups,
      qualityByGroupKey: new Map(),
      snapshot,
      sourceLanguage: 'en',
      providerId: 'gemini',
      modelId: 'gemini-2.5-flash',
    });

    const controller = new DiscoverAiPlanExecutionController();
    const fetchSpy = vi.fn();
    let sessionEpoch = 1;

    const blockedOutcome = await controller.execute({
      plan,
      initialLedger: createInitialAiReviewLedger(plan),
      mode: 'start-or-resume',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => ({
        run,
        groups,
        snapshot,
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
        refinementInstruction: '',
        sessionEpoch,
      }),
      expectedSessionEpoch: sessionEpoch,
      requireCallerToken: true,
      userConsented: true,
      fetchImpl: fetchSpy as unknown as typeof fetch,
      onLedgerUpdate: () => {},
    });
    expect(blockedOutcome.status).toBe('blocked');
    expect(fetchSpy).not.toHaveBeenCalled();

    const staleOutcome = await controller.execute({
      plan,
      initialLedger: createInitialAiReviewLedger(plan),
      mode: 'start-or-resume',
      endpoint: '/api/ai-review/gemini',
      getLiveIdentity: () => ({
        run,
        groups,
        snapshot,
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
        refinementInstruction: '',
        sessionEpoch,
      }),
      expectedSessionEpoch: 1,
      requireCallerToken: true,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      fetchImpl: vi.fn().mockImplementation(async () => {
        sessionEpoch = 2;
        return new Response(JSON.stringify({ ok: true, rawResponseJson: '{}' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as unknown as typeof fetch,
      onLedgerUpdate: () => {},
    });
    expect(staleOutcome.status).toBe('stale-discarded');

    const chatgptPlan = await buildDiscoverAiReviewPacketPlan({
      run,
      groups,
      qualityByGroupKey: new Map(),
      snapshot,
      sourceLanguage: 'en',
      providerId: 'chatgpt-siwc',
      modelId: 'gpt-4o-mini',
    });
    const planFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      ok: false,
      errorCode: 'SYNTHETIC_UNREACHABLE',
      errorMessage: 'Synthetic route response.',
    }), { status: 503, headers: { 'content-type': 'application/json' } }));
    const planController = new DiscoverAiPlanExecutionController();
    await planController.execute({
      plan: chatgptPlan,
      initialLedger: createInitialAiReviewLedger(chatgptPlan),
      mode: 'start-or-resume',
      endpoint: '/api/ai-review/chatgpt',
      getLiveIdentity: () => ({
        run,
        groups,
        snapshot,
        providerId: 'chatgpt-siwc',
        modelId: 'gpt-4o-mini',
        refinementInstruction: '',
        sessionEpoch: 3,
        scopeKey: 'account-consented:7',
      }),
      expectedSessionEpoch: 3,
      expectedScopeKey: 'account-consented:7',
      requireCallerToken: true,
      userConsented: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      chatgptConnectionMode: 'chatgpt-plan',
      chatgptAccountRef: 'account-consented',
      chatgptCredentialEpoch: 7,
      fetchImpl: planFetch as unknown as typeof fetch,
      onLedgerUpdate: () => {},
    });
    const planHeaders = new Headers(planFetch.mock.calls[0]?.[1]?.headers as HeadersInit);
    expect(planHeaders.get('x-termforge-local-model-request')).toBe('1');
    expect(planHeaders.get('x-termforge-chatgpt-mode')).toBe('chatgpt-plan');
    expect(planHeaders.get('x-termforge-chatgpt-account-ref')).toBe('account-consented');
    expect(planHeaders.get('x-termforge-chatgpt-credential-epoch')).toBe('7');
    planController.dispose();
    controller.dispose();
  });

  it('binds ChatGPT plan request headers to the consented local account and epoch', async () => {
    const payload = makeSyntheticPayload({ provider: 'chatgpt-siwc', modelId: 'gpt-4o-mini' });
    const payloadDigest = await computeStudioAdvisoryPayloadDigest(payload);
    const identity = makeLiveIdentity(payload, payloadDigest);
    const fetchSpy = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({
      ok: false,
      errorCode: 'CONSENT_CONNECTION_STALE',
      errorMessage: 'stale connection',
    }), { status: 409, headers: { 'content-type': 'application/json' } }));
    const controller = new StudioAdvisoryExecutionController();

    await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: identity,
      getLiveIdentity: () => identity,
      userConsented: true,
      requireCallerToken: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      chatgptConnectionMode: 'chatgpt-plan',
      chatgptAccountRef: 'account-consented',
      chatgptCredentialEpoch: 7,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    const headers = new Headers(fetchSpy.mock.calls[0]?.[1]?.headers as HeadersInit);
    expect(headers.get('x-termforge-local-model-request')).toBe('1');
    expect(headers.get('x-termforge-chatgpt-mode')).toBe('chatgpt-plan');
    expect(headers.get('x-termforge-chatgpt-account-ref')).toBe('account-consented');
    expect(headers.get('x-termforge-chatgpt-credential-epoch')).toBe('7');
    controller.dispose();
  });

  it('does not send Writing QA after consented ChatGPT account or epoch changes', async () => {
    const payload = makeSyntheticPayload({ provider: 'chatgpt-siwc', modelId: 'gpt-4o-mini' });
    const payloadDigest = await computeStudioAdvisoryPayloadDigest(payload);
    const accountA = makeLiveIdentity(payload, payloadDigest, { contextKey: 'plan:account-a:7' });
    const accountB = makeLiveIdentity(payload, payloadDigest, { contextKey: 'plan:account-b:8' });
    const fetchSpy = vi.fn();
    const controller = new StudioAdvisoryExecutionController();

    const outcome = await controller.execute({
      payload,
      payloadDigest,
      expectedIdentity: accountA,
      getLiveIdentity: () => accountB,
      userConsented: true,
      requireCallerToken: true,
      authHeaders: buildCallerAuthHeaders(SAMPLE_CALLER_TOKEN),
      chatgptConnectionMode: 'chatgpt-plan',
      chatgptAccountRef: 'account-b',
      chatgptCredentialEpoch: 8,
      fetchImpl: fetchSpy as unknown as typeof fetch,
    });

    expect(outcome.status).toBe('stale-discarded');
    expect(fetchSpy).not.toHaveBeenCalled();
    controller.dispose();
  });
});
