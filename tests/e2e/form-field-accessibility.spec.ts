import { expect, test } from '@playwright/test';

test.describe('FormField accessibility and ConceptEditor error binding', () => {
  test('sets aria-invalid and aria-describedby on invalid ConceptEditor text and metadata JSON submissions', async ({
    page,
  }) => {
    await page.goto('/library');

    // 1. Empty expression text validation
    await page.getByRole('button', { name: 'New concept' }).click();
    const initialTextInput = page.getByLabel('Initial expression text');
    await expect(initialTextInput).not.toHaveAttribute('aria-invalid', 'true');

    await initialTextInput.fill('   ');
    await page.getByRole('button', { name: 'Preview change' }).click();

    await expect(initialTextInput).toBeFocused();
    await expect(initialTextInput).toHaveAttribute('aria-invalid', 'true');

    const textDescribedBy = await initialTextInput.getAttribute('aria-describedby');
    expect(textDescribedBy).toBeTruthy();
    const textErrorEl = page.locator(`[id="${textDescribedBy}"]`);
    await expect(textErrorEl).toBeVisible();
    await expect(textErrorEl).toContainText(/empty|whitespace/i);
    await expect(textErrorEl).not.toHaveAttribute('role', 'alert');

    // Editing clears field-level invalid state
    await initialTextInput.fill('Cytokine');
    await expect(initialTextInput).not.toHaveAttribute('aria-invalid', 'true');

    // Save the concept so we can test concept metadata JSON validation
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    // 2. Invalid metadata JSON validation
    await page.getByTestId('lexicon-detailed-view').click();
    await page.getByRole('button', { name: /Edit metadata/i }).click();

    const labelsTextarea = page.getByLabel(/Labels \(JSON array/i);
    const definitionsTextarea = page.getByLabel(/Definitions \(JSON array/i);
    await expect(labelsTextarea).toBeVisible();
    await expect(definitionsTextarea).toBeVisible();

    await labelsTextarea.fill('{not valid json');
    await page.getByRole('button', { name: 'Preview change' }).click();

    await expect(labelsTextarea).toBeFocused();
    await expect(labelsTextarea).toHaveAttribute('aria-invalid', 'true');
    const labelsDescribedBy = await labelsTextarea.getAttribute('aria-describedby');
    expect(labelsDescribedBy).toBeTruthy();
    const labelsErrorEl = page.locator(`[id="${labelsDescribedBy}"]`);
    await expect(labelsErrorEl).toBeVisible();
    await expect(labelsErrorEl).not.toHaveAttribute('role', 'alert');

    // Fix labels JSON, break definitions JSON
    await labelsTextarea.fill('[]');
    await expect(labelsTextarea).not.toHaveAttribute('aria-invalid', 'true');
    await definitionsTextarea.fill('{"not": "an array"}');
    await page.getByRole('button', { name: 'Preview change' }).click();

    await expect(definitionsTextarea).toBeFocused();
    await expect(definitionsTextarea).toHaveAttribute('aria-invalid', 'true');
    const defsDescribedBy = await definitionsTextarea.getAttribute('aria-describedby');
    expect(defsDescribedBy).toBeTruthy();
    await expect(page.locator(`[id="${defsDescribedBy}"]`)).toBeVisible();
  });
});
