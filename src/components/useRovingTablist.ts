'use client';

import { useRef, type KeyboardEvent, type RefCallback } from 'react';

export interface UseRovingTablistOptions<T extends string> {
  idPrefix: string;
  tabs: readonly T[];
  activeTab: T;
  onSelectTab: (tabId: T) => void;
  sharedPanelId?: string;
}

export interface TabListProps {
  role: 'tablist';
  'aria-label'?: string;
}

export interface TabProps {
  role: 'tab';
  id: string;
  'aria-selected': boolean;
  'aria-controls': string;
  tabIndex: 0 | -1;
  ref: RefCallback<HTMLButtonElement>;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

export interface TabPanelProps {
  role: 'tabpanel';
  id: string;
  'aria-labelledby': string;
}

export interface UseRovingTablistResult<T extends string> {
  getTabListProps: (ariaLabel?: string) => TabListProps;
  getTabProps: (tabId: T, index?: number) => TabProps;
  getTabPanelProps: (tabId?: T) => TabPanelProps;
}

/**
 * Pure keyboard index resolver for horizontal WAI-ARIA tablists with wrap-around.
 * Returns null for keys that are not handled by roving tablist navigation.
 */
export function resolveRovingTabIndex(
  key: string,
  currentIndex: number,
  tabCount: number,
): number | null {
  if (tabCount <= 0 || currentIndex < 0 || currentIndex >= tabCount) {
    return null;
  }
  if (key === 'ArrowRight') {
    return (currentIndex + 1) % tabCount;
  }
  if (key === 'ArrowLeft') {
    return (currentIndex - 1 + tabCount) % tabCount;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return tabCount - 1;
  }
  return null;
}

export function buildTabId(idPrefix: string, tabId: string): string {
  return `${idPrefix}-tab-${tabId}`;
}

export function buildTabPanelId(
  idPrefix: string,
  tabId: string,
  sharedPanelId?: string,
): string {
  return sharedPanelId ?? `${idPrefix}-panel-${tabId}`;
}

/**
 * WAI-ARIA roving tablist prop-getter hook.
 * Provides roving tabIndex, ArrowLeft/ArrowRight/Home/End wrap-around focus
 * management via React refs, and matching tab/tabpanel ARIA relationships.
 */
export function useRovingTablist<T extends string>({
  idPrefix,
  tabs,
  activeTab,
  onSelectTab,
  sharedPanelId,
}: UseRovingTablistOptions<T>): UseRovingTablistResult<T> {
  const tabRefs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});

  const getTabListProps = (ariaLabel?: string): TabListProps =>
    ariaLabel !== undefined
      ? { role: 'tablist', 'aria-label': ariaLabel }
      : { role: 'tablist' };

  const getTabProps = (tabId: T, index?: number): TabProps => {
    const resolvedIndex = index ?? tabs.indexOf(tabId);
    const isSelected = activeTab === tabId;

    return {
      role: 'tab',
      id: buildTabId(idPrefix, tabId),
      'aria-selected': isSelected,
      'aria-controls': buildTabPanelId(idPrefix, tabId, sharedPanelId),
      tabIndex: isSelected ? 0 : -1,
      ref: (node: HTMLButtonElement | null) => {
        tabRefs.current[tabId] = node;
      },
      onClick: () => onSelectTab(tabId),
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        const nextIndex = resolveRovingTabIndex(event.key, resolvedIndex, tabs.length);
        if (nextIndex === null) return;
        event.preventDefault();
        const nextTab = tabs[nextIndex];
        if (nextTab === undefined) return;
        onSelectTab(nextTab);
        tabRefs.current[nextTab]?.focus();
      },
    };
  };

  const getTabPanelProps = (tabId?: T): TabPanelProps => {
    const resolvedTabId = sharedPanelId ? activeTab : (tabId ?? activeTab);
    return {
      role: 'tabpanel',
      id: buildTabPanelId(idPrefix, resolvedTabId, sharedPanelId),
      'aria-labelledby': buildTabId(idPrefix, resolvedTabId),
    };
  };

  return {
    getTabListProps,
    getTabProps,
    getTabPanelProps,
  };
}
