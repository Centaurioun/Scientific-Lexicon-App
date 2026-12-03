import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
  StudioContextualAdvisoryRequestSchema,
  buildScopedConceptContexts,
  extractBoundedPassageWindow,
  validateAndGroundStudioAdvisoryItems,
  type StudioContextualAdvisoryRequest,
} from '@/domain/writing-qa-advisory';
import { POST as studioAdvisoryPost } from '@/app/api/writing-qa/advisory/route';
import type { QaFinding, QaGlossaryEntry } from '@/domain/writing-qa';

describe('R5: Academic Studio Contextual LLM Advisory (H08 / F08)', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('extracts a bounded passage window (<= 1,200 UTF-16 chars) with exact local focusedSpan slice', () => {
    const prefix = 'A'.repeat(900);
    const target = 'proteasomal degradation pathway';
    const suffix = 'B'.repeat(900);
    const fullText = `${prefix} ${target} ${suffix}`;
    const spanStart = prefix.length + 1;
    const spanEnd = spanStart + target.length;

    const window = extractBoundedPassageWindow(fullText, {
      start: spanStart,
      end: spanEnd,
      surface: target,
    });

    expect(window.passageText.length).toBeLessThanOrEqual(MAX_STUDIO_ADVISORY_PASSAGE_CHARS);
    expect(window.focusedSpan).not.toBeNull();
    expect(window.focusedSpan?.surface).toBe(target);
    expect(
      window.passageText.slice(window.focusedSpan!.start, window.focusedSpan!.end),
    ).toBe(target);
  });

  it('prioritizes finding-related concepts and caps scoped concepts at 8', () => {
    const concepts: QaGlossaryEntry[] = Array.from({ length: 10 }, (_, idx) => ({
      conceptId: `concept_${idx + 1}`,
      observedSurfaces: [`canonical term ${idx + 1}`],
      occurrenceCount: 1,
      ambiguous: false,
      hasProtectedExpression: idx === 7,
      expressions: [
        {
          expressionId: `expr_${idx + 1}`,
          text: `canonical term ${idx + 1}`,
          languageLabel: 'en',
          role: 'preferred',
          protectedByAssertion: idx === 7,
        },
      ],
    }));

    const mockFinding: QaFinding = {
      key: 'f1',
      category: 'terminology',
      kind: 'protected-expression-review',
      severity: 'advisory',
      advisoryOnly: true,
      autoRewriteForbidden: true,
      side: 'single',
      segmentId: null,
      section: 'methods',
      sourceSpan: { start: 0, end: 4, surface: 'term' },
      targetSpan: null,
      missingSpanReason: null,
      observedSurface: 'term',
      conceptIds: ['concept_8'],
      expressionIds: ['expr_8'],
      ruleIds: [],
      phraseIds: [],
      protectedOverlap: true,
      suggestedForm: null,
      rationale: 'Protected canonical expression in methods.',
    };

    const contexts = buildScopedConceptContexts(concepts, mockFinding);

    expect(contexts.length).toBe(8);
    expect(contexts[0]?.conceptId).toBe('concept_8');
    expect(contexts[0]?.protectedByAssertion).toBe(true);
  });

  it('grounds advisory items on passage text, enforces read-only invariants, and suppresses rewrite phrasing on protected concepts', () => {
    const request: StudioContextualAdvisoryRequest = StudioContextualAdvisoryRequestSchema.parse({
      userConsented: true,
      provider: 'gemini',
      modelId: 'gemini-2.5-flash',
      mode: 'single-document',
      sourceLanguage: 'en',
      declaredSection: 'methods',
      passageText:
        'We measured proteasomal degradation pathway velocity and cytosolic chaperone turnover across synthetic replicates.',
      focusedSpan: {
        start: 12,
        end: 43,
        surface: 'proteasomal degradation pathway',
      },
      scopedConcepts: [
        {
          conceptId: 'c_prot',
          preferredLabel: 'proteasomal degradation pathway',
          expressions: ['proteasomal degradation pathway'],
          protectedByAssertion: true,
        },
        {
          conceptId: 'c_chap',
          preferredLabel: 'cytosolic chaperone',
          expressions: ['cytosolic chaperone'],
          protectedByAssertion: false,
        },
      ],
    });

    const rawUpstream = {
      items: [
        {
          advisoryId: 'adv-protected',
          focusSurface: 'proteasomal degradation pathway',
          groundedConceptId: 'c_prot',
          status: 'register-advisory',
          explanation: 'Protected canonical expression in methods.',
          optionalSuggestedPhrasing: 'ubiquitin-proteasome pathway',
        },
        {
          advisoryId: 'adv-ungrounded',
          focusSurface: 'hallucinated surface absent from passage',
          groundedConceptId: 'c_chap',
          status: 'terminology-drift',
          explanation: 'Should be filtered out because focusSurface is not in passage.',
          optionalSuggestedPhrasing: 'replacement',
        },
        {
          advisoryId: 'adv-valid',
          focusSurface: 'cytosolic chaperone',
          groundedConceptId: 'c_chap',
          status: 'consistent',
          explanation: 'Consistent with preferred Lexicon expression.',
          optionalSuggestedPhrasing: 'cytosolic chaperone complex',
        },
      ],
    };

    const validated = validateAndGroundStudioAdvisoryItems(
      rawUpstream,
      request,
      'gemini',
      'gemini-2.5-flash',
    );

    expect(validated.advisoryOnly).toBe(true);
    expect(validated.autoRewriteForbidden).toBe(true);
    expect(validated.items.length).toBe(2);

    const protectedItem = validated.items.find((i) => i.advisoryId === 'adv-protected');
    expect(protectedItem).toBeDefined();
    expect(protectedItem?.status).toBe('protected-term-notice');
    expect(protectedItem?.optionalSuggestedPhrasing).toBeNull();
    expect(protectedItem?.autoRewriteApplied).toBe(false);

    const validItem = validated.items.find((i) => i.advisoryId === 'adv-valid');
    expect(validItem).toBeDefined();
    expect(validItem?.optionalSuggestedPhrasing).toBe('cytosolic chaperone complex');
    expect(validItem?.autoRewriteApplied).toBe(false);
  });

  it('fails closed on /api/writing-qa/advisory when server gate, caller token, span slice, or API key is missing', async () => {
    delete process.env.TERMFORGE_EXTERNAL_AI_ENABLED;
    delete process.env.TERMFORGE_AI_ACCESS_TOKEN;

    const lockedReq = new Request('http://localhost:3000/api/writing-qa/advisory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    const lockedRes = await studioAdvisoryPost(lockedReq);
    expect(lockedRes.status).toBe(503);

    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = 'test-authorized-token-12345';
    delete process.env.GEMINI_API_KEY;

    const unauthReq = new Request('http://localhost:3000/api/writing-qa/advisory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-termforge-ai-token': 'wrong-token-value',
      },
      body: JSON.stringify({}),
    });
    const unauthRes = await studioAdvisoryPost(unauthReq);
    expect(unauthRes.status).toBe(401);

    const mismatchedSpanReq = new Request('http://localhost:3000/api/writing-qa/advisory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-termforge-ai-token': 'test-authorized-token-12345',
      },
      body: JSON.stringify({
        userConsented: true,
        provider: 'gemini',
        modelId: 'gemini-2.5-flash',
        mode: 'single-document',
        sourceLanguage: 'en',
        declaredSection: 'methods',
        passageText: 'Synthetic enzymatic assay passage.',
        focusedSpan: {
          start: 0,
          end: 9,
          surface: 'WrongSlice',
        },
        scopedConcepts: [],
      }),
    });
    const mismatchedRes = await studioAdvisoryPost(mismatchedSpanReq);
    expect(mismatchedRes.status).toBe(400);

    const missingKeyReq = new Request('http://localhost:3000/api/writing-qa/advisory', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-termforge-ai-token': 'test-authorized-token-12345',
      },
      body: JSON.stringify({
        userConsented: true,
        provider: 'gemini',
        modelId: 'gemini-2.5-flash',
        mode: 'single-document',
        sourceLanguage: 'en',
        declaredSection: 'methods',
        passageText: 'Synthetic enzymatic assay passage.',
        focusedSpan: {
          start: 0,
          end: 9,
          surface: 'Synthetic',
        },
        scopedConcepts: [],
      }),
    });
    const missingKeyRes = await studioAdvisoryPost(missingKeyReq);
    expect(missingKeyRes.status).toBe(503);
  });
});
