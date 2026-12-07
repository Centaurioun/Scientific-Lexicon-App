import { expect, test } from '@playwright/test';

test('Settings sections stay selected during the live dev session', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/settings');

  const panel = page.getByTestId('global-search-settings-panel');
  const sections = [
    'general',
    'local-model-settings',
    'semantic-index',
    'ai-connection-settings',
    'search-preferences',
    'privacy-storage',
    'advanced-diagnostics',
  ];

  for (const section of sections) {
    await page.getByTestId(`settings-section-${section}`).click();
    await expect(panel).toHaveAttribute('data-settings-panel-kind', section);
    await page.waitForTimeout(5_500);
    await expect(panel).toHaveAttribute('data-settings-panel-kind', section);
  }
});
