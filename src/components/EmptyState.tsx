import type { ReactNode } from 'react';

export type EmptyStateHeadingLevel = 'h2' | 'h3' | 'h4';

export interface EmptyStateProps {
  readonly title: string;
  readonly description?: ReactNode;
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
  return (
    <div
      className={className ? `empty-state ${className}` : 'empty-state'}
      data-testid={testId}
    >
      <Heading className="empty-state-heading">{title}</Heading>
      {description !== undefined && <p>{description}</p>}
      {children}
    </div>
  );
}
