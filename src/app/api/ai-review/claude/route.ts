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
 * PR09 & R1/H02 — Permitted Anthropic Claude API Integration
 * via shared server-only transport gate.
 */

export async function POST(req: NextRequest) {
  const configuredDefaultModel =
    process.env.ANTHROPIC_REVIEW_MODEL?.trim() || 'claude-3-5-sonnet-latest';
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  const messagesEndpoint =
    process.env.ANTHROPIC_MESSAGES_API_URL?.trim() || 'https://api.anthropic.com/v1/messages';

  const authCheck = verifyAuthorizedExternalCaller(req);
  if (!authCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: Boolean(apiKey),
        reachabilityStatus: authCheck.reachabilityStatus,
        providerId: 'claude',
        modelId: configuredDefaultModel,
        errorCode: authCheck.errorCode,
        errorMessage: authCheck.errorMessage,
        errorBoundary: authCheck.errorBoundary,
      } satisfies ProviderReviewInvokeResponse,
      { status: authCheck.httpStatus },
    );
  }

  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: 'auth-or-config-missing',
        providerId: 'claude',
        modelId: configuredDefaultModel,
        errorCode: 'ANTHROPIC_API_KEY_MISSING',
        errorMessage: 'Server environment variable ANTHROPIC_API_KEY is not configured.',
        setupInstructions:
          'Configure a commercial Anthropic Console API key (ANTHROPIC_API_KEY) on the server, or use Manual Claude Packet Exchange.',
        errorBoundary: 'app-route',
      } satisfies ProviderReviewInvokeResponse,
      { status: 503 },
    );
  }

  const defaultModelCheck = resolveStrictProviderModel('claude', undefined, configuredDefaultModel);
  if (!defaultModelCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: defaultModelCheck.reachabilityStatus,
        providerId: 'claude',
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
        providerId: 'claude',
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
          providerId: 'claude',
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
      providerId: 'claude',
      configuredDefaultModel,
    });
    if (!validated.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: validated.reachabilityStatus,
          providerId: 'claude',
          modelId: defaultModelCheck.modelId,
          errorCode: validated.errorCode,
          errorMessage: validated.errorMessage,
          errorBoundary: validated.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: validated.httpStatus },
      );
    }

    const { request: body, modelId } = validated;
    const prompt = buildProviderReviewPrompt(body.packet);

    const upstreamRes = await fetch(messagesEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      signal: createUpstreamAbortSignal(req.signal),
      body: JSON.stringify({
        model: modelId,
        max_tokens: 4096,
        temperature: 0.1,
        messages: [{ role: 'user', content: prompt }],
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
          errorBoundary: parsedUpstream.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const contentBlock = Array.isArray(parsedUpstream.data?.content)
      ? parsedUpstream.data.content.find((b) => b.type === 'text')
      : undefined;
    const rawText = (contentBlock?.text ?? '').trim();

    if (!rawText) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: 'unverified',
          providerId: 'claude',
          modelId,
          errorCode: 'EMPTY_MODEL_RESPONSE',
          errorMessage: 'Anthropic Messages API returned an empty text block.',
          errorBoundary: 'upstream-provider',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const jsonString = jsonMatch ? jsonMatch[0] : rawText;

    let parsedModelJson: Record<string, unknown>;
    try {
      const candidate = JSON.parse(jsonString);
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
          providerId: 'claude',
          modelId,
          errorCode: 'MALFORMED_MODEL_JSON',
          errorMessage: 'Anthropic Messages API returned malformed JSON content.',
          errorBoundary: 'upstream-provider',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const normalized = {
      ...parsedModelJson,
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: body.packet.packetDigest,
      providerId: 'claude',
      modelId,
      generatedAtIso: new Date().toISOString(),
    };

    recordProviderSuccess('claude');

    return NextResponse.json({
      ok: true,
      configured: true,
      reachabilityStatus: 'reachable',
      providerId: 'claude',
      modelId,
      rawResponseJson: JSON.stringify(normalized, null, 2),
    } satisfies ProviderReviewInvokeResponse);
  } catch (err) {
    const safe = sanitizeTransportException(err, 'Anthropic Messages API');
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: safe.reachabilityStatus,
        providerId: 'claude',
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
