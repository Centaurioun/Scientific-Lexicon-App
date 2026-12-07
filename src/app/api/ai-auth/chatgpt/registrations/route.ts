import { NextResponse } from 'next/server';
import { readBoundedUtf8RequestBody } from '@/server/ai-provider-transport';
import { clearSiwcSession, findSiwcSession, invalidateSiwcAuthorizationForAccount, verifyLocalSiwcRequest } from '@/server/siwc/siwc-session-store';
import { removeSiwcAccountRegistration } from '@/server/siwc/siwc-metadata';
import { revokeSiwcCredentials } from '@/server/siwc/siwc-runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function json(body: unknown, status = 200): NextResponse {
  const response = NextResponse.json(body, { status });
  response.headers.set('Cache-Control', 'no-store, private');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  return response;
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const guard = verifyLocalSiwcRequest(request, true);
  if (!guard.ok) return json({ ok: false, errorCode: guard.errorCode, message: guard.message }, guard.status);

  const body = await readBoundedUtf8RequestBody(request, 1024);
  if (!body.ok) return json({ ok: false, errorCode: body.errorCode, message: body.errorMessage }, body.httpStatus);

  let accountRef: string;
  try {
    const parsed = JSON.parse(body.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Invalid request.');
    const value = (parsed as Record<string, unknown>).accountRef;
    if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value)) throw new Error('Invalid account selection.');
    accountRef = value;
  } catch {
    return json({ ok: false, errorCode: 'INVALID_ACCOUNT_SELECTION', message: 'Select a saved ChatGPT registration to remove.' }, 400);
  }

  let revocationAttempted = false;
  let revocationConfirmed: boolean | null = null;
  const session = findSiwcSession(request);
  const credentials = session?.credentials?.accountRef === accountRef ? session.credentials : null;
  const signInCancelled = session ? invalidateSiwcAuthorizationForAccount(session, accountRef) : false;
  if (session && credentials) {
    clearSiwcSession(session);
    revocationAttempted = true;
    revocationConfirmed = await revokeSiwcCredentials(credentials);
  } else if (session && signInCancelled) {
    // Forgetting a different pending registration must not clear the active
    // account's credentials or abort its inference session.
    // The in-flight callback observes the generation change and removes any
    // registration it may have persisted before noticing cancellation.
  }

  try {
    await removeSiwcAccountRegistration(accountRef);
  } catch {
    return json({
      ok: false,
      errorCode: 'REGISTRATION_REMOVAL_FAILED',
      message: 'The saved ChatGPT registration could not be removed. Refresh status and try again.',
      revocationAttempted,
      revocationConfirmed,
    }, 500);
  }

  return json({
    ok: true,
    removed: true,
    disconnected: Boolean(credentials),
    signInCancelled,
    revocationAttempted,
    revocationConfirmed,
  });
}
