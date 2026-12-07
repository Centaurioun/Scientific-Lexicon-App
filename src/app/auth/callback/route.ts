import { NextResponse } from 'next/server';
import { finishSiwcAuthorization } from '@/server/siwc/siwc-runtime';
import { configuredLocalSiwcOrigin, findSiwcSession, isLocalSiwcRuntimeAvailable, verifyLocalSiwcCallbackRequest } from '@/server/siwc/siwc-session-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function redirect(status: string): NextResponse {
  const url = new URL('/settings', configuredLocalSiwcOrigin());
  url.searchParams.set('chatgpt', status);
  const response = NextResponse.redirect(url, { status: 303 });
  response.headers.set('Cache-Control', 'no-store, private');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  response.headers.set('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  return response;
}

export async function GET(request: Request): Promise<NextResponse> {
  const guard = verifyLocalSiwcCallbackRequest(request);
  if (!guard.ok || !isLocalSiwcRuntimeAvailable()) {
    const response = NextResponse.json({ ok: false, errorCode: guard.ok ? 'LOCAL_SIWC_DISABLED' : guard.errorCode }, { status: guard.ok ? 403 : guard.status });
    response.headers.set('Cache-Control', 'no-store, private');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    return response;
  }
  const session = findSiwcSession(request);
  if (!session) return redirect('expired');
  const url = new URL(request.url);
  const result = await finishSiwcAuthorization({ session, query: url.searchParams });
  if (!result.ok) return redirect(result.errorCode === 'AUTHORIZATION_DENIED' ? 'cancelled' : 'failed');
  return redirect(result.value.planUsageEnabled ? 'connected' : 'permission-needed');
}
