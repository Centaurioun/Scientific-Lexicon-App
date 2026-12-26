import { describe, expect, it, vi } from 'vitest';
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

describe('Writing QA bilingual paired segment IDs', () => {
  it('generates distinct opaque IDs across delete-first-then-add and isolates targeted updates and removals', () => {
    const controller = new WritingQaSessionController();
    controller.setMode('bilingual-pair');

    controller.addPairedSegment();
    controller.addPairedSegment();
    const [first, second] = controller.getState().pairedSegments;
    expect(first.id).not.toBe(second.id);

    controller.updatePairedSegment(second.id, {
      sourceText: 'Second source text',
      targetText: 'Ikinci hedef metin',
    });

    // Delete the first pair, then add a new pair
    controller.removePairedSegment(first.id);
    controller.addPairedSegment();

    const afterReAdd = controller.getState().pairedSegments;
    expect(afterReAdd).toHaveLength(2);
    const [kept, added] = afterReAdd;
    expect(kept.id).toBe(second.id);
    expect(added.id).not.toBe(kept.id);
    expect(added.id).not.toBe(first.id);

    // Updating the newly added pair must not mutate the kept pair
    controller.updatePairedSegment(added.id, {
      section: 'results',
      sourceText: 'Third source text',
      targetText: 'Ucuncu hedef metin',
    });
    const afterUpdate = controller.getState().pairedSegments;
    expect(afterUpdate[0]).toEqual({
      id: kept.id,
      section: 'methods',
      sourceText: 'Second source text',
      targetText: 'Ikinci hedef metin',
    });
    expect(afterUpdate[1]).toEqual({
      id: added.id,
      section: 'results',
      sourceText: 'Third source text',
      targetText: 'Ucuncu hedef metin',
    });

    // Removing the kept pair must leave only the newly added pair intact
    controller.removePairedSegment(kept.id);
    expect(controller.getState().pairedSegments).toEqual([afterUpdate[1]]);
  });

  it('produces paired segments that pass parseQaAuditRequest and runAudit after delete-first-then-add', async () => {
    const controller = new WritingQaSessionController();
    controller.setCanonicalSnapshot(createEmptySnapshot('bilingual-qa-gen'));
    controller.setMode('bilingual-pair');

    controller.addPairedSegment();
    controller.addPairedSegment();
    const [first, second] = controller.getState().pairedSegments;
    controller.updatePairedSegment(second.id, {
      sourceText: 'The periodontal ligament was examined.',
      targetText: 'Periodontal ligament incelendi.',
    });
    controller.removePairedSegment(first.id);
    controller.addPairedSegment();
    const added = controller.getState().pairedSegments[1];
    controller.updatePairedSegment(added.id, {
      sourceText: 'Mean value was 12.5 mm.',
      targetText: 'Ortalama deger 12.5 mm idi.',
    });

    const state = controller.getState();
    const parsed = parseQaAuditRequest({
      schemaVersion: WRITING_QA_SCHEMA_VERSION,
      mode: 'bilingual-pair',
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
      maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
    });
    expect(parsed.pairedSegments.map((seg) => seg.id)).toEqual([second.id, added.id]);

    const result = await controller.runAudit();
    expect(result).not.toBeNull();
    expect(controller.getState().status).toBe('ready');
    expect(controller.getState().errorMessage).toBeNull();
  });

  it('uses a deterministic monotonic fallback when crypto.randomUUID is unavailable', () => {
    const originalCryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: undefined,
    });

    try {
      const controller = new WritingQaSessionController();
      controller.setMode('bilingual-pair');

      controller.addPairedSegment();
      controller.addPairedSegment();
      const [first, second] = controller.getState().pairedSegments;
      expect(first.id).toBe(`pair-${(1_700_000_000_000).toString(36)}-1`);
      expect(second.id).toBe(`pair-${(1_700_000_000_000).toString(36)}-2`);

      controller.removePairedSegment(first.id);
      controller.addPairedSegment();
      const [kept, third] = controller.getState().pairedSegments;
      expect(kept.id).toBe(second.id);
      expect(third.id).toBe(`pair-${(1_700_000_000_000).toString(36)}-3`);
      expect(new Set([first.id, second.id, third.id]).size).toBe(3);
    } finally {
      nowSpy.mockRestore();
      if (originalCryptoDescriptor) {
        Object.defineProperty(globalThis, 'crypto', originalCryptoDescriptor);
      } else {
        delete (globalThis as { crypto?: Crypto }).crypto;
      }
    }
  });
});
