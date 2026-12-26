import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type {
  DiscoverAiCoverageSummary,
  DiscoverAiReviewScopeSelection,
} from '@/application/discover-ai-review';
import type { Occurrence } from '@/domain/schema';
import {
  classForOccurrenceState,
  labelKeyForOccurrenceState,
} from '@/features/extraction/source-segments';
import { DiscoverAiReviewStatusView } from '@/features/extraction/ai-review/DiscoverAiReviewStatusView';
import {
  translate,
  type UiLocale,
  type UiMessageKey,
} from '@/features/ui-locale/locale-catalog';

const localeState = vi.hoisted(() => ({ current: 'en' as UiLocale }));

vi.mock('@/features/ui-locale/UiLocaleProvider', () => ({
  useUiLocale: () => ({
    locale: localeState.current,
    setLocale: (next: UiLocale) => {
      localeState.current = next;
    },
    t: (key: UiMessageKey) => translate(localeState.current, key),
  }),
}));

import { SourceContext } from '@/features/extraction/SourceContext';

function relativeLuminance(hex: string): number {
  const normalized = hex.replace('#', '');
  const r = parseInt(normalized.slice(0, 2), 16) / 255;
  const g = parseInt(normalized.slice(2, 4), 16) / 255;
  const b = parseInt(normalized.slice(4, 6), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('source-segments occurrence state helpers', () => {
  it('maps every Occurrence state to the expected CSS class and locale key', () => {
    expect(classForOccurrenceState('known-form', false)).toBe('occ-mark occ-known');
    expect(classForOccurrenceState('known-form', true)).toBe('occ-mark occ-known occ-active');
    expect(classForOccurrenceState('new-candidate', false)).toBe('occ-mark occ-new');
    expect(classForOccurrenceState('ambiguous', false)).toBe('occ-mark occ-ambiguous');
    expect(classForOccurrenceState('possible-new-form', true)).toBe(
      'occ-mark occ-ambiguous occ-active',
    );

    expect(labelKeyForOccurrenceState('known-form')).toBe('source.known');
    expect(labelKeyForOccurrenceState('new-candidate')).toBe('source.new');
    expect(labelKeyForOccurrenceState('ambiguous')).toBe('source.ambiguous');
    expect(labelKeyForOccurrenceState('possible-new-form')).toBe('source.ambiguous');
  });
});

describe('SourceContext WCAG contrast and ARIA remediation', () => {
  const sampleText = 'Mitochondrial fission and cristae remodeling regulate bioenergetics.';
  const occurrences: Occurrence[] = [
    {
      id: 'occ-1',
      start: 0,
      end: 21,
      surface: 'Mitochondrial fission',
      expressionIds: ['exp-1'],
      conceptIds: ['con-1'],
      state: 'known-form',
      resolvedConceptId: 'con-1',
    },
    {
      id: 'occ-2',
      start: 26,
      end: 44,
      surface: 'cristae remodeling',
      expressionIds: [],
      conceptIds: [],
      state: 'new-candidate',
      resolvedConceptId: null,
    },
    {
      id: 'occ-3',
      start: 54,
      end: 67,
      surface: 'bioenergetics',
      expressionIds: ['exp-2', 'exp-3'],
      conceptIds: ['con-2', 'con-3'],
      state: 'ambiguous',
      resolvedConceptId: null,
    },
  ];

  it.each<UiLocale>(['en', 'tr'])(
    'renders aria-pressed, Label-in-Name aria-label, and accessible legend help in %s locale',
    (locale) => {
      localeState.current = locale;
      const html = renderToStaticMarkup(
        React.createElement(SourceContext, {
          text: sampleText,
          occurrences,
          selectedOccurrenceId: 'occ-2',
          onSelectOccurrence: () => {},
        }),
      );

      const t = (key: UiMessageKey) => translate(locale, key);

      // Legend tags include matching border classes and visually hidden help text
      expect(html).toContain('class="tag tag-indigo occ-known"');
      expect(html).toContain(`<span class="sr-only">: ${t('source.knownHelp')}</span>`);
      expect(html).toContain('class="tag tag-accent occ-new"');
      expect(html).toContain(`<span class="sr-only">: ${t('source.newHelp')}</span>`);
      expect(html).toContain('class="tag tag-amber occ-ambiguous"');
      expect(html).toContain(`<span class="sr-only">: ${t('source.ambiguousHelp')}</span>`);

      // Occurrence buttons expose aria-pressed and aria-label starting with exact visible text
      expect(html).toContain(
        `aria-pressed="false" aria-label="Mitochondrial fission, ${t('source.known')}"`,
      );
      expect(html).toContain(
        `aria-pressed="true" aria-label="cristae remodeling, ${t('source.new')}"`,
      );
      expect(html).toContain(
        `aria-pressed="false" aria-label="bioenergetics, ${t('source.ambiguous')}"`,
      );
    },
  );
});

describe('DiscoverAiReviewStatusView progressbar ARIA and high-contrast segments', () => {
  const baseCoverage: DiscoverAiCoverageSummary = {
    totalEligibleGroups: 10,
    reviewedCount: 4,
    pendingCount: 2,
    runningCount: 1,
    failedCount: 2,
    excludedOrCancelledCount: 1,
    isComplete: false,
    isPartial: true,
    scopeMode: 'all-eligible',
  };

  const baseScope: DiscoverAiReviewScopeSelection = {
    scopeMode: 'all-eligible',
    fullRunGroupCount: 10,
    nonRejectedGroupCount: 10,
    readyForAiPoolCount: 3,
    eligibleGroupsForReview: [],
    excludedBySessionRejectionCount: 0,
    alreadyCoveredExcludedCount: 0,
    cappedByCountLimitCount: 0,
    outsideSelectedSubsetCount: 0,
    visibleFilteredGroupCount: 10,
  };

  const baseHumanCounts = {
    awaitingHumanReview: 4,
    decidedTargets: 0,
    stagedTargets: 0,
    pendingCommitTargets: 0,
    committedTargets: 0,
  };

  it.each<UiLocale>(['en', 'tr'])(
    'exposes role="progressbar", localized ARIA attributes, high-contrast colors, and 2px #FFFFFF gaps in %s locale',
    (locale) => {
      const t = (key: UiMessageKey) => translate(locale, key);
      const html = renderToStaticMarkup(
        React.createElement(DiscoverAiReviewStatusView, {
          coverageSummary: baseCoverage,
          resolvedScope: baseScope,
          ledgerSummary: null,
          humanDecisionCounts: baseHumanCounts,
          planIsStale: false,
          reviewedPct: 40,
          pendingPct: 30,
          failedPct: 20,
          excludedPct: 10,
          locale,
          t,
        }),
      );

      const expectedLabel =
        locale === 'tr' ? 'Yapay zekâ inceleme kapsamı' : 'AI review coverage';
      const expectedValueText = [
        t('closure26.ai.reviewed').replace('{count}', '4'),
        t('closure26.ai.pending').replace('{count}', '3'),
        t('closure26.ai.failed').replace('{count}', '2'),
        t('closure26.ai.excluded').replace('{count}', '1'),
        t('closure26.ai.scopeTotal').replace('{count}', '10'),
      ].join(', ');

      expect(html).toContain('role="progressbar"');
      expect(html).toContain(`aria-label="${expectedLabel}"`);
      expect(html).toContain('aria-valuemin="0"');
      expect(html).toContain('aria-valuemax="10"');
      expect(html).toContain('aria-valuenow="4"');
      expect(html).toContain(`aria-valuetext="${expectedValueText}"`);

      // High-contrast track border and segment colors
      expect(html).toContain('border:1px solid #54675D');
      expect(html).toContain('background-color:#e2e8dc');
      expect(html).toContain('background-color:var(--d-primary)');
      expect(html).toContain('background-color:#54675D');
      expect(html).toContain('background-color:var(--d-warning)');
      expect(html).toContain('background-color:#475569');
      expect(html).not.toContain('#cbd5cb');
      expect(html).not.toContain('#94a3b8');

      // 4 visible segments => exactly 3 white 2px separators
      const separatorMatches = html.match(/data-segment-separator="true"/g) ?? [];
      expect(separatorMatches).toHaveLength(3);
      expect(html).toContain('width:2px;flex-shrink:0;background-color:#FFFFFF');
    },
  );

  it('omits separators when only one coverage segment is visible', () => {
    const t = (key: UiMessageKey) => translate('en', key);
    const html = renderToStaticMarkup(
      React.createElement(DiscoverAiReviewStatusView, {
        coverageSummary: {
          ...baseCoverage,
          reviewedCount: 10,
          pendingCount: 0,
          runningCount: 0,
          failedCount: 0,
          excludedOrCancelledCount: 0,
          isComplete: true,
          isPartial: false,
        },
        resolvedScope: baseScope,
        ledgerSummary: null,
        humanDecisionCounts: baseHumanCounts,
        planIsStale: false,
        reviewedPct: 100,
        pendingPct: 0,
        failedPct: 0,
        excludedPct: 0,
        locale: 'en',
        t,
      }),
    );

    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="10"');
    expect(html).toContain('aria-hidden="true" data-segment-kind="reviewed"');
    expect(html).not.toContain('data-segment-separator="true"');
  });

  it.each<UiLocale>(['en', 'tr'])(
    'handles zero totalEligibleGroups safely with valid ARIA bounds, empty track, and localized labels in %s locale',
    (locale) => {
      const t = (key: UiMessageKey) => translate(locale, key);
      const html = renderToStaticMarkup(
        React.createElement(DiscoverAiReviewStatusView, {
          coverageSummary: {
            ...baseCoverage,
            totalEligibleGroups: 0,
            reviewedCount: 0,
            pendingCount: 0,
            runningCount: 0,
            failedCount: 0,
            excludedOrCancelledCount: 0,
            isComplete: false,
            isPartial: false,
          },
          resolvedScope: {
            ...baseScope,
            fullRunGroupCount: 0,
            nonRejectedGroupCount: 0,
            readyForAiPoolCount: 0,
            visibleFilteredGroupCount: 0,
          },
          ledgerSummary: null,
          humanDecisionCounts: {
            ...baseHumanCounts,
            awaitingHumanReview: 0,
          },
          planIsStale: false,
          // Even if a caller passes stale non-zero or NaN pct props, zero total renders an empty track
          reviewedPct: 25,
          pendingPct: Number.NaN,
          failedPct: 0,
          excludedPct: 0,
          locale,
          t,
        }),
      );

      const expectedLabel =
        locale === 'tr' ? 'Yapay zekâ inceleme kapsamı' : 'AI review coverage';
      const expectedValueText = [
        t('closure26.ai.reviewed').replace('{count}', '0'),
        t('closure26.ai.pending').replace('{count}', '0'),
        t('closure26.ai.failed').replace('{count}', '0'),
        t('closure26.ai.excluded').replace('{count}', '0'),
        t('closure26.ai.scopeTotal').replace('{count}', '0'),
      ].join(', ');

      expect(html).toContain('role="progressbar"');
      expect(html).toContain(`aria-label="${expectedLabel}"`);
      expect(html).toContain('aria-valuemin="0"');
      expect(html).toContain('aria-valuemax="1"');
      expect(html).toContain('aria-valuenow="0"');
      expect(html).toContain(`aria-valuetext="${expectedValueText}"`);
      expect(html).not.toContain('data-segment-kind=');
      expect(html).not.toContain('data-segment-separator="true"');
    },
  );

  it('clamps aria-valuenow within [0, totalEligibleGroups] when reviewedCount exceeds denominator', () => {
    const t = (key: UiMessageKey) => translate('en', key);
    const html = renderToStaticMarkup(
      React.createElement(DiscoverAiReviewStatusView, {
        coverageSummary: {
          ...baseCoverage,
          totalEligibleGroups: 6,
          reviewedCount: 9,
          pendingCount: 0,
          runningCount: 0,
          failedCount: 0,
          excludedOrCancelledCount: 0,
        },
        resolvedScope: baseScope,
        ledgerSummary: null,
        humanDecisionCounts: baseHumanCounts,
        planIsStale: false,
        reviewedPct: 150,
        pendingPct: 0,
        failedPct: 0,
        excludedPct: 0,
        locale: 'en',
        t,
      }),
    );

    expect(html).toContain('aria-valuemin="0"');
    expect(html).toContain('aria-valuemax="6"');
    expect(html).toContain('aria-valuenow="6"');
    expect(html).toContain('width:100%');
  });
});

describe('globals.css non-text contrast and border pattern verification', () => {
  it('defines distinct solid, dashed, and dotted high-contrast borders meeting WCAG thresholds', () => {
    const cssPath = path.resolve(process.cwd(), 'src/app/globals.css');
    const css = fs.readFileSync(cssPath, 'utf8');

    expect(css).toContain('border: 1px solid var(--indigo);');
    expect(css).toContain('border: 1px dashed var(--d-primary);');
    expect(css).toContain('border: 1px dotted var(--d-warning);');
    expect(css).toContain('border-bottom-width: 2px;');

    // Occurrence border contrast >= 5.3:1 against #fcfdf9, #FFFFFF, and respective soft fills
    expect(contrastRatio('#284b7a', '#fcfdf9')).toBeGreaterThanOrEqual(5.3);
    expect(contrastRatio('#284b7a', '#FFFFFF')).toBeGreaterThanOrEqual(5.3);
    expect(contrastRatio('#284b7a', '#eaf0f8')).toBeGreaterThanOrEqual(5.3);

    expect(contrastRatio('#22634C', '#fcfdf9')).toBeGreaterThanOrEqual(5.3);
    expect(contrastRatio('#22634C', '#FFFFFF')).toBeGreaterThanOrEqual(5.3);
    expect(contrastRatio('#22634C', '#E4EFE7')).toBeGreaterThanOrEqual(5.3);

    expect(contrastRatio('#8A5A20', '#fcfdf9')).toBeGreaterThanOrEqual(5.3);
    expect(contrastRatio('#8A5A20', '#FFFFFF')).toBeGreaterThanOrEqual(5.3);
    expect(contrastRatio('#8A5A20', '#FCF2DF')).toBeGreaterThanOrEqual(5.3);

    // Coverage bar segments and track border >= 4.7:1 against #FFFFFF and #e2e8dc
    for (const color of ['#22634C', '#54675D', '#8A5A20', '#475569']) {
      expect(contrastRatio(color, '#FFFFFF')).toBeGreaterThanOrEqual(4.7);
      expect(contrastRatio(color, '#e2e8dc')).toBeGreaterThanOrEqual(4.7);
    }
  });
});
