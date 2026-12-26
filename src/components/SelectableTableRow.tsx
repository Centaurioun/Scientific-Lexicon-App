'use client';

import type React from 'react';

const INTERACTIVE_TARGET_SELECTOR =
  'button, a, input, select, textarea, label, summary, details, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"], [role="tab"], [contenteditable="true"]';

export function isInteractiveTarget(
  target: EventTarget | null,
  currentTarget?: EventTarget | null,
): boolean {
  if (!target || typeof target !== 'object') {
    return false;
  }
  const maybeNode = target as {
    closest?: (selector: string) => unknown;
    parentElement?: { closest?: (selector: string) => unknown } | null;
  };
  const closestFn =
    typeof maybeNode.closest === 'function'
      ? (selector: string) => maybeNode.closest!(selector)
      : maybeNode.parentElement && typeof maybeNode.parentElement.closest === 'function'
        ? (selector: string) => maybeNode.parentElement!.closest!(selector)
        : null;
  if (!closestFn) {
    return false;
  }
  const match = closestFn(INTERACTIVE_TARGET_SELECTOR);
  return match !== null && match !== undefined && match !== currentTarget;
}

export interface SelectableTableRowProps
  extends Omit<React.ComponentPropsWithoutRef<'tr'>, 'onClick' | 'onSelect'> {
  readonly selected: boolean;
  readonly onSelect?: () => void;
  readonly 'data-testid'?: string;
  readonly children?: React.ReactNode;
}

export function SelectableTableRow({
  selected,
  onSelect,
  className,
  style,
  children,
  ...rest
}: SelectableTableRowProps) {
  const mergedClassName = [selected ? 'row-selected' : null, className]
    .filter(Boolean)
    .join(' ') || undefined;

  const mergedStyle: React.CSSProperties | undefined = onSelect
    ? { cursor: 'pointer', ...style }
    : style;

  const handleClick = onSelect
    ? (event: React.MouseEvent<HTMLTableRowElement>) => {
        if (isInteractiveTarget(event.target, event.currentTarget)) {
          return;
        }
        onSelect();
      }
    : undefined;

  return (
    <tr
      {...rest}
      className={mergedClassName}
      style={mergedStyle}
      onClick={handleClick}
    >
      {children}
    </tr>
  );
}

export interface SelectableTableRowButtonProps
  extends Omit<React.ComponentPropsWithoutRef<'button'>, 'type' | 'onClick' | 'aria-pressed'> {
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly 'data-testid'?: string;
  readonly children?: React.ReactNode;
}

export function SelectableTableRowButton({
  selected,
  onSelect,
  className = 'btn btn-sm btn-subtle',
  children,
  ...rest
}: SelectableTableRowButtonProps) {
  return (
    <button
      {...rest}
      type="button"
      aria-pressed={selected}
      className={className}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    >
      {children}
    </button>
  );
}
