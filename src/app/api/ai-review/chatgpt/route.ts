import { NextRequest, NextResponse } from 'next/server';
import {
  parseUpstreamProviderJsonResponse,
  type ProviderReviewInvokeResponse,
} from '@/application/ai-providers';
import { buildProviderReviewPrompt } from '@/application/discover-ai-review';
import { DISCOVER_AI_REVIEW_SCHEMA_VERSION } from '@/domain/discover-ai-review';
import {
  acquireTransportQuota,
  createUpstreamAbortSignal,
  MAX_AI_REVIEW_HTTP_BODY_BYTES,
  readBoundedUtf8RequestBody,
  recordProviderSuccess,
  resolveStrictProviderModel,
  sanitizeTransportException,
  validateDiscoverAiReviewRequest,
  verifyAuthorizedExternalCaller,
} from '@/server/ai-provider-transport';

/**
 * PR08 & R1/H02 — Supported ChatGPT Account-Based Integration
 * (Sign in with ChatGPT + Public Responses API via shared server transport gate).
 */

export async function POST(req: NextRequest) {
  const configuredDefaultModel = process.env.OPENAI_REVIEW_MODEL?.trim() || 'gpt-4o-mini';
  const siwcClientId = process.env.OPENAI_SIWC_CLIENT_ID?.trim();
  const responsesEndpoint =
    process.env.OPENAI_RESPONSES_API_URL?.trim() || 'https://api.openai.com/v1/responses';

  const authCheck = verifyAuthorizedExternalCaller(req);
  if (!authCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: Boolean(siwcClientId),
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

  if (!siwcClientId) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: 'auth-or-config-missing',
        providerId: 'chatgpt-siwc',
        modelId: configuredDefaultModel,
        errorCode: 'CHATGPT_SIWC_CLIENT_UNCONFIGURED',
        errorMessage:
          'Sign in with ChatGPT OAuth 2.0 + PKCE client registration (OPENAI_SIWC_CLIENT_ID) is not configured in this environment.',
        setupInstructions:
          'Configure an approved OpenAI Sign in with ChatGPT OAuth 2.0 + PKCE client ID (OPENAI_SIWC_CLIENT_ID) or use Manual ChatGPT Packet Exchange.',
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
    const accessToken = body.oauthAccessToken?.trim();
    if (!accessToken) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: 'auth-or-config-missing',
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: 'CHATGPT_OAUTH_SESSION_REQUIRED',
          errorMessage:
            'No active Sign in with ChatGPT OAuth 2.0 + PKCE access token was provided for this session.',
          errorBoundary: 'app-route',
        } satisfies ProviderReviewInvokeResponse,
        { status: 401 },
      );
    }

    const prompt = buildProviderReviewPrompt(body.packet);
    const upstreamRes = await fetch(responsesEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      signal: createUpstreamAbortSignal(req.signal),
      body: JSON.stringify({
        model: modelId,
        input: prompt,
        text: { format: { type: 'json_object' } },
      }),
    });

    const parsedUpstream = await parseUpstreamProviderJsonResponse<{
      output_text?: string;
      output?: Array<{ content?: Array<{ text?: string }> }>;
    }>(upstreamRes, 'OpenAI Responses API');
    if (!parsedUpstream.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: parsedUpstream.reachabilityStatus,
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: parsedUpstream.errorCode,
          errorMessage: parsedUpstream.errorMessage,
          errorBoundary: parsedUpstream.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const outputText = (
      parsedUpstream.data?.output_text ??
      parsedUpstream.data?.output?.[0]?.content?.[0]?.text ??
      ''
    ).trim();

    if (!outputText) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: 'unverified',
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: 'EMPTY_MODEL_RESPONSE',
          errorMessage: 'OpenAI Responses API returned an empty output payload.',
          errorBoundary: 'upstream-provider',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    let parsedModelJson: Record<string, unknown>;
    try {
      const candidate = JSON.parse(outputText);
      if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
        throw new Error('non-object');
      }
      parsedModelJson = candidate as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: 'unverified',
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: 'MALFORMED_MODEL_JSON',
          errorMessage: 'OpenAI Responses API returned malformed JSON content.',
          errorBoundary: 'upstream-provider',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const normalized = {
      ...parsedModelJson,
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
