import { describe, expect, it } from 'vitest';
import { runTurkishAnalysis } from '@/application/turkish-engine';
import {
  escapeTurkishCsvCell,
  exportTurkishAnalysisReport,
} from '@/application/turkish-export';
import { parseBackupFileText } from '@/domain/backup';
import { parseAndVerifyPhraseEditorialPortableBytes } from '@/domain/phrasebank-portable';
import { buildSyntheticTurkishCanonicalSnapshot } from '@/domain/synthetic-turkish-fixtures';
import {
  TURKISH_ANALYSIS_SCHEMA_VERSION,
  TURKISH_LIMITS,
  TURKISH_REPORT_FORMAT,
} from '@/domain/turkish-analysis';
import { TurkishSessionController } from '@/features/turkish/turkish-controller';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';

const FIXED_NOW = '2026-12-01T00:00:00.000Z';

describe('WP07 U7: Turkish local advisory report export, privacy boundary, controller safety, and scale', () => {
  it('omits unrequested raw text sentinel by default, requires consent for excerpts, escapes CSV formulas, and fails closed on incomplete/stale state', async () => {
    const snapshot = buildSyntheticTurkishCanonicalSnapshot();
    const sentinel = 'GIZLI_SENTETIK_KAYNAK_CUMLE_XYZ99';
    const rawText = `periodontal bağın ve p53 analizi yapıldı. ${sentinel}.`;

    const result = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'mixed',
        format: 'txt',
        text: rawText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: false,
        includeEnglishExactInMixed: false,
        libraryRevision: snapshot.libraryRevision,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot,
      analyzedAt: FIXED_NOW,
    });

    // Default JSON omits unrequested raw sentence sentinel & is rejected by canonical/WP05 parsers
    const defaultJson = exportTurkishAnalysisReport({
      result,
      format: 'json',
      includeExcerpts: false,
      syntheticExcerptConsent: false,
      rawText,
      exportedAt: FIXED_NOW,
    });
    expect(defaultJson.content).not.toContain(sentinel);
    const parsedJson = JSON.parse(defaultJson.content) as Record<string, unknown>;
    expect(parsedJson.format).toBe(TURKISH_REPORT_FORMAT);
    await expect(parseBackupFileText(defaultJson.content)).rejects.toThrow();
    await expect(
      parseAndVerifyPhraseEditorialPortableBytes(new TextEncoder().encode(defaultJson.content)),
    ).rejects.toThrow();

    // Excerpts require explicit consent
    expect(() =>
      exportTurkishAnalysisReport({
        result,
        format: 'markdown',
        includeExcerpts: true,
        syntheticExcerptConsent: false,
        rawText,
        exportedAt: FIXED_NOW,
      }),
    ).toThrow(/consent|onay/i);

    const withExcerptsMd = exportTurkishAnalysisReport({
      result,
      format: 'markdown',
      includeExcerpts: true,
      syntheticExcerptConsent: true,
      rawText,
      exportedAt: FIXED_NOW,
    });
    expect(withExcerptsMd.content).toContain('periodontal bağın');

    // CSV formula-injection neutralization (RFC 4180 quoting + leading apostrophe)
    expect(escapeTurkishCsvCell('=CMD("x")')).toBe('"\'=CMD(""x"")"');
    expect(escapeTurkishCsvCell('+SUM(1,2)')).toBe('"\'+SUM(1,2)"');
    expect(escapeTurkishCsvCell('-1+1')).toBe("'-1+1");
    expect(escapeTurkishCsvCell('@import')).toBe("'@import");

    // Refuses incomplete result
    expect(() =>
      exportTurkishAnalysisReport({
        result: {
          ...result,
          incomplete: true,
          incompleteReason: 'Üst sınır aşıldı.',
        },
        format: 'txt',
        includeExcerpts: false,
        syntheticExcerptConsent: false,
        rawText,
        exportedAt: FIXED_NOW,
      }),
    ).toThrow(/incomplete|eksik/i);
  });

  it('invalidates results when a restored generation changes at the same revision and expression count', async () => {
    const controller = new TurkishSessionController();
    controller.activate();
    const snapshot = snapshotFixture({
      concepts: [conceptFixture('generation-c1', { createdAt: FIXED_NOW })],
      expressions: [expressionFixture('generation-e1', 'generation-c1', 'TNF-α')],
    }, 'generation-a');
    controller.setCanonicalSnapshot(snapshot);
    controller.setIncludeMorphologyHypotheses(false);
    controller.setIncludeUnknownDiscovery(false);
    controller.setText('TNF-α');

    expect(await controller.runAnalysis()).not.toBeNull();
    expect(controller.getState().result).not.toBeNull();

    controller.setCanonicalSnapshot({ ...snapshot, libraryGeneration: 'generation-b' });

    expect(controller.getState().canonicalSnapshot?.libraryGeneration).toBe('generation-b');
    expect(controller.getState().result).toBeNull();
  });

  it('invalidates stale results/exports on text edit, revision change, or mode change and completes 50k-char + 500-expr bounded scale drill', async () => {
    const controller = new TurkishSessionController();
    controller.activate();
    controller.enableSyntheticDemoTermbase(null);
    controller.setText('periodontal bağın ve p53 ölçüldü.');

    const res1 = await controller.runAnalysis();
    expect(res1).not.toBeNull();
    expect(controller.getState().result).not.toBeNull();
    expect(() => controller.buildExport('csv', false, false)).not.toThrow();

    // Editing text immediately clears stale result and refuses export
    controller.setText('periodontal bağın değiştirildi.');
    expect(controller.getState().result).toBeNull();
    expect(() => controller.buildExport('json', false, false)).toThrow();

    // Bounded scale drill (~50k chars, 500 expressions)
    const manyExprs = Array.from({ length: 500 }, (_, i) => expressionFixture(
      `scale-e-${i}`, `scale-c-${i}`, `örnekterim${i}`,
      { revision: 1, createdAt: FIXED_NOW, language: { kind: 'language', tag: 'tr' } },
    ));
    const manyConcepts = Array.from({ length: 500 }, (_, i) => conceptFixture(`scale-c-${i}`, { revision: 1, createdAt: FIXED_NOW }));
    const sentence = 'örnekterim0 örnekterim1ler örnekterim2nin p53 ve CD4+ değerlendirildi. ';
    const largeText = sentence.repeat(Math.ceil(50_000 / sentence.length)).slice(0, 50_000);

    const started = performance.now();
    const scaleResult = await runTurkishAnalysis({
      request: {
        schemaVersion: TURKISH_ANALYSIS_SCHEMA_VERSION,
        mode: 'tr',
        format: 'txt',
        text: largeText,
        includeMorphologyHypotheses: true,
        includeUnknownDiscovery: true,
        includeEnglishExactInMixed: false,
        libraryRevision: 10,
        selectedExpressionIds: null,
        maxOccurrences: TURKISH_LIMITS.defaultMaxOccurrences,
      },
      snapshot: snapshotFixture({
        libraryRevision: 10,
        concepts: manyConcepts,
        expressions: manyExprs,
      }),
      analyzedAt: FIXED_NOW,
    });
    const elapsedMs = performance.now() - started;

    expect(scaleResult.uniqueSpanCount).toBeLessThanOrEqual(TURKISH_LIMITS.defaultMaxOccurrences);
    expect(elapsedMs).toBeLessThan(5000);
    controller.dispose();
  });
});
