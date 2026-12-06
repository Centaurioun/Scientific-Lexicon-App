import { NextResponse } from 'next/server';
import {
  evaluateAndGroundStudioAdvisoryItems,
  type StudioAdvisoryCanonicalPayload,
} from '@/domain/writing-qa-advisory';
import {
  acquireTransportQuota,
  invokeApprovedProviderJsonPrompt,
  readBoundedUtf8RequestBody,
  recordProviderSuccess,
  resolveProviderCredentialForExecution,
  sanitizeTransportException,
  validateStudioAdvisoryEnvelopeRequest,
  verifyAuthorizedExternalCaller,
} from '@/server/ai-provider-transport';

const MAX_STUDIO_ADVISORY_HTTP_BODY_BYTES = 32 * 1024; // 32 KiB bounded

function buildStudioContextualPrompt(req: StudioAdvisoryCanonicalPayload): string {
  const conceptsBlock =
    req.scopedConcepts.length === 0
      ? 'None in current scope.'
      : req.scopedConcepts
          .map(
            (c) =>
              `- Concept ${c.conceptId} (preferred: "${c.preferredLabel}", protected: ${c.protectedByAssertion}): [${c.expressions.join(', ')}]`,
          )
          .join('\n');

  return [
    'You are TermForge Academic Studio Contextual Advisory (read-only, zero automatic rewrites).',
    'Ground every observation strictly on the provided passage span and scoped Lexicon concepts.',
    'Do not rewrite the manuscript. For protected concepts (protected: true), set optionalSuggestedPhrasing to null.',
    `Mode: ${req.mode} | Source language: ${req.sourceLanguage}${req.targetLanguage ? ` | Target language: ${req.targetLanguage}` : ''} | Section: ${req.declaredSection}`,
    req.focusedSpan
      ? `Focused UTF-16 span [${req.focusedSpan.start}, ${req.focusedSpan.end}): "${req.focusedSpan.surface}"`
      : 'Focused span: passage-level inspection',
    `Scoped Lexicon concepts:\n${conceptsBlock}`,
    `Source passage excerpt:\n"""\n${req.passageText}\n"""`,
    req.targetPassageText
      ? `Target passage excerpt:\n"""\n${req.targetPassageText}\n"""`
      : '',
    'Return strict JSON with shape: { "items": [ { "advisoryId": "adv-1", "focusSurface": "<exact substring from passage>", "groundedConceptId": "<conceptId or null>", "status": "consistent" | "terminology-drift" | "register-advisory" | "bilingual-alignment-note" | "protected-term-notice", "explanation": "<concise grounded explanation>", "optionalSuggestedPhrasing": "<optional advisory phrasing or null>", "autoRewriteApplied": false } ] }',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function POST(request: Request): Promise<NextResponse> {
  const initialAuth = verifyAuthorizedExternalCaller(request, {
    allowAiStudioBuiltInGemini: true,
  });
  if (!initialAuth.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: initialAuth.errorCode,
        errorMessage: initialAuth.errorMessage,
        errorBoundary: initialAuth.errorBoundary,
      },
      { status: initialAuth.httpStatus },
    );
  }

  const bodyRead = await readBoundedUtf8RequestBody(request, MAX_STUDIO_ADVISORY_HTTP_BODY_BYTES);
  if (!bodyRead.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: bodyRead.errorCode,
        errorMessage: bodyRead.errorMessage,
        errorBoundary: bodyRead.errorBoundary,
      },
      { status: bodyRead.httpStatus },
    );
  }

  const validated = await validateStudioAdvisoryEnvelopeRequest({
    rawBodyText: bodyRead.text,
  });
  if (!validated.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: validated.errorCode,
        errorMessage: validated.errorMessage,
        errorBoundary: validated.errorBoundary,
      },
      { status: validated.httpStatus },
    );
  }

  const { payload, modelId, suppliedDigest, computedDigest, oauthAccessToken } = validated;

  const callerAuth =
    payload.provider === 'gemini'
      ? initialAuth
      : verifyAuthorizedExternalCaller(request, { allowAiStudioBuiltInGemini: false });
  if (!callerAuth.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: callerAuth.errorCode,
        errorMessage: callerAuth.errorMessage,
        errorBoundary: callerAuth.errorBoundary,
      },
      { status: callerAuth.httpStatus },
    );
  }

  const credCheck = resolveProviderCredentialForExecution(payload.provider, oauthAccessToken);
  if (!credCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: credCheck.errorCode,
        errorMessage: credCheck.errorMessage,
        errorBoundary: credCheck.errorBoundary,
      },
      { status: credCheck.httpStatus },
    );
  }

  if (!suppliedDigest) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'PAYLOAD_DIGEST_REQUIRED',
        errorMessage:
          'Studio advisory request must include a consent-bound canonical SHA-256 payloadDigest.',
        errorBoundary: 'app-route',
      },
      { status: 400 },
    );
  }

  if (suppliedDigest !== computedDigest) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'CONSENT_DIGEST_MISMATCH',
        errorMessage:
          'Consent payloadDigest does not match canonical outbound payload. Re-preview and re-consent before sending.',
        errorBoundary: 'app-route',
      },
      { status: 400 },
    );
  }

  const quota = acquireTransportQuota(callerAuth.callerKey);
  if (!quota.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: quota.errorCode,
        errorMessage: quota.errorMessage,
        errorBoundary: quota.errorBoundary,
      },
      { status: quota.httpStatus },
    );
  }

  const prompt = buildStudioContextualPrompt(payload);

  try {
    const invoked = await invokeApprovedProviderJsonPrompt({
      provider: payload.provider,
      modelId,
      prompt,
      credential: credCheck.credential,
      requestSignal: request.signal,
      maxOutputTokens: payload.provider === 'gemini' ? undefined : 1024,
    });

    if (!invoked.ok) {
      return NextResponse.json(
        {
          ok: false,
          errorCode: invoked.errorCode,
          errorMessage: invoked.errorMessage,
          errorBoundary: invoked.errorBoundary,
        },
        { status: invoked.httpStatus },
      );
    }

    const grounded = evaluateAndGroundStudioAdvisoryItems(
      invoked.parsedJson,
      payload,
      payload.provider,
      modelId,
    );
    if (!grounded.ok) {
      return NextResponse.json(
        {
          ok: false,
          errorCode: grounded.errorCode,
          errorMessage: grounded.errorMessage,
          errorBoundary: 'upstream-provider',
        },
        { status: 502 },
      );
    }

    recordProviderSuccess(payload.provider);
    return NextResponse.json({
      ok: true,
      payloadDigest: computedDigest,
      advisory: grounded.advisory,
      rejectedItemCount: grounded.rejectedItemCount,
      rejectionReasons: grounded.rejectionReasons,
    });
  } catch (err) {
    const safe = sanitizeTransportException(err, 'Studio Contextual Advisory API');
    return NextResponse.json(
      {
        ok: false,
        errorCode: safe.errorCode,
        errorMessage: safe.errorMessage,
        errorBoundary: 'unknown',
      },
      { status: safe.httpStatus },
    );
  } finally {
    quota.release();
  }
}
