'use client';

import { Fragment } from 'react';

export type CoverageSegmentKind = 'reviewed' | 'pending' | 'failed' | 'excluded';

export interface CoverageBarSegment {
  readonly kind: CoverageSegmentKind;
  readonly count: number;
  readonly percentage?: number;
  readonly label: string;
}

export interface SegmentedCoverageBarProps {
  readonly segments: readonly CoverageBarSegment[];
  readonly total: number;
  readonly reviewedCount: number;
  readonly ariaLabel: string;
  readonly ariaValueText: string;
}

export interface NormalizedCoverageSegment extends CoverageBarSegment {
  readonly count: number;
  readonly percentage: number;
}

export function normalizeCoverageSegments(
  segments: readonly CoverageBarSegment[],
  total: number,
): readonly NormalizedCoverageSegment[] {
  const safeTotal = Number.isFinite(total) ? Math.max(0, total) : 0;
  if (safeTotal <= 0) {
    return [];
  }

  const positiveSegments = segments
    .map((segment) => ({
      ...segment,
      count: Number.isFinite(segment.count) ? Math.max(0, segment.count) : 0,
    }))
    .filter((segment) => segment.count > 0);

  if (positiveSegments.length === 0) {
    return [];
  }

  const countSum = positiveSegments.reduce((sum, segment) => sum + segment.count, 0);
  const denominator = Math.max(safeTotal, countSum);

  return positiveSegments.map((segment) => ({
    ...segment,
    percentage: Math.max(0, Math.min(100, (segment.count / denominator) * 100)),
  }));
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
  const clampedTotal = Number.isFinite(total) ? Math.max(0, total) : 0;
  const clampedValue = Number.isFinite(reviewedCount)
    ? Math.min(clampedTotal, Math.max(0, reviewedCount))
    : 0;
  const visibleSegments = normalizeCoverageSegments(segments, clampedTotal);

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
      {visibleSegments.map((segment, index) => (
        <Fragment key={segment.kind}>
          {index > 0 && <span className="coverage-bar-gap" aria-hidden="true" />}
          <span
            className={`coverage-bar-segment ${coverageSegmentClassName(segment.kind)}`}
            data-segment-kind={segment.kind}
            data-segment-count={segment.count}
            aria-hidden="true"
            style={{
              flexBasis: `${segment.percentage}%`,
              minWidth: '4px',
            }}
          />
        </Fragment>
      ))}
    </div>
  );
}
