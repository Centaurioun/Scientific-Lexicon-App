'use client';

import type { ButtonHTMLAttributes } from 'react';

export interface DisclosureButtonProps
  extends Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'type' | 'aria-expanded' | 'aria-controls'
  > {
  readonly expanded: boolean;
  readonly controlsId?: string;
}

export function DisclosureButton({
  expanded,
  controlsId,
  ...rest
}: DisclosureButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      aria-expanded={expanded}
      aria-controls={expanded && controlsId ? controlsId : undefined}
    />
  );
}
