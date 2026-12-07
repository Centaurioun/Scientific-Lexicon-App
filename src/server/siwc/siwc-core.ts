import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const SIWC_AUTHORIZE_URL = 'https://auth.openai.com/api/accounts/authorize';
export const SIWC_TOKEN_URL = 'https://auth.openai.com/api/accounts/oauth/token';
export const SIWC_MODELS_URL = 'https://api.openai.com/v1/models';
export const SIWC_RESPONSES_URL = 'https://api.openai.com/v1/responses';
export const SIWC_RESOURCE = 'https://api.openai.com/v1';
export const SIWC_DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
export const SIWC_CALLBACK_PATH = '/auth/callback';
export const SIWC_REQUESTED_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  'chatgpt.tokens.use.direct',
] as const;

const AUTH_ATTEMPT_TTL_MS = 10 * 60 * 1000;

export interface PendingSiwcAuthorization {
  readonly state: string;
  readonly nonce: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly accountRef: string | null;
  readonly clientId: string;
  readonly isRegistration: boolean;
  readonly createdAtMs: number;
}

export interface SiwcAuthorizationInput {
  readonly redirectUri: string;
  readonly hostId: string;
  readonly agentName: string;
  readonly accountRef: string | null;
  readonly issuedClientId: string | null;
  readonly now?: number;
}

export interface SiwcCallbackResult {
  readonly ok: true;
  readonly code: string;
  readonly issuedClientId: string;
  readonly accountRef: string | null;
  readonly redirectUri: string;
  readonly codeVerifier: string;
  readonly nonce: string;
  readonly isRegistration: boolean;
}

export type SiwcCallbackFailure =
  | { readonly ok: false; readonly errorCode: 'STATE_MISMATCH' }
  | { readonly ok: false; readonly errorCode: 'AUTHORIZATION_DENIED' }
  | { readonly ok: false; readonly errorCode: 'CALLBACK_INVALID' }
  | { readonly ok: false; readonly errorCode: 'CLIENT_ID_MISMATCH' }
  | { readonly ok: false; readonly errorCode: 'REGISTRATION_INCOMPLETE' }
  | { readonly ok: false; readonly errorCode: 'AUTHORIZATION_EXPIRED' };

export function createSiwcAuthorization(input: SiwcAuthorizationInput): {
  readonly pending: PendingSiwcAuthorization;
  readonly authorizationUrl: string;
} {
  const isRegistration = input.issuedClientId === null;
  const codeVerifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  const pending: PendingSiwcAuthorization = {
    state: randomBytes(32).toString('base64url'),
    nonce: randomBytes(32).toString('base64url'),
    codeVerifier,
    redirectUri: input.redirectUri,
    accountRef: input.accountRef,
    clientId: input.issuedClientId ?? SIWC_DYNAMIC_CLIENT_ID,
    isRegistration,
    createdAtMs: input.now ?? Date.now(),
  };

  const url = new URL(SIWC_AUTHORIZE_URL);
  const params = url.searchParams;
  params.set('client_id', pending.clientId);
  if (isRegistration) params.set('agent_name_hint', input.agentName);
  params.set('ext_agent_host_id', input.hostId);
  params.set('response_type', 'code');
  params.set('redirect_uri', input.redirectUri);
  params.set('scope', SIWC_REQUESTED_SCOPES.join(' '));
  params.set('resource', SIWC_RESOURCE);
  params.set('state', pending.state);
  params.set('nonce', pending.nonce);
  params.set('code_challenge_method', 'S256');
  params.set('code_challenge', codeChallenge);

  return { pending, authorizationUrl: url.toString() };
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left, 'utf8');
  const rightBytes = Buffer.from(right, 'utf8');
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

export function validateSiwcCallback(params: {
  readonly query: URLSearchParams;
  readonly pending: PendingSiwcAuthorization;
  readonly now?: number;
}): SiwcCallbackResult | SiwcCallbackFailure {
  const { pending } = params;
  const now = params.now ?? Date.now();
  if (now - pending.createdAtMs > AUTH_ATTEMPT_TTL_MS || now < pending.createdAtMs) {
    return { ok: false, errorCode: 'AUTHORIZATION_EXPIRED' };
  }

  const returnedState = params.query.get('state') ?? '';
  if (!returnedState || !constantTimeEqual(returnedState, pending.state)) {
    return { ok: false, errorCode: 'STATE_MISMATCH' };
  }

  const oauthError = params.query.get('error');
  if (oauthError) {
    return { ok: false, errorCode: 'AUTHORIZATION_DENIED' };
  }

  const code = params.query.get('code') ?? '';
  const returnedClientId = params.query.get('client_id');
  if (!code || code.length > 4096 || /[\u0000-\u001f\u007f]/.test(code)) {
    return { ok: false, errorCode: 'CALLBACK_INVALID' };
  }

  if (pending.isRegistration) {
    if (!returnedClientId || returnedClientId === SIWC_DYNAMIC_CLIENT_ID) {
      return { ok: false, errorCode: 'REGISTRATION_INCOMPLETE' };
    }
    if (returnedClientId.length > 200 || /[^a-zA-Z0-9._-]/.test(returnedClientId)) {
      return { ok: false, errorCode: 'CALLBACK_INVALID' };
    }
  } else if (returnedClientId && returnedClientId !== pending.clientId) {
    return { ok: false, errorCode: 'CLIENT_ID_MISMATCH' };
  }

  return {
    ok: true,
    code,
    issuedClientId: returnedClientId ?? pending.clientId,
    accountRef: pending.accountRef,
    redirectUri: pending.redirectUri,
    codeVerifier: pending.codeVerifier,
    nonce: pending.nonce,
    isRegistration: pending.isRegistration,
  };
}

export function parseGrantedScopes(scope: unknown): ReadonlySet<string> {
  if (typeof scope !== 'string') return new Set();
  return new Set(scope.trim().split(/\s+/).filter(Boolean));
}

export function hasChatgptPlanScope(scopes: ReadonlySet<string>): boolean {
  return scopes.has('chatgpt.tokens.use.direct');
}

export interface SiwcListedModel {
  readonly id: string;
  readonly displayName: string;
}

export function filterSiwcListedModels(value: unknown): SiwcListedModel[] {
  if (typeof value !== 'object' || value === null) return [];
  const models = (value as { models?: unknown }).models;
  if (!Array.isArray(models)) return [];
  const out: SiwcListedModel[] = [];
  const seen = new Set<string>();
  for (const item of models) {
    if (typeof item !== 'object' || item === null) continue;
    const model = item as { slug?: unknown; display_name?: unknown; visibility?: unknown };
    if (model.visibility !== 'list') continue;
    if (
      typeof model.slug !== 'string' ||
      model.slug.length < 1 ||
      model.slug.length > 160 ||
      /[^a-zA-Z0-9._:-]/.test(model.slug) ||
      typeof model.display_name !== 'string' ||
      model.display_name.length < 1 ||
      model.display_name.length > 160
    ) {
      continue;
    }
    if (seen.has(model.slug)) continue;
    seen.add(model.slug);
    out.push({ id: model.slug, displayName: model.display_name });
  }
  return out;
}

export interface SiwcSseResult {
  readonly text: string;
  readonly completed: boolean;
  readonly failed: boolean;
  readonly incomplete: boolean;
  readonly errorCode: string | null;
}

function responseOutputText(response: unknown): string {
  if (typeof response !== 'object' || response === null) return '';
  const candidate = response as {
    output_text?: unknown;
    output?: unknown;
  };
  if (typeof candidate.output_text === 'string') return candidate.output_text;
  if (!Array.isArray(candidate.output)) return '';
  const texts: string[] = [];
  for (const item of candidate.output) {
    if (typeof item !== 'object' || item === null) continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (
        typeof part === 'object' &&
        part !== null &&
        (part as { type?: unknown }).type === 'output_text' &&
        typeof (part as { text?: unknown }).text === 'string'
      ) {
        texts.push((part as { text: string }).text);
      }
    }
  }
  return texts.join('');
}

export function parseSiwcSseEvents(events: readonly { event?: string; data: string }[]): SiwcSseResult {
  let text = '';
  let completed = false;
  let failed = false;
  let incomplete = false;
  let errorCode: string | null = null;

  for (const entry of events) {
    let payload: unknown;
    try {
      payload = JSON.parse(entry.data);
    } catch {
      return { text: '', completed: false, failed: true, incomplete: false, errorCode: 'MALFORMED_SSE_EVENT' };
    }
    if (typeof payload !== 'object' || payload === null) {
      return { text: '', completed: false, failed: true, incomplete: false, errorCode: 'MALFORMED_SSE_EVENT' };
    }
    const record = payload as Record<string, unknown>;
    const type = typeof record.type === 'string' ? record.type : entry.event;
    if (type === 'response.output_text.delta') {
      if (typeof record.delta !== 'string') {
        return { text: '', completed: false, failed: true, incomplete: false, errorCode: 'MALFORMED_SSE_EVENT' };
      }
      text += record.delta;
    } else if (type === 'response.completed') {
      completed = true;
      const terminalText = responseOutputText(record.response);
      if (!text && terminalText) text = terminalText;
    } else if (type === 'response.failed' || type === 'error') {
      failed = true;
      const error = record.error;
      if (typeof error === 'object' && error !== null && typeof (error as Record<string, unknown>).code === 'string') {
        errorCode = ((error as Record<string, unknown>).code as string).slice(0, 120);
      }
    } else if (type === 'response.incomplete') {
      incomplete = true;
    }
  }

  return { text, completed, failed, incomplete, errorCode };
}

export function parseSiwcSseText(raw: string): SiwcSseResult {
  const events: { event?: string; data: string }[] = [];
  let eventName: string | undefined;
  let dataLines: string[] = [];
  const flush = () => {
    if (dataLines.length > 0) events.push({ event: eventName, data: dataLines.join('\n') });
    eventName = undefined;
    dataLines = [];
  };
  for (const line of raw.split(/\r?\n/)) {
    if (line === '') {
      flush();
      continue;
    }
    if (line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') eventName = value;
    if (field === 'data') dataLines.push(value);
  }
  flush();
  return parseSiwcSseEvents(events);
}

export const SIWC_AUTH_ATTEMPT_TTL_MS = AUTH_ATTEMPT_TTL_MS;
