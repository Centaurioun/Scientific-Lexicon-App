import { expect, test } from '@playwright/test';

test('UXP-05 academic tools expose actual task modes and read-only phrase inspection', async ({ page }) => {
  await page.goto('/writing-qa');
  await expect(page.getByRole('heading', { name: 'Manuscript & Translation Review', exact: true })).toBeVisible();
  await page.getByTestId('qa-mode-bilingual').click();
  await expect(page.getByTestId('alignment-source')).toBeVisible();
  await page.getByTestId('qa-mode-single').click();
  await expect(page.getByTestId('qa-single-textarea')).toBeVisible();
  await page.goto('/phrasebank');
  await page.getByTestId('load-synthetic-sample-btn').click();
  const row = page.getByTestId('phrase-list').locator('[data-testid^="phrase-card-"]').first();
  await row.getByRole('button', { name: /^Inspect phrase / }).click();
  const inspector = page.getByTestId('phrasebank-entry-inspector');
  await expect(inspector).toBeVisible();
  await expect(row).toHaveAttribute('data-selected', 'true');
  await expect(inspector).toContainText('Separate Phrasebank workspace');
  await inspector.getByRole('button', { name: 'Clear inspection' }).click();
  await expect(inspector).toHaveCount(0);
  await page.goto('/turkish');
  await expect(page.getByTestId('tr-analysis-scope-summary')).toBeVisible();
  await page.getByTestId('ui-locale-tr').click();
  await expect(page.getByTestId('tr-analysis-scope-summary')).toContainText('Arayüz dili');
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});
