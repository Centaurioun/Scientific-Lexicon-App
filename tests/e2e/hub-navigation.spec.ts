import { expect, test } from '@playwright/test';

const legacyRoutes = [
  '/',
  '/library',
  '/extraction',
  '/exchange',
  '/enrichment',
  '/phrasebank',
  '/writing-qa',
  '/turkish',
];

test('unified navigation retains direct access to all previous routes', async ({ page }) => {
  await page.goto('/');
  for (const [name, href] of [
    ['Discover', '/extraction'],
    ['Lexicon', '/library'],
    ['Manuscript & Translation Review', '/writing-qa'],
    ['Data Management', '/exchange'],
  ] as const) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  }

  for (const route of legacyRoutes) {
    await page.goto(route);
    await expect(page).toHaveURL(new RegExp(`${route.replaceAll('/', '\\/')}$`));
    await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible();
  }
});
