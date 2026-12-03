import type {
  EmbeddingIndexScopeKey,
  EmbeddingTaskProfile,
  LocalEmbeddingSpaceIdentity,
} from '@/domain/semantic-embeddings';

export type SemanticIndexStatus =
  | 'disabled'
  | 'checking'
  | 'reconciling'
  | 'building'
  | 'ready'
  | 'partial'
  | 'cancelled'
  | 'error';

/**
 * Strictly non-overlapping per-collection accounting:
 * `indexed + pending + running + skipped + failed + cancelled === eligible`
 * where `indexed === validReused + newlyIndexed`.
 */
export interface SemanticCollectionCounts {
  readonly eligible: number;
  readonly validReused: number;
  readonly newlyIndexed: number;
  readonly indexed: number;
  readonly pending: number;
  readonly running: number;
  readonly skipped: number;
  readonly failed: number;
  readonly cancelled: number;
  readonly skippedReasons: Readonly<Record<string, number>>;
}

export interface SemanticStsScopeSummary {
  readonly scopedConceptCount: number;
  readonly indexedCount: number;
  readonly reusedCount: number;
  readonly pendingCount: number;
  readonly runningCount: number;
  readonly skippedCount: number;
  readonly failedCount: number;
  readonly scope: EmbeddingIndexScopeKey | null;
}

export interface DiscoverSessionIndexContext {
  readonly sessionRunId: string | null;
  readonly sessionEpoch: number;
  readonly sessionDocumentId: string | null;
  readonly sessionPolicyIdentity: string | null;
  readonly language: 'en' | 'tr' | 'mixed' | 'undetermined';
}

export interface SemanticIndexState {
  readonly status: SemanticIndexStatus;
  readonly statusLabel: string;
  readonly persistenceEnabled: boolean;
  readonly storageSupported: boolean;
  readonly storageError: string | null;
  readonly cacheEpoch: number;
  readonly indexVersion: number;
  readonly activeSpace: LocalEmbeddingSpaceIdentity | null;
  readonly activeDocumentScope: EmbeddingIndexScopeKey | null;
  readonly activeStsScope: EmbeddingIndexScopeKey | null;
  readonly activeJobTaskProfile: EmbeddingTaskProfile | null;
  readonly collections: {
    readonly lexiconConcepts: SemanticCollectionCounts;
    readonly lexiconExpressions: SemanticCollectionCounts;
    readonly phrasebankEntries: SemanticCollectionCounts;
    readonly phrasebankRules: SemanticCollectionCounts;
    readonly discoverGroups: SemanticCollectionCounts;
  };
  readonly durableTotals: SemanticCollectionCounts;
  readonly stsSummary: SemanticStsScopeSummary;
  readonly lastReconciledIso: string | null;
  readonly lastLibraryGeneration: string | null;
  readonly lastLibraryRevision: number | null;
  readonly lastPhrasebankGeneration: string | null;
  readonly lastPhrasebankRevision: number | null;
  readonly discoverSessionContext: DiscoverSessionIndexContext | null;
  readonly corruptedRowsQuarantined: number;
  readonly incompatibleRowsCleared: number;
  readonly orphanedRowsDeleted: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export function createEmptyCollectionCounts(): SemanticCollectionCounts {
  return {
    eligible: 0,
    validReused: 0,
    newlyIndexed: 0,
    indexed: 0,
    pending: 0,
    running: 0,
    skipped: 0,
    failed: 0,
    cancelled: 0,
    skippedReasons: {},
  };
}

export function sumCollectionCounts(
  items: readonly SemanticCollectionCounts[],
): SemanticCollectionCounts {
  let eligible = 0;
  let validReused = 0;
  let newlyIndexed = 0;
  let indexed = 0;
  let pending = 0;
  let running = 0;
  let skipped = 0;
  let failed = 0;
  let cancelled = 0;
  const skippedReasons: Record<string, number> = {};

  for (const c of items) {
    eligible += c.eligible;
    validReused += c.validReused;
    newlyIndexed += c.newlyIndexed;
    indexed += c.indexed;
    pending += c.pending;
    running += c.running;
    skipped += c.skipped;
    failed += c.failed;
    cancelled += c.cancelled;
    for (const [reason, count] of Object.entries(c.skippedReasons)) {
      skippedReasons[reason] = (skippedReasons[reason] ?? 0) + count;
    }
  }

  return {
    eligible,
    validReused,
    newlyIndexed,
    indexed,
    pending,
    running,
    skipped,
    failed,
    cancelled,
    skippedReasons,
  };
}

export function describeSemanticIndexStatusLabel(
  status: SemanticIndexStatus,
  durableTotals: SemanticCollectionCounts,
): string {
  switch (status) {
    case 'disabled':
      return 'Not built (Lexical active)';
    case 'checking':
      return 'Checking derived cache…';
    case 'reconciling':
      return 'Reconciling canonical inventory…';
    case 'building':
      return `Indexing ${durableTotals.indexed}/${durableTotals.eligible}…`;
    case 'ready':
      return durableTotals.eligible === 0
        ? 'No eligible records'
        : `Indexed (${durableTotals.indexed}/${durableTotals.eligible})`;
    case 'partial':
      return `Partial index (${durableTotals.indexed}/${durableTotals.eligible})`;
    case 'cancelled':
      return `Cancelled (${durableTotals.indexed}/${durableTotals.eligible} indexed)`;
    case 'error':
      return 'Index error (Lexical active)';
  }
}
