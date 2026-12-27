import { test, expect } from '@playwright/test';

test('saved and generic terms stay out of the initial shortlist and local review', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/library');
  await page.getByRole('button', {name: 'New concept'}).click();
  await page.locator('#editor-text-input').fill('periodontal disease');
  await page.getByRole('button', {name: 'Preview change'}).click();
  await page.getByRole('button', {name: 'Approve and save'}).click();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 1');
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill('The study investigated periodontal disease and gingival inflammation. Patients with periodontal disease exhibited gingival inflammation. Clinical attachment loss was associated with periodontal disease. Clinical attachment loss and gingival inflammation were measured in the study.');
  await page.getByRole('button', {name: 'Analyze locally'}).click();
  const list = page.getByTestId('grouped-candidate-list');
  const titles = list.locator('.review-group-title');
  await expect(titles.filter({hasText: /^gingival inflammation$/})).toHaveCount(1);
  await expect(titles.filter({hasText: /^clinical attachment loss$/i})).toHaveCount(1);
  await expect(titles.filter({hasText: /^(periodontal disease|study)$/i})).toHaveCount(0);
  await expect(titles.first()).toBeInViewport();
  expect((await list.boundingBox())!.width).toBeGreaterThan(1000);
  await page.getByTestId('discover-mode-ai-review-btn').click();
  await page.getByTestId('run-local-ai-review-btn').click();
  const review = page.getByTestId('shared-terminology-review-workbench');
  await expect(review).toContainText('gingival inflammation (×3)');
  await expect(review).not.toContainText('periodontal disease (×3)');
  await expect(review).not.toContainText('study (×2)');
});

test('local review uses the displayed second page and an empty filter never widens', async ({page}) => {
  await page.goto('/extraction');
  await page.locator('#source-text-area').fill(Array.from({length: 53}, (_, i) => `SYM${i+1}+.`).join(' '));
  await page.getByRole('button', {name:'Analyze locally'}).click();
  await page.getByTestId('group-pagination').getByRole('button',{name:'Next'}).click();
  await page.getByTestId('discover-mode-ai-review-btn').click();
  await page.getByTestId('ai-review-scope-mode-select').selectOption('current-page');
  await page.getByTestId('run-local-ai-review-btn').click();
  const review = page.getByTestId('shared-terminology-review-workbench');
  await expect(review).toContainText('SYM26+ (×1)');
  await expect(review).not.toContainText('SYM1+ (×1)');
  await page.getByTestId('discovery-options').locator('summary').first().click();
  await page.getByTestId('scientific-quality-filter-select').selectOption('academic-phrases-only');
  await page.getByTestId('ai-review-scope-mode-select').selectOption('active-filter');
  await expect(page.getByTestId('run-local-ai-review-btn')).toBeDisabled();
});
