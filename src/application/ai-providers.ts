import {
  type DiscoverAiProviderId,
  type DiscoverAiReviewPacketV1,
} from '../domain/discover-ai-review';

/**
 * PR07, PR08, PR09, PR11 & OP04b — Provider Status, Reachability & Transport Safeguards
 *
 * Truthfully separates configuration status from runtime reachability and last
 * successful request. Never makes live external network requests on page load
 * or fabricates credentials.
 */

export type ProviderReachabilityStatus =
  | 'local-offline'
  | 'unverified'
  | 'reachable'
  | 'unreachable-gateway-intercept'
  | 'auth-or-config-missing';

export interface AiProviderCapabilityStatus {
  providerId: DiscoverAiProviderId;
  displayName: string;
  configured: boolean;
  reachabilityStatus: ProviderReachabilityStatus;
  lastSuccessfulRequestIso: string | null;
  authMechanism: string;
  defaultModelId: string;
  allowedModels: readonly string[];
  setupRequirementNote: string;
  fallbackModeLabel: string;
  costOrBillingDisclosure: string;
}

export interface AiProvidersStatusResponse {
  providers: Record<DiscoverAiProviderId, AiProviderCapabilityStatus>;
  embeddings: {
    configured: boolean;
    reachabilityStatus: ProviderReachabilityStatus;
    lastSuccessfulRequestIso: string | null;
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
  reachabilityStatus?: ProviderReachabilityStatus;
  providerId: DiscoverAiProviderId;
  modelId: string;
  rawResponseJson?: string;
  errorCode?: string;
  errorMessage?: string;
  setupInstructions?: string;
}

export const ALLOWED_PROVIDER_MODELS: Record<DiscoverAiProviderId, readonly string[]> = {
  'manual-packet': ['local-scientific-prioritizer-v1'],
  gemini: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  'chatgpt-siwc': ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  claude: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
};

export function isAllowedProviderModel(
  providerId: DiscoverAiProviderId,
  modelId: string,
): boolean {
  const trimmed = modelId.trim();
  if (!trimmed || trimmed.length > 80 || /[^a-zA-Z0-9._-]/.test(trimmed)) {
    return false;
  }
  const allowlist = ALLOWED_PROVIDER_MODELS[providerId];
  return allowlist.includes(trimmed);
}

/**
 * Safely parses an upstream provider HTTP response as JSON while detecting
 * unexpected HTML responses from gateways/proxies (TF-06). Never logs or leaks
 * raw response bodies or credentials.
 */
export async function parseUpstreamProviderJsonResponse<T = unknown>(
  res: Response,
  providerLabel: string,
): Promise<
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly errorCode: string;
      readonly errorMessage: string;
      readonly reachabilityStatus: ProviderReachabilityStatus;
    }
> {
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  const rawText = await res.text();
  const trimmed = rawText.trim();

  if (
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<!DOCTYPE html') ||
    trimmed.startsWith('<html')
  ) {
    return {
      ok: false,
      errorCode: 'UPSTREAM_HTML_INTERCEPTED',
      errorMessage: `${providerLabel} endpoint returned an HTML page instead of JSON (HTTP ${res.status}). A runtime proxy or gateway intercepted the outbound request; direct external provider connection is unreachable from this environment. Use Local Rule Review or Manual Packet Exchange.`,
      reachabilityStatus: 'unreachable-gateway-intercept',
    };
  }

  let parsed: T;
  try {
    parsed = JSON.parse(trimmed) as T;
  } catch {
    return {
      ok: false,
      errorCode: 'UPSTREAM_NON_JSON_RESPONSE',
      errorMessage: `${providerLabel} returned a non-JSON response (HTTP ${res.status}, content-type: ${contentType || 'unknown'}). Use Local Rule Review or Manual Packet Exchange.`,
      reachabilityStatus: 'unreachable-gateway-intercept',
    };
  }

  if (!res.ok) {
    const anyObj = parsed as Record<string, unknown> | null;
    const nestedErr =
      anyObj && typeof anyObj.error === 'object' && anyObj.error !== null
        ? (anyObj.error as Record<string, unknown>).message
        : undefined;
    const safeDetail =
      typeof nestedErr === 'string' && nestedErr.length > 0
        ? nestedErr.slice(0, 240)
        : `HTTP ${res.status}`;
    return {
      ok: false,
      errorCode: `PROVIDER_HTTP_${res.status}`,
      errorMessage: `${providerLabel} request failed (${safeDetail}).`,
      reachabilityStatus: res.status === 401 || res.status === 403 ? 'auth-or-config-missing' : 'unverified',
    };
  }

  return { ok: true, data: parsed };
}
