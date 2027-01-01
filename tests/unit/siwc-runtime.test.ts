import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign as signJwt } from 'node:crypto';
import { createSiwcAuthorization, SIWC_DYNAMIC_CLIENT_ID } from '@/server/siwc/siwc-core';
import { ensureFreshSiwcCredentials, fetchSiwcModels, finishSiwcAuthorization, invokeSiwcJson, resetSiwcRuntimeCachesForTests } from '@/server/siwc/siwc-runtime';
import { clearSiwcSession, type SiwcLocalSession } from '@/server/siwc/siwc-session-store';

function session(scopes = ['openid', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']): SiwcLocalSession {
  return {
    id: 'synthetic-session', createdAtMs: Date.now(), lastSeenAtMs: Date.now(), credentialEpoch: 1,
    credentials: {
      accountRef: 'synthetic-account', subject: 'synthetic-subject', clientId: 'oaiapp_synthetic',
      accessToken: 'synthetic-access-token', refreshToken: 'synthetic-refresh-token', idToken: 'synthetic-id-token',
      scopes: new Set(scopes), expiresAtMs: Date.now() + 300_000, credentialEpoch: 1,
      models: [{ id: 'synthetic-model', displayName: 'Synthetic model' }], modelsFetchedAt: new Date().toISOString(), lastSuccessAt: null,
    },
    selectedModelId: null, lastSuccessfulTestIso: null, pendingAuthorization: null, pendingAuthorizationEpoch: null,
    authorizationAttemptGeneration: 0, authorizationAttemptAccountRef: null, authorizationAttemptSubject: null,
    exchangeInFlight: false, accounts: [],
    activeOperations: new Set(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetSiwcRuntimeCachesForTests();
});

describe('Sign in with ChatGPT inference runtime', () => {
  it('uses the official Responses endpoint, selected account token, store false, streaming, and only terminal completion', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      'event: response.completed\ndata: {"type":"response.completed","response":{"output_text":"{\\"ok\\":true}"}}\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const testSession = session();
    const result = await invokeSiwcJson({
      session: testSession,
      modelId: 'synthetic-model',
      prompt: 'synthetic prompt',
      expectedIdentity: { accountRef: 'synthetic-account', credentialEpoch: 1 },
    });
    expect(result).toEqual({ ok: true, value: { ok: true } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer synthetic-access-token');
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'synthetic-model', input: [{ role: 'user', content: 'synthetic prompt' }], store: false, stream: true,
    });
    expect(testSession.credentials?.lastSuccessAt).toBeTruthy();
  });

  it('refuses unlisted models and accounts without the plan scope before network access', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const unlisted = await invokeSiwcJson({ session: session(), modelId: 'other-model', prompt: 'test' });
    const missingScope = await invokeSiwcJson({ session: session(['openid']), modelId: 'synthetic-model', prompt: 'test' });
    expect(unlisted).toMatchObject({ ok: false, errorCode: 'MODEL_NOT_IN_ACCOUNT_CATALOG' });
    expect(missingScope).toMatchObject({ ok: false, errorCode: 'CHATGPT_PLAN_SCOPE_MISSING' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rechecks consent identity after credential refresh and before provider dispatch', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://auth.openai.com/api/accounts/oauth/token');
      return new Response(JSON.stringify({
        access_token: 'rotated-access-token',
        refresh_token: 'rotated-refresh-token',
        expires_in: 3600,
        token_type: 'Bearer',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const current = session();
    current.credentials = { ...current.credentials!, expiresAtMs: 0 };
    const result = await invokeSiwcJson({
      session: current,
      modelId: 'synthetic-model',
      prompt: 'synthetic prompt',
      expectedIdentity: { accountRef: 'prior-account', credentialEpoch: 1 },
    });
    expect(result).toMatchObject({ ok: false, status: 409, errorCode: 'CONSENT_CONNECTION_STALE' });
    expect(current.credentials?.accessToken).toBe('rotated-access-token');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps refresh flights isolated for separate grants belonging to the same account', async () => {
    const first = session();
    const second = session();
    first.credentials = { ...first.credentials!, refreshToken: 'synthetic-refresh-grant-a', expiresAtMs: 0 };
    second.credentials = { ...second.credentials!, refreshToken: 'synthetic-refresh-grant-b', expiresAtMs: 0 };
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const submitted = new URLSearchParams(String(init?.body)).get('refresh_token');
      return new Response(JSON.stringify({
        access_token: `rotated-access-${submitted?.at(-1)}`,
        refresh_token: `rotated-refresh-${submitted?.at(-1)}`,
        expires_in: 3600,
        token_type: 'Bearer',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const [firstResult, secondResult] = await Promise.all([
      ensureFreshSiwcCredentials(first),
      ensureFreshSiwcCredentials(second),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(firstResult.ok && firstResult.value.refreshToken).toBe('rotated-refresh-a');
    expect(secondResult.ok && secondResult.value.refreshToken).toBe('rotated-refresh-b');
  });

  it('does not restore a disconnected account after model discovery resolves', async () => {
    let resolveFetch!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; })));
    const current = session();
    const pending = fetchSiwcModels(current);
    await vi.waitFor(() => expect(resolveFetch).toBeTypeOf('function'));
    clearSiwcSession(current);
    resolveFetch(new Response(JSON.stringify({ data: [{ id: 'fresh-model' }] }), { headers: { 'content-type': 'application/json' } }));
    await expect(pending).resolves.toMatchObject({ ok: false, errorCode: 'STALE_CONNECTION' });
    expect(current.credentials).toBeNull();
  });

  it('discards an inference response after disconnect or account switch', async () => {
    let resolveFetch!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; })));
    const current = session();
    const pending = invokeSiwcJson({ session: current, modelId: 'synthetic-model', prompt: 'synthetic' });
    await vi.waitFor(() => expect(resolveFetch).toBeTypeOf('function'));
    current.credentialEpoch += 1;
    current.credentials = { ...current.credentials!, accountRef: 'replacement-account', credentialEpoch: current.credentialEpoch, accessToken: 'replacement-token' };
    resolveFetch(new Response('event: response.completed\ndata: {"type":"response.completed","response":{"output_text":"{\\"ok\\":true}"}}\n\n', { headers: { 'content-type': 'text/event-stream' } }));
    await expect(pending).resolves.toMatchObject({ ok: false, errorCode: 'STALE_CONNECTION' });
    expect(current.credentials?.accessToken).toBe('replacement-token');
    expect(current.credentials?.lastSuccessAt).toBeNull();
  });

  it('does not clear or overwrite a replacement session when refresh finishes late', async () => {
    let resolveFetch!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolveFetch = resolve; })));
    const current = session();
    current.credentials = { ...current.credentials!, expiresAtMs: 0 };
    const pending = ensureFreshSiwcCredentials(current);
    await vi.waitFor(() => expect(resolveFetch).toBeTypeOf('function'));
    current.credentialEpoch += 1;
    current.credentials = { ...current.credentials!, accountRef: 'replacement-account', credentialEpoch: current.credentialEpoch, accessToken: 'replacement-token' };
    resolveFetch(new Response(JSON.stringify({ error: { code: 'invalid_grant' } }), { status: 400, headers: { 'content-type': 'application/json' } }));
    await expect(pending).resolves.toMatchObject({ ok: false, errorCode: 'STALE_CONNECTION' });
    expect(current.credentials?.accessToken).toBe('replacement-token');
  });

  it('revokes a rotated refresh grant that resolves after disconnect', async () => {
    let resolveToken!: (response: Response) => void;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/.well-known/openid-configuration')) {
        return new Response(JSON.stringify({ issuer: 'https://auth.openai.com', jwks_uri: 'https://auth.openai.com/keys', revocation_endpoint: 'https://auth.openai.com/revoke' }), { headers: { 'content-type': 'application/json' } });
      }
      if (url === 'https://auth.openai.com/revoke') {
        expect(new URLSearchParams(String(init?.body)).get('token')).toBe('rotated-refresh-token');
        return new Response('{}', { headers: { 'content-type': 'application/json' } });
      }
      return new Promise<Response>((resolve) => { resolveToken = resolve; });
    });
    vi.stubGlobal('fetch', fetchMock);
    const current = session();
    current.credentials = { ...current.credentials!, expiresAtMs: 0 };
    const pending = ensureFreshSiwcCredentials(current);
    await vi.waitFor(() => expect(resolveToken).toBeTypeOf('function'));
    clearSiwcSession(current);
    resolveToken(new Response(JSON.stringify({ access_token: 'rotated-access-token', refresh_token: 'rotated-refresh-token', expires_in: 3600, token_type: 'Bearer' }), { headers: { 'content-type': 'application/json' } }));
    await expect(pending).resolves.toMatchObject({ ok: false, errorCode: 'STALE_CONNECTION' });
    expect(current.credentials).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url) === 'https://auth.openai.com/revoke')).toBe(true);
  });

  it('does not let a stale callback clear a newer in-flight sign-in guard', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const publicJwk = publicKey.export({ format: 'jwk' });
    const jwk = { ...publicJwk, kid: 'synthetic-key', alg: 'RS256', use: 'sig' };
    const createIdToken = (clientId: string, nonce: string, subject: string) => {
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'synthetic-key', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(JSON.stringify({
        iss: 'https://auth.openai.com', aud: clientId, exp: Math.floor(Date.now() / 1000) + 300,
        nonce, sub: subject,
      })).toString('base64url');
      const signature = signJwt('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
      return `${header}.${payload}.${signature}`;
    };

    let resolveFirstToken!: (response: Response) => void;
    let resolveSecondToken!: (response: Response) => void;
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://auth.openai.com/api/accounts/oauth/token') {
        const code = new URLSearchParams(String(init?.body)).get('code');
        return new Promise<Response>((resolve) => {
          if (code === 'first-code') resolveFirstToken = resolve;
          else resolveSecondToken = resolve;
        });
      }
      if (url === 'https://auth.openai.com/.well-known/openid-configuration') {
        return Promise.resolve(new Response(JSON.stringify({
          issuer: 'https://auth.openai.com', jwks_uri: 'https://auth.openai.com/.well-known/jwks.json',
        }), { headers: { 'content-type': 'application/json' } }));
      }
      if (url === 'https://auth.openai.com/.well-known/jwks.json') {
        return Promise.resolve(new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'content-type': 'application/json' } }));
      }
      throw new Error(`Unexpected synthetic URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const current = session();
    clearSiwcSession(current);
    const first = createSiwcAuthorization({
      redirectUri: 'http://127.0.0.1:3000/auth/callback', hostId: 'urn:uuid:550e8400-e29b-41d4-a716-446655440000',
      agentName: 'TermForge', accountRef: null, issuedClientId: null,
    });
    current.authorizationAttemptGeneration += 1;
    current.pendingAuthorization = first.pending;
    current.pendingAuthorizationEpoch = current.credentialEpoch;
    current.exchangeInFlight = false;
    const firstAttemptGeneration = current.authorizationAttemptGeneration;
    const firstCallback = finishSiwcAuthorization({
      session: current,
      query: new URLSearchParams({ state: first.pending.state, code: 'first-code', client_id: 'oaiapp_first' }),
    });
    await vi.waitFor(() => expect(resolveFirstToken).toBeTypeOf('function'));

    clearSiwcSession(current);
    const second = createSiwcAuthorization({
      redirectUri: 'http://127.0.0.1:3000/auth/callback', hostId: 'urn:uuid:550e8400-e29b-41d4-a716-446655440000',
      agentName: 'TermForge', accountRef: null, issuedClientId: null,
    });
    current.authorizationAttemptGeneration += 1;
    current.pendingAuthorization = second.pending;
    current.pendingAuthorizationEpoch = current.credentialEpoch;
    current.authorizationAttemptAccountRef = null;
    current.authorizationAttemptSubject = null;
    current.exchangeInFlight = false;
    const secondAttemptGeneration = current.authorizationAttemptGeneration;
    const secondCallback = finishSiwcAuthorization({
      session: current,
      query: new URLSearchParams({ state: second.pending.state, code: 'second-code', client_id: 'oaiapp_second' }),
    });
    await vi.waitFor(() => expect(resolveSecondToken).toBeTypeOf('function'));

    resolveFirstToken(new Response(JSON.stringify({
      access_token: 'first-access', refresh_token: 'first-refresh',
      id_token: createIdToken('oaiapp_first', first.pending.nonce, 'first-subject'),
      expires_in: 3600, token_type: 'Bearer', scope: 'openid chatgpt.tokens.use.direct',
    }), { headers: { 'content-type': 'application/json' } }));
    await expect(firstCallback).resolves.toMatchObject({ ok: false, errorCode: 'STALE_AUTHORIZATION' });
    expect(firstAttemptGeneration).not.toBe(current.authorizationAttemptGeneration);
    expect(secondAttemptGeneration).toBe(current.authorizationAttemptGeneration);
    expect(current.exchangeInFlight).toBe(true);

    resolveSecondToken(new Response(JSON.stringify({ error: { code: 'synthetic_cancelled' } }), {
      status: 400, headers: { 'content-type': 'application/json' },
    }));
    await expect(secondCallback).resolves.toMatchObject({ ok: false, errorCode: 'synthetic_cancelled' });
    expect(current.exchangeInFlight).toBe(false);
  });

  it('discards incomplete output and does not retry usage-limited requests', async () => {
    const fetchMock = vi.fn(async () => new Response(
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    ));
    vi.stubGlobal('fetch', fetchMock);
    const partial = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(partial).toMatchObject({ ok: false, errorCode: 'STREAM_NOT_COMPLETED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ error: { code: 'usage_limit_reached' } }), { status: 429 }));
    const limited = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(limited).toMatchObject({ ok: false, status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects non-streamed and headerless JSON Responses envelopes unless status is explicitly completed', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // 1. application/json missing status -> rejected
    fetchMock.mockImplementationOnce(async () => new Response(
      JSON.stringify({ output_text: '{"ok":true}' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const missingStatus = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(missingStatus).toMatchObject({
      ok: false,
      errorCode: 'RESPONSE_INCOMPLETE',
      diagnostic: { outcomeClassification: 'uncertain-after-dispatch' },
    });

    // 2. application/json with status: 'incomplete' -> rejected
    fetchMock.mockImplementationOnce(async () => new Response(
      JSON.stringify({ status: 'incomplete', output_text: '{"ok":true}' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const incompleteStatus = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(incompleteStatus).toMatchObject({
      ok: false,
      errorCode: 'RESPONSE_INCOMPLETE',
      diagnostic: { outcomeClassification: 'uncertain-after-dispatch' },
    });

    // 3. headerless JSON envelope missing status -> rejected
    fetchMock.mockImplementationOnce(async () => new Response(
      new Uint8Array(Buffer.from(JSON.stringify({ output_text: '{"ok":true}' }), 'utf8')),
      { status: 200 },
    ));
    const headerlessMissingStatus = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(headerlessMissingStatus).toMatchObject({
      ok: false,
      errorCode: 'STREAM_NOT_COMPLETED',
      diagnostic: { outcomeClassification: 'uncertain-after-dispatch' },
    });

    // 4. application/json with status: 'completed' -> accepted
    fetchMock.mockImplementationOnce(async () => new Response(
      JSON.stringify({ status: 'completed', output_text: '{"ok":true}' }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));
    const completedJson = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(completedJson).toEqual({
      ok: true,
      value: { ok: true },
    });
  });

  it('accepts a single valid fenced JSON object but rejects multi-fence or trailing-prose responses', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // Single clean fenced JSON block -> accepted
    fetchMock.mockImplementationOnce(async () => new Response(
      'event: response.completed\ndata: {"type":"response.completed","response":{"output_text":"```json\\n{\\"ok\\":true}\\n```"}}\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    ));
    const singleFence = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(singleFence).toEqual({ ok: true, value: { ok: true } });

    // Multi-fence / trailing prose -> rejected
    fetchMock.mockImplementationOnce(async () => new Response(
      'event: response.completed\ndata: {"type":"response.completed","response":{"output_text":"```json\\n{\\"ok\\":true}\\n```\\nExtra trailing commentary\\n```json\\n{\\"ok\\":false}\\n```"}}\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    ));
    const multiFence = await invokeSiwcJson({ session: session(), modelId: 'synthetic-model', prompt: 'test' });
    expect(multiFence).toMatchObject({ ok: false, errorCode: 'MALFORMED_MODEL_JSON' });
  });
});

