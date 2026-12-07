import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as writingQaPost } from '@/app/api/writing-qa/advisory/route';
import { computeStudioAdvisoryPayloadDigest, STUDIO_ADVISORY_DIGEST_VERSION, type StudioAdvisoryCanonicalPayload } from '@/domain/writing-qa-advisory';
import { getOrCreateSiwcSession, resetSiwcSessionsForTests } from '@/server/siwc/siwc-session-store';

const callerToken = 'synthetic-caller-token-1234567890';
const accountRef = 'synthetic-account';

function makePayload(): StudioAdvisoryCanonicalPayload {
  return {
    provider: 'chatgpt-siwc',
    modelId: 'synthetic-model',
    mode: 'single-document',
    sourceLanguage: 'en',
    declaredSection: 'methods',
    passageText: 'The proteasomal degradation pathway was measured in synthetic samples.',
    focusedSpan: { start: 4, end: 35, surface: 'proteasomal degradation pathway' },
    scopedConcepts: [{
      conceptId: 'concept-proteasome',
      preferredLabel: 'proteasomal degradation pathway',
      expressions: ['proteasomal degradation pathway'],
      protectedByAssertion: false,
    }],
  };
}

function connectSyntheticSession(): { cookie: string; credentialEpoch: number } {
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
  return {
    cookie: created.setCookie!.split(';', 1)[0]!,
    credentialEpoch: created.session.credentialEpoch,
  };
}

function requestHeaders(cookie: string, identity: { accountRef?: string; epoch?: number } = {}) {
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

describe('TF-AI-01 consent-bound SIWC invocation routes', () => {
  it('rejects stale consent identity before provider dispatch', async () => {
    vi.stubEnv('TERMFORGE_EXTERNAL_AI_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_AI_ACCESS_TOKEN', callerToken);
    vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
    const session = connectSyntheticSession();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const payload = makePayload();
    const payloadDigest = await computeStudioAdvisoryPayloadDigest(payload);

    const response = await writingQaPost(new Request('http://127.0.0.1:3000/api/writing-qa/advisory', {
      method: 'POST',
      headers: requestHeaders(session.cookie, { accountRef: 'previous-account' }),
      body: JSON.stringify({ payload, consent: { userConsented: true, digestVersion: STUDIO_ADVISORY_DIGEST_VERSION, payloadDigest } }),
    }));

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ errorCode: 'CONSENT_CONNECTION_STALE' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('dispatches a matching consent-bound plan request through the intercepted provider transport', async () => {
    vi.stubEnv('TERMFORGE_EXTERNAL_AI_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_AI_ACCESS_TOKEN', callerToken);
    vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
    const session = connectSyntheticSession();
    const payload = makePayload();
    const payloadDigest = await computeStudioAdvisoryPayloadDigest(payload);
    const fetchMock = vi.fn(async () => new Response(
      `event: response.completed\ndata: ${JSON.stringify({
        type: 'response.completed',
        response: { output_text: JSON.stringify({ items: [{
          advisoryId: 'synthetic-advisory',
          focusSurface: 'proteasomal degradation pathway',
          groundedConceptId: 'concept-proteasome',
          status: 'consistent',
          explanation: 'The passage uses the scoped concept label.',
          optionalSuggestedPhrasing: null,
          autoRewriteApplied: false,
        }] }) },
      })}\n\n`,
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    const response = await writingQaPost(new Request('http://127.0.0.1:3000/api/writing-qa/advisory', {
      method: 'POST',
      headers: requestHeaders(session.cookie),
      body: JSON.stringify({ payload, consent: { userConsented: true, digestVersion: STUDIO_ADVISORY_DIGEST_VERSION, payloadDigest } }),
    }));

    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://api.openai.com/v1/responses', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer synthetic-access-token' }),
    }));
  });
});
