import {
  type DiscoverAiProviderId,
  type DiscoverAiReviewPacketV1,
} from '../domain/discover-ai-review';

/**
 * PR07, PR08, PR09, PR11, OP04b & R1 (H02/H13) — Provider Status, Reachability & Transport Safeguards
 *
 * Truthfully separates configuration status, caller authorization gate status,
 * runtime reachability, and last successful request. Never makes live external
 * network requests on page load or fabricates credentials.
 */

export type ProviderReachabilityStatus =
  | 'local-offline'
  | 'unverified'
  | 'reachable'
  | 'unreachable-gateway-intercept'
  | 'auth-or-config-missing'
  | 'blocked-auth-unconfigured';

export interface AiProviderCapabilityStatus {
  providerId: DiscoverAiProviderId;
  displayName: string;
  configured: boolean;
  callerAuthOpen?: boolean;
  hasServerCredential?: boolean;
  authorizedEndpointEnabled?: boolean;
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
    disabledByPolicy?: boolean;
    authorizedEndpointEnabled?: boolean;
    reachabilityStatus: ProviderReachabilityStatus;
    lastSuccessfulRequestIso: string | null;
    modelId: string;
    allowedModels?: readonly string[];
    setupRequirementNote: string;
  };
}

export interface ProviderReviewInvokeRequest {
  packet: DiscoverAiReviewPacketV1;
  modelId?: string;
  userConsented: boolean;
  /** Optional explicit consent binding to plan digest and expected packet digest */
  planDigest?: string;
  expectedPacketDigest?: string;
}

export type ProviderExecutionOutcomeClassification =
  | 'completed'
  | 'rejected-before-dispatch'
  | 'rejected-by-provider'
  | 'uncertain-after-dispatch';

export interface SanitizedProviderStageDiagnostic {
  readonly stage: string;
  readonly outcomeClassification: ProviderExecutionOutcomeClassification;
  readonly durationMs: number;
  readonly requestByteLength: number;
  readonly responseByteLength?: number;
  readonly httpStatus?: number;
  readonly errorCode?: string;
  readonly aborted?: boolean;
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
  /** Identifies which network/app boundary produced an HTML or gateway error when known */
  errorBoundary?: 'app-route' | 'upstream-gateway-or-proxy' | 'upstream-provider' | 'unknown';
  /** Distinguishes known pre-dispatch/provider rejection from uncertain outcome after request dispatch */
  outcomeClassification?: ProviderExecutionOutcomeClassification;
  /** Sanitized stage diagnostic (never contains raw text, tokens, cookies, or prompts) */
  stageDiagnostic?: SanitizedProviderStageDiagnostic;
}

export function formatSanitizedStageDiagnostic(
  diag: SanitizedProviderStageDiagnostic | undefined,
): string {
  if (!diag) return '';
  const parts = [
    `stage=${diag.stage}`,
    `outcome=${diag.outcomeClassification}`,
    `duration=${Math.max(0, Math.round(diag.durationMs))}ms`,
    `req=${Math.max(0, Math.round(diag.requestByteLength))}B`,
  ];
  if (typeof diag.responseByteLength === 'number') {
    parts.push(`res=${Math.max(0, Math.round(diag.responseByteLength))}B`);
  }
  if (typeof diag.httpStatus === 'number') {
    parts.push(`http=${diag.httpStatus}`);
  }
  if (typeof diag.errorCode === 'string' && /^[a-zA-Z0-9_.-]{1,120}$/.test(diag.errorCode)) {
    parts.push(`code=${diag.errorCode}`);
  }
  if (diag.aborted) {
    parts.push('aborted=true');
  }
  return `[${parts.join(', ')}]`;
}

// Separately billed API defaults. ChatGPT plan models come from the signed-in account.
export const DEFAULT_REVIEW_MODELS = {
  gemini: 'gemini-3.5-flash-lite',
  'chatgpt-siwc': 'gpt-6-luna',
  claude: 'claude-sonnet-4-6',
} as const;

export const ALLOWED_PROVIDER_MODELS: Record<DiscoverAiProviderId, readonly string[]> = {
  'manual-packet': ['local-scientific-prioritizer-v1'],
  gemini: [
    DEFAULT_REVIEW_MODELS.gemini,
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-3.1-flash-lite',
    'gemini-3-flash-preview',
    'gemini-4-hydrogen',
  ],
  'chatgpt-siwc': [DEFAULT_REVIEW_MODELS['chatgpt-siwc'], 'gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'],
  claude: [DEFAULT_REVIEW_MODELS.claude, 'claude-haiku-4-5-20251001'],
};

export const ALLOWED_EMBEDDING_MODELS: readonly string[] = [
  'gemini-embedding-2-preview',
  'gemini-embedding-001',
  'text-embedding-004',
];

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

export function isAllowedEmbeddingModel(modelId: string): boolean {
  const trimmed = modelId.trim().replace(/^models\//, '');
  if (!trimmed || trimmed.length > 80 || /[^a-zA-Z0-9._-]/.test(trimmed)) {
    return false;
  }
  return ALLOWED_EMBEDDING_MODELS.includes(trimmed);
}

/**
 * Safely parses an upstream provider HTTP response as JSON while detecting
 * unexpected HTML responses from gateways/proxies (TF-06 / H02). Never logs or leaks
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
      readonly errorBoundary: 'upstream-gateway-or-proxy' | 'upstream-provider';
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
      errorMessage: `${providerLabel} endpoint returned an HTML page instead of JSON (HTTP ${res.status}). An upstream proxy, firewall, or auth gateway intercepted the outbound request; direct external provider connection is unreachable from this environment. Use Local Rule Review or Manual Packet Exchange.`,
      reachabilityStatus: 'unreachable-gateway-intercept',
      errorBoundary: 'upstream-gateway-or-proxy',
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
      errorBoundary: 'upstream-gateway-or-proxy',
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
        ? nestedErr.replace(/[\r\n]+/g, ' ').slice(0, 180)
        : `HTTP ${res.status}`;
    return {
      ok: false,
      errorCode: `PROVIDER_HTTP_${res.status}`,
      errorMessage: `${providerLabel} request failed (${safeDetail}).`,
      reachabilityStatus:
        res.status === 401 || res.status === 403 ? 'auth-or-config-missing' : 'unverified',
      errorBoundary: 'upstream-provider',
    };
  }

  return { ok: true, data: parsed };
}
