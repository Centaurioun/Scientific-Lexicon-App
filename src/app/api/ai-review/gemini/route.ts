import { NextRequest, NextResponse } from 'next/server';
import {
  isAllowedProviderModel,
  parseUpstreamProviderJsonResponse,
  type ProviderReviewInvokeRequest,
  type ProviderReviewInvokeResponse,
} from '@/application/ai-providers';
import { buildProviderReviewPrompt } from '@/application/discover-ai-review';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
} from '@/domain/discover-ai-review';

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    message?: string;
  };
}

export async function POST(req: NextRequest) {
  const defaultModel = process.env.GEMINI_REVIEW_MODEL?.trim() || 'gemini-2.5-flash';
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: 'auth-or-config-missing',
        providerId: 'gemini',
        modelId: defaultModel,
        errorCode: 'GEMINI_API_KEY_MISSING',
        errorMessage:
          'Server environment variable GEMINI_API_KEY is not configured. Export the AI Review Packet JSON or configure GEMINI_API_KEY on the server.',
        setupInstructions:
          'Set GEMINI_API_KEY in the server environment (.env.local) to enable direct Gemini review.',
      } satisfies ProviderReviewInvokeResponse,
      { status: 503 },
    );
  }

  try {
    const rawBodyText = await req.text();
    if (new TextEncoder().encode(rawBodyText).byteLength > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES * 2) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          providerId: 'gemini',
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
          providerId: 'gemini',
          modelId: defaultModel,
          errorCode: 'CONSENT_REQUIRED',
          errorMessage:
            'Explicit per-run researcher consent is required before sending candidate groups and snippets to Gemini.',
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
          providerId: 'gemini',
          modelId: defaultModel,
          errorCode: 'INVALID_PACKET',
          errorMessage: 'Invalid or unsupported DiscoverAiReviewPacketV1 payload.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 400 },
      );
    }

    const requestedModel = (body.modelId || defaultModel).trim();
    const modelId = isAllowedProviderModel('gemini', requestedModel)
      ? requestedModel
      : defaultModel;
    const prompt = buildProviderReviewPrompt(body.packet);
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelId,
    )}:generateContent`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }],
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      }),
    });

    const parsedRes = await parseUpstreamProviderJsonResponse<GeminiGenerateContentResponse>(
      res,
      'Gemini API',
    );
    if (!parsedRes.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: parsedRes.reachabilityStatus,
          providerId: 'gemini',
          modelId,
          errorCode: parsedRes.errorCode,
          errorMessage: parsedRes.errorMessage,
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const data = parsedRes.data;
    const text = (
      data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    ).trim();

    if (!text) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: 'unverified',
          providerId: 'gemini',
          modelId,
          errorCode: 'EMPTY_MODEL_RESPONSE',
          errorMessage: 'Gemini returned an empty response.',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const parsed = JSON.parse(text);
    const normalized = {
      ...parsed,
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: body.packet.packetDigest,
      providerId: 'gemini',
      modelId,
      generatedAtIso: new Date().toISOString(),
    };

    return NextResponse.json({
      ok: true,
      configured: true,
      reachabilityStatus: 'reachable',
      providerId: 'gemini',
      modelId,
      rawResponseJson: JSON.stringify(normalized, null, 2),
    } satisfies ProviderReviewInvokeResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gemini request failed.';
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: 'unverified',
        providerId: 'gemini',
        modelId: defaultModel,
        errorCode: 'GEMINI_PROVIDER_ERROR',
        errorMessage: message,
      } satisfies ProviderReviewInvokeResponse,
      { status: 502 },
    );
  }
}
