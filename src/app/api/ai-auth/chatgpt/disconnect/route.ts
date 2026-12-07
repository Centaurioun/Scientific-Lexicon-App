import { NextResponse } from 'next/server';
import { revokeSiwcCredentials } from '@/server/siwc/siwc-runtime';
import { clearSiwcSession, findSiwcSession, verifyLocalSiwcRequest } from '@/server/siwc/siwc-session-store';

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

export async function POST(request: Request): Promise<NextResponse> {
  const guard = verifyLocalSiwcRequest(request, true);
  if (!guard.ok) return json({ ok: false, errorCode: guard.errorCode, message: guard.message }, guard.status);
  const session = findSiwcSession(request);
  if (!session) return json({ ok: true, disconnected: true, revocationAttempted: false });
  const credentials = session.credentials;
  clearSiwcSession(session);
  if (credentials) await revokeSiwcCredentials(credentials);
  return json({ ok: true, disconnected: true, revocationAttempted: Boolean(credentials) });
}
