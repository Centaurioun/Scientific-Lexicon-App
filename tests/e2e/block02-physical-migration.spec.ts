import path from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';

test('B2-02 physical v1 migration: exact data, versionchange rollback, stale consent and abandoned blocked upgrade', async ({ page }) => {
  // Dedicated synthetic intercepted origin, never the owner's real library.
  await page.route('https://termforge-migration.test/**', route =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Migration harness</title>' }),
  );
  await page.goto('https://termforge-migration.test/');
  const root = process.cwd();
  const result = await build({
    configFile: false, logLevel: 'silent',
    resolve: { alias: { '@': path.resolve(root, 'src') } },
    build: {
      write: false, minify: false,
      lib: {
        entry: path.resolve(root, 'tests/browser/block02-physical-migration-harness.ts'),
        formats: ['iife'], name: 'TermForgeMigrationHarness', fileName: () => 'harness.js',
      },
    },
  });
  const output = Array.isArray(result) ? result[0] : result;
  if (!('output' in output)) throw new Error('Expected bundled migration harness');
  const chunk = output.output.find(item => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing migration harness');
  await page.addScriptTag({ content: chunk.code });
  const report = await page.evaluate(async () => {
    const fn = (window as unknown as Record<string, (name: string) => Promise<Record<string, boolean>>>).__runPhysicalMigrationHarness;
    return fn('termforge-b2-physical-' + crypto.randomUUID());
  });
  expect(report).toEqual({
    originalDigestMatches: true,
    upgraded: true,
    diskMatchesPrepared: true,
    originalTextPreserved: true,
    historyNonReplayable: true,
    revisionAdvanced: true,
    phraseStoreEmpty: true,
    faultRejected: true,
    faultOriginalPreserved: true,
    staleRejected: true,
    staleWritePreserved: true,
    blockedRejected: true,
    blockedOriginalPreserved: true,
  });
});
