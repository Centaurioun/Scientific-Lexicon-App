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

  test('conforms to WCAG 2.2 ARIA semantics, label-in-name, visible focus ring, and >=24px clear button target size across English and Turkish locales', async ({
    page,
  }) => {
    // Seed a concept so we can verify both empty and populated combobox/listbox states
    await page.goto('/library');
    await page.getByRole('button', { name: 'New concept' }).click();
    await page.getByLabel('Initial expression text').fill('p53');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    // Verify trigger label-in-name (no mismatched aria-label, kbd hidden from AT)
    const trigger = page.getByTestId('global-search-trigger');
    await expect(trigger).toHaveAccessibleName('Search terminology');
    await expect(trigger).not.toHaveAttribute('aria-label', /.+/);
    await expect(trigger.locator('kbd.global-search-kbd')).toHaveAttribute('aria-hidden', 'true');

    // Open dialog and verify empty-query ARIA state + visible focus ring
    await trigger.click();
    const dialog = page.getByTestId('global-search-dialog');
    const input = page.getByTestId('global-search-input');
    const closeBtn = page.getByTestId('global-search-close');
    await expect(dialog).toBeVisible();
    await expect(input).toBeFocused();

    // Close button label-in-name and shortcut attribute
    await expect(closeBtn).toHaveAccessibleName('Close search');
    await expect(closeBtn).toHaveText('Close search');
    await expect(closeBtn).not.toHaveAttribute('aria-label', /.+/);
    await expect(closeBtn).toHaveAttribute('aria-keyshortcuts', 'Escape');

    // Focus ring on .global-search-input-wrap when input is focused (SC 2.4.7)
    const focusOutline = await dialog.locator('.global-search-input-wrap').evaluate((el) => {
      const style = window.getComputedStyle(el);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: parseFloat(style.outlineWidth),
      };
    });
    expect(focusOutline.outlineStyle).not.toBe('none');
    expect(focusOutline.outlineWidth).toBeGreaterThanOrEqual(2);

    // Empty query: combobox collapsed and no empty role="listbox" (SC 1.3.1 / SC 4.1.2)
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await expect(input).not.toHaveAttribute('aria-controls', /.+/);
    await expect(dialog.locator('[role="listbox"]')).toHaveCount(0);
    await expect(page.getByTestId('global-search-empty')).toBeVisible();

    // Matching query: combobox expanded, listbox valid with only role="option" children, clear button >= 24x24px (SC 2.5.8)
    await input.fill('p53');
    await expect(page.getByTestId('global-search-option').first()).toContainText('p53');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    const controlsId = await input.getAttribute('aria-controls');
    expect(controlsId).toBeTruthy();

    const listboxAudit = await dialog.evaluate((root, expectedId) => {
      const listboxes = Array.from(root.querySelectorAll('[role="listbox"]'));
      const ariaRequiredChildrenViolations: string[] = [];
      for (const lb of listboxes) {
        const children = Array.from(lb.children);
        if (children.length === 0) {
          ariaRequiredChildrenViolations.push('empty-listbox');
        }
        for (const child of children) {
          if (child.getAttribute('role') !== 'option') {
            ariaRequiredChildrenViolations.push(`invalid-child:${child.tagName}:${child.getAttribute('role')}`);
          }
        }
      }
      const controlled = expectedId ? document.getElementById(expectedId) : null;
      return {
        listboxCount: listboxes.length,
        controlledIsListbox: controlled?.getAttribute('role') === 'listbox',
        ariaRequiredChildrenViolations,
      };
    }, controlsId);

    expect(listboxAudit.listboxCount).toBe(1);
    expect(listboxAudit.controlledIsListbox).toBe(true);
    expect(listboxAudit.ariaRequiredChildrenViolations).toEqual([]);

    const clearBtn = dialog.locator('.global-search-icon-btn');
    await expect(clearBtn).toBeVisible();
    const clearBox = await clearBtn.boundingBox();
    expect(clearBox).not.toBeNull();
    expect(clearBox!.width).toBeGreaterThanOrEqual(24);
    expect(clearBox!.height).toBeGreaterThanOrEqual(24);

    // Clear button resets query and collapses combobox again
    await clearBtn.click();
    await expect(input).toHaveValue('');
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await expect(dialog.locator('[role="listbox"]')).toHaveCount(0);
    await closeBtn.click();
    await expect(dialog).toBeHidden();

    // Verify Turkish locale label-in-name and 390px narrow-viewport reflow
    await page.getByTestId('ui-locale-tr').click();
    await expect(trigger).toHaveAccessibleName('Terim ara');
    await page.setViewportSize({ width: 390, height: 844 });
    await trigger.click();
    await expect(dialog).toBeVisible();
    await expect(closeBtn).toHaveAccessibleName('Aramayı kapat');
    await expect(closeBtn).toHaveText('Aramayı kapat');
    const trOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(trOverflow).toBe(false);
    await closeBtn.click();
    await expect(dialog).toBeHidden();
  });
});
