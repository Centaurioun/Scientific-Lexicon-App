import { describe, expect, it } from 'vitest';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { loadWp06PolicyFromWorkspace } from '@/application/writing-qa-editorial';
import { canonicalJson } from '@/domain/changes';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';
import {
  buildSyntheticWritingQaCanonicalSnapshot,
  SYNTHETIC_SINGLE_MARKDOWN_FIXTURE,
} from '@/domain/synthetic-writing-qa-fixtures';
import { WRITING_QA_LIMITS, WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';
import {
  assertionFixture,
  conceptFixture,
  expressionFixture,
} from '../fixtures/canonical-v2';

const FIXED_NOW = '2026-11-30T15:00:00.000Z';

describe('WP06 Q5 — Integrated bounded Scientific Writing QA engine', () => {
  it('orchestrates deterministic single-document QA across terminology, editorial policy, and phrasebank with zero canonical mutation', async () => {
    const snapshot = buildSyntheticWritingQaCanonicalSnapshot();
    const beforeSnap = JSON.stringify(snapshot);
    const workspace = buildSyntheticPhraseEditorialSample();
    const policy = await loadWp06PolicyFromWorkspace(workspace, 'syn-prof-en-us');

    const baseInput = {
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document' as const,
        format: 'markdown' as const,
        sourceLanguage: 'en' as const,
        targetLanguage: null,
        declaredSection: 'methods' as const,
        singleText: SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text,
        pairedSegments: [],
        enabledChecks: [
          'terminology-occurrences' as const,
          'terminology-consistency' as const,
          'editorial-policy' as const,
          'phrase-consistency' as const,
        ],
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: policy.profileId,
        policyWorkspaceRevision: policy.workspaceRevision,
        policyDigest: policy.policyDigest,
        maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
      },
      snapshot,
      policy,
      auditedAt: FIXED_NOW,
    };

    const r1 = await runScientificWritingQaAudit(baseInput);
    const r2 = await runScientificWritingQaAudit(baseInput);

    expect(JSON.stringify(snapshot)).toBe(beforeSnap);
    expect(r1.incomplete).toBe(false);
    expect(r1.findings.length).toBeGreaterThan(0);
    expect(r1.scopedGlossary.length).toBeGreaterThan(0);
    expect(r1.phraseReferences.length).toBeGreaterThan(0);
    expect(r1.policyDigest).toBe(policy.policyDigest);
    expect(canonicalJson(r1)).toBe(canonicalJson(r2));
  });

  it('enforces findingBudget without silent clipping (incomplete: true) and honors AbortSignal cancellation', async () => {
    const snapshot = buildSyntheticWritingQaCanonicalSnapshot();
    const workspace = buildSyntheticPhraseEditorialSample();
    const policy = await loadWp06PolicyFromWorkspace(workspace, 'syn-prof-en-us');

    const tightResult = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text,
        pairedSegments: [],
        enabledChecks: [
          'terminology-occurrences',
          'terminology-consistency',
          'editorial-policy',
        ],
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: policy.profileId,
        policyWorkspaceRevision: policy.workspaceRevision,
        policyDigest: policy.policyDigest,
        maxFindings: 2,
      },
      snapshot,
      policy,
      auditedAt: FIXED_NOW,
    });

    expect(tightResult.incomplete).toBe(true);
    expect(tightResult.incompleteReason).toBeTruthy();
    expect(tightResult.findings.length).toBeLessThanOrEqual(2);
    expect(tightResult.coverage.some((c) => c.status === 'incomplete')).toBe(true);

    // AbortSignal cancellation
    const controller = new AbortController();
    controller.abort();
    await expect(
      runScientificWritingQaAudit({
        request: {
          schemaVersion: WRITING_QA_SCHEMA_VERSION,
          mode: 'single-document',
          format: 'markdown',
          sourceLanguage: 'en',
          targetLanguage: null,
          declaredSection: 'methods',
          singleText: SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text,
          pairedSegments: [],
          enabledChecks: ['terminology-occurrences'],
          libraryRevision: snapshot.libraryRevision,
          selectedExpressionIds: null,
          policyProfileId: null,
          policyWorkspaceRevision: null,
          policyDigest: null,
          maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
        },
        snapshot,
        policy: null,
        auditedAt: FIXED_NOW,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('suppresses editorial suggestedForm with protectedOverlap: true for user-confirmed en-GB protected terms', async () => {
    const baseSnap = buildSyntheticWritingQaCanonicalSnapshot();
    const snapshot = {
      ...baseSnap,
      concepts: [
        ...baseSnap.concepts,
        conceptFixture('syn-c-utilise-gb', { createdAt: FIXED_NOW }),
      ],
      expressions: [
        ...baseSnap.expressions,
        expressionFixture('syn-e-utilise-gb', 'syn-c-utilise-gb', 'utilise', {
          language: { kind: 'language', tag: 'en-GB' },
          role: 'preferred',
          createdAt: FIXED_NOW,
        }),
      ],
      assertions: [
        ...baseSnap.assertions,
        assertionFixture('syn-a-utilise-gb', 'syn-e-utilise-gb', 'utilise', 0, FIXED_NOW),
      ],
    };
    const workspace = buildSyntheticPhraseEditorialSample();
    const policy = await loadWp06PolicyFromWorkspace(workspace, 'syn-prof-en-us');

    const result = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: 'In this assay we utilise standard synthetic controls.',
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'editorial-policy'],
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: policy.profileId,
        policyWorkspaceRevision: policy.workspaceRevision,
        policyDigest: policy.policyDigest,
        maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
      },
      snapshot,
      policy,
      auditedAt: FIXED_NOW,
    });

    const editorialFinding = result.findings.find(
      (f) => f.kind === 'editorial-preferred-form' && f.observedSurface === 'utilise',
    );
    expect(editorialFinding).toBeDefined();
    expect(editorialFinding?.protectedOverlap).toBe(true);
    expect(editorialFinding?.suggestedForm).toBeNull();
  });
});
