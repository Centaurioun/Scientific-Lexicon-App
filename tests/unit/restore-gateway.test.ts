import { describe, expect, it, vi } from 'vitest';
import { approveRestore, restoreEmptyLibrary } from '@/application/library';
import { createBackup } from '@/domain/backup';
import type { RecoveryRepository } from '@/domain/repository';
import { createEmptySnapshot, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture, provenanceFixture } from '../fixtures/canonical-v2';

const TS = '2026-11-26T12:00:00.000Z';

describe('controlled restore gateway (C3)', () => {
  const snap: LibrarySnapshot = {
    ...createEmptySnapshot(),
    libraryRevision: 1,
    concepts: [conceptFixture('c1', { createdAt: TS, updatedAt: TS })],
    expressions: [expressionFixture('e1', 'c1', 'TNF-α', { createdAt: TS, updatedAt: TS })],
    provenance: [provenanceFixture('p1', 'e1', { kind: 'manual', createdAt: TS })],
  };

  it('rejects wrong approval digest and tampered backup before invoking repository', async () => {
    const backup = await createBackup(snap);
    const approval = approveRestore(backup);
    const restoreSpy = vi.fn(async () => ({ status: 'applied' as const, revision: 1, generation: 'restored-generation' }));
    const fakeRepo: RecoveryRepository = {
      snapshot: async () => createEmptySnapshot(),
      apply: async () => ({ status: 'invalid', reason: 'unused' }),
      restoreEmpty: restoreSpy,
    };

    const badDigest = await restoreEmptyLibrary(fakeRepo, backup, {
      ...approval,
      digest: '0'.repeat(64),
    });
    expect(badDigest.status).toBe('invalid');
    expect(restoreSpy).not.toHaveBeenCalled();

    const tampered = {
      ...backup,
      snapshot: { ...backup.snapshot, libraryRevision: 99 },
    };
    const badBackup = await restoreEmptyLibrary(fakeRepo, tampered, approval);
    expect(badBackup.status).toBe('invalid');
    expect(restoreSpy).not.toHaveBeenCalled();

    const ok = await restoreEmptyLibrary(fakeRepo, backup, approval);
    expect(ok).toEqual({ status: 'applied', revision: 1, generation: 'restored-generation' });
    expect(restoreSpy).toHaveBeenCalledTimes(1);
  });
});
