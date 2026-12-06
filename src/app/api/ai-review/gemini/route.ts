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

export async function POST(req: NextRequest) {
  const configuredDefaultModel = resolveConfiguredProviderDefaultModel('gemini');
  const hasApiKey = Boolean(process.env.GEMINI_API_KEY?.trim());

  const authCheck = verifyAuthorizedExternalCaller(req, {
    allowAiStudioBuiltInGemini: true,
  });
  if (!authCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: hasApiKey,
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

  const credCheck = resolveProviderCredentialForExecution('gemini');
  if (!credCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: credCheck.reachabilityStatus,
        providerId: 'gemini',
        modelId: configuredDefaultModel,
        errorCode: credCheck.errorCode,
        errorMessage: credCheck.errorMessage,
        setupInstructions: credCheck.setupInstructions,
        errorBoundary: credCheck.errorBoundary,
      } satisfies ProviderReviewInvokeResponse,
      { status: credCheck.httpStatus },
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
    const invoked = await invokeApprovedProviderJsonPrompt({
      provider: 'gemini',
      modelId,
      prompt,
      credential: credCheck.credential,
      requestSignal: req.signal,
      timeoutMs: 90_000,
    });

    if (!invoked.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: invoked.reachabilityStatus,
          providerId: 'gemini',
          modelId,
          errorCode: invoked.errorCode,
          errorMessage: invoked.errorMessage,
          errorBoundary: invoked.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: invoked.httpStatus },
      );
    }

    const parsedJson = invoked.parsedJson;
    const rawRecs = Array.isArray(parsedJson.groupRecommendations)
      ? parsedJson.groupRecommendations
      : Array.isArray(parsedJson.recommendations)
        ? parsedJson.recommendations
        : Array.isArray(parsedJson.candidateGroups)
          ? parsedJson.candidateGroups
          : [];
    const rawMissing = Array.isArray(parsedJson.missingTerms)
      ? parsedJson.missingTerms
      : Array.isArray(parsedJson.missingTermProposals)
        ? parsedJson.missingTermProposals
        : [];
    const rawRelations = Array.isArray(parsedJson.relationProposals)
      ? parsedJson.relationProposals
      : Array.isArray(parsedJson.relations)
        ? parsedJson.relations
        : [];

    const normalized = {
      ...parsedJson,
      schemaVersion: DISCOVER_AI_REVIEW_SCHEMA_VERSION,
      packetDigest: body.packet.packetDigest,
      providerId: 'gemini',
      modelId,
      generatedAtIso: new Date().toISOString(),
      groupRecommendations: rawRecs,
      missingTerms: rawMissing,
      relationProposals: rawRelations,
    };

    recordProviderSuccess('gemini');

    return NextResponse.json({
      ok: true,
      configured: true,
      reachabilityStatus: 'reachable',
      providerId: 'gemini',
      modelId,
      rawResponseJson: JSON.stringify(normalized),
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
