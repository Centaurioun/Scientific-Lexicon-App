import path from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';
import type { BulkWritesBenchmarkReport } from '../browser/dexie-bulk-writes-harness';

async function bundleBrowserHarness(): Promise<string> {
  const root = process.cwd();
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: {
        '@': path.resolve(root, 'src'),
      },
    },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.resolve(root, 'tests/browser/dexie-bulk-writes-harness.ts'),
        formats: ['iife'],
        name: 'TermForgeBulkWritesHarness',
        fileName: () => 'bulk-writes-harness.js',
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) {
    throw new Error('Expected RollupOutput from Vite bundle');
  }
  const chunk = output.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') {
    throw new Error('Missing JS chunk in bundled browser harness');
  }
  return chunk.code;
}

test('Dexie apply() and restoreEmpty() use guarded bulk operations without per-record IndexedDB loops', async ({
  page,
}) => {
  await page.goto('/');
  const code = await bundleBrowserHarness();
  await page.addScriptTag({ content: code });

  const report = await page.evaluate(async () => {
    const fn = (window as unknown as Record<string, (prefix: string) => Promise<BulkWritesBenchmarkReport>>)
      .__runDexieBulkWritesBenchmark;
    return fn(`termforge-bulk-writes-${Date.now()}`);
  });

  console.log(
    `[dexie-bulk-writes] 250-op apply(): ${report.batch250.durationMs}ms (per-record add=${report.batch250.totalPerRecordAddsOnDataTables}, bulkAdd=${report.batch250.totalBulkAddsOnDataTables}); 500-concept restoreEmpty(): ${report.restore500.durationMs}ms (per-record add=${report.restore500.totalPerRecordAdds}, bulkAdd=${report.restore500.totalBulkAdds})`,
  );

  // 1. 250-op createConcept batch: 4 bulkAdd() calls (concepts, expressions, provenance, audit), 0 per-record adds, 0 untouched table calls
  expect(report.batch250.status).toBe('applied');
  expect(report.batch250.parity).toBe(true);
  expect(report.batch250.conceptCount).toBe(250);
  expect(report.batch250.expressionCount).toBe(250);
  expect(report.batch250.provenanceCount).toBe(250);
  expect(report.batch250.auditCount).toBe(250);
  expect(report.batch250.totalPerRecordAddsOnDataTables).toBe(0);
  expect(report.batch250.totalBulkAddsOnDataTables).toBe(4);
  expect(report.batch250.untouchedTableBulkAdds).toBe(0);

  // 2. Mixed updates + deletes: bulkPut/bulkDelete used, 0 per-record .where/.modify/.put/.delete calls
  expect(report.updateAndDelete.status).toBe('applied');
  expect(report.updateAndDelete.parity).toBe(true);
  expect(report.updateAndDelete.totalWhereCalls).toBe(0);
  expect(report.updateAndDelete.totalPerRecordPuts).toBe(0);
  expect(report.updateAndDelete.totalPerRecordDeletes).toBe(0);
  expect(report.updateAndDelete.bulkPutTablesUsed).toBe(8);
  expect(report.updateAndDelete.bulkDeleteTablesUsed).toBe(4);

  // 3. Large restoreEmpty() (500 concepts, 500 expressions, 500 provenance, 500 audit, 1 batch, 1 recoveryHistory)
  expect(report.restore500.status).toBe('applied');
  expect(report.restore500.parity).toBe(true);
  expect(report.restore500.totalPerRecordAdds).toBe(0);
  expect(report.restore500.totalBulkAdds).toBe(6);
  expect(report.restore500.untouchedTableBulkAdds).toBe(0);

  // 4. Transaction atomicity / rollback preserved on fault
  expect(report.duplicateKeyAbort.status).toBe('aborted');
  expect(report.duplicateKeyAbort.dbUnchangedAfterAbort).toBe(true);
});
