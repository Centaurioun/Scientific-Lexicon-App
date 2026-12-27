'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  DEFAULT_UI_CONTRAST,
  UI_CONTRAST_STORAGE_KEY,
  applyUiContrastToDocument,
  normalizeUiContrast,
  resolveEffectiveUiContrast,
  type UiContrastMode,
} from './contrast-preference';

interface UiContrastContextValue {
  readonly contrast: UiContrastMode;
  readonly preference: UiContrastMode | null;
  readonly setContrast: (mode: UiContrastMode) => void;
  readonly resetContrast: () => void;
}

const FALLBACK_CONTEXT: UiContrastContextValue = {
  contrast: DEFAULT_UI_CONTRAST,
  preference: null,
  setContrast: () => {},
  resetContrast: () => {},
};

const UiContrastContext = createContext<UiContrastContextValue>(FALLBACK_CONTEXT);

/** Only the allowlisted UI contrast preference is persisted. No document or canonical state depends on it. */
export function UiContrastProvider({ children }: { readonly children: ReactNode }) {
  const [preference, setPreferenceState] = useState<UiContrastMode | null>(null);
  const [osPrefersMore, setOsPrefersMore] = useState(false);
  const explicitlyChanged = useRef(false);

  useEffect(() => {
    const syncFromStorage = () => {
      let stored: UiContrastMode | null = null;
      try {
        stored = normalizeUiContrast(window.localStorage.getItem(UI_CONTRAST_STORAGE_KEY));
      } catch {
        // Blocked storage must not prevent an in-memory UI preference.
      }
      setPreferenceState(stored);
      applyUiContrastToDocument(document.documentElement, stored);
    };

    if (!explicitlyChanged.current) {
      syncFromStorage();
    }

    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === UI_CONTRAST_STORAGE_KEY) {
        const next = normalizeUiContrast(event.newValue);
        setPreferenceState(next);
        applyUiContrastToDocument(document.documentElement, next);
      }
    };
    window.addEventListener('storage', onStorage);

    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return () => window.removeEventListener('storage', onStorage);
    }
    const media = window.matchMedia('(prefers-contrast: more)');
    setOsPrefersMore(media.matches);
    const onChange = (event: MediaQueryListEvent) => setOsPrefersMore(event.matches);
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange);
      return () => {
        window.removeEventListener('storage', onStorage);
        media.removeEventListener('change', onChange);
      };
    }
    media.addListener(onChange);
    return () => {
      window.removeEventListener('storage', onStorage);
      media.removeListener(onChange);
    };
  }, []);

  const setContrast = useCallback((next: UiContrastMode) => {
    const safe = normalizeUiContrast(next) ?? DEFAULT_UI_CONTRAST;
    explicitlyChanged.current = true;
    setPreferenceState(safe);
    applyUiContrastToDocument(document.documentElement, safe);
    try {
      window.localStorage.setItem(UI_CONTRAST_STORAGE_KEY, safe);
    } catch {
      // Preference remains usable in this session even if browser storage is unavailable.
    }
  }, []);

  const resetContrast = useCallback(() => {
    explicitlyChanged.current = true;
    setPreferenceState(null);
    applyUiContrastToDocument(document.documentElement, null);
    try {
      window.localStorage.removeItem(UI_CONTRAST_STORAGE_KEY);
    } catch {
      // Preference remains usable in this session even if browser storage is unavailable.
    }
  }, []);

  const contrast = resolveEffectiveUiContrast(preference, osPrefersMore);
  const value = useMemo(
    () => ({ contrast, preference, setContrast, resetContrast }),
    [contrast, preference, setContrast, resetContrast],
  );
  return <UiContrastContext.Provider value={value}>{children}</UiContrastContext.Provider>;
}

export function useUiContrast(): UiContrastContextValue {
  return useContext(UiContrastContext);
}
