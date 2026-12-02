import path from 'node:path';
import { expect, test } from '@playwright/test';
import { build } from 'vite';

test('B2-06 durable Phrasebank uses explicit opt-in, CAS, reopen and exact portable capacity preflight', async ({ page }) => {
  await page.goto('/');
  const root = process.cwd();
  const bundled = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@': path.resolve(root, 'src') } },
    build: {
      write: false,
      minify: false,
      lib: {
        entry: path.resolve(root, 'tests/browser/phrasebank-persistence-harness.ts'),
        formats: ['iife'],
        name: 'TermForgePhrasebankPersistence',
        fileName: () => 'harness.js',
      },
    },
  });
  const out = Array.isArray(bundled) ? bundled[0] : bundled;
  if (!('output' in out)) throw new Error('Expected Vite bundle output');
  const chunk = out.output.find((item) => item.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('Missing Phrasebank persistence harness');
  await page.addScriptTag({ content: chunk.code });
  const report = await page.evaluate(async () => {
    const fn = (window as unknown as Record<string, (prefix: string) => Promise<Record<string, unknown>>>)
      .__runPhrasebankPersistenceHarness;
    return fn(`termforge-b2-phrasebank-${crypto.randomUUID()}`);
  });
  expect(report).toEqual({
    defaultAbsent: true,
    explicitOptIn: true,
    staleOpened: true,
    proposalsCreated: true,
    writerApply: 'applied',
    staleRejected: true,
    durableRevisionAfterRace: 1,
    stopBlockedDuringApply: true,
    preservedAfterClear: true,
    explicitReopen: true,
    reopenedRevision: 2,
    capacityRejected: true,
    oversizedNotStored: true,
  });
});
