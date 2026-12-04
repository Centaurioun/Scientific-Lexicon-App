import { describe, expect, it } from 'vitest';
import { createEmptyCollectionCounts } from '@/features/semantic-index/semantic-index-types';
import { getInventoryPresentation } from '@/features/settings/settings-index-presentation';

const base = { status: 'disabled' as const, lastReconciledIso: null,
  lastLibraryRevision: null, errorCode: null, durableTotals: createEmptyCollectionCounts() };

describe('UXP-02 truthful inventory presentation', () => {
  it('never calls zero-initialized or cleared counters an empty library', () => {
    expect(getInventoryPresentation(base).status).toBe('unknown');
  });
  it('distinguishes verified zero eligible records from uncalculated counts', () => {
    expect(getInventoryPresentation({ ...base, lastReconciledIso: '2026-01-01T00:00:00Z', lastLibraryRevision: 0 })).toEqual({
      status: 'known', label: 'No eligible records in the last reconciled approved inventory.',
    });
  });
  it('shows reconciled nonempty inventory with no vectors without implying model installation', () => {
    expect(getInventoryPresentation({ ...base, lastReconciledIso: '2026-01-01T00:00:00Z',
      lastLibraryRevision: 1, durableTotals: { ...base.durableTotals, eligible: 3, pending: 3 } }).label).toBe('0/3 eligible records indexed');
  });
  it('does not report stale zero or old counts as current during reconciliation or failed reads', () => {
    expect(getInventoryPresentation({ ...base, status: 'reconciling' }).status).toBe('checking');
    expect(getInventoryPresentation({ ...base, status: 'error', errorCode: 'CANONICAL_READ_FAILED' }).status).toBe('unavailable');
  });
});
