import type { CSSProperties, ReactNode, TableHTMLAttributes, ThHTMLAttributes } from 'react';

export interface DataTableProps extends Omit<TableHTMLAttributes<HTMLTableElement>, 'children'> {
  /** Required descriptive table caption (WCAG 2.2 SC 1.3.1). */
  readonly caption: string;
  /** Render the caption visibly instead of visually hidden (.sr-only). Defaults to false. */
  readonly captionVisible?: boolean;
  /** Optional additional class name(s) for the <caption> element. */
  readonly captionClassName?: string;
  /** Wrap the <table> in a scrollable `.table-wrap` container. Defaults to false. */
  readonly wrapped?: boolean;
  /** Optional additional class name(s) appended to `.table-wrap` when `wrapped` is true. */
  readonly wrapperClassName?: string;
  /** Optional inline styles applied to `.table-wrap` when `wrapped` is true. */
  readonly wrapperStyle?: CSSProperties;
  /** Optional test identifier forwarded to the native <table> element. */
  readonly 'data-testid'?: string;
  readonly children?: ReactNode;
}

export interface DataTableHeaderCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  /**
   * Explicit header scope (WCAG 2.2 SC 1.3.1).
   * Defaults to `'col'` unless `headers` is provided for complex multi-level header associations (WCAG H43).
   */
  readonly scope?: 'col' | 'row' | 'colgroup' | 'rowgroup';
}

export function DataTable({
  caption,
  captionVisible = false,
  captionClassName,
  className = 'data-table',
  wrapped = false,
  wrapperClassName,
  wrapperStyle,
  children,
  ...tableProps
}: DataTableProps) {
  const resolvedCaptionClass = captionVisible
    ? captionClassName || undefined
    : captionClassName
      ? `sr-only ${captionClassName}`
      : 'sr-only';

  const table = (
    <table className={className || undefined} {...tableProps}>
      <caption className={resolvedCaptionClass}>{caption}</caption>
      {children}
    </table>
  );

  if (!wrapped) {
    return table;
  }

  return (
    <div
      className={wrapperClassName ? `table-wrap ${wrapperClassName}` : 'table-wrap'}
      style={wrapperStyle}
    >
      {table}
    </div>
  );
}

export function DataTableHeaderCell({
  scope,
  headers,
  children,
  ...props
}: DataTableHeaderCellProps) {
  const hasExplicitHeaders = typeof headers === 'string' && headers.trim().length > 0;
  const resolvedScope = scope ?? (hasExplicitHeaders ? undefined : 'col');

  return (
    <th scope={resolvedScope} headers={headers} {...props}>
      {children}
    </th>
  );
}
