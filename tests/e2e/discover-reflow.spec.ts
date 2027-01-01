import { expect, test, type Page } from '@playwright/test';

async function openResults(page: Page, locale: 'en' | 'tr') {
  await page.goto('/extraction');
  if (locale === 'tr') await page.getByTestId('ui-locale-tr').click();
  await page.locator('#source-text-area').fill('SYM1+. SYM2+.');
  await page.getByRole('button', {name: locale === 'tr' ? /yerel.*analiz/i : 'Analyze locally'}).click();
}

for (const locale of ['en', 'tr'] as const) {
  test(`Discover fits occurrence evidence and actions on a phone (${locale})`, async ({ page }) => {
    await page.setViewportSize({width: 390, height: 900});
    await openResults(page, locale);
    const group = page.getByTestId('review-group-card').first();
    await group.getByTestId('review-group-toggle').press('Enter');
    const detail = group.getByTestId('review-group-detail');
    const stage = detail.getByTestId('stage-concept-btn').first();
    await expect(stage).toBeVisible();
    const table = detail.locator('.table-wrap').first();
    expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await stage.focus();
    await expect(stage).toBeInViewport({ratio: 1});
    expect(await table.evaluate(el => el.scrollLeft)).toBe(0);
  });

  test(`Discover keeps a keyboard selection in view as bulk tools wrap (${locale})`, async ({ page }) => {
    await page.setViewportSize({width: 640, height: 450});
    await openResults(page, locale);
    const checkbox = page.getByTestId('select-review-group-SYM1+');
    await checkbox.focus();
    await checkbox.evaluate(el => el.scrollIntoView({block: 'end'}));
    await page.keyboard.press('Space');
    await expect(checkbox).toBeChecked();
    await expect(checkbox).toBeFocused();
    await expect(checkbox).toBeInViewport({ratio: 1});
  });
}
