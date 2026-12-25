'use client';

import type { CSSProperties, ReactNode } from 'react';

export type StatusBannerVariant = 'error' | 'warning' | 'success' | 'info';
export type StatusBannerLive = 'auto' | 'polite' | 'assertive' | 'off';

export interface StatusBannerProps {
  readonly variant: StatusBannerVariant;
  readonly live?: StatusBannerLive;
  readonly compact?: boolean;
  readonly persistRegion?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
  readonly role?: 'note';
  readonly 'data-testid'?: string;
  /**
   * Optional interactive controls (buttons, checkboxes, inputs) rendered inside
   * the visual banner container but outside the `aria-atomic="true"` live region
   * so assistive technologies do not awkwardly re-announce or obscure controls.
   */
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}

const PERSISTENT_EMPTY_STYLE: CSSProperties = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  padding: 0,
  margin: '-1px',
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: 0,
};

function hasRenderableContent(children: ReactNode): boolean {
  if (children === null || children === undefined || typeof children === 'boolean') {
    return false;
  }
  if (typeof children === 'string') {
    return children.trim().length > 0;
  }
  if (Array.isArray(children)) {
    return children.some(hasRenderableContent);
  }
  return true;
}

function resolveLiveAttributes(
  variant: StatusBannerVariant,
  live: StatusBannerLive,
  staticRole?: 'note',
): { readonly role?: 'alert' | 'status' | 'note'; readonly 'aria-atomic'?: 'true' } {
  if (live === 'off') {
    return staticRole ? { role: staticRole } : {};
  }
  if (live === 'assertive' || (live === 'auto' && variant === 'error')) {
    return { role: 'alert', 'aria-atomic': 'true' };
  }
  return { role: 'status', 'aria-atomic': 'true' };
}

export function StatusBanner({
  variant,
  live = 'auto',
  compact = false,
  persistRegion = false,
  className,
  style,
  role,
  'data-testid': dataTestId,
  actions,
  children,
}: StatusBannerProps) {
  const hasContent = hasRenderableContent(children);
  const liveAttrs = resolveLiveAttributes(variant, live, role);

  if (!hasContent) {
    if (!persistRegion || live === 'off') {
      return null;
    }
    return (
      <div
        {...liveAttrs}
        style={PERSISTENT_EMPTY_STYLE}
        data-status-banner-empty="true"
      />
    );
  }

  const classes = ['banner', `banner-${variant}`, compact ? 'small' : null, className]
    .filter(Boolean)
    .join(' ');

  if (actions !== undefined && actions !== null && actions !== false) {
    return (
      <div className={classes} style={style} data-testid={dataTestId}>
        <div {...liveAttrs}>{children}</div>
        {actions}
      </div>
    );
  }

  return (
    <div {...liveAttrs} className={classes} style={style} data-testid={dataTestId}>
      {children}
    </div>
  );
}
