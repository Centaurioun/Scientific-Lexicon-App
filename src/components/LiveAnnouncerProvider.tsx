'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export interface LiveAnnouncerContextValue {
  announcePolite: (message: string) => void;
  announceAssertive: (message: string) => void;
}

export interface LiveAnnouncementSchedulerOptions {
  setMessage: (message: string) => void;
  scheduleFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  dedupeWindowMs?: number;
  now?: () => number;
}

export interface LiveAnnouncementScheduler {
  announce: (message: string) => void;
  cancel: () => void;
}

const DEFAULT_DEDUPE_WINDOW_MS = 250;

function defaultScheduleFrame(callback: () => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(callback);
  }
  return globalThis.setTimeout(callback, 0) as unknown as number;
}

function defaultCancelFrame(handle: number): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(handle);
    return;
  }
  globalThis.clearTimeout(handle as unknown as ReturnType<typeof setTimeout>);
}

/**
 * Schedules a live-region announcement by clearing the current text and
 * re-inserting the next message on the following animation frame so intentional
 * repeated messages still trigger screen reader output, while canceling any
 * pending frame on rapid updates and suppressing identical duplicates within
 * the short dedupe window.
 */
export function createLiveAnnouncementScheduler({
  setMessage,
  scheduleFrame = defaultScheduleFrame,
  cancelFrame = defaultCancelFrame,
  dedupeWindowMs = DEFAULT_DEDUPE_WINDOW_MS,
  now = () => Date.now(),
}: LiveAnnouncementSchedulerOptions): LiveAnnouncementScheduler {
  let pendingHandle: number | null = null;
  let pendingMessage: string | null = null;
  let lastAnnouncedMessage: string | null = null;
  let lastAnnouncedAt = -Infinity;

  const cancel = () => {
    if (pendingHandle !== null) {
      cancelFrame(pendingHandle);
      pendingHandle = null;
      pendingMessage = null;
    }
  };

  const announce = (rawMessage: string) => {
    const normalized = rawMessage.trim();
    if (!normalized) {
      cancel();
      lastAnnouncedMessage = null;
      lastAnnouncedAt = -Infinity;
      setMessage('');
      return;
    }

    const timestamp = now();
    if (
      pendingHandle !== null &&
      pendingMessage === normalized
    ) {
      return;
    }
    if (
      pendingHandle === null &&
      lastAnnouncedMessage === normalized &&
      dedupeWindowMs > 0 &&
      timestamp - lastAnnouncedAt < dedupeWindowMs
    ) {
      return;
    }

    cancel();
    setMessage('');
    pendingMessage = normalized;
    pendingHandle = scheduleFrame(() => {
      pendingHandle = null;
      pendingMessage = null;
      lastAnnouncedMessage = normalized;
      lastAnnouncedAt = now();
      setMessage(normalized);
    });
  };

  return { announce, cancel };
}

const NOOP_ANNOUNCER: LiveAnnouncerContextValue = {
  announcePolite: () => {},
  announceAssertive: () => {},
};

const LiveAnnouncerContext = createContext<LiveAnnouncerContextValue>(NOOP_ANNOUNCER);

export function LiveAnnouncerProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [politeMessage, setPoliteMessage] = useState('');
  const [assertiveMessage, setAssertiveMessage] = useState('');

  const politeSchedulerRef = useRef<LiveAnnouncementScheduler | null>(null);
  const assertiveSchedulerRef = useRef<LiveAnnouncementScheduler | null>(null);

  if (politeSchedulerRef.current === null) {
    politeSchedulerRef.current = createLiveAnnouncementScheduler({
      setMessage: setPoliteMessage,
    });
  }
  if (assertiveSchedulerRef.current === null) {
    assertiveSchedulerRef.current = createLiveAnnouncementScheduler({
      setMessage: setAssertiveMessage,
    });
  }

  useEffect(() => {
    return () => {
      politeSchedulerRef.current?.cancel();
      assertiveSchedulerRef.current?.cancel();
    };
  }, []);

  const announcePolite = useCallback((message: string) => {
    politeSchedulerRef.current?.announce(message);
  }, []);

  const announceAssertive = useCallback((message: string) => {
    assertiveSchedulerRef.current?.announce(message);
  }, []);

  const value = useMemo<LiveAnnouncerContextValue>(
    () => ({ announcePolite, announceAssertive }),
    [announcePolite, announceAssertive],
  );

  return (
    <LiveAnnouncerContext.Provider value={value}>
      {children}
      <div
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="live-announcer-polite"
      >
        {politeMessage}
      </div>
      <div
        className="sr-only"
        role="alert"
        aria-live="assertive"
        aria-atomic="true"
        data-testid="live-announcer-assertive"
      >
        {assertiveMessage}
      </div>
    </LiveAnnouncerContext.Provider>
  );
}

export function useLiveAnnouncer(): LiveAnnouncerContextValue {
  return useContext(LiveAnnouncerContext);
}
