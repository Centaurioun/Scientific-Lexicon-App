import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE as removeRegistration } from '@/app/api/ai-auth/chatgpt/registrations/route';
import {
  removeSiwcAccountRegistration,
  resetSiwcMetadataCacheForTests,
  resolveSiwcMetadataPath,
  saveSiwcAccountRegistration,
} from '@/server/siwc/siwc-metadata';
import {
  getOrCreateSiwcSession,
  resetSiwcSessionsForTests,
} from '@/server/siwc/siwc-session-store';
import { resetSiwcRuntimeCachesForTests } from '@/server/siwc/siwc-runtime';

const accountRef = '550e8400-e29b-41d4-a716-446655440000';
const activeAccountRef = 'c760f047-60df-4c2f-b935-6e384c748650';
const pendingAccountRef = '6d39c6a1-28a5-49ac-b02f-a9deca55c278';
let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'termforge-registration-removal-'));
  vi.stubEnv('HOME', root);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetSiwcSessionsForTests();
  resetSiwcMetadataCacheForTests();
  resetSiwcRuntimeCachesForTests();
  await rm(root, { recursive: true, force: true });
});

describe('local SIWC registration removal', () => {
  it('removes saved metadata, aborts the active account session, and attempts official revocation', async () => {
    vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
    vi.stubEnv('NODE_ENV', 'development');

    await saveSiwcAccountRegistration({
      accountRef,
      subject: 'opaque-subject',
      clientId: 'oaiapp_registered_synthetic',
      lastValidatedAt: new Date().toISOString(),
    });
    const created = getOrCreateSiwcSession(new Request('http://127.0.0.1:3000/'));
    created.session.credentialEpoch = 3;
    created.session.credentials = {
      accountRef,
      subject: 'opaque-subject',
      clientId: 'oaiapp_registered_synthetic',
      accessToken: 'synthetic-access-token',
      refreshToken: 'synthetic-refresh-token',
      idToken: 'synthetic-id-token',
      scopes: new Set(['openid', 'offline_access', 'chatgpt.tokens.use.direct']),
      expiresAtMs: Date.now() + 60_000,
      credentialEpoch: 3,
      models: [],
      modelsFetchedAt: null,
      lastSuccessAt: null,
    };
    const activeOperation = new AbortController();
    created.session.activeOperations.add(activeOperation);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('.well-known/openid-configuration')) {
        return new Response(JSON.stringify({
          issuer: 'https://auth.openai.com',
          jwks_uri: 'https://auth.openai.com/.well-known/jwks.json',
          revocation_endpoint: 'https://auth.openai.com/oauth/revoke',
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const cookie = created.setCookie!.split(';', 1)[0]!;
    const response = await removeRegistration(new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/registrations', {
      method: 'DELETE',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
        'x-termforge-local-model-request': '1',
        cookie,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ accountRef }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      removed: true,
      disconnected: true,
      revocationAttempted: true,
      revocationConfirmed: true,
    });
    expect(created.session.credentials).toBeNull();
    expect(activeOperation.signal.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const metadata = JSON.parse(await readFile(resolveSiwcMetadataPath(), 'utf8')) as { accounts: unknown[] };
    expect(metadata.accounts).toEqual([]);
  });

  it('rejects malformed removal requests before touching the local registration store', async () => {
    vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
    vi.stubEnv('NODE_ENV', 'development');
    const response = await removeRegistration(new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/registrations', {
      method: 'DELETE',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
        'x-termforge-local-model-request': '1',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ accountRef: '../../outside' }),
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ errorCode: 'INVALID_ACCOUNT_SELECTION' });
  });

  it('serializes concurrent registration mutations and preserves a newer same-account save', async () => {
    const original = await saveSiwcAccountRegistration({
      accountRef: pendingAccountRef,
      subject: 'pending-subject',
      clientId: 'oaiapp_pending',
      lastValidatedAt: '2026-12-08T00:00:00.000Z',
    });

    await Promise.all([
      removeSiwcAccountRegistration(pendingAccountRef),
      saveSiwcAccountRegistration({
        accountRef: activeAccountRef,
        subject: 'active-subject',
        clientId: 'oaiapp_active',
        lastValidatedAt: '2026-12-08T00:00:01.000Z',
      }),
      saveSiwcAccountRegistration({
        accountRef: accountRef,
        subject: 'third-subject',
        clientId: 'oaiapp_third',
        lastValidatedAt: '2026-12-08T00:00:02.000Z',
      }),
    ]);

    const replacement = await saveSiwcAccountRegistration({
      accountRef: pendingAccountRef,
      subject: 'pending-subject',
      clientId: 'oaiapp_pending',
      lastValidatedAt: '2026-12-08T00:00:03.000Z',
    });
    await removeSiwcAccountRegistration(pendingAccountRef, original);

    const metadata = JSON.parse(await readFile(resolveSiwcMetadataPath(), 'utf8')) as {
      accounts: { accountRef: string; subject: string; lastValidatedAt: string }[];
    };
    expect(metadata.accounts).toHaveLength(3);
    expect(metadata.accounts.map((entry) => entry.subject).sort()).toEqual([
      'active-subject', 'pending-subject', 'third-subject',
    ]);
    expect(metadata.accounts.find((entry) => entry.accountRef === replacement.accountRef)?.lastValidatedAt)
      .toBe(replacement.lastValidatedAt);
  });

  it('invalidates a consumed in-flight sign-in without clearing the active ChatGPT account', async () => {
    vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
    vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
    vi.stubEnv('NODE_ENV', 'development');
    await saveSiwcAccountRegistration({ accountRef: activeAccountRef, subject: 'active-subject', clientId: 'oaiapp_active', lastValidatedAt: new Date().toISOString() });
    await saveSiwcAccountRegistration({ accountRef: pendingAccountRef, subject: 'pending-subject', clientId: 'oaiapp_pending', lastValidatedAt: new Date().toISOString() });

    const created = getOrCreateSiwcSession(new Request('http://127.0.0.1:3000/'));
    created.session.accounts = [
      { accountRef: activeAccountRef, subject: 'active-subject', clientId: 'oaiapp_active', firstRegisteredAt: new Date().toISOString(), lastValidatedAt: new Date().toISOString() },
      { accountRef: pendingAccountRef, subject: 'pending-subject', clientId: 'oaiapp_pending', firstRegisteredAt: new Date().toISOString(), lastValidatedAt: new Date().toISOString() },
    ];
    created.session.credentialEpoch = 5;
    created.session.credentials = {
      accountRef: activeAccountRef,
      subject: 'active-subject',
      clientId: 'oaiapp_active',
      accessToken: 'synthetic-active-access-token',
      refreshToken: 'synthetic-active-refresh-token',
      idToken: 'synthetic-active-id-token',
      scopes: new Set(['openid', 'offline_access', 'chatgpt.tokens.use.direct']),
      expiresAtMs: Date.now() + 60_000,
      credentialEpoch: 5,
      models: [],
      modelsFetchedAt: null,
      lastSuccessAt: null,
    };
    // The callback has already consumed pendingAuthorization and entered the
    // token exchange. Forget must still identify and invalidate this attempt.
    created.session.pendingAuthorization = null;
    created.session.pendingAuthorizationEpoch = null;
    created.session.authorizationAttemptAccountRef = null;
    created.session.authorizationAttemptSubject = 'pending-subject';
    created.session.exchangeInFlight = true;
    const activeOperation = new AbortController();
    created.session.activeOperations.add(activeOperation);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const cookie = created.setCookie!.split(';', 1)[0]!;

    const response = await removeRegistration(new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/registrations', {
      method: 'DELETE',
      headers: {
        host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'sec-fetch-site': 'same-origin',
        'x-termforge-local-model-request': '1', cookie, 'content-type': 'application/json',
      },
      body: JSON.stringify({ accountRef: pendingAccountRef }),
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      removed: true,
      disconnected: false,
      signInCancelled: true,
      revocationAttempted: false,
    });
    expect(created.session.credentials?.accountRef).toBe(activeAccountRef);
    expect(created.session.pendingAuthorization).toBeNull();
    expect(created.session.authorizationAttemptGeneration).toBe(1);
    expect(created.session.authorizationAttemptAccountRef).toBeNull();
    expect(created.session.authorizationAttemptSubject).toBeNull();
    expect(activeOperation.signal.aborted).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    const metadata = JSON.parse(await readFile(resolveSiwcMetadataPath(), 'utf8')) as { accounts: { accountRef: string }[] };
    expect(metadata.accounts.map((item) => item.accountRef)).toEqual([activeAccountRef]);
  });
});
