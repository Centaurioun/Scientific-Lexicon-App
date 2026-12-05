import { expect, test } from '@playwright/test';

test('UXP-07 all workspaces mount at three viewport widths without moving main under the navigation rail', async ({ page }) => {
  test.setTimeout(120_000);
  const routes = ['/', '/extraction', '/library', '/enrichment', '/writing-qa', '/phrasebank', '/turkish', '/exchange', '/settings'];
  const external: string[] = [];
  const pageErrors: string[] = [];
  const appOrigin = new URL(String(test.info().project.use.baseURL)).origin;
  page.on('request', request => {
    const url = new URL(request.url());
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin !== appOrigin) external.push(url.origin);
  });
  page.on('pageerror', error => pageErrors.push(String(error)));
  for (const route of routes) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(route);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();
    for (const width of [1440,1280,390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(async () => {
        const main = await page.locator('main').boundingBox();
        if (!main) return false;
        const rail = width >= 1100 ? await page.getByTestId('workspace-navigation-rail').boundingBox() : null;
        return main.x >= (rail ? rail.x + rail.width - 1 : 0) && main.x + main.width <= width + 1;
      }, { message: route + ' main containment at ' + width }).toBe(true);
      await expect(page.getByTestId('global-search-trigger')).toBeVisible();
    }
  }
  expect(pageErrors).toEqual([]);
  expect(external).toEqual([]);
});
