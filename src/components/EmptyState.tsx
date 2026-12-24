import type { ReactNode } from 'react';

export type EmptyStateHeadingLevel = 'h2' | 'h3' | 'h4';

export interface EmptyStateProps {
  readonly title: string;
  readonly description?: string;
  readonly headingLevel?: EmptyStateHeadingLevel;
  readonly testId?: string;
  readonly className?: string;
  readonly children?: ReactNode;
}

export function EmptyState({
  title,
  description,
  headingLevel = 'h2',
  testId,
  className,
  children,
}: EmptyStateProps) {
  const Heading = headingLevel;
  const classes = className ? `empty-state ${className}` : 'empty-state';

  return (
    <div className={classes} data-testid={testId}>
      <Heading>{title}</Heading>
      {description ? <p>{description}</p> : null}
      {children}
    </div>
  );
}
