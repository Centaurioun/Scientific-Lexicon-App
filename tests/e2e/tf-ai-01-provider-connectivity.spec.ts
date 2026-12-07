import { expect, test } from '@playwright/test';

test('P0 local SIWC status is loopback-only and exposes no browser-supplied credentials', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'AI Connections', exact: true }).click();
  await expect(page.getByTestId('local-chatgpt-connection-card')).toBeVisible();
  await expect(page.getByTestId('ai-chatgpt-oauth-token-input')).toHaveCount(0);

  const status = await page.evaluate(async () => {
    const response = await fetch('/api/ai-auth/chatgpt/status', {
      headers: { 'x-termforge-local-model-request': '1' },
      cache: 'no-store',
    });
    return { httpStatus: response.status, body: await response.json() };
  });
  expect(status.httpStatus).toBe(200);
  expect(status.body).toMatchObject({ ok: true, connection: { authenticated: false, planUsageEnabled: false } });
  expect(status.body).not.toHaveProperty('accessToken');
  expect(status.body).not.toHaveProperty('refreshToken');

  const connect = page.getByRole('button', { name: 'Continue with ChatGPT', exact: true });
  if (status.body.localRuntimeEnabled) {
    expect(status.body.localUsePathAvailable).toBe(true);
    await expect(connect).toBeEnabled();
    const callback = await page.request.get('http://localhost:3100/auth/callback?state=synthetic-no-session', {
      headers: { host: '127.0.0.1:3100' },
      maxRedirects: 0,
    });
    expect(callback.status()).toBe(303);
    expect(callback.headers().location).toBe('http://127.0.0.1:3100/settings?chatgpt=expired');
  } else {
    expect(status.body.localUsePathAvailable).toBe(false);
    await expect(connect).toBeDisabled();
  }
});
