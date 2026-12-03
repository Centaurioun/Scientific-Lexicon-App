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

/**
 * PR08 & FC03 — Shared ChatGPT / OpenAI Responses API Integration
 * via shared server transport gate (supports OPENAI_API_KEY or SIWC OAuth access token;
 * never uses OPENAI_SIWC_CLIENT_ID as bearer token or API key).
 */

export async function POST(req: NextRequest) {
  const configuredDefaultModel = resolveConfiguredProviderDefaultModel('chatgpt-siwc');
  const siwcClientId = process.env.OPENAI_SIWC_CLIENT_ID?.trim();
  const openAiApiKey = process.env.OPENAI_API_KEY?.trim();
  const hasAnyConfig = Boolean(siwcClientId || (openAiApiKey && openAiApiKey !== siwcClientId));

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
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: 'auth-or-config-missing',
        providerId: 'chatgpt-siwc',
        modelId: configuredDefaultModel,
        errorCode: 'CHATGPT_SIWC_CLIENT_UNCONFIGURED',
        errorMessage:
          'OpenAI provider credentials are not configured (requires server OPENAI_API_KEY or registered OPENAI_SIWC_CLIENT_ID with session OAuth token).',
        setupInstructions:
          'Configure OPENAI_API_KEY or an approved OpenAI Sign in with ChatGPT OAuth 2.0 + PKCE client ID (OPENAI_SIWC_CLIENT_ID) + session token, or use Manual ChatGPT Packet Exchange.',
        errorBoundary: 'app-route',
      } satisfies ProviderReviewInvokeResponse,
      { status: 503 },
    );
  }

  const defaultModelCheck = resolveStrictProviderModel(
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
    const credCheck = resolveProviderCredentialForExecution(
      'chatgpt-siwc',
      body.oauthAccessToken,
    );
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

    recordProviderSuccess('chatgpt-siwc');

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
