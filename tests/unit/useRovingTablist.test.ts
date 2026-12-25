import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildTabId,
  buildTabPanelId,
  createRovingTablistProps,
  resolveFocusableTab,
  resolveNextTabIndex,
  resolveRovingTabIndex,
} from '@/components/useRovingTablist';

function createMockKeyEvent(
  key: string,
  modifiers: Partial<Pick<KeyboardEvent<HTMLButtonElement>, 'altKey' | 'ctrlKey' | 'metaKey'>> = {},
) {
  const preventDefault = vi.fn();
  const event = {
    key,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    preventDefault,
    ...modifiers,
  } as unknown as KeyboardEvent<HTMLButtonElement>;
  return { event, preventDefault };
}

describe('useRovingTablist keyboard contract', () => {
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

  it('skips disabled tabs across ArrowRight, ArrowLeft, Home, and End (shared #36 contract)', () => {
    const tabs = [
      { value: 'a', disabled: true },
      { value: 'b' },
      { value: 'c', disabled: true },
      { value: 'd' },
      { value: 'e', disabled: true },
    ] as const;

    expect(resolveNextTabIndex(tabs, 1, 'ArrowRight')).toBe(3);
    expect(resolveNextTabIndex(tabs, 3, 'ArrowRight')).toBe(1);
    expect(resolveNextTabIndex(tabs, 1, 'ArrowLeft')).toBe(3);
    expect(resolveNextTabIndex(tabs, 3, 'ArrowLeft')).toBe(1);
    expect(resolveNextTabIndex(tabs, 3, 'Home')).toBe(1);
    expect(resolveNextTabIndex(tabs, 1, 'End')).toBe(3);
  });

  it('returns null when all tabs are disabled or bounds are invalid', () => {
    const allDisabled = [
      { value: 'a', disabled: true },
      { value: 'b', disabled: true },
    ] as const;

    expect(resolveNextTabIndex(allDisabled, 0, 'ArrowRight')).toBeNull();
    expect(resolveNextTabIndex(allDisabled, 0, 'Home')).toBeNull();
    expect(resolveRovingTabIndex('Tab', 0, 4)).toBeNull();
    expect(resolveRovingTabIndex('Enter', 1, 4)).toBeNull();
    expect(resolveRovingTabIndex('ArrowRight', 0, 0)).toBeNull();
    expect(resolveRovingTabIndex('ArrowRight', -1, 3)).toBeNull();
  });

  it('resolves fallback focusable tab when active tab is disabled or removed', () => {
    const tabs = ['a', 'b', 'c'] as const;
    expect(resolveFocusableTab(tabs, 'b')).toBe('b');
    expect(resolveFocusableTab(tabs, 'b', (id) => id === 'b')).toBe('a');
    expect(resolveFocusableTab(tabs, 'a', (id) => id === 'a')).toBe('b');
    expect(resolveFocusableTab(['b', 'c'], 'a')).toBe('b');
    expect(resolveFocusableTab(tabs, 'a', () => true)).toBeNull();
  });

  it('builds consistent tab and panel IDs for per-tab, custom prefix, and shared-panel modes', () => {
    expect(buildTabId('qa-result', 'findings')).toBe('qa-result-tab-findings');
    expect(buildTabPanelId('qa-result', 'findings')).toBe('qa-result-panel-findings');
    expect(buildTabId('data', 'import', 'data-task')).toBe('data-task-import');
    expect(buildTabPanelId('data', 'import', undefined, 'data-panel')).toBe('data-panel-import');
    expect(buildTabPanelId('discover-filter', 'ambiguous', 'discover-filter-panel')).toBe(
      'discover-filter-panel',
    );
  });
});

describe('createRovingTablistProps disabled and dynamic tab behavior', () => {
  it('sets disabled, roving tabIndex, and skips disabled tabs on keyboard navigation', () => {
    const onSelectTab = vi.fn();
    const focusC = vi.fn();
    const tabRefs = {
      current: {
        a: { focus: vi.fn() } as unknown as HTMLButtonElement,
        b: { focus: vi.fn() } as unknown as HTMLButtonElement,
        c: { focus: focusC } as unknown as HTMLButtonElement,
      },
    };

    const api = createRovingTablistProps({
      idPrefix: 'demo',
      tabs: ['a', 'b', 'c'] as const,
      activeTab: 'a',
      onSelectTab,
      disabledTabs: ['b'],
      tabRefs,
    });

    const propsA = api.getTabProps('a');
    const propsB = api.getTabProps('b');
    const propsC = api.getTabProps('c');

    expect(propsA.tabIndex).toBe(0);
    expect(propsA.disabled).toBeUndefined();
    expect(propsB.tabIndex).toBe(-1);
    expect(propsB.disabled).toBe(true);
    expect(propsC.tabIndex).toBe(-1);

    // Disabled tab click is ignored
    propsB.onClick();
    expect(onSelectTab).not.toHaveBeenCalled();

    // ArrowRight from 'a' skips disabled 'b' and focuses 'c'
    const { event, preventDefault } = createMockKeyEvent('ArrowRight');
    propsA.onKeyDown(event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onSelectTab).toHaveBeenCalledWith('c');
    expect(focusC).toHaveBeenCalledTimes(1);
  });

  it('ignores modified keystrokes so browser shortcuts are preserved', () => {
    const onSelectTab = vi.fn();
    const api = createRovingTablistProps({
      idPrefix: 'demo',
      tabs: ['a', 'b'] as const,
      activeTab: 'a',
      onSelectTab,
      tabRefs: { current: {} },
    });

    const { event, preventDefault } = createMockKeyEvent('ArrowRight', { altKey: true });
    api.getTabProps('a').onKeyDown(event);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(onSelectTab).not.toHaveBeenCalled();
  });

  it('handles dynamic tab removal, reordering, ref cleanup, and shared panel fallback', () => {
    const onSelectTab = vi.fn();
    const focusC = vi.fn();
    const tabRefs: { current: Partial<Record<string, HTMLButtonElement | null>> } = {
      current: {
        removed: { focus: vi.fn() } as unknown as HTMLButtonElement,
        c: { focus: focusC } as unknown as HTMLButtonElement,
      },
    };

    // Active tab 'removed' is no longer in the dynamic tab list ['c', 'b']
    const api = createRovingTablistProps({
      idPrefix: 'dyn',
      tabs: ['c', 'b'],
      activeTab: 'removed',
      onSelectTab,
      sharedPanelId: 'dyn-panel',
      tabRefs,
    });

    // Fallback roving tabstop lands on first enabled tab 'c'
    const propsC = api.getTabProps('c', 99); // stale caller index ignored in favor of dynamic indexOf
    const propsB = api.getTabProps('b', 0);
    expect(propsC.tabIndex).toBe(0);
    expect(propsB.tabIndex).toBe(-1);

    // Shared panel aria-labelledby falls back to the focusable tab 'c'
    expect(api.getTabPanelProps()).toEqual({
      role: 'tabpanel',
      id: 'dyn-panel',
      'aria-labelledby': 'dyn-tab-c',
    });

    // Unmounting 'removed' deletes its stale ref entry
    api.getTabProps('removed').ref(null);
    expect('removed' in tabRefs.current).toBe(false);

    // Pressing ArrowLeft from 'b' (dynamic index 1) moves to 'c' (dynamic index 0)
    const { event, preventDefault } = createMockKeyEvent('ArrowLeft');
    propsB.onKeyDown(event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onSelectTab).toHaveBeenCalledWith('c');
    expect(focusC).toHaveBeenCalledTimes(1);
  });

  it('does not redundantly call onSelectTab when only one enabled tab exists', () => {
    const onSelectTab = vi.fn();
    const focusA = vi.fn();
    const api = createRovingTablistProps({
      idPrefix: 'single',
      tabs: ['a', 'b'] as const,
      activeTab: 'a',
      onSelectTab,
      disabledTabs: ['b'],
      tabRefs: {
        current: { a: { focus: focusA } as unknown as HTMLButtonElement },
      },
    });

    const { event, preventDefault } = createMockKeyEvent('ArrowRight');
    api.getTabProps('a').onKeyDown(event);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onSelectTab).not.toHaveBeenCalled();
    expect(focusA).toHaveBeenCalledTimes(1);
  });
});
