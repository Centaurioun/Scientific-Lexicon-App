import { expect, test } from '@playwright/test';

test.describe('Accessibility: native button triggers and keyboard SVG controls', () => {
  test('supports keyboard row selection across all Turkish result tabs and localized pagination labels', async ({
    page,
  }) => {
    await page.goto('/turkish');

    await page.getByTestId('tr-enable-demo-btn').click();
    await page.getByTestId('tr-load-fixture-btn').click();
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();

    // Verify localized pagination aria-labels in English (default) and Turkish
    await page.getByTestId('ui-locale-en').click();
    const prevEn = page.getByRole('button', { name: 'Previous page', exact: true });
    const nextEn = page.getByRole('button', { name: 'Next page', exact: true });
    await expect(prevEn).toBeVisible();
    await expect(nextEn).toBeVisible();
    await expect(prevEn.locator('span[aria-hidden="true"]')).toHaveText('←');
    await expect(nextEn.locator('span[aria-hidden="true"]')).toHaveText('→');

    await page.getByTestId('ui-locale-tr').click();
    await expect(page.getByRole('button', { name: 'Önceki sayfa', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sonraki sayfa', exact: true })).toBeVisible();
    await page.getByTestId('ui-locale-en').click();

    // Combined tab: native button with aria-pressed responds to Space/Enter
    const combinedButtons = page.locator('[data-testid="tr-results-section"] tbody tr td:first-child button');
    await expect(combinedButtons.first()).toBeVisible();
    const secondCombinedBtn = combinedButtons.nth(1);
    const secondCombinedSurface = (await secondCombinedBtn.innerText()).trim();
    await secondCombinedBtn.focus();
    await page.keyboard.press('Enter');
    await expect(secondCombinedBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tr-observed-surface')).toContainText(secondCombinedSurface);

    // Exact tab: native button selects row via Space
    await page.getByTestId('tr-tab-exact').click();
    const exactBtn = page.locator('[data-testid="tr-results-section"] tbody tr td:first-child button').first();
    const exactSurface = (await exactBtn.innerText()).trim();
    await exactBtn.focus();
    await page.keyboard.press('Space');
    await expect(exactBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tr-observed-surface')).toContainText(exactSurface);

    // Morphology tab: native button selects row via Enter
    await page.getByTestId('tr-tab-morphology').click();
    const morphBtn = page.locator('[data-testid="tr-results-section"] tbody tr td:first-child button').first();
    const morphSurface = (await morphBtn.innerText()).trim();
    await morphBtn.focus();
    await page.keyboard.press('Enter');
    await expect(morphBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tr-observed-surface')).toContainText(morphSurface);

    // Unknown tab: native button selects row via Space
    await page.getByTestId('tr-tab-unknown').click();
    const unknownBtn = page.locator('[data-testid="tr-results-section"] tbody tr td:first-child button').first();
    const unknownSurface = (await unknownBtn.innerText()).trim();
    await unknownBtn.focus();
    await page.keyboard.press('Space');
    await expect(unknownBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('tr-observed-surface')).toContainText(unknownSurface);
  });

  test('supports keyboard selection in Writing QA grouped and flat table views without nested-control conflicts', async ({
    page,
  }) => {
    await page.goto('/writing-qa');
    await page.getByTestId('toggle-synthetic-termbase-btn').click();
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();

    // Grouped view (default): native <button> responds to Enter and Space and updates aria-pressed
    const groupedHomonymBtn = page.getByTestId('qa-finding-row-ambiguous-homonym').first();
    await expect(groupedHomonymBtn).toBeVisible();
    expect(await groupedHomonymBtn.evaluate((el) => el.tagName)).toBe('BUTTON');
    await groupedHomonymBtn.focus();
    await page.keyboard.press('Enter');
    await expect(groupedHomonymBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('plaque');

    const groupedProtBtn = page.getByTestId('qa-finding-row-protected-expression-review').first();
    await groupedProtBtn.focus();
    await page.keyboard.press('Space');
    await expect(groupedProtBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(groupedHomonymBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('pericementum');

    // Switch to flat table view
    await page.getByTestId('qa-findings-table-toggle').click();

    const homonymRow = page.getByTestId('qa-finding-row-ambiguous-homonym').first();
    const homonymBtn = homonymRow.locator('button').first();
    await expect(homonymBtn).toBeVisible();
    await homonymBtn.focus();
    await page.keyboard.press('Enter');
    await expect(homonymBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('plaque');

    // Pointer click on another row's non-button cell still selects it
    const protRow = page.getByTestId('qa-finding-row-protected-expression-review').first();
    await protRow.locator('td').nth(2).click();
    await expect(protRow.locator('button').first()).toHaveAttribute('aria-pressed', 'true');
    await expect(homonymBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('pericementum');
  });

  test('supports keyboard selection of ReviewGroupCard via native title button and isolates sibling controls', async ({
    page,
  }) => {
    await page.goto('/extraction');
    await page
      .getByLabel('Scientific source text')
      .fill('Periodontal ligament stem cells express TNF-α and CD4+ markers.');
    await page.getByRole('button', { name: 'Analyze locally' }).click();

    const tnfCard = page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    });
    await expect(tnfCard).toBeVisible();

    const titleBtn = tnfCard.locator('button.review-group-title-btn');
    await expect(titleBtn).toBeVisible();
    await expect(titleBtn).toHaveText('TNF-α');
    await titleBtn.focus();
    await page.keyboard.press('Enter');

    await expect(titleBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(tnfCard).toHaveClass(/selected/);
    await expect(tnfCard).toHaveAttribute('data-expanded', 'false');

    // Sibling checkbox toggles independently without expanding the card
    const checkbox = tnfCard.locator('input[type="checkbox"]').first();
    if ((await checkbox.count()) > 0) {
      await checkbox.focus();
      await page.keyboard.press('Space');
      await expect(checkbox).toBeChecked();
      await expect(tnfCard).toHaveAttribute('data-expanded', 'false');
    }

    // Sibling Inspect/Hide toggle operates independently via keyboard Enter
    const toggleBtn = tnfCard.getByTestId('review-group-toggle');
    await toggleBtn.focus();
    await page.keyboard.press('Enter');
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(tnfCard).toHaveAttribute('data-expanded', 'true');
    await page.keyboard.press('Space');
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(tnfCard).toHaveAttribute('data-expanded', 'false');
  });

  test('exposes accessible SVG graph name, keyboard-focusable nodes, and AA contrast in ConceptGraphPanel', async ({
    page,
  }) => {
    await page.goto('/library');

    for (const term of ['p53', 'TNF-α']) {
      await page.getByRole('button', { name: 'New concept' }).click();
      await page.getByLabel('Initial expression text').fill(term);
      await page.getByRole('button', { name: 'Preview change' }).click();
      await page.getByRole('button', { name: 'Approve and save' }).click();
    }
    await expect(page.getByTestId('library-revision')).toContainText('Rev 2');

    await page.getByTestId('lexicon-tab-graph').click();
    await expect(page.getByTestId('lexicon-concept-graph-panel')).toBeVisible();

    const svg = page.getByTestId('concept-graph-svg');
    await expect(svg).toHaveAttribute('role', 'group');
    await expect(svg).toHaveAttribute('aria-label', 'Scientific Concept Graph');
    await expect(svg.locator('title')).toHaveText('Scientific Concept Graph');

    const nodes = svg.locator('g.concept-graph-node');
    await expect(nodes).toHaveCount(2);

    const p53Node = svg.locator('g.concept-graph-node[aria-label="p53"]');
    const tnfNode = svg.locator('g.concept-graph-node[aria-label="TNF-α"]');
    await expect(p53Node).toHaveAttribute('role', 'button');
    await expect(p53Node).toHaveAttribute('tabindex', '0');

    // Select p53 node with Enter
    await p53Node.focus();
    await page.keyboard.press('Enter');
    await expect(p53Node).toHaveAttribute('aria-pressed', 'true');
    await expect(tnfNode).toHaveAttribute('aria-pressed', 'false');

    // Select TNF-α node with Space
    await tnfNode.focus();
    await page.keyboard.press('Space');
    await expect(tnfNode).toHaveAttribute('aria-pressed', 'true');
    await expect(p53Node).toHaveAttribute('aria-pressed', 'false');

    // Verify upgraded AA amber marker and legend colors
    await expect(svg.locator('#arrow-proposed path')).toHaveAttribute('fill', '#b45309');
    const html = await page.getByTestId('lexicon-concept-graph-panel').innerHTML();
    expect(html).not.toContain('#d97706');
    expect(html).not.toContain('#94a3b8');
  });
});
