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

/**
 * PR09 & FC03 — Permitted Anthropic Claude API Integration
 * via shared server-only transport gate.
 */

export async function POST(req: NextRequest) {
  const configuredDefaultModel = resolveConfiguredProviderDefaultModel('claude');
  const hasApiKey = Boolean(process.env.ANTHROPIC_API_KEY?.trim());

  const authCheck = verifyAuthorizedExternalCaller(req);
  if (!authCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: hasApiKey,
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

  const credCheck = resolveProviderCredentialForExecution('claude');
  if (!credCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reachabilityStatus: credCheck.reachabilityStatus,
        providerId: 'claude',
        modelId: configuredDefaultModel,
        errorCode: credCheck.errorCode,
        errorMessage: credCheck.errorMessage,
        setupInstructions: credCheck.setupInstructions,
        errorBoundary: credCheck.errorBoundary,
      } satisfies ProviderReviewInvokeResponse,
      { status: credCheck.httpStatus },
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

    const invoked = await invokeApprovedProviderJsonPrompt({
      provider: 'claude',
      modelId,
      prompt,
      credential: credCheck.credential,
      requestSignal: req.signal,
      maxOutputTokens: 4096,
    });

    if (!invoked.ok) {
      return NextResponse.json(
        {
          ok: false,
          configured: true,
          reachabilityStatus: invoked.reachabilityStatus,
          providerId: 'claude',
          modelId,
          errorCode: invoked.errorCode,
          errorMessage: invoked.errorMessage,
          errorBoundary: invoked.errorBoundary,
        } satisfies ProviderReviewInvokeResponse,
        { status: invoked.httpStatus },
      );
    }

    const normalized = {
      ...invoked.parsedJson,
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
