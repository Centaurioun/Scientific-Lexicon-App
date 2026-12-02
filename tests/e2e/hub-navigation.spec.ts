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

test('four task hubs retain direct access to all eight existing routes', async ({ page }) => {
  await page.goto('/');
  for (const [name, href] of [
    ['Discover', '/extraction'],
    ['Lexicon', '/library'],
    ['Academic Studio', '/writing-qa'],
    ['Data & Recovery', '/exchange'],
  ] as const) {
    await expect(page.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  }

  for (const route of legacyRoutes) {
    await page.goto(route);
    await expect(page).toHaveURL(new RegExp(`${route.replaceAll('/', '\\/')}$`));
    await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible();
  }
});
