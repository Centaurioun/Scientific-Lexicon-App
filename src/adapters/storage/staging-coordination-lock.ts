/**
 * TF-HARDEN-01 Task C — Narrow Cooperative Same-Origin Lock for Staging Storage & Promotion Steps
 *
 * Uses Web Locks API (`navigator.locks.request`) when available in same-origin browser tabs
 * and falls back cleanly to a deterministic per-key in-process promise queue (for Node/Vitest
 * or browsers without `navigator.locks`).
 *
 * IMPORTANT CONTRACT:
 * - Held ONLY around short critical sections (individual saved-staging mutation, deletion,
 *   retention-mode transition, or a single promotion batch pre-check + canonical apply +
 *   receipt persistence step).
 * - NEVER held across human review UI interactions or external AI requests.
 * - Cross-tab cooperative lock complements — and never replaces — IndexedDB CAS/epochs and
 *   canonical `proposeChange -> approveChange -> applyChange` atomicity.
 */

const inProcessQueues = new Map<string, Promise<void>>();

export const STAGING_STORE_LOCK_PREFIX = 'termforge-staging-lock-v1:' as const;

export function buildStagingCollectionLockKey(
  collectionId: string,
  dbName = 'termforge-staging-v1',
): string {
  return `${STAGING_STORE_LOCK_PREFIX}${dbName}:collection:${collectionId}`;
}

export function buildStagingGlobalLockKey(dbName = 'termforge-staging-v1'): string {
  return `${STAGING_STORE_LOCK_PREFIX}${dbName}:global`;
}

async function runWithInProcessQueue<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = inProcessQueues.get(key) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const currentDone = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  const chained = previous.catch(() => undefined).then(() => currentDone);
  inProcessQueues.set(key, chained);

  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    releaseCurrent();
    if (inProcessQueues.get(key) === chained) {
      inProcessQueues.delete(key);
    }
  }
}

export async function withStagingCoordinationLock<T>(
  lockKey: string,
  fn: () => Promise<T>,
): Promise<T> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const locksApi = nav && 'locks' in nav ? nav.locks : undefined;

  if (locksApi && typeof locksApi.request === 'function') {
    return await locksApi.request(lockKey, { mode: 'exclusive' }, async () => {
      return await runWithInProcessQueue(lockKey, fn);
    });
  }

  return await runWithInProcessQueue(lockKey, fn);
}
