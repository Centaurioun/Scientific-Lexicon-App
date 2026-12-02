import {
  DiscoverAiProviderId,
  DiscoverAiReviewPacketV1,
} from '../domain/discover-ai-review';

/**
 * PR07, PR08, PR09, PR11 — Provider Status & Adapter Contracts
 *
 * Truthfully reports configuration status for each AI provider without
 * making live external network requests on page load or fabricating credentials.
 */

export interface AiProviderCapabilityStatus {
  providerId: DiscoverAiProviderId;
  displayName: string;
  configured: boolean;
  authMechanism: string;
  defaultModelId: string;
  setupRequirementNote: string;
  fallbackModeLabel: string;
  costOrBillingDisclosure: string;
}

export interface AiProvidersStatusResponse {
  providers: Record<DiscoverAiProviderId, AiProviderCapabilityStatus>;
  embeddings: {
    configured: boolean;
    modelId: string;
    setupRequirementNote: string;
  };
}

export interface ProviderReviewInvokeRequest {
  packet: DiscoverAiReviewPacketV1;
  modelId?: string;
  userConsented: boolean;
  /** Used only for PR08 Sign in with ChatGPT OAuth access token when SIWC is active */
  oauthAccessToken?: string;
}

export interface ProviderReviewInvokeResponse {
  ok: boolean;
  configured: boolean;
  providerId: DiscoverAiProviderId;
  modelId: string;
  rawResponseJson?: string;
  errorCode?: string;
  errorMessage?: string;
  setupInstructions?: string;
}
