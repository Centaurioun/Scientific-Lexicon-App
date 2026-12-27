import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChangeApprovalDialog } from '@/components/ChangeApprovalDialog';
import {
  createLiveAnnouncementScheduler,
  LiveAnnouncerProvider,
} from '@/components/LiveAnnouncerProvider';
import { StatusBanner, type StatusBannerVariant } from '@/components/StatusBanner';
import type { ProposedChange } from '@/domain/changes';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsx(fullPath));
    } else if (/\.tsx$/.test(entry.name)) {
      out.push(fullPath);
    }
  }
  return out;
}

describe('StatusBanner live-region semantics (WCAG 2.2 SC 4.1.3)', () => {
  it('maps live="auto" to role="alert" for error and role="status" for info/success/warning with aria-atomic="true" and no duplicate aria-live', () => {
    const cases: ReadonlyArray<{ variant: StatusBannerVariant; expectedRole: 'alert' | 'status' }> = [
      { variant: 'error', expectedRole: 'alert' },
      { variant: 'warning', expectedRole: 'status' },
      { variant: 'success', expectedRole: 'status' },
      { variant: 'info', expectedRole: 'status' },
    ];

    for (const { variant, expectedRole } of cases) {
      const html = renderToStaticMarkup(
        React.createElement(
          StatusBanner,
          { variant, 'data-testid': `banner-${variant}` },
          `Message for ${variant}`,
        ),
      );
      expect(html).toContain(`class="banner banner-${variant}"`);
      expect(html).toContain(`role="${expectedRole}"`);
      expect(html).toContain('aria-atomic="true"');
      expect(html).not.toContain('aria-live=');
      expect(html).toContain(`data-testid="banner-${variant}"`);
      expect(html).toContain(`Message for ${variant}`);
    }
  });

  it('supports explicit live="assertive", live="polite", live="off", compact, and className', () => {
    const assertiveWarning = renderToStaticMarkup(
      React.createElement(
        StatusBanner,
        { variant: 'warning', live: 'assertive', compact: true, className: 'stack-sm' },
        'Urgent warning',
      ),
    );
    expect(assertiveWarning).toContain('class="banner banner-warning small stack-sm"');
    expect(assertiveWarning).toContain('role="alert"');
    expect(assertiveWarning).toContain('aria-atomic="true"');
    expect(assertiveWarning).not.toContain('aria-live=');

    const politeError = renderToStaticMarkup(
      React.createElement(
        StatusBanner,
        { variant: 'error', live: 'polite' },
        'Soft error',
      ),
    );
    expect(politeError).toContain('role="status"');
    expect(politeError).toContain('aria-atomic="true"');
    expect(politeError).not.toContain('aria-live=');

    const staticBanner = renderToStaticMarkup(
      React.createElement(
        StatusBanner,
        { variant: 'info', live: 'off', compact: true, 'data-testid': 'static-help' },
        'Static explanatory copy',
      ),
    );
    expect(staticBanner).toContain('class="banner banner-info small"');
    expect(staticBanner).toContain('data-testid="static-help"');
    expect(staticBanner).not.toContain('role=');
    expect(staticBanner).not.toContain('aria-atomic=');
    expect(staticBanner).not.toContain('aria-live=');

    const staticNote = renderToStaticMarkup(
      React.createElement(
        StatusBanner,
        { variant: 'warning', live: 'off', role: 'note', 'data-testid': 'static-note' },
        'Boundary note',
      ),
    );
    expect(staticNote).toContain('role="note"');
    expect(staticNote).not.toContain('aria-atomic=');
    expect(staticNote).not.toContain('aria-live=');
  });

  it('keeps an empty live region mounted when persistRegion is true and populates it when text appears', () => {
    const emptyNonPersistent = renderToStaticMarkup(
      React.createElement(StatusBanner, { variant: 'success', 'data-testid': 'non-persist' }, null),
    );
    expect(emptyNonPersistent).toBe('');

    const emptyPersistent = renderToStaticMarkup(
      React.createElement(
        StatusBanner,
        { variant: 'success', persistRegion: true, 'data-testid': 'persist-status' },
        null,
      ),
    );
    expect(emptyPersistent).toContain('role="status"');
    expect(emptyPersistent).toContain('aria-atomic="true"');
    expect(emptyPersistent).toContain('data-status-banner-empty="true"');
    expect(emptyPersistent).not.toContain('banner-success');
    expect(emptyPersistent).not.toContain('data-testid="persist-status"');

    const populatedPersistent = renderToStaticMarkup(
      React.createElement(
        StatusBanner,
        { variant: 'success', persistRegion: true, 'data-testid': 'persist-status' },
        'Review complete',
      ),
    );
    expect(populatedPersistent).toContain('role="status"');
    expect(populatedPersistent).toContain('aria-atomic="true"');
    expect(populatedPersistent).toContain('class="banner banner-success"');
    expect(populatedPersistent).toContain('data-testid="persist-status"');
    expect(populatedPersistent).toContain('Review complete');
    expect(populatedPersistent).not.toContain('data-status-banner-empty');
  });

  it('keeps interactive actions outside the aria-atomic="true" live region', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        StatusBanner,
        {
          variant: 'warning',
          live: 'assertive',
          className: 'stack-sm',
          'data-testid': 'interactive-banner',
          actions: React.createElement('button', { type: 'button', 'data-testid': 'confirm-btn' }, 'Confirm'),
        },
        'Review warning text',
      ),
    );
    expect(html).toContain('data-testid="interactive-banner"');
    expect(html).toContain('<div role="alert" aria-atomic="true">Review warning text</div>');
    expect(html).toContain('<button type="button" data-testid="confirm-btn">Confirm</button>');
    // Ensure button is NOT inside the aria-atomic="true" element
    const liveMatch = html.match(/<div role="alert" aria-atomic="true">([\s\S]*?)<\/div>/);
    expect(liveMatch?.[1]).toBe('Review warning text');
    expect(liveMatch?.[1]).not.toContain('<button');
  });

  it('ChangeApprovalDialog renders batch progress with role="status" and isolates partial-coverage checkbox from role="alert"', () => {
    const proposal: ProposedChange = {
      payload: {
        schemaVersion: 2,
        batchId: 'batch-1234567890abcdef',
        baseLibraryRevision: 1,
        libraryGeneration: 'gen-1',
        ops: [],
      },
      digest: 'a'.repeat(64),
      preview: ['Create concept "TNF-α"'],
    };

    const html = renderToStaticMarkup(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(ChangeApprovalDialog, {
          proposal,
          busy: false,
          batchProgress: {
            currentBatch: 2,
            totalBatches: 3,
            committedBatches: 1,
            remainingBatches: 1,
          },
          partialCoverageWarning: 'Only 10 of 20 chunks were reviewed.',
          onApprove: () => undefined,
          onCancel: () => undefined,
        }),
      ),
    );

    expect(html).toContain('role="status" aria-atomic="true" class="banner banner-info" data-testid="approval-batch-progress"');
    expect(html).toContain('data-testid="partial-coverage-warning"');
    expect(html).toContain('role="alert" aria-atomic="true"');
    expect(html).toContain('data-testid="partial-coverage-confirm-checkbox"');

    // Verify checkbox is outside the role="alert" aria-atomic="true" node
    const alertRegionMatch = html.match(/<div role="alert" aria-atomic="true">([\s\S]*?)<\/div>/);
    expect(alertRegionMatch).not.toBeNull();
    expect(alertRegionMatch?.[1]).not.toContain('partial-coverage-confirm-checkbox');
  });

  it('leaves zero raw .banner-* JSX containers without live-region semantics across migrated workspaces', () => {
    const rootDir = process.cwd();
    const targetDirs = [
      'src/components',
      'src/features/enrichment',
      'src/features/exchange',
      'src/features/extraction',
      'src/features/library',
      'src/features/settings',
    ];

    const violations: string[] = [];
    for (const relDir of targetDirs) {
      const absDir = path.join(rootDir, relDir);
      for (const file of walkTsx(absDir)) {
        const content = fs.readFileSync(file, 'utf8');
        const regex = /<[a-zA-Z0-9]+[^>]*?(banner-(?:error|warning|success|info))[^>]*?>/gs;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(content)) !== null) {
          const tag = match[0];
          const hasLiveRole = /role=["'](status|alert)["']/.test(tag);
          const hasAriaLive = /aria-live=/.test(tag);
          if (!hasLiveRole && !hasAriaLive) {
            const line = content.slice(0, match.index).split('\n').length;
            violations.push(`${path.relative(rootDir, file)}:${line}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

describe('LiveAnnouncerProvider & createLiveAnnouncementScheduler (reconciled root announcer)', () => {
  it('mounts sr-only polite and assertive aria-live regions without redundant status/alert roles', () => {
    const html = renderToStaticMarkup(
      React.createElement(LiveAnnouncerProvider, null, React.createElement('main', null, 'Workspace')),
    );

    expect(html).toContain(
      '<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="live-announcer-polite"></div>',
    );
    expect(html).toContain(
      '<div class="sr-only" aria-live="assertive" aria-atomic="true" data-testid="live-announcer-assertive"></div>',
    );
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
  });

  it('coalesces rapid consecutive messages by canceling stale frames so only the latest message is emitted', () => {
    const updates: string[] = [];
    const scheduled = new Map<number, () => void>();
    const cancelled: number[] = [];
    let nextId = 1;

    const scheduler = createLiveAnnouncementScheduler({
      setMessage: (msg) => updates.push(msg),
      scheduleFrame: (cb) => {
        const id = nextId++;
        scheduled.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        cancelled.push(id);
        scheduled.delete(id);
      },
      now: () => 1000,
    });

    scheduler.announce('First status');
    scheduler.announce('Second status');
    scheduler.announce('Final status');

    expect(cancelled).toEqual([1, 2]);
    expect(scheduled.size).toBe(1);
    const finalCb = scheduled.get(3);
    expect(finalCb).toBeDefined();
    finalCb?.();

    expect(updates).toEqual(['', '', '', 'Final status']);
  });

  it('suppresses duplicate identical messages within dedupeWindowMs and re-announces after window or with force', () => {
    const updates: string[] = [];
    const callbacks: Array<() => void> = [];
    let currentTime = 5000;

    const scheduler = createLiveAnnouncementScheduler({
      setMessage: (msg) => updates.push(msg),
      scheduleFrame: (cb) => {
        callbacks.push(cb);
        return callbacks.length;
      },
      cancelFrame: () => {},
      now: () => currentTime,
      dedupeWindowMs: 1000,
    });

    scheduler.announce('Model test passed');
    callbacks.pop()?.();
    expect(updates).toEqual(['', 'Model test passed']);

    // Duplicate within dedupe window (500ms later) is suppressed
    currentTime = 5500;
    scheduler.announce('Model test passed');
    expect(callbacks.length).toBe(0);
    expect(updates).toEqual(['', 'Model test passed']);

    // Forced duplicate within window still clears and re-announces
    scheduler.announce('Model test passed', { force: true });
    callbacks.pop()?.();
    expect(updates).toEqual(['', 'Model test passed', '', 'Model test passed']);

    // Identical message after dedupe window (1200ms later) re-announces
    currentTime = 6700;
    scheduler.announce('Model test passed');
    callbacks.pop()?.();
    expect(updates).toEqual([
      '',
      'Model test passed',
      '',
      'Model test passed',
      '',
      'Model test passed',
    ]);

    // Blank message clears and cancels without scheduling
    scheduler.announce('   ');
    expect(callbacks.length).toBe(0);
    expect(updates[updates.length - 1]).toBe('');
  });
});

