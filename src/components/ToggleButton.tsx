'use client';

import type { ButtonHTMLAttributes } from 'react';

export interface ToggleButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'aria-pressed'> {
  readonly pressed: boolean;
  readonly activeClassName?: string;
}

export function ToggleButton({
  pressed,
  activeClassName = 'btn-primary',
  className,
  ...rest
}: ToggleButtonProps) {
  const mergedClassName = [className, pressed ? activeClassName : '']
    .filter((token): token is string => Boolean(token && token.trim()))
    .join(' ');

  return (
    <button
      type="button"
      {...rest}
      className={mergedClassName || undefined}
      aria-pressed={pressed}
    />
  );
}
