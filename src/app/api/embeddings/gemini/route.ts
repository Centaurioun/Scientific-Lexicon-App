import { NextRequest, NextResponse } from 'next/server';
import { parseUpstreamProviderJsonResponse } from '@/application/ai-providers';
import {
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  type EmbeddingIndexScopeKey,
  type GeminiEmbeddingBatchResponse,
  type ValidatedEmbeddingRecord,
  validateAndNormalizeEmbeddingVector,
} from '@/domain/semantic-embeddings';
import {
  acquireTransportQuota,
  createUpstreamAbortSignal,
  MAX_EMBEDDING_HTTP_BODY_BYTES,
  readBoundedUtf8RequestBody,
  recordProviderSuccess,
  resolveStrictEmbeddingModel,
  sanitizeTransportException,
  validateGeminiEmbeddingBatchPayload,
  verifyAuthorizedExternalCaller,
} from '@/server/ai-provider-transport';

interface GeminiBatchEmbedResponse {
  embeddings?: Array<{
    values?: number[];
  }>;
  error?: {
    message?: string;
  };
}

function errorResponse(
  params: {
    configured: boolean;
    modelId: string;
    errorCode: string;
    errorMessage: string;
    httpStatus: number;
  },
): NextResponse<GeminiEmbeddingBatchResponse> {
  return NextResponse.json(
    {
      ok: false,
      configured: params.configured,
      modelId: params.modelId,
      modelVersion: params.configured ? 'v1' : 'unconfigured',
      taskType: 'SEMANTIC_SIMILARITY',
      dimension: 0,
      normalization: 'l2-unit-v1',
      records: [],
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
    } satisfies GeminiEmbeddingBatchResponse,
    { status: params.httpStatus },
  );
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const configuredModel =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL;

  const authCheck = verifyAuthorizedExternalCaller(req);
  if (!authCheck.ok) {
    return errorResponse({
      configured: Boolean(apiKey),
      modelId: configuredModel,
      errorCode: authCheck.errorCode,
      errorMessage: authCheck.errorMessage,
      httpStatus: authCheck.httpStatus,
    });
  }

  if (!apiKey) {
    return errorResponse({
      configured: false,
      modelId: configuredModel,
      errorCode: 'GEMINI_API_KEY_MISSING',
      errorMessage:
        'Server environment variable GEMINI_API_KEY is not configured. Configure GEMINI_API_KEY on the server or use local deterministic lexical similarity.',
      httpStatus: 503,
    });
  }

  const defaultModelCheck = resolveStrictEmbeddingModel(undefined, configuredModel);
  if (!defaultModelCheck.ok) {
    return errorResponse({
      configured: true,
      modelId: configuredModel,
      errorCode: defaultModelCheck.errorCode,
      errorMessage: defaultModelCheck.errorMessage,
      httpStatus: defaultModelCheck.httpStatus,
    });
  }

  const quota = acquireTransportQuota(authCheck.callerKey);
  if (!quota.ok) {
    return errorResponse({
      configured: true,
      modelId: defaultModelCheck.modelId,
      errorCode: quota.errorCode,
      errorMessage: quota.errorMessage,
      httpStatus: quota.httpStatus,
    });
  }

  try {
    const bodyRead = await readBoundedUtf8RequestBody(req, MAX_EMBEDDING_HTTP_BODY_BYTES);
    if (!bodyRead.ok) {
      return errorResponse({
        configured: true,
        modelId: defaultModelCheck.modelId,
        errorCode: bodyRead.errorCode,
        errorMessage: bodyRead.errorMessage,
        httpStatus: bodyRead.httpStatus,
      });
    }

    const validated = validateGeminiEmbeddingBatchPayload({
      rawBodyText: bodyRead.text,
      configuredDefaultModel: configuredModel,
    });
    if (!validated.ok) {
      return errorResponse({
        configured: true,
        modelId: defaultModelCheck.modelId,
        errorCode: validated.errorCode,
        errorMessage: validated.errorMessage,
        httpStatus: validated.httpStatus,
      });
    }

    const { request: body, modelId, taskType } = validated;
    const modelResource = `models/${modelId}`;

    const requests = body.items.map((item) => ({
      model: modelResource,
      content: {
        parts: [
          {
            text: item.contextHint
              ? `${item.surface} — ${item.contextHint}`
              : item.surface,
          },
        ],
      },
      taskType,
      ...(body.outputDimensionality
        ? { outputDimensionality: body.outputDimensionality }
        : {}),
    }));

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/${modelResource}:batchEmbedContents`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      signal: createUpstreamAbortSignal(req.signal),
      body: JSON.stringify({ requests }),
    });

    const parsedRes = await parseUpstreamProviderJsonResponse<GeminiBatchEmbedResponse>(
      res,
      'Gemini Embedding API',
    );
    if (!parsedRes.ok) {
      return errorResponse({
        configured: true,
        modelId,
        errorCode: parsedRes.errorCode,
        errorMessage: parsedRes.errorMessage,
        httpStatus: 502,
      });
    }

    const rawEmbeddings = parsedRes.data.embeddings ?? [];
    if (rawEmbeddings.length !== body.items.length) {
      return errorResponse({
        configured: true,
        modelId,
        errorCode: 'EMBEDDING_COUNT_MISMATCH',
        errorMessage: `Expected ${body.items.length} embeddings from provider, received ${rawEmbeddings.length}.`,
        httpStatus: 502,
      });
    }

    let expectedDimension: number | undefined;
    const nowIso = new Date().toISOString();
    const records: ValidatedEmbeddingRecord[] = [];

    for (let i = 0; i < body.items.length; i += 1) {
      const item = body.items[i]!;
      const rawValues = rawEmbeddings[i]?.values;
      const vectorCheck = validateAndNormalizeEmbeddingVector(rawValues, expectedDimension);
      if (!vectorCheck.ok) {
        return errorResponse({
          configured: true,
          modelId,
          errorCode: 'INVALID_EMBEDDING_VECTOR',
          errorMessage: `Item ${i + 1}: ${vectorCheck.error}`,
          httpStatus: 502,
        });
      }

      expectedDimension = vectorCheck.dimension;
      const scope: EmbeddingIndexScopeKey = {
        modelId,
        modelVersion: 'v1',
        taskType,
        dimension: vectorCheck.dimension,
        normalization: 'l2-unit-v1',
      };

      records.push({
        itemId: item.itemId,
        surface: item.surface,
        language: item.language,
        kind: item.kind,
        conceptId: item.conceptId,
        vector: vectorCheck.vector,
        scope,
        computedAtIso: nowIso,
      });
    }

    recordProviderSuccess('gemini-embeddings');

    return NextResponse.json({
      ok: true,
      configured: true,
      modelId,
      modelVersion: 'v1',
      taskType,
      dimension: expectedDimension ?? 0,
      normalization: 'l2-unit-v1',
      records,
    } satisfies GeminiEmbeddingBatchResponse);
  } catch (err) {
    const safe = sanitizeTransportException(err, 'Gemini Embedding API');
    return errorResponse({
      configured: true,
      modelId: defaultModelCheck.modelId,
      errorCode: safe.errorCode,
      errorMessage: safe.errorMessage,
      httpStatus: safe.httpStatus,
    });
  } finally {
    quota.release();
  }
}
