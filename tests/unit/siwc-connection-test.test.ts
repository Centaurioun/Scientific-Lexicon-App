import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as status } from '@/app/api/ai-auth/chatgpt/status/route';
import { POST as testConnection } from '@/app/api/ai-auth/chatgpt/test/route';
import { fetchSiwcModels, invokeSiwcJson } from '@/server/siwc/siwc-runtime';
import { clearSiwcSession, getOrCreateSiwcSession, resetSiwcSessionsForTests } from '@/server/siwc/siwc-session-store';

vi.mock('@/server/siwc/siwc-metadata', () => ({
  loadOrInitializeSiwcMetadata: async () => ({ accounts: [] }),
}));

afterEach(() => {
  resetSiwcSessionsForTests();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function setup() {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
  vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
  vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
  vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
  const origin = 'http://127.0.0.1:3000';
  const base = origin + '/api/ai-auth/chatgpt/';
  const { session, setCookie } = getOrCreateSiwcSession(new Request(base + 'status'));
  session.credentials = {
    accountRef: 'synthetic-account', subject: 'synthetic-subject', clientId: 'synthetic-client',
    accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh', idToken: 'synthetic-id',
    scopes: new Set(['chatgpt.tokens.use.direct']), expiresAtMs: Date.now() + 3_600_000,
    credentialEpoch: session.credentialEpoch, lastSuccessAt: null,
    models: [{ id: 'synthetic-model', displayName: 'Synthetic' }], modelsFetchedAt: new Date().toISOString(),
  };
  const headers = {
    host: '127.0.0.1:3000', origin, 'sec-fetch-site': 'same-origin', 'x-termforge-local-model-request': '1',
    cookie: setCookie!.split(';')[0]!, 'content-type': 'application/json',
  };
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchMock);
  return {
    session, fetchMock,
    test: () => testConnection(new Request(base + 'test', { method: 'POST', headers, body: JSON.stringify({ modelId: 'synthetic-model' }) })),
    connection: async () => (await (await status(new Request(base + 'status', { headers }))).json()).connection,
  };
}

function completed(output: object) {
  const event = { type: 'response.completed', response: { output_text: JSON.stringify(output) } };
  return new Response('event: response.completed\ndata: ' + JSON.stringify(event) + '\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  });
}

describe('local ChatGPT connection test receipt', () => {
  it('does not mistake a completed JSON request for a successful connection test', async () => {
    const { fetchMock, test, connection } = setup();
    fetchMock.mockResolvedValueOnce(completed({ termforge_connection_test: 'wrong' }));
    const result = await test();
    expect(result.status).toBe(502);
    expect(await result.json()).toMatchObject({ errorCode: 'TEST_RESPONSE_MISMATCH' });
    expect(await connection()).toMatchObject({
      lastSuccessfulRequestIso: expect.any(String), lastSuccessfulTestIso: null, selectedModelId: null,
    });
  });

  it('keeps the verified time separate from subsequent calls and clears it on disconnect', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { session, fetchMock, test, connection } = setup();
    fetchMock.mockResolvedValueOnce(completed({ termforge_connection_test: 'ok' }));
    const tested = new Date().toISOString();
    expect(await (await test()).json()).toEqual({ ok: true, completed: true });
    vi.setSystemTime(Date.now() + 3_000);
    fetchMock.mockResolvedValueOnce(completed({ result: 'synthetic' }));
    expect((await invokeSiwcJson({ session, modelId: 'synthetic-model', prompt: 'Synthetic' })).ok).toBe(true);
    expect(await connection()).toMatchObject({
      lastSuccessfulRequestIso: new Date().toISOString(), lastSuccessfulTestIso: tested, selectedModelId: 'synthetic-model',
    });
    clearSiwcSession(session);
    expect(await connection()).toMatchObject({ lastSuccessfulTestIso: null, selectedModelId: null });
  });

  it('discards an in-flight test if catalogue refresh removes the model', async () => {
    const { session, fetchMock, test, connection } = setup();
    let finish!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => { finish = resolve; }));
    const pending = test();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    fetchMock.mockResolvedValueOnce(Response.json({ models: [] }));
    expect((await fetchSiwcModels(session)).ok).toBe(true);
    finish(completed({ termforge_connection_test: 'ok' }));
    const result = await pending;
    expect(result.status).toBe(409);
    expect(await result.json()).toMatchObject({ errorCode: 'MODEL_NOT_IN_ACCOUNT_CATALOG' });
    expect(await connection()).toMatchObject({ lastSuccessfulTestIso: null, selectedModelId: null });
  });

  it('clears the tested model and receipt if it leaves the account catalogue', async () => {
    const { session, fetchMock, test, connection } = setup();
    fetchMock.mockResolvedValueOnce(completed({ termforge_connection_test: 'ok' }));
    expect((await test()).status).toBe(200);
    fetchMock.mockResolvedValueOnce(Response.json({ models: [] }));
    expect((await fetchSiwcModels(session)).ok).toBe(true);
    expect(await connection()).toMatchObject({ models: [], lastSuccessfulTestIso: null, selectedModelId: null });
  });
});
