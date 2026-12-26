import { expect, test } from '@playwright/test';

test.describe('Accessibility: shared row/card primitives and Concept Graph node list', () => {
  test('supports localized pagination labels and keyboard row selection across all Turkish result tabs', async ({
    page,
  }) => {
    await page.goto('/turkish');

    await page.getByTestId('tr-enable-demo-btn').click();
    await page.getByTestId('tr-load-fixture-btn').click();
    await page.getByTestId('tr-run-btn').click();
    await expect(page.getByTestId('tr-results-section')).toBeVisible();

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

    const combinedRows = page.locator('[data-testid="tr-results-section"] tbody tr');
    await expect(combinedRows.first()).toBeVisible();
    const secondCombinedBtn = combinedRows.nth(1).locator('td:first-child button');
    const secondCombinedSurface = (await secondCombinedBtn.innerText()).trim();
    await secondCombinedBtn.focus();
    await page.keyboard.press('Enter');
    await expect(secondCombinedBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(combinedRows.nth(1)).toHaveClass(/row-selected/);
    await expect(page.getByTestId('tr-observed-surface')).toContainText(secondCombinedSurface);

    for (const [tabId, key] of [
      ['exact', 'Space'],
      ['morphology', 'Enter'],
      ['unknown', 'Space'],
    ] as const) {
      await page.getByTestId(`tr-tab-${tabId}`).click();
      const firstRow = page.locator('[data-testid="tr-results-section"] tbody tr').first();
      const firstBtn = firstRow.locator('td:first-child button');
      const surface = (await firstBtn.innerText()).trim();
      await firstBtn.focus();
      await page.keyboard.press(key);
      await expect(firstBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(firstRow).toHaveClass(/row-selected/);
      await expect(page.getByTestId('tr-observed-surface')).toContainText(surface);
    }
  });

  test('synchronizes selection, aria-pressed, and highlights between Writing QA Grouped and Table views', async ({
    page,
  }) => {
    await page.goto('/writing-qa');
    await page.getByTestId('toggle-synthetic-termbase-btn').click();
    await page.getByTestId('load-synthetic-single-btn').click();
    await page.getByTestId('run-qa-btn').click();
    await expect(page.getByTestId('qa-results-section')).toBeVisible();

    // Grouped view: native button InteractiveCardHeader selection via keyboard
    await page.getByTestId('qa-findings-grouped-toggle').click();
    const groupedHomonymBtn = page.getByTestId('qa-finding-row-ambiguous-homonym').first();
    await expect(groupedHomonymBtn).toBeVisible();
    await groupedHomonymBtn.focus();
    await page.keyboard.press('Enter');
    await expect(groupedHomonymBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('plaque');

    // Switch to Table view: selection and aria-pressed remain synchronized
    await page.getByTestId('qa-findings-table-toggle').click();
    const tableHomonymRow = page.getByTestId('qa-finding-row-ambiguous-homonym').first();
    await expect(tableHomonymRow).toHaveClass(/row-selected/);
    await expect(tableHomonymRow.locator('button').first()).toHaveAttribute('aria-pressed', 'true');

    // Pointer click on a non-button cell in another row selects it cleanly
    const tableProtRow = page.getByTestId('qa-finding-row-protected-expression-review').first();
    await tableProtRow.locator('td').nth(2).click();
    await expect(tableProtRow).toHaveClass(/row-selected/);
    await expect(tableProtRow.locator('button').first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('qa-highlighted-span')).toHaveText('pericementum');

    // Switch back to Grouped view: updated selection persists
    await page.getByTestId('qa-findings-grouped-toggle').click();
    const groupedProtBtn = page.getByTestId('qa-finding-row-protected-expression-review').first();
    await expect(groupedProtBtn).toHaveAttribute('aria-pressed', 'true');
  });

  test('activates ReviewGroupCard InteractiveCardHeader independently of sibling checkbox and expand toggle', async ({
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

    const headerBtn = tnfCard.locator('button.interactive-card-header-btn');
    const checkbox = tnfCard.locator('input[type="checkbox"]');
    const toggleBtn = tnfCard.getByTestId('review-group-toggle');

    await expect(checkbox).not.toBeChecked();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');

    await headerBtn.focus();
    await page.keyboard.press('Enter');

    await expect(headerBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(tnfCard).toHaveClass(/selected/);
    await expect(checkbox).not.toBeChecked();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');

    await checkbox.check();
    await expect(checkbox).toBeChecked();
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
  });

  test('renders Concept Graph two-column layout on desktop, stacks on narrow viewports, and syncs SVG with HTML node list', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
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
    const nodeList = page.getByTestId('concept-graph-node-list');
    await expect(svg).toHaveAttribute('role', 'img');
    await expect(svg).toHaveAttribute('aria-label', /2 concepts/);
    await expect(nodeList).toBeVisible();

    // Desktop (>= 980px): two-column layout places node list beside the SVG canvas
    const svgBoxDesktop = await svg.boundingBox();
    const listBoxDesktop = await nodeList.boundingBox();
    expect(svgBoxDesktop).not.toBeNull();
    expect(listBoxDesktop).not.toBeNull();
    expect(listBoxDesktop!.x).toBeGreaterThan(svgBoxDesktop!.x + svgBoxDesktop!.width - 20);

    // Keyboard activation in HTML node list selects concept and syncs aria-pressed
    const listButtons = nodeList.locator('button.concept-graph-node-btn');
    await expect(listButtons).toHaveCount(2);
    const firstNodeTestId = (await listButtons.nth(0).getAttribute('data-testid'))!;
    const secondNodeTestId = (await listButtons.nth(1).getAttribute('data-testid'))!;
    const firstBtn = page.getByTestId(firstNodeTestId);
    const secondBtn = page.getByTestId(secondNodeTestId);

    await firstBtn.focus();
    await page.keyboard.press('Enter');
    await expect(firstBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(secondBtn).toHaveAttribute('aria-pressed', 'false');

    await secondBtn.focus();
    await page.keyboard.press('Space');
    await expect(secondBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(firstBtn).toHaveAttribute('aria-pressed', 'false');

    // Pointer click on first SVG node syncs back to HTML node list
    const firstConceptId = firstNodeTestId.replace('graph-node-list-item-', '');
    await page.getByTestId(`graph-node-${firstConceptId}`).click();
    await expect(firstBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(secondBtn).toHaveAttribute('aria-pressed', 'false');

    // WCAG AA colors verified in rendered panel
    await expect(svg.locator('#arrow-proposed path')).toHaveAttribute('fill', '#b45309');
    const panelHtml = await page.getByTestId('lexicon-concept-graph-panel').innerHTML();
    expect(panelHtml).not.toContain('#d97706');
    expect(panelHtml).not.toContain('#94a3b8');

    // Narrow viewport (< 980px): node list stacks cleanly below the SVG canvas
    await page.setViewportSize({ width: 720, height: 900 });
    const svgBoxNarrow = await svg.boundingBox();
    const listBoxNarrow = await nodeList.boundingBox();
    expect(svgBoxNarrow).not.toBeNull();
    expect(listBoxNarrow).not.toBeNull();
    expect(listBoxNarrow!.y).toBeGreaterThanOrEqual(svgBoxNarrow!.y + svgBoxNarrow!.height - 2);
  });
});
