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

test.describe('form label and validation accessibility checks', () => {
  test('every visible input, select, and textarea across core routes has a non-empty accessible name', async ({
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
      `Found unlabeled or miswired form controls:\n${JSON.stringify(allViolations, null, 2)}`,
    ).toEqual([]);
  });

  test('ConceptEditor sets aria-invalid, aria-describedby, and focus on invalid expression and metadata JSON submissions', async ({
    page,
  }) => {
    await page.goto('/library');

    // 1. Empty expression submission
    await page.getByRole('button', { name: 'New concept' }).click();
    const textInput = page.locator('#editor-text-input');
    await textInput.fill('   ');
    await page.getByRole('button', { name: 'Preview change' }).click();

    const formError = page.locator('#editor-form-error');
    await expect(formError).toBeVisible();
    await expect(formError).toHaveAttribute('role', 'alert');
    await expect(textInput).toHaveAttribute('aria-invalid', 'true');
    await expect(textInput).toHaveAttribute('aria-describedby', 'editor-form-error');
    await expect(textInput).toBeFocused();

    // Verify no unlabeled controls while editor is open with validation error
    expect(await auditVisibleFormControls(page, '/library#create-concept-error')).toEqual([]);

    // 2. Create a valid concept so we can test metadata JSON validation + CurationPanel lifecycle select
    await textInput.fill('Cytokine');
    await page.getByRole('button', { name: 'Preview change' }).click();
    await page.getByRole('button', { name: 'Approve and save' }).click();
    await expect(page.getByTestId('library-revision')).toContainText('Rev 1');

    // Switch to detailed view and open concept metadata editor
    await page.getByTestId('lexicon-detailed-view').click();
    await page.getByRole('button', { name: /Edit metadata for concept/i }).click();

    const labelsTextarea = page.getByLabel(/^Labels \(JSON/i);
    const definitionsTextarea = page.getByLabel(/^Definitions \(JSON/i);

    // 3. Malformed labels JSON
    await labelsTextarea.fill('{malformed');
    await page.getByRole('button', { name: 'Preview change' }).click();

    const metadataError = page.locator('#editor-metadata-error');
    await expect(metadataError).toBeVisible();
    await expect(metadataError).toHaveAttribute('role', 'alert');
    await expect(labelsTextarea).toHaveAttribute('aria-invalid', 'true');
    await expect(labelsTextarea).toHaveAttribute('aria-describedby', 'editor-metadata-error');
    await expect(labelsTextarea).toBeFocused();
    await expect(definitionsTextarea).not.toHaveAttribute('aria-invalid', 'true');

    // 4. Fix labels JSON, submit malformed definitions JSON
    await labelsTextarea.fill('[]');
    await definitionsTextarea.fill('[bad-json');
    await page.getByRole('button', { name: 'Preview change' }).click();

    await expect(metadataError).toBeVisible();
    await expect(definitionsTextarea).toHaveAttribute('aria-invalid', 'true');
    await expect(definitionsTextarea).toHaveAttribute('aria-describedby', 'editor-metadata-error');
    await expect(definitionsTextarea).toBeFocused();
    await expect(labelsTextarea).not.toHaveAttribute('aria-invalid', 'true');

    // Verify all visible controls on /library (including metadata editor and curation panel) are labeled
    expect(await auditVisibleFormControls(page, '/library#metadata-error')).toEqual([]);
  });
});
