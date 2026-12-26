import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  SegmentedCoverageBar,
  normalizeCoverageSegments,
  type CoverageBarSegment,
} from '@/components/SegmentedCoverageBar';
import type { Occurrence } from '@/domain/schema';
import { DiscoverAiReviewStatusView } from '@/features/extraction/ai-review/DiscoverAiReviewStatusView';
import { SourceContext } from '@/features/extraction/SourceContext';
import {
  OCCURRENCE_LEGEND_ITEMS,
  classForOccurrenceState,
  getOccurrencePresentation,
} from '@/features/extraction/source-segments';
import { translate, type UiLocale, type UiMessageKey } from '@/features/ui-locale/locale-catalog';
import * as UiLocaleProviderModule from '@/features/ui-locale/UiLocaleProvider';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => `${c}${c}`)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function readCssToken(css: string, tokenName: string): string {
  const match = css.match(new RegExp(`${tokenName}:\\s*(#[0-9a-fA-F]{3,6})\\s*;`));
  if (!match?.[1]) {
    throw new Error(`Missing CSS token ${tokenName} in src/app/globals.css`);
  }
  return match[1];
}

function makeOccurrence(
  id: string,
  surface: string,
  start: number,
  state: Occurrence['state'],
): Occurrence {
  return {
    id,
    surface,
    start,
    end: start + surface.length,
    state,
    conceptIds: state === 'known-form' ? ['c-1'] : [],
    expressionIds: state === 'known-form' ? ['e-1'] : [],
    resolvedConceptId: state === 'known-form' ? 'c-1' : null,
  };
}

describe('Shared semantic status tokens and accessible coverage bar', () => {
  it('maps occurrence states to structured presentation metadata and distinct border styles', () => {
    expect(getOccurrencePresentation('known-form', false)).toEqual({
      className: 'occ-mark occ-known',
      semanticState: 'known-form',
      labelKey: 'source.known',
      helpKey: 'source.knownHelp',
      borderStyle: 'solid',
    });
    expect(getOccurrencePresentation('known-form', true).className).toBe(
      'occ-mark occ-known occ-active',
    );

    expect(getOccurrencePresentation('new-candidate', false)).toEqual({
      className: 'occ-mark occ-new',
      semanticState: 'new-candidate',
      labelKey: 'source.new',
      helpKey: 'source.newHelp',
      borderStyle: 'dashed',
    });
    expect(getOccurrencePresentation('new-candidate', true).className).toBe(
      'occ-mark occ-new occ-active',
    );

    for (const state of ['ambiguous', 'possible-new-form'] as const) {
      expect(getOccurrencePresentation(state, false)).toEqual({
        className: 'occ-mark occ-ambiguous',
        semanticState: 'ambiguous',
        labelKey: 'source.ambiguous',
        helpKey: 'source.ambiguousHelp',
        borderStyle: 'dotted',
      });
    }

    expect(classForOccurrenceState('known-form', true)).toBe('occ-mark occ-known occ-active');
    expect(OCCURRENCE_LEGEND_ITEMS.map((i) => i.borderStyle)).toEqual([
      'solid',
      'dashed',
      'dotted',
    ]);
  });

  it('meets WCAG 2.2 SC 1.4.11 non-text contrast and Forced Colors rules in globals.css', () => {
    const cssPath = path.resolve(process.cwd(), 'src/app/globals.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    const occKnownBorder = readCssToken(css, '--occ-known-border');
    const occNewBorder = readCssToken(css, '--occ-new-border');
    const occAmbiguousBorder = readCssToken(css, '--occ-ambiguous-border');
    const ink = readCssToken(css, '--d-text');

    expect(contrastRatio(occKnownBorder, '#fcfdf9')).toBeGreaterThanOrEqual(4.9);
    expect(contrastRatio(occKnownBorder, '#FFFFFF')).toBeGreaterThanOrEqual(4.9);
    expect(contrastRatio(occKnownBorder, '#eaf0f8')).toBeGreaterThanOrEqual(4.3);

    expect(contrastRatio(occNewBorder, '#fcfdf9')).toBeGreaterThanOrEqual(4.9);
    expect(contrastRatio(occNewBorder, '#FFFFFF')).toBeGreaterThanOrEqual(4.9);
    expect(contrastRatio(occNewBorder, '#E4EFE7')).toBeGreaterThanOrEqual(4.3);

    expect(contrastRatio(occAmbiguousBorder, '#fcfdf9')).toBeGreaterThanOrEqual(4.9);
    expect(contrastRatio(occAmbiguousBorder, '#FFFFFF')).toBeGreaterThanOrEqual(4.9);
    expect(contrastRatio(occAmbiguousBorder, '#FCF2DF')).toBeGreaterThanOrEqual(4.3);

    expect(contrastRatio(ink, '#eaf0f8')).toBeGreaterThanOrEqual(10);
    expect(contrastRatio(ink, '#E4EFE7')).toBeGreaterThanOrEqual(10);
    expect(contrastRatio(ink, '#FCF2DF')).toBeGreaterThanOrEqual(10);

    const trackBg = readCssToken(css, '--coverage-track-bg');
    const trackBorder = readCssToken(css, '--coverage-track-border');
    const reviewed = readCssToken(css, '--coverage-reviewed');
    const pending = readCssToken(css, '--coverage-pending');
    const failed = readCssToken(css, '--coverage-failed');
    const excluded = readCssToken(css, '--coverage-excluded');

    expect(contrastRatio(trackBorder, '#FFFFFF')).toBeGreaterThanOrEqual(3.5);
    expect(contrastRatio(trackBorder, trackBg)).toBeGreaterThanOrEqual(3.5);

    for (const segHex of [reviewed, pending, failed, excluded]) {
      expect(contrastRatio(segHex, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(segHex, trackBg)).toBeGreaterThanOrEqual(4.5);
    }

    expect(css).toContain('border: 1px solid var(--occ-known-border);');
    expect(css).toContain('border: 1px dashed var(--occ-new-border);');
    expect(css).toContain('border: 1px dotted var(--occ-ambiguous-border);');
    expect(css).toContain('border-bottom-width: 2px;');

    expect(css).toContain('@media (forced-colors: active)');
    expect(css).toContain('border: 1px solid CanvasText;');
    expect(css).toContain('border: 1px dashed CanvasText;');
    expect(css).toContain('border: 1px dotted CanvasText;');
    expect(css).toContain('outline: 2px solid Highlight;');
  });

  it('renders SourceContext occurrence buttons with aria-pressed, localized sr-only state, and patterned legend without title attributes in EN and TR', () => {
    const text = 'TNF-α and CD4+ with p53 variant or NF-κB.';
    const occurrences: Occurrence[] = [
      makeOccurrence('occ-1', 'TNF-α', 0, 'known-form'),
      makeOccurrence('occ-2', 'CD4+', 10, 'new-candidate'),
      makeOccurrence('occ-3', 'p53', 20, 'ambiguous'),
      makeOccurrence('occ-4', 'NF-κB', 35, 'possible-new-form'),
    ];

    for (const locale of ['en', 'tr'] as const) {
      vi.spyOn(UiLocaleProviderModule, 'useUiLocale').mockReturnValue({
        locale,
        setLocale: () => {},
        t: (key: UiMessageKey) => translate(locale, key),
      });

      const html = renderToStaticMarkup(
        React.createElement(SourceContext, {
          text,
          occurrences,
          selectedOccurrenceId: 'occ-2',
          onSelectOccurrence: () => {},
        }),
      );

      // Legend exposes patterned swatches and visible localized help without hover-only title
      expect(html).toContain('class="occ-legend"');
      expect(html).toContain(`aria-label="${translate(locale, 'source.legend')}"`);
      expect(html).toContain('occ-legend-swatch occ-known');
      expect(html).toContain('occ-legend-swatch occ-new');
      expect(html).toContain('occ-legend-swatch occ-ambiguous');
      expect(html).toContain(translate(locale, 'source.knownHelp'));
      expect(html).toContain(translate(locale, 'source.newHelp'));
      expect(html).toContain(translate(locale, 'source.ambiguousHelp'));
      expect(html).not.toContain(' title="');

      // Occurrence buttons expose aria-pressed, exact canonical state, and localized .sr-only suffix without overriding visible label
      expect(html).toContain(
        `class="occ-mark occ-known" aria-pressed="false" data-occurrence-state="known-form">TNF-α<span class="sr-only"> (${translate(locale, 'source.knownHelp')})</span></button>`,
      );
      expect(html).toContain(
        `class="occ-mark occ-new occ-active" aria-pressed="true" data-occurrence-state="new-candidate">CD4+<span class="sr-only"> (${translate(locale, 'source.newHelp')})</span></button>`,
      );
      expect(html).toContain(
        `class="occ-mark occ-ambiguous" aria-pressed="false" data-occurrence-state="ambiguous">p53<span class="sr-only"> (${translate(locale, 'source.ambiguousHelp')})</span></button>`,
      );
      expect(html).toContain(
        `class="occ-mark occ-ambiguous" aria-pressed="false" data-occurrence-state="possible-new-form">NF-κB<span class="sr-only"> (${translate(locale, 'source.ambiguousHelp')})</span></button>`,
      );
    }
  });

  it('renders SegmentedCoverageBar with ARIA progressbar semantics, 2px white gaps, and 4px min-width for sub-1% non-zero segments', () => {
    const segments: CoverageBarSegment[] = [
      { kind: 'reviewed', count: 498, percentage: 99.6, label: '498 reviewed' },
      { kind: 'pending', count: 0, percentage: 0, label: '0 pending' },
      { kind: 'failed', count: 1, percentage: 0.2, label: '1 failed' },
      { kind: 'excluded', count: 1, percentage: 0.2, label: '1 excluded' },
    ];

    const html = renderToStaticMarkup(
      React.createElement(SegmentedCoverageBar, {
        segments,
        total: 500,
        reviewedCount: 498,
        ariaLabel: 'AI review coverage progress',
        ariaValueText: '498 of 500 candidate groups reviewed (0 pending, 1 failed, 1 excluded or cancelled)',
      }),
    );

    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="AI review coverage progress"');
    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="500"');
    expect(html).toContain('aria-valuenow="498"');
    expect(html).toContain(
      'aria-valuetext="498 of 500 candidate groups reviewed (0 pending, 1 failed, 1 excluded or cancelled)"',
    );

    // 3 visible segments -> 2 gap dividers between them
    const gapMatches = html.match(/class="coverage-bar-gap"/g) ?? [];
    expect(gapMatches).toHaveLength(2);
    expect(html).not.toContain('data-segment-kind="pending"');
    expect(html).toContain('data-segment-kind="failed"');
    expect(html).toContain('min-width:4px');
  });

  it('renders DiscoverAiReviewStatusView with localized progressbar ARIA and patterned swatches in EN and TR', () => {
    for (const locale of ['en', 'tr'] as const satisfies readonly UiLocale[]) {
      const t = (key: UiMessageKey) => translate(locale, key);
      const html = renderToStaticMarkup(
        React.createElement(DiscoverAiReviewStatusView, {
          coverageSummary: {
            scopeMode: 'all-eligible',
            totalEligibleGroups: 10,
            fullRunGroupCount: 10,
            excludedBySessionRejectionCount: 0,
            reviewedCount: 4,
            pendingCount: 3,
            runningCount: 1,
            failedCount: 1,
            excludedOrCancelledCount: 1,
            isComplete: false,
            isPartial: true,
          },
          resolvedScope: {
            scopeMode: 'all-eligible',
            fullRunGroupCount: 10,
            nonRejectedGroupCount: 10,
            readyForAiPoolCount: 4,
            eligibleGroupsForReview: [],
            excludedBySessionRejectionCount: 0,
            alreadyCoveredExcludedCount: 0,
            cappedByCountLimitCount: 0,
            outsideSelectedSubsetCount: 0,
            visibleFilteredGroupCount: 10,
          },
          ledgerSummary: null,
          humanDecisionCounts: {
            awaitingHumanReview: 4,
            decidedTargets: 0,
            stagedTargets: 0,
            pendingCommitTargets: 0,
            committedTargets: 0,
          },
          planIsStale: false,
          reviewedPct: 40,
          pendingPct: 40,
          failedPct: 10,
          excludedPct: 10,
          locale,
          t,
        }),
      );

      expect(html).toContain('role="progressbar"');
      expect(html).toContain(`aria-label="${translate(locale, 'closure26.ai.coverageProgressLabel')}"`);
      expect(html).toContain('aria-valuemin="0"');
      expect(html).toContain('aria-valuemax="10"');
      expect(html).toContain('aria-valuenow="4"');
      expect(html).toContain('coverage-swatch coverage-segment-reviewed');
      expect(html).toContain('coverage-swatch coverage-segment-pending');
      expect(html).toContain('coverage-swatch coverage-segment-failed');
      expect(html).toContain('coverage-swatch coverage-segment-excluded');

      const expectedValueText = translate(locale, 'closure26.ai.coverageProgressValue')
        .replace('{reviewed}', '4')
        .replace('{total}', '10')
        .replace('{pending}', '4')
        .replace('{failed}', '1')
        .replace('{excluded}', '1');
      expect(html).toContain(`aria-valuetext="${expectedValueText}"`);
    }
  });

  it('enforces count/percentage consistency and safely handles zero totals and non-finite inputs', () => {
    // Mismatched or stale percentages are normalized from counts against total; zero-count segments are omitted
    const inconsistentSegments: CoverageBarSegment[] = [
      { kind: 'reviewed', count: 3, percentage: 90, label: '3 reviewed' },
      { kind: 'pending', count: 0, percentage: 25, label: '0 pending' },
      { kind: 'failed', count: 1, percentage: 0, label: '1 failed' },
      { kind: 'excluded', count: 6, percentage: Number.NaN, label: '6 excluded' },
    ];

    const normalized = normalizeCoverageSegments(inconsistentSegments, 10);
    expect(normalized.map((s) => ({ kind: s.kind, count: s.count, pct: s.percentage }))).toEqual([
      { kind: 'reviewed', count: 3, pct: 30 },
      { kind: 'failed', count: 1, pct: 10 },
      { kind: 'excluded', count: 6, pct: 60 },
    ]);

    const barHtml = renderToStaticMarkup(
      React.createElement(SegmentedCoverageBar, {
        segments: inconsistentSegments,
        total: 10,
        reviewedCount: 3,
        ariaLabel: 'AI review coverage progress',
        ariaValueText: '3 of 10 candidate groups reviewed',
      }),
    );
    expect(barHtml).toContain('data-segment-kind="reviewed" data-segment-count="3"');
    expect(barHtml).toContain('flex-basis:30%');
    expect(barHtml).not.toContain('data-segment-kind="pending"');
    expect(barHtml).toContain('data-segment-kind="failed" data-segment-count="1"');
    expect(barHtml).toContain('flex-basis:10%');
    expect(barHtml).toContain('data-segment-kind="excluded" data-segment-count="6"');
    expect(barHtml).toContain('flex-basis:60%');

    // Sum of segment counts exceeding total normalizes to 100% total width
    const overAllocated = normalizeCoverageSegments(
      [
        { kind: 'reviewed', count: 6, label: '6 reviewed' },
        { kind: 'pending', count: 6, label: '6 pending' },
      ],
      10,
    );
    expect(overAllocated.map((s) => s.percentage)).toEqual([50, 50]);

    // Zero total renders an empty progressbar track with zero ARIA bounds even if stale segment values are supplied
    expect(normalizeCoverageSegments(inconsistentSegments, 0)).toEqual([]);
    expect(normalizeCoverageSegments(inconsistentSegments, Number.NaN)).toEqual([]);

    const zeroBarHtml = renderToStaticMarkup(
      React.createElement(SegmentedCoverageBar, {
        segments: inconsistentSegments,
        total: 0,
        reviewedCount: 3,
        ariaLabel: 'AI review coverage progress',
        ariaValueText: '0 of 0 candidate groups reviewed (0 pending, 0 failed, 0 excluded or cancelled)',
      }),
    );
    expect(zeroBarHtml).toContain('role="progressbar"');
    expect(zeroBarHtml).toContain('aria-valuemin="0"');
    expect(zeroBarHtml).toContain('aria-valuemax="0"');
    expect(zeroBarHtml).toContain('aria-valuenow="0"');
    expect(zeroBarHtml).not.toContain('data-segment-kind=');
    expect(zeroBarHtml).not.toContain('coverage-bar-gap');

    // DiscoverAiReviewStatusView renders cleanly with zero eligible groups in both EN and TR
    for (const locale of ['en', 'tr'] as const satisfies readonly UiLocale[]) {
      const t = (key: UiMessageKey) => translate(locale, key);
      const zeroViewHtml = renderToStaticMarkup(
        React.createElement(DiscoverAiReviewStatusView, {
          coverageSummary: {
            scopeMode: 'all-eligible',
            totalEligibleGroups: 0,
            fullRunGroupCount: 0,
            excludedBySessionRejectionCount: 0,
            reviewedCount: 0,
            pendingCount: 0,
            runningCount: 0,
            failedCount: 0,
            excludedOrCancelledCount: 0,
            isComplete: false,
            isPartial: false,
          },
          resolvedScope: {
            scopeMode: 'all-eligible',
            fullRunGroupCount: 0,
            nonRejectedGroupCount: 0,
            readyForAiPoolCount: 0,
            eligibleGroupsForReview: [],
            excludedBySessionRejectionCount: 0,
            alreadyCoveredExcludedCount: 0,
            cappedByCountLimitCount: 0,
            outsideSelectedSubsetCount: 0,
            visibleFilteredGroupCount: 0,
          },
          ledgerSummary: null,
          humanDecisionCounts: {
            awaitingHumanReview: 0,
            decidedTargets: 0,
            stagedTargets: 0,
            pendingCommitTargets: 0,
            committedTargets: 0,
          },
          planIsStale: false,
          reviewedPct: 0,
          pendingPct: 0,
          failedPct: 0,
          excludedPct: 0,
          locale,
          t,
        }),
      );

      expect(zeroViewHtml).toContain('aria-valuemin="0"');
      expect(zeroViewHtml).toContain('aria-valuemax="0"');
      expect(zeroViewHtml).toContain('aria-valuenow="0"');
      expect(zeroViewHtml).not.toContain('data-segment-kind=');
      expect(zeroViewHtml).not.toContain('coverage-bar-gap');
    }
  });
});
