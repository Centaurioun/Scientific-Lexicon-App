import { expect, test } from '@playwright/test';

const destinations = [
  ['/', 'Home'],
  ['/extraction', 'Discover'],
  ['/library', 'Lexicon'],
  ['/enrichment', 'Terminology Review'],
  ['/writing-qa', 'Manuscript & Translation Review'],
  ['/phrasebank', 'Phrasebank'],
  ['/turkish', 'Turkish Word Analysis'],
  ['/exchange', 'Data Management'],
  ['/settings', 'Settings'],
] as const;

test.describe('UXP-01 unified application shell', () => {
  test('all nine direct destinations have one exact active route and a left-hand desktop rail', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
    const rail = page.getByTestId('workspace-navigation-rail');
    await expect(rail).toBeVisible({ timeout: 8000 });
    await expect(nav.getByRole('link')).toHaveCount(9);
    for (const [route, label] of destinations) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toHaveAttribute('href', route);
      await nav.getByRole('link', { name: label, exact: true }).click();
      await expect.poll(() => new URL(page.url()).pathname).toBe(route);
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
      await expect(nav.getByRole('link', { name: label, exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId('global-search-trigger')).toBeVisible();
    }
    for (const width of [1440, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/library');
      await expect(rail).toBeVisible();
      const railBox = await rail.boundingBox();
      const mainBox = await page.locator('main').boundingBox();
      expect(railBox).not.toBeNull();
      expect(mainBox).not.toBeNull();
      expect(railBox!.x).toBeLessThan(8);
      expect(railBox!.width).toBeGreaterThanOrEqual(180);
      expect(railBox!.width).toBeLessThanOrEqual(260);
      expect(railBox!.height).toBeGreaterThanOrEqual(800);
      expect(mainBox!.x).toBeGreaterThanOrEqual(railBox!.x + railBox!.width - 1);
      expect(mainBox!.x + mainBox!.width).toBeLessThanOrEqual(width + 1);
    }
  });

  test('narrow menu exposes the same destinations, closes on Escape and retains direct Settings and Search', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const toggle = page.getByTestId('workspace-menu-toggle');
    const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
    const settings = page.getByTestId('settings-nav-trigger');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(settings).toBeVisible();
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Discover', exact: true })).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    for (const [, label] of destinations) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(toggle).toBeFocused();
    await toggle.click();
    await nav.getByRole('link', { name: 'Phrasebank', exact: true }).click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/phrasebank');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await settings.click();
    await expect.poll(() => new URL(page.url()).pathname).toBe('/settings');
    const main = await page.locator('main').boundingBox();
    expect(main!.x).toBeGreaterThanOrEqual(0);
    expect(main!.x + main!.width).toBeLessThanOrEqual(391);
    expect(await page.evaluate(() => document.documentElement.scrollWidth >
      document.documentElement.clientWidth)).toBe(false);
  });

  test('direct navigation and brand entry respect the existing unsaved Lexicon guard', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/library');
    await page.getByRole('button', { name: 'New concept' }).click();
    const input = page.getByLabel('Initial expression text');
    await input.fill('SYNTHETIC_UXP01_DRAFT');
    const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
    const confirm = page.getByTestId('direct-navigation-confirmation');
    for (const target of [
      nav.getByRole('link', { name: 'Discover', exact: true }),
      page.getByRole('link', { name: 'TermForge', exact: true }),
    ]) {
      await target.click();
      await expect(confirm).toBeVisible();
      await expect(page.getByTestId('global-search-dialog')).toBeHidden();
      await expect(page).toHaveURL(/\/library$/);
      await page.getByTestId('direct-navigation-stay').click();
      await expect(confirm).toBeHidden();
      await expect(input).toHaveValue('SYNTHETIC_UXP01_DRAFT');
      await expect(target).toBeFocused();
    }
    await nav.getByRole('link', { name: 'Data Management', exact: true }).click();
    await expect(confirm).toBeVisible();
    await page.getByTestId('direct-navigation-leave').click();
    await expect(page).toHaveURL(/\/exchange$/);
    await page.goto('/library');
    await expect(page.getByTestId('library-revision')).toContainText('Rev 0');
    await expect(page.getByTestId('lexicon-concept-row').filter({ hasText: 'SYNTHETIC_UXP01_DRAFT' })).toHaveCount(0);
  });
});
