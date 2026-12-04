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
  await expect(page.getByTestId('semantic-index-inventory-status')).toContainText(/Not yet calculated|Checking eligible records/);
  await page.getByTestId('semantic-index-check-inventory-btn').click();
  await expect(page.getByTestId('semantic-index-inventory-status')).toContainText('No eligible records');
  await expect(page.getByTestId('semantic-index-build-btn')).toBeDisabled();
  await nav.getByRole('button', { name: 'Search Preferences', exact: true }).click();
  await expect(page.getByTestId('settings-search-session-mode')).toHaveText('Session selection: Exact + lexical');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ['Local Models', 'Semantic Index', 'AI Connections', 'Search Preferences', 'Privacy & Storage', 'Advanced Diagnostics']) {
    await nav.getByRole('button', { name, exact: true }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
  }
  expect(external).toEqual([]);
});
