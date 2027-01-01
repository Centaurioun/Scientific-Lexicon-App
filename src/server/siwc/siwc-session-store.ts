import { randomBytes } from 'node:crypto';
import { resolveConfiguredLoopbackPort, verifyTrustedLoopbackRequest } from '@/server/local-model/loopback-guard';
import { SIWC_AUTH_ATTEMPT_TTL_MS, type PendingSiwcAuthorization } from './siwc-core';
import type { SiwcAccountRegistration } from './siwc-metadata';

export const SIWC_SESSION_COOKIE_NAME = 'termforge_local_session';
export const SIWC_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const SIWC_SESSION_COOKIE_TTL_SECONDS = Math.floor(SIWC_SESSION_TTL_MS / 1000);

export function isLocalSiwcRuntimeAvailable(): boolean {
  const env = process.env;
  const knownHostedRuntime = Boolean(
    env.VERCEL || env.K_SERVICE || env.K_REVISION || env.GAE_ENV ||
    env.AWS_LAMBDA_FUNCTION_NAME || env.FUNCTIONS_WORKER_RUNTIME ||
    env.FLY_APP_NAME || env.RENDER_SERVICE_ID || env.RAILWAY_ENVIRONMENT,
  );
  // This confirms the dev-only local pathway configuration, not account
  // entitlement. Hosted deployments and production mode are always denied.
  return env.TERMFORGE_LOCAL_SIWC_ENABLED === 'true' &&
    env.NODE_ENV !== 'production' &&
    !knownHostedRuntime &&
    env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE === 'true' &&
    (env.TERMFORGE_LOCAL_MODEL_BIND_HOST?.trim() || '127.0.0.1') === '127.0.0.1' &&
    /^\d+$/.test(resolveConfiguredLoopbackPort());
}

export function isSiwcRegistrationEligibilityConfirmed(): boolean {
  return process.env.TERMFORGE_LOCAL_SIWC_ELIGIBILITY_CONFIRMED === 'true';
}

export interface SiwcRamCredentials {
  readonly accountRef: string;
  readonly subject: string;
  readonly clientId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly idToken: string;
  readonly scopes: ReadonlySet<string>;
  readonly expiresAtMs: number;
  readonly credentialEpoch: number;
  readonly models: readonly { readonly id: string; readonly displayName: string }[];
  readonly modelsFetchedAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly refreshInFlight?: Promise<SiwcRamCredentials>;
}

export interface SiwcLocalSession {
  readonly id: string;
  createdAtMs: number;
  lastSeenAtMs: number;
  credentialEpoch: number;
  credentials: SiwcRamCredentials | null;
  selectedModelId: string | null;
  lastSuccessfulTestIso: string | null;
  pendingAuthorization: PendingSiwcAuthorization | null;
  pendingAuthorizationEpoch: number | null;
  authorizationAttemptGeneration: number;
  authorizationAttemptAccountRef: string | null;
  authorizationAttemptSubject: string | null;
  exchangeInFlight: boolean;
  accounts: readonly SiwcAccountRegistration[];
  readonly activeOperations: Set<AbortController>;
}

export interface SiwcSessionResult {
  readonly session: SiwcLocalSession;
  readonly setCookie: string | null;
}

const globalForSiwc = globalThis as typeof globalThis & {
  __termforgeSiwcSessions?: Map<string, SiwcLocalSession>;
};
const sessionsById = globalForSiwc.__termforgeSiwcSessions ??= new Map<string, SiwcLocalSession>();
const syntheticTestUse = new WeakMap<SiwcLocalSession, { active: number; starts: number[] }>();

export function acquireSiwcSyntheticTest(session: SiwcLocalSession): { readonly ok: true; readonly release: () => void } | { readonly ok: false; readonly retryAfterSeconds: number } {
  const now = Date.now();
  const state = syntheticTestUse.get(session) ?? { active: 0, starts: [] };
  state.starts = state.starts.filter((at) => now - at < 60_000);
  if (state.active >= 1 || state.starts.length >= 3) {
    const retryAfterSeconds = state.active >= 1 ? 5 : Math.max(1, Math.ceil((60_000 - (now - state.starts[0]!)) / 1000));
    syntheticTestUse.set(session, state);
    return { ok: false, retryAfterSeconds };
  }
  state.active += 1;
  state.starts.push(now);
  syntheticTestUse.set(session, state);
  let released = false;
  return { ok: true, release: () => { if (!released) { released = true; state.active = Math.max(0, state.active - 1); } } };
}

export function pruneExpiredPendingAuthorization(session: SiwcLocalSession, now = Date.now()): boolean {
  const pending = session.pendingAuthorization;
  if (!pending || session.exchangeInFlight) return false;
  if (
    typeof pending.createdAtMs === 'number' &&
    Number.isFinite(pending.createdAtMs) &&
    now - pending.createdAtMs > SIWC_AUTH_ATTEMPT_TTL_MS
  ) {
    session.pendingAuthorization = null;
    session.pendingAuthorizationEpoch = null;
    session.authorizationAttemptAccountRef = null;
    session.authorizationAttemptSubject = null;
    session.authorizationAttemptGeneration += 1;
    return true;
  }
  return false;
}

function pruneExpiredSessions(now: number): void {
  for (const [id, session] of sessionsById) {
    if (now - session.lastSeenAtMs > SIWC_SESSION_TTL_MS) {
      sessionsById.delete(id);
      continue;
    }
    pruneExpiredPendingAuthorization(session, now);
  }
}

function requestCookie(request: Request): string | null {
  const raw = request.headers.get('cookie') ?? '';
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== SIWC_SESSION_COOKIE_NAME) continue;
    const value = part.slice(separator + 1).trim();
    return /^[A-Za-z0-9_-]{40,100}$/.test(value) ? value : null;
  }
  return null;
}

export function getOrCreateSiwcSession(request: Request, accounts: readonly SiwcAccountRegistration[] = []): SiwcSessionResult {
  const now = Date.now();
  pruneExpiredSessions(now);
  const id = requestCookie(request);
  const existing = id ? sessionsById.get(id) : undefined;
  if (existing) {
    existing.lastSeenAtMs = now;
    existing.accounts = accounts;
    pruneExpiredPendingAuthorization(existing, now);
    return { session: existing, setCookie: null };
  }

  const sessionId = randomBytes(32).toString('base64url');
  const session: SiwcLocalSession = {
    id: sessionId,
    createdAtMs: now,
    lastSeenAtMs: now,
    credentialEpoch: 0,
    credentials: null,
    selectedModelId: null,
    lastSuccessfulTestIso: null,
    pendingAuthorization: null,
    pendingAuthorizationEpoch: null,
    authorizationAttemptGeneration: 0,
    authorizationAttemptAccountRef: null,
    authorizationAttemptSubject: null,
    exchangeInFlight: false,
    accounts,
    activeOperations: new Set(),
  };
  sessionsById.set(sessionId, session);
  const url = new URL(request.url);
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return {
    session,
    // Lax is required for the provider's cross-site top-level GET callback;
    // state, PKCE, nonce, exact Host, and loopback binding remain enforced.
    setCookie: `${SIWC_SESSION_COOKIE_NAME}=${sessionId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SIWC_SESSION_COOKIE_TTL_SECONDS}${secure}`,
  };
}

export function findSiwcSession(request: Request): SiwcLocalSession | null {
  const now = Date.now();
  pruneExpiredSessions(now);
  const id = requestCookie(request);
  const session = id ? sessionsById.get(id) : undefined;
  if (session) {
    session.lastSeenAtMs = now;
    pruneExpiredPendingAuthorization(session, now);
  }
  return session ?? null;
}

export function clearSiwcTestResult(session: SiwcLocalSession): void {
  session.selectedModelId = null;
  session.lastSuccessfulTestIso = null;
}

export function clearSiwcSession(session: SiwcLocalSession): void {
  session.credentialEpoch += 1;
  session.authorizationAttemptGeneration += 1;
  for (const controller of session.activeOperations) controller.abort(new Error('SIWC session changed.'));
  session.activeOperations.clear();
  session.credentials = null;
  clearSiwcTestResult(session);
  session.pendingAuthorization = null;
  session.pendingAuthorizationEpoch = null;
  session.authorizationAttemptAccountRef = null;
  session.authorizationAttemptSubject = null;
  session.exchangeInFlight = false;
}

export function invalidateSiwcAuthorizationForAccount(session: SiwcLocalSession, accountRef: string): boolean {
  const pendingMatches = session.pendingAuthorization?.accountRef === accountRef;
  const forgottenAccount = session.accounts.find((account) => account.accountRef === accountRef);
  const exchangeMatches = session.exchangeInFlight && (
    session.authorizationAttemptAccountRef === accountRef ||
    Boolean(forgottenAccount && session.authorizationAttemptSubject === forgottenAccount.subject)
  );
  if (!pendingMatches && !exchangeMatches) return false;
  session.authorizationAttemptGeneration += 1;
  session.pendingAuthorization = null;
  session.pendingAuthorizationEpoch = null;
  session.authorizationAttemptAccountRef = null;
  session.authorizationAttemptSubject = null;
  session.exchangeInFlight = false;
  return true;
}

export function invalidateSiwcOperations(session: SiwcLocalSession): void {
  for (const controller of session.activeOperations) controller.abort(new Error('SIWC session changed.'));
  session.activeOperations.clear();
}

export function beginSiwcOperation(session: SiwcLocalSession, requestSignal?: AbortSignal): {
  readonly controller: AbortController;
  readonly credentialEpoch: number;
  readonly accountRef: string | null;
  readonly finish: () => void;
  readonly isCurrent: () => boolean;
} {
  const controller = new AbortController();
  const abort = () => controller.abort(requestSignal?.reason);
  if (requestSignal?.aborted) abort();
  else requestSignal?.addEventListener('abort', abort, { once: true });
  const credentialEpoch = session.credentialEpoch;
  const accountRef = session.credentials?.accountRef ?? null;
  session.activeOperations.add(controller);
  return {
    controller,
    credentialEpoch,
    accountRef,
    isCurrent: () => !controller.signal.aborted && session.credentialEpoch === credentialEpoch &&
      session.credentials?.credentialEpoch === credentialEpoch && session.credentials?.accountRef === accountRef,
    finish: () => {
      requestSignal?.removeEventListener('abort', abort);
      session.activeOperations.delete(controller);
    },
  };
}

export function deleteSiwcSession(request: Request): void {
  const id = requestCookie(request);
  if (id) sessionsById.delete(id);
}

export function resetSiwcSessionsForTests(): void {
  sessionsById.clear();
}

export type LocalSiwcRequestCheck =
  | { readonly ok: true; readonly sessionCookie?: string }
  | { readonly ok: false; readonly status: number; readonly errorCode: string; readonly message: string };

export function verifyLocalSiwcRequest(request: Request, requireOrigin = true): LocalSiwcRequestCheck {
  if (!isLocalSiwcRuntimeAvailable()) {
    return {
      ok: false,
      status: 403,
      errorCode: 'LOCAL_SIWC_DISABLED',
      message: 'Sign in with ChatGPT is available only from the approved loopback runtime.',
    };
  }
  const result = verifyTrustedLoopbackRequest({
    method: request.method,
    headers: request.headers,
    requireOrigin,
  });
  if (!result.ok) {
    return {
      ok: false,
      status: result.status,
      errorCode: result.errorCode,
      message: result.errorMessage,
    };
  }
  // Next.js may normalize Request.url to an internal localhost origin while
  // preserving the browser-facing Host and Origin headers. The shared guard
  // already validates exact loopback Host, same-origin metadata, Origin (when
  // required), and forwarded headers; do not compare its internal URL again.
  return { ok: true };
}

export function configuredLocalSiwcOrigin(): string {
  const port = resolveConfiguredLoopbackPort();
  return port === '80' ? 'http://127.0.0.1' : `http://127.0.0.1:${port}`;
}

export function verifyLocalSiwcCallbackRequest(request: Request): LocalSiwcRequestCheck {
  if (!isLocalSiwcRuntimeAvailable()) {
    return { ok: false, status: 403, errorCode: 'LOCAL_SIWC_DISABLED', message: 'Local SIWC callback is disabled.' };
  }
  const url = new URL(request.url);
  const port = process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT?.trim() || process.env.PORT?.trim() || '3000';
  const expectedHost = port === '80' ? '127.0.0.1' : `127.0.0.1:${port}`;
  const expectedOrigin = configuredLocalSiwcOrigin();
  const host = request.headers.get('host')?.trim() ?? '';
  const forwardedHost = request.headers.get('x-forwarded-host')?.trim() ?? null;
  const forwardedProto = request.headers.get('x-forwarded-proto')?.trim() ?? null;
  const forwardedFor = request.headers.get('x-forwarded-for')?.trim() ?? null;
  const origin = request.headers.get('origin')?.trim() ?? null;
  const expectedUrlPort = port === '80' ? '' : port;
  const urlAuthorityAllowed =
    url.protocol === 'http:' &&
    ['127.0.0.1', 'localhost'].includes(url.hostname) &&
    url.port === expectedUrlPort;
  if (
    !urlAuthorityAllowed ||
    (origin !== null && origin !== expectedOrigin) ||
    host !== expectedHost ||
    request.headers.get('forwarded') !== null ||
    (forwardedHost !== null && forwardedHost !== expectedHost) ||
    (forwardedProto !== null && forwardedProto !== 'http') ||
    (forwardedFor !== null && !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(forwardedFor))
  ) {
    return {
      ok: false,
      status: 403,
      errorCode: 'CALLBACK_HOST_REJECTED',
      message: 'OAuth callback must reach the exact configured 127.0.0.1 application origin.',
    };
  }
  return { ok: true };
}
