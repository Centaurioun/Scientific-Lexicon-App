import { NextRequest, NextResponse } from 'next/server';
import {
  ProviderReviewInvokeRequest,
  ProviderReviewInvokeResponse,
} from '@/application/ai-providers';
import { buildProviderReviewPrompt } from '@/application/discover-ai-review';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
} from '@/domain/discover-ai-review';

/**
 * PR08 — Supported ChatGPT Account-Based Integration (Sign in with ChatGPT + Public Responses API)
 *
 * Security & Compliance Invariants:
 * - Never reads `~/.codex/auth.json`, local Codex credentials, browser cookies, or
 *   undocumented ChatGPT web backend endpoints (`chatgpt.com/backend-api/*`).
 * - Requires an official OpenAI Sign in with ChatGPT OAuth 2.0 + PKCE client registration
 *   (`OPENAI_SIWC_CLIENT_ID`) and an explicit user-authorized OAuth bearer token.
 * - When `OPENAI_SIWC_CLIENT_ID` or an active OAuth token is absent, returns an honest
 *   setup/unavailable state and directs the researcher to the built-in Manual ChatGPT
 *   Packet Exchange workflow.
 */

export async function POST(req: NextRequest) {
  const defaultModel = process.env.OPENAI_REVIEW_MODEL?.trim() || 'gpt-4o-mini';
  const siwcClientId = process.env.OPENAI_SIWC_CLIENT_ID?.trim();
  const responsesEndpoint =
    process.env.OPENAI_RESPONSES_API_URL?.trim() || 'https://api.openai.com/v1/responses';

  if (!siwcClientId) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        providerId: 'chatgpt-siwc',
        modelId: defaultModel,
        errorCode: 'CHATGPT_SIWC_CLIENT_UNCONFIGURED',
        errorMessage:
          'Sign in with ChatGPT OAuth 2.0 + PKCE client registration (OPENAI_SIWC_CLIENT_ID) is not configured in this environment.',
        setupInstructions:
          'Configure an approved OpenAI Sign in with ChatGPT OAuth 2.0 + PKCE client ID (OPENAI_SIWC_CLIENT_ID) or use the Manual ChatGPT Packet Exchange (Export Packet JSON -> paste into ChatGPT -> Import Response JSON). TermForge never reads local Codex CLI credentials or browser session cookies.',
      } satisfies ProviderReviewInvokeResponse,
      { status: 503 },
    );
  }

  try {
    const rawBodyText = await req.text();
    if (
      new TextEncoder().encode(rawBodyText).byteLength >
      MAX_DISCOVER_AI_REVIEW_PACKET_BYTES * 2
    ) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'chatgpt-siwc',
          modelId: defaultModel,
          errorCode: 'PAYLOAD_TOO_LARGE',
          errorMessage: 'Request payload exceeds bounded AI Review packet size limit.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 400 },
      );
    }

    const body = JSON.parse(rawBodyText) as ProviderReviewInvokeRequest;
    if (!body || body.userConsented !== true) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'chatgpt-siwc',
          modelId: defaultModel,
          errorCode: 'CONSENT_REQUIRED',
          errorMessage:
            'Explicit per-run researcher consent is required before sending candidate groups to OpenAI.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 400 },
      );
    }

    const accessToken = body.oauthAccessToken?.trim();
    if (!accessToken) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'chatgpt-siwc',
          modelId: defaultModel,
          errorCode: 'CHATGPT_OAUTH_SESSION_REQUIRED',
          errorMessage:
            'No active Sign in with ChatGPT OAuth 2.0 + PKCE access token was provided for this session. Authenticate via Sign in with ChatGPT or use Manual ChatGPT Packet Exchange.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 401 },
      );
    }

    if (
      !body.packet ||
      body.packet.schemaVersion !== DISCOVER_AI_REVIEW_SCHEMA_VERSION
    ) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'chatgpt-siwc',
          modelId: defaultModel,
          errorCode: 'INVALID_PACKET',
          errorMessage: 'Invalid or unsupported DiscoverAiReviewPacketV1 payload.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 400 },
      );
    }

    const modelId = (body.modelId || defaultModel).trim();
    const prompt = buildProviderReviewPrompt(body.packet);

    const upstreamRes = await fetch(responsesEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        model: modelId,
        input: prompt,
        text: {
          format: {
            type: 'json_object',
          },
        },
      }),
    });

    if (!upstreamRes.ok) {
      const errText = await upstreamRes.text();
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: `OPENAI_HTTP_${upstreamRes.status}`,
          errorMessage: `OpenAI Responses API returned HTTP ${upstreamRes.status}: ${errText.slice(0, 300)}`,
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const upstreamJson = await upstreamRes.json();
    const outputText: string =
      upstreamJson?.output_text ??
      upstreamJson?.output?.[0]?.content?.[0]?.text ??
      '';

    if (!outputText) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'chatgpt-siwc',
          modelId,
          errorCode: 'EMPTY_MODEL_RESPONSE',
          errorMessage: 'OpenAI Responses API returned an empty output payload.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const parsed = JSON.parse(outputText);
    const normalized = {
      ...parsed,
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: body.packet.packetDigest,
      providerId: 'chatgpt-siwc',
      modelId,
      generatedAtIso: new Date().toISOString(),
    };

    return NextResponse.json({
      ok: true,
      configured: true,
      providerId: 'chatgpt-siwc',
      modelId,
      rawResponseJson: JSON.stringify(normalized, null, 2),
    } satisfies ProviderReviewInvokeResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OpenAI Responses API call failed.';
    return NextResponse.json(
      {
        ok: false,
        configured: Boolean(siwcClientId),
        providerId: 'chatgpt-siwc',
        modelId: defaultModel,
        errorCode: 'CHATGPT_PROVIDER_ERROR',
        errorMessage: message,
      } satisfies ProviderReviewInvokeResponse,
      { status: 502 },
    );
  }
}
