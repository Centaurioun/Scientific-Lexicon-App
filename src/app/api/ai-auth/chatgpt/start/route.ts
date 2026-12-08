import { NextResponse } from 'next/server';
import { readBoundedUtf8RequestBody } from '@/server/ai-provider-transport';
import { createSiwcAuthorization } from '@/server/siwc/siwc-core';
import { loadOrInitializeSiwcMetadata } from '@/server/siwc/siwc-metadata';
import {
  getOrCreateSiwcSession,
  isLocalSiwcRuntimeAvailable,
  isSiwcRegistrationEligibilityConfirmed,
  verifyLocalSiwcRequest,
} from '@/server/siwc/siwc-session-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200, cookie?: string | null): NextResponse {
  const response = NextResponse.json(body, { status });
  response.headers.set('Cache-Control', 'no-store, private');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  if (cookie) response.headers.set('Set-Cookie', cookie);
  return response;
}

export async function POST(request: Request): Promise<NextResponse> {
  const guard = verifyLocalSiwcRequest(request, true);
  if (!guard.ok) return json({ ok: false, errorCode: guard.errorCode, message: guard.message }, guard.status);
  if (!isLocalSiwcRuntimeAvailable() || !isSiwcRegistrationEligibilityConfirmed()) {
    return json({
      ok: false,
      errorCode: isLocalSiwcRuntimeAvailable() ? 'LOCAL_SIWC_ELIGIBILITY_UNCONFIRMED' : 'LOCAL_SIWC_DISABLED',
      message: isLocalSiwcRuntimeAvailable()
        ? 'Local runtime is available, but live SIWC registration remains disabled until TermForge use is confirmed eligible under OpenAI’s current local-app requirements.'
        : 'Local SIWC registration is available only in the approved development loopback runtime.',
    }, 403);
  }
  const body = await readBoundedUtf8RequestBody(request, 4096);
  if (!body.ok) return json({ ok: false, errorCode: body.errorCode, message: body.errorMessage }, body.httpStatus);
  let accountRef: string | null = null;
  let forceRestart = false;
  try {
    const parsed = JSON.parse(body.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Invalid request.');
    const rec = parsed as Record<string, unknown>;
    const value = rec.accountRef;
    if (value !== undefined && value !== null) {
      if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw new Error('Invalid account selection.');
      accountRef = value;
    }
    if (rec.forceRestart !== undefined) {
      if (typeof rec.forceRestart !== 'boolean') throw new Error('Invalid forceRestart flag.');
      forceRestart = rec.forceRestart;
    }
  } catch {
    return json({ ok: false, errorCode: 'INVALID_ACCOUNT_SELECTION', message: 'Select a saved ChatGPT account or start a new sign-in.' }, 400);
  }

  try {
    const metadata = await loadOrInitializeSiwcMetadata();
    const found = getOrCreateSiwcSession(request, metadata.accounts);
    if (found.session.exchangeInFlight || (found.session.pendingAuthorization && !forceRestart)) {
      return json({
        ok: false,
        errorCode: 'SIGN_IN_ALREADY_IN_PROGRESS',
        canForceRestart: !found.session.exchangeInFlight,
        message: 'A ChatGPT sign-in is already in progress for this browser session.',
      }, 409, found.setCookie);
    }
    const registration = accountRef
      ? metadata.accounts.find((account) => account.accountRef === accountRef)
      : undefined;
    if (accountRef && !registration) {
      return json({ ok: false, errorCode: 'SAVED_ACCOUNT_NOT_FOUND', message: 'That saved ChatGPT registration is unavailable. Start a new sign-in.' }, 404, found.setCookie);
    }
    const redirectUri = `http://127.0.0.1:${process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT?.trim() || process.env.PORT?.trim() || '3000'}/auth/callback`;
    const created = createSiwcAuthorization({
      redirectUri,
      hostId: metadata.hostId,
      agentName: 'TermForge',
      accountRef: registration?.accountRef ?? null,
      issuedClientId: registration?.clientId ?? null,
    });
    found.session.pendingAuthorization = created.pending;
    found.session.pendingAuthorizationEpoch = found.session.credentialEpoch;
    found.session.authorizationAttemptGeneration += 1;
    found.session.authorizationAttemptAccountRef = registration?.accountRef ?? null;
    found.session.authorizationAttemptSubject = null;
    return json({ ok: true, authorizationUrl: created.authorizationUrl }, 200, found.setCookie);
  } catch {
    return json({ ok: false, errorCode: 'SIGN_IN_START_FAILED', message: 'The local ChatGPT sign-in could not be started safely.' }, 503);
  }
}
