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

test('Settings recovers from incomplete provider status without a page reload', async ({ page }) => {
  await page.route('**/api/ai-review/status', route => route.fulfill({ json: { providers: {} } }));
  await page.goto('/settings');
  await page.getByTestId('settings-section-ai-connection-settings').click();
  const refresh = page.getByTestId('ai-refresh-provider-status-btn');
  await expect(refresh).toBeEnabled();
  const card = page.getByTestId('ai-provider-status-card-gemini');
  await expect(card).toHaveCount(0);
  await page.unroute('**/api/ai-review/status');
  await refresh.click();
  await expect(card).toBeVisible();
});

test('a stalled capability check releases Refresh and allows retry', async ({ page }) => {
  test.setTimeout(45_000);
  // Leave the intercepted request pending until the client aborts it.
  await page.route('**/api/ai-review/status', () => {});
  await page.goto('/settings');
  await page.getByTestId('settings-section-ai-connection-settings').click();
  const refresh = page.getByTestId('ai-refresh-provider-status-btn');
  await expect(refresh).toBeDisabled();
  await expect(refresh).toBeEnabled({ timeout: 20_000 });
  await page.unroute('**/api/ai-review/status');
  await refresh.click();
  await expect(page.getByTestId('ai-provider-status-card-gemini')).toBeVisible();
});

test('malformed local status cannot advertise a connected account', async ({ page }) => {
  await page.route('**/api/ai-auth/chatgpt/status', route => route.fulfill({ json: {
    ok: true, localRuntimeEnabled: true, localUsePathAvailable: true, accounts: [],
    connection: { authenticated: 'false', planUsageEnabled: true, models: [null] },
  } }));
  await page.goto('/settings');
  await page.getByTestId('settings-section-ai-connection-settings').click();
  const card = page.getByTestId('local-chatgpt-connection-card');
  await expect(card.getByRole('alert')).toBeVisible();
  await expect(card).not.toContainText('Signed in');
  await expect(card.getByRole('button', { name: 'Continue with ChatGPT' })).toBeDisabled();
  await page.unroute('**/api/ai-auth/chatgpt/status');
  await card.getByRole('button', { name: 'Refresh status' }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
});
