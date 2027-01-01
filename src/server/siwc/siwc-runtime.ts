import { createPublicKey, randomUUID, verify as verifySignature } from 'node:crypto';
import { removeSiwcAccountRegistration, saveSiwcAccountRegistration } from './siwc-metadata';
import {
  filterSiwcListedModels,
  hasChatgptPlanScope,
  parseGrantedScopes,
  parseSiwcSseText,
  SIWC_CALLBACK_PATH,
  SIWC_MODELS_URL,
  SIWC_RESOURCE,
  SIWC_RESPONSES_URL,
  SIWC_TOKEN_URL,
  validateSiwcCallback,
  type SiwcListedModel,
} from './siwc-core';
import type { SiwcLocalSession, SiwcRamCredentials } from './siwc-session-store';
import { beginSiwcOperation, clearSiwcTestResult, invalidateSiwcOperations } from './siwc-session-store';

const DISCOVERY_URL = 'https://auth.openai.com/.well-known/openid-configuration';
const MAX_JSON_RESPONSE_BYTES = 128 * 1024;
const MAX_MODELS_JSON_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_SSE_RESPONSE_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
const INFERENCE_TIMEOUT_MS = 180_000;
const ACCESS_TOKEN_REFRESH_SKEW_MS = 60_000;
const staleRefreshRevocations = new WeakMap<SiwcRamCredentials, Promise<boolean>>();

interface OpenIdConfiguration {
  readonly issuer: string;
  readonly jwks_uri: string;
  readonly revocation_endpoint?: string;
}

interface JsonFetchResult {
  readonly ok: true;
  readonly status: number;
  readonly data: Record<string, unknown>;
  readonly headers: Headers;
}

interface SafeFetchFailure {
  readonly ok: false;
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

type FetchJsonResult = JsonFetchResult | SafeFetchFailure;

interface ValidatedIdentity {
  readonly subject: string;
}

let openIdConfiguration: OpenIdConfiguration | null = null;
let openIdConfigurationExpiresAt = 0;
let cachedJwks: readonly Record<string, unknown>[] = [];
let cachedJwksExpiresAt = 0;
const refreshPromises = new Map<SiwcRamCredentials, Promise<SiwcRamCredentials>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeProviderCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length < 1) return null;
  return /^[a-zA-Z0-9_.-]{1,120}$/.test(value) ? value : 'PROVIDER_ERROR';
}

function createTimedSignal(
  requestSignal?: AbortSignal,
  timeoutMs = FETCH_TIMEOUT_MS,
): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Provider request timed out.')), timeoutMs);
  const abortFromRequest = () => controller.abort(requestSignal?.reason);
  if (requestSignal?.aborted) abortFromRequest();
  else requestSignal?.addEventListener('abort', abortFromRequest, { once: true });
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      requestSignal?.removeEventListener('abort', abortFromRequest);
    },
  };
}

async function readResponseTextBounded(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let totalBytes = 0;
  let result = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error('Provider response exceeded its size limit.');
    }
    result += decoder.decode(value, { stream: true });
  }
  result += decoder.decode();
  return result;
}

async function fetchJson(
  url: string,
  init: RequestInit,
  maxBytes = MAX_JSON_RESPONSE_BYTES,
): Promise<FetchJsonResult> {
  const timed = createTimedSignal(init.signal ?? undefined);
  try {
    const response = await fetch(url, {
      ...init,
      signal: timed.signal,
      redirect: 'error',
      cache: 'no-store',
    });
    const text = await readResponseTextBounded(response, maxBytes);
    let data: unknown;
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      return { ok: false, status: response.status, code: 'NON_JSON_RESPONSE', message: 'Provider returned an unreadable response.' };
    }
    if (!isRecord(data)) {
      return { ok: false, status: response.status, code: 'INVALID_RESPONSE', message: 'Provider returned an invalid response.' };
    }
    if (!response.ok) {
      const nestedError = isRecord(data.error) ? data.error : data;
      const code = safeProviderCode(nestedError.code) ?? `HTTP_${response.status}`;
      return {
        ok: false,
        status: response.status,
        code,
        message: response.status === 401 || response.status === 403
          ? 'OpenAI did not authorize this request. Check the selected account and granted plan permission.'
          : `OpenAI request was not completed (HTTP ${response.status}).`,
      };
    }
    return { ok: true, status: response.status, data, headers: response.headers };
  } catch (error) {
    return {
      ok: false,
      status: 502,
      code: timed.signal.aborted ? 'REQUEST_INTERRUPTED' : 'PROVIDER_UNREACHABLE',
      message: timed.signal.aborted
        ? 'OpenAI request was interrupted or timed out; no automatic retry was made.'
        : 'OpenAI could not be reached. Check the network and try again.',
    };
  } finally {
    timed.clear();
  }
}

async function getOpenIdConfiguration(): Promise<OpenIdConfiguration> {
  if (openIdConfiguration && openIdConfigurationExpiresAt > Date.now()) return openIdConfiguration;
  const response = await fetchJson(DISCOVERY_URL, { method: 'GET', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Could not load OpenAI identity verification metadata.');
  const issuer = response.data.issuer;
  const jwksUri = response.data.jwks_uri;
  const revocationEndpoint = response.data.revocation_endpoint;
  if (issuer !== 'https://auth.openai.com' || typeof jwksUri !== 'string') {
    throw new Error('OpenAI identity metadata failed issuer or JWKS validation.');
  }
  const jwksUrl = new URL(jwksUri);
  if (jwksUrl.protocol !== 'https:' || jwksUrl.origin !== 'https://auth.openai.com') {
    throw new Error('OpenAI identity metadata contains a disallowed JWKS origin.');
  }
  let revocationUrl: string | undefined;
  if (typeof revocationEndpoint === 'string') {
    const parsed = new URL(revocationEndpoint);
    if (parsed.protocol === 'https:' && parsed.origin === 'https://auth.openai.com') {
      revocationUrl = parsed.toString();
    }
  }
  openIdConfiguration = {
    issuer,
    jwks_uri: jwksUrl.toString(),
    ...(revocationUrl ? { revocation_endpoint: revocationUrl } : {}),
  };
  openIdConfigurationExpiresAt = Date.now() + 60 * 60 * 1000;
  return openIdConfiguration;
}

async function getOpenAiJwks(): Promise<readonly Record<string, unknown>[]> {
  if (cachedJwks.length > 0 && cachedJwksExpiresAt > Date.now()) return cachedJwks;
  const configuration = await getOpenIdConfiguration();
  const response = await fetchJson(configuration.jwks_uri, { method: 'GET', headers: { Accept: 'application/json' } });
  if (!response.ok || !Array.isArray(response.data.keys)) {
    throw new Error('OpenAI identity signing keys could not be loaded.');
  }
  const keys = response.data.keys.filter(isRecord);
  if (keys.length === 0 || keys.length > 50) throw new Error('OpenAI identity signing keys failed validation.');
  cachedJwks = keys;
  cachedJwksExpiresAt = Date.now() + 60 * 60 * 1000;
  return cachedJwks;
}

function base64UrlJson(value: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function validateIdToken(
  idToken: string,
  params: { readonly clientId: string; readonly nonce?: string },
): Promise<ValidatedIdentity> {
  if (idToken.length > 32_000) throw new Error('OpenAI ID token exceeded its size limit.');
  const segments = idToken.split('.');
  if (segments.length !== 3 || segments.some((segment) => !segment)) throw new Error('OpenAI ID token is malformed.');
  const header = base64UrlJson(segments[0]!);
  const claims = base64UrlJson(segments[1]!);
  if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') {
    throw new Error('OpenAI ID token signing metadata is invalid.');
  }
  const jwks = await getOpenAiJwks();
  const key = jwks.find((candidate) => candidate.kid === header.kid && candidate.kty === 'RSA' && candidate.alg === 'RS256');
  if (!key) throw new Error('OpenAI ID token signing key was not found.');
  let publicKey;
  try {
    publicKey = createPublicKey({ key, format: 'jwk' });
  } catch {
    throw new Error('OpenAI ID token public key failed validation.');
  }
  const validSignature = verifySignature(
    'RSA-SHA256',
    Buffer.from(`${segments[0]}.${segments[1]}`, 'ascii'),
    publicKey,
    Buffer.from(segments[2]!, 'base64url'),
  );
  if (!validSignature) throw new Error('OpenAI ID token signature is invalid.');

  const nowSeconds = Math.floor(Date.now() / 1000);
  const audience = claims.aud;
  const audienceMatches = typeof audience === 'string'
    ? audience === params.clientId
    : Array.isArray(audience) && audience.includes(params.clientId);
  if (
    claims.iss !== 'https://auth.openai.com' ||
    !audienceMatches ||
    (Array.isArray(audience) && audience.length > 1 && claims.azp !== params.clientId) ||
    typeof claims.exp !== 'number' ||
    claims.exp <= nowSeconds ||
    typeof claims.sub !== 'string' ||
    claims.sub.length < 1 ||
    claims.sub.length > 512 ||
    /[\u0000-\u001f\u007f]/.test(claims.sub) ||
    (params.nonce !== undefined && claims.nonce !== params.nonce)
  ) {
    throw new Error('OpenAI ID token claims did not match the pending account authorization.');
  }
  return { subject: claims.sub };
}

async function exchangeAuthorizationCode(params: {
  readonly code: string;
  readonly clientId: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
}): Promise<FetchJsonResult> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: params.clientId,
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: params.redirectUri,
    resource: SIWC_RESOURCE,
  });
  return fetchJson(SIWC_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
  });
}

function tokenValues(data: Record<string, unknown>, previous?: SiwcRamCredentials): {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly idToken: string;
  readonly expiresAtMs: number;
  readonly scopes: ReadonlySet<string>;
} {
  const accessToken = data.access_token;
  const refreshToken = data.refresh_token ?? previous?.refreshToken;
  const idToken = data.id_token ?? previous?.idToken;
  const expiresIn = data.expires_in;
  if (
    typeof accessToken !== 'string' || accessToken.length < 1 || accessToken.length > 16_384 ||
    typeof refreshToken !== 'string' || refreshToken.length < 1 || refreshToken.length > 16_384 ||
    typeof idToken !== 'string' || idToken.length < 1 || idToken.length > 32_000 ||
    data.token_type !== 'Bearer' ||
    typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn < 30 || expiresIn > 86_400
  ) {
    throw new Error('OpenAI token response failed required credential validation.');
  }
  const scopes = typeof data.scope === 'string' ? parseGrantedScopes(data.scope) : previous?.scopes ?? new Set<string>();
  return { accessToken, refreshToken, idToken, expiresAtMs: Date.now() + expiresIn * 1000, scopes };
}

export type SiwcOutcomeClassification =
  | 'completed'
  | 'rejected-before-dispatch'
  | 'rejected-by-provider'
  | 'uncertain-after-dispatch';

export type SiwcExecutionStage =
  | 'preflight'
  | 'token-refresh'
  | 'provider-dispatch'
  | 'response-read'
  | 'schema-validation';

export interface SiwcStageDiagnostic {
  readonly stage: SiwcExecutionStage;
  readonly outcomeClassification: SiwcOutcomeClassification;
  readonly durationMs: number;
  readonly requestByteLength: number;
  readonly responseByteLength?: number;
  readonly httpStatus?: number;
  readonly errorCode?: string;
  readonly aborted?: boolean;
}

export type SiwcOperationResult<T> =
  | { readonly ok: true; readonly value: T; readonly diagnostic?: SiwcStageDiagnostic }
  | {
      readonly ok: false;
      readonly status: number;
      readonly errorCode: string;
      readonly message: string;
      readonly diagnostic?: SiwcStageDiagnostic;
    };

export async function finishSiwcAuthorization(params: {
  readonly session: SiwcLocalSession;
  readonly query: URLSearchParams;
}): Promise<SiwcOperationResult<{ readonly authenticated: true; readonly planUsageEnabled: boolean; readonly accountRef: string }>> {
  const pending = params.session.pendingAuthorization;
  const expectedEpoch = params.session.pendingAuthorizationEpoch;
  const expectedAttemptGeneration = params.session.authorizationAttemptGeneration;
  if (!pending || expectedEpoch === null || params.session.exchangeInFlight) {
    return { ok: false, status: 400, errorCode: 'NO_PENDING_AUTHORIZATION', message: 'There is no active sign-in attempt for this local session.' };
  }
  const callback = validateSiwcCallback({ query: params.query, pending });
  if (!callback.ok) {
    params.session.pendingAuthorization = null;
    params.session.pendingAuthorizationEpoch = null;
    return { ok: false, status: callback.errorCode === 'AUTHORIZATION_DENIED' ? 400 : 400, errorCode: callback.errorCode, message: 'Sign-in did not complete. Return to AI settings and try again.' };
  }

  params.session.pendingAuthorization = null;
  params.session.pendingAuthorizationEpoch = null;
  params.session.authorizationAttemptAccountRef = callback.accountRef;
  params.session.exchangeInFlight = true;
  try {
    const tokenResponse = await exchangeAuthorizationCode({
      code: callback.code,
      clientId: callback.issuedClientId,
      codeVerifier: callback.codeVerifier,
      redirectUri: callback.redirectUri,
    });
    if (!tokenResponse.ok) {
      return { ok: false, status: tokenResponse.status === 400 ? 400 : 502, errorCode: tokenResponse.code, message: tokenResponse.message };
    }
    const tokens = tokenValues(tokenResponse.data);
    const identity = await validateIdToken(tokens.idToken, { clientId: callback.issuedClientId, nonce: callback.nonce });
    if (expectedEpoch !== params.session.credentialEpoch || expectedAttemptGeneration !== params.session.authorizationAttemptGeneration) {
      return { ok: false, status: 409, errorCode: 'STALE_AUTHORIZATION', message: 'This sign-in completed after the local connection changed. Start sign-in again.' };
    }

    const previousRegistration = params.session.accounts.find((account) => account.accountRef === callback.accountRef);
    if (previousRegistration && previousRegistration.subject !== identity.subject) {
      return { ok: false, status: 409, errorCode: 'ACCOUNT_MISMATCH', message: 'The validated ChatGPT identity did not match the selected saved account.' };
    }
    const registrationAccountRef = callback.accountRef ?? randomUUID();
    // Publish the attempt's target before metadata persistence begins so a
    // concurrent Forget request can invalidate this exact exchange.
    params.session.authorizationAttemptAccountRef = registrationAccountRef;
    params.session.authorizationAttemptSubject = identity.subject;
    const registration = await saveSiwcAccountRegistration({
      accountRef: registrationAccountRef,
      subject: identity.subject,
      clientId: callback.issuedClientId,
      firstRegisteredAt: previousRegistration?.firstRegisteredAt,
      lastValidatedAt: new Date().toISOString(),
    });
    if (expectedEpoch !== params.session.credentialEpoch || expectedAttemptGeneration !== params.session.authorizationAttemptGeneration) {
      try {
        await removeSiwcAccountRegistration(registration.accountRef, registration);
      } catch {
        return { ok: false, status: 500, errorCode: 'REGISTRATION_CLEANUP_FAILED', message: 'The cancelled sign-in could not finish removing its saved registration. Refresh the local account list before continuing.' };
      }
      return { ok: false, status: 409, errorCode: 'STALE_AUTHORIZATION', message: 'This sign-in completed after the local connection changed. Start sign-in again.' };
    }
    params.session.authorizationAttemptAccountRef = registration.accountRef;
    params.session.accounts = [...params.session.accounts.filter((account) => account.accountRef !== registration.accountRef), registration];
    invalidateSiwcOperations(params.session);
    params.session.credentialEpoch += 1;
    clearSiwcTestResult(params.session);
    params.session.credentials = {
      accountRef: registration.accountRef,
      subject: identity.subject,
      clientId: callback.issuedClientId,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      idToken: tokens.idToken,
      scopes: tokens.scopes,
      expiresAtMs: tokens.expiresAtMs,
      credentialEpoch: params.session.credentialEpoch,
      models: [],
      modelsFetchedAt: null,
      lastSuccessAt: null,
    };
    return {
      ok: true,
      value: {
        authenticated: true,
        planUsageEnabled: hasChatgptPlanScope(tokens.scopes),
        accountRef: registration.accountRef,
      },
    };
  } catch {
    return { ok: false, status: 502, errorCode: 'IDENTITY_VALIDATION_FAILED', message: 'OpenAI sign-in could not be validated. No connection was activated.' };
  } finally {
    if (params.session.authorizationAttemptGeneration === expectedAttemptGeneration) {
      params.session.exchangeInFlight = false;
      params.session.authorizationAttemptAccountRef = null;
      params.session.authorizationAttemptSubject = null;
    }
  }
}

export async function ensureFreshSiwcCredentials(session: SiwcLocalSession, requestSignal?: AbortSignal): Promise<SiwcOperationResult<SiwcRamCredentials>> {
  const current = session.credentials;
  if (!current) return { ok: false, status: 401, errorCode: 'CHATGPT_SIGN_IN_REQUIRED', message: 'Connect a ChatGPT account before using plan access.' };
  if (current.expiresAtMs > Date.now() + ACCESS_TOKEN_REFRESH_SKEW_MS) return { ok: true, value: current };
  const operation = beginSiwcOperation(session, requestSignal);
  if (!operation.isCurrent()) {
    operation.finish();
    return { ok: false, status: 409, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed before refresh.' };
  }
  const staleRefresh = async (credentials: SiwcRamCredentials) => {
    let revocation = staleRefreshRevocations.get(credentials);
    if (!revocation) {
      revocation = revokeSiwcCredentials(credentials);
      staleRefreshRevocations.set(credentials, revocation);
    }
    const revocationConfirmed = await revocation;
    return {
      ok: false as const,
      status: revocationConfirmed ? 409 : 502,
      errorCode: revocationConfirmed ? 'STALE_CONNECTION' : 'STALE_REFRESH_REVOCATION_UNCONFIRMED',
      message: revocationConfirmed
        ? 'The ChatGPT connection changed during refresh; the rotated provider grant was revoked.'
        : 'The ChatGPT connection changed during refresh. Local credentials remain cleared, but provider revocation of the rotated grant could not be confirmed.',
    };
  };
  const existing = refreshPromises.get(current);
  if (existing) {
    try {
      const refreshed = await existing;
      if (!operation.isCurrent()) return await staleRefresh(refreshed);
      const live = session.credentials!;
      // Refresh tokens rotate. Copy the shared successful rotation into every
      // waiting browser session still holding this account/epoch, while keeping
      // each session's model list and request-success marker.
      const next: SiwcRamCredentials = {
        ...refreshed,
        credentialEpoch: live.credentialEpoch,
        models: live.models,
        modelsFetchedAt: live.modelsFetchedAt,
        lastSuccessAt: live.lastSuccessAt,
      };
      session.credentials = next;
      return { ok: true, value: next };
    } catch (error) {
      if (!operation.isCurrent()) return { ok: false, status: 409, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed during refresh.' };
      return error instanceof RefreshCredentialError && error.terminal
        ? { ok: false, status: 401, errorCode: 'CHATGPT_SIGN_IN_REQUIRED', message: 'The ChatGPT authorization expired. Sign in again.' }
        : { ok: false, status: 503, errorCode: 'REFRESH_TEMPORARILY_FAILED', message: 'ChatGPT could not refresh the connection. Try again later.' };
    } finally { operation.finish(); }
  }
  const promise = refreshCredentials(current, operation.controller.signal);
  refreshPromises.set(current, promise);
  try {
    const refreshed = await promise;
    if (!operation.isCurrent()) return await staleRefresh(refreshed);
    const next: SiwcRamCredentials = { ...refreshed, credentialEpoch: current.credentialEpoch };
    session.credentials = next;
    return { ok: true, value: next };
  } catch (error) {
    if (!operation.isCurrent()) return { ok: false, status: 409, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed during refresh.' };
    if (error instanceof RefreshCredentialError && error.terminal &&
      session.credentials === current && session.credentialEpoch === current.credentialEpoch) {
      session.credentialEpoch += 1;
      session.credentials = null;
      clearSiwcTestResult(session);
      return { ok: false, status: 401, errorCode: 'CHATGPT_SIGN_IN_REQUIRED', message: 'The ChatGPT authorization expired. Sign in again.' };
    }
    if (session.credentials !== current || session.credentialEpoch !== current.credentialEpoch) {
      return { ok: false, status: 409, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed during refresh.' };
    }
    return { ok: false, status: 503, errorCode: 'REFRESH_TEMPORARILY_FAILED', message: 'ChatGPT could not refresh the connection. Try again later.' };
  } finally {
    refreshPromises.delete(current);
    operation.finish();
  }
}

class RefreshCredentialError extends Error {
  constructor(readonly terminal: boolean) { super(); }
}

async function refreshCredentials(current: SiwcRamCredentials, signal?: AbortSignal): Promise<SiwcRamCredentials> {
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: current.clientId,
    refresh_token: current.refreshToken,
    resource: SIWC_RESOURCE,
  });
  const response = await fetchJson(SIWC_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
    signal,
  });
  if (!response.ok) {
    if (['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'].includes(response.code)) {
      throw new RefreshCredentialError(true);
    }
    throw new RefreshCredentialError(false);
  }
  const tokens = tokenValues(response.data, current);
  if (response.data.id_token) {
    const identity = await validateIdToken(tokens.idToken, { clientId: current.clientId });
    if (identity.subject !== current.subject) throw new RefreshCredentialError(true);
  }
  return {
    ...current,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    idToken: tokens.idToken,
    scopes: tokens.scopes,
    expiresAtMs: tokens.expiresAtMs,
    models: current.models,
    modelsFetchedAt: current.modelsFetchedAt,
    lastSuccessAt: current.lastSuccessAt,
  };
}

export async function fetchSiwcModels(session: SiwcLocalSession): Promise<SiwcOperationResult<{
  readonly models: readonly SiwcListedModel[];
  readonly fetchedAt: string;
}>> {
  const credential = await ensureFreshSiwcCredentials(session);
  if (!credential.ok) return credential;
  if (!hasChatgptPlanScope(credential.value.scopes)) {
    return { ok: false, status: 403, errorCode: 'CHATGPT_PLAN_SCOPE_MISSING', message: 'This account is signed in but did not grant ChatGPT plan usage.' };
  }
  const operation = beginSiwcOperation(session);
  if (!operation.isCurrent()) {
    operation.finish();
    return { ok: false, status: 409, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed before model discovery.' };
  }
  const response = await fetchJson(SIWC_MODELS_URL, {
    method: 'GET',
    headers: { Authorization: `Bearer ${credential.value.accessToken}`, Accept: 'application/json' },
    signal: operation.controller.signal,
  }, MAX_MODELS_JSON_RESPONSE_BYTES);
  try {
    if (!operation.isCurrent()) return { ok: false, status: 409, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed during model discovery.' };
    if (!response.ok) return { ok: false, status: response.status, errorCode: response.code, message: response.message };
    const models = filterSiwcListedModels(response.data);
    const fetchedAt = new Date().toISOString();
    const live = session.credentials;
    if (!live || live.accountRef !== operation.accountRef || live.credentialEpoch !== operation.credentialEpoch) {
      return { ok: false, status: 409, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed during model discovery.' };
    }
    session.credentials = { ...live, models, modelsFetchedAt: fetchedAt };
    if (!models.some((model) => model.id === session.selectedModelId)) clearSiwcTestResult(session);
    return { ok: true, value: { models, fetchedAt } };
  } finally {
    operation.finish();
  }
}

function extractJsonEnvelopeOutputText(body: Record<string, unknown>): string | null {
  if (typeof body.output_text === 'string') {
    return body.output_text;
  }
  if (Array.isArray(body.output)) {
    const texts: string[] = [];
    for (const item of body.output) {
      if (isRecord(item) && Array.isArray(item.content)) {
        for (const part of item.content) {
          if (isRecord(part) && typeof part.text === 'string') texts.push(part.text);
        }
      }
    }
    if (texts.length > 0) {
      return texts.join('');
    }
  }
  return null;
}

export async function invokeSiwcJson(params: {
  readonly session: SiwcLocalSession;
  readonly modelId: string;
  readonly prompt: string;
  readonly requestSignal?: AbortSignal;
  readonly expectedIdentity?: { readonly accountRef: string; readonly credentialEpoch: number };
}): Promise<SiwcOperationResult<Record<string, unknown>>> {
  const startedAtMs = Date.now();
  const outboundBodyText = JSON.stringify({
    model: params.modelId,
    input: [{ role: 'user', content: params.prompt }],
    store: false,
    stream: true,
  });
  const requestByteLength = Buffer.byteLength(outboundBodyText, 'utf8');
  const buildDiag = (
    stage: SiwcExecutionStage,
    outcomeClassification: SiwcOutcomeClassification,
    extra: Partial<Omit<SiwcStageDiagnostic, 'stage' | 'outcomeClassification' | 'durationMs' | 'requestByteLength'>> = {},
  ): SiwcStageDiagnostic => ({
    stage,
    outcomeClassification,
    durationMs: Math.max(0, Date.now() - startedAtMs),
    requestByteLength,
    ...extra,
  });

  const credential = await ensureFreshSiwcCredentials(params.session);
  if (!credential.ok) {
    return {
      ...credential,
      diagnostic: buildDiag('token-refresh', 'rejected-before-dispatch', {
        httpStatus: credential.status,
        errorCode: credential.errorCode,
      }),
    };
  }
  if (params.expectedIdentity && (
    credential.value.accountRef !== params.expectedIdentity.accountRef ||
    credential.value.credentialEpoch !== params.expectedIdentity.credentialEpoch ||
    params.session.credentials?.accountRef !== params.expectedIdentity.accountRef ||
    params.session.credentials?.credentialEpoch !== params.expectedIdentity.credentialEpoch ||
    params.session.credentialEpoch !== params.expectedIdentity.credentialEpoch
  )) {
    return {
      ok: false,
      status: 409,
      errorCode: 'CONSENT_CONNECTION_STALE',
      message: 'The ChatGPT account connection changed after consent. Review the outbound request again.',
      diagnostic: buildDiag('preflight', 'rejected-before-dispatch', {
        httpStatus: 409,
        errorCode: 'CONSENT_CONNECTION_STALE',
      }),
    };
  }
  if (!hasChatgptPlanScope(credential.value.scopes)) {
    return {
      ok: false,
      status: 403,
      errorCode: 'CHATGPT_PLAN_SCOPE_MISSING',
      message: 'This account is signed in but did not grant ChatGPT plan usage.',
      diagnostic: buildDiag('preflight', 'rejected-before-dispatch', {
        httpStatus: 403,
        errorCode: 'CHATGPT_PLAN_SCOPE_MISSING',
      }),
    };
  }
  const listedModel = credential.value.models.find((model) => model.id === params.modelId);
  if (!listedModel || !credential.value.modelsFetchedAt) {
    return {
      ok: false,
      status: 400,
      errorCode: 'MODEL_NOT_IN_ACCOUNT_CATALOG',
      message: 'Select a model from the current signed-in account catalogue.',
      diagnostic: buildDiag('preflight', 'rejected-before-dispatch', {
        httpStatus: 400,
        errorCode: 'MODEL_NOT_IN_ACCOUNT_CATALOG',
      }),
    };
  }

  const operation = beginSiwcOperation(params.session, params.requestSignal);
  if (!operation.isCurrent()) {
    operation.finish();
    return {
      ok: false,
      status: 409,
      errorCode: 'STALE_CONNECTION',
      message: 'The ChatGPT connection changed before inference.',
      diagnostic: buildDiag('preflight', 'rejected-before-dispatch', {
        httpStatus: 409,
        errorCode: 'STALE_CONNECTION',
      }),
    };
  }

  const timed = createTimedSignal(operation.controller.signal, INFERENCE_TIMEOUT_MS);
  try {
    const response = await fetch(SIWC_RESPONSES_URL, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${credential.value.accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: outboundBodyText,
      signal: timed.signal,
    });
    if (!response.ok) {
      const text = await readResponseTextBounded(response, MAX_JSON_RESPONSE_BYTES).catch(() => '');
      let errorCode: string | null = null;
      try {
        const parsed = JSON.parse(text) as unknown;
        if (isRecord(parsed)) {
          const nested = isRecord(parsed.error) ? parsed.error : parsed;
          errorCode = safeProviderCode(nested.code);
        }
      } catch {
        // Admission errors may not use the standard error object.
      }
      const resolvedCode = errorCode ?? `HTTP_${response.status}`;
      const classification: SiwcOutcomeClassification =
        response.status >= 400 && response.status < 500
          ? 'rejected-by-provider'
          : 'uncertain-after-dispatch';
      return {
        ok: false,
        status: response.status,
        errorCode: resolvedCode,
        message: response.status === 429
          ? 'ChatGPT plan usage is limited for this app right now. No retry was made.'
          : response.status === 403
            ? 'ChatGPT plan access is unavailable for this account, workspace, region, or request.'
            : `ChatGPT plan request was rejected (HTTP ${response.status}).`,
        diagnostic: buildDiag('provider-dispatch', classification, {
          httpStatus: response.status,
          responseByteLength: Buffer.byteLength(text, 'utf8'),
          errorCode: resolvedCode,
        }),
      };
    }
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    let modelOutputText: string;
    let responseByteLength = 0;
    if (contentType.includes('text/event-stream')) {
      const raw = await readResponseTextBounded(response, MAX_SSE_RESPONSE_BYTES);
      responseByteLength = Buffer.byteLength(raw, 'utf8');
      const parsed = parseSiwcSseText(raw);
      if (!operation.isCurrent()) {
        return {
          ok: false,
          status: 409,
          errorCode: 'STALE_CONNECTION',
          message: 'The ChatGPT connection changed during inference. The result was discarded.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'STALE_CONNECTION',
          }),
        };
      }
      if (!parsed.completed || parsed.failed || parsed.incomplete) {
        const errCode = parsed.errorCode ?? (parsed.incomplete ? 'RESPONSE_INCOMPLETE' : 'STREAM_NOT_COMPLETED');
        return {
          ok: false,
          status: 502,
          errorCode: errCode,
          message: 'ChatGPT did not complete the response. Partial model output was discarded; no automatic retry was made.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: errCode,
          }),
        };
      }
      modelOutputText = parsed.text;
    } else if (contentType.includes('application/json')) {
      const raw = await readResponseTextBounded(response, MAX_JSON_RESPONSE_BYTES);
      responseByteLength = Buffer.byteLength(raw, 'utf8');
      if (!operation.isCurrent()) {
        return {
          ok: false,
          status: 409,
          errorCode: 'STALE_CONNECTION',
          message: 'The ChatGPT connection changed during inference. The result was discarded.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'STALE_CONNECTION',
          }),
        };
      }
      let body: unknown;
      try {
        body = JSON.parse(raw) as unknown;
      } catch {
        return {
          ok: false,
          status: 502,
          errorCode: 'INVALID_RESPONSE',
          message: 'OpenAI returned an invalid JSON response.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'INVALID_RESPONSE',
          }),
        };
      }
      if (!isRecord(body)) {
        return {
          ok: false,
          status: 502,
          errorCode: 'INVALID_RESPONSE',
          message: 'OpenAI returned an invalid JSON response.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'INVALID_RESPONSE',
          }),
        };
      }
      if (body.status !== 'completed') {
        const errCode =
          !body.status || body.status === 'incomplete'
            ? 'RESPONSE_INCOMPLETE'
            : (isRecord(body.error) ? safeProviderCode(body.error.code) : null) ?? 'STREAM_NOT_COMPLETED';
        return {
          ok: false,
          status: 502,
          errorCode: errCode,
          message: 'ChatGPT did not complete the response. Partial model output was discarded; no automatic retry was made.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: errCode,
          }),
        };
      }
      const extractedText = extractJsonEnvelopeOutputText(body);
      if (extractedText === null) {
        return {
          ok: false,
          status: 502,
          errorCode: 'INVALID_RESPONSE',
          message: 'OpenAI JSON response did not contain output text.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'INVALID_RESPONSE',
          }),
        };
      }
      modelOutputText = extractedText;
    } else if (contentType === '') {
      const raw = await readResponseTextBounded(response, MAX_SSE_RESPONSE_BYTES);
      responseByteLength = Buffer.byteLength(raw, 'utf8');
      if (!operation.isCurrent()) {
        return {
          ok: false,
          status: 409,
          errorCode: 'STALE_CONNECTION',
          message: 'The ChatGPT connection changed during inference. The result was discarded.',
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'STALE_CONNECTION',
          }),
        };
      }
      const trimmed = raw.trimStart();
      if (trimmed.startsWith('event:') || trimmed.startsWith('data:')) {
        const parsed = parseSiwcSseText(raw);
        if (!parsed.completed || parsed.failed || parsed.incomplete) {
          const errCode = parsed.errorCode ?? (parsed.incomplete ? 'RESPONSE_INCOMPLETE' : 'STREAM_NOT_COMPLETED');
          return {
            ok: false,
            status: 502,
            errorCode: errCode,
            message: 'ChatGPT did not complete the response. Partial model output was discarded; no automatic retry was made.',
            diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
              httpStatus: response.status,
              responseByteLength,
              errorCode: errCode,
            }),
          };
        }
        modelOutputText = parsed.text;
      } else if (trimmed.startsWith('{')) {
        if (responseByteLength > MAX_JSON_RESPONSE_BYTES) {
          return {
            ok: false,
            status: 502,
            errorCode: 'RESPONSE_TOO_LARGE',
            message: 'Provider response exceeded its size limit.',
            diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
              httpStatus: response.status,
              responseByteLength,
              errorCode: 'RESPONSE_TOO_LARGE',
            }),
          };
        }
        let body: unknown;
        try {
          body = JSON.parse(raw) as unknown;
        } catch {
          return {
            ok: false,
            status: 502,
            errorCode: 'INVALID_RESPONSE',
            message: 'OpenAI returned an invalid JSON response.',
            diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
              httpStatus: response.status,
              responseByteLength,
              errorCode: 'INVALID_RESPONSE',
            }),
          };
        }
        if (!isRecord(body)) {
          return {
            ok: false,
            status: 502,
            errorCode: 'INVALID_RESPONSE',
            message: 'OpenAI returned an invalid JSON response.',
            diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
              httpStatus: response.status,
              responseByteLength,
              errorCode: 'INVALID_RESPONSE',
            }),
          };
        }
        if (body.status !== 'completed') {
          const errCode =
            body.status === 'incomplete'
              ? 'RESPONSE_INCOMPLETE'
              : (isRecord(body.error) ? safeProviderCode(body.error.code) : null) ?? 'STREAM_NOT_COMPLETED';
          return {
            ok: false,
            status: 502,
            errorCode: errCode,
            message: 'ChatGPT did not complete the response. Partial model output was discarded; no automatic retry was made.',
            diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
              httpStatus: response.status,
              responseByteLength,
              errorCode: errCode,
            }),
          };
        }
        const extractedText = extractJsonEnvelopeOutputText(body);
        if (extractedText === null) {
          return {
            ok: false,
            status: 502,
            errorCode: 'INVALID_RESPONSE',
            message: 'OpenAI JSON response did not contain output text.',
            diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
              httpStatus: response.status,
              responseByteLength,
              errorCode: 'INVALID_RESPONSE',
            }),
          };
        }
        modelOutputText = extractedText;
      } else {
        return {
          ok: false,
          status: 502,
          errorCode: 'SIWC_STREAM_REQUIRED',
          message: `OpenAI returned HTTP ${response.status} without content-type (${trimmed.length === 0 ? 'empty body' : 'non-SSE/non-JSON body'}).`,
          diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'SIWC_STREAM_REQUIRED',
          }),
        };
      }
    } else {
      await response.body?.cancel().catch(() => undefined);
      const safeType = contentType.split(';')[0]?.trim() || 'none';
      return {
        ok: false,
        status: 502,
        errorCode: 'SIWC_STREAM_REQUIRED',
        message: `OpenAI did not return the required streaming response (received content-type: ${safeType}).`,
        diagnostic: buildDiag('response-read', 'uncertain-after-dispatch', {
          httpStatus: response.status,
          errorCode: 'SIWC_STREAM_REQUIRED',
        }),
      };
    }
    const trimmedOutput = modelOutputText.trim();
    let jsonCandidate = trimmedOutput;
    if (trimmedOutput.startsWith('```')) {
      const fencedMatch = /^```(?:json)?[ \t]*\r?\n?([\s\S]*?)\r?\n?```$/i.exec(trimmedOutput);
      if (!fencedMatch || (fencedMatch[1] ?? '').includes('```')) {
        return {
          ok: false,
          status: 502,
          errorCode: 'MALFORMED_MODEL_JSON',
          message: 'ChatGPT completed but returned invalid JSON. The result was discarded.',
          diagnostic: buildDiag('schema-validation', 'uncertain-after-dispatch', {
            httpStatus: response.status,
            responseByteLength,
            errorCode: 'MALFORMED_MODEL_JSON',
          }),
        };
      }
      jsonCandidate = fencedMatch[1]!.trim();
    }
    let json: unknown;
    try {
      json = JSON.parse(jsonCandidate);
    } catch {
      return {
        ok: false,
        status: 502,
        errorCode: 'MALFORMED_MODEL_JSON',
        message: 'ChatGPT completed but returned invalid JSON. The result was discarded.',
        diagnostic: buildDiag('schema-validation', 'uncertain-after-dispatch', {
          httpStatus: response.status,
          responseByteLength,
          errorCode: 'MALFORMED_MODEL_JSON',
        }),
      };
    }
    if (!isRecord(json)) {
      return {
        ok: false,
        status: 502,
        errorCode: 'INVALID_MODEL_JSON_SHAPE',
        message: 'ChatGPT completed but returned an invalid JSON shape. The result was discarded.',
        diagnostic: buildDiag('schema-validation', 'uncertain-after-dispatch', {
          httpStatus: response.status,
          responseByteLength,
          errorCode: 'INVALID_MODEL_JSON_SHAPE',
        }),
      };
    }
    const successAt = new Date().toISOString();
    const live = params.session.credentials;
    if (!live || live.accountRef !== operation.accountRef || live.credentialEpoch !== operation.credentialEpoch) {
      return {
        ok: false,
        status: 409,
        errorCode: 'STALE_CONNECTION',
        message: 'The ChatGPT connection changed during inference. The result was discarded.',
        diagnostic: buildDiag('schema-validation', 'uncertain-after-dispatch', {
          httpStatus: response.status,
          responseByteLength,
          errorCode: 'STALE_CONNECTION',
        }),
      };
    }
    params.session.credentials = { ...live, lastSuccessAt: successAt };
    return {
      ok: true,
      value: json,
    };
  } catch {
    const errCode = timed.signal.aborted ? 'REQUEST_INTERRUPTED' : 'PROVIDER_UNREACHABLE';
    return {
      ok: false,
      status: 502,
      errorCode: errCode,
      message: timed.signal.aborted
        ? 'ChatGPT inference was interrupted or timed out. Outcome is uncertain; no automatic retry was made.'
        : 'ChatGPT could not be reached. Outcome is uncertain; no automatic retry was made.',
      diagnostic: buildDiag('provider-dispatch', 'uncertain-after-dispatch', {
        httpStatus: 502,
        errorCode: errCode,
        aborted: timed.signal.aborted,
      }),
    };
  } finally {
    timed.clear();
    operation.finish();
  }
}

export async function revokeSiwcCredentials(credentials: SiwcRamCredentials): Promise<boolean> {
  try {
    const configuration = await getOpenIdConfiguration();
    if (!configuration.revocation_endpoint) return false;
    const form = new URLSearchParams({
      token: credentials.refreshToken,
      token_type_hint: 'refresh_token',
      client_id: credentials.clientId,
    });
    const response = await fetch(configuration.revocation_endpoint, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    // Local sign-out still clears RAM. Provider-side revocation may be unavailable.
    return false;
  }
}

export function createLocalSiwcRedirectUri(origin: string): string {
  const url = new URL(origin);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw new Error('SIWC redirect URI must use the local http://127.0.0.1 origin.');
  }
  url.pathname = SIWC_CALLBACK_PATH;
  url.search = '';
  url.hash = '';
  return url.toString();
}

export function newSiwcOperationId(): string {
  return randomUUID();
}

export function resetSiwcRuntimeCachesForTests(): void {
  openIdConfiguration = null;
  openIdConfigurationExpiresAt = 0;
  cachedJwks = [];
  cachedJwksExpiresAt = 0;
  refreshPromises.clear();
}
