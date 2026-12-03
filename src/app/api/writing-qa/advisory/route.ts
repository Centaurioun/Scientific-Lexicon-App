import { NextResponse } from 'next/server';
import { parseUpstreamProviderJsonResponse } from '@/application/ai-providers';
import {
  StudioContextualAdvisoryRequestSchema,
  validateAndGroundStudioAdvisoryItems,
  type StudioAiProviderId,
  type StudioContextualAdvisoryRequest,
} from '@/domain/writing-qa-advisory';
import {
  acquireTransportQuota,
  createUpstreamAbortSignal,
  readBoundedUtf8RequestBody,
  recordProviderSuccess,
  resolveStrictProviderModel,
  sanitizeTransportException,
  verifyAuthorizedExternalCaller,
} from '@/server/ai-provider-transport';

const MAX_STUDIO_ADVISORY_HTTP_BODY_BYTES = 32 * 1024; // 32 KiB bounded

function resolveProviderConfiguredDefaultModel(provider: StudioAiProviderId): string {
  if (provider === 'gemini') {
    return process.env.GEMINI_REVIEW_MODEL?.trim() || 'gemini-2.5-flash';
  }
  if (provider === 'chatgpt-siwc') {
    return process.env.OPENAI_REVIEW_MODEL?.trim() || 'gpt-4o-mini';
  }
  return process.env.ANTHROPIC_REVIEW_MODEL?.trim() || 'claude-3-5-sonnet-latest';
}

function resolveProviderApiKey(provider: StudioAiProviderId): string | null {
  if (provider === 'gemini') {
    return process.env.GEMINI_API_KEY?.trim() || null;
  }
  if (provider === 'chatgpt-siwc') {
    return process.env.OPENAI_API_KEY?.trim() || process.env.OPENAI_SIWC_CLIENT_ID?.trim() || null;
  }
  return process.env.ANTHROPIC_API_KEY?.trim() || null;
}

function buildStudioContextualPrompt(req: StudioContextualAdvisoryRequest): string {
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
  const callerAuth = verifyAuthorizedExternalCaller(request);
  if (!callerAuth.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: callerAuth.errorCode,
        errorMessage: callerAuth.errorMessage,
      },
      { status: callerAuth.httpStatus },
    );
  }

  const bodyRead = await readBoundedUtf8RequestBody(request, MAX_STUDIO_ADVISORY_HTTP_BODY_BYTES);
  if (!bodyRead.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: bodyRead.errorCode,
        errorMessage: bodyRead.errorMessage,
      },
      { status: bodyRead.httpStatus },
    );
  }

  let rawBody: unknown;
  try {
    rawBody = JSON.parse(bodyRead.text);
  } catch {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'INVALID_REQUEST',
        errorMessage: 'Request body must be valid JSON.',
      },
      { status: 400 },
    );
  }

  const parsedReq = StudioContextualAdvisoryRequestSchema.safeParse(rawBody);
  if (!parsedReq.success) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'INVALID_REQUEST',
        errorMessage: `Invalid Studio contextual advisory request: ${parsedReq.error.issues[0]?.message ?? 'schema mismatch'}`,
      },
      { status: 400 },
    );
  }

  const req = parsedReq.data;
  const configuredDefault = resolveProviderConfiguredDefaultModel(req.provider);
  const modelCheck = resolveStrictProviderModel(req.provider, req.modelId, configuredDefault);
  if (!modelCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: modelCheck.errorCode,
        errorMessage: modelCheck.errorMessage,
      },
      { status: modelCheck.httpStatus },
    );
  }

  const apiKey = resolveProviderApiKey(req.provider);
  if (!apiKey) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'PROVIDER_NOT_CONFIGURED',
        errorMessage: `Server API key for provider "${req.provider}" is not configured.`,
      },
      { status: 503 },
    );
  }

  const quota = acquireTransportQuota(callerAuth.callerKey);
  if (!quota.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: quota.errorCode,
        errorMessage: quota.errorMessage,
      },
      { status: quota.httpStatus },
    );
  }

  const prompt = buildStudioContextualPrompt(req);

  try {
    let rawJsonText = '';
    if (req.provider === 'gemini') {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelCheck.modelId)}:generateContent`;
      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: createUpstreamAbortSignal(request.signal),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      });
      const parsedUpstreamRes = await parseUpstreamProviderJsonResponse<{
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      }>(upstream, 'Gemini API');
      if (!parsedUpstreamRes.ok) {
        return NextResponse.json(
          {
            ok: false,
            errorCode: parsedUpstreamRes.errorCode,
            errorMessage: parsedUpstreamRes.errorMessage,
          },
          { status: 502 },
        );
      }
      rawJsonText = parsedUpstreamRes.data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    } else if (req.provider === 'chatgpt-siwc') {
      const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: createUpstreamAbortSignal(request.signal),
        body: JSON.stringify({
          model: modelCheck.modelId,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const parsedUpstreamRes = await parseUpstreamProviderJsonResponse<{
        choices?: Array<{ message?: { content?: string } }>;
      }>(upstream, 'OpenAI API');
      if (!parsedUpstreamRes.ok) {
        return NextResponse.json(
          {
            ok: false,
            errorCode: parsedUpstreamRes.errorCode,
            errorMessage: parsedUpstreamRes.errorMessage,
          },
          { status: 502 },
        );
      }
      rawJsonText = parsedUpstreamRes.data.choices?.[0]?.message?.content ?? '';
    } else {
      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: createUpstreamAbortSignal(request.signal),
        body: JSON.stringify({
          model: modelCheck.modelId,
          max_tokens: 1024,
          temperature: 0.1,
          messages: [{ role: 'user', content: prompt }],
        }),
      });
      const parsedUpstreamRes = await parseUpstreamProviderJsonResponse<{
        content?: Array<{ type?: string; text?: string }>;
      }>(upstream, 'Anthropic API');
      if (!parsedUpstreamRes.ok) {
        return NextResponse.json(
          {
            ok: false,
            errorCode: parsedUpstreamRes.errorCode,
            errorMessage: parsedUpstreamRes.errorMessage,
          },
          { status: 502 },
        );
      }
      rawJsonText = parsedUpstreamRes.data.content?.find((c) => c.type === 'text')?.text ?? '';
    }

    const parsedUpstream = JSON.parse(rawJsonText) as unknown;
    const grounded = validateAndGroundStudioAdvisoryItems(
      parsedUpstream,
      req,
      req.provider,
      modelCheck.modelId,
    );
    recordProviderSuccess(req.provider);
    return NextResponse.json({
      ok: true,
      advisory: grounded,
    });
  } catch (err) {
    const safe = sanitizeTransportException(err, 'Studio Contextual Advisory API');
    return NextResponse.json(
      {
        ok: false,
        errorCode: safe.errorCode,
        errorMessage: safe.errorMessage,
      },
      { status: safe.httpStatus },
    );
  } finally {
    quota.release();
  }
}
