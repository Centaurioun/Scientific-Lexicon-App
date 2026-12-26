'use client';

import {
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

export type WorkspaceTabActivationMode = 'automatic' | 'manual';

export interface WorkspaceTabItem<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly testId?: string;
  readonly disabled?: boolean;
}

export function getWorkspaceTabId(
  idPrefix: string,
  value: string,
  tabIdPrefix?: string,
): string {
  return `${tabIdPrefix ?? `${idPrefix}-tab`}-${value}`;
}

export function getWorkspacePanelId(
  idPrefix: string,
  value: string,
  panelIdPrefix?: string,
): string {
  return `${panelIdPrefix ?? `${idPrefix}-panel`}-${value}`;
}

export function getWorkspaceSharedPanelId(
  idPrefix: string,
  sharedPanelId?: string,
): string {
  return sharedPanelId ?? `${idPrefix}-panel`;
}

export function resolveFocusableTabValue<T extends string>(
  tabs: ReadonlyArray<WorkspaceTabItem<T>>,
  activeValue: T,
): T | null {
  const activeTab = tabs.find((tab) => tab.value === activeValue && !tab.disabled);
  if (activeTab) {
    return activeTab.value;
  }
  const firstEnabled = tabs.find((tab) => !tab.disabled);
  return firstEnabled ? firstEnabled.value : null;
}

export function resolveNextTabIndex<T extends string>(
  tabs: ReadonlyArray<WorkspaceTabItem<T>>,
  currentIndex: number,
  key: string,
): number | null {
  const count = tabs.length;
  if (count === 0 || currentIndex < 0 || currentIndex >= count) return null;

  const findEnabledFrom = (start: number, step: 1 | -1): number | null => {
    for (let offset = 0; offset < count; offset += 1) {
      const candidate = (start + offset * step + count) % count;
      if (!tabs[candidate]?.disabled) {
        return candidate;
      }
    }
    return null;
  };

  if (key === 'ArrowRight') {
    return findEnabledFrom((currentIndex + 1) % count, 1);
  }
  if (key === 'ArrowLeft') {
    return findEnabledFrom((currentIndex - 1 + count) % count, -1);
  }
  if (key === 'Home') {
    return findEnabledFrom(0, 1);
  }
  if (key === 'End') {
    return findEnabledFrom(count - 1, -1);
  }
  return null;
}

export interface UseWorkspaceTablistOptions<T extends string> {
  readonly idPrefix: string;
  readonly tabIdPrefix?: string;
  readonly panelIdPrefix?: string;
  readonly sharedPanel?: boolean;
  readonly sharedPanelId?: string;
  readonly tabs: ReadonlyArray<WorkspaceTabItem<T>>;
  readonly activeValue: T;
  readonly onChange: (value: T) => void;
  readonly activationMode?: WorkspaceTabActivationMode;
}

export interface WorkspaceTabListElementProps {
  readonly role: 'tablist';
  readonly 'aria-label': string;
  readonly 'aria-orientation': 'horizontal';
}

export interface WorkspaceTabButtonProps {
  readonly ref: (el: HTMLButtonElement | null) => void;
  readonly id: string;
  readonly type: 'button';
  readonly role: 'tab';
  readonly 'aria-selected': boolean;
  readonly 'aria-controls': string;
  readonly tabIndex: 0 | -1;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
}

export interface WorkspaceTabPanelAriaProps {
  readonly role: 'tabpanel';
  readonly id: string;
  readonly 'aria-labelledby': string;
}

export function useWorkspaceTablist<T extends string>({
  idPrefix,
  tabIdPrefix,
  panelIdPrefix,
  sharedPanel = false,
  sharedPanelId,
  tabs,
  activeValue,
  onChange,
  activationMode = 'automatic',
}: UseWorkspaceTablistOptions<T>) {
  const tabRefs = useRef<Partial<Record<T, HTMLButtonElement | null>>>({});
  const resolvedSharedPanelId =
    sharedPanel || sharedPanelId
      ? getWorkspaceSharedPanelId(idPrefix, sharedPanelId)
      : null;
  const focusableValue = resolveFocusableTabValue(tabs, activeValue);

  const handleKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    tab: WorkspaceTabItem<T>,
    index: number,
  ) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    if (
      activationMode === 'manual' &&
      (event.key === 'Enter' || event.key === ' ')
    ) {
      event.preventDefault();
      if (!tab.disabled && tab.value !== activeValue) {
        onChange(tab.value);
      }
      return;
    }

    const nextIndex = resolveNextTabIndex(tabs, index, event.key);
    if (nextIndex === null) return;
    const nextTab = tabs[nextIndex];
    if (!nextTab || nextTab.disabled) return;
    event.preventDefault();
    tabRefs.current[nextTab.value]?.focus();
    if (activationMode === 'automatic' && nextTab.value !== activeValue) {
      onChange(nextTab.value);
    }
  };

  const getTabListProps = (ariaLabel: string): WorkspaceTabListElementProps => ({
    role: 'tablist',
    'aria-label': ariaLabel,
    'aria-orientation': 'horizontal',
  });

  const getTabProps = (
    tab: WorkspaceTabItem<T>,
    index: number,
  ): WorkspaceTabButtonProps => {
    const isActive = tab.value === activeValue;
    const tabId = getWorkspaceTabId(idPrefix, tab.value, tabIdPrefix);
    const controlsId =
      resolvedSharedPanelId ??
      getWorkspacePanelId(idPrefix, tab.value, panelIdPrefix);

    return {
      ref: (el: HTMLButtonElement | null) => {
        tabRefs.current[tab.value] = el;
      },
      id: tabId,
      type: 'button',
      role: 'tab',
      'aria-selected': isActive,
      'aria-controls': controlsId,
      tabIndex: !tab.disabled && tab.value === focusableValue ? 0 : -1,
      disabled: tab.disabled,
      onClick: () => {
        if (tab.disabled || tab.value === activeValue) return;
        onChange(tab.value);
      },
      onKeyDown: (event) => handleKeyDown(event, tab, index),
    };
  };

  const getTabPanelProps = (
    value?: T,
    panelId?: string,
  ): WorkspaceTabPanelAriaProps => {
    const isShared = value === undefined || Boolean(resolvedSharedPanelId);
    const resolvedPanelId = isShared
      ? getWorkspaceSharedPanelId(idPrefix, panelId ?? sharedPanelId)
      : panelId ?? getWorkspacePanelId(idPrefix, value as T, panelIdPrefix);
    const labelledByValue = isShared ? activeValue : (value as T);
    return {
      role: 'tabpanel',
      id: resolvedPanelId,
      'aria-labelledby': getWorkspaceTabId(idPrefix, labelledByValue, tabIdPrefix),
    };
  };

  return {
    getTabListProps,
    getTabProps,
    getTabPanelProps,
  };
}

export interface WorkspaceTabListProps<T extends string> {
  readonly idPrefix: string;
  readonly tabIdPrefix?: string;
  readonly panelIdPrefix?: string;
  readonly sharedPanel?: boolean;
  readonly sharedPanelId?: string;
  readonly activationMode?: WorkspaceTabActivationMode;
  readonly ariaLabel: string;
  readonly tabs: ReadonlyArray<WorkspaceTabItem<T>>;
  readonly activeValue: T;
  readonly onChange: (value: T) => void;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
}

export function WorkspaceTabList<T extends string>({
  idPrefix,
  tabIdPrefix,
  panelIdPrefix,
  sharedPanel = false,
  sharedPanelId,
  activationMode = 'automatic',
  ariaLabel,
  tabs,
  activeValue,
  onChange,
  className,
  style,
  testId,
}: WorkspaceTabListProps<T>) {
  const { getTabListProps, getTabProps } = useWorkspaceTablist({
    idPrefix,
    tabIdPrefix,
    panelIdPrefix,
    sharedPanel,
    sharedPanelId,
    tabs,
    activeValue,
    onChange,
    activationMode,
  });

  const mergedClassName = className ? `tabs ${className}` : 'tabs';

  return (
    <div
      {...getTabListProps(ariaLabel)}
      className={mergedClassName}
      style={style}
      data-testid={testId}
    >
      {tabs.map((tab, index) => (
        <button
          key={tab.value}
          {...getTabProps(tab, index)}
          data-testid={tab.testId}
          className="tab-btn"
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export interface WorkspaceTabPanelProps<T extends string> {
  readonly idPrefix: string;
  readonly tabIdPrefix?: string;
  readonly panelIdPrefix?: string;
  readonly value?: T;
  readonly activeValue: T;
  readonly keepMounted?: boolean;
  readonly panelId?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly testId?: string;
  readonly children: ReactNode;
}

export function WorkspaceTabPanel<T extends string>({
  idPrefix,
  tabIdPrefix,
  panelIdPrefix,
  value,
  activeValue,
  keepMounted = false,
  panelId,
  className,
  style,
  testId,
  children,
}: WorkspaceTabPanelProps<T>) {
  const isSharedPanel = value === undefined;
  const isActive = isSharedPanel ? true : value === activeValue;

  if (!keepMounted && !isActive) {
    return null;
  }

  const resolvedPanelId = isSharedPanel
    ? getWorkspaceSharedPanelId(idPrefix, panelId)
    : panelId ?? getWorkspacePanelId(idPrefix, value, panelIdPrefix);
  const labelledById = getWorkspaceTabId(
    idPrefix,
    isSharedPanel ? activeValue : value,
    tabIdPrefix,
  );
  const resolvedStyle: CSSProperties | undefined =
    keepMounted && !isActive
      ? { ...style, display: 'none' }
      : style;

  return (
    <div
      role="tabpanel"
      id={resolvedPanelId}
      aria-labelledby={labelledById}
      hidden={keepMounted ? !isActive : undefined}
      inert={keepMounted ? !isActive : undefined}
      className={className}
      style={resolvedStyle}
      data-testid={testId}
    >
      {children}
    </div>
  );
}
