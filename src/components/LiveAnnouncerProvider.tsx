'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

export interface LiveAnnounceOptions {
  /**
   * Forces re-announcement even if the exact same message was announced within
   * the duplicate-suppression window.
   */
  readonly force?: boolean;
}

export interface LiveAnnouncerContextValue {
  announcePolite: (message: string, options?: LiveAnnounceOptions) => void;
  announceAssertive: (message: string, options?: LiveAnnounceOptions) => void;
}

export interface LiveAnnouncementSchedulerOptions {
  setMessage: (message: string) => void;
  scheduleFrame?: (callback: () => void) => number;
  cancelFrame?: (handle: number) => void;
  now?: () => number;
  /**
   * Suppresses identical consecutive announcements within this window (ms)
   * unless `{ force: true }` is passed. Defaults to 1000 ms.
   */
  dedupeWindowMs?: number;
}

export interface LiveAnnouncementScheduler {
  announce: (message: string, options?: LiveAnnounceOptions) => void;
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
 * Schedules a programmatic live-region announcement for events not represented
 * by a visible StatusBanner live region:
 * - Rapid consecutive messages cancel any pending frame so only the latest text
 *   is announced.
 * - Identical messages within `dedupeWindowMs` are suppressed (unless `force`
 *   is set) to prevent duplicate screen reader announcements from effect re-runs.
 * - Repeated messages after the dedupe window clear and re-insert text on the
 *   next animation frame so screen readers re-announce them reliably.
 */
export function createLiveAnnouncementScheduler({
  setMessage,
  scheduleFrame = defaultScheduleFrame,
  cancelFrame = defaultCancelFrame,
  now = () => Date.now(),
  dedupeWindowMs = 1000,
}: LiveAnnouncementSchedulerOptions): LiveAnnouncementScheduler {
  let pendingHandle: number | null = null;
  let lastMessage = '';
  let lastAnnouncedAt = -Infinity;

  const cancel = () => {
    if (pendingHandle !== null) {
      cancelFrame(pendingHandle);
      pendingHandle = null;
    }
  };

  const announce = (rawMessage: string, options?: LiveAnnounceOptions) => {
    const normalized = rawMessage.trim();
    if (!normalized) {
      cancel();
      lastMessage = '';
      lastAnnouncedAt = -Infinity;
      setMessage('');
      return;
    }

    const timestamp = now();
    if (
      !options?.force &&
      normalized === lastMessage &&
      timestamp - lastAnnouncedAt < dedupeWindowMs
    ) {
      return;
    }

    cancel();
    lastMessage = normalized;
    lastAnnouncedAt = timestamp;
    setMessage('');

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

/**
 * Root programmatic live-region announcer for status events that are NOT
 * represented by a visible `StatusBanner` live region (e.g., structured
 * diagnostic completions). Uses `aria-live` + `aria-atomic="true"` without
 * redundant `role="status"`/`role="alert"` so NVDA/JAWS do not double-speak
 * and visible status/alert landmarks remain unambiguous.
 */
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

  const announcePolite = useCallback((message: string, options?: LiveAnnounceOptions) => {
    politeSchedulerRef.current?.announce(message, options);
  }, []);

  const announceAssertive = useCallback((message: string, options?: LiveAnnounceOptions) => {
    assertiveSchedulerRef.current?.announce(message, options);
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
        aria-live="polite"
        aria-atomic="true"
        data-testid="live-announcer-polite"
      >
        {politeMessage}
      </div>
      <div
        className="sr-only"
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
