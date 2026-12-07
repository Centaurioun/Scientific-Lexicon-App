import { expect, test } from '@playwright/test';

test.describe('UXP-00 centralized Settings pilot', () => {
  test('opens actual local and external controls from a direct Settings entry without external transfer', async ({ page }) => {
    const external: string[] = [];
    page.on('request', request => {
      const url = request.url();
      if (!url.startsWith('http://127.0.0.1:3100/') &&
          !url.startsWith('data:') && !url.startsWith('blob:')) external.push(url);
    });
    await page.goto('/');
    await page.getByTestId('settings-nav-trigger').click({ timeout: 8_000 });
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await expect(page.getByTestId('global-search-settings-panel')).toHaveAttribute('data-settings-panel-kind','general');
    await page.getByTestId('settings-section-local-model-settings').click();
    await expect(page.getByTestId('local-model-install-card')).toBeVisible();
    await expect(page.getByTestId('semantic-index-panel')).toBeHidden();
    await page.getByRole('button', { name: 'Semantic Index', exact: true }).click();
    await expect(page.getByTestId('semantic-index-panel')).toBeVisible();
    await expect(page.getByTestId('local-model-install-card')).toBeHidden();
    await page.getByRole('button', { name: 'AI Connections', exact: true }).click();
    const token = page.getByTestId('ai-caller-access-token-input');
    await expect(token).toBeVisible();
    await expect(page.getByTestId('local-chatgpt-connection-card')).toBeVisible();
    await expect(page.getByTestId('ai-chatgpt-oauth-token-input')).toHaveCount(0);
    await token.fill('SYNTHETIC_TEST_TOKEN_NOT_A_SECRET');
    expect(page.url()).not.toContain('SYNTHETIC_TEST_TOKEN');
    await page.reload();
    await page.getByRole('button', { name: 'AI Connections', exact: true }).click();
    await expect(page.getByTestId('ai-caller-access-token-input')).toHaveValue('');
    expect(external).toEqual([]);
  });

  test('local and AI Settings remain reachable by direct categories, not terminology search', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('settings-nav-trigger').click();
    for (const [heading, expected] of [['Local Models','local-model-install-card'],['AI Connections','ai-caller-access-token-input']]) {
      await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:heading,exact:true}).click();
      await expect(page.getByTestId(expected)).toBeVisible();
      await page.getByTestId('global-search-trigger').click();
      await page.getByTestId('global-search-input').fill(heading);
      await expect(page.getByTestId('global-search-option')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('heading',{name:heading,exact:true})).toBeVisible();
    }
  });

  test('direct Settings warns about unsaved Lexicon work without opening the search dialog', async ({ page }) => {
    await page.goto('/library');
    await page.getByRole('button', { name: 'New concept' }).click();
    const input = page.getByLabel('Initial expression text');
    await input.fill('SYNTHETIC_UXP00_UNSAVED');
    const trigger = page.getByTestId('settings-nav-trigger');
    await trigger.click({ timeout: 8_000 });
    const confirm = page.getByTestId('direct-navigation-confirmation');
    await expect(confirm).toBeVisible();
    await expect(page.getByTestId('global-search-dialog')).toBeHidden();
    await expect(page).toHaveURL(/\/library$/);
    await page.getByTestId('direct-navigation-stay').click();
    await expect(confirm).toBeHidden();
    await expect(input).toHaveValue('SYNTHETIC_UXP00_UNSAVED');
    await expect(trigger).toBeFocused();

    await trigger.click();
    await expect(confirm).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    await expect(input).toHaveValue('SYNTHETIC_UXP00_UNSAVED');
    await expect(trigger).toBeFocused();

    await trigger.click();
    await page.getByTestId('direct-navigation-leave').click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.goto('/library');
    await expect(page.getByTestId('library-revision')).toContainText('Rev 0');
    await expect(page.getByTestId('lexicon-concept-row').filter({ hasText: 'SYNTHETIC_UXP00_UNSAVED' })).toHaveCount(0);
  });

  test('Settings is reachable from every previous workspace and fits the narrow viewport', async ({ page }) => {
    for (const route of ['/', '/extraction', '/library', '/enrichment',
      '/writing-qa', '/phrasebank', '/turkish', '/exchange']) {
      await page.goto(route);
      await expect(page.getByTestId('settings-nav-trigger')).toBeVisible({ timeout: 8_000 });
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('settings-nav-trigger').click();
    await expect(page).toHaveURL(/\/settings$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth >
      document.documentElement.clientWidth)).toBe(false);
  });
});
