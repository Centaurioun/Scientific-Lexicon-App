import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as discoverPost } from '@/app/api/ai-review/chatgpt/route';
import { buildDiscoverAiReviewPacketPlan } from '@/application/discover-ai-review';
import type { ReviewGroup } from '@/application/review-groups';
import { digest } from '@/domain/changes';
import type { ExtractionRun } from '@/domain/extraction';
import type { LibrarySnapshot } from '@/domain/schema';
import { getOrCreateSiwcSession, resetSiwcSessionsForTests } from '@/server/siwc/siwc-session-store';

const callerToken = 'synthetic-caller-token-1234567890';
const accountRef = 'synthetic-account';

function setupSession(): string {
  const created = getOrCreateSiwcSession(new Request('http://127.0.0.1:3000/'));
  created.session.credentialEpoch = 7;
  created.session.selectedModelId = 'synthetic-model';
  created.session.credentials = {
    accountRef,
    subject: 'synthetic-subject',
    clientId: 'oaiapp_synthetic',
    accessToken: 'synthetic-access-token',
    refreshToken: 'synthetic-refresh-token',
    idToken: 'synthetic-id-token',
    scopes: new Set(['openid', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']),
    expiresAtMs: Date.now() + 300_000,
    credentialEpoch: 7,
    models: [{ id: 'synthetic-model', displayName: 'Synthetic model' }],
    modelsFetchedAt: new Date().toISOString(),
    lastSuccessAt: null,
  };
  return created.setCookie!.split(';', 1)[0]!;
}

async function makePlan() {
  const text = 'The proteasomal degradation pathway was measured in synthetic samples.';
  const occurrence = {
    id: 'occ-1',
    surface: 'proteasomal degradation pathway',
    normalized: 'proteasomal degradation pathway',
    start: 4,
    end: 35,
    state: 'new-candidate',
    conceptIds: [],
  };
  const run = {
    id: 'run-synthetic', documentId: 'doc-synthetic', createdAt: '2026-12-07T00:00:00.000Z',
    algorithmVersion: '1.0', libraryRevision: 1, text, textDigest: await digest(text),
    occurrences: [occurrence], stats: { totalTokens: 8, matchedOccurrences: 0, candidateCount: 1 },
  } as unknown as ExtractionRun;
  const groups = [{
    key: 'group-1', displaySurface: occurrence.surface, normalizedSurface: occurrence.normalized,
    languageTag: 'en', occurrenceCount: 1, firstStart: occurrence.start, firstEnd: occurrence.end,
    variants: [{ surface: occurrence.surface, count: 1 }], states: ['new-candidate'],
    matchedConceptIds: [], occurrences: [occurrence],
  }] as unknown as ReviewGroup[];
  const snapshot = {
    schemaVersion: 2, libraryGeneration: 'generation-1', libraryRevision: 1,
    concepts: [], expressions: [], relations: [], assertions: [],
  } as unknown as LibrarySnapshot;
  return buildDiscoverAiReviewPacketPlan({
    run, groups, qualityByGroupKey: new Map(), snapshot, sourceLanguage: 'en',
    providerId: 'chatgpt-siwc', modelId: 'synthetic-model',
  });
}

function headers(cookie: string, identity: { accountRef?: string; epoch?: number } = {}) {
  return {
    host: '127.0.0.1:3000',
    origin: 'http://127.0.0.1:3000',
    'sec-fetch-site': 'same-origin',
    'x-termforge-local-model-request': '1',
    'x-termforge-ai-token': callerToken,
    'x-termforge-chatgpt-mode': 'chatgpt-plan',
    'x-termforge-chatgpt-account-ref': identity.accountRef ?? accountRef,
    'x-termforge-chatgpt-credential-epoch': String(identity.epoch ?? 7),
    cookie,
    'content-type': 'application/json',
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetSiwcSessionsForTests();
});

describe('TF-AI-01 Discover consent-bound SIWC route', () => {
  function configureLocalSiwc() {
    vi.stubEnv('TERMFORGE_EXTERNAL_AI_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_AI_ACCESS_TOKEN', callerToken);
    vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
  }

  it('rejects stale Discover consent before provider dispatch', async () => {
    configureLocalSiwc();
    const cookie = setupSession();
    const plan = await makePlan();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const packet = plan.packets[0]!;
    const response = await discoverPost(new Request('http://127.0.0.1:3000/api/ai-review/chatgpt', {
      method: 'POST',
      headers: headers(cookie, { accountRef: 'old-account' }),
      body: JSON.stringify({
        packet: packet.packet,
        modelId: 'synthetic-model',
        userConsented: true,
        planDigest: plan.planDigest,
        expectedPacketDigest: packet.packet.packetDigest,
      }),
    }) as never);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ errorCode: 'CONSENT_CONNECTION_STALE' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('dispatches matching Discover consent through intercepted provider transport', async () => {
    configureLocalSiwc();
    const cookie = setupSession();
    const plan = await makePlan();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'synthetic transport reached' } }), { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);
    const packet = plan.packets[0]!;
    const response = await discoverPost(new Request('http://127.0.0.1:3000/api/ai-review/chatgpt', {
      method: 'POST',
      headers: headers(cookie),
      body: JSON.stringify({
        packet: packet.packet,
        modelId: 'synthetic-model',
        userConsented: true,
        planDigest: plan.planDigest,
        expectedPacketDigest: packet.packet.packetDigest,
      }),
    }) as never);

    expect(response.status).not.toBe(409);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://api.openai.com/v1/responses', expect.objectContaining({ method: 'POST' }));
  });
});
