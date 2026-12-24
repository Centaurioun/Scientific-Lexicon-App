import { describe, expect, it, vi } from 'vitest';
import {
  buildTabId,
  buildTabPanelId,
  resolveRovingTabIndex,
} from '@/components/useRovingTablist';

describe('useRovingTablist helpers', () => {
  it('resolves ArrowRight with wrap-around from last to first tab', () => {
    expect(resolveRovingTabIndex('ArrowRight', 0, 4)).toBe(1);
    expect(resolveRovingTabIndex('ArrowRight', 2, 4)).toBe(3);
    expect(resolveRovingTabIndex('ArrowRight', 3, 4)).toBe(0);
  });

  it('resolves ArrowLeft with wrap-around from first to last tab', () => {
    expect(resolveRovingTabIndex('ArrowLeft', 0, 4)).toBe(3);
    expect(resolveRovingTabIndex('ArrowLeft', 2, 4)).toBe(1);
  });

  it('resolves Home and End to first and last indices', () => {
    expect(resolveRovingTabIndex('Home', 2, 5)).toBe(0);
    expect(resolveRovingTabIndex('End', 0, 5)).toBe(4);
  });

  it('ignores non-navigation keys and invalid bounds', () => {
    expect(resolveRovingTabIndex('Tab', 0, 4)).toBeNull();
    expect(resolveRovingTabIndex('Enter', 1, 4)).toBeNull();
    expect(resolveRovingTabIndex('ArrowRight', 0, 0)).toBeNull();
    expect(resolveRovingTabIndex('ArrowRight', -1, 3)).toBeNull();
  });

  it('builds consistent tab and panel IDs for per-tab and shared-panel modes', () => {
    expect(buildTabId('qa-result', 'findings')).toBe('qa-result-tab-findings');
    expect(buildTabPanelId('qa-result', 'findings')).toBe('qa-result-panel-findings');
    expect(buildTabPanelId('discover-filter', 'ambiguous', 'discover-filter-panel')).toBe(
      'discover-filter-panel',
    );
  });

  it('supports mocked React keyboard handler contract', () => {
    const preventDefault = vi.fn();
    const tabs = ['a', 'b', 'c'] as const;
    const nextIdx = resolveRovingTabIndex('ArrowLeft', 0, tabs.length);
    if (nextIdx !== null) {
      preventDefault();
    }
    expect(nextIdx).toBe(2);
    expect(preventDefault).toHaveBeenCalledTimes(1);
  });
});
