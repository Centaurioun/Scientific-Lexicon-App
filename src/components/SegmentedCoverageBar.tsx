'use client';

import { Fragment } from 'react';

export type CoverageSegmentKind = 'reviewed' | 'pending' | 'failed' | 'excluded';

export interface CoverageBarSegment {
  readonly kind: CoverageSegmentKind;
  readonly count: number;
  readonly percentage: number;
  readonly label: string;
}

export interface SegmentedCoverageBarProps {
  readonly segments: readonly CoverageBarSegment[];
  readonly total: number;
  readonly reviewedCount: number;
  readonly ariaLabel: string;
  readonly ariaValueText: string;
}

export function coverageSegmentClassName(kind: CoverageSegmentKind): string {
  switch (kind) {
    case 'reviewed':
      return 'coverage-segment-reviewed';
    case 'pending':
      return 'coverage-segment-pending';
    case 'failed':
      return 'coverage-segment-failed';
    case 'excluded':
      return 'coverage-segment-excluded';
  }
}

export function SegmentedCoverageBar({
  segments,
  total,
  reviewedCount,
  ariaLabel,
  ariaValueText,
}: SegmentedCoverageBarProps) {
  const visibleSegments = segments.filter((segment) => segment.count > 0 || segment.percentage > 0);
  const clampedTotal = Math.max(0, total);
  const clampedValue = Math.min(clampedTotal, Math.max(0, reviewedCount));

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={clampedTotal}
      aria-valuenow={clampedValue}
      aria-valuetext={ariaValueText}
      className="coverage-bar-track"
      data-testid="segmented-coverage-progressbar"
    >
      {visibleSegments.map((segment, index) => {
        const clampedPct = Math.max(0, Math.min(100, segment.percentage));
        return (
          <Fragment key={segment.kind}>
            {index > 0 && <span className="coverage-bar-gap" aria-hidden="true" />}
            <span
              className={`coverage-bar-segment ${coverageSegmentClassName(segment.kind)}`}
              data-segment-kind={segment.kind}
              aria-hidden="true"
              style={{
                flexBasis: `${clampedPct}%`,
                minWidth: '4px',
              }}
            />
          </Fragment>
        );
      })}
    </div>
  );
}
