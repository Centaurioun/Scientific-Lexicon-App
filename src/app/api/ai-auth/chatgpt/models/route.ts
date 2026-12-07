import { NextResponse } from 'next/server';
import { fetchSiwcModels } from '@/server/siwc/siwc-runtime';
import { findSiwcSession, verifyLocalSiwcRequest } from '@/server/siwc/siwc-session-store';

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
  if (!session) return json({ ok: false, errorCode: 'LOCAL_SESSION_REQUIRED', message: 'Refresh AI connection status before requesting models.' }, 401);
  const result = await fetchSiwcModels(session);
  if (!result.ok) return json({ ok: false, errorCode: result.errorCode, message: result.message }, result.status);
  return json({ ok: true, models: result.value.models, fetchedAt: result.value.fetchedAt });
}
