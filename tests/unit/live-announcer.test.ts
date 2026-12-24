import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  createLiveAnnouncementScheduler,
  LiveAnnouncerProvider,
  useLiveAnnouncer,
} from '@/components/LiveAnnouncerProvider';

describe('LiveAnnouncerProvider & useLiveAnnouncer', () => {
  it('clears and re-inserts identical repeated messages on the next animation frame', () => {
    const observed: string[] = [];
    const queuedCallbacks = new Map<number, () => void>();
    let nextHandle = 1;

    const scheduler = createLiveAnnouncementScheduler({
      setMessage: (msg) => observed.push(msg),
      scheduleFrame: (cb) => {
        const handle = nextHandle++;
        queuedCallbacks.set(handle, cb);
        return handle;
      },
      cancelFrame: (handle) => {
        queuedCallbacks.delete(handle);
      },
    });

    // First announcement
    scheduler.announce('Batch 1 of 3 committed');
    expect(observed).toEqual(['']);
    expect(queuedCallbacks.size).toBe(1);

    for (const cb of [...queuedCallbacks.values()]) cb();
    queuedCallbacks.clear();
    expect(observed).toEqual(['', 'Batch 1 of 3 committed']);

    // Identical repeated announcement must clear first, then re-insert on next frame
    scheduler.announce('Batch 1 of 3 committed');
    expect(observed).toEqual(['', 'Batch 1 of 3 committed', '']);
    expect(queuedCallbacks.size).toBe(1);

    for (const cb of [...queuedCallbacks.values()]) cb();
    queuedCallbacks.clear();
    expect(observed).toEqual(['', 'Batch 1 of 3 committed', '', 'Batch 1 of 3 committed']);
  });

  it('cancels stale pending frames when rapid consecutive updates arrive', () => {
    const observed: string[] = [];
    const queuedCallbacks = new Map<number, () => void>();
    const cancelledHandles: number[] = [];
    let nextHandle = 1;

    const scheduler = createLiveAnnouncementScheduler({
      setMessage: (msg) => observed.push(msg),
      scheduleFrame: (cb) => {
        const handle = nextHandle++;
        queuedCallbacks.set(handle, cb);
        return handle;
      },
      cancelFrame: (handle) => {
        cancelledHandles.push(handle);
        queuedCallbacks.delete(handle);
      },
    });

    scheduler.announce('Batch 1 of 3');
    scheduler.announce('Batch 2 of 3');
    scheduler.announce('Batch 3 of 3');

    expect(cancelledHandles).toEqual([1, 2]);
    expect(queuedCallbacks.size).toBe(1);

    for (const cb of [...queuedCallbacks.values()]) cb();
    queuedCallbacks.clear();
    expect(observed).toEqual(['', '', '', 'Batch 3 of 3']);
  });

  it('clears message without scheduling a frame for whitespace-only input and supports cancel()', () => {
    const observed: string[] = [];
    const queuedCallbacks = new Map<number, () => void>();
    let nextHandle = 1;

    const scheduler = createLiveAnnouncementScheduler({
      setMessage: (msg) => observed.push(msg),
      scheduleFrame: (cb) => {
        const handle = nextHandle++;
        queuedCallbacks.set(handle, cb);
        return handle;
      },
      cancelFrame: (handle) => {
        queuedCallbacks.delete(handle);
      },
    });

    scheduler.announce('   ');
    expect(observed).toEqual(['']);
    expect(queuedCallbacks.size).toBe(0);

    scheduler.announce('Pending message');
    expect(queuedCallbacks.size).toBe(1);
    scheduler.cancel();
    expect(queuedCallbacks.size).toBe(0);
  });

  it('renders both persistent sr-only polite and assertive live regions during SSR', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        LiveAnnouncerProvider,
        null,
        React.createElement('main', null, 'Workspace content'),
      ),
    );

    expect(html).toContain('data-testid="live-announcer-polite"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('aria-atomic="true"');

    expect(html).toContain('data-testid="live-announcer-assertive"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-live="assertive"');
    expect(html).toContain('class="sr-only"');
  });

  it('exposes safe no-op functions from useLiveAnnouncer outside a provider', () => {
    function Probe() {
      const { announcePolite, announceAssertive } = useLiveAnnouncer();
      announcePolite('polite test');
      announceAssertive('assertive test');
      return React.createElement('span', null, 'ok');
    }

    const html = renderToStaticMarkup(React.createElement(Probe));
    expect(html).toBe('<span>ok</span>');
  });

  it('ensures every banner-* container across src/ has an inline ARIA role or hook-owned announcement', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const tsxFiles: string[] = [];

    function walk(dir: string) {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(full);
        else if (full.endsWith('.tsx')) tsxFiles.push(full);
      }
    }
    walk(srcDir);

    const unannounced: string[] = [];
    for (const file of tsxFiles) {
      const rel = path.relative(srcDir, file).replace(/\\/g, '/');
      const content = fs.readFileSync(file, 'utf8');
      const tagRegex = /<(div|p|span|section|aside)\b[^>]*banner-[^>]*>/g;
      let match: RegExpExecArray | null;
      while ((match = tagRegex.exec(content)) !== null) {
        const tag = match[0];
        const hasInlineRole = /\brole\s*=|\baria-live\s*=/.test(tag);
        const isHookOwnedStatusBanner =
          rel === 'features/extraction/AiReviewPanel.tsx' &&
          tag.includes('data-testid="ai-review-status-banner"');
        if (!hasInlineRole && !isHookOwnedStatusBanner) {
          unannounced.push(`${rel}: ${tag.replace(/\s+/g, ' ')}`);
        }
      }
    }

    expect(unannounced).toEqual([]);
  });
});
