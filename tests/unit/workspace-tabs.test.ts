import { describe, expect, it } from 'vitest';
import {
  getWorkspacePanelId,
  getWorkspaceSharedPanelId,
  getWorkspaceTabId,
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
  });

  it('skips disabled tabs during keyboard navigation', () => {
    const tabs: ReadonlyArray<WorkspaceTabItem<'a' | 'b' | 'c'>> = [
      { value: 'a', label: 'A' },
      { value: 'b', label: 'B', disabled: true },
      { value: 'c', label: 'C' },
    ];

    expect(resolveNextTabIndex(tabs, 0, 'ArrowRight')).toBe(2);
    expect(resolveNextTabIndex(tabs, 2, 'ArrowLeft')).toBe(0);
    expect(resolveNextTabIndex(tabs, 2, 'Home')).toBe(0);
    expect(resolveNextTabIndex(tabs, 0, 'End')).toBe(2);
  });
});
