import { describe, expect, it } from 'vitest';
import {
  getWorkspacePanelId,
  getWorkspaceSharedPanelId,
  getWorkspaceTabId,
  resolveFocusableTabValue,
  resolveNextTabIndex,
  type WorkspaceTabItem,
} from '@/components/WorkspaceTabs';

describe('WorkspaceTabs deterministic IDs and keyboard navigation helpers', () => {
  it('generates deterministic tab and panel IDs from idPrefix and optional custom prefixes', () => {
    expect(getWorkspaceTabId('library-view', 'concepts')).toBe('library-view-tab-concepts');
    expect(getWorkspacePanelId('library-view', 'concepts')).toBe('library-view-panel-concepts');
    expect(getWorkspaceSharedPanelId('discover-filter')).toBe('discover-filter-panel');
    expect(getWorkspaceSharedPanelId('discover-filter', 'custom-panel')).toBe('custom-panel');

    expect(getWorkspaceTabId('data', 'backup', 'data-task')).toBe('data-task-backup');
    expect(getWorkspacePanelId('data', 'backup', 'data-panel')).toBe('data-panel-backup');
  });

  it('cycles ArrowRight, ArrowLeft, Home, and End with wrap-around', () => {
    const tabs: ReadonlyArray<WorkspaceTabItem<'a' | 'b' | 'c'>> = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B' },
      { value: 'c', label: 'C' },
    ];

    expect(resolveNextTabIndex(tabs, 0, 'ArrowRight')).toBe(1);
    expect(resolveNextTabIndex(tabs, 2, 'ArrowRight')).toBe(0);
    expect(resolveNextTabIndex(tabs, 0, 'ArrowLeft')).toBe(2);
    expect(resolveNextTabIndex(tabs, 2, 'ArrowLeft')).toBe(1);
    expect(resolveNextTabIndex(tabs, 1, 'Home')).toBe(0);
    expect(resolveNextTabIndex(tabs, 1, 'End')).toBe(2);
    expect(resolveNextTabIndex(tabs, 1, 'Enter')).toBeNull();
    expect(resolveNextTabIndex(tabs, -1, 'ArrowRight')).toBeNull();
    expect(resolveNextTabIndex(tabs, 3, 'ArrowRight')).toBeNull();
    expect(resolveNextTabIndex([], 0, 'ArrowRight')).toBeNull();
  });

  it('skips disabled tabs during keyboard navigation including Home/End and degenerate cases', () => {
    const middleDisabled: ReadonlyArray<WorkspaceTabItem<'a' | 'b' | 'c'>> = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B', disabled: true },
      { value: 'c', label: 'C' },
    ];

    expect(resolveNextTabIndex(middleDisabled, 0, 'ArrowRight')).toBe(2);
    expect(resolveNextTabIndex(middleDisabled, 2, 'ArrowLeft')).toBe(0);
    expect(resolveNextTabIndex(middleDisabled, 2, 'Home')).toBe(0);
    expect(resolveNextTabIndex(middleDisabled, 0, 'End')).toBe(2);

    const edgesDisabled: ReadonlyArray<WorkspaceTabItem<'a' | 'b' | 'c' | 'd'>> = [
      { value: 'a', label: 'A', disabled: true },
      { value: 'b', label: 'B' },
      { value: 'c', label: 'C' },
      { value: 'd', label: 'D', disabled: true },
    ];
    expect(resolveNextTabIndex(edgesDisabled, 2, 'Home')).toBe(1);
    expect(resolveNextTabIndex(edgesDisabled, 1, 'End')).toBe(2);
    expect(resolveNextTabIndex(edgesDisabled, 2, 'ArrowRight')).toBe(1);
    expect(resolveNextTabIndex(edgesDisabled, 1, 'ArrowLeft')).toBe(2);

    const singleEnabled: ReadonlyArray<WorkspaceTabItem<'a' | 'b'>> = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B', disabled: true },
    ];
    expect(resolveNextTabIndex(singleEnabled, 0, 'ArrowRight')).toBe(0);
    expect(resolveNextTabIndex(singleEnabled, 0, 'ArrowLeft')).toBe(0);

    const allDisabled: ReadonlyArray<WorkspaceTabItem<'a' | 'b'>> = [
      { value: 'a', label: 'A', disabled: true },
      { value: 'b', label: 'B', disabled: true },
    ];
    expect(resolveNextTabIndex(allDisabled, 0, 'ArrowRight')).toBeNull();
    expect(resolveNextTabIndex(allDisabled, 0, 'Home')).toBeNull();
    expect(resolveNextTabIndex(allDisabled, 0, 'End')).toBeNull();
  });

  it('resolves roving tabIndex focusable fallback when active tab is disabled or absent', () => {
    const tabs: ReadonlyArray<WorkspaceTabItem<'a' | 'b' | 'c'>> = [
      { value: 'a', label: 'A', disabled: true },
      { value: 'b', label: 'B' },
      { value: 'c', label: 'C' },
    ];

    expect(resolveFocusableTabValue(tabs, 'c')).toBe('c');
    expect(resolveFocusableTabValue(tabs, 'a')).toBe('b');
    expect(resolveFocusableTabValue(tabs, 'missing' as 'a')).toBe('b');

    const allDisabled: ReadonlyArray<WorkspaceTabItem<'a' | 'b'>> = [
      { value: 'a', label: 'A', disabled: true },
      { value: 'b', label: 'B', disabled: true },
    ];
    expect(resolveFocusableTabValue(allDisabled, 'a')).toBeNull();
  });
});
