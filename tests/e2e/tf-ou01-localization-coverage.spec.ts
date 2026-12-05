import { expect, test } from '@playwright/test';

test('Discover advanced copy and saved processing status follow locale without replacing the draft', async ({ page }) => {
  await page.goto('/extraction');
  await page.getByTestId('toggle-advanced-settings-btn').click();
  await page.getByLabel('Scientific source text', { exact: true }).fill('SYNTHETIC_B06B_CD4+ p53');
  const occurrenceLimit = page.locator('#processing-max-occurrences');
  await occurrenceLimit.fill('1234');
  await page.getByRole('button', { name: 'Save processing limits' }).click();
  await expect(page.getByRole('status')).toContainText('Processing limits saved for this browser only.');
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.getByRole('heading', { name: 'İşleme sınırları' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('İşleme sınırları yalnızca bu tarayıcı için kaydedildi.');
  await expect(page.locator('#grouped-view-toggle')).toHaveAccessibleName(/Kompakt benzersiz inceleme grupları/);
  await expect(page.locator('#english-advisory-morphology-toggle')).toHaveAccessibleName(/p53\/P53.*CD4\+\/CD4\+\+/);
  await expect(occurrenceLimit).toHaveValue('1234');
  await expect(page.getByLabel('Bilimsel kaynak metin', { exact: true })).toHaveValue('SYNTHETIC_B06B_CD4+ p53');
  await page.getByTestId('ui-locale-en').click();
  await expect(page.getByRole('status')).toContainText('Processing limits saved for this browser only.');
  await expect(page.getByLabel('Scientific source text', { exact: true })).toHaveValue('SYNTHETIC_B06B_CD4+ p53');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});
