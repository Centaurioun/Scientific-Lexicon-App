'use client';

import { useRef, type KeyboardEvent, type MutableRefObject, type RefCallback } from 'react';

export interface RovingTabDescriptor<T extends string = string> {
  readonly value: T;
  readonly disabled?: boolean;
}

export interface UseRovingTablistOptions<T extends string> {
  idPrefix: string;
  tabIdPrefix?: string;
  panelIdPrefix?: string;
  tabs: readonly T[];
  activeTab: T;
  onSelectTab: (tabId: T) => void;
  sharedPanelId?: string;
  disabledTabs?: ReadonlySet<T> | readonly T[];
  isTabDisabled?: (tabId: T) => boolean;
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
  disabled?: boolean;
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

function findEnabledIndex(
  count: number,
  start: number,
  step: 1 | -1,
  isDisabled?: (index: number) => boolean,
): number | null {
  for (let offset = 0; offset < count; offset += 1) {
    const candidate = (start + offset * step + count) % count;
    if (!isDisabled?.(candidate)) {
      return candidate;
    }
  }
  return null;
}

/**
 * Shared WAI-ARIA horizontal tablist keyboard resolver (aligned with PR #36 WorkspaceTabs).
 * Handles ArrowRight, ArrowLeft, Home, and End with wrap-around while skipping disabled tabs.
 */
export function resolveNextTabIndex<T extends string>(
  tabs: ReadonlyArray<RovingTabDescriptor<T>>,
  currentIndex: number,
  key: string,
): number | null {
  return resolveRovingTabIndex(
    key,
    currentIndex,
    tabs.length,
    (index) => Boolean(tabs[index]?.disabled),
  );
}

/**
 * Pure keyboard index resolver for horizontal WAI-ARIA tablists with wrap-around
 * and optional disabled-tab skipping. Returns null for unhandled keys or when no
 * enabled tabs exist.
 */
export function resolveRovingTabIndex(
  key: string,
  currentIndex: number,
  tabCount: number,
  isDisabled?: (index: number) => boolean,
): number | null {
  if (tabCount <= 0 || currentIndex < 0 || currentIndex >= tabCount) {
    return null;
  }
  if (key === 'ArrowRight') {
    return findEnabledIndex(tabCount, (currentIndex + 1) % tabCount, 1, isDisabled);
  }
  if (key === 'ArrowLeft') {
    return findEnabledIndex(tabCount, (currentIndex - 1 + tabCount) % tabCount, -1, isDisabled);
  }
  if (key === 'Home') {
    return findEnabledIndex(tabCount, 0, 1, isDisabled);
  }
  if (key === 'End') {
    return findEnabledIndex(tabCount, tabCount - 1, -1, isDisabled);
  }
  return null;
}

/**
 * Resolves which tab should hold tabIndex=0. Falls back to the first enabled tab
 * if activeTab is dynamically removed or disabled so the tablist stays reachable.
 */
export function resolveFocusableTab<T extends string>(
  tabs: readonly T[],
  activeTab: T,
  isTabDisabled: (tabId: T) => boolean = () => false,
): T | null {
  if (tabs.includes(activeTab) && !isTabDisabled(activeTab)) {
    return activeTab;
  }
  for (const tab of tabs) {
    if (!isTabDisabled(tab)) {
      return tab;
    }
  }
  return null;
}

export function buildTabId(
  idPrefix: string,
  tabId: string,
  tabIdPrefix?: string,
): string {
  return `${tabIdPrefix ?? `${idPrefix}-tab`}-${tabId}`;
}

export function buildTabPanelId(
  idPrefix: string,
  tabId: string,
  sharedPanelId?: string,
  panelIdPrefix?: string,
): string {
  return sharedPanelId ?? `${panelIdPrefix ?? `${idPrefix}-panel`}-${tabId}`;
}

export interface CreateRovingTablistPropsOptions<T extends string>
  extends UseRovingTablistOptions<T> {
  tabRefs: MutableRefObject<Partial<Record<T, HTMLButtonElement | null>>>;
}

/**
 * Pure prop-getter factory backing useRovingTablist.
 */
export function createRovingTablistProps<T extends string>({
  idPrefix,
  tabIdPrefix,
  panelIdPrefix,
  tabs,
  activeTab,
  onSelectTab,
  sharedPanelId,
  disabledTabs,
  isTabDisabled,
  tabRefs,
}: CreateRovingTablistPropsOptions<T>): UseRovingTablistResult<T> {
  const disabledSet: ReadonlySet<T> | null =
    disabledTabs === undefined
      ? null
      : disabledTabs instanceof Set
        ? disabledTabs
        : new Set(disabledTabs);

  const checkDisabled = (tabId: T): boolean =>
    Boolean(disabledSet?.has(tabId) || isTabDisabled?.(tabId));

  const tabDescriptors: ReadonlyArray<RovingTabDescriptor<T>> = tabs.map((value) => ({
    value,
    disabled: checkDisabled(value),
  }));

  const focusableTab = resolveFocusableTab(tabs, activeTab, checkDisabled);

  const getTabListProps = (ariaLabel?: string): TabListProps =>
    ariaLabel !== undefined
      ? { role: 'tablist', 'aria-label': ariaLabel }
      : { role: 'tablist' };

  const getTabProps = (tabId: T, index?: number): TabProps => {
    const isDisabled = checkDisabled(tabId);
    const isSelected = activeTab === tabId;
    const isFocusable = !isDisabled && tabId === focusableTab;

    return {
      role: 'tab',
      id: buildTabId(idPrefix, tabId, tabIdPrefix),
      'aria-selected': isSelected,
      'aria-controls': buildTabPanelId(idPrefix, tabId, sharedPanelId, panelIdPrefix),
      tabIndex: isFocusable ? 0 : -1,
      ...(isDisabled ? { disabled: true } : {}),
      ref: (node: HTMLButtonElement | null) => {
        if (node === null) {
          delete tabRefs.current[tabId];
        } else {
          tabRefs.current[tabId] = node;
        }
      },
      onClick: () => {
        if (isDisabled) return;
        onSelectTab(tabId);
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        if (isDisabled || event.altKey || event.ctrlKey || event.metaKey) return;
        const dynamicIndex = tabs.indexOf(tabId);
        const currentIndex = dynamicIndex !== -1 ? dynamicIndex : (index ?? -1);
        const nextIndex = resolveNextTabIndex(tabDescriptors, currentIndex, event.key);
        if (nextIndex === null) return;
        event.preventDefault();
        const nextTab = tabs[nextIndex];
        if (nextTab === undefined) return;
        if (nextTab !== activeTab) {
          onSelectTab(nextTab);
        }
        tabRefs.current[nextTab]?.focus();
      },
    };
  };

  const getTabPanelProps = (tabId?: T): TabPanelProps => {
    const activeFallback = tabs.includes(activeTab)
      ? activeTab
      : (focusableTab ?? activeTab);
    const resolvedTabId = sharedPanelId ? activeFallback : (tabId ?? activeFallback);
    return {
      role: 'tabpanel',
      id: buildTabPanelId(idPrefix, resolvedTabId, sharedPanelId, panelIdPrefix),
      'aria-labelledby': buildTabId(idPrefix, resolvedTabId, tabIdPrefix),
    };
  };

  return {
    getTabListProps,
    getTabProps,
    getTabPanelProps,
  };
}

/**
 * WAI-ARIA roving tablist prop-getter hook.
 * Provides roving tabIndex, ArrowLeft/ArrowRight/Home/End wrap-around focus
 * management via React refs, disabled/dynamic tab resilience, and matching
 * tab/tabpanel ARIA relationships.
 */
export function useRovingTablist<T extends string>(
  options: UseRovingTablistOptions<T>,
): UseRovingTablistResult<T> {
  const tabRefs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});
  return createRovingTablistProps({ ...options, tabRefs });
}
