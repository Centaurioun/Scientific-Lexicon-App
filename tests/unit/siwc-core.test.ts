import { describe, expect, it } from 'vitest';
import {
  createSiwcAuthorization,
  filterSiwcListedModels,
  hasChatgptPlanScope,
  parseGrantedScopes,
  parseSiwcSseText,
  validateSiwcCallback,
} from '@/server/siwc/siwc-core';

describe('Sign in with ChatGPT core protocol', () => {
  it('creates a PKCE authorization URL with fixed official endpoints and required scopes', () => {
    const { pending, authorizationUrl } = createSiwcAuthorization({
      redirectUri: 'http://127.0.0.1:3000/auth/callback',
      hostId: 'urn:uuid:synthetic-host',
      agentName: 'TermForge',
      accountRef: null,
      issuedClientId: null,
      now: 100,
    });
    const url = new URL(authorizationUrl);
    expect(url.origin + url.pathname).toBe('https://auth.openai.com/api/accounts/authorize');
    expect(url.searchParams.get('client_id')).toBe('dynamic_agent_client');
    expect(url.searchParams.get('agent_name_hint')).toBe('TermForge');
    expect(url.searchParams.get('ext_agent_host_id')).toBe('urn:uuid:synthetic-host');
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:3000/auth/callback');
    expect(url.searchParams.get('resource')).toBe('https://api.openai.com/v1');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('state')).toBe(pending.state);
    expect(url.searchParams.get('nonce')).toBe(pending.nonce);
    expect(url.searchParams.get('scope')?.split(' ')).toEqual(
      expect.arrayContaining(['openid', 'profile', 'email', 'offline_access', 'resource.invoke', 'chatgpt.tokens.use.direct']),
    );
  });

  it('omits registration-only parameters for a saved issued client ID', () => {
    const { authorizationUrl, pending } = createSiwcAuthorization({
      redirectUri: 'http://127.0.0.1:3000/auth/callback',
      hostId: 'urn:uuid:synthetic-host',
      agentName: 'TermForge',
      accountRef: 'synthetic-account-ref',
      issuedClientId: 'oaiapp_synthetic_123',
      now: 100,
    });
    const url = new URL(authorizationUrl);
    expect(pending.isRegistration).toBe(false);
    expect(url.searchParams.get('client_id')).toBe('oaiapp_synthetic_123');
    expect(url.searchParams.has('agent_name_hint')).toBe(false);
  });

  it('requires state and a real issued client ID for first registration callbacks', () => {
    const { pending } = createSiwcAuthorization({
      redirectUri: 'http://127.0.0.1:3000/auth/callback',
      hostId: 'urn:uuid:synthetic-host',
      agentName: 'TermForge',
      accountRef: null,
      issuedClientId: null,
      now: 100,
    });
    const wrongState = validateSiwcCallback({
      pending,
      query: new URLSearchParams({ state: 'attacker-state', code: 'synthetic-code', client_id: 'oaiapp_fake' }),
      now: 200,
    });
    expect(wrongState).toEqual({ ok: false, errorCode: 'STATE_MISMATCH' });

    const missingClient = validateSiwcCallback({
      pending,
      query: new URLSearchParams({ state: pending.state, code: 'synthetic-code' }),
      now: 200,
    });
    expect(missingClient).toEqual({ ok: false, errorCode: 'REGISTRATION_INCOMPLETE' });

    const accepted = validateSiwcCallback({
      pending,
      query: new URLSearchParams({ state: pending.state, code: 'synthetic-code', client_id: 'oaiapp_issued_1' }),
      now: 200,
    });
    expect(accepted).toMatchObject({ ok: true, issuedClientId: 'oaiapp_issued_1', isRegistration: true });
  });

  it('does not allow a reauthorization callback to replace the saved client ID', () => {
    const { pending } = createSiwcAuthorization({
      redirectUri: 'http://127.0.0.1:3000/auth/callback',
      hostId: 'urn:uuid:synthetic-host',
      agentName: 'TermForge',
      accountRef: 'account-a',
      issuedClientId: 'oaiapp_account_a',
      now: 100,
    });
    expect(validateSiwcCallback({
      pending,
      query: new URLSearchParams({ state: pending.state, code: 'synthetic-code', client_id: 'oaiapp_account_b' }),
      now: 200,
    })).toEqual({ ok: false, errorCode: 'CLIENT_ID_MISMATCH' });
    expect(validateSiwcCallback({
      pending,
      query: new URLSearchParams({ state: pending.state, code: 'synthetic-code' }),
      now: 200,
    })).toMatchObject({ ok: true, issuedClientId: 'oaiapp_account_a', isRegistration: false });
  });

  it('treats explicit denial and expired state as failures before code exchange', () => {
    const { pending } = createSiwcAuthorization({
      redirectUri: 'http://127.0.0.1:3000/auth/callback',
      hostId: 'urn:uuid:synthetic-host',
      agentName: 'TermForge',
      accountRef: null,
      issuedClientId: null,
      now: 0,
    });
    expect(validateSiwcCallback({
      pending,
      query: new URLSearchParams({ state: pending.state, error: 'access_denied' }),
      now: 1,
    })).toEqual({ ok: false, errorCode: 'AUTHORIZATION_DENIED' });
    expect(validateSiwcCallback({
      pending,
      query: new URLSearchParams({ state: pending.state, code: 'synthetic-code', client_id: 'oaiapp_x' }),
      now: 600_001,
    })).toEqual({ ok: false, errorCode: 'AUTHORIZATION_EXPIRED' });
  });

  it('uses only visible account models and requires the explicit plan scope', () => {
    expect(filterSiwcListedModels({ models: [
      { slug: 'model-a', display_name: 'Model A', visibility: 'list' },
      { slug: 'model-hidden', display_name: 'Hidden', visibility: 'hidden' },
      { slug: '../bad', display_name: 'Bad', visibility: 'list' },
      { slug: 'model-a', display_name: 'Duplicate', visibility: 'list' },
    ] })).toEqual([{ id: 'model-a', displayName: 'Model A' }]);
    expect(hasChatgptPlanScope(parseGrantedScopes('openid profile offline_access'))).toBe(false);
    expect(hasChatgptPlanScope(parseGrantedScopes('openid chatgpt.tokens.use.direct'))).toBe(true);
  });

  it('accepts only a well-formed completed SSE response and rejects partial or failed output', () => {
    const completed = parseSiwcSseText([
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta","delta":"{\\"ok\\":true}"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{}}',
      '',
    ].join('\n'));
    expect(completed).toMatchObject({ text: '{"ok":true}', completed: true, failed: false });

    expect(parseSiwcSseText('event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"partial"}\n\n'))
      .toMatchObject({ completed: false, text: 'partial' });
    expect(parseSiwcSseText('event: response.failed\ndata: {"type":"response.failed","error":{"code":"subscription_sharing_usage_limit_exceeded"}}\n\n'))
      .toMatchObject({ failed: true, errorCode: 'subscription_sharing_usage_limit_exceeded' });
    expect(parseSiwcSseText('event: response.completed\ndata: not-json\n\n'))
      .toMatchObject({ failed: true, completed: false, errorCode: 'MALFORMED_SSE_EVENT' });
  });
});
