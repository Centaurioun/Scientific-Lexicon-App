import { NextResponse } from 'next/server';
import {
  ALLOWED_EMBEDDING_MODELS,
  ALLOWED_PROVIDER_MODELS,
  isAllowedProviderModel,
  type AiProvidersStatusResponse,
  type ProviderReachabilityStatus,
} from '@/application/ai-providers';
import { RETIRED_GEMINI_EMBEDDING_MODEL } from '@/domain/semantic-embeddings';
import {
  getProviderLastSuccessIso,
  isExternalAiEndpointAuthConfigured,
  resolveConfiguredProviderDefaultModel,
  resolveProviderCredentialForExecution,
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
  const geminiModel = resolveConfiguredProviderDefaultModel('gemini');
  const chatgptModel = resolveConfiguredProviderDefaultModel('chatgpt-siwc');
  const claudeModel = resolveConfiguredProviderDefaultModel('claude');
  const hasGeminiKey = resolveProviderCredentialForExecution('gemini').ok;
  const hasOpenAiApiKey = resolveProviderCredentialForExecution('chatgpt-siwc').ok;
  const hasClaudeKey = resolveProviderCredentialForExecution('claude').ok;
  const validGemini = isAllowedProviderModel('gemini', geminiModel);
  const validChatgpt = isAllowedProviderModel('chatgpt-siwc', chatgptModel);
  const validClaude = isAllowedProviderModel('claude', claudeModel);
  const geminiConfigured = hasGeminiKey && validGemini;
  const chatgptConfigured = hasOpenAiApiKey && validChatgpt;
  const claudeConfigured = hasClaudeKey && validClaude;
  const embeddingModel =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || RETIRED_GEMINI_EMBEDDING_MODEL;

  const geminiLast = getProviderLastSuccessIso('gemini');
  const chatgptLast = getProviderLastSuccessIso('chatgpt-siwc');
  const claudeLast = getProviderLastSuccessIso('claude');

  const authGateNote = authEnabled
    ? 'Server caller authorization gate is open (requires matching session caller token).'
    : 'Caller authorization gate closed until TERMFORGE_EXTERNAL_AI_ENABLED=true and TERMFORGE_AI_ACCESS_TOKEN are configured.';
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
        callerAuthOpen: authEnabled,
        hasServerCredential: hasGeminiKey,
        authorizedEndpointEnabled: authEnabled && geminiConfigured,
        reachabilityStatus: computeReachability({
          providerConfigured: geminiConfigured,
          hasServerCredential: hasGeminiKey,
          authEnabled,
          lastSuccess: geminiLast,
        }),
        lastSuccessfulRequestIso: geminiLast,
        authMechanism: 'Server-side GEMINI_API_KEY + Session Caller Token',
        defaultModelId: validGemini ? geminiModel : '',
        allowedModels: ALLOWED_PROVIDER_MODELS.gemini,
        setupRequirementNote: !validGemini
          ? 'Select a supported model for GEMINI_REVIEW_MODEL on the server.'
          : geminiConfigured
          ? `GEMINI_API_KEY configured. ${authGateNote} Live reachability remains unverified until an authorized consented call succeeds.`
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
        authorizedEndpointEnabled: authEnabled && chatgptConfigured,
        reachabilityStatus: computeReachability({
          providerConfigured: chatgptConfigured,
          hasServerCredential: hasOpenAiApiKey,
          authEnabled,
          lastSuccess: chatgptLast,
        }),
        lastSuccessfulRequestIso: chatgptLast,
        authMechanism: hasOpenAiApiKey
          ? 'Server-side OPENAI_API_KEY (separately billed API mode) + Session Caller Token'
          : 'Official local SIWC session or separately configured API key; select the mode per request.',
        defaultModelId: validChatgpt ? chatgptModel : '',
        allowedModels: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'],
        setupRequirementNote: !validChatgpt
          ? 'Select a supported model for OPENAI_REVIEW_MODEL on the server.'
          : hasOpenAiApiKey
          ? `OPENAI_API_KEY configured for the separately billed Responses API mode. ${authGateNote} Live reachability remains unverified until invoked.`
          : 'Connect ChatGPT plan access in the local AI Control Center, or configure OPENAI_API_KEY for separately billed API access. Caller authorization is required for external review routes.',
        fallbackModeLabel: 'Manual ChatGPT Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Select ChatGPT plan usage (local SIWC) or separately billed OpenAI API key mode for each request. A selected mode never falls back to the other.',
      },
      claude: {
        providerId: 'claude',
        displayName: 'Anthropic Claude Terminology Review',
        configured: claudeConfigured,
        callerAuthOpen: authEnabled,
        hasServerCredential: hasClaudeKey,
        authorizedEndpointEnabled: authEnabled && claudeConfigured,
        reachabilityStatus: computeReachability({
          providerConfigured: claudeConfigured,
          hasServerCredential: hasClaudeKey,
          authEnabled,
          lastSuccess: claudeLast,
        }),
        lastSuccessfulRequestIso: claudeLast,
        authMechanism: 'Official Anthropic Messages API + Session Caller Token',
        defaultModelId: validClaude ? claudeModel : '',
        allowedModels: ALLOWED_PROVIDER_MODELS.claude,
        setupRequirementNote: !validClaude
          ? 'Select a supported model for ANTHROPIC_REVIEW_MODEL on the server.'
          : claudeConfigured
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
