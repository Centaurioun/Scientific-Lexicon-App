import { expect, test, type Page } from '@playwright/test';

const CORE_ROUTES = [
  '/',
  '/library',
  '/extraction',
  '/exchange',
  '/enrichment',
  '/phrasebank',
  '/writing-qa',
  '/turkish',
  '/settings',
] as const;

interface FormControlViolation {
  readonly route: string;
  readonly tag: string;
  readonly type: string | null;
  readonly id: string | null;
  readonly testId: string | null;
  readonly reason: string;
}

async function auditVisibleFormControls(
  page: Page,
  route: string,
): Promise<FormControlViolation[]> {
  return page.evaluate((currentRoute) => {
    const violations: FormControlViolation[] = [];

    // 1. Verify no duplicate IDs among form controls, labels, hints, or errors
    const idCounts = new Map<string, number>();
    for (const el of Array.from(document.querySelectorAll('[id]'))) {
      const id = el.id;
      if (!id) continue;
      idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
    for (const [id, count] of idCounts.entries()) {
      if (count > 1) {
        violations.push({
          route: currentRoute,
          tag: 'element',
          type: null,
          id,
          testId: null,
          reason: `Duplicate DOM id="${id}" found ${count} times`,
        });
      }
    }

    const controls = Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
        'input, select, textarea',
      ),
    );

    const resolveIdsText = (idList: string | null): { text: string; missingIds: string[] } => {
      if (!idList) return { text: '', missingIds: [] };
      const ids = idList
        .split(/\s+/)
        .map((id) => id.trim())
        .filter(Boolean);
      const missingIds: string[] = [];
      const parts: string[] = [];
      for (const id of ids) {
        const target = document.getElementById(id);
        if (!target) {
          missingIds.push(id);
        } else {
          const text = (target.textContent ?? '').trim();
          if (text) parts.push(text);
        }
      }
      return { text: parts.join(' ').trim(), missingIds };
    };

    for (const el of controls) {
      if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
      if (typeof el.checkVisibility === 'function' && !el.checkVisibility()) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;

      const ariaLabel = (el.getAttribute('aria-label') ?? '').trim();
      const labelledBy = resolveIdsText(el.getAttribute('aria-labelledby'));
      const describedBy = resolveIdsText(el.getAttribute('aria-describedby'));

      if (describedBy.missingIds.length > 0) {
        violations.push({
          route: currentRoute,
          tag: el.tagName.toLowerCase(),
          type: el instanceof HTMLInputElement ? el.type : null,
          id: el.id || null,
          testId: el.getAttribute('data-testid'),
          reason: `aria-describedby references missing id(s): ${describedBy.missingIds.join(', ')}`,
        });
      }

      let labelText = '';
      if ('labels' in el && el.labels && el.labels.length > 0) {
        labelText = Array.from(el.labels)
          .map((lbl) => (lbl.textContent ?? '').trim())
          .filter(Boolean)
          .join(' ');
      }
      if (!labelText) {
        const wrappingLabel = el.closest('label');
        if (wrappingLabel) {
          labelText = (wrappingLabel.textContent ?? '').trim();
        }
      }

      const accessibleName = ariaLabel || labelledBy.text || labelText;
      if (!accessibleName) {
        violations.push({
          route: currentRoute,
          tag: el.tagName.toLowerCase(),
          type: el instanceof HTMLInputElement ? el.type : null,
          id: el.id || null,
          testId: el.getAttribute('data-testid'),
          reason: 'Missing programmatic label or accessible name',
        });
      }
    }

    return violations;
  }, route);
}

test.describe('FormField accessibility and ConceptEditor error binding', () => {
  test('every visible input, select, and textarea across all 9 core routes has a non-empty accessible name, valid aria-describedby, and unique IDs', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const allViolations: FormControlViolation[] = [];

    for (const route of CORE_ROUTES) {
      await page.goto(route);
      await page.getByRole('main').waitFor({ state: 'visible' });
      const routeViolations = await auditVisibleFormControls(page, route);
      allViolations.push(...routeViolations);
    }

    expect(
      allViolations,
      `Found unlabeled, duplicate-ID, or miswired form controls:\n${JSON.stringify(allViolations, null, 2)}`,
    ).toEqual([]);
  });

  test('sets and clears aria-invalid and aria-describedby dynamically on ConceptEditor text, homonym reason, and metadata JSON submissions', async ({
    page,
  }) => {
    await page.goto('/library');

    // 1. Empty expression text validation
    await page.getByRole('button', { name: 'New concept' }).click();
    const initialTextInput = page.getByLabel('Initial expression text');
    await expect(initialTextInput).not.toHaveAttribute('aria-invalid', 'true');
    await expect(initialTextInput).not.toHaveAttribute('aria-describedby', /.+/);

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

    // Verify no unlabeled or duplicate-ID controls while validation error is visible
    expect(await auditVisibleFormControls(page, '/library#create-concept-error')).toEqual([]);

    // Editing clears field-level invalid state and aria-describedby dynamically
    await initialTextInput.fill('Cytokine');
    await expect(initialTextInput).not.toHaveAttribute('aria-invalid', 'true');
    await expect(initialTextInput).not.toHaveAttribute('aria-describedby', /.+/);

    // Save the concept so we can test homonym override reason and metadata JSON validation
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    // 2. Homonym override reason validation on duplicate active concept
    await page.getByRole('button', { name: 'New concept' }).click();
    const dupTextInput = page.locator('#editor-text-input');
    await dupTextInput.fill('Cytokine');
    const homonymInput = page.locator('#editor-homonym-override-reason');
    await expect(homonymInput).toBeVisible();
    await expect(homonymInput).not.toHaveAttribute('aria-invalid', 'true');

    await page.getByRole('button', { name: 'Preview change' }).click();
    await expect(homonymInput).toBeFocused();
    await expect(homonymInput).toHaveAttribute('aria-invalid', 'true');
    const homonymDescribedBy = await homonymInput.getAttribute('aria-describedby');
    expect(homonymDescribedBy).toBeTruthy();
    const homonymErrorEl = page.locator(`[id="${homonymDescribedBy}"]`);
    await expect(homonymErrorEl).toBeVisible();
    await expect(homonymErrorEl).not.toHaveAttribute('role', 'alert');

    // Typing a reason clears aria-invalid and aria-describedby dynamically
    await homonymInput.fill('Distinct receptor signaling sense');
    await expect(homonymInput).not.toHaveAttribute('aria-invalid', 'true');
    await expect(homonymInput).not.toHaveAttribute('aria-describedby', /.+/);
    await page.getByRole('button', { name: 'Close' }).click();

    // 3. Invalid metadata JSON validation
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
    await expect(labelsTextarea).not.toHaveAttribute('aria-describedby', /.+/);
    await definitionsTextarea.fill('{"not": "an array"}');
    await page.getByRole('button', { name: 'Preview change' }).click();

    await expect(definitionsTextarea).toBeFocused();
    await expect(definitionsTextarea).toHaveAttribute('aria-invalid', 'true');
    const defsDescribedBy = await definitionsTextarea.getAttribute('aria-describedby');
    expect(defsDescribedBy).toBeTruthy();
    await expect(page.locator(`[id="${defsDescribedBy}"]`)).toBeVisible();

    // Verify all visible controls on /library (including metadata editor and curation panel) pass audit
    expect(await auditVisibleFormControls(page, '/library#metadata-error')).toEqual([]);
  });
});
