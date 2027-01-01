import { NextResponse } from 'next/server';
import { loadOrInitializeSiwcMetadata } from '@/server/siwc/siwc-metadata';
import {
  findSiwcSession,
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

export async function GET(request: Request): Promise<NextResponse> {
  if (!isLocalSiwcRuntimeAvailable()) {
    return json({
      ok: true,
      localRuntimeEnabled: false,
      localUsePathAvailable: false,
      registrationEligibilityConfirmed: isSiwcRegistrationEligibilityConfirmed(),
      eligibilityNotice: 'Local ChatGPT sign-in is available only in the development loopback runtime. This deployment does not accept local SIWC registration.',
      registrationCount: 0,
      accounts: [],
      connection: {
        authenticated: false,
        planUsageEnabled: false,
        accountRef: null,
        credentialEpoch: 0,
        accessTokenExpiresAt: null,
        accessTokenFresh: false,
        models: [],
        selectedModelId: null,
        modelsFetchedAt: null,
        lastSuccessfulRequestIso: null,
        lastSuccessfulTestIso: null,
      },
    });
  }
  const guard = verifyLocalSiwcRequest(request, false);
  if (!guard.ok) return json({ ok: false, errorCode: guard.errorCode, message: guard.message }, guard.status);
  try {
    const metadata = await loadOrInitializeSiwcMetadata();
    const found = findSiwcSession(request);
    const result = found
      ? { session: found, setCookie: null }
      : getOrCreateSiwcSession(request, metadata.accounts);
    result.session.accounts = metadata.accounts;
    const credentials = result.session.credentials;
    const response = json({
      ok: true,
      localRuntimeEnabled: isLocalSiwcRuntimeAvailable(),
      localUsePathAvailable: isLocalSiwcRuntimeAvailable() && isSiwcRegistrationEligibilityConfirmed(),
      registrationEligibilityConfirmed: isSiwcRegistrationEligibilityConfirmed(),
      eligibilityNotice: !isLocalSiwcRuntimeAvailable()
        ? 'Local ChatGPT sign-in is available only in the development loopback runtime.'
        : !isSiwcRegistrationEligibilityConfirmed()
          ? 'Local runtime is available. Live SIWC registration is disabled until TermForge use is confirmed eligible under OpenAI’s current local-app requirements.'
          : 'Runtime registration is enabled; account plan permission is checked after sign-in.',
      registrationCount: metadata.accounts.length,
      accounts: metadata.accounts.map((account) => ({
        accountRef: account.accountRef,
        connectedPreviously: true,
        lastValidatedAt: account.lastValidatedAt,
      })),
      connection: credentials
        ? {
            authenticated: true,
            planUsageEnabled: credentials.scopes.has('chatgpt.tokens.use.direct'),
            accountRef: credentials.accountRef,
            credentialEpoch: credentials.credentialEpoch,
            accessTokenExpiresAt: new Date(credentials.expiresAtMs).toISOString(),
            accessTokenFresh: credentials.expiresAtMs > Date.now(),
            models: credentials.models,
            selectedModelId: result.session.selectedModelId,
            modelsFetchedAt: credentials.modelsFetchedAt,
            lastSuccessfulRequestIso: credentials.lastSuccessAt,
            lastSuccessfulTestIso: result.session.lastSuccessfulTestIso,
          }
        : {
            authenticated: false,
            planUsageEnabled: false,
            accountRef: null,
            credentialEpoch: result.session.credentialEpoch,
            accessTokenExpiresAt: null,
            accessTokenFresh: false,
            models: [],
            selectedModelId: null,
            modelsFetchedAt: null,
            lastSuccessfulRequestIso: null,
            lastSuccessfulTestIso: null,
          },
    }, 200, result.setCookie);
    return response;
  } catch {
    return json({
      ok: false,
      errorCode: 'SIWC_METADATA_UNAVAILABLE',
      message: 'Private ChatGPT registration metadata could not be safely read. No provider request was made.',
    }, 503);
  }
}
