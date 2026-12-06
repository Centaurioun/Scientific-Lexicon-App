import { expect, test } from '@playwright/test';
import { createBackup, serializeBackupFile } from '../../src/domain/backup';
import {
  createConceptRecord,
  createEmptySnapshot,
  createExpressionRecord,
} from '../../src/domain/schema';

const CREATED_AT = '2026-12-01T00:00:00.000Z';

async function backupFor(marker: string): Promise<string> {
  const concept = createConceptRecord({ id: `concept-${marker}`, createdAt: CREATED_AT });
  const expression = createExpressionRecord({
    id: `expression-${marker}`,
    conceptId: concept.id,
    text: marker,
    language: { kind: 'language', tag: 'en' },
    role: 'preferred',
    createdAt: CREATED_AT,
  });
  const snapshot = {
    ...createEmptySnapshot(`generation-${marker}`),
    concepts: [concept],
    expressions: [expression],
  };
  return serializeBackupFile(await createBackup(snapshot));
}

test('a stale slower backup selection cannot replace or restore over the later selection', async ({ page }) => {
  await page.addInitScript(() => {
    const state = window as unknown as {
      __slowBackupReadStarted: number;
      __releaseSlowBackupRead: (() => void) | null;
      __trackStaleValidation: boolean;
      __staleValidationDigestCalls: number;
    };
    state.__slowBackupReadStarted = 0;
    state.__releaseSlowBackupRead = null;
    state.__trackStaleValidation = false;
    state.__staleValidationDigestCalls = 0;

    const originalText = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== 'slow-A.json') return originalText.call(this);
      state.__slowBackupReadStarted += 1;
      return new Promise<string>((resolve, reject) => {
        state.__releaseSlowBackupRead = () => {
          void originalText.call(this).then(resolve, reject);
        };
      });
    };

    const originalDigest = SubtleCrypto.prototype.digest;
    SubtleCrypto.prototype.digest = function (algorithm, data) {
      if (state.__trackStaleValidation) state.__staleValidationDigestCalls += 1;
      return originalDigest.call(this, algorithm, data).then((result) => {
        return result;
      });
    };
  });

  const backupA = await backupFor('A-only-marker');
  const backupB = await backupFor('B-only-marker');
  const expectedDigestB = JSON.parse(backupB).digest as string;
  await page.goto('/exchange');
  await page.getByTestId('data-task-restore').click();
  const fileInput = page.getByLabel(/Select portable backup file/i);
  // Establish readiness before deliberately racing the two file reads below.
  await expect(fileInput).toBeEnabled();

  await fileInput.setInputFiles({
    name: 'slow-A.json',
    mimeType: 'application/json',
    buffer: Buffer.from(backupA, 'utf8'),
  });
  await expect.poll(() => page.evaluate(
    () => (window as unknown as { __slowBackupReadStarted: number }).__slowBackupReadStarted,
  )).toBe(1);
  await page.getByTestId('data-task-export').click();
  await expect(fileInput).toBeHidden();
  await page.getByTestId('data-task-restore').click();
  await expect(fileInput).toBeVisible();

  await fileInput.setInputFiles({
    name: 'fast-B.json',
    mimeType: 'application/json',
    buffer: Buffer.from(backupB, 'utf8'),
  });
  await expect(page.getByTestId('restore-preview')).toContainText('fast-B.json');
  await expect(page.getByTestId('restore-preview')).toContainText(expectedDigestB);

  await page.evaluate(async () => {
    const state = window as unknown as {
      __releaseSlowBackupRead: (() => void) | null;
      __trackStaleValidation: boolean;
    };
    const release = state.__releaseSlowBackupRead;
    if (!release) throw new Error('Slow backup read did not install its release gate.');
    state.__trackStaleValidation = true;
    release();
    await Promise.resolve();
    await Promise.resolve();
    state.__trackStaleValidation = false;
  });
  expect(await page.evaluate(
    () => (window as unknown as { __staleValidationDigestCalls: number }).__staleValidationDigestCalls,
  )).toBe(0);
  await expect(page.getByTestId('restore-preview')).toContainText('fast-B.json');
  await expect(page.getByTestId('restore-preview')).toContainText(expectedDigestB);
  await expect(page.getByTestId('restore-preview')).not.toContainText('A-only-marker');

  await fileInput.setInputFiles({
    name: 'slow-A.json',
    mimeType: 'application/json',
    buffer: Buffer.from(backupA, 'utf8'),
  });
  await expect.poll(() => page.evaluate(
    () => (window as unknown as { __slowBackupReadStarted: number }).__slowBackupReadStarted,
  )).toBe(2);
  await page.getByTestId('clear-restore-selection').click();
  await expect(page.getByTestId('restore-preview')).toHaveCount(0);
  await page.evaluate(async () => {
    const state = window as unknown as {
      __releaseSlowBackupRead: (() => void) | null;
      __trackStaleValidation: boolean;
    };
    const release = state.__releaseSlowBackupRead;
    if (!release) throw new Error('Slow backup read did not install its release gate.');
    state.__trackStaleValidation = true;
    release();
    await Promise.resolve();
    await Promise.resolve();
    state.__trackStaleValidation = false;
  });
  expect(await page.evaluate(
    () => (window as unknown as { __staleValidationDigestCalls: number }).__staleValidationDigestCalls,
  )).toBe(0);
  await expect(page.getByTestId('restore-preview')).toHaveCount(0);

  await fileInput.setInputFiles({
    name: 'fast-B.json',
    mimeType: 'application/json',
    buffer: Buffer.from(backupB, 'utf8'),
  });
  await expect(page.getByTestId('restore-preview')).toContainText(expectedDigestB);
  await page.getByRole('button', { name: 'Cancel restore', exact: true }).click();
  await expect(page.getByTestId('restore-preview')).toHaveCount(0);
  await fileInput.setInputFiles({
    name: 'fast-B.json',
    mimeType: 'application/json',
    buffer: Buffer.from(backupB, 'utf8'),
  });
  await expect(page.getByTestId('restore-preview')).toContainText(expectedDigestB);

  await page.getByTestId('confirm-empty-restore').click();
  await expect(page.getByText(/Restored validated backup atomically/i)).toBeVisible();
  await page.getByRole('link', { name: 'Lexicon', exact: true }).click();
  await page.getByTestId('lexicon-detailed-view').click();
  await expect(page.getByTestId('concept-card')).toHaveCount(1);
  await expect(page.getByTestId('expression-row')).toHaveCount(1);
  await expect(
    page.getByTestId('concept-card').getByRole('heading', { name: 'B-only-marker', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByTestId('expression-row').getByText('B-only-marker', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('A-only-marker', { exact: true })).toHaveCount(0);
});
