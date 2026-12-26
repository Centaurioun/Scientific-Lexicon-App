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

  test('narrow menu exposes modal dialog semantics, traps focus, closes on Escape and retains direct Settings and Search', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const toggle = page.getByTestId('workspace-menu-toggle');
    const nav = page.getByRole('navigation', { name: 'Workspace navigation' });
    const drawerDialog = page.getByRole('dialog', { name: 'Workspace navigation' });
    const settings = page.getByTestId('settings-nav-trigger');
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(drawerDialog).toHaveCount(0);
    await expect(settings).toBeVisible();
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Discover', exact: true })).toBeHidden();

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(drawerDialog).toBeVisible();
    await expect(drawerDialog).toHaveAttribute('aria-modal', 'true');
    await expect(page.locator('main')).toHaveAttribute('inert', '');
    await expect(toggle).not.toHaveAttribute('inert', '');
    await expect(nav).toBeVisible();
    for (const [, label] of destinations) {
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
    }

    // Initial focus moves to the first visible navigation link and Tab wraps inside the open drawer.
    const firstLink = nav.getByRole('link', { name: 'Home', exact: true });
    const lastLink = nav.getByRole('link', { name: 'Settings', exact: true });
    await expect(firstLink).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(lastLink).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(firstLink).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(drawerDialog).toHaveCount(0);
    await expect(page.locator('main')).not.toHaveAttribute('inert', '');
    await expect(toggle).toBeFocused();

    // Clicking the Close toggle while open also closes the drawer, releases inert, and restores focus.
    await toggle.click();
    await expect(drawerDialog).toBeVisible();
    await expect(page.locator('main')).toHaveAttribute('inert', '');
    await toggle.click();
    await expect(drawerDialog).toHaveCount(0);
    await expect(page.locator('main')).not.toHaveAttribute('inert', '');
    await expect(toggle).toBeFocused();

    // Expanding to desktop while the drawer is open clears modal state and releases inert.
    await toggle.click();
    await expect(drawerDialog).toBeVisible();
    await expect(page.locator('main')).toHaveAttribute('inert', '');
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(drawerDialog).toHaveCount(0);
    await expect(page.locator('main')).not.toHaveAttribute('inert', '');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await page.setViewportSize({ width: 390, height: 844 });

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

  test('global scroll-padding offsets prevent sticky header and action bar from obscuring focused controls', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/library');

    const desktopPadding = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        top: parseFloat(style.scrollPaddingTop),
        bottom: parseFloat(style.scrollPaddingBottom),
        overflowX: style.overflowX,
      };
    });
    expect(desktopPadding.top).toBeGreaterThanOrEqual(64);
    expect(desktopPadding.bottom).toBeGreaterThanOrEqual(76);
    expect(desktopPadding.overflowX).toBe('clip');

    // Verify sticky header remains pinned during vertical scroll (not broken by overflow-x: hidden).
    await page.evaluate(() => {
      const spacer = document.createElement('div');
      spacer.id = 'sticky-test-spacer';
      spacer.style.height = '1600px';
      document.querySelector('main')?.appendChild(spacer);
      window.scrollTo(0, 600);
    });
    const scrolledHeaderTop = await page.evaluate(() => {
      const header = document.querySelector('.app-header');
      return header ? header.getBoundingClientRect().top : -999;
    });
    expect(scrolledHeaderTop).toBeGreaterThanOrEqual(-1);
    expect(scrolledHeaderTop).toBeLessThanOrEqual(2);
    await page.evaluate(() => {
      document.getElementById('sticky-test-spacer')?.remove();
      window.scrollTo(0, 0);
    });

    // Narrow viewports use a non-sticky top header (1rem top offset) while keeping sticky bottom bar clearance.
    await page.setViewportSize({ width: 390, height: 844 });
    const narrowPadding = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        top: parseFloat(style.scrollPaddingTop),
        bottom: parseFloat(style.scrollPaddingBottom),
      };
    });
    expect(narrowPadding.top).toBeGreaterThanOrEqual(12);
    expect(narrowPadding.top).toBeLessThanOrEqual(24);
    expect(narrowPadding.bottom).toBeGreaterThanOrEqual(76);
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
