import { NextRequest, NextResponse } from 'next/server';
import {
  parseUpstreamProviderJsonResponse,
  type ProviderReviewInvokeRequest,
  type ProviderReviewInvokeResponse,
} from '@/application/ai-providers';
import { buildProviderReviewPrompt } from '@/application/discover-ai-review';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
} from '@/domain/discover-ai-review';

/**
 * PR09 — Permitted Anthropic Claude API Integration
 *
 * Security & Policy Invariants:
 * - Never uses consumer Claude Free/Pro/Max or Claude Code OAuth tokens, browser
 *   cookies, or private web endpoints.
 * - Uses only a server-side `ANTHROPIC_API_KEY` via the official Anthropic Messages API
 *   with explicit per-run researcher consent and billing disclosure.
 * - When `ANTHROPIC_API_KEY` is unconfigured, returns an honest setup/unavailable state
 *   and directs the researcher to the built-in Manual Claude Packet Exchange workflow.
 */

export async function POST(req: NextRequest) {
  const defaultModel =
    process.env.ANTHROPIC_REVIEW_MODEL?.trim() || 'claude-3-5-sonnet-latest';
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  const messagesEndpoint =
    process.env.ANTHROPIC_MESSAGES_API_URL?.trim() ||
    'https://api.anthropic.com/v1/messages';

  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: 'auth-or-config-missing',
        providerId: 'claude',
        modelId: defaultModel,
        errorCode: 'ANTHROPIC_API_KEY_MISSING',
        errorMessage:
          'Server environment variable ANTHROPIC_API_KEY is not configured.',
        setupInstructions:
          'Configure a commercial Anthropic Console API key (ANTHROPIC_API_KEY) on the server, or use the Manual Claude Packet Exchange (Export Packet JSON -> review in Claude -> Import Response JSON). Consumer Claude subscription OAuth tokens are not supported.',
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
          providerId: 'claude',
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
          providerId: 'claude',
          modelId: defaultModel,
          errorCode: 'CONSENT_REQUIRED',
          errorMessage:
            'Explicit per-run researcher consent (including Anthropic Console API billing acknowledgement) is required before invoking Claude.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 400 },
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
          providerId: 'claude',
          modelId: defaultModel,
          errorCode: 'INVALID_PACKET',
          errorMessage: 'Invalid or unsupported DiscoverAiReviewPacketV1 payload.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 400 },
      );
    }

    const modelId = (body.modelId || defaultModel).trim();
    const prompt = buildProviderReviewPrompt(body.packet);

    const upstreamRes = await fetch(messagesEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: modelId,
        max_tokens: 4096,
        temperature: 0.1,
        messages: [
          {
            role: 'user',
            content: prompt,
          },
        ],
      }),
    });

    const parsedUpstream = await parseUpstreamProviderJsonResponse<{
      content?: Array<{ type?: string; text?: string }>;
    }>(upstreamRes, 'Anthropic Messages API');
    if (!parsedUpstream.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: parsedUpstream.reachabilityStatus,
          providerId: 'claude',
          modelId,
          errorCode: parsedUpstream.errorCode,
          errorMessage: parsedUpstream.errorMessage,
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const upstreamJson = parsedUpstream.data;
    const contentBlock = Array.isArray(upstreamJson?.content)
      ? upstreamJson.content.find((b: { type?: string }) => b.type === 'text')
      : undefined;
    const rawText: string = (contentBlock?.text ?? '').trim();

    if (!rawText) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'claude',
          modelId,
          errorCode: 'EMPTY_MODEL_RESPONSE',
          errorMessage: 'Anthropic Messages API returned an empty text block.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    // Extract JSON object if wrapped in markdown fences
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const jsonString = jsonMatch ? jsonMatch[0] : rawText;
    const parsed = JSON.parse(jsonString);

    const normalized = {
      ...parsed,
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: body.packet.packetDigest,
      providerId: 'claude',
      modelId,
      generatedAtIso: new Date().toISOString(),
    };

    return NextResponse.json({
      ok: true,
      configured: true,
      providerId: 'claude',
      modelId,
      rawResponseJson: JSON.stringify(normalized, null, 2),
    } satisfies ProviderReviewInvokeResponse);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Anthropic Messages API request failed.';
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        providerId: 'claude',
        modelId: defaultModel,
        errorCode: 'CLAUDE_PROVIDER_ERROR',
        errorMessage: message,
      } satisfies ProviderReviewInvokeResponse,
      { status: 502 },
    );
  }
}
