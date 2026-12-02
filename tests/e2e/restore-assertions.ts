import { expect } from '@playwright/test';
import type { LibrarySnapshot } from '../../src/domain/schema';

export function expectGenerationAwareRestore(
  source: LibrarySnapshot,
  restored: LibrarySnapshot,
  backupDigest: string,
): void {
  expect(restored.libraryGeneration).not.toBe(source.libraryGeneration);
  expect(restored.libraryRevision).toBe(source.libraryRevision + 1);
  for (const collection of [
    'concepts', 'expressions', 'assertions', 'provenance', 'evidence', 'relations',
    'domainProfiles', 'decisions', 'documents', 'runs', 'audit',
  ] as const) {
    expect(restored[collection]).toEqual(source[collection]);
  }
  expect(restored.batches.map(({ generation: _generation, replayable: _replayable, ...batch }) => batch))
    .toEqual(source.batches.map(({ generation: _generation, replayable: _replayable, ...batch }) => batch));
  expect(restored.recoveryHistory.slice(0, source.recoveryHistory.length))
    .toEqual(source.recoveryHistory);
  expect(restored.recoveryHistory.at(-1)).toMatchObject({
    kind: 'restored-empty',
    sourceBackupDigest: backupDigest,
  });
}
