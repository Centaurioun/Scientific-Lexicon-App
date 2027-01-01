import { NextResponse } from 'next/server';
import { readBoundedUtf8RequestBody } from '@/server/ai-provider-transport';
import { invokeSiwcJson } from '@/server/siwc/siwc-runtime';
import { acquireSiwcSyntheticTest, findSiwcSession, verifyLocalSiwcRequest } from '@/server/siwc/siwc-session-store';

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
  if (!session) return json({ ok: false, errorCode: 'LOCAL_SESSION_REQUIRED', message: 'Refresh AI connection status before testing ChatGPT.' }, 401);
  const body = await readBoundedUtf8RequestBody(request, 4096);
  if (!body.ok) return json({ ok: false, errorCode: body.errorCode, message: body.errorMessage }, body.httpStatus);
  let modelId = '';
  try {
    const parsed = JSON.parse(body.text) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Invalid request.');
    const value = (parsed as Record<string, unknown>).modelId;
    if (typeof value !== 'string' || value.length > 200 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid model.');
    modelId = value;
  } catch {
    return json({ ok: false, errorCode: 'INVALID_TEST_REQUEST', message: 'Select a model from the current ChatGPT account catalogue.' }, 400);
  }
  const quota = acquireSiwcSyntheticTest(session);
  if (!quota.ok) {
    const response = json({ ok: false, errorCode: 'SIWC_TEST_RATE_LIMITED', message: 'Synthetic connection tests are limited to one at a time and three per minute.' }, 429);
    response.headers.set('Retry-After', String(quota.retryAfterSeconds));
    return response;
  }
  try {
  const credentialEpoch = session.credentialEpoch;
  const accountRef = session.credentials?.accountRef ?? null;
  const result = await invokeSiwcJson({
    session,
    modelId,
    prompt: 'Return exactly this JSON object and nothing else: {"termforge_connection_test":"ok"}',
    requestSignal: request.signal,
  });
  if (!result.ok) {
    return json(
      {
        ok: false,
        errorCode: result.errorCode,
        message: result.message,
        ...(result.diagnostic ? { stageDiagnostic: result.diagnostic } : {}),
      },
      result.status,
    );
  }
  if (session.credentialEpoch !== credentialEpoch || session.credentials?.credentialEpoch !== credentialEpoch || session.credentials?.accountRef !== accountRef) {
    return json({ ok: false, errorCode: 'STALE_CONNECTION', message: 'The ChatGPT connection changed during the synthetic test. The result was discarded.' }, 409);
  }
  if (result.value.termforge_connection_test !== 'ok') {
    return json({ ok: false, errorCode: 'TEST_RESPONSE_MISMATCH', message: 'ChatGPT completed the test but did not return the expected synthetic marker.' }, 502);
  }
  if (!session.credentials.models.some((model) => model.id === modelId)) {
    return json({ ok: false, errorCode: 'MODEL_NOT_IN_ACCOUNT_CATALOG', message: 'The model catalogue changed during the test. Select a current model.' }, 409);
  }
  session.selectedModelId = modelId;
  session.lastSuccessfulTestIso = new Date().toISOString();
  return json({ ok: true, completed: true });
  } finally {
    quota.release();
  }
}
