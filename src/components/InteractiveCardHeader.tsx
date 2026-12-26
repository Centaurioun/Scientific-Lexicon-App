'use client';

import type React from 'react';

export interface InteractiveCardHeaderProps
  extends Omit<React.ComponentPropsWithoutRef<'button'>, 'type' | 'onClick' | 'aria-pressed' | 'onSelect'> {
  readonly selected: boolean;
  readonly onSelect?: () => void;
  readonly 'data-testid'?: string;
  readonly children?: React.ReactNode;
}

export function InteractiveCardHeader({
  selected,
  onSelect,
  className,
  style,
  children,
  ...rest
}: InteractiveCardHeaderProps) {
  if (!onSelect) {
    const divClassName = className || undefined;
    return (
      <div
        className={divClassName}
        style={style}
        data-testid={rest['data-testid']}
      >
        {children}
      </div>
    );
  }

  const mergedClassName = ['interactive-card-header-btn', className]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      {...rest}
      type="button"
      aria-pressed={selected}
      className={mergedClassName}
      style={style}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}
