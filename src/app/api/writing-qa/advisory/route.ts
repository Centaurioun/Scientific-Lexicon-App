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
import { invokeSiwcJson } from '@/server/siwc/siwc-runtime';
import { findSiwcSession, verifyLocalSiwcRequest } from '@/server/siwc/siwc-session-store';

const MAX_STUDIO_ADVISORY_HTTP_BODY_BYTES = 32 * 1024; // 32 KiB bounded
const CONSENT_ACCOUNT_HEADER = 'x-termforge-chatgpt-account-ref';
const CONSENT_EPOCH_HEADER = 'x-termforge-chatgpt-credential-epoch';

function consentIdentity(request: Request): { readonly accountRef: string; readonly credentialEpoch: number } | null {
  const accountRef = request.headers.get(CONSENT_ACCOUNT_HEADER);
  const epochHeader = request.headers.get(CONSENT_EPOCH_HEADER);
  if (!accountRef || !epochHeader || !/^\d+$/.test(epochHeader)) return null;
  const epoch = Number(epochHeader);
  return Number.isSafeInteger(epoch) ? { accountRef, credentialEpoch: epoch } : null;
}

function matchesConsentConnection(request: Request, session: NonNullable<ReturnType<typeof findSiwcSession>>): boolean {
  const expected = consentIdentity(request);
  return Boolean(expected && session.credentials?.accountRef === expected.accountRef &&
    session.credentials.credentialEpoch === expected.credentialEpoch &&
    session.credentialEpoch === expected.credentialEpoch);
}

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
  const initialAuth = verifyAuthorizedExternalCaller(request);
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

  let rawRequest: unknown;
  try { rawRequest = JSON.parse(bodyRead.text) as unknown; } catch { rawRequest = null; }
  const envelope = typeof rawRequest === 'object' && rawRequest !== null ? rawRequest as Record<string, unknown> : {};
  const nestedPayload = typeof envelope.payload === 'object' && envelope.payload !== null ? envelope.payload as Record<string, unknown> : envelope;
  const requestedProvider = nestedPayload.provider;
  const requestedMode = request.headers.get('x-termforge-chatgpt-mode');
  const siwcSession = requestedProvider === 'chatgpt-siwc' ? findSiwcSession(request) : null;
  const useChatgptPlan = requestedProvider === 'chatgpt-siwc' && requestedMode === 'chatgpt-plan';
  if (requestedProvider === 'chatgpt-siwc' && requestedMode !== 'chatgpt-plan' && requestedMode !== 'api-key') {
    return NextResponse.json({ ok: false, errorCode: 'CHATGPT_CONNECTION_MODE_REQUIRED', errorMessage: 'Choose ChatGPT plan usage or the separately billed OpenAI API key mode before sending a request.', errorBoundary: 'app-route' }, { status: 400 });
  }
  if (useChatgptPlan && (!siwcSession?.credentials || !siwcSession.selectedModelId)) {
    return NextResponse.json({ ok: false, errorCode: 'SIWC_LOCAL_SESSION_REQUIRED', errorMessage: 'ChatGPT plan mode was selected, but this local browser session has no active model-tested SIWC authorization. Reconnect; no API billing fallback was attempted.', errorBoundary: 'app-route' }, { status: 409 });
  }
  if (useChatgptPlan) {
    const localGuard = verifyLocalSiwcRequest(request, true);
    if (!localGuard.ok) {
      return NextResponse.json({ ok: false, errorCode: localGuard.errorCode, errorMessage: localGuard.message, errorBoundary: 'app-route' }, { status: localGuard.status });
    }
    if (!matchesConsentConnection(request, siwcSession!)) {
      return NextResponse.json({
        ok: false,
        errorCode: 'CONSENT_CONNECTION_STALE',
        errorMessage: 'The ChatGPT account connection changed after consent. Refresh status and review the outbound request again.',
        errorBoundary: 'app-route',
      }, { status: 409 });
    }
  }

  const validated = await validateStudioAdvisoryEnvelopeRequest({
    rawBodyText: bodyRead.text,
    ...(useChatgptPlan ? { dynamicAllowedModelIds: siwcSession!.credentials!.models.map((model) => model.id) } : {}),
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

  const { payload, modelId, suppliedDigest, computedDigest } = validated;

  const callerAuth =
    payload.provider === 'gemini'
      ? initialAuth
      : verifyAuthorizedExternalCaller(request);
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

  const credCheck = useChatgptPlan ? null : resolveProviderCredentialForExecution(payload.provider);
  if (credCheck && !credCheck.ok) {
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
    const invoked = useChatgptPlan
      ? await invokeSiwcJson({
          session: siwcSession!,
          modelId,
          prompt,
          requestSignal: request.signal,
          expectedIdentity: consentIdentity(request)!,
        })
      : await invokeApprovedProviderJsonPrompt({
          provider: payload.provider,
          modelId,
          prompt,
          credential: credCheck && credCheck.ok ? credCheck.credential : { bearerOrKey: '', authKind: 'server-api-key' },
          requestSignal: request.signal,
          maxOutputTokens: payload.provider === 'gemini' ? undefined : 1024,
        });

    if (!invoked.ok) {
      return NextResponse.json(
        {
          ok: false,
          errorCode: 'status' in invoked ? invoked.errorCode : invoked.errorCode,
          errorMessage: 'message' in invoked ? invoked.message : invoked.errorMessage,
          errorBoundary: 'httpStatus' in invoked ? invoked.errorBoundary : 'upstream-provider',
        },
        { status: 'status' in invoked ? invoked.status : invoked.httpStatus },
      );
    }

    if (useChatgptPlan && !matchesConsentConnection(request, siwcSession!)) {
      return NextResponse.json({
        ok: false,
        errorCode: 'CONSENT_CONNECTION_STALE',
        errorMessage: 'The ChatGPT account connection changed during inference. The result was discarded; review the outbound request again.',
        errorBoundary: 'app-route',
      }, { status: 409 });
    }

    const grounded = evaluateAndGroundStudioAdvisoryItems(
      'value' in invoked ? invoked.value : invoked.parsedJson,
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

    if (!useChatgptPlan) recordProviderSuccess(payload.provider);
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
