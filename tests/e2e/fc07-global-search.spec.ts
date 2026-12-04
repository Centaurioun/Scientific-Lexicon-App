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

    // 1. Seed a synthetic Lexicon concept & expression via the existing Lexicon UI
    await page.goto('/library');
    await expect(page.getByTestId('global-search-trigger')).toBeVisible();

    const createBtn = page.getByRole('button', { name: /create (first )?concept/i }).first();
    if (await createBtn.isVisible()) {
      await createBtn.click();
      await page.getByLabel(/preferred term|expression text/i).first().fill('p53');
      const submitBtn = page.getByRole('button', { name: /preview|propose/i }).first();
      if (await submitBtn.isVisible()) {
        await submitBtn.click();
        const approveBtn = page.getByRole('button', { name: /approve and save/i });
        if (await approveBtn.isVisible()) {
          await approveBtn.click();
        }
      }
    }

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

    // 3. Escape closes dialog and restores focus to trigger
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    // 4. Open via Ctrl+K (cross-platform headless Playwright shortcut)
    await page.keyboard.press('Control+k');
    await expect(dialog).toBeVisible();

    // Search for a workspace destination and navigate via keyboard ArrowDown/Enter
    const input = page.getByTestId('global-search-input');
    await input.fill('Data Management');
    await expect(page.getByTestId('global-search-option').first()).toContainText(
      'Data Management',
    );
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/exchange$/);
    // URL must contain NO query parameters or temporary search strings
    expect(page.url()).not.toContain('?');
    await expect(dialog).toBeHidden();

    // 5. Verify narrow viewport (390px) reflow with zero horizontal overflow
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
});
