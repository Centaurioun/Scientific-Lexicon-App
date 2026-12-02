import { describe, expect, it } from 'vitest';
import { createEmptySnapshot } from '@/domain/schema';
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
