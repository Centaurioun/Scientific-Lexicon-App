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
  const configuredDefaultModel = process.env.GEMINI_REVIEW_MODEL?.trim() || 'gemini-2.5-flash';
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  const authCheck = verifyAuthorizedExternalCaller(req);
  if (!authCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: Boolean(apiKey),
        reachabilityStatus: authCheck.reachabilityStatus,
        providerId: 'gemini',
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
        providerId: 'gemini',
        modelId: configuredDefaultModel,
        errorCode: 'GEMINI_API_KEY_MISSING',
        errorMessage:
          'Server environment variable GEMINI_API_KEY is not configured. Export the AI Review Packet JSON or configure GEMINI_API_KEY on the server.',
        setupInstructions:
          'Set GEMINI_API_KEY in the server environment (.env.local) to enable direct Gemini review.',
        errorBoundary: 'app-route',
      } satisfies ProviderReviewInvokeResponse,
      { status: 503 },
    );
  }

  const defaultModelCheck = resolveStrictProviderModel('gemini', undefined, configuredDefaultModel);
  if (!defaultModelCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: defaultModelCheck.reachabilityStatus,
        providerId: 'gemini',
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
        providerId: 'gemini',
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
          providerId: 'gemini',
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
      providerId: 'gemini',
      configuredDefaultModel,
    });
    if (!validated.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: validated.reachabilityStatus,
          providerId: 'gemini',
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
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelId,
    )}:generateContent`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: createUpstreamAbortSignal(req.signal),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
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
          errorBoundary: parsedRes.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const text = (
      parsedRes.data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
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
          errorBoundary: 'upstream-provider',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    let parsedModelJson: Record<string, unknown>;
    try {
      const candidate = JSON.parse(text);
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
          providerId: 'gemini',
          modelId,
          errorCode: 'MALFORMED_MODEL_JSON',
          errorMessage: 'Gemini returned malformed JSON content.',
          errorBoundary: 'upstream-provider',
        } satisfies ProviderReviewInvokeResponse,
        { status: 502 },
      );
    }

    const normalized = {
      ...parsedModelJson,
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: body.packet.packetDigest,
      providerId: 'gemini',
      modelId,
      generatedAtIso: new Date().toISOString(),
    };

    recordProviderSuccess('gemini');

    return NextResponse.json({
      ok: true,
      configured: true,
      reachabilityStatus: 'reachable',
      providerId: 'gemini',
      modelId,
      rawResponseJson: JSON.stringify(normalized, null, 2),
    } satisfies ProviderReviewInvokeResponse);
  } catch (err) {
    const safe = sanitizeTransportException(err, 'Gemini API');
    return NextResponse.json(
      {
        ok: false,
        configured: true,
        reachabilityStatus: safe.reachabilityStatus,
        providerId: 'gemini',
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
