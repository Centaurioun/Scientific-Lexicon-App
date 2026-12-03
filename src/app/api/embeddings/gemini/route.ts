import { NextRequest, NextResponse } from 'next/server';
import {
  RETIRED_GEMINI_EMBEDDING_MODEL,
  type GeminiEmbeddingBatchResponse,
} from '@/domain/semantic-embeddings';
import {
  MAX_EMBEDDING_HTTP_BODY_BYTES,
  readBoundedUtf8RequestBody,
  verifyAuthorizedExternalCaller,
} from '@/server/ai-provider-transport';

function disabledEmbeddingResponse(params: {
  modelId: string;
  errorCode: string;
  errorMessage: string;
  httpStatus: number;
}): NextResponse<GeminiEmbeddingBatchResponse> {
  return NextResponse.json(
    {
      ok: false,
      configured: false,
      modelId: params.modelId,
      modelVersion: 'retired-by-policy',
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

/**
 * Legacy paid Gemini Embedding route — fail-closed disabled per TF-FC-ADR-001 (FC03).
 * Retains caller auth and bounded intake guards so security tests prove zero unauthorized
 * or paid upstream egress. Full route retirement belongs to FC06.
 */
export async function POST(req: NextRequest) {
  const configuredModel =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || RETIRED_GEMINI_EMBEDDING_MODEL;

  const authCheck = verifyAuthorizedExternalCaller(req);
  if (!authCheck.ok) {
    return disabledEmbeddingResponse({
      modelId: configuredModel,
      errorCode: authCheck.errorCode,
      errorMessage: authCheck.errorMessage,
      httpStatus: authCheck.httpStatus,
    });
  }

  const bodyRead = await readBoundedUtf8RequestBody(req, MAX_EMBEDDING_HTTP_BODY_BYTES);
  if (!bodyRead.ok) {
    return disabledEmbeddingResponse({
      modelId: configuredModel,
      errorCode: bodyRead.errorCode,
      errorMessage: bodyRead.errorMessage,
      httpStatus: bodyRead.httpStatus,
    });
  }

  return disabledEmbeddingResponse({
    modelId: configuredModel,
    errorCode: 'PAID_EMBEDDING_RETIRED',
    errorMessage:
      'Paid remote Gemini Embedding API has been permanently retired by project policy (TF-FC-ADR-001). Local-only EmbeddingGemma 2 runs locally via Local Model settings; deterministic lexical + hybrid retrieval stays offline.',
    httpStatus: 410,
  });
}
