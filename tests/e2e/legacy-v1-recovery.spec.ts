import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  buildFrozenLegacyV1Backup,
} from '../../src/domain/block02-legacy-v1-fixtures';
import { serializeBackupV1File } from '../../src/domain/schema-v1';

async function downloadCanonicalBackup(page: import('@playwright/test').Page) {
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('data-task-backup').click();
  await page.getByRole('button', { name: /Download complete backup/i }).click();
  const download = await downloadPromise;
  const filePath = await download.path();
  return JSON.parse(filePath ? await readFile(filePath, 'utf8') : '{}') as {
    digest: string;
    snapshot: Record<string, any>;
  };
}

test('frozen v1 backup restores through empty and guarded replacement browser workflows', async ({
  page,
  context,
  browser,
}) => {
  const v1Backup = await buildFrozenLegacyV1Backup();
  const v1Text = serializeBackupV1File(v1Backup);

  await page.goto('/exchange');
  await page.getByTestId('data-task-restore').click();
  await expect(page.getByLabel(/Select portable backup file/i)).toBeEnabled();
  await page.getByLabel(/Select portable backup file/i).setInputFiles({
    name: 'frozen-v1.json',
    mimeType: 'application/json',
    buffer: Buffer.from(v1Text, 'utf8'),
  });
  const emptyPreview = page.getByTestId('restore-preview');
  await expect(emptyPreview).toContainText('frozen-v1.json');
  await expect(emptyPreview).toContainText(v1Backup.digest);
  await expect(emptyPreview).toContainText('Rev 3');
  await expect(emptyPreview).toContainText('4');
  await page.getByTestId('confirm-empty-restore').click();
  await expect(page.getByText(/Restored validated backup atomically/i)).toBeVisible();

  const emptyRestored = await downloadCanonicalBackup(page);
  const empty = emptyRestored.snapshot;
  expect(empty.schemaVersion).toBe(2);
  expect(empty.libraryRevision).toBe(5);
  expect(empty.libraryGeneration).not.toContain(v1Backup.digest.slice(0, 16));
  expect(empty.concepts).toHaveLength(4);
  expect(empty.concepts.map((concept: { id: string }) => concept.id)).toEqual(expect.arrayContaining([
    'v1-c-tnf', 'v1-c-immune', 'v1-c-pd-perio', 'v1-c-pd-parkinson',
  ]));
  const migratedExpression = empty.expressions.find(
    (expression: { id: string }) => expression.id === 'v1-e-immune-tr',
  );
  expect(migratedExpression.text).toBe('bağışıklık sistemi');
  expect(migratedExpression.lexicalMetadata).toEqual({
    classKind: 'unknown', allowlistedAlternates: [], blockedForms: [], note: '', policyRevision: 0,
  });
  expect(empty.documents[0].text).toContain('🧬 Synthetic cohort: TNF-α');
  expect(empty.runs[0].occurrences).toContainEqual(expect.objectContaining({
    id: 'v1-occ-bag',
    start: empty.documents[0].text.indexOf('bağışıklık sistemi'),
    end: empty.documents[0].text.indexOf('bağışıklık sistemi') + 'bağışıklık sistemi'.length,
    surface: 'bağışıklık sistemi',
  }));
  expect(empty.assertions.map((assertion: { id: string }) => assertion.id)).toContain('v1-a-tnf');
  expect(empty.audit.map((entry: { id: string }) => entry.id)).toContain('audit:v1-batch-3:op-3');
  expect(empty.batches.every((batch: { replayable: boolean }) => batch.replayable === false)).toBe(true);
  expect(empty.batches.every((batch: { generation: string }) => batch.generation === empty.libraryGeneration)).toBe(true);
  expect(empty.recoveryHistory).toEqual(expect.arrayContaining([
    expect.objectContaining({
      kind: 'migrated-v1', sourceBackupDigest: v1Backup.digest, sourceSchemaVersion: 1,
      priorBackupDigest: v1Backup.digest,
    }),
    expect.objectContaining({
      kind: 'restored-empty', sourceBackupDigest: v1Backup.digest, sourceSchemaVersion: 1,
    }),
  ]));

  await page.reload();
  const reopenedEmpty = await downloadCanonicalBackup(page);
  expect(reopenedEmpty.snapshot).toEqual(empty);

  const replacementContext = await browser.newContext();
  const replacementPage = await replacementContext.newPage();
  await replacementPage.goto('/library');
  await expect(replacementPage.getByText(/Your terminology library is empty/i)).toBeVisible();
  await replacementPage.getByRole('button', { name: 'New concept' }).click();
  await replacementPage.getByLabel('Initial expression text').fill('old-only-term');
  await replacementPage.getByRole('button', { name: 'Preview change' }).click();
  await replacementPage.getByRole('button', { name: 'Approve and save' }).click();
  await replacementPage.getByTestId('lexicon-detailed-view').click();
  await expect(replacementPage.getByTestId('concept-card')).toHaveCount(1);
  await expect(
    replacementPage.getByTestId('expression-row').getByText('old-only-term', { exact: true }),
  ).toBeVisible();
  const currentBefore = await downloadCanonicalBackupOnExchange(replacementPage);

  await replacementPage.getByTestId('data-task-restore').click();
  await replacementPage.getByLabel(/Select portable backup file/i).setInputFiles({
    name: 'frozen-v1-replacement.json',
    mimeType: 'application/json',
    buffer: Buffer.from(v1Text, 'utf8'),
  });
  const replacementPreview = replacementPage.getByTestId('restore-preview');
  await expect(replacementPreview).toContainText('frozen-v1-replacement.json');
  await expect(replacementPreview).toContainText(v1Backup.digest);
  await expect(replacementPage.getByTestId('nonempty-recovery-preview')).toBeVisible();
  const currentDownloadPromise = replacementPage.waitForEvent('download');
  await replacementPage.getByTestId('offer-current-recovery-backup').click();
  const currentDownload = await currentDownloadPromise;
  const currentPath = await currentDownload.path();
  const currentProof = JSON.parse(currentPath ? await readFile(currentPath, 'utf8') : '{}');
  expect(currentProof.digest).toBe(currentBefore.digest);
  await replacementPage.getByTestId('ack-current-backup-download').check();
  await replacementPage.getByTestId('typed-recovery-confirmation').fill(
    await replacementPage.getByTestId('recovery-replace-phrase').innerText(),
  );
  await replacementPage.getByTestId('confirm-nonempty-replacement').click();
  await expect(replacementPage.getByText(/Replaced non-empty library atomically/i)).toBeVisible();

  const replaced = await downloadCanonicalBackupOnExchange(replacementPage);
  const replacement = replaced.snapshot;
  expect(replacement.libraryGeneration).not.toBe(currentBefore.snapshot.libraryGeneration);
  expect(replacement.libraryRevision).toBe(4);
  expect(replacement.expressions.some((expression: { text: string }) => expression.text === 'old-only-term')).toBe(false);
  expect(replacement.expressions.some((expression: { text: string }) => expression.text === 'bağışıklık sistemi')).toBe(true);
  expect(replacement.batches.every((batch: { replayable: boolean }) => batch.replayable === false)).toBe(true);
  expect(replacement.batches.every((batch: { generation: string }) => batch.generation === replacement.libraryGeneration)).toBe(true);
  expect(replacement.recoveryHistory).toEqual(expect.arrayContaining([
    expect.objectContaining({
      kind: 'migrated-v1', sourceBackupDigest: v1Backup.digest, sourceSchemaVersion: 1,
    }),
    expect.objectContaining({
      kind: 'replaced-nonempty', sourceBackupDigest: v1Backup.digest, sourceSchemaVersion: 1,
    }),
  ]));

  await replacementPage.reload();
  const reopenedReplacement = await downloadCanonicalBackup(replacementPage);
  expect(reopenedReplacement.snapshot).toEqual(replacement);
  await replacementPage.getByRole('link', { name: 'Lexicon', exact: true }).click();
  await replacementPage.getByTestId('lexicon-detailed-view').click();
  await expect(
    replacementPage.getByTestId('expression-row').getByText('bağışıklık sistemi', { exact: true }),
  ).toBeVisible();
  await expect(replacementPage.getByText('old-only-term', { exact: true })).toHaveCount(0);
  await replacementContext.close();
});

async function downloadCanonicalBackupOnExchange(page: import('@playwright/test').Page) {
  if (
    !(await page
      .getByRole('heading', { name: 'Data Management', exact: true })
      .count())
  ) {
    await page.getByRole('link', { name: 'Data Management', exact: true }).click();
  }
  return downloadCanonicalBackup(page);
}
