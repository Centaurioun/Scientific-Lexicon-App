import { describe, expect, it } from 'vitest';
import { loadWp06PolicyFromWorkspace } from '@/application/writing-qa-editorial';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';
import {
  buildSyntheticWritingQaCanonicalSnapshot,
  SYNTHETIC_BILINGUAL_PAIR_FIXTURE,
  SYNTHETIC_ORACLE_G5_BOUNDARY_NOTE,
  SYNTHETIC_SINGLE_MARKDOWN_FIXTURE,
  SYNTHETIC_WRITING_QA_ORACLE_EXPECTATIONS,
} from '@/domain/synthetic-writing-qa-fixtures';
import { WRITING_QA_LIMITS, WRITING_QA_SCHEMA_VERSION } from '@/domain/writing-qa';

const FIXED_NOW = '2026-11-30T15:00:00.000Z';

describe('WP06 Q8 — Synthetic single-document & paired EN/TR fixture oracle (deterministic engineering parity != G5)', () => {
  it('matches all expected positive and negative oracle assertions on the synthetic single-document Markdown fixture', async () => {
    const snapshot = buildSyntheticWritingQaCanonicalSnapshot();
    const policy = await loadWp06PolicyFromWorkspace(
      buildSyntheticPhraseEditorialSample(),
      'syn-prof-en-us',
    );

    const res = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.declaredSection,
        singleText: SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text,
        pairedSegments: [],
        enabledChecks: [
          'terminology-occurrences',
          'terminology-consistency',
          'editorial-policy',
          'phrase-consistency',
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
    });

    expect(res.incomplete).toBe(false);
    expect(SYNTHETIC_ORACLE_G5_BOUNDARY_NOTE).toMatch(/G5 NOT ESTABLISHED/i);

    for (const f of res.findings) {
      if (f.sourceSpan) {
        expect(
          SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text.slice(f.sourceSpan.start, f.sourceSpan.end),
        ).toBe(f.sourceSpan.surface);
      }
      if (f.protectedOverlap) {
        expect(f.suggestedForm).toBeNull();
      }
    }

    for (const expected of SYNTHETIC_WRITING_QA_ORACLE_EXPECTATIONS.singleDocumentRequired) {
      const match = res.findings.find(
        (f) => f.kind === expected.kind && f.observedSurface === expected.observedSurface,
      );
      expect(match, `Expected finding ${expected.kind} on "${expected.observedSurface}"`).toBeDefined();
      if (expected.suggestedForm !== undefined) {
        expect(match?.suggestedForm).toBe(expected.suggestedForm);
      }
    }

    for (const forbidden of SYNTHETIC_WRITING_QA_ORACLE_EXPECTATIONS.singleDocumentForbidden) {
      const hit = res.findings.find(
        (f) => f.kind === forbidden.kind && f.observedSurface === forbidden.observedSurface,
      );
      expect(hit, `Forbidden finding ${forbidden.kind} on "${forbidden.observedSurface}"`).toBeUndefined();
    }
  });

  it('matches all expected positive and negative oracle assertions on the synthetic paired EN/TR fixture', async () => {
    const snapshot = buildSyntheticWritingQaCanonicalSnapshot();

    const res = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'bilingual-pair',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: 'tr',
        declaredSection: 'all',
        singleText: null,
        pairedSegments: SYNTHETIC_BILINGUAL_PAIR_FIXTURE.segments,
        enabledChecks: ['bilingual-terminology', 'bilingual-surface-checks'],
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
    });

    expect(res.incomplete).toBe(false);
    const segById = new Map(SYNTHETIC_BILINGUAL_PAIR_FIXTURE.segments.map((s) => [s.id, s]));
    for (const f of res.findings) {
      if (!f.segmentId) continue;
      const seg = segById.get(f.segmentId)!;
      if (f.sourceSpan) {
        expect(seg.sourceText.slice(f.sourceSpan.start, f.sourceSpan.end)).toBe(f.sourceSpan.surface);
      }
      if (f.targetSpan) {
        expect(seg.targetText.slice(f.targetSpan.start, f.targetSpan.end)).toBe(f.targetSpan.surface);
      }
    }

    for (const expected of SYNTHETIC_WRITING_QA_ORACLE_EXPECTATIONS.bilingualPairRequired) {
      const match = res.findings.find(
        (f) =>
          f.kind === expected.kind &&
          f.segmentId === expected.segmentId &&
          f.observedSurface === expected.observedSurface,
      );
      expect(
        match,
        `Expected bilingual finding ${expected.kind} on "${expected.observedSurface}" in ${expected.segmentId}`,
      ).toBeDefined();
    }

    for (const forbidden of SYNTHETIC_WRITING_QA_ORACLE_EXPECTATIONS.bilingualPairForbidden) {
      const hit = res.findings.find(
        (f) => f.kind === forbidden.kind && f.segmentId === forbidden.segmentId,
      );
      expect(
        hit,
        `Forbidden bilingual finding ${forbidden.kind} in ${forbidden.segmentId}`,
      ).toBeUndefined();
    }
  });
});
