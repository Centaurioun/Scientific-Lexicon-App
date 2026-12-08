import { NextRequest, NextResponse } from 'next/server';
import { type ProviderReviewInvokeResponse } from '@/application/ai-providers';
import { buildProviderReviewPrompt } from '@/application/discover-ai-review';
import { DISCOVER_AI_REVIEW_SCHEMA_VERSION } from '@/domain/discover-ai-review';
import {
  acquireTransportQuota,
  invokeApprovedProviderJsonPrompt,
  MAX_AI_REVIEW_HTTP_BODY_BYTES,
  readBoundedUtf8RequestBody,
  recordProviderSuccess,
  resolveConfiguredProviderDefaultModel,
  resolveProviderCredentialForExecution,
  resolveStrictProviderModel,
  sanitizeTransportException,
  validateDiscoverAiReviewRequest,
  verifyAuthorizedExternalCaller,
} from '@/server/ai-provider-transport';
import { findSiwcSession, verifyLocalSiwcRequest } from '@/server/siwc/siwc-session-store';
import { invokeSiwcJson } from '@/server/siwc/siwc-runtime';

const CONSENT_ACCOUNT_HEADER = 'x-termforge-chatgpt-account-ref';
const CONSENT_EPOCH_HEADER = 'x-termforge-chatgpt-credential-epoch';

function consentIdentity(req: Request): { readonly accountRef: string; readonly credentialEpoch: number } | null {
  const accountRef = req.headers.get(CONSENT_ACCOUNT_HEADER);
  const epochHeader = req.headers.get(CONSENT_EPOCH_HEADER);
  if (!accountRef || !epochHeader || !/^\d+$/.test(epochHeader)) return null;
  const epoch = Number(epochHeader);
  return Number.isSafeInteger(epoch) ? { accountRef, credentialEpoch: epoch } : null;
}

function matchesConsentConnection(req: Request, session: NonNullable<ReturnType<typeof findSiwcSession>>): boolean {
  const expected = consentIdentity(req);
  return Boolean(expected && session.credentials?.accountRef === expected.accountRef &&
    session.credentials.credentialEpoch === expected.credentialEpoch &&
    session.credentialEpoch === expected.credentialEpoch);
}

/**
 * PR08 & FC03 — Shared ChatGPT / OpenAI Responses API Integration
 * via shared server transport gate (supports OPENAI_API_KEY or SIWC OAuth access token;
 * never uses OPENAI_SIWC_CLIENT_ID as bearer token or API key).
 */

export async function POST(req: NextRequest) {
  const requestedMode = req.headers.get('x-termforge-chatgpt-mode');
  if (requestedMode !== 'chatgpt-plan' && requestedMode !== 'api-key') {
    return NextResponse.json({
      ok: false,
      configured: Boolean(process.env.OPENAI_API_KEY?.trim()),
      reachabilityStatus: 'auth-or-config-missing',
      providerId: 'chatgpt-siwc',
      modelId: resolveConfiguredProviderDefaultModel('chatgpt-siwc'),
      errorCode: 'CHATGPT_CONNECTION_MODE_REQUIRED',
      errorMessage: 'Choose ChatGPT plan usage or the separately billed OpenAI API key mode before sending a request.',
      errorBoundary: 'app-route',
    } satisfies ProviderReviewInvokeResponse, { status: 400 });
  }
  const siwcSession = findSiwcSession(req);
  const useChatgptPlan = requestedMode === 'chatgpt-plan';
  const configuredDefaultModel = useChatgptPlan
    ? siwcSession?.selectedModelId ?? ''
    : resolveConfiguredProviderDefaultModel('chatgpt-siwc');
  const openAiApiKey = process.env.OPENAI_API_KEY?.trim();
  const hasOpenAiApiKey = Boolean(openAiApiKey);
  const hasAnyConfig = useChatgptPlan
    ? Boolean(siwcSession?.credentials)
    : hasOpenAiApiKey;

  const authCheck = verifyAuthorizedExternalCaller(req);
  if (!authCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: hasAnyConfig,
        reachabilityStatus: authCheck.reachabilityStatus,
        providerId: 'chatgpt-siwc',
        modelId: configuredDefaultModel,
        errorCode: authCheck.errorCode,
        errorMessage: authCheck.errorMessage,
        errorBoundary: authCheck.errorBoundary,
      } satisfies ProviderReviewInvokeResponse,
      { status: authCheck.httpStatus },
    );
  }

  if (!hasAnyConfig) {
    const missingPlanSession = useChatgptPlan;
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: 'auth-or-config-missing',
        providerId: 'chatgpt-siwc',
        modelId: configuredDefaultModel,
        errorCode: missingPlanSession ? 'SIWC_LOCAL_SESSION_REQUIRED' : 'OPENAI_API_KEY_MISSING',
        errorMessage: missingPlanSession
          ? 'ChatGPT plan mode was selected, but this local browser session has no active SIWC authorization. Reconnect in AI Control Center; no API billing fallback was attempted.'
          : 'OpenAI API key mode was selected, but OPENAI_API_KEY is not configured. Connect ChatGPT plan access or use Manual Packet Exchange.',
        setupInstructions: missingPlanSession
          ? 'Sign in through the local AI Control Center and select a model. This mode never falls back to API billing.'
          : 'Configure OPENAI_API_KEY only if API-billed access is intended, then choose API key mode explicitly.',
        errorBoundary: 'app-route',
      } satisfies ProviderReviewInvokeResponse,
      { status: 503 },
    );
  }

  if (useChatgptPlan && (!siwcSession?.credentials || !configuredDefaultModel)) {
    return NextResponse.json({
      ok: false,
      configured: true,
      reachabilityStatus: 'auth-or-config-missing',
      providerId: 'chatgpt-siwc',
      modelId: '',
      errorCode: !siwcSession?.credentials ? 'SIWC_LOCAL_SESSION_REQUIRED' : 'SIWC_MODEL_NOT_SELECTED',
      errorMessage: !siwcSession?.credentials
        ? 'ChatGPT plan mode was selected, but this local session is unavailable. Reconnect; no API billing fallback was attempted.'
        : 'Choose and test a model from the signed-in ChatGPT account catalogue in AI Control Center.',
      errorBoundary: 'app-route',
    } satisfies ProviderReviewInvokeResponse, { status: 409 });
  }

  if (useChatgptPlan && siwcSession && !matchesConsentConnection(req, siwcSession)) {
    return NextResponse.json({
      ok: false,
      configured: true,
      reachabilityStatus: 'unverified',
      providerId: 'chatgpt-siwc',
      modelId: configuredDefaultModel,
      errorCode: 'CONSENT_CONNECTION_STALE',
      errorMessage: 'The ChatGPT account connection changed after consent. Refresh status and review the outbound request again.',
      errorBoundary: 'app-route',
    } satisfies ProviderReviewInvokeResponse, { status: 409 });
  }

  if (useChatgptPlan) {
    const localGuard = verifyLocalSiwcRequest(req, true);
    if (!localGuard.ok) {
      return NextResponse.json({ ok: false, configured: false, reachabilityStatus: 'auth-or-config-missing', providerId: 'chatgpt-siwc', modelId: '', errorCode: localGuard.errorCode, errorMessage: localGuard.message, errorBoundary: 'app-route' } satisfies ProviderReviewInvokeResponse, { status: localGuard.status });
    }
  }

  const defaultModelCheck = useChatgptPlan ? { ok: true as const, modelId: configuredDefaultModel } : resolveStrictProviderModel(
    'chatgpt-siwc',
    undefined,
    configuredDefaultModel,
  );
  if (!defaultModelCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: defaultModelCheck.reachabilityStatus,
        providerId: 'chatgpt-siwc',
        modelId: configuredDefaultModel,
        errorCode: defaultModelCheck.errorCode,
        errorMessage: defaultModelCheck.errorMessage,
        errorBoundary: defaultModelCheck.errorBoundary,
      } satisfies ProviderReviewInvokeResponse,
      { status: defaultModelCheck.httpStatus },
    );
  }

  const quota = acquireTransportQuota(authCheck.callerKey);
  if (!quota.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: quota.reachabilityStatus,
        providerId: 'chatgpt-siwc',
        modelId: defaultModelCheck.modelId,
        errorCode: quota.errorCode,
        errorMessage: quota.errorMessage,
        errorBoundary: quota.errorBoundary,
      } satisfies ProviderReviewInvokeResponse,
      { status: quota.httpStatus },
    );
  }

  try {
    const bodyRead = await readBoundedUtf8RequestBody(req, MAX_AI_REVIEW_HTTP_BODY_BYTES);
    if (!bodyRead.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: bodyRead.reachabilityStatus,
          providerId: 'chatgpt-siwc',
          modelId: defaultModelCheck.modelId,
          errorCode: bodyRead.errorCode,
          errorMessage: bodyRead.errorMessage,
          errorBoundary: bodyRead.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: bodyRead.httpStatus },
      );
    }

    const validated = await validateDiscoverAiReviewRequest({
      rawBodyText: bodyRead.text,
      providerId: 'chatgpt-siwc',
      configuredDefaultModel,
      ...(useChatgptPlan ? { dynamicAllowedModelIds: siwcSession!.credentials!.models.map((model) => model.id) } : {}),
    });
    if (!validated.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: validated.reachabilityStatus,
          providerId: 'chatgpt-siwc',
          modelId: defaultModelCheck.modelId,
          errorCode: validated.errorCode,
          errorMessage: validated.errorMessage,
          errorBoundary: validated.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: validated.httpStatus },
      );
    }

    const { request: body, modelId } = validated;
    if (useChatgptPlan) {
      const invoked = await invokeSiwcJson({
        session: siwcSession!,
        modelId,
        prompt: buildProviderReviewPrompt(body.packet),
        requestSignal: req.signal,
        expectedIdentity: consentIdentity(req)!,
      });
      if (!invoked.ok) {
        return NextResponse.json({
          ok: false,
          configured: true,
          reachabilityStatus: 'unverified',
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: invoked.errorCode,
          errorMessage: invoked.message,
          errorBoundary: 'upstream-provider',
          outcomeClassification: invoked.diagnostic?.outcomeClassification ?? 'uncertain-after-dispatch',
          ...(invoked.diagnostic ? { stageDiagnostic: invoked.diagnostic } : {}),
        } satisfies ProviderReviewInvokeResponse, { status: invoked.status });
      }
      if (!matchesConsentConnection(req, siwcSession!)) {
        return NextResponse.json({
          ok: false,
          configured: true,
          reachabilityStatus: 'unverified',
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: 'CONSENT_CONNECTION_STALE',
          errorMessage: 'The ChatGPT account connection changed during inference. The result was discarded; review the outbound request again.',
          errorBoundary: 'app-route',
          outcomeClassification: 'uncertain-after-dispatch',
        } satisfies ProviderReviewInvokeResponse, { status: 409 });
      }
      const normalized = {
        ...invoked.value,
        schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
        packetDigest: body.packet.packetDigest,
        providerId: 'chatgpt-siwc',
        modelId,
        generatedAtIso: new Date().toISOString(),
      };
      return NextResponse.json({
        ok: true,
        configured: true,
        reachabilityStatus: 'reachable',
        providerId: 'chatgpt-siwc',
        modelId,
        rawResponseJson: JSON.stringify(normalized, null, 2),
        outcomeClassification: 'completed',
      } satisfies ProviderReviewInvokeResponse);
    }

    const credCheck = resolveProviderCredentialForExecution('chatgpt-siwc');
    if (!credCheck.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: credCheck.reachabilityStatus,
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: credCheck.errorCode,
          errorMessage: credCheck.errorMessage,
          setupInstructions: credCheck.setupInstructions,
          errorBoundary: credCheck.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: credCheck.httpStatus },
      );
    }

    const prompt = buildProviderReviewPrompt(body.packet);
    const invoked = await invokeApprovedProviderJsonPrompt({
      provider: 'chatgpt-siwc',
      modelId,
      prompt,
      credential: credCheck.credential,
      requestSignal: req.signal,
    });

    if (!invoked.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: invoked.reachabilityStatus,
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: invoked.errorCode,
          errorMessage: invoked.errorMessage,
          errorBoundary: invoked.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: invoked.httpStatus },
      );
    }

    const normalized = {
      ...invoked.parsedJson,
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: body.packet.packetDigest,
      providerId: 'chatgpt-siwc',
      modelId,
      generatedAtIso: new Date().toISOString(),
    };

    if (!useChatgptPlan) recordProviderSuccess('chatgpt-siwc');

    return NextResponse.json({
      ok: true,
      configured: true,
      reachabilityStatus: 'reachable',
      providerId: 'chatgpt-siwc',
      modelId,
      rawResponseJson: JSON.stringify(normalized, null, 2),
    } satisfies ProviderReviewInvokeResponse);
  } catch (err) {
    const safe = sanitizeTransportException(err, 'OpenAI Responses API');
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: safe.reachabilityStatus,
        providerId: 'chatgpt-siwc',
        modelId: defaultModelCheck.modelId,
        errorCode: safe.errorCode,
        errorMessage: safe.errorMessage,
        errorBoundary: 'unknown',
      } satisfies ProviderReviewInvokeResponse,
      { status: safe.httpStatus },
    );
  } finally {
    quota.release();
  }
}
