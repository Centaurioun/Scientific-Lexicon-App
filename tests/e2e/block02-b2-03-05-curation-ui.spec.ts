import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('reviewed concept metadata, lexical policy, evidence and Decision Memory persist through the canonical backup', async ({ page }) => {
  await page.goto('/library');
  await page.getByRole('button', { name: 'New concept' }).click();
  await page.getByLabel('Initial expression text').fill('scaffold');
  await page.getByLabel('Language', { exact: true }).selectOption('en');
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  // UXP-03 defaults to the compact register: select the exact concept before editing.
  await expect(page.getByTestId('library-revision')).toContainText('Rev 1');
  await page.getByTestId('lexicon-concept-row').getByRole('button', { name: 'scaffold', exact: true }).click();
  const inspector = page.getByTestId('focused-concept-banner');
  await expect(inspector.getByTestId('lexicon-inspector-title')).toHaveText('scaffold');
  await inspector.getByRole('button', { name: 'Edit metadata', exact: true }).click();
  await page.getByLabel('Labels (JSON array of language/text records)').fill(
    JSON.stringify([{ language: { kind: 'language', tag: 'en' }, text: 'Scaffold' }]),
  );
  await page.getByLabel('Definitions (JSON array of id/language/text/evidenceIds records)').fill(
    JSON.stringify([{ id: 'definition-scaffold', language: { kind: 'language', tag: 'en' }, text: 'A reviewed synthetic definition.', evidenceIds: [] }]),
  );
  await page.getByLabel('Subject fields (one per line)').fill('synthetic terminology');
  await page.getByLabel('Notes').fill('Reviewed metadata fixture.');
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await expect(page.getByTestId('library-revision')).toContainText('Rev 2');
  await expect(inspector).toContainText('A reviewed synthetic definition.');
  await inspector.getByRole('button', { name: 'Edit lexical metadata for scaffold', exact: true }).click();
  await page.getByLabel('Lexical class').selectOption('en-invariable');
  await page.getByLabel('Blocked forms (one per line)').fill('scaffolds');
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await page.getByLabel('Source label').fill('Synthetic review fixture');
  await page.getByLabel('Claim summary').fill('The English form is treated as invariable for this reviewed fixture.');
  await page.getByRole('button', { name: 'Record reviewed evidence' }).click();
  await expect(page.getByRole('button', { name: 'Approve and save' })).toBeVisible();
  await expect(page.getByText('Change prepared for review. Nothing is applied until approval.', { exact:true })).toHaveCount(0);
  await expect(page.getByTestId('library-revision')).toContainText('Rev 3');
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(inspector.getByTestId('inspector-evidence-item')).toContainText('Synthetic review fixture');
  await expect(page.getByText(/Synthetic review fixture/).first()).toBeVisible();

  await page.getByLabel('Enable scoped advisory lookup and recording for this session').check();
  await page.getByLabel('Observed surface').fill('scaffold');
  await page.getByLabel('Domain scope').fill('synthetic terminology');
  await page.getByLabel('Reason').fill('Reviewed for the synthetic UI regression.');
  await page.getByRole('button', { name: 'Record advisory decision' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByText(/Prior reviewed choice: defer/)).toBeVisible();
  const conceptSelector = page.getByRole('combobox', { name: 'Concept', exact: true });
  const decisionConceptId = await conceptSelector.inputValue();

  await page.getByLabel('Domain or journal profile name').fill('Synthetic review profile');
  await page.getByLabel('Profile tags (comma separated)').fill('synthetic, terminology');
  await page.getByRole('button', { name: 'Create domain profile' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await page.getByLabel('Claim target kind').selectOption('domain-profile');
  await page.getByLabel('Source label').fill('Synthetic profile review');
  await page.getByLabel('Claim summary').fill('Profile scope was reviewed for this synthetic fixture.');
  await page.getByRole('button', { name: 'Record reviewed evidence' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await page.getByRole('button', { name: 'New concept' }).click();
  await page.getByLabel('Initial expression text').fill('framework');
  await page.getByLabel('Language', { exact: true }).selectOption('en');
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(conceptSelector.locator('option')).toHaveCount(2);
  const conceptOptionValues = await conceptSelector.locator('option').evaluateAll((options) =>
    (options as HTMLOptionElement[]).map((option) => option.value),
  );
  const otherConceptId = conceptOptionValues.find((value) => value !== decisionConceptId) ?? '';
  expect(otherConceptId).not.toBe('');
  await conceptSelector.selectOption(otherConceptId);
  await expect(page.getByText(/Prior reviewed choice: defer/)).toHaveCount(0);
  await conceptSelector.selectOption(decisionConceptId);
  await expect(page.getByText(/Prior reviewed choice: defer/)).toBeVisible();
  await page.getByRole('button', { name: 'Create relation' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  const conceptIdsBefore = await conceptSelector.locator('option').evaluateAll((options) =>
    (options as HTMLOptionElement[]).map((option) => option.value),
  );
  await page.getByRole('button', { name: 'New concept' }).click();
  await page.getByLabel('Initial expression text').fill('unrelated');
  await page.getByLabel('Language', { exact: true }).selectOption('en');
  await page.getByRole('button', { name: 'Preview change' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(conceptSelector.locator('option')).toHaveCount(3);
  const unrelatedConceptId = (await conceptSelector.locator('option').evaluateAll((options) =>
    (options as HTMLOptionElement[]).map((option) => option.value),
  )).find((value) => !conceptIdsBefore.includes(value)) ?? '';
  expect(unrelatedConceptId).not.toBe('');
  await page.getByLabel('Claim target kind').selectOption('relation');
  await conceptSelector.selectOption(unrelatedConceptId);
  await expect(page.getByRole('button', { name: 'Record reviewed evidence' })).toBeDisabled();
  await conceptSelector.selectOption(decisionConceptId);
  await expect(page.getByRole('combobox', { name: 'Evidence relation', exact: true })).toHaveValue(/.+/);
  await page.getByLabel('Source label').fill('Synthetic relation review');
  await page.getByLabel('Claim summary').fill('The synthetic concept relationship was reviewed.');
  await page.getByRole('button', { name: 'Record reviewed evidence' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await page.getByLabel('Claim target kind').selectOption('concept-metadata');
  await page.getByRole('button', { name: 'Archive concept' }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();

  await page.getByRole('link', { name: 'Data Management', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('data-task-backup').click();
  await page.getByRole('button', { name: /Download complete backup/i }).click();
  const downloadPath = await (await downloadPromise).path();
  const backup = JSON.parse(downloadPath ? await readFile(downloadPath, 'utf8') : '{}');
  const scaffoldExpression = backup.snapshot.expressions.find((expression: { text: string }) => expression.text === 'scaffold');
  const scaffoldConcept = backup.snapshot.concepts.find((concept: { id: string }) => concept.id === scaffoldExpression?.conceptId);
  expect(scaffoldConcept).toMatchObject({
    labels: [{ text: 'Scaffold' }],
    subjectFields: ['synthetic terminology'],
    definitions: [{ text: 'A reviewed synthetic definition.' }],
    notes: 'Reviewed metadata fixture.',
    lifecycleStatus: 'archived',
  });
  expect(scaffoldExpression.lexicalMetadata).toMatchObject({
    classKind: 'en-invariable',
    blockedForms: ['scaffolds'],
  });
  expect(backup.snapshot.evidence).toHaveLength(3);
  expect(backup.snapshot.decisions).toHaveLength(1);
  expect(backup.snapshot.domainProfiles).toHaveLength(1);
  expect(backup.snapshot.relations).toHaveLength(1);
  expect(backup.snapshot.evidence.map((record: { targetKind: string }) => record.targetKind).sort())
    .toEqual(['concept-metadata', 'domain-profile', 'relation']);
});
