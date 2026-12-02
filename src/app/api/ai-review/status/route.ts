import { NextResponse } from 'next/server';
import {
  ALLOWED_PROVIDER_MODELS,
  type AiProvidersStatusResponse,
} from '@/application/ai-providers';
import { DEFAULT_GEMINI_EMBEDDING_MODEL } from '@/domain/semantic-embeddings';

export async function GET() {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY?.trim());
  const chatgptSiwcConfigured = Boolean(process.env.OPENAI_SIWC_CLIENT_ID?.trim());
  const claudeConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const embeddingModel =
    process.env.GEMINI_EMBEDDING_MODEL?.trim() || DEFAULT_GEMINI_EMBEDDING_MODEL;

  const response: AiProvidersStatusResponse = {
    providers: {
      'manual-packet': {
        providerId: 'manual-packet',
        displayName: 'Local Rule Review & Offline Packet Exchange',
        configured: true,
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
        reachabilityStatus: geminiConfigured ? 'unverified' : 'auth-or-config-missing',
        lastSuccessfulRequestIso: null,
        authMechanism: 'Server-side GEMINI_API_KEY',
        defaultModelId: process.env.GEMINI_REVIEW_MODEL?.trim() || 'gemini-2.5-flash',
        allowedModels: ALLOWED_PROVIDER_MODELS.gemini,
        setupRequirementNote: geminiConfigured
          ? 'Server-side GEMINI_API_KEY is present in environment (live endpoint reachability unverified until explicitly tested with consent).'
          : 'Requires server-side GEMINI_API_KEY environment variable. Until configured, use Local Rule Review or Manual Packet Exchange.',
        fallbackModeLabel: 'Export Packet for Gemini / Import JSON Response',
        costOrBillingDisclosure:
          'Uses server-configured Gemini API quota when explicitly invoked by the researcher. Usage/cost is unknown before invocation.',
      },
      'chatgpt-siwc': {
        providerId: 'chatgpt-siwc',
        displayName: 'OpenAI ChatGPT (Sign in with ChatGPT / Responses API)',
        configured: chatgptSiwcConfigured,
        reachabilityStatus: chatgptSiwcConfigured ? 'unverified' : 'auth-or-config-missing',
        lastSuccessfulRequestIso: null,
        authMechanism:
          'OpenAI Sign in with ChatGPT (OAuth 2.0 + PKCE) + Public Responses API',
        defaultModelId: process.env.OPENAI_REVIEW_MODEL?.trim() || 'gpt-4o-mini',
        allowedModels: ALLOWED_PROVIDER_MODELS['chatgpt-siwc'],
        setupRequirementNote: chatgptSiwcConfigured
          ? 'OPENAI_SIWC_CLIENT_ID is present for OAuth 2.0 + PKCE account sign-in (reachability unverified).'
          : 'Direct Sign in with ChatGPT requires an approved OpenAI OAuth 2.0 + PKCE client registration (OPENAI_SIWC_CLIENT_ID). TermForge never reads local Codex CLI tokens, browser cookies, or private web endpoints.',
        fallbackModeLabel: 'Manual ChatGPT Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Uses authorized OpenAI Responses API entitlement or manual ChatGPT web/app packet exchange.',
      },
      claude: {
        providerId: 'claude',
        displayName: 'Anthropic Claude Terminology Review',
        configured: claudeConfigured,
        reachabilityStatus: claudeConfigured ? 'unverified' : 'auth-or-config-missing',
        lastSuccessfulRequestIso: null,
        authMechanism: 'Official Anthropic Messages API (Server-side ANTHROPIC_API_KEY)',
        defaultModelId:
          process.env.ANTHROPIC_REVIEW_MODEL?.trim() || 'claude-3-5-sonnet-latest',
        allowedModels: ALLOWED_PROVIDER_MODELS.claude,
        setupRequirementNote: claudeConfigured
          ? 'Server-side ANTHROPIC_API_KEY is present for official Anthropic Messages API calls (reachability unverified).'
          : 'Requires server-side ANTHROPIC_API_KEY (Anthropic Console / Claude API billing). Consumer Claude Free/Pro/Max or Claude Code OAuth tokens are not permitted for third-party apps.',
        fallbackModeLabel: 'Manual Claude Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Billed separately via Anthropic Console API key usage when ANTHROPIC_API_KEY is configured.',
      },
    },
    embeddings: {
      configured: geminiConfigured,
      reachabilityStatus: geminiConfigured ? 'unverified' : 'auth-or-config-missing',
      lastSuccessfulRequestIso: null,
      modelId: embeddingModel,
      setupRequirementNote: geminiConfigured
        ? `Server-side GEMINI_API_KEY is present for ${embeddingModel} (reachability unverified until consented invocation).`
        : 'Requires server-side GEMINI_API_KEY. Falls back to clearly labeled deterministic lexical similarity when unconfigured.',
    },
  };

  return NextResponse.json(response);
}
