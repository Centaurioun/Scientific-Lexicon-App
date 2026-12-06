import { NextResponse } from 'next/server';
import {
  ALLOWED_EMBEDDING_MODELS,
  ALLOWED_PROVIDER_MODELS,
  type AiProvidersStatusResponse,
  type ProviderReachabilityStatus,
} from '@/application/ai-providers';
import { RETIRED_GEMINI_EMBEDDING_MODEL } from '@/domain/semantic-embeddings';
import {
  getProviderLastSuccessIso,
  isAiStudioBuiltInGeminiEnvironment,
  isExternalAiEndpointAuthConfigured,
} from '@/server/ai-provider-transport';

function computeReachability(params: {
  readonly providerConfigured: boolean;
  readonly hasServerCredential: boolean;
  readonly authEnabled: boolean;
  readonly lastSuccess: string | null;
}): ProviderReachabilityStatus {
  if (!params.providerConfigured) return 'auth-or-config-missing';
  if (!params.authEnabled) return 'blocked-auth-unconfigured';
  if (params.lastSuccess) return 'reachable';
  if (!params.hasServerCredential) return 'auth-or-config-missing';
  return 'unverified';
}

export async function GET() {
  const authEnabled = isExternalAiEndpointAuthConfigured();
  const aiStudioBuiltInGemini = isAiStudioBuiltInGeminiEnvironment();
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim()) || aiStudioBuiltInGemini;
  const geminiAuthEnabled = authEnabled || (geminiConfigured && aiStudioBuiltInGemini);
  const openAiApiKey = process.env.OPENAI_API_KEY?.trim() ?? '';
  const siwcClientId = process.env.OPENAI_SIWC_CLIENT_ID?.trim() ?? '';
  const hasOpenAiApiKey = Boolean(openAiApiKey) && openAiApiKey !== siwcClientId;
  const siwcClientConfigured = Boolean(siwcClientId);
  const chatgptConfigured = hasOpenAiApiKey || siwcClientConfigured;
  const claudeConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const embeddingModel =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || RETIRED_GEMINI_EMBEDDING_MODEL;

  const geminiLast = getProviderLastSuccessIso('gemini');
  const chatgptLast = getProviderLastSuccessIso('chatgpt-siwc');
  const claudeLast = getProviderLastSuccessIso('claude');

  const authGateNote = authEnabled
    ? 'Server caller authorization gate is open (requires matching session caller token).'
    : 'Caller authorization gate closed until TERMFORGE_EXTERNAL_AI_ENABLED=true and TERMFORGE_AI_ACCESS_TOKEN are configured.';
  const geminiAuthGateNote = geminiAuthEnabled
    ? 'Server caller authorization gate is open (requires matching session caller token).'
    : authGateNote;

  const response: AiProvidersStatusResponse = {
    providers: {
      'manual-packet': {
        providerId: 'manual-packet',
        displayName: 'Local Rule Review & Offline Packet Exchange',
        configured: true,
        callerAuthOpen: true,
        hasServerCredential: true,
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
        callerAuthOpen: geminiAuthEnabled,
        hasServerCredential: geminiConfigured,
        authorizedEndpointEnabled: geminiAuthEnabled && geminiConfigured,
        reachabilityStatus: computeReachability({
          providerConfigured: geminiConfigured,
          hasServerCredential: geminiConfigured,
          authEnabled: geminiAuthEnabled,
          lastSuccess: geminiLast,
        }),
        lastSuccessfulRequestIso: geminiLast,
        authMechanism:
          aiStudioBuiltInGemini && !authEnabled
            ? 'Server-side GEMINI_API_KEY (Google AI Studio)'
            : 'Server-side GEMINI_API_KEY + Session Caller Token',
        defaultModelId: process.env.GEMINI_REVIEW_MODEL?.trim() || 'gemini-2.5-flash',
        allowedModels: ALLOWED_PROVIDER_MODELS.gemini,
        setupRequirementNote: geminiConfigured
          ? `GEMINI_API_KEY configured. ${geminiAuthGateNote} Live reachability remains unverified until an authorized consented call succeeds.`
          : 'Credential prerequisite missing: requires server-side GEMINI_API_KEY and caller authorization gate. Use Local Rule Review or Manual Packet Exchange.',
        fallbackModeLabel: 'Export Packet for Gemini / Import JSON Response',
        costOrBillingDisclosure:
          'Uses server-configured Gemini API quota when explicitly invoked by an authorized researcher. Usage/cost is unknown before invocation.',
      },
      'chatgpt-siwc': {
        providerId: 'chatgpt-siwc',
        displayName: 'OpenAI ChatGPT (Responses API)',
        configured: chatgptConfigured,
        callerAuthOpen: authEnabled,
        hasServerCredential: hasOpenAiApiKey,
        siwcClientConfigured,
        requiresSessionOAuthToken: !hasOpenAiApiKey && siwcClientConfigured,
        authorizedEndpointEnabled: authEnabled && hasOpenAiApiKey,
        reachabilityStatus: computeReachability({
          providerConfigured: chatgptConfigured,
          hasServerCredential: hasOpenAiApiKey,
          authEnabled,
          lastSuccess: chatgptLast,
        }),
        lastSuccessfulRequestIso: chatgptLast,
        authMechanism: hasOpenAiApiKey
          ? 'Server-side OPENAI_API_KEY (Responses API) + Session Caller Token'
          : 'OpenAI OAuth 2.0 + PKCE (Session OAuth Token) + Session Caller Token',
        defaultModelId: process.env.OPENAI_REVIEW_MODEL?.trim() || 'gpt-4o-mini',
        allowedModels: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'],
        setupRequirementNote: hasOpenAiApiKey
          ? `OPENAI_API_KEY configured for Responses API. ${authGateNote} Live reachability remains unverified until invoked.`
          : siwcClientConfigured
            ? `OPENAI_SIWC_CLIENT_ID registered (client ID is NOT a credential). Requires a session OAuth access token (or server OPENAI_API_KEY). ${authGateNote}`
            : 'Credential prerequisite missing: requires server OPENAI_API_KEY or approved OpenAI OAuth registration (OPENAI_SIWC_CLIENT_ID + session OAuth token), plus caller authorization gate.',
        fallbackModeLabel: 'Manual ChatGPT Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Uses authorized OpenAI Responses API credential or manual ChatGPT packet exchange.',
      },
      claude: {
        providerId: 'claude',
        displayName: 'Anthropic Claude Terminology Review',
        configured: claudeConfigured,
        callerAuthOpen: authEnabled,
        hasServerCredential: claudeConfigured,
        authorizedEndpointEnabled: authEnabled && claudeConfigured,
        reachabilityStatus: computeReachability({
          providerConfigured: claudeConfigured,
          hasServerCredential: claudeConfigured,
          authEnabled,
          lastSuccess: claudeLast,
        }),
        lastSuccessfulRequestIso: claudeLast,
        authMechanism: 'Official Anthropic Messages API + Session Caller Token',
        defaultModelId:
          process.env.ANTHROPIC_REVIEW_MODEL?.trim() || 'claude-3-5-sonnet-latest',
        allowedModels: ALLOWED_PROVIDER_MODELS.claude,
        setupRequirementNote: claudeConfigured
          ? `ANTHROPIC_API_KEY configured. ${authGateNote} Live reachability remains unverified until invoked.`
          : 'Credential prerequisite missing: requires server-side ANTHROPIC_API_KEY and caller authorization gate. Consumer Claude OAuth tokens are not permitted.',
        fallbackModeLabel: 'Manual Claude Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Billed separately via Anthropic Console API key usage when authorized.',
      },
    },
    embeddings: {
      configured: false,
      disabledByPolicy: true,
      authorizedEndpointEnabled: false,
      reachabilityStatus: 'auth-or-config-missing',
      lastSuccessfulRequestIso: null,
      modelId: embeddingModel,
      allowedModels: ALLOWED_EMBEDDING_MODELS,
      setupRequirementNote:
        'Paid remote Gemini Embedding API is permanently retired by project policy (TF-FC-ADR-001). Local-only EmbeddingGemma 2 inference is managed in Local Model settings; deterministic lexical + hybrid retrieval stays offline.',
    },
  };

  return NextResponse.json(response);
}
