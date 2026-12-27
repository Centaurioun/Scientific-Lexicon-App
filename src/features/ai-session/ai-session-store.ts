import type {
  AiProviderCapabilityStatus,
  AiProvidersStatusResponse,
  ProviderReachabilityStatus,
} from '@/application/ai-providers';
import type { DiscoverAiProviderId } from '@/domain/discover-ai-review';

export interface AiSessionState {
  readonly callerAccessToken: string;
  readonly localChatgptPlanReady: boolean;
  readonly localChatgptSelectedModelId: string | null;
  readonly localChatgptAccountRef: string | null;
  readonly localChatgptCredentialEpoch: number;
  readonly localChatgptLastSuccessAt: string | null;
  readonly localChatgptModels: readonly { readonly id: string; readonly displayName: string }[];
  readonly sessionEpoch: number;
  readonly providerStatus: AiProvidersStatusResponse | null;
  readonly statusChecked: boolean;
  readonly statusLoading: boolean;
}

export interface LocalChatgptStatusSnapshot {
  readonly authenticated?: boolean;
  readonly planUsageEnabled?: boolean;
  readonly selectedModelId?: string | null;
  readonly accountRef?: string | null;
  readonly credentialEpoch?: number;
  readonly lastSuccessfulRequestIso?: string | null;
  readonly models?: readonly { readonly id: string; readonly displayName: string }[];
}

// A successful HTTP response can still contain a partial or incompatible catalog.
function hasProviderCatalog(snapshot: AiProvidersStatusResponse | null): boolean {
  const ids = ['manual-packet', 'gemini', 'chatgpt-siwc', 'claude'] as const;
  return ids.every(id => {
    const entry = snapshot?.providers?.[id];
    return entry?.providerId === id && typeof entry.configured === 'boolean' &&
      [entry.callerAuthOpen, entry.hasServerCredential, entry.authorizedEndpointEnabled]
        .every(value => value === undefined || typeof value === 'boolean') &&
      [entry.displayName, entry.defaultModelId, entry.authMechanism, entry.setupRequirementNote,
        entry.fallbackModeLabel, entry.costOrBillingDisclosure].every(value => typeof value === 'string') &&
      Array.isArray(entry.allowedModels) && entry.allowedModels.every(model => typeof model === 'string') &&
      (entry.lastSuccessfulRequestIso === null || typeof entry.lastSuccessfulRequestIso === 'string') &&
      ['local-offline', 'unverified', 'reachable', 'unreachable-gateway-intercept',
        'auth-or-config-missing', 'blocked-auth-unconfigured'].includes(entry.reachabilityStatus);
  });
}

export function applyAiProviderStatusSnapshot(
  state: AiSessionState,
  snapshot: AiProvidersStatusResponse | null,
): AiSessionState {
  return {
    ...state,
    providerStatus: hasProviderCatalog(snapshot) ? snapshot : null,
    statusChecked: true,
  };
}

export function validLocalStatus(snapshot: LocalChatgptStatusSnapshot): boolean {
  return !!snapshot && typeof snapshot.authenticated === 'boolean' &&
    typeof snapshot.planUsageEnabled === 'boolean' && !(snapshot.planUsageEnabled && !snapshot.authenticated) && !(
    [snapshot.accountRef, snapshot.selectedModelId, snapshot.lastSuccessfulRequestIso]
      .some(value => value != null && typeof value !== 'string') ||
    (snapshot.credentialEpoch !== undefined &&
      (!Number.isSafeInteger(snapshot.credentialEpoch) || snapshot.credentialEpoch < 0)) ||
    (snapshot.models !== undefined && (!Array.isArray(snapshot.models) ||
      !snapshot.models.every(model => typeof model?.id === 'string' && typeof model.displayName === 'string')))
  );
}


export function applyLocalChatgptStatusSnapshot(
  state: AiSessionState,
  snapshot: LocalChatgptStatusSnapshot | null,
): AiSessionState {
  if (snapshot && !validLocalStatus(snapshot)) snapshot = null;
  return {
    ...state,
    localChatgptPlanReady: snapshot?.authenticated === true && snapshot.planUsageEnabled === true,
    localChatgptSelectedModelId: snapshot?.selectedModelId ?? null,
    localChatgptAccountRef: snapshot?.accountRef ?? null,
    localChatgptCredentialEpoch: snapshot?.credentialEpoch ?? 0,
    localChatgptLastSuccessAt: snapshot?.lastSuccessfulRequestIso ?? null,
    localChatgptModels: snapshot?.models ?? [],
  };
}

export function createInitialAiSessionState(): AiSessionState {
  return {
    callerAccessToken: '',
    localChatgptPlanReady: false,
    localChatgptSelectedModelId: null,
    localChatgptAccountRef: null,
    localChatgptCredentialEpoch: 0,
    localChatgptLastSuccessAt: null,
    localChatgptModels: [],
    sessionEpoch: 0,
    providerStatus: null,
    statusChecked: false,
    statusLoading: false,
  };
}

export function buildCallerAuthHeaders(
  callerAccessToken: string,
): Record<string, string> | undefined {
  const trimmed = callerAccessToken.trim();
  if (!trimmed) return undefined;
  return { 'x-termforge-ai-token': trimmed };
}

export function setAiSessionCallerToken(
  state: AiSessionState,
  nextToken: string,
): AiSessionState {
  if (state.callerAccessToken === nextToken) return state;
  return {
    ...state,
    callerAccessToken: nextToken,
    sessionEpoch: state.sessionEpoch + 1,
  };
}

export function clearAiSessionCredentials(state: AiSessionState): AiSessionState {
  const hadCredentials = state.callerAccessToken.length > 0;
  return {
    ...state,
    callerAccessToken: '',
    sessionEpoch: hadCredentials ? state.sessionEpoch + 1 : state.sessionEpoch,
  };
}

export function applyProviderStatusSuccess(
  state: AiSessionState,
  providerId: DiscoverAiProviderId,
  timestampIso: string = new Date().toISOString(),
): AiSessionState {
  if (!state.providerStatus) return state;
  const existing: AiProviderCapabilityStatus | undefined =
    state.providerStatus.providers[providerId];
  if (!existing) return state;

  return {
    ...state,
    providerStatus: {
      ...state.providerStatus,
      providers: {
        ...state.providerStatus.providers,
        [providerId]: {
          ...existing,
          reachabilityStatus:
            providerId === 'manual-packet' ? 'local-offline' : 'reachable',
          lastSuccessfulRequestIso:
            providerId === 'manual-packet' ? null : timestampIso,
        },
      },
    },
  };
}

export interface HonestProviderStatusBadge {
  readonly label: string;
  readonly toneClass: 'tag tag-green' | 'tag tag-amber' | 'tag';
  readonly reachability: ProviderReachabilityStatus;
  readonly readyForDirectInvocation: boolean;
}

export function describeProviderConnectionBadge(params: {
  readonly meta: AiProviderCapabilityStatus | undefined;
  readonly callerAccessToken: string;
  readonly localChatgptPlanReady?: boolean;
  readonly chatgptPlanMode?: boolean;
}): HonestProviderStatusBadge {
  const meta = params.meta;

  if (params.chatgptPlanMode) {
    if (!params.localChatgptPlanReady) {
      return { label: 'Credential prerequisite missing', toneClass: 'tag', reachability: 'auth-or-config-missing', readyForDirectInvocation: false };
    }
    if (meta?.providerId === 'chatgpt-siwc' && meta.lastSuccessfulRequestIso) {
      return { label: 'Configured · Reachable', toneClass: 'tag tag-green', reachability: 'reachable', readyForDirectInvocation: true };
    }
    return { label: 'Configured · Reachability unverified', toneClass: 'tag tag-amber', reachability: 'unverified', readyForDirectInvocation: true };
  }

  if (!meta) {
    return {
      label: 'Status unverified',
      toneClass: 'tag',
      reachability: 'unverified',
      readyForDirectInvocation: false,
    };
  }

  if (meta.providerId === 'manual-packet') {
    return {
      label: 'Local · Available',
      toneClass: 'tag tag-green',
      reachability: 'local-offline',
      readyForDirectInvocation: true,
    };
  }

  const hasCallerToken = params.callerAccessToken.trim().length > 0;
  const hasOpenAiCredential =
    meta.providerId !== 'chatgpt-siwc'
      ? Boolean(meta.hasServerCredential ?? meta.configured)
      : Boolean(params.localChatgptPlanReady) || Boolean(meta.hasServerCredential);

  if (meta.reachabilityStatus === 'blocked-auth-unconfigured') {
    return {
      label: 'Configured · Caller auth closed',
      toneClass: 'tag tag-amber',
      reachability: 'blocked-auth-unconfigured',
      readyForDirectInvocation: false,
    };
  }

  if ((!meta.configured && !params.localChatgptPlanReady) || !hasOpenAiCredential) {
    return {
      label: 'Credential prerequisite missing',
      toneClass: 'tag',
      reachability: 'auth-or-config-missing',
      readyForDirectInvocation: false,
    };
  }

  if (!hasCallerToken) {
    return {
      label: 'Configured · Session caller token required',
      toneClass: 'tag tag-amber',
      reachability: meta.reachabilityStatus,
      readyForDirectInvocation: false,
    };
  }

  if (meta.reachabilityStatus === 'reachable' && meta.lastSuccessfulRequestIso) {
    return {
      label: 'Configured · Reachable',
      toneClass: 'tag tag-green',
      reachability: 'reachable',
      readyForDirectInvocation: true,
    };
  }

  if (meta.reachabilityStatus === 'unreachable-gateway-intercept') {
    return {
      label: 'Unreachable · Gateway intercept',
      toneClass: 'tag tag-amber',
      reachability: 'unreachable-gateway-intercept',
      readyForDirectInvocation: false,
    };
  }

  return {
    label: 'Configured · Reachability unverified',
    toneClass: 'tag tag-amber',
    reachability: 'unverified',
    readyForDirectInvocation: true,
  };
}
