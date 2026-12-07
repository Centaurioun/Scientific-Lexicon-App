import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as siwcCallbackGet } from '@/app/auth/callback/route';
import {
  clearSiwcSession,
  findSiwcSession,
  getOrCreateSiwcSession,
  invalidateSiwcAuthorizationForAccount,
  isLocalSiwcRuntimeAvailable,
  resetSiwcSessionsForTests,
  verifyLocalSiwcCallbackRequest,
  verifyLocalSiwcRequest,
} from '@/server/siwc/siwc-session-store';

afterEach(() => {
  resetSiwcSessionsForTests();
  vi.unstubAllEnvs();
});

function setLocalEnv() {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('TERMFORGE_LOCAL_SIWC_ENABLED', 'true');
  vi.stubEnv('TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE', 'true');
  vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_HOST', '127.0.0.1');
  vi.stubEnv('TERMFORGE_LOCAL_MODEL_BIND_PORT', '3000');
}

describe('local SIWC session boundary', () => {
  it('allows only the development loopback runtime and denies production or hosted markers', () => {
    setLocalEnv();
    expect(isLocalSiwcRuntimeAvailable()).toBe(true);
    vi.stubEnv('VERCEL', '1');
    expect(isLocalSiwcRuntimeAvailable()).toBe(false);
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('NODE_ENV', 'production');
    expect(isLocalSiwcRuntimeAvailable()).toBe(false);
  });

  it('sets a cryptographically random HttpOnly Lax cookie required by the OAuth top-level callback', () => {
    setLocalEnv();
    const first = getOrCreateSiwcSession(new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/status'));
    const second = getOrCreateSiwcSession(new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/status'));
    expect(first.setCookie).toMatch(/HttpOnly/);
    expect(first.setCookie).toMatch(/SameSite=Lax/);
    expect(first.setCookie).not.toMatch(/Secure/);
    expect(first.session.id).not.toBe(second.session.id);
    const cookieRequest = new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/start', {
      headers: { cookie: first.setCookie!.split(';')[0]! },
    });
    expect(findSiwcSession(cookieRequest)?.id).toBe(first.session.id);
  });

  it('requires the same-origin local guard for mutations and exact loopback callback host', () => {
    setLocalEnv();
    const mutation = new Request('http://127.0.0.1:3000/api/ai-auth/chatgpt/disconnect', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
        'x-termforge-local-model-request': '1',
      },
    });
    expect(verifyLocalSiwcRequest(mutation, true).ok).toBe(true);
    const normalizedInternalUrl = new Request('http://localhost:3000/api/ai-auth/chatgpt/disconnect', {
      method: 'POST',
      headers: {
        host: '127.0.0.1:3000',
        origin: 'http://127.0.0.1:3000',
        'sec-fetch-site': 'same-origin',
        'x-termforge-local-model-request': '1',
      },
    });
    expect(verifyLocalSiwcRequest(normalizedInternalUrl, true).ok).toBe(true);
    const callback = new Request('http://localhost:3000/auth/callback', { headers: { host: '127.0.0.1:3000' } });
    expect(verifyLocalSiwcCallbackRequest(callback).ok).toBe(true);
    const hostileCallback = new Request('http://127.0.0.1:3000/auth/callback', { headers: { host: 'attacker.example' } });
    expect(verifyLocalSiwcCallbackRequest(hostileCallback)).toMatchObject({ ok: false, errorCode: 'CALLBACK_HOST_REJECTED' });
    const hostileOrigin = new Request('http://localhost:3000/auth/callback', {
      headers: { host: '127.0.0.1:3000', origin: 'https://attacker.example' },
    });
    expect(verifyLocalSiwcCallbackRequest(hostileOrigin)).toMatchObject({ ok: false, errorCode: 'CALLBACK_HOST_REJECTED' });
  });

  it('redirects callback outcomes to canonical 127.0.0.1 after framework URL normalization', async () => {
    setLocalEnv();
    const response = await siwcCallbackGet(new Request('http://localhost:3000/auth/callback?state=synthetic', {
      headers: { host: '127.0.0.1:3000' },
    }));
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('http://127.0.0.1:3000/settings?chatgpt=expired');
  });

  it('clears credential, selected model, and pending OAuth state on disconnect', () => {
    setLocalEnv();
    const { session } = getOrCreateSiwcSession(new Request('http://127.0.0.1:3000/'));
    session.selectedModelId = 'synthetic-model';
    session.pendingAuthorization = { state: 'state' } as never;
    session.credentials = { accountRef: 'ref' } as never;
    clearSiwcSession(session);
    expect(session.credentials).toBeNull();
    expect(session.selectedModelId).toBeNull();
    expect(session.pendingAuthorization).toBeNull();
    expect(session.credentialEpoch).toBe(1);
  });

  it('clears exchangeInFlight when invalidating an in-flight account authorization', () => {
    setLocalEnv();
    const { session } = getOrCreateSiwcSession(new Request('http://127.0.0.1:3000/'));
    session.exchangeInFlight = true;
    session.authorizationAttemptAccountRef = 'acct-1';
    session.authorizationAttemptSubject = 'subj-1';
    const initialGeneration = session.authorizationAttemptGeneration;

    expect(invalidateSiwcAuthorizationForAccount(session, 'acct-1')).toBe(true);
    expect(session.exchangeInFlight).toBe(false);
    expect(session.authorizationAttemptAccountRef).toBeNull();
    expect(session.authorizationAttemptSubject).toBeNull();
    expect(session.authorizationAttemptGeneration).toBe(initialGeneration + 1);
  });
});
