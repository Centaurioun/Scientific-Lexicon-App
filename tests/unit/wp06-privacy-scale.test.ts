import { describe, expect, it, vi } from 'vitest';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import { exportWritingQaReport } from '@/application/writing-qa-export';
import { parseBackupFileText } from '@/domain/backup';
import { parseAndVerifyPhraseEditorialPortableText } from '@/domain/phrasebank-portable';
import { legacySnapshotFixtureAsV2 } from '../fixtures/canonical-v2';
import {
  buildSyntheticWritingQaCanonicalSnapshot,
  SYNTHETIC_SINGLE_MARKDOWN_FIXTURE,
} from '@/domain/synthetic-writing-qa-fixtures';
import {
  WRITING_QA_LIMITS,
  WRITING_QA_REPORT_FORMAT,
  WRITING_QA_SCHEMA_VERSION,
} from '@/domain/writing-qa';
import { WritingQaSessionController } from '@/features/writing-qa/writing-qa-controller';

const FIXED_NOW = '2026-11-30T15:00:00.000Z';
const SENTINEL = 'SENTINEL_WP06_PRIVACY_7741';

describe('WP06 Q7 — Advisory report export, session controller invalidation, privacy & bounded scale', () => {
  it('refuses incomplete exports, omits full source by default, requires explicit excerpt consent, escapes CSV formula cells, and rejects report JSON as canonical/WP05 backup', async () => {
    const snapshot = buildSyntheticWritingQaCanonicalSnapshot();
    const textWithSentinel = `${SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text}\nPrivate synthetic sentence containing ${SENTINEL} and =HYPERLINK("https://example.invalid").`;

    const result = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: textWithSentinel,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'terminology-consistency'],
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

    // Default JSON report omits full source & sentinel text
    const jsonExport = exportWritingQaReport({
      result,
      format: 'json',
      includeExcerpts: false,
      syntheticExcerptConsent: false,
      singleText: textWithSentinel,
      pairedSegments: [],
      exportedAt: FIXED_NOW,
    });
    expect(jsonExport.content).not.toContain(SENTINEL);
    const parsed = JSON.parse(jsonExport.content);
    expect(parsed.format).toBe(WRITING_QA_REPORT_FORMAT);
    expect(parsed.version).toBe(1);
    expect(parsed.includeExcerpts).toBe(false);

    // Must be REJECTED by canonical backup parser and WP05 portable workspace parser
    await expect(parseBackupFileText(jsonExport.content)).rejects.toThrow();
    await expect(parseAndVerifyPhraseEditorialPortableText(jsonExport.content)).rejects.toThrow();

    // Excerpts require explicit consent
    expect(() =>
      exportWritingQaReport({
        result,
        format: 'markdown',
        includeExcerpts: true,
        syntheticExcerptConsent: false,
        singleText: textWithSentinel,
        pairedSegments: [],
        exportedAt: FIXED_NOW,
      }),
    ).toThrow(/consent/i);

    // Incomplete audit result MUST refuse export (fail-closed)
    const incompleteResult = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'markdown',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: textWithSentinel,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences'],
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: 1,
      },
      snapshot,
      policy: null,
      auditedAt: FIXED_NOW,
    });
    expect(incompleteResult.incomplete).toBe(true);
    expect(() =>
      exportWritingQaReport({
        result: incompleteResult,
        format: 'json',
        includeExcerpts: false,
        syntheticExcerptConsent: false,
        singleText: textWithSentinel,
        pairedSegments: [],
        exportedAt: FIXED_NOW,
      }),
    ).toThrow(/incomplete/i);

    // CSV formula injection escaping test
    const formulaSnapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 1,
      concepts: [{ id: 'c-f', revision: 0, createdAt: FIXED_NOW, updatedAt: FIXED_NOW }],
      expressions: [
        {
          id: 'e-f-alt',
          conceptId: 'c-f',
          revision: 0,
          text: '=CMD',
          language: { kind: 'shared' },
          role: 'nonpreferred',
          createdAt: FIXED_NOW,
          updatedAt: FIXED_NOW,
        },
        {
          id: 'e-f-pref',
          conceptId: 'c-f',
          revision: 0,
          text: '+SUM',
          language: { kind: 'shared' },
          role: 'preferred',
          createdAt: FIXED_NOW,
          updatedAt: FIXED_NOW,
        },
      ],
      assertions: [],
      provenance: [],
      documents: [],
      runs: [],
      batches: [],
      audit: [],
    });
    const formulaAudit = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: 'Cell value =CMD should be escaped.',
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences'],
        libraryRevision: 1,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: 100,
      },
      snapshot: formulaSnapshot,
      policy: null,
      auditedAt: FIXED_NOW,
    });
    const csvExport = exportWritingQaReport({
      result: formulaAudit,
      format: 'csv',
      includeExcerpts: false,
      syntheticExcerptConsent: false,
      singleText: 'Cell value =CMD should be escaped.',
      pairedSegments: [],
      exportedAt: FIXED_NOW,
    });
    expect(csvExport.content).toContain("'=CMD");
    expect(csvExport.content).toContain("'+SUM");
  });

  it('invalidates stale results immediately on any input/revision change, enforces >2 MiB pre-read portable policy guard, and executes with zero fetch calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected network fetch during WP06 session!');
    });

    try {
      const snapshot = buildSyntheticWritingQaCanonicalSnapshot();
      const ctrl = new WritingQaSessionController();
      ctrl.setCanonicalSnapshot(snapshot);
      ctrl.loadSyntheticSingleMarkdownFixture();

      await ctrl.runAudit();
      expect(ctrl.getState().result).not.toBeNull();
      expect(ctrl.getState().status).toBe('ready');

      // Modifying source text invalidates previous result immediately
      ctrl.setSingleText(`${ctrl.getState().singleText}\nEdited line.`);
      expect(ctrl.getState().result).toBeNull();
      expect(ctrl.getState().status).toBe('idle');

      // Re-run then bump libraryRevision -> invalidates immediately
      await ctrl.runAudit();
      expect(ctrl.getState().result).not.toBeNull();
      ctrl.setCanonicalSnapshot({ ...snapshot, libraryRevision: snapshot.libraryRevision + 1 });
      expect(ctrl.getState().result).toBeNull();

      // Pre-read > 2 MiB guard on optional portable policy upload (arrayBuffer MUST NOT be invoked!)
      const arrayBufferSpy = vi.fn(async () => new ArrayBuffer(0));
      const oversizedFakeFile = {
        name: 'oversized.json',
        size: WRITING_QA_LIMITS.maxPortablePolicyBytes + 1,
        arrayBuffer: arrayBufferSpy,
      } as unknown as File;

      await expect(ctrl.loadPortablePolicyFile(oversizedFakeFile, true)).rejects.toThrow(/2 MiB/i);
      expect(arrayBufferSpy).not.toHaveBeenCalled();

      ctrl.dispose();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('completes bounded-scale stress inputs (60k chars + 500 expressions and 100 paired segments) deterministically without silent clipping', async () => {
    const manyConcepts = Array.from({ length: 500 }, (_, i) => ({
      id: `c-scale-${i}`,
      revision: 0,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    }));
    const manyExpressions = Array.from({ length: 500 }, (_, i) => ({
      id: `e-scale-${i}`,
      conceptId: `c-scale-${i}`,
      revision: 0,
      text: `synterm${i}`,
      language: { kind: 'language' as const, tag: 'en' as const },
      role: 'preferred' as const,
      createdAt: FIXED_NOW,
      updatedAt: FIXED_NOW,
    }));
    const scaleSnapshot = legacySnapshotFixtureAsV2({
      schemaVersion: 1,
      libraryRevision: 1,
      concepts: manyConcepts,
      expressions: manyExpressions,
      assertions: [],
      provenance: [],
      documents: [],
      runs: [],
      batches: [],
      audit: [],
    });

    const chunk = 'Synthetic methods narrative referencing synterm0 and synterm42 at p < 0.05.\n';
    const bigText = chunk.repeat(800); // ~60,800 chars
    expect(bigText.length).toBeGreaterThan(55_000);

    const t0 = performance.now();
    const res = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'single-document',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: null,
        declaredSection: 'methods',
        singleText: bigText,
        pairedSegments: [],
        enabledChecks: ['terminology-occurrences', 'terminology-consistency'],
        libraryRevision: 1,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
      },
      snapshot: scaleSnapshot,
      policy: null,
      auditedAt: FIXED_NOW,
    });
    const elapsedMs = performance.now() - t0;

    expect(res.incomplete).toBe(false);
    expect(res.selectedExpressionCount).toBe(500);
    expect(elapsedMs).toBeLessThan(10_000);

    // 100 paired segments at exact cap
    const pairs100 = Array.from({ length: WRITING_QA_LIMITS.maxPairedSegments }, (_, i) => ({
      id: `seg-${i}`,
      section: 'methods' as const,
      sourceText: `Segment ${i} measured synterm0 at 0.05 (10%).`,
      targetText: `Bölüm ${i} içinde synterm0 0,05 (%10) olarak ölçüldü.`,
    }));
    const biRes = await runScientificWritingQaAudit({
      request: {
        schemaVersion: WRITING_QA_SCHEMA_VERSION,
        mode: 'bilingual-pair',
        format: 'txt',
        sourceLanguage: 'en',
        targetLanguage: 'tr',
        declaredSection: 'all',
        singleText: null,
        pairedSegments: pairs100,
        enabledChecks: ['bilingual-terminology', 'bilingual-surface-checks'],
        libraryRevision: 1,
        selectedExpressionIds: null,
        policyProfileId: null,
        policyWorkspaceRevision: null,
        policyDigest: null,
        maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
      },
      snapshot: scaleSnapshot,
      policy: null,
      auditedAt: FIXED_NOW,
    });
    expect(biRes.incomplete).toBe(false);
    expect(
      biRes.findings.some((f) => f.kind === 'bilingual-numeric-surface-diff'),
    ).toBe(false);
  });
});
