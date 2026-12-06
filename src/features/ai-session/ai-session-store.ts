import type {
  AiProviderCapabilityStatus,
  AiProvidersStatusResponse,
  ProviderReachabilityStatus,
} from '@/application/ai-providers';
import type { DiscoverAiProviderId } from '@/domain/discover-ai-review';

export interface AiSessionState {
  readonly callerAccessToken: string;
  readonly chatgptOauthToken: string;
  readonly sessionEpoch: number;
  readonly providerStatus: AiProvidersStatusResponse | null;
  readonly statusChecked: boolean;
  readonly statusLoading: boolean;
}

export function createInitialAiSessionState(): AiSessionState {
  return {
    callerAccessToken: '',
    chatgptOauthToken: '',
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

export function setAiSessionChatgptOauthToken(
  state: AiSessionState,
  nextToken: string,
): AiSessionState {
  if (state.chatgptOauthToken === nextToken) return state;
  return {
    ...state,
    chatgptOauthToken: nextToken,
    sessionEpoch: state.sessionEpoch + 1,
  };
}

export function clearAiSessionCredentials(state: AiSessionState): AiSessionState {
  const hadCredentials =
    state.callerAccessToken.length > 0 || state.chatgptOauthToken.length > 0;
  return {
    ...state,
    callerAccessToken: '',
    chatgptOauthToken: '',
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
  readonly chatgptOauthToken: string;
}): HonestProviderStatusBadge {
  const meta = params.meta;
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

  const isBuiltInGeminiAuthorized =
    meta.providerId === 'gemini' &&
    Boolean(meta.configured && meta.callerAuthOpen && meta.authorizedEndpointEnabled);
  const hasCallerToken =
    params.callerAccessToken.trim().length > 0 || isBuiltInGeminiAuthorized;
  const hasOpenAiCredential =
    meta.providerId !== 'chatgpt-siwc'
      ? Boolean(meta.hasServerCredential ?? meta.configured)
      : Boolean(meta.hasServerCredential) ||
        Boolean(meta.siwcClientConfigured && params.chatgptOauthToken.trim().length > 0);

  if (meta.reachabilityStatus === 'blocked-auth-unconfigured') {
    return {
      label: 'Configured · Caller auth closed',
      toneClass: 'tag tag-amber',
      reachability: 'blocked-auth-unconfigured',
      readyForDirectInvocation: false,
    };
  }

  if (
    meta.providerId === 'chatgpt-siwc' &&
    meta.siwcClientConfigured &&
    !meta.hasServerCredential &&
    params.chatgptOauthToken.trim().length === 0
  ) {
    return {
      label: 'OAuth client only · Session token needed',
      toneClass: 'tag tag-amber',
      reachability: 'auth-or-config-missing',
      readyForDirectInvocation: false,
    };
  }

  if (!meta.configured || !hasOpenAiCredential) {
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
    toneClass: isBuiltInGeminiAuthorized ? 'tag tag-green' : 'tag tag-amber',
    reachability: 'unverified',
    readyForDirectInvocation: true,
  };
}
