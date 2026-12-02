import { NextRequest, NextResponse } from 'next/server';
import { parseUpstreamProviderJsonResponse } from '@/application/ai-providers';
import {
  DEFAULT_GEMINI_EMBEDDING_MODEL,
  EmbeddingIndexScopeKey,
  EmbeddingTaskType,
  GeminiEmbeddingBatchRequest,
  GeminiEmbeddingBatchResponse,
  ValidatedEmbeddingRecord,
  validateAndNormalizeEmbeddingVector,
} from '@/domain/semantic-embeddings';

const MAX_EMBEDDING_ITEMS_PER_REQUEST = 120;

interface GeminiBatchEmbedResponse {
  embeddings?: Array<{
    values?: number[];
  }>;
  error?: {
    message?: string;
  };
}

export async function POST(req: NextRequest) {
  try {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const configuredModel =
      process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL;

    if (!apiKey || apiKey.length === 0) {
      const unconfiguredResp: GeminiEmbeddingBatchResponse = {
        ok: false,
        configured: false,
        modelId: configuredModel,
        modelVersion: 'unconfigured',
        taskType: 'SEMANTIC_SIMILARITY',
        dimension: 0,
        normalization: 'l2-unit-v1',
        records: [],
        errorCode: 'GEMINI_API_KEY_MISSING',
        errorMessage:
          'Server environment variable GEMINI_API_KEY is not configured. Configure GEMINI_API_KEY on the server or use local deterministic lexical similarity.',
      };
      return NextResponse.json(unconfiguredResp, { status: 503 });
    }

    const body = (await req.json()) as GeminiEmbeddingBatchRequest;
    if (!body || body.userConsented !== true) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          modelId: configuredModel,
          modelVersion: 'v1',
          taskType: 'SEMANTIC_SIMILARITY',
          dimension: 0,
          normalization: 'l2-unit-v1',
          records: [],
          errorCode: 'CONSENT_REQUIRED',
          errorMessage:
            'Explicit per-run user consent is required before sending candidate or lexicon strings to Gemini Embedding 2.',
        } satisfies GeminiEmbeddingBatchResponse,
        { status: 400 },
      );
    }

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          modelId: configuredModel,
          modelVersion: 'v1',
          taskType: 'SEMANTIC_SIMILARITY',
          dimension: 0,
          normalization: 'l2-unit-v1',
          records: [],
          errorCode: 'EMPTY_ITEMS',
          errorMessage: 'At least one item is required for embedding computation.',
        } satisfies GeminiEmbeddingBatchResponse,
        { status: 400 },
      );
    }

    if (body.items.length > MAX_EMBEDDING_ITEMS_PER_REQUEST) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          modelId: configuredModel,
          modelVersion: 'v1',
          taskType: 'SEMANTIC_SIMILARITY',
          dimension: 0,
          normalization: 'l2-unit-v1',
          records: [],
          errorCode: 'BATCH_TOO_LARGE',
          errorMessage: `Embedding batch size (${body.items.length}) exceeds maximum limit of ${MAX_EMBEDDING_ITEMS_PER_REQUEST}.`,
        } satisfies GeminiEmbeddingBatchResponse,
        { status: 400 },
      );
    }

    const rawModelId = (body.modelId || configuredModel).trim();
    const modelResource = rawModelId.startsWith('models/')
      ? rawModelId
      : `models/${rawModelId}`;
    const taskType: EmbeddingTaskType = body.taskType || 'SEMANTIC_SIMILARITY';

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
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({ requests }),
    });

    const parsedRes = await parseUpstreamProviderJsonResponse<GeminiBatchEmbedResponse>(
      res,
      'Gemini Embedding API',
    );
    if (!parsedRes.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          modelId: rawModelId,
          modelVersion: 'v1',
          taskType,
          dimension: 0,
          normalization: 'l2-unit-v1',
          records: [],
          errorCode: parsedRes.errorCode,
          errorMessage: parsedRes.errorMessage,
        } satisfies GeminiEmbeddingBatchResponse,
        { status: 502 },
      );
    }

    const data = parsedRes.data;

    const rawEmbeddings = data.embeddings ?? [];
    if (rawEmbeddings.length !== body.items.length) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          modelId: rawModelId,
          modelVersion: 'v1',
          taskType,
          dimension: 0,
          normalization: 'l2-unit-v1',
          records: [],
          errorCode: 'EMBEDDING_COUNT_MISMATCH',
          errorMessage: `Expected ${body.items.length} embeddings from provider, received ${rawEmbeddings.length}.`,
        } satisfies GeminiEmbeddingBatchResponse,
        { status: 502 },
      );
    }

    let expectedDimension: number | undefined;
    const nowIso = new Date().toISOString();
    const records: ValidatedEmbeddingRecord[] = [];

    for (let i = 0; i < body.items.length; i++) {
      const item = body.items[i]!;
      const rawValues = rawEmbeddings[i]?.values;
      const validated = validateAndNormalizeEmbeddingVector(rawValues, expectedDimension);
      if (!validated.ok) {
        return NextResponse.json(
          {
            ok: false,
            configured: true,
            modelId: rawModelId,
            modelVersion: 'v1',
            taskType,
            dimension: 0,
            normalization: 'l2-unit-v1',
            records: [],
            errorCode: 'INVALID_EMBEDDING_VECTOR',
            errorMessage: `Item "${item.surface}": ${validated.error}`,
          } satisfies GeminiEmbeddingBatchResponse,
          { status: 502 },
        );
      }

      expectedDimension = validated.dimension;
      const scope: EmbeddingIndexScopeKey = {
        modelId: rawModelId,
        modelVersion: 'v1',
        taskType,
        dimension: validated.dimension,
        normalization: 'l2-unit-v1',
      };

      records.push({
        itemId: item.itemId,
        surface: item.surface,
        language: item.language,
        kind: item.kind,
        conceptId: item.conceptId,
        vector: validated.vector,
        scope,
        computedAtIso: nowIso,
      });
    }

    return NextResponse.json({
      ok: true,
      configured: true,
      modelId: rawModelId,
      modelVersion: 'v1',
      taskType,
      dimension: expectedDimension ?? 0,
      normalization: 'l2-unit-v1',
      records,
    } satisfies GeminiEmbeddingBatchResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected embedding error';
    return NextResponse.json(
      {
        ok: false,
        configured: Boolean(process.env.GEMINI_API_KEY),
        modelId: process.env.GEMINI_EMBEDDING_MODEL || DEFAULT_GEMINI_EMBEDDING_MODEL,
        modelVersion: 'v1',
        taskType: 'SEMANTIC_SIMILARITY',
        dimension: 0,
        normalization: 'l2-unit-v1',
        records: [],
        errorCode: 'PROVIDER_REQUEST_FAILED',
        errorMessage: message,
      } satisfies GeminiEmbeddingBatchResponse,
      { status: 502 },
    );
  }
}

