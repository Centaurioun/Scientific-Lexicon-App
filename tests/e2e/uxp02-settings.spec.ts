import { expect, test } from '@playwright/test';

test('UXP-02 seven categories isolate actual controls and never initiate external/model work', async ({ page }) => {
  const external: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (!url.startsWith('http://127.0.0.1:3100/') && !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url);
  });
  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  const model = page.getByTestId('local-model-install-card');
  const index = page.getByTestId('semantic-index-panel');
  await expect(page.getByTestId('global-search-settings-panel')).toHaveAttribute('data-settings-panel-kind','general');
  await expect(model).toBeHidden();
  await page.getByTestId('settings-section-local-model-settings').click();
  await expect(model).toBeVisible();
  await expect(index).toBeHidden();
  await expect(nav.getByRole('button')).toHaveCount(7);
  for (const name of ['General', 'Local Models', 'Semantic Index', 'AI Connections', 'Search Preferences', 'Privacy & Storage', 'Advanced Diagnostics']) {
    await nav.getByRole('button', { name, exact: true }).click();
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(nav.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.getByTestId('settings-safe-diagnostics')).toBeVisible();
  await nav.getByRole('button', { name: 'Semantic Index', exact: true }).click();
  await expect(index).toBeVisible();
  await expect(model).toBeHidden();
  await expect(page.getByTestId('semantic-index-build-btn')).toBeDisabled();
  await expect(page.getByTestId('semantic-index-inventory-status')).toContainText(/Not yet calculated|Checking eligible records|No eligible records/);
  await page.getByTestId('semantic-index-check-inventory-btn').click();
  await expect(page.getByTestId('semantic-index-inventory-status')).toContainText('No eligible records');
  await expect(page.getByTestId('semantic-index-build-btn')).toBeDisabled();
  await nav.getByRole('button', { name: 'Search Preferences', exact: true }).click();
  await expect(page.getByTestId('settings-search-session-mode')).toHaveText('Session selection: Exact + lexical');
  await page.getByTestId('global-search-trigger').click();
  await expect(page.getByTestId('global-search-semantic-toggle')).toBeDisabled();
  const readiness = await page.getByTestId('global-search-readiness').getAttribute('data-readiness');
  await expect(page.getByTestId('settings-search-readiness')).toHaveAttribute('data-readiness',readiness!);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ['Local Models', 'Semantic Index', 'AI Connections', 'Search Preferences', 'Privacy & Storage', 'Advanced Diagnostics']) {
    await nav.getByRole('button', { name, exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  }
  expect(external).toEqual([]);
});


test('UXP-02 reconciles a nonempty approved Lexicon without installing or loading a model', async ({ page }) => {
  await page.goto('/library');
  await page.getByRole('button', { name: 'New concept' }).click();
  await page.getByLabel('Initial expression text').fill('TNF-α');
  await page.getByLabel('Language', { exact: true }).selectOption('en');
  await page.getByLabel('Role', { exact: true }).selectOption('preferred');
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 1');
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Semantic Index', exact: true }).click();
  await page.getByTestId('semantic-index-check-inventory-btn').click();
  await expect(page.getByTestId('semantic-index-inventory-status')).toHaveText('0/2 eligible records indexed');
  const coverage = page.getByTestId('semantic-index-coverage');
  await expect(coverage.locator('.settings-index-row').filter({ hasText: 'Concepts' })).toContainText('0/1');
  await expect(coverage.locator('.settings-index-row').filter({ hasText: 'Expressions' })).toContainText('0/1');
  await expect(page.getByTestId('semantic-index-build-btn')).toBeDisabled();
  await page.goto('/library');
  await expect(page.getByTestId('library-revision')).toContainText('Rev 1');
});
