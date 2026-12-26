import { describe, expect, it } from 'vitest';
import { createEmptySnapshot } from '@/domain/schema';
import {
  parseQaAuditRequest,
  WRITING_QA_LIMITS,
  WRITING_QA_SCHEMA_VERSION,
} from '@/domain/writing-qa';
import { WritingQaSessionController } from '@/features/writing-qa/writing-qa-controller';

describe('Writing QA snapshot invalidation', () => {
  it('invalidates a result when the library generation changes at the same revision and record count', async () => {
    const controller = new WritingQaSessionController();
    controller.setCanonicalSnapshot(createEmptySnapshot('generation-before-reset'));
    controller.setSingleText('The results showed the effect.');

    const result = await controller.runAudit();
    expect(result).not.toBeNull();
    expect(controller.getState().result).toBe(result);

    controller.setCanonicalSnapshot(createEmptySnapshot('generation-after-reset'));

    expect(controller.getState().canonicalSnapshot?.libraryGeneration).toBe('generation-after-reset');
    expect(controller.getState().result).toBeNull();
  });
});

describe('Writing QA paired segment ID allocation', () => {
  it('allocates monotonic unique pair IDs after deleting a non-final pair and adding another', () => {
    const controller = new WritingQaSessionController();
    controller.setMode('bilingual-pair');

    controller.addPairedSegment();
    controller.addPairedSegment();
    expect(controller.getState().pairedSegments.map((s) => s.id)).toEqual(['pair-01', 'pair-02']);

    controller.removePairedSegment('pair-01');
    controller.addPairedSegment();

    const ids = controller.getState().pairedSegments.map((s) => s.id);
    expect(ids).toEqual(['pair-02', 'pair-03']);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('targets only the specified segment on updatePairedSegment and removePairedSegment after delete-then-add', () => {
    const controller = new WritingQaSessionController();
    controller.setMode('bilingual-pair');

    controller.addPairedSegment();
    controller.addPairedSegment();
    controller.updatePairedSegment('pair-02', {
      sourceText: 'Original second source.',
      targetText: 'Orijinal ikinci hedef.',
    });

    controller.removePairedSegment('pair-01');
    controller.addPairedSegment();

    controller.updatePairedSegment('pair-03', {
      sourceText: 'Third source text.',
      targetText: 'Üçüncü hedef metin.',
    });

    const segmentsAfterUpdate = controller.getState().pairedSegments;
    expect(segmentsAfterUpdate).toHaveLength(2);
    expect(segmentsAfterUpdate[0]).toMatchObject({
      id: 'pair-02',
      sourceText: 'Original second source.',
      targetText: 'Orijinal ikinci hedef.',
    });
    expect(segmentsAfterUpdate[1]).toMatchObject({
      id: 'pair-03',
      sourceText: 'Third source text.',
      targetText: 'Üçüncü hedef metin.',
    });

    controller.removePairedSegment('pair-02');
    const segmentsAfterRemove = controller.getState().pairedSegments;
    expect(segmentsAfterRemove.map((s) => s.id)).toEqual(['pair-03']);
    expect(segmentsAfterRemove[0]?.sourceText).toBe('Third source text.');
  });

  it('passes parseQaAuditRequest and runAudit after delete-first-then-add without duplicate ID errors', async () => {
    const controller = new WritingQaSessionController();
    controller.setCanonicalSnapshot(createEmptySnapshot('bilingual-qa-test'));
    controller.setMode('bilingual-pair');

    controller.addPairedSegment();
    controller.addPairedSegment();
    controller.removePairedSegment('pair-01');
    controller.addPairedSegment();

    controller.updatePairedSegment('pair-02', {
      sourceText: 'The cohort showed 42 samples.',
      targetText: 'Kohortta 42 örnek gözlendi.',
    });
    controller.updatePairedSegment('pair-03', {
      sourceText: 'Results remained stable.',
      targetText: 'Sonuçlar sabit kaldı.',
    });

    const state = controller.getState();
    const parsed = parseQaAuditRequest({
      schemaVersion: WRITING_QA_SCHEMA_VERSION,
      mode: state.mode,
      format: state.format,
      sourceLanguage: state.sourceLanguage,
      targetLanguage: state.targetLanguage,
      declaredSection: state.declaredSection,
      singleText: null,
      pairedSegments: [...state.pairedSegments],
      enabledChecks: [...state.enabledChecks],
      libraryRevision: state.canonicalSnapshot?.libraryRevision ?? null,
      selectedExpressionIds: null,
      policyProfileId: null,
      policyWorkspaceRevision: null,
      policyDigest: null,
      maxFindings: state.maxFindings,
    });
    expect(parsed.pairedSegments.map((s) => s.id)).toEqual(['pair-02', 'pair-03']);

    const result = await controller.runAudit();
    expect(result).not.toBeNull();
    expect(controller.getState().status).toBe('ready');
    expect(controller.getState().errorMessage).toBeNull();
  });

  it('scans gapped and custom IDs after setPairedSegments and loadSyntheticBilingualPairFixture', () => {
    const controller = new WritingQaSessionController();
    controller.setMode('bilingual-pair');

    controller.setPairedSegments([
      { id: 'custom-alpha', section: 'methods', sourceText: 'A', targetText: 'A' },
      { id: 'pair-05', section: 'results', sourceText: 'B', targetText: 'B' },
      { id: 'pair-not-a-number', section: 'discussion', sourceText: 'C', targetText: 'C' },
    ]);
    controller.addPairedSegment();

    const idsAfterGapped = controller.getState().pairedSegments.map((s) => s.id);
    expect(idsAfterGapped).toEqual(['custom-alpha', 'pair-05', 'pair-not-a-number', 'pair-06']);
    expect(new Set(idsAfterGapped).size).toBe(idsAfterGapped.length);

    controller.loadSyntheticBilingualPairFixture();
    controller.addPairedSegment();
    const idsAfterFixture = controller.getState().pairedSegments.map((s) => s.id);
    expect(idsAfterFixture[idsAfterFixture.length - 1]).toBe('pair-07');
    expect(new Set(idsAfterFixture).size).toBe(idsAfterFixture.length);
  });

  it('resets the monotonic counter on clearSession and preserves maxPairedSegments cap', () => {
    const controller = new WritingQaSessionController();
    controller.setMode('bilingual-pair');

    controller.addPairedSegment();
    controller.addPairedSegment();
    controller.removePairedSegment('pair-01');
    controller.addPairedSegment();
    expect(controller.getState().pairedSegments.map((s) => s.id)).toEqual(['pair-02', 'pair-03']);

    controller.clearSession(null);
    expect(controller.getState().pairedSegments).toEqual([]);

    controller.addPairedSegment();
    expect(controller.getState().pairedSegments.map((s) => s.id)).toEqual(['pair-01']);

    const maxSegments = Array.from({ length: WRITING_QA_LIMITS.maxPairedSegments }, (_, idx) => ({
      id: `pair-${String(idx + 1).padStart(2, '0')}`,
      section: 'methods' as const,
      sourceText: '',
      targetText: '',
    }));
    controller.setPairedSegments(maxSegments);
    controller.addPairedSegment();
    expect(controller.getState().pairedSegments).toHaveLength(WRITING_QA_LIMITS.maxPairedSegments);
  });
});
