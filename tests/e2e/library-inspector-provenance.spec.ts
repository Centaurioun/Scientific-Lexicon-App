import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createBackup, serializeBackupFile } from '../../src/domain/backup';
import { parseLibrarySnapshot } from '../../src/domain/schema';

const SHA = 'b'.repeat(64);
const TS = '2026-01-15T10:00:00.000Z';

const RETAINED_TEXT =
  'Background clinical observations from the synthetic cohort confirm that elevated\n' +
  '  TNF-α   concentrations correlate with localized periodontal tissue remodeling across baseline and follow-up visits.';

const DEFAULT_LEXICAL_METADATA = {
  classKind: 'unknown' as const,
  allowlistedAlternates: [] as string[],
  blockedForms: [] as string[],
  note: '',
  policyRevision: 0,
};

async function buildFixtureBackupBuffer(): Promise<Buffer> {
  const start = RETAINED_TEXT.indexOf('TNF-α');
  const end = start + 'TNF-α'.length;

  const snapshot = parseLibrarySnapshot({
    schemaVersion: 2,
    libraryGeneration: 'gen-provenance-e2e-1',
    libraryRevision: 4,
    concepts: [
      {
        id: 'concept-tnf',
        revision: 2,
        lifecycleStatus: 'active',
        mergedIntoConceptId: null,
        labels: [{ language: { kind: 'language', tag: 'en' }, text: 'TNF-α' }],
        subjectFields: ['immunology'],
        definitions: [
          {
            id: 'def-tnf-1',
            language: { kind: 'language', tag: 'en' },
            text: 'Pro-inflammatory cytokine evaluated in synthetic periodontal assays.',
            evidenceIds: ['ev-concept-tnf'],
          },
        ],
        notes: 'Audit note: verify clinical assay cutoff before linking.',
        domainProfileIds: [],
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'concept-il6',
        revision: 1,
        lifecycleStatus: 'active',
        mergedIntoConceptId: null,
        labels: [{ language: { kind: 'language', tag: 'en' }, text: 'IL-6' }],
        subjectFields: ['immunology'],
        definitions: [],
        notes: '',
        domainProfileIds: [],
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    expressions: [
      {
        id: 'expr-tnf-en',
        conceptId: 'concept-tnf',
        revision: 2,
        text: 'TNF-α',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        lifecycleStatus: 'active',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'expr-tnf-tr',
        conceptId: 'concept-tnf',
        revision: 1,
        text: 'tümör nekroz faktörü alfa',
        language: { kind: 'language', tag: 'tr' },
        role: 'preferred',
        lifecycleStatus: 'active',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'expr-tnf-var',
        conceptId: 'concept-tnf',
        revision: 1,
        text: 'TNF alpha',
        language: { kind: 'language', tag: 'en' },
        role: 'alternative',
        lifecycleStatus: 'active',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'expr-il6-en',
        conceptId: 'concept-il6',
        revision: 1,
        text: 'IL-6',
        language: { kind: 'language', tag: 'en' },
        role: 'preferred',
        lifecycleStatus: 'active',
        lexicalMetadata: DEFAULT_LEXICAL_METADATA,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    assertions: [
      {
        id: 'assertion-active-1',
        expressionId: 'expr-tnf-en',
        field: 'text',
        value: 'TNF-α',
        recordRevision: 2,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
        status: 'active',
        revokedAt: null,
        revocationReason: null,
      },
      {
        id: 'assertion-revoked-0',
        expressionId: 'expr-tnf-en',
        field: 'text',
        value: 'TNF-α',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
        status: 'revoked',
        revokedAt: TS,
        revocationReason: 'Prior assertion revoked during audit.',
      },
      {
        id: 'assertion-stale-value-1',
        expressionId: 'expr-il6-en',
        field: 'text',
        value: 'IL-6 (outdated)',
        recordRevision: 1,
        kind: 'user-confirmed',
        actor: 'local-user',
        assertedAt: TS,
        status: 'active',
        revokedAt: null,
        revocationReason: null,
      },
    ],
    provenance: [
      {
        id: 'prov-retained',
        expressionId: 'expr-tnf-en',
        kind: 'reviewed-candidate',
        createdAt: TS,
        source: {
          documentId: 'doc-retained-1',
          runId: 'run-retained-1',
          start,
          end,
        },
        externalRef: null,
      },
      {
        id: 'prov-staged',
        expressionId: 'expr-tnf-tr',
        kind: 'staged-import',
        createdAt: TS,
        source: null,
        externalRef: {
          origin: 'staged-import',
          importFormat: 'csv',
          fileDigest: SHA,
          mappingDigest: SHA,
          rowIndex: 2,
          reviewedAction: 'create-new-concept',
          sourceLabel: 'periodontology-terms.csv',
        },
      },
      {
        id: 'prov-enrichment',
        expressionId: 'expr-tnf-var',
        kind: 'reviewed-enrichment',
        createdAt: TS,
        source: null,
        externalRef: {
          origin: 'reviewed-enrichment',
          packetId: 'packet-1122334455',
          taskId: 'task-aabbccddee',
          slotId: 'slot-1',
          responseDigest: SHA,
          suggestionId: 'sugg-1',
          sourceLabel: 'Offline Review Packet',
        },
      },
    ],
    evidence: [
      {
        id: 'ev-concept-tnf',
        targetKind: 'concept-metadata',
        targetId: 'concept-tnf',
        evidenceType: 'user-review',
        claimSummary: 'Definition validated against synthetic standard.',
        sourceLabel: 'Synthetic Consensus Guideline',
        sourceDigest: null,
        referenceKey: 'SYN-2026-01',
        policyVersion: null,
        rightsStatus: 'user-authored',
        status: 'active',
        supersededById: null,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'ev-expr-tnf',
        targetKind: 'expression',
        targetId: 'expr-tnf-en',
        evidenceType: 'expert-review-designation',
        claimSummary: 'Greek alpha symbol must be preserved.',
        sourceLabel: 'Assay Nomenclature Note',
        sourceDigest: null,
        referenceKey: 'NOM-42',
        policyVersion: null,
        rightsStatus: 'user-authored',
        status: 'active',
        supersededById: null,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'ev-concept-il6',
        targetKind: 'concept-metadata',
        targetId: 'concept-il6',
        evidenceType: 'user-review',
        claimSummary: 'Should not appear under TNF-α.',
        sourceLabel: 'Unrelated IL-6 Source',
        sourceDigest: null,
        referenceKey: 'IL6-99',
        policyVersion: null,
        rightsStatus: 'user-authored',
        status: 'active',
        supersededById: null,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    relations: [],
    domainProfiles: [],
    decisions: [],
    documents: [
      {
        id: 'doc-retained-1',
        title: 'Periodontal Biomarkers Excerpt',
        text: RETAINED_TEXT,
        createdAt: TS,
      },
    ],
    runs: [
      {
        id: 'run-retained-1',
        documentId: 'doc-retained-1',
        algorithmVersion: 'v1',
        libraryRevision: 4,
        createdAt: TS,
        occurrences: [
          {
            id: 'occ-tnf-1',
            start,
            end,
            surface: 'TNF-α',
            expressionIds: ['expr-tnf-en'],
            conceptIds: ['concept-tnf'],
            state: 'known-form',
            resolvedConceptId: 'concept-tnf',
          },
        ],
      },
    ],
    batches: [],
    audit: [],
    recoveryHistory: [],
  });

  const envelope = await createBackup(snapshot);
  return Buffer.from(serializeBackupFile(envelope), 'utf8');
}

test('Lexicon surfaces active assertion counts, structured provenance, bounded quotes, notes, and linked evidence', async ({
  page,
}) => {
  const backupBuffer = await buildFixtureBackupBuffer();

  // Restore canonical v2 fixture atomically into empty browser IndexedDB
  await page.goto('/exchange');
  await page.getByTestId('data-task-restore').click();
  const restoreInput = page.locator('#backup-file-input');
  await expect(restoreInput).toBeEnabled();
  await restoreInput.setInputFiles({
    name: 'provenance-fixture.json',
    mimeType: 'application/json',
    buffer: backupBuffer,
  });
  await expect(page.getByTestId('restore-preview')).toContainText('Rev 4');
  await page.getByTestId('confirm-empty-restore').click();
  await expect(page.locator('main').getByRole('status')).toContainText(
    /Restored validated backup atomically/i,
  );

  // Navigate to /library and verify active-only assertion count (1 active, 1 revoked)
  await page.goto('/library');
  await expect(page.getByTestId('library-revision')).toContainText('Rev 5');
  await expect(page.getByTestId('user-confirmed-count')).toHaveText('1');

  // Inspect TNF-α concept in FocusedConceptInspectionBanner
  await page
    .getByTestId('lexicon-concept-row')
    .getByRole('button', { name: 'TNF-α', exact: true })
    .click();
  const inspector = page.getByTestId('focused-concept-banner');
  await expect(inspector.getByTestId('lexicon-inspector-title')).toHaveText('TNF-α');

  // Notes and definition evidenceIds badge
  await expect(inspector.getByTestId('inspector-concept-notes')).toContainText(
    'Audit note: verify clinical assay cutoff before linking.',
  );
  await expect(inspector.getByTestId('definition-evidence-badge')).toHaveText(
    'Synthetic Consensus Guideline · active',
  );

  // Structured externalRef provenance and privacy-preserving retained-source excerpt disclosure
  await expect(inspector).toContainText('Periodontal Biomarkers Excerpt');
  const inspectorDisclosure = inspector.getByTestId('inspector-provenance-excerpt-disclosure');
  await expect(inspectorDisclosure).toBeVisible();
  // Collapsed by default so retained source text is not passively exposed on screen
  await expect(inspectorDisclosure).not.toHaveAttribute('open', '');
  await expect(inspector.getByTestId('inspector-provenance-exact-span')).toBeHidden();

  // Expanding reveals verbatim exact span separated from surrounding context (no quotation marks)
  await inspectorDisclosure.locator('summary').click();
  await expect(inspector.getByTestId('inspector-provenance-exact-span')).toBeVisible();
  await expect(inspector.getByTestId('inspector-provenance-exact-span').locator('mark')).toHaveText(
    'TNF-α',
  );
  await expect(inspector.getByTestId('inspector-provenance-context')).toContainText(
    'confirm that elevated',
  );
  await expect(inspector.getByTestId('inspector-provenance-context')).toContainText(
    'concentrations correlate',
  );
  await expect(inspector).toContainText(
    'periodontology-terms.csv (CSV, row 3, create-new-concept)',
  );
  await expect(inspector).toContainText(
    'Offline Review Packet (packet packet-1, task task-aab)',
  );
  await expect(inspector).not.toContainText('No retained source');

  // Read-only Evidence section lists concept-metadata + expression evidence, excluding other concepts
  const evidenceSection = inspector.getByTestId('inspector-evidence-section');
  await expect(evidenceSection.getByTestId('inspector-evidence-item')).toHaveCount(2);
  await expect(evidenceSection).toContainText('Synthetic Consensus Guideline');
  await expect(evidenceSection).toContainText('SYN-2026-01');
  await expect(evidenceSection).toContainText('Assay Nomenclature Note');
  await expect(evidenceSection).toContainText('NOM-42');
  await expect(evidenceSection).not.toContainText('Unrelated IL-6 Source');

  if (process.env.CAPTURE_PROVENANCE_SCREENSHOTS === '1') {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.screenshot({ path: '/tmp/lexicon-inspector-provenance.png', fullPage: true });
  }

  // Concept-grouped ExpressionList view (detailed cards)
  await page.getByTestId('lexicon-detailed-view').click();
  const conceptCard = page.getByTestId('concept-card').filter({ hasText: 'TNF-α' });
  await expect(conceptCard).toContainText(
    'periodontology-terms.csv (CSV, row 3, create-new-concept)',
  );
  await expect(conceptCard).toContainText(
    'Offline Review Packet (packet packet-1, task task-aab)',
  );
  const groupedDisclosure = conceptCard.getByTestId('expression-provenance-excerpt-disclosure');
  await expect(groupedDisclosure).not.toHaveAttribute('open', '');
  await groupedDisclosure.locator('summary').click();
  await expect(conceptCard.getByTestId('expression-provenance-exact-span').locator('mark')).toHaveText(
    'TNF-α',
  );
  await expect(conceptCard.getByTestId('expression-provenance-context')).toContainText(
    'concentrations correlate',
  );

  // Flat Expressions tab view
  await page.getByRole('tab', { name: 'Expressions', exact: true }).click();
  await expect(page.locator('table.data-table')).toContainText(
    'periodontology-terms.csv (CSV, row 3, create-new-concept)',
  );
  await expect(page.locator('table.data-table')).toContainText(
    'Offline Review Packet (packet packet-1, task task-aab)',
  );
  const flatDisclosure = page.getByTestId('expression-provenance-excerpt-disclosure');
  await expect(flatDisclosure).not.toHaveAttribute('open', '');
  await flatDisclosure.locator('summary').click();
  await expect(page.getByTestId('expression-provenance-exact-span').locator('mark')).toHaveText(
    'TNF-α',
  );

  if (process.env.CAPTURE_PROVENANCE_SCREENSHOTS === '1') {
    await page.screenshot({ path: '/tmp/lexicon-expressions-provenance.png', fullPage: true });
  }

  // Revoke active user assertion in CurationPanel -> userConfirmed drops from 1 to 0
  // (stale value-mismatched active assertion on IL-6 remains excluded by isExpressionProtected)
  await page.getByRole('tab', { name: 'Concepts', exact: true }).click();
  await page.getByRole('combobox', { name: 'Concept', exact: true }).selectOption('concept-tnf');
  await page.getByRole('button', { name: /Revoke user assertion/i }).click();
  await page.getByRole('button', { name: 'Approve and save' }).click();
  await expect(page.getByTestId('library-revision')).toContainText('Rev 6');
  await expect(page.getByTestId('user-confirmed-count')).toHaveText('0');

  // Verify all 3 historical assertions (2 revoked + 1 stale value-mismatched) are retained in canonical backup
  await page.getByRole('link', { name: 'Data Management', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('data-task-backup').click();
  await page.getByRole('button', { name: /Download complete backup/i }).click();
  const downloadPath = await (await downloadPromise).path();
  const backup = JSON.parse(downloadPath ? await readFile(downloadPath, 'utf8') : '{}');
  expect(backup.snapshot.assertions).toHaveLength(3);
  expect(
    backup.snapshot.assertions.filter((a: { status: string }) => a.status === 'revoked'),
  ).toHaveLength(2);
});
