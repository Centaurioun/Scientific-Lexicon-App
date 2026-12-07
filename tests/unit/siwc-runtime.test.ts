import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureFreshSiwcCredentials, fetchSiwcModels, invokeSiwcJson } from '@/server/siwc/siwc-runtime';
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
    selectedModelId: null, pendingAuthorization: null, pendingAuthorizationEpoch: null,
    exchangeInFlight: false, accounts: [],
    activeOperations: new Set(),
  };
}

afterEach(() => vi.unstubAllGlobals());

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
});
