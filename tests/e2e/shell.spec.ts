import { expect, test } from '@playwright/test';

test('application shell exposes workspace destinations and sends no document data', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(`${request.url()} ${request.postData() ?? ''}`));

  await page.goto('/');

  await expect(
    page.getByRole('heading', { name: 'Work with scientific language', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Workspace navigation' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Lexicon', exact: true })).toHaveAttribute('href', '/library');
  await expect(page.getByRole('link', { name: 'Discover', exact: true })).toHaveAttribute('href', '/extraction');
  await expect(page.getByRole('link', { name: 'Manuscript & Translation Review', exact: true })).toHaveAttribute('href', '/writing-qa');
  await expect(page.getByRole('link', { name: 'Data Management', exact: true })).toHaveAttribute('href', '/exchange');

  // Verify keyboard-accessible skip-to-main-link explicitly while keeping route links strictly whitelisted.
  const skipLink = page.getByTestId('skip-to-main-link');
  await expect(skipLink).toHaveCount(1);
  await expect(skipLink).toHaveAttribute('href', '#main-workspace');
  await skipLink.focus();
  await expect(skipLink).toBeFocused();
  await skipLink.press('Enter');
  await expect(page.locator('#main-workspace')).toBeVisible();

  // Direct route links expose all supported routes from the hub overview (excluding the skip anchor).
  const routeHrefs = await page.getByRole('link').evaluateAll((els) =>
    els
      .filter((el) => el.getAttribute('data-testid') !== 'skip-to-main-link')
      .map((el) => el.getAttribute('href') ?? ''),
  );
  expect(routeHrefs.length).toBeGreaterThan(0);
  for (const href of routeHrefs) {
    expect([
      '/',
      '/library',
      '/extraction',
      '/exchange',
      '/enrichment',
      '/phrasebank',
      '/writing-qa',
      '/turkish',
      '/settings',
    ]).toContain(href);
  }

  expect(requests.some((request) => request.includes('TERMFORGE_SYNTHETIC_DOCUMENT_MARKER'))).toBe(false);
  expect(requests.filter((request) => !request.startsWith('http://127.0.0.1:3100'))).toEqual([]);
});

