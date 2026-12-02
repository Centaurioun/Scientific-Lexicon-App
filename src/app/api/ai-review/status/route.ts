import { NextResponse } from 'next/server';
import { AiProvidersStatusResponse } from '@/application/ai-providers';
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
        displayName: 'Local Packet Export / Import & Heuristic Prioritizer',
        configured: true,
        authMechanism: 'Offline Local Browser Engine (Zero Network Transfer)',
        defaultModelId: 'local-scientific-prioritizer-v1',
        setupRequirementNote: 'Always available offline without external credentials.',
        fallbackModeLabel: 'Native Local Mode',
        costOrBillingDisclosure: 'Free local computation; no external API calls.',
      },
      gemini: {
        providerId: 'gemini',
        displayName: 'Google Gemini Structured Terminology Review',
        configured: geminiConfigured,
        authMechanism: 'Server-side GEMINI_API_KEY (@google/genai)',
        defaultModelId: process.env.GEMINI_REVIEW_MODEL?.trim() || 'gemini-2.5-flash',
        setupRequirementNote: geminiConfigured
          ? 'Server-side GEMINI_API_KEY is configured and ready for opt-in review.'
          : 'Requires server-side GEMINI_API_KEY environment variable. Until configured, use 1-Click Packet Export / Response Import.',
        fallbackModeLabel: 'Export Packet for Gemini / Import JSON Response',
        costOrBillingDisclosure:
          'Uses server-configured Gemini API quota when explicitly invoked by the researcher.',
      },
      'chatgpt-siwc': {
        providerId: 'chatgpt-siwc',
        displayName: 'OpenAI ChatGPT (Sign in with ChatGPT / Responses API)',
        configured: chatgptSiwcConfigured,
        authMechanism:
          'OpenAI Sign in with ChatGPT (OAuth 2.0 + PKCE) + Public Responses API',
        defaultModelId: process.env.OPENAI_REVIEW_MODEL?.trim() || 'gpt-4o-mini',
        setupRequirementNote: chatgptSiwcConfigured
          ? 'OPENAI_SIWC_CLIENT_ID is configured for OAuth 2.0 + PKCE account sign-in.'
          : 'Direct Sign in with ChatGPT requires an approved OpenAI OAuth 2.0 + PKCE client registration (OPENAI_SIWC_CLIENT_ID). TermForge does not read local Codex CLI tokens, browser cookies, or private web endpoints. Use 1-Click ChatGPT Packet Export / Import below.',
        fallbackModeLabel: 'Manual ChatGPT Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Uses authorized OpenAI Responses API entitlement or manual ChatGPT web/app packet exchange.',
      },
      claude: {
        providerId: 'claude',
        displayName: 'Anthropic Claude Terminology Review',
        configured: claudeConfigured,
        authMechanism: 'Official Anthropic Messages API (Server-side ANTHROPIC_API_KEY)',
        defaultModelId:
          process.env.ANTHROPIC_REVIEW_MODEL?.trim() || 'claude-3-5-sonnet-latest',
        setupRequirementNote: claudeConfigured
          ? 'Server-side ANTHROPIC_API_KEY is configured for official Anthropic Messages API calls.'
          : 'Requires server-side ANTHROPIC_API_KEY (Anthropic Console / Claude API billing). Consumer Claude Free/Pro/Max or Claude Code OAuth tokens are not permitted for third-party apps. Use 1-Click Claude Packet Export / Import when ANTHROPIC_API_KEY is not configured.',
        fallbackModeLabel: 'Manual Claude Packet Exchange (Export / Import JSON)',
        costOrBillingDisclosure:
          'Billed separately via Anthropic Console API key usage when ANTHROPIC_API_KEY is configured.',
      },
    },
    embeddings: {
      configured: geminiConfigured,
      modelId: embeddingModel,
      setupRequirementNote: geminiConfigured
        ? `Server-side GEMINI_API_KEY is configured for ${embeddingModel}.`
        : 'Requires server-side GEMINI_API_KEY. Falls back to clearly labeled deterministic lexical trigram similarity when unconfigured.',
    },
  };

  return NextResponse.json(response);
}
