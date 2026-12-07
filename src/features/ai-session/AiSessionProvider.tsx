'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { AiProvidersStatusResponse } from '@/application/ai-providers';
import type { DiscoverAiProviderId } from '@/domain/discover-ai-review';
import {
  applyProviderStatusSuccess,
  clearAiSessionCredentials,
  createInitialAiSessionState,
  setAiSessionCallerToken,
  type AiSessionState,
} from './ai-session-store';

export interface AiSessionContextValue extends AiSessionState {
  readonly setCallerAccessToken: (token: string) => void;
  readonly clearSessionCredentials: () => void;
  readonly refreshProviderStatus: () => Promise<void>;
  readonly markProviderSuccess: (
    providerId: DiscoverAiProviderId,
    timestampIso?: string,
  ) => void;
}

const defaultFallbackValue: AiSessionContextValue = {
  ...createInitialAiSessionState(),
  setCallerAccessToken: () => {},
  clearSessionCredentials: () => {},
  refreshProviderStatus: async () => {},
  markProviderSuccess: () => {},
};

const AiSessionContext = createContext<AiSessionContextValue>(defaultFallbackValue);

export function AiSessionProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AiSessionState>(() =>
    createInitialAiSessionState(),
  );
  const mountedRef = useRef(true);
  const statusRequestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshProviderStatus = useCallback(async () => {
    const requestId = ++statusRequestIdRef.current;
    setState((prev) => ({ ...prev, statusLoading: true }));
    try {
      const res = await fetch('/api/ai-review/status', {
        method: 'GET',
        cache: 'no-store',
      });
      if (!res.ok) {
        if (mountedRef.current && requestId === statusRequestIdRef.current) {
          setState((prev) => ({
            ...prev,
            statusChecked: true,
            statusLoading: false,
            localChatgptPlanReady: false,
            localChatgptSelectedModelId: null,
            localChatgptAccountRef: null,
            localChatgptCredentialEpoch: 0,
            localChatgptLastSuccessAt: null,
            localChatgptModels: [],
          }));
        }
        return;
      }
      const data = (await res.json()) as AiProvidersStatusResponse;
      if (mountedRef.current && requestId === statusRequestIdRef.current && data && typeof data === 'object' && 'providers' in data) {
        setState((prev) => ({
          ...prev,
          providerStatus: data,
          statusChecked: true,
          statusLoading: false,
        }));
      }
      const siwcRes = await fetch('/api/ai-auth/chatgpt/status', {
        method: 'GET',
        headers: { 'x-termforge-local-model-request': '1' },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (mountedRef.current && requestId === statusRequestIdRef.current && siwcRes.ok) {
        const siwc = await siwcRes.json() as {
          connection?: { authenticated?: boolean; planUsageEnabled?: boolean; selectedModelId?: string | null; accountRef?: string | null; credentialEpoch?: number; lastSuccessfulRequestIso?: string | null; models?: readonly { id: string; displayName: string }[] };
        };
        setState((prev) => ({
          ...prev,
          localChatgptPlanReady: Boolean(siwc.connection?.authenticated && siwc.connection?.planUsageEnabled),
          localChatgptSelectedModelId: siwc.connection?.selectedModelId ?? null,
          localChatgptAccountRef: siwc.connection?.accountRef ?? null,
          localChatgptCredentialEpoch: siwc.connection?.credentialEpoch ?? 0,
          localChatgptLastSuccessAt: siwc.connection?.lastSuccessfulRequestIso ?? null,
          localChatgptModels: siwc.connection?.models ?? [],
        }));
      } else if (mountedRef.current && requestId === statusRequestIdRef.current) {
        setState((prev) => ({
          ...prev,
          localChatgptPlanReady: false,
          localChatgptSelectedModelId: null,
          localChatgptAccountRef: null,
          localChatgptCredentialEpoch: 0,
          localChatgptLastSuccessAt: null,
          localChatgptModels: [],
        }));
      }
    } catch {
      if (mountedRef.current && requestId === statusRequestIdRef.current) {
        setState((prev) => ({
          ...prev,
          statusChecked: true,
          statusLoading: false,
          localChatgptPlanReady: false,
          localChatgptSelectedModelId: null,
          localChatgptAccountRef: null,
          localChatgptCredentialEpoch: 0,
          localChatgptLastSuccessAt: null,
          localChatgptModels: [],
        }));
      }
    }
  }, []);

  useEffect(() => {
    void refreshProviderStatus();
  }, [refreshProviderStatus]);

  const setCallerAccessToken = useCallback((token: string) => {
    setState((prev) => setAiSessionCallerToken(prev, token));
  }, []);

  const clearCredentials = useCallback(() => {
    setState((prev) => clearAiSessionCredentials(prev));
  }, []);

  const markProviderSuccess = useCallback(
    (providerId: DiscoverAiProviderId, timestampIso?: string) => {
      setState((prev) =>
        applyProviderStatusSuccess(prev, providerId, timestampIso),
      );
    },
    [],
  );

  const value = useMemo<AiSessionContextValue>(
    () => ({
      ...state,
      setCallerAccessToken,
      clearSessionCredentials: clearCredentials,
      refreshProviderStatus,
      markProviderSuccess,
    }),
    [
      state,
      setCallerAccessToken,
      clearCredentials,
      refreshProviderStatus,
      markProviderSuccess,
    ],
  );

  return (
    <AiSessionContext.Provider value={value}>
      {children}
    </AiSessionContext.Provider>
  );
}

export function useAiSession(): AiSessionContextValue {
  return useContext(AiSessionContext);
}
