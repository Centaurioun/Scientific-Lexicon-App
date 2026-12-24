import { expect, test } from '@playwright/test';

test.describe('FC-B07 Global Search and Quick Navigation', () => {
  test('opens via header button and Cmd/Ctrl+K, restores focus on Escape, navigates to Lexicon record without URL leakage, and reflows cleanly at 390px', async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('http://127.0.0.1') &&
        !url.startsWith('http://localhost') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });

    // 1. Seed two synthetic Lexicon concepts ("p53" and "TNF-α") via the existing Lexicon UI
    await page.goto('/library');
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();

    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('p53');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('TNF-α');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 2');

    // 2. Navigate to home and open Global Search via visible header trigger
    await page.goto('/');
    const trigger = page.getByTestId('global-search-trigger');
    await trigger.focus();
    await trigger.click();

    const dialog = page.getByTestId('global-search-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('global-search-input')).toBeFocused();

    // Empty query shows fixed quick navigation only (no search history)
    await expect(page.getByTestId('global-search-mode-bar')).toContainText(
      'No search history stored',
    );
    await expect(page.getByTestId('global-search-option')).toHaveCount(0);

    // 3. Escape closes dialog and restores focus to trigger
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    // 4. Open via Ctrl+K, search for "p53", and navigate via keyboard Enter to exact /library concept
    await page.keyboard.press('Control+k');
    await expect(dialog).toBeVisible();

    const input = page.getByTestId('global-search-input');
    await input.fill('p53');
    await expect(page.getByTestId('global-search-option').first()).toContainText('p53');
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/library$/);
    expect(page.url()).not.toContain('?');
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('lexicon-inspector-title')).toHaveText('p53');

    // 5. Same-route navigation inside /library focuses "TNF-α" cleanly
    await page.keyboard.press('Control+k');
    await expect(dialog).toBeVisible();
    await page.getByTestId('global-search-input').fill('TNF-α');
    await expect(page.getByTestId('global-search-option').first()).toContainText('TNF-α');
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('lexicon-inspector-title')).toHaveText('TNF-α');

    // A real saved-term search must continue to guard an unsaved manuscript.
    await page.goto('/writing-qa');
    await page.getByTestId('qa-single-textarea').fill('SYNTHETIC_B02_UNSAVED_CD4+');
    await page.getByTestId('global-search-trigger').click();
    await page.getByTestId('global-search-input').fill('p53');
    await expect(page.getByTestId('global-search-option').first()).toContainText('p53');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('global-search-unsaved-confirm')).toBeVisible();
    await page.getByTestId('global-search-unsaved-stay').click();
    await expect(page).toHaveURL(/\/writing-qa$/);
    await expect(page.getByTestId('qa-single-textarea')).toHaveValue('SYNTHETIC_B02_UNSAVED_CD4+');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('global-search-unsaved-confirm')).toBeVisible();
    await page.getByTestId('global-search-unsaved-leave').click();
    await expect(page).toHaveURL(/\/library$/);
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('lexicon-inspector-title')).toHaveText('p53');

    // Navigation is not a search result; direct shell navigation remains available.
    await page.keyboard.press('Control+k');
    await expect(dialog).toBeVisible();
    await page.getByTestId('global-search-input').fill('Data Management');
    await expect(page.getByTestId('global-search-option')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('navigation', {name:'Workspace navigation'}).getByRole('link',{name:'Data Management',exact:true}).click();
    await expect(page).toHaveURL(/\/exchange$/);
    expect(page.url()).not.toContain('?');
    await expect(dialog).toBeHidden();

    // 7. Verify narrow viewport (390px) reflow with zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId('global-search-trigger').click();
    await expect(dialog).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
    await page.keyboard.press('Escape');

    // Zero external network requests during offline Global Search workflow
    expect(externalRequests).toEqual([]);
  });

  test('matches lowercase il-6, igg, and ig against bilingual mixed concepts in Global Search', async ({
    page,
  }) => {
    await page.goto('/library');
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();

    const mixedPairs: Array<{ en: string; tr: string; query: string }> = [
      { en: 'IL-6', tr: 'İnterlökin-6', query: 'il-6' },
      { en: 'IgG', tr: 'İmmünoglobulin G', query: 'igg' },
      { en: 'Ig', tr: 'İmmünoglobulin', query: 'ig' },
    ];

    let rev = 0;
    for (const pair of mixedPairs) {
      await page.getByRole('button', { name: 'New concept', exact: true }).click();
      await page.locator('#editor-text-input').fill(pair.en);
      await page.locator('#editor-language-select').selectOption('en');
      await page.getByRole('button', { name: 'Preview change' }).click();
      await page.getByRole('button', { name: 'Approve and save' }).click();
      rev += 1;
      await expect(page.getByTestId('library-revision')).toContainText(`Rev ${rev}`);

      // Select the newly created concept and add its Turkish expression so it is tagged 'mixed'
      await page.getByTestId('lexicon-concept-row').getByRole('button', { name: pair.en, exact: true }).click();
      const inspector = page.getByTestId('focused-concept-banner');
      await expect(inspector.getByTestId('lexicon-inspector-title')).toHaveText(pair.en);
      await inspector.getByRole('button', { name: '+ Add expression', exact: true }).click();
      await page.locator('#editor-text-input').fill(pair.tr);
      await page.locator('#editor-language-select').selectOption('tr');
      await page.getByRole('button', { name: 'Preview change' }).click();
      await page.getByRole('button', { name: 'Approve and save' }).click();
      rev += 1;
      await expect(page.getByTestId('library-revision')).toContainText(`Rev ${rev}`);
    }

    await page.getByTestId('global-search-trigger').click();
    const dialog = page.getByTestId('global-search-dialog');
    await expect(dialog).toBeVisible();
    const input = page.getByTestId('global-search-input');

    for (const pair of mixedPairs) {
      await input.fill(pair.query);
      await expect(page.getByTestId('global-search-option').first()).toContainText(pair.en);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});
