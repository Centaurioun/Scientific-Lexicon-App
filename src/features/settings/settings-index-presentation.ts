import type { SemanticIndexState } from '@/features/semantic-index/semantic-index-types';

type InventoryEvidence = Pick<SemanticIndexState, 'status' | 'lastReconciledIso' | 'lastLibraryRevision' | 'errorCode' | 'durableTotals'>;

/** Zero-initialized counters are not evidence of an empty canonical inventory. */
export function getInventoryPresentation(state: InventoryEvidence): {
  status: 'checking' | 'unavailable' | 'unknown' | 'known';
  label: string;
} {
  if (state.status === 'checking' || state.status === 'reconciling') {
    return { status: 'checking', label: 'Checking eligible records…' };
  }
  if (state.status === 'error' || state.errorCode === 'CANONICAL_READ_FAILED') {
    return { status: 'unavailable', label: 'Current inventory unavailable. Counts are not evidence of an empty library.' };
  }
  if (state.lastReconciledIso === null || state.lastLibraryRevision === null) {
    return { status: 'unknown', label: 'Not yet calculated — check eligible records. Zero counters do not mean the library is empty.' };
  }
  return {
    status: 'known',
    label: state.durableTotals.eligible === 0
      ? 'No eligible records in the last reconciled approved inventory.'
      : state.durableTotals.indexed + '/' + state.durableTotals.eligible + ' eligible records indexed',
  };
}
