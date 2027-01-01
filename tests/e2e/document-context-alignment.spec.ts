import { expect, test } from '@playwright/test';

test('shares an extraction document explicitly with Turkish analysis in session memory', async ({ page }) => {
  const source = 'αβ TNF-α appears in this synthetic source.';
  await page.goto('/extraction');
  await page.getByLabel('Scientific source text').fill(source);
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await expect(page.getByTestId('review-group-card').first()).toBeVisible();
  await page.getByTestId('discover-review-details').locator('summary').click();
  await page.getByRole('button', { name: 'Select as source document for Academic Studio' }).click();
  await page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('link', { name: 'Turkish Word Analysis', exact: true }).click();
  await page.getByRole('button', { name: /Use shared document/ }).click();
  await expect(page.getByTestId('tr-text-input')).toHaveValue(source);
});

test('keeps heuristic bilingual alignments reviewable and sends only reviewed groups to QA', async ({ page }) => {
  await page.goto('/writing-qa');
  await page.getByTestId('qa-mode-bilingual').click();
  await page.getByTestId('alignment-source').fill('English first.\n\nEnglish second.');
  await page.getByTestId('alignment-target').fill('Türkçe ilk.');
  await page.getByRole('button', { name: 'Propose paragraph alignment' }).click();
  await expect(page.getByTestId('alignment-alignment-0')).toContainText('heuristic');
  await expect(page.getByTestId('alignment-alignment-1')).toContainText('unmatched');
  await page.getByTestId('alignment-alignment-0').getByRole('button', { name: 'Review pair' }).click();
  await page.getByRole('button', { name: /Use reviewed pairs in bilingual QA \(1\)/ }).click();
  await expect(page.getByLabel('Source language (en)', { exact: true })).toHaveCount(1);
  await expect(page.getByLabel('Source language (en)', { exact: true })).toHaveValue('English first.');
  await expect(page.getByLabel('Target language (tr)', { exact: true })).toHaveCount(1);
  await expect(page.getByLabel('Target language (tr)', { exact: true })).toHaveValue('Türkçe ilk.');
});

test('keeps the bilingual alignment controls within a mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/writing-qa');
  await page.getByTestId('qa-mode-bilingual').click();
  await page.getByTestId('alignment-source').focus();
  await page.keyboard.type('English paragraph.');
  await expect(page.getByTestId('alignment-source')).toHaveValue('English paragraph.');
  const widths = await page.evaluate(() => ({ viewport: document.documentElement.clientWidth, content: document.documentElement.scrollWidth }));
  expect(widths.content).toBeLessThanOrEqual(widths.viewport);
});
