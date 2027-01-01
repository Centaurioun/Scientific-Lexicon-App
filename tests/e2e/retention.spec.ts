import { expect, test } from '@playwright/test';

test('session-only extraction leaks no raw marker, explicit consent retains source, and deletion clears source/runs/pointers while preserving concepts (B5)', async ({
  page,
}) => {
  const MARKER = 'PRIVATE-SYNTHETIC-123';
  const networkPayloads: string[] = [];
  const consoleMessages: string[] = [];

  page.on('request', (req) => networkPayloads.push(`${req.url()} ${req.postData() ?? ''}`));
  page.on('console', (msg) => consoleMessages.push(msg.text()));

  // Seed the registered term through the reviewed Library workflow so the test
  // can isolate session retention from deliberate creation of an unknown phrase.
  await page.goto('/library');
  await page.getByRole('button', { name: 'New concept' }).click();
  await page.getByLabel('Initial expression text').fill('TNF-α');
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await page.getByTestId('lexicon-detailed-view').click();
  await expect(page.getByTestId('concept-card')).toHaveCount(1);
  await expect(
    page.getByTestId('concept-card').getByRole('heading', { name: 'TNF-α', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByTestId('expression-row').getByText('TNF-α', { exact: true }),
  ).toBeVisible();

  await page.goto('/extraction');
  await page
    .getByLabel('Scientific source text')
    .fill(`Patient note ${MARKER} reports elevated TNF-α levels.`);
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.getByTestId('shortlist-known').click();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    }),
  ).toBeVisible();
  // Session-only extraction cannot change the seeded canonical library.
  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');

  const retainedPanel = page.getByTestId('persisted-retained-sources-panel');
  await expect(retainedPanel.getByTestId('retained-source-row')).toHaveCount(0);

  // Reload clears session-only input
  await page.reload();
  await expect(page.getByLabel('Scientific source text')).toHaveValue('');

  // Verify zero leakage of MARKER in console or network
  expect(networkPayloads.some((p) => p.includes(MARKER))).toBe(false);
  expect(consoleMessages.some((m) => m.includes(MARKER))).toBe(false);

  // Explicit opt-in retention
  await page
    .getByLabel('Scientific source text')
    .fill(`Retained note ${MARKER} confirms TNF-α signal.`);
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.getByTestId('source-storage-options').locator('summary').first().click();
  await page.getByLabel('Source title for local retention').fill('Synthetic Retain Case');
  // Before consent/approval, no retained source row exists
  await expect(retainedPanel.getByTestId('retained-source-row')).toHaveCount(0);
  await page
    .getByLabel(/I explicitly consent to retain this source text locally in browser IndexedDB/i)
    .check();
  await page.getByRole('button', { name: 'Retain source locally' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  const retainedRow = retainedPanel.getByTestId('retained-source-row');
  await expect(retainedRow).toHaveCount(1);
  await expect(retainedRow).toHaveAttribute('data-document-id', /.+/);
  await expect(retainedRow.getByTestId('retained-source-title')).toHaveText(
    'Synthetic Retain Case',
  );
  await expect(retainedRow.getByTestId('retained-source-run-count')).toHaveText('1');

  // Explicit deletion of retained source removes document/runs while preserving concept
  await page.getByRole('button', { name: /Delete retained source Synthetic Retain Case/i }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(retainedPanel.getByTestId('retained-source-row')).toHaveCount(0);
  await expect(
    retainedPanel.getByText('No source documents are persisted in IndexedDB.', { exact: true }),
  ).toBeVisible();

  // Concept TNF-α survives in library
  await page.goto('/library');
  await page.getByTestId('lexicon-detailed-view').click();
  await expect(page.getByTestId('concept-card')).toHaveCount(1);
  await expect(
    page.getByTestId('expression-row').getByText('TNF-α', { exact: true }),
  ).toBeVisible();
});
