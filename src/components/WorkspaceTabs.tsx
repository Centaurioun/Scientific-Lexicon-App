'use client';

import {
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';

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

export function resolveNextTabIndex<T extends string>(
  tabs: ReadonlyArray<WorkspaceTabItem<T>>,
  currentIndex: number,
  key: string,
): number | null {
  const count = tabs.length;
  if (count === 0) return null;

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

export interface WorkspaceTabListProps<T extends string> {
  readonly idPrefix: string;
  readonly tabIdPrefix?: string;
  readonly panelIdPrefix?: string;
  readonly sharedPanel?: boolean;
  readonly sharedPanelId?: string;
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
  ariaLabel,
  tabs,
  activeValue,
  onChange,
  className,
  style,
  testId,
}: WorkspaceTabListProps<T>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const resolvedSharedPanelId =
    sharedPanel || sharedPanelId
      ? getWorkspaceSharedPanelId(idPrefix, sharedPanelId)
      : null;

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const nextIndex = resolveNextTabIndex(tabs, index, event.key);
    if (nextIndex === null) return;
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    event.preventDefault();
    onChange(nextTab.value);
    tabRefs.current[nextIndex]?.focus();
  };

  const mergedClassName = className ? `tabs ${className}` : 'tabs';

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={mergedClassName}
      style={style}
      data-testid={testId}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.value === activeValue;
        const tabId = getWorkspaceTabId(idPrefix, tab.value, tabIdPrefix);
        const controlsId =
          resolvedSharedPanelId ??
          getWorkspacePanelId(idPrefix, tab.value, panelIdPrefix);

        return (
          <button
            key={tab.value}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={tabId}
            data-testid={tab.testId}
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={isActive}
            aria-controls={controlsId}
            tabIndex={isActive ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => onChange(tab.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            {tab.label}
          </button>
        );
      })}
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
