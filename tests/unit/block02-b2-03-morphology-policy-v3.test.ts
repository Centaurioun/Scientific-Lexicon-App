import { describe, expect, it } from 'vitest';
import { analyzeTurkishMorphologyAndExact } from '@/application/turkish-morphology';
import { parseTurkishDocument, tokenizeTurkishDocument } from '@/application/turkish-tokenizer';
import { digest } from '@/domain/changes';
import { createEmptySnapshot, type Expression, type LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture } from '../fixtures/canonical-v2';
import {
  applyB2_03MetadataOverlay,
  B2_03_METADATA_OVERLAY,
} from '../fixtures/block02-b2-03-metadata-overlay';
import {
  BLOCK01_SYNTHETIC_DEV_PARTITION,
  BLOCK01_SYNTHETIC_EVAL_PARTITION,
} from '@/domain/block01-synthetic-challenge-fixtures';

const TS = '2026-12-01T00:00:00.000Z';
const OVERLAY_VERSION = 'b2-03-synthetic-tr-compound-overlay-v1';
const COMPOUND_ID = 'e-compound';

async function analyze(snapshot: LibrarySnapshot, text: string) {
  const parsedDocument = parseTurkishDocument(text, 'txt');
  const tokens = tokenizeTurkishDocument(parsedDocument);
  return analyzeTurkishMorphologyAndExact({
    snapshot,
    parsedDocument,
    tokens: tokens.tokens,
    mode: 'tr',
    includeMorphologyHypotheses: true,
    includeEnglishExactInMixed: false,
    morphologyPolicyVersion: 'tr-morph-v3',
    maxOccurrences: 100,
  });
}

function fixtureSnapshot(expressionMetadata?: Expression['lexicalMetadata']): LibrarySnapshot {
  const compound = expressionFixture(COMPOUND_ID, 'c-compound', 'diş minesi', {
    createdAt: TS,
    revision: 0,
    language: { kind: 'language', tag: 'tr' },
  });
  const bare = expressionFixture('e-bare', 'c-bare', 'doku', {
    createdAt: TS,
    revision: 0,
    language: { kind: 'language', tag: 'tr' },
  });
  return {
    ...createEmptySnapshot(),
    libraryRevision: 1,
    concepts: [conceptFixture('c-compound', { createdAt: TS, revision: 0 }), conceptFixture('c-bare', { createdAt: TS, revision: 0 })],
    expressions: [
      expressionMetadata ? { ...compound, lexicalMetadata: expressionMetadata } : compound,
      bare,
    ],
  };
}

describe('B2-03 active Turkish lexical policy v3', () => {
  it('abstains on unknown compound metadata and recognizes only the explicit synthetic overlay', async () => {
    const unclassified = fixtureSnapshot();
    const original = unclassified.expressions.find((e) => e.id === COMPOUND_ID)!;
    const overlay = {
      version: OVERLAY_VERSION,
      assignments: [{ expressionId: COMPOUND_ID, classKind: 'tr-possessive-3sg-compound' as const }],
    };
    const overlayDigest = await digest(overlay);
    const reviewedClass = {
      ...original.lexicalMetadata,
      classKind: 'tr-possessive-3sg-compound' as const,
      policyRevision: 1,
    };
    const classified = fixtureSnapshot(reviewedClass);

    expect(overlayDigest).toBe('64208087c0fc209bee4427c519f1be5864c48bf5f00f8dc70f1acc78d714bc8d');
    expect(classified.expressions[0]).toMatchObject({
      id: original.id,
      text: original.text,
      language: original.language,
      conceptId: original.conceptId,
    });
    expect(classified.provenance).toEqual(unclassified.provenance);
    expect((await analyze(unclassified, 'diş minesinde; diş mineleri')).morphologyHypotheses).toHaveLength(0);
    const positive = await analyze(classified, 'diş minesinde; diş mineleri');
    expect(positive.morphologyHypotheses.map((h) => h.surface)).toEqual(
      expect.arrayContaining(['diş minesinde', 'diş mineleri']),
    );
    expect(positive.morphologyHypotheses.every((h) => h.policyVersion === 'tr-morph-v3' && h.advisoryOnly)).toBe(true);
  });

  it('does not infer compounds from high-vowel endings and respects reviewed blocked forms', async () => {
    const bare = fixtureSnapshot();
    const unclassified = await analyze(bare, 'dokunda');
    expect(unclassified.morphologyHypotheses).toHaveLength(0);

    const blocked = fixtureSnapshot({
      classKind: 'tr-possessive-3sg-compound',
      allowlistedAlternates: [],
      blockedForms: ['diş minesinde'],
      note: '',
      policyRevision: 1,
    });
    expect((await analyze(blocked, 'diş minesinde')).morphologyHypotheses).toHaveLength(0);
  });

  it('compares unclassified and explicitly overlaid frozen text without changing its labels', async () => {
    const reports = [];
    for (const partition of [BLOCK01_SYNTHETIC_DEV_PARTITION, BLOCK01_SYNTHETIC_EVAL_PARTITION]) {
      const expected = new Set(partition.expectedSignals.turkishInflectedSurfaces);
      const original = await analyze(partition.snapshot, partition.turkishText);
      const overlaid = await analyze(applyB2_03MetadataOverlay(partition.snapshot), partition.turkishText);
      const measure = (surfaces: readonly string[]) => ({
        recognized: [...new Set(surfaces.filter((surface) => expected.has(surface)))].sort(),
        falsePositives: [...new Set(surfaces.filter((surface) => !expected.has(surface)))].sort(),
        abstentions: [...expected].filter((surface) => !surfaces.includes(surface)).sort(),
      });
      reports.push({ original: measure(original.morphologyHypotheses.map((h) => h.surface)), overlay: measure(overlaid.morphologyHypotheses.map((h) => h.surface)) });
    }
    const overlayDigest = await digest(B2_03_METADATA_OVERLAY);
    expect(overlayDigest).toBe('cd3e5d3d6e1947f074da8ddf2630538d43163c7949e6a0e712b876f4cc3d06e7');
    expect(reports.map((report) => [report.original.recognized.length, report.original.falsePositives.length, report.original.abstentions.length])).toEqual([[4, 0, 2], [1, 0, 4]]);
    expect(reports.map((report) => [report.overlay.recognized.length, report.overlay.falsePositives.length, report.overlay.abstentions.length])).toEqual([[6, 0, 0], [5, 0, 0]]);
  });
});
