import { NextResponse } from 'next/server';
import {
  ALLOWED_EMBEDDING_MODELS,
  ALLOWED_PROVIDER_MODELS,
  type AiProvidersStatusResponse,
  type ProviderReachabilityStatus,
} from '@/application/ai-providers';
import { DEFAULT_GEMINI_EMBEDDING_MODEL } from '@/domain/semantic-embeddings';
import {
  getProviderLastSuccessIso,
  isExternalAiEndpointAuthConfigured,
} from '@/server/ai-provider-transport';

function computeReachability(
  providerConfigured: boolean,
  authEnabled: boolean,
  lastSuccess: string | null,
): ProviderReachabilityStatus {
  if (!providerConfigured) return 'auth-or-config-missing';
  if (!authEnabled) return 'blocked-auth-unconfigured';
  return lastSuccess ? 'reachable' : 'unverified';
}

export async function GET() {
  const authEnabled = isExternalAiEndpointAuthConfigured();
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const chatgptSiwcConfigured = Boolean(process.env.OPENAI_SIWC_CLIENT_ID?.trim());
  const claudeConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const embeddingModel =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL;

  const geminiLast = getProviderLastSuccessIso('gemini');
  const chatgptLast = getProviderLastSuccessIso('chatgpt-siwc');
  const claudeLast = getProviderLastSuccessIso('claude');
  const embeddingsLast = getProviderLastSuccessIso('gemini-embeddings');

  const authGateNote = authEnabled
    ? 'Server caller authorization gate is active.'
    : 'External route disabled until server-side caller authorization (TERMFORGE_EXTERNAL_AI_ENABLED=true and TERMFORGE_AI_ACCESS_TOKEN) is configured.';

  const response: AiProvidersStatusResponse = {
    providers: {
      'manual-packet': {
        providerId: 'manual-packet',
        displayName: 'Local Rule Review & Offline Packet Exchange',
        configured: true,
        authorizedEndpointEnabled: true,
        reachabilityStatus: 'local-offline',
        lastSuccessfulRequestIso: null,
        authMechanism: 'Offline Local Browser Engine (Zero Network Transfer)',
        defaultModelId: 'local-scientific-prioritizer-v1',
        allowedModels: ALLOWED_PROVIDER_MODELS['manual-packet'],
        setupRequirementNote:
          'Always available offline without external credentials. Reviews all candidate groups locally; does not interpret free-text instructions.',
        fallbackModeLabel: 'Native Local Mode',
        costOrBillingDisclosure: 'Free local computation; no external API calls.',
      },
      gemini: {
        providerId: 'gemini',
        displayName: 'Google Gemini Structured Terminology Review',
        configured: geminiConfigured,
        authorizedEndpointEnabled: authEnabled && geminiConfigured,
        reachabilityStatus: computeReachability(geminiConfigured, authEnabled, geminiLast),
        lastSuccessfulRequestIso: geminiLast,
        authMechanism: 'Server-side GEMINI_API_KEY + Caller Authorization Token',
        defaultModelId: process.env.GEMINI_REVIEW_MODEL?.trim() || 'gemini-2.5-flash',
        allowedModels: ALLOWED_PROVIDER_MODELS.gemini,
        setupRequirementNote: geminiConfigured
          ? `GEMINI_API_KEY present. ${authGateNote} Live reachability remains unverified until an authorized consented call succeeds.`
          : 'Requires server-side GEMINI_API_KEY and caller authorization gate. Use Local Rule Review or Manual Packet Exchange.',
        fallbackModeLabel: 'Export Packet for Gemini / Import JSON Response',
        costOrBillingDisclosure:
          'Uses server-configured Gemini API quota when explicitly invoked by an authorized researcher. Usage/cost is unknown before invocation.',
      },
      'chatgpt-siwc': {
        providerId: 'chatgpt-siwc',
        displayName: 'OpenAI ChatGPT (Sign in with ChatGPT / Responses API)',
        configured: chatgptSiwcConfigured,
        authorizedEndpointEnabled: authEnabled && chatgptSiwcConfigured,
        reachabilityStatus: computeReachability(chatgptSiwcConfigured, authEnabled, chatgptLast),
        lastSuccessfulRequestIso: chatgptLast,
        authMechanism: 'OpenAI OAuth 2.0 + PKCE + Caller Authorization Token',
        defaultModelId: process.env.OPENAI_REVIEW_MODEL?.trim() || 'gpt-4o-mini',
        allowedModels: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'],
        setupRequirementNote: chatgptSiwcConfigured
          ? `OPENAI_SIWC_CLIENT_ID present. ${authGateNote}`
          : 'Requires approved OpenAI OAuth 2.0 + PKCE client registration (OPENAI_SIWC_CLIENT_ID) and caller authorization gate. Never reads local Codex tokens or cookies.',
        fallbackModeLabel: 'Manual ChatGPT Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Uses authorized OpenAI Responses API entitlement or manual ChatGPT packet exchange.',
      },
      claude: {
        providerId: 'claude',
        displayName: 'Anthropic Claude Terminology Review',
        configured: claudeConfigured,
        authorizedEndpointEnabled: authEnabled && claudeConfigured,
        reachabilityStatus: computeReachability(claudeConfigured, authEnabled, claudeLast),
        lastSuccessfulRequestIso: claudeLast,
        authMechanism: 'Official Anthropic Messages API + Caller Authorization Token',
        defaultModelId:
          process.env.ANTHROPIC_REVIEW_MODEL?.trim() || 'claude-3-5-sonnet-latest',
        allowedModels: ALLOWED_PROVIDER_MODELS.claude,
        setupRequirementNote: claudeConfigured
          ? `ANTHROPIC_API_KEY present. ${authGateNote}`
          : 'Requires server-side ANTHROPIC_API_KEY and caller authorization gate. Consumer Claude OAuth tokens are not permitted.',
        fallbackModeLabel: 'Manual Claude Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Billed separately via Anthropic Console API key usage when authorized.',
      },
    },
    embeddings: {
      configured: geminiConfigured,
      authorizedEndpointEnabled: authEnabled && geminiConfigured,
      reachabilityStatus: computeReachability(geminiConfigured, authEnabled, embeddingsLast),
      lastSuccessfulRequestIso: embeddingsLast,
      modelId: embeddingModel,
      allowedModels: ALLOWED_EMBEDDING_MODELS,
      setupRequirementNote: geminiConfigured
        ? `GEMINI_API_KEY present for ${embeddingModel}. ${authGateNote}`
        : 'Requires server-side GEMINI_API_KEY and caller authorization gate. Falls back to deterministic lexical similarity.',
    },
  };

  return NextResponse.json(response);
}
