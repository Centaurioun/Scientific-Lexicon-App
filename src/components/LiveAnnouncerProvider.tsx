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
}

export interface LiveAnnouncementScheduler {
  announce: (message: string) => void;
  cancel: () => void;
}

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
 * re-inserting the next message on the following animation frame so identical
 * repeated messages still trigger screen reader output, while canceling any
 * pending frame to avoid stale rapid updates.
 */
export function createLiveAnnouncementScheduler({
  setMessage,
  scheduleFrame = defaultScheduleFrame,
  cancelFrame = defaultCancelFrame,
}: LiveAnnouncementSchedulerOptions): LiveAnnouncementScheduler {
  let pendingHandle: number | null = null;

  const cancel = () => {
    if (pendingHandle !== null) {
      cancelFrame(pendingHandle);
      pendingHandle = null;
    }
  };

  const announce = (rawMessage: string) => {
    cancel();
    const normalized = rawMessage.trim();
    setMessage('');
    if (!normalized) {
      return;
    }
    pendingHandle = scheduleFrame(() => {
      pendingHandle = null;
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
