import path from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';

async function bundleHarness(entryRelativePath: string): Promise<string> {
  const root = process.cwd();
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@': path.resolve(root, 'src') } },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.resolve(root, entryRelativePath),
        formats: ['iife'],
        name: 'TermForgeSnapshotSharingHarness',
        fileName: () => 'snapshot-sharing-harness.js',
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) throw new Error('Expected RollupOutput');
  const chunk = output.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing JS chunk');
  return chunk.code;
}

test('DexieLibraryRepository coalesces concurrent read-only snapshots, shares revision-cached snapshots on apply fan-out, and observes external writes', async ({
  page,
}) => {
  await page.goto('/');
  const code = await bundleHarness('tests/browser/snapshot-sharing-harness.ts');
  await page.addScriptTag({ content: code });

  const report = await page.evaluate(async () => {
    const fn = (window as unknown as Record<string, (prefix: string) => Promise<Record<string, unknown>>>)
      .__runSnapshotSharingHarness;
    return fn(`termforge-snapshot-sharing-${Date.now()}`);
  });

  // Cold concurrent 3-provider mount: 1 'r' tx, 0 'rw' tx, 13 collection toArray() calls (1 full scan, 0 readAllStores() which would add +15), 1 parseLibrarySnapshot()
  expect(report.concurrentSameObject).toBe(true);
  expect(report.deeplyFrozen).toBe(true);
  expect(report.coldMountCounters).toEqual({
    readTxCount: 1,
    writeTxCount: 0,
    tableToArrayCount: 13,
    metaGetCount: 1,
    idbGetAllCount: 13,
    validationCount: 1,
  });

  // Warm sequential snapshot() + listLibrary(): 2 single-key meta.get('library') reads, 0 full table scans, 0 validations
  expect(report.warmSameObject).toBe(true);
  expect(report.warmCounters).toEqual({
    readTxCount: 2,
    writeTxCount: 0,
    tableToArrayCount: 0,
    metaGetCount: 2,
    idbGetAllCount: 0,
    validationCount: 0,
  });

  // Committed apply() + 3-provider subscribeRevision() fan-out:
  // 1 'rw' tx inside apply() (13 collection toArray() calls, 2 parseLibrarySnapshot() = 1 read + 1 candidate eval),
  // 0 extra full table scans across all 3 subscribers, 0 readAllStores() calls, 0 redundant listLibrary() validations!
  expect(report.fanoutAllAtRev2).toBe(true);
  expect(report.applyFanoutCounters).toEqual({
    readTxCount: 1,
    writeTxCount: 1,
    tableToArrayCount: 13,
    metaGetCount: 2,
    idbGetAllCount: 13,
    validationCount: 2,
  });

  // External write from second repository instance detected immediately via meta.get('library')
  expect(report.externalWriteObserved).toBe(true);
  expect(report.externalReloadCounters).toEqual({
    readTxCount: 2,
    writeTxCount: 0,
    tableToArrayCount: 13,
    metaGetCount: 2,
    idbGetAllCount: 13,
    validationCount: 1,
  });

  // close() clears cache so next snapshot() reloads cleanly in 1 'r' tx
  expect(report.afterCloseValid).toBe(true);
  expect(report.afterCloseCounters).toEqual({
    readTxCount: 1,
    writeTxCount: 0,
    tableToArrayCount: 13,
    metaGetCount: 1,
    idbGetAllCount: 13,
    validationCount: 1,
  });

  // Implicit reopen after close(), concurrent read/write, and reset/restore cache coherence
  expect(report.implicitReopenValid).toBe(true);
  expect(report.concurrentReadWriteValid).toBe(true);
  expect(report.resetCacheValid).toBe(true);
  expect(report.replaceCacheValid).toBe(true);
  expect(report.restoreEmptyValid).toBe(true);

  // Same-header out-of-band corruption: warm hit limitation vs. fail-closed apply()/inspectStorageState()/cold read
  expect(report.sameHeaderWarmHit).toBe(true);
  expect(report.sameHeaderApplyFailedClosed).toBe(true);
  expect(report.sameHeaderSnapshotFailedAfterApply).toBe(true);
  expect(report.sameHeaderInspectDetected).toBe(true);
  expect(report.sameHeaderSnapshotFailedAfterInspect).toBe(true);
  expect(report.sameHeaderColdFailedClosed).toBe(true);

  // Readiness invalidation against externally recreated v3 and populated legacy v1 databases
  expect(report.futureVersionRejectedAfterClose).toBe(true);
  expect(report.populatedV1RejectedAfterDelete).toBe(true);

  console.log('SNAPSHOT_SHARING_BENCHMARK:', JSON.stringify({
    coldMountMs: report.coldMountMs,
    applyFanoutMs: report.applyFanoutMs,
  }));
});
