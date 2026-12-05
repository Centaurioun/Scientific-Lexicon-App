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

test('B04 manuscript input is primary; file admission is bounded to exact project test examples',async ({page})=>{
  await page.goto('/writing-qa');
  const input=page.getByTestId('qa-single-textarea');
  await expect(input).toBeVisible();
  await expect(page.getByTestId('qa-advanced-options')).not.toHaveAttribute('open','');
  await input.fill('SYNTHETIC_B04_p53');
  await page.getByTestId('qa-file-single').setInputFiles({name:'unapproved.txt',mimeType:'text/plain',buffer:Buffer.from('not an approved fixture')});
  await expect(page.getByTestId('qa-file-single-notice')).toBeVisible();
  await expect(input).toHaveValue('SYNTHETIC_B04_p53');
  await page.getByTestId('ui-locale-tr').click();
  await expect(input).toHaveValue('SYNTHETIC_B04_p53');
  await expect(page.getByTestId('run-qa-btn')).toHaveText('Makale incelemesini çalıştır');
  await page.getByTestId('qa-mode-bilingual').click();
  await expect(page.getByTestId('qa-file-source')).toBeVisible();
  await expect(page.getByTestId('qa-file-target')).toBeVisible();
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 0');
  await page.getByTestId('qa-mode-single').click();
  await expect(input).toHaveValue('SYNTHETIC_B04_p53');
});

test('approved downloaded test examples round-trip and alignment drafts survive task and locale switches',async({page})=>{
  await page.goto('/writing-qa');
  const downloadPromise=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download exact test example',exact:true}).click();
  const download=await downloadPromise;
  const path=await download.path();expect(path).not.toBeNull();
  // Playwright temporary download paths have no original extension; retain exact filename.
  const {readFile}=await import('node:fs/promises');
  await page.getByTestId('qa-file-single').setInputFiles({name:download.suggestedFilename(),mimeType:'text/markdown',buffer:await readFile(path!)});
  await expect(page.getByTestId('qa-file-single-notice')).toContainText('Approved test example loaded');
  await expect(page.getByTestId('qa-results-section')).toHaveCount(0);
  await page.getByTestId('qa-mode-bilingual').click();
  await page.getByTestId('alignment-source').fill('Synthetic English paragraph.');
  await page.getByTestId('alignment-target').fill('Kurgusal Türkçe paragraf.');
  await page.getByTestId('qa-mode-single').click();
  await page.getByTestId('ui-locale-tr').click();
  await page.getByTestId('qa-mode-bilingual').click();
  await expect(page.getByTestId('alignment-source')).toHaveValue('Synthetic English paragraph.');
  await expect(page.getByTestId('alignment-target')).toHaveValue('Kurgusal Türkçe paragraf.');
  await page.getByTestId('clear-session-btn').click();
  await page.getByTestId('qa-mode-bilingual').click();
  await expect(page.getByTestId('alignment-source')).toHaveValue('');
  await expect(page.getByTestId('alignment-target')).toHaveValue('');
  await expect(page.getByTestId('header-revision')).toHaveText('Rev 0');
});
