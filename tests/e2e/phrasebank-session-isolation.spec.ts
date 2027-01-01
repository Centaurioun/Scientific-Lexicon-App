import { expect, test } from '@playwright/test';

for (const source of ['portable file', 'synthetic sample'] as const) {
  test(`opening a ${source} at the same revision preserves the separate saved Phrasebank`, async ({ page }) => {
    await page.goto('/phrasebank');
    await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
    const revision = page.getByTestId('phrasebank-revision');
    const phrases = page.getByTestId('phrase-list');
    const edit = async (text: string) => {
      await page.getByTestId('new-phrase-text-input').fill(text);
      await page.getByTestId('propose-create-phrase-btn').click();
      await page.getByTestId('approve-phrasebank-proposal-btn').click();
      await expect(phrases).toContainText(text);
    };

    await page.getByTestId('load-synthetic-sample-btn').click();
    await expect(revision).toContainText('Rev 1');
    const pending = page.waitForEvent('download');
    await page.getByTestId('save-portable-workspace-btn').click();
    const sampleFile = await (await pending).path();
    await page.getByTestId('clear-phrasebank-session-btn').click();
    await expect(revision).toContainText('Rev 0');

    const savedText = 'Synthetic phrase in the saved workspace.';
    const sessionText = 'Synthetic phrase in the replacement session.';
    await edit(savedText);
    await expect(revision).toContainText('Rev 1');
    await page.getByTestId('phrasebank-persistence-consent').check();
    await page.getByTestId('save-phrasebank-locally').click();
    await expect(page.getByTestId('phrasebank-persistence-revision')).toContainText('Rev 1');

    if (source === 'portable file') {
      await page.getByTestId('tab-portable').click();
      await page.getByTestId('open-portable-file-input').setInputFiles(sampleFile);
      await page.getByTestId('portable-open-consent').check();
      await page.getByTestId('portable-discard-confirm').check();
      await page.getByTestId('confirm-open-portable-btn').click();
      await expect(page.getByTestId('staged-portable-preview')).toBeHidden();
      await page.getByTestId('tab-phrases').click();
    } else {
      await page.getByRole('checkbox', { name: /discarding current session edits when loading the example/i }).check();
      await page.getByTestId('load-synthetic-sample-btn').click();
    }
    await expect(page.getByTestId('phrase-card-syn-phr-methods-p53-05')).toBeVisible();
    await edit(sessionText);
    await expect(revision).toContainText('Rev 2');
    await page.reload();
    await page.getByTestId('open-saved-phrasebank').click();
    await expect(revision).toContainText('Rev 1');
    await expect(phrases).toContainText(savedText);
    await expect(phrases).not.toContainText(sessionText);
  });
}

test('a reviewed edit invalidates earlier discard and local saving permissions', async ({ page }) => {
  await page.goto('/phrasebank');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
  const revision = page.getByTestId('phrasebank-revision');
  const sample = page.getByTestId('load-synthetic-sample-btn');
  const save = page.getByTestId('save-phrasebank-locally');
  const reopen = page.getByTestId('open-saved-phrasebank');
  const allowSave = page.getByTestId('phrasebank-persistence-consent');
  const allowSample = page.getByRole('checkbox', { name: /discarding current session edits when loading the example/i });
  const allowReopen = page.getByRole('checkbox', { name: /opening the saved workspace will replace/i });

  await sample.click();
  await expect(revision).toContainText('Rev 1');
  await allowSave.check();
  await save.click();
  await page.getByTestId('stop-phrasebank-local-saving').click();
  await expect(allowSave).toBeVisible();
  expect.soft(await allowSave.isChecked()).toBe(false);

  await allowSave.check();
  await allowSample.check();
  await allowReopen.check();
  await expect(reopen).toBeEnabled();
  const edit = 'Synthetic edit after approval.';
  await page.getByTestId('new-phrase-text-input').fill(edit);
  await page.getByTestId('propose-create-phrase-btn').click();
  await page.getByTestId('approve-phrasebank-proposal-btn').click();
  await expect(revision).toContainText('Rev 2');
  expect.soft(await allowSave.isChecked()).toBe(false);
  expect.soft(await allowReopen.isChecked()).toBe(false);
  expect.soft(await allowSample.isChecked()).toBe(false);
  await expect(save).toBeDisabled();
  await expect(reopen).toBeDisabled();
  await sample.click();
  await expect(page.getByTestId('phrasebank-error')).toBeVisible();
  await expect(page.getByTestId('phrase-list')).toContainText(edit);

  await allowReopen.check();
  await reopen.click();
  await expect(page.getByTestId('phrasebank-persistence-revision')).toContainText('Rev 1');
  await expect(page.getByTestId('phrase-list')).not.toContainText(edit);
});
