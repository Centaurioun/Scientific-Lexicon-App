import { expect, test } from '@playwright/test';

test('UXP-04 keeps one run across research, reading and display-only filters', async ({ page }) => {
  await page.goto('/extraction');
  const advanced = page.getByTestId('toggle-advanced-settings-btn');
  await expect(advanced).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByRole('heading', { name: 'Processing limits' })).toBeHidden();
  await page.getByLabel('English scientific source text').fill('Periodontal ligament cells express TNF-α and CD4+.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  const total = page.getByTestId('occurrence-total');
  await expect(total).toBeVisible();
  const occurrences = await total.innerText();
  await expect(page.getByTestId('discover-invalidation-warning')).toBeVisible();
  const workbench = page.getByTestId('discover-review-workbench');
  await expect(workbench).toHaveAttribute('data-layout', 'research');
  await page.getByTestId('discover-mode-reading-btn').click();
  await expect(workbench).toHaveAttribute('data-layout', 'reading');
  await expect(total).toHaveText(occurrences);
  await page.getByTestId('discover-layout-research-btn').click();
  await expect(workbench).toHaveAttribute('data-layout', 'research');
  await page.getByTestId('discover-top-n-select').selectOption('50');
  await expect(total).toHaveText(occurrences);
  await expect(page.getByTestId('discover-review-scope')).toContainText('0 selected');
  await page.getByLabel('English scientific source text').fill('Revised synthetic passage.');
  await expect(total).toHaveCount(0);
  await expect(workbench).toHaveCount(0);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});
