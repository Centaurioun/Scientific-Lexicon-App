import { describe, expect, it } from 'vitest';
import { loadWp06PolicyFromWorkspace } from '@/application/writing-qa-editorial';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';
import { parseQaAuditRequest } from '@/domain/writing-qa';

const FIXED_NOW = '2026-12-01T00:00:00.000Z';

describe('B1-02: Independent Protected-Term Guard and Fail-Closed Coverage Safety (P0)', () => {
  it('suppresses editorial suggestedForm when a user-confirmed protected expression falls beyond the 1,000-expression cap and terminology checks are disabled', async () => {
    for (const partition of [BLOCK01_SYNTHETIC_DEV_PARTITION, BLOCK01_SYNTHETIC_EVAL_PARTITION]) {
      const policy = await loadWp06PolicyFromWorkspace(
        partition.editorialWorkspace,
        partition.editorialProfileId,
      );

      const res = await runScientificWritingQaAudit({
        request: parseQaAuditRequest({
          schemaVersion: 1,
          mode: 'single-document',
          format: 'markdown',
          sourceLanguage: 'en',
          targetLanguage: null,
          declaredSection: 'all',
          singleText: partition.wholeManuscriptMarkdown,
          pairedSegments: [],
          enabledChecks: ['editorial-policy'],
          libraryRevision: partition.overCapSnapshot.libraryRevision,
          selectedExpressionIds: null,
          policyProfileId: policy.profileId,
          policyWorkspaceRevision: policy.workspaceRevision,
          policyDigest: policy.policyDigest,
          maxFindings: 500,
        }),
        snapshot: partition.overCapSnapshot,
        policy,
        auditedAt: FIXED_NOW,
      });

      expect(res.protectedCoverage?.status).toBe('complete');
      const collisionFinding = res.findings.find(
        (f) =>
          f.category === 'editorial' &&
          f.observedSurface === partition.targetProtectedOverCapSurface,
      );
      expect(collisionFinding).toBeDefined();
      expect(collisionFinding?.protectedOverlap).toBe(true);
      expect(collisionFinding?.suggestedForm).toBeNull();
    }
  });

  it('suppresses editorial suggestedForm even when selectedExpressionIds excludes the user-confirmed protected expression', async () => {
    const partition = BLOCK01_SYNTHETIC_DEV_PARTITION;
    const policy = await loadWp06PolicyFromWorkspace(
      partition.editorialWorkspace,
      partition.editorialProfileId,
    );

    const res = await runScientificWritingQaAudit({
      request: parseQaAuditRequest({
        schemaVersion: 1,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'all',
        singleText: partition.wholeManuscriptMarkdown,
        pairedSegments: [],
        enabledChecks: ['editorial-policy'],
        libraryRevision: partition.overCapSnapshot.libraryRevision,
        selectedExpressionIds: ['a-dev-e-filler-0001-en'],
        policyProfileId: policy.profileId,
        policyWorkspaceRevision: policy.workspaceRevision,
        policyDigest: policy.policyDigest,
        maxFindings: 500,
      }),
      snapshot: partition.overCapSnapshot,
      policy,
      auditedAt: FIXED_NOW,
    });

    expect(res.protectedCoverage?.status).toBe('complete');
    const collisionFinding = res.findings.find(
      (f) =>
        f.category === 'editorial' &&
        f.observedSurface === partition.targetProtectedOverCapSurface,
    );
    expect(collisionFinding).toBeDefined();
    expect(collisionFinding?.protectedOverlap).toBe(true);
    expect(collisionFinding?.suggestedForm).toBeNull();
  });

  it('fails closed by suppressing all editorial suggestedForm replacements and marking audit incomplete when protected coverage is incomplete or unavailable', async () => {
    const partition = BLOCK01_SYNTHETIC_DEV_PARTITION;
    const policy = await loadWp06PolicyFromWorkspace(
      partition.editorialWorkspace,
      partition.editorialProfileId,
    );

    // Case A: snapshot is unavailable (null) while editorial policy is active
    const unavailRes = await runScientificWritingQaAudit({
      request: parseQaAuditRequest({
        schemaVersion: 1,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: 'In the protocol we utilized standardized buffers on alveolar bone matrix.',
        pairedSegments: [],
        enabledChecks: ['editorial-policy'],
        libraryRevision: null,
        selectedExpressionIds: null,
        policyProfileId: policy.profileId,
        policyWorkspaceRevision: policy.workspaceRevision,
        policyDigest: policy.policyDigest,
        maxFindings: 500,
      }),
      snapshot: null,
      policy,
      auditedAt: FIXED_NOW,
    });

    expect(unavailRes.protectedCoverage?.status).toBe('unavailable');
    expect(unavailRes.incomplete).toBe(true);
    expect(unavailRes.incompleteReason).toMatch(/protected/i);
    expect(unavailRes.findings.length).toBeGreaterThan(0);
    for (const finding of unavailRes.findings) {
      expect(finding.suggestedForm).toBeNull();
    }

    // Case B: protected expression budget exceeded (incomplete protected coverage)
    const incompleteProtectedRes = await runScientificWritingQaAudit({
      request: parseQaAuditRequest({
        schemaVersion: 1,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: 'In the protocol we utilized standardized buffers on alveolar bone matrix.',
        pairedSegments: [],
        enabledChecks: ['editorial-policy'],
        libraryRevision: partition.overCapSnapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: policy.profileId,
        policyWorkspaceRevision: policy.workspaceRevision,
        policyDigest: policy.policyDigest,
        maxFindings: 500,
      }),
      snapshot: partition.overCapSnapshot,
      policy,
      auditedAt: FIXED_NOW,
      protectedCoverageLimits: {
        maxProtectedExpressions: 1,
        maxProtectedSpanOccurrences: 100,
      },
    });

    expect(incompleteProtectedRes.protectedCoverage?.status).toBe('incomplete');
    expect(incompleteProtectedRes.incomplete).toBe(true);
    expect(incompleteProtectedRes.incompleteReason).toMatch(/protected/i);
    for (const finding of incompleteProtectedRes.findings) {
      expect(finding.suggestedForm).toBeNull();
    }
  });
});
