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
  expect(typeof status.body.registrationEligibilityConfirmed).toBe('boolean');
  const eligible = status.body.localRuntimeEnabled && status.body.registrationEligibilityConfirmed;
  expect(status.body.localUsePathAvailable).toBe(eligible);
  await expect(connect).toBeEnabled({ enabled: eligible });
  if (status.body.localRuntimeEnabled) {
    const origin = new URL(page.url());
    const callbackUrl = new URL('/auth/callback?state=synthetic-no-session', origin);
    callbackUrl.hostname = 'localhost';
    const callback = await page.request.get(callbackUrl.href, {
      headers: { host: origin.host },
      maxRedirects: 0,
    });
    expect(callback.status()).toBe(303);
    expect(callback.headers().location).toBe(new URL('/settings?chatgpt=expired', origin).href);
  }
});

test('a generic response cannot stand in for a verified model test, and an empty catalogue disables testing', async ({ page }) => {
  const connection = {
    authenticated: true, planUsageEnabled: true, accountRef: 'synthetic', credentialEpoch: 1,
    models: [{ id: 'model-a', displayName: 'Model A' }, { id: 'model-b', displayName: 'Model B' }],
    modelsFetchedAt: '2026-12-01T00:00:00Z', selectedModelId: null as string | null,
    lastSuccessfulRequestIso: '2026-12-02T00:00:00Z', lastSuccessfulTestIso: null as string | null,
  };
  await page.route('**/api/ai-auth/chatgpt/status', route => route.fulfill({ json: {
    ok: true, localRuntimeEnabled: true, localUsePathAvailable: true, accounts: [], connection,
  } }));
  await page.route('**/api/ai-auth/chatgpt/test', route => {
    expect(route.request().postDataJSON()).toEqual({ modelId: 'model-b' });
    connection.selectedModelId = 'model-b';
    connection.lastSuccessfulTestIso = '2026-12-03T00:00:00Z';
    return route.fulfill({ json: { ok: true, completed: true } });
  });
  await page.route('**/api/ai-auth/chatgpt/models', route => {
    connection.models = [];
    connection.selectedModelId = null;
    connection.lastSuccessfulTestIso = null;
    return route.fulfill({ json: { ok: true, models: [] } });
  });
  await page.goto('/settings?openSettings=ai-connections');
  const card = page.getByTestId('local-chatgpt-connection-card');
  const testButton = card.getByRole('button', { name: 'Test connection' });
  await expect(card).toContainText('Not tested');
  await expect(card).not.toContainText(connection.lastSuccessfulRequestIso);
  await card.getByRole('combobox', { name: 'ChatGPT model' }).selectOption('model-b');
  await testButton.click();
  await expect(card).toContainText('Model B · 2026-12-03T00:00:00Z');
  await card.getByRole('button', { name: 'Refresh models' }).click();
  await expect(card).toContainText('No testable model');
  await expect(card).toContainText('Not tested');
  await expect(testButton).toBeDisabled();
});

test('an old callback URL cannot claim a connected account after the session ends', async ({ page }) => {
  let connected = false;
  await page.route('**/api/ai-auth/chatgpt/status', route => route.fulfill({ json: {
    ok: true, localRuntimeEnabled: true, localUsePathAvailable: true, accounts: [],
    connection: {
      authenticated: connected, planUsageEnabled: connected, accountRef: connected ? 'synthetic' : null,
      credentialEpoch: 1, models: [], selectedModelId: null, lastSuccessfulTestIso: null,
    },
  } }));
  await page.goto('/settings?chatgpt=connected');
  const card = page.getByTestId('local-chatgpt-connection-card');
  const refresh = card.getByRole('button', { name: 'Refresh status' });
  await expect(card.getByRole('button', { name: 'Continue with ChatGPT' })).toBeEnabled();
  await expect(card).not.toContainText('ChatGPT account connected.');
  connected = true;
  await page.reload();
  await expect(card).toContainText('ChatGPT account connected.');
  connected = false;
  const sharedRefresh = page.waitForRequest('**/api/ai-review/status');
  await refresh.click();
  await sharedRefresh;
  await expect(card).toContainText('Not connected');
  await expect(card).not.toContainText('ChatGPT account connected.');
});

for (const action of ['models', 'test'] as const) {
  test(`an expired plan session during ${action} clears the tested model and refreshes shared status`, async ({ page }) => {
    let expired = false;
    await page.route('**/api/ai-auth/chatgpt/status', route => route.fulfill({ json: {
      ok: true, localRuntimeEnabled: true, localUsePathAvailable: true, accounts: [],
      connection: expired
        ? { authenticated: false, planUsageEnabled: false, accountRef: null, credentialEpoch: 2, models: [] }
        : {
            authenticated: true, planUsageEnabled: true, accountRef: 'synthetic', credentialEpoch: 1,
            models: [{ id: 'model-a', displayName: 'Model A' }], selectedModelId: 'model-a',
            lastSuccessfulTestIso: '2026-12-03T00:00:00Z',
          },
    } }));
    await page.route('**/api/ai-auth/chatgpt/' + action, route => {
      expired = true;
      return route.fulfill({ status: 401, json: { ok: false, errorCode: 'CHATGPT_SIGN_IN_REQUIRED', message: 'Synthetic session expired.' } });
    });
    await page.goto('/settings?openSettings=ai-connections');
    const card = page.getByTestId('local-chatgpt-connection-card');
    await expect(card).toContainText('Model A · 2026-12-03T00:00:00Z');
    const sharedRefresh = page.waitForRequest(request => expired && request.url().endsWith('/api/ai-review/status'));
    await card.getByRole('button', { name: action === 'test' ? 'Test connection' : 'Refresh models' }).click();
    await expect(card.getByRole('alert')).toContainText('Synthetic session expired.');
    await expect(card).toContainText('Not connected');
    await expect(card).not.toContainText('Model A');
    await expect(card.getByRole('button', { name: 'Test connection' })).toHaveCount(0);
    await sharedRefresh;
  });
}
