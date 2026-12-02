import path from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';

test('B2-02 active Dexie storage initializes v2, persists generation, rejects stale writes, rolls back and gates populated v1', async ({ page }) => {
  await page.route('https://termforge-active-storage.test/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Active storage harness</title>' }),
  );
  await page.goto('https://termforge-active-storage.test/');
  const root = process.cwd();
  const result = await build({
    configFile: false, logLevel: 'silent',
    resolve: { alias: { '@': path.resolve(root, 'src') } },
    build: {
      write: false, minify: false,
      lib: {
        entry: path.resolve(root, 'tests/browser/block02-active-storage-harness.ts'),
        formats: ['iife'], name: 'TermForgeActiveStorageHarness', fileName: () => 'harness.js',
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) throw new Error('Expected bundled active storage harness');
  const chunk = output.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing active storage harness');
  await page.addScriptTag({ content: chunk.code });
  const report = await page.evaluate(async () => {
    const run = (window as unknown as Record<string, (name: string) => Promise<Record<string, unknown>>>).__runBlock02ActiveStorageHarness;
    return run(`termforge-b2-active-${crypto.randomUUID()}`);
  });
  expect(report).toEqual({
    freshInspection: 'fresh-empty',
    freshGenerationRandomAndPersisted: true,
    concurrentGenesisShared: true,
    missingMetaRejected: true,
    phraseWorkspacePreserved: true,
    firstApply: 'applied',
    committedGenerationMatches: true,
    replay: 'replay',
    staleSameRevisionRejected: true,
    rollback: true,
    populatedV1State: 'migration-required-v1',
    populatedV1OpenRejected: true,
    populatedV1PhysicalVersionPreserved: true,
    migrationApplied: true,
    migratedDbReady: 'ready-v2',
    historicalBatchesNotReplayable: true,
  });
});
