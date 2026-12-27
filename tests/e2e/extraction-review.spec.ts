import { expect, test } from '@playwright/test';

test('extraction review discovers unknown candidates on empty library, supports reject/create/link/resolve, respects filters, and requires explicit approval (B4)', async ({
  page,
}) => {
  await page.goto('/extraction');

  await page
    .getByLabel('Scientific source text')
    .fill('Periodontal ligament stem cells express TNF-α and CD4+ markers.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-card').first()).toBeVisible();
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(page.getByTestId('source-context')).toContainText('TNF-α');

  // Filter to new candidates does not erase source text
  await page.locator('.occurrence-filters > summary').click();
  await page.getByRole('tab', { name: /New candidates/i }).click();
  await expect(page.getByTestId('source-context')).toContainText('TNF-α');

  // Expand first group and reject a candidate -> session-only, canonical revision remains 0
  await page.getByTestId('review-group-card').first().getByTestId('review-group-toggle').click();
  const firstRow = page.getByTestId('candidate-row').first();
  await firstRow.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');

  // Expand TNF-α group and approve creating a concept for TNF-α
  const tnfGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
  });
  await tnfGroup.getByTestId('review-group-toggle').click();
  const tnfRow = tnfGroup.getByTestId('candidate-row').filter({
    has: page.getByRole('button', { name: 'TNF-α', exact: true }),
  });
  await tnfRow.getByRole('button', { name: 'Create concept' }).click();
  await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');

  await page.getByTestId('discover-toggle-source-setup').click();
  // Re-analyze and verify TNF-α is now classified as known-form
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  await page.locator('.occurrence-filters > summary').click();
  await page.getByRole('tab', { name: /Known forms/i }).click();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    }),
  ).toBeVisible();
});

test('changing source text clears previous run results and disables old candidate actions', async ({ page }) => {
  await page.goto('/extraction');
  const source = page.getByLabel('Scientific source text');
  await source.fill('Synthetic source A contains TNF-α.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();
  const oldGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
  });
  await expect(oldGroup).toBeVisible();

  await page.getByTestId('discover-toggle-source-setup').click();
  await source.fill('Synthetic source B contains IL-6.');
  await expect(page.getByTestId('review-group-card')).toHaveCount(0);
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create concept' })).toHaveCount(0);
});

test('stages multiple candidates into the session curation cart with optional retainDocument first, commits atomically, and reconciles working view without stale lockout (B1-03)', async ({
  page,
}) => {
  await page.goto('/extraction');
  await page
    .getByLabel('Scientific source text')
    .fill('Periodontal ligament stem cells express TNF-α and CD4+ markers.');
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-card').first()).toBeVisible();

  // Expand and stage two candidates into the session curation cart
  const tnfGroup = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
  });
  await tnfGroup.getByTestId('review-group-toggle').click();
  await tnfGroup.getByTestId('stage-concept-btn').first().click();

  const cd4Group = page.getByTestId('review-group-card').filter({
    has: page.locator('.review-group-title', { hasText: /^CD4\+$/ }),
  });
  await cd4Group.getByTestId('review-group-toggle').click();
  await cd4Group.getByTestId('stage-concept-btn').first().click();

  await expect(page.getByTestId('curation-cart-row')).toHaveCount(2);

  // Enable optional source retention in the same atomic batch
  await page.getByTestId('source-storage-options').locator('summary').first().click();
  await page.getByLabel('Source title for local retention').fill('B1-03 Batch Retained Source');
  await page
    .getByLabel(/I explicitly consent to retain this source text locally in browser IndexedDB/i)
    .check();
  await page.getByTestId('cart-include-retain-checkbox').check();

  await page.getByTestId('propose-staged-cart-btn').click();
  await expect(page.getByRole('dialog', { name: 'Review and approve change' })).toBeVisible();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  // One atomic batch commit advanced Rev 0 -> Rev 1 with 1 retained document + 2 concepts
  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');
  await expect(page.getByTestId('curation-cart-row')).toHaveCount(0);

  await page.locator('.occurrence-filters > summary').click();
  // Working view is automatically reconciled to Rev 1 (no stale lockout!) and TNF-α / CD4+ are immediately known-form
  await page.getByRole('tab', { name: /Known forms/i }).click();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^TNF-α$/ }),
    }),
  ).toBeVisible();
  await expect(
    page.getByTestId('review-group-card').filter({
      has: page.locator('.review-group-title', { hasText: /^CD4\+$/ }),
    }),
  ).toBeVisible();
});

test('PR01: collapses 100 identical occurrences into one compact review group with bounded detail paging, raw switch, and source-panel reveal', async ({
  page,
}) => {
  await page.goto('/extraction');
  await page.getByLabel('Scientific source text').fill('CD4+. '.repeat(100));
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-total')).toHaveText('1');
  await expect(page.getByTestId('occurrence-total')).toHaveText('100');
  await expect(page.getByTestId('review-group-card')).toHaveCount(1);
  // Collapsed group does not render occurrence action controls
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await expect(
    page.getByTestId('review-group-card').getByRole('button', { name: 'Create concept' }),
  ).toHaveCount(0);
  // Contextual inspector exposes explicit action for selected group without automatic writes
  await page.getByTestId('term-inspector').locator(':scope > summary').click();
  await expect(
    page.getByTestId('discover-contextual-inspector').getByRole('button', { name: 'Create Concept', exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');

  // Expand to inspect bounded detail paging (25 per page -> 4 pages)
  await page.getByTestId('review-group-toggle').click();
  await expect(page.getByTestId('candidate-row')).toHaveCount(25);
  await expect(page.getByTestId('group-occurrences-pagination')).toContainText(
    'Showing 1–25 of 100 (Page 1 of 4)',
  );
  await page.getByTestId('group-occurrences-pagination').getByRole('button', { name: 'Last' }).click();
  await expect(page.getByTestId('candidate-row').last()).toContainText('[594, 598)');

  // Explicit switch to raw occurrence mode shows all 100 occurrences on page 1
  await page.getByTestId('view-mode-raw-btn').click();
  await expect(page.getByTestId('raw-candidate-list')).toBeVisible();
  await expect(page.getByTestId('candidate-row')).toHaveCount(100);

  // Switch back to compact review groups and verify source selection reveals the group
  await page.getByTestId('view-mode-groups-btn').click();
  await page.getByTestId('review-group-toggle').click(); // collapse
  await expect(page.getByTestId('candidate-row')).toHaveCount(0);
  await page.getByTestId('term-context').locator(':scope > summary').click();
  await page.getByTestId('source-context').getByRole('button', { name: 'CD4+' }).first().click();
  await expect(page.getByTestId('review-group-card').first()).toHaveAttribute('data-expanded', 'true');
  await expect(page.getByTestId('candidate-row').first()).toBeVisible();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');
});

test('PR02: reviewing candidates on page >= 2 retains active page anchor across compact and raw modes and prioritizes explicit source reveal', async ({ page }) => {
  await page.goto('/extraction');

  // 28 distinct symbol candidates -> 28 compact review groups (25 on Page 1, 3 on Page 2: SYM26+, SYM27+, SYM28+)
  const symbols28 = Array.from({ length: 28 }, (_, i) => `SYM${i + 1}+.`).join(' ');
  await page.getByLabel('Scientific source text').fill(symbols28);
  await page.getByRole('button', { name: 'Analyze locally' }).click();

  await expect(page.getByTestId('review-group-total')).toHaveText('28');
  await expect(page.getByTestId('occurrence-total')).toHaveText('28');

  // Switch to "New candidates" filter tab so approved candidates leave the filtered list
  await page.locator('.occurrence-filters > summary').click();
  await page.getByRole('tab', { name: /New candidates \(28\)/i }).click();
  await expect(page.getByTestId('group-pagination')).toContainText('Showing 1–25 of 28 (Page 1 of 2)');

  // Navigate to Page 2 (SYM26+, SYM27+, SYM28+) while SourceContext selection remains SYM1+ on Page 1
  await page.getByTestId('group-pagination').getByRole('button', { name: 'Next' }).click();
  await expect(page.getByTestId('group-pagination')).toContainText('Showing 26–28 of 28 (Page 2 of 2)');

  // Expand SYM27+ (second card on Page 2) and test Stage + Reject without canonical write or page reset
  const sym27Card = page.getByTestId('review-group-card').filter({ hasText: 'SYM27+' });
  await sym27Card.getByTestId('review-group-toggle').click();
  await sym27Card.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByTestId('group-pagination')).toContainText('Page 2 of 2');
  await expect(sym27Card).toContainText('1 rejected (session)');
  await sym27Card.getByRole('button', { name: 'Undo reject' }).click();

  await sym27Card.getByTestId('stage-concept-btn').click();
  await expect(page.getByTestId('group-pagination')).toContainText('Page 2 of 2');
  await expect(sym27Card.getByTestId('staged-cart-badge').first()).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByTestId('clear-staged-cart-btn').click();
  await expect(page.getByTestId('curation-cart-row')).toHaveCount(0);
  await expect(page.getByTestId('header-revision')).toContainText('Rev 0');

  // Approve Create concept on SYM27+ -> removed from New candidates (28 -> 27), stays on Page 2!
  await sym27Card.getByRole('button', { name: 'Create concept' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 1');
  await expect(page.getByTestId('group-pagination')).toContainText('Showing 26–27 of 27 (Page 2 of 2)');
  await expect(page.getByTestId('review-group-card')).toHaveCount(2);

  // Approve Link form on SYM26+ -> removed from New candidates (27 -> 26), stays on Page 2 with 1 remaining group (SYM28+)!
  const sym26Card = page.getByTestId('review-group-card').filter({ hasText: 'SYM26+' });
  await sym26Card.getByTestId('review-group-toggle').click();
  await sym26Card.getByRole('button', { name: 'Link form' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 2');
  await expect(page.getByTestId('group-pagination')).toContainText('Showing 26–26 of 26 (Page 2 of 2)');
  await expect(page.getByTestId('review-group-card')).toHaveCount(1);

  // Approve the sole remaining item on Page 2 (SYM28+) -> clamps cleanly to Page 1 of 1 (25 groups)
  const sym28Card = page.getByTestId('review-group-card').filter({ hasText: 'SYM28+' });
  await sym28Card.getByTestId('review-group-toggle').click();
  await sym28Card.getByRole('button', { name: 'Create concept' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('header-revision')).toContainText('Rev 3');
  await expect(page.getByTestId('visible-review-group-count')).toContainText('25 review groups');
  await expect(page.getByTestId('group-pagination')).toHaveCount(0);

  await page.getByTestId('term-context').locator(':scope > summary').click();
  // Explicit source reveal of hidden known-form SYM27+ switches filter to All, jumps to Page 2, and expands SYM27+
  await page.getByTestId('source-context').getByRole('button', { name: 'SYM27+' }).click();
  await expect(page.getByRole('tab', { name: /All \(28\)/i })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('group-pagination')).toContainText('Showing 26–28 of 28 (Page 2 of 2)');
  const revealedSym27 = page.locator('[data-testid="review-group-card"][data-group-key*="\\"SYM27+\\""]');
  await expect(revealedSym27).toHaveAttribute('data-expanded', 'true');

  // Repeated click on the same occurrence in SourceContext after collapsing re-expands the group
  await revealedSym27.getByTestId('review-group-toggle').click();
  await expect(revealedSym27).toHaveAttribute('data-expanded', 'false');
  await page.getByTestId('source-context').getByRole('button', { name: 'SYM27+' }).click();
  await expect(revealedSym27).toHaveAttribute('data-expanded', 'true');
});



