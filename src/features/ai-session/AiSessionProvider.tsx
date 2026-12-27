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
  applyAiProviderStatusSnapshot,
  applyLocalChatgptStatusSnapshot,
  applyProviderStatusSuccess,
  clearAiSessionCredentials,
  createInitialAiSessionState,
  setAiSessionCallerToken,
  type LocalChatgptStatusSnapshot,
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
  const statusController = useRef<AbortController | null>(null);
  const statusRequestIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      statusController.current?.abort();
    };
  }, []);

  const refreshProviderStatus = useCallback(async () => {
    const requestId = ++statusRequestIdRef.current;
    statusController.current?.abort();
    const controller = new AbortController();
    statusController.current = controller;
    const deadline = setTimeout(() => controller.abort(), 15_000);
    setState((prev) => ({ ...prev, statusLoading: true }));
    const fetchProviderCapabilities = async () => {
      let snapshot: AiProvidersStatusResponse | null = null;
      try {
        const response = await fetch('/api/ai-review/status', {
          method: 'GET',
          signal: controller.signal,
          cache: 'no-store',
        });
        if (response.ok) {
          const data = await response.json() as AiProvidersStatusResponse;
          if (data && typeof data === 'object' && (!('ok' in data) || data.ok === true) && 'providers' in data) snapshot = data;
        }
      } catch {
        // API-key provider status is independent of local ChatGPT plan status.
      }
      if (!mountedRef.current || requestId !== statusRequestIdRef.current) return;
      setState((prev) => applyAiProviderStatusSnapshot(prev, snapshot));
    };

    const fetchLocalChatgptStatus = async () => {
      let snapshot: LocalChatgptStatusSnapshot | null = null;
      try {
        const response = await fetch('/api/ai-auth/chatgpt/status', {
          method: 'GET',
          signal: controller.signal,
          headers: { 'x-termforge-local-model-request': '1' },
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (response.ok) {
          const data = await response.json() as { ok?: boolean; connection?: LocalChatgptStatusSnapshot };
          snapshot = data?.ok === false ? null : data?.connection ?? null;
        }
      } catch {
        // A failed local status read clears only local ChatGPT plan state.
      }
      if (!mountedRef.current || requestId !== statusRequestIdRef.current) return;
      setState((prev) => applyLocalChatgptStatusSnapshot(prev, snapshot));
    };

    try {
      await Promise.all([fetchProviderCapabilities(), fetchLocalChatgptStatus()]);
    } finally {
      clearTimeout(deadline);
      if (statusController.current === controller) statusController.current = null;
    }
    if (mountedRef.current && requestId === statusRequestIdRef.current) {
      setState((prev) => ({ ...prev, statusChecked: true, statusLoading: false }));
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
