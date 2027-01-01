import { chromium, expect, test, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateBackupV2 } from '../../src/domain/backup';
import { expectGenerationAwareRestore } from '../e2e/restore-assertions';

const english = 'Synthetic restart α';
const turkish = 'Sentetik ölçüm α';

async function withProfile<T>(baseURL: string, profile: string, run: (page: Page) => Promise<T>) {
  // Closing a persistent context terminates its browser process.
  const context = await chromium.launchPersistentContext(profile, {
    baseURL, acceptDownloads: true, serviceWorkers: 'block',
  });
  try {
    const origin = new URL(baseURL).origin;
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    return await run(context.pages()[0] ?? await context.newPage());
  } finally {
    await context.close();
  }
}

async function expectEmpty(page: Page) {
  await page.goto('/library');
  await expect(page.getByText('Your terminology library is empty')).toBeVisible();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 0');
}

async function approve(page: Page, revision: number) {
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('library-revision')).toContainText(`Rev ${revision}`);
}

async function backup(page: Page, destination?: string) {
  await page.goto('/exchange');
  await page.getByTestId('data-task-backup').click();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: /Download complete backup/i }).click();
  const download = await pending;
  if (destination) await download.saveAs(destination);
  return validateBackupV2(JSON.parse(await readFile(destination ?? await download.path(), 'utf8')));
}

async function reopen(page: Page, revision: number) {
  await page.goto('/library');
  await expect(page.getByTestId('library-revision')).toContainText(`Rev ${revision}`);
  await page.getByTestId('lexicon-detailed-view').click();
  await expect(page.getByTestId('concept-card')).toHaveCount(1);
  const rows = page.getByTestId('expression-row');
  await expect(rows).toHaveCount(2);
  for (const text of [english, turkish]) await expect(rows.getByText(text, { exact: true })).toBeVisible();
  return backup(page);
}

test('production: a synthetic bilingual concept survives Chromium restart and clean-profile restore', async ({ baseURL }) => {
  if (!baseURL || new URL(baseURL).hostname !== '127.0.0.1') throw new Error('Expected a loopback baseURL');
  const root = await mkdtemp(join(tmpdir(), 'termforge-restart-'));
  const source = join(root, 'source');
  const target = join(root, 'target');
  const file = join(root, 'portable.json');
  try {
    const original = await withProfile(baseURL, source, async page => {
      await expectEmpty(page);
      await page.getByRole('button', { name: 'New concept' }).click();
      await page.getByLabel('Initial expression text').fill(english);
      await page.getByLabel('Language', { exact: true }).selectOption('en');
      await approve(page, 1);
      await page.getByTestId('lexicon-detailed-view').click();
      await page.getByRole('button', { name: /Add expression/i }).click();
      await page.getByLabel('Expression text').fill(turkish);
      await page.getByLabel('Expression language').selectOption('tr');
      await page.getByLabel('Expression role').selectOption('preferred');
      await approve(page, 2);
      return backup(page, file);
    });
    expect(original.snapshot.libraryRevision).toBe(2);
    expect(original.snapshot.concepts).toHaveLength(1);
    expect(original.snapshot.expressions).toHaveLength(2);
    expect(await withProfile(baseURL, source, page => reopen(page, 2))).toEqual(original);

    const restored = await withProfile(baseURL, target, async page => {
      await expectEmpty(page);
      await page.goto('/exchange');
      await page.getByTestId('data-task-restore').click();
      await page.getByLabel(/Select portable backup file/i).setInputFiles(file);
      await page.getByTestId('confirm-empty-restore').click();
      await expect(page.getByText(/Restored validated backup atomically/i)).toBeVisible();
      return backup(page);
    });
    expect(restored.digest).not.toBe(original.digest);
    expectGenerationAwareRestore(original.snapshot, restored.snapshot, original.digest);
    expect(restored.snapshot.recoveryHistory).toHaveLength(original.snapshot.recoveryHistory.length + 1);
    for (const batch of restored.snapshot.batches) {
      expect(batch).toMatchObject({ generation: restored.snapshot.libraryGeneration, replayable: false });
    }
    expect(await withProfile(baseURL, target, page => reopen(page, 3))).toEqual(restored);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
