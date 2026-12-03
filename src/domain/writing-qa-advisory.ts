import { z } from 'zod';
import type { QaFinding, QaGlossaryEntry, QaSpan } from './writing-qa';

export const StudioAiProviderIdSchema = z.enum(['gemini', 'chatgpt-siwc', 'claude']);
export type StudioAiProviderId = z.infer<typeof StudioAiProviderIdSchema>;

export const MAX_STUDIO_ADVISORY_PASSAGE_CHARS = 1_200 as const;
export const MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT = 8 as const;

export const StudioScopedConceptContextSchema = z
  .object({
    conceptId: z.string().trim().min(1).max(128),
    preferredLabel: z.string().trim().min(1).max(256),
    expressions: z.array(z.string().trim().min(1).max(256)).min(1).max(12),
    protectedByAssertion: z.boolean(),
  })
  .strict();

export type StudioScopedConceptContext = z.infer<typeof StudioScopedConceptContextSchema>;

export const StudioFocusedSpanSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    surface: z.string().min(1).max(256),
  })
  .strict()
  .refine((span) => span.end > span.start, 'Focused span end must be greater than start.');

export type StudioFocusedSpan = z.infer<typeof StudioFocusedSpanSchema>;

export const StudioContextualAdvisoryRequestSchema = z
  .object({
    userConsented: z.literal(true),
    provider: StudioAiProviderIdSchema,
    modelId: z.string().trim().min(1).max(128),
    mode: z.enum(['single-document', 'bilingual-pair']),
    sourceLanguage: z.enum(['en', 'tr', 'undetermined']),
    targetLanguage: z.enum(['en', 'tr', 'undetermined']).optional(),
    declaredSection: z.string().trim().min(1).max(64),
    passageText: z.string().min(1).max(MAX_STUDIO_ADVISORY_PASSAGE_CHARS),
    targetPassageText: z.string().max(MAX_STUDIO_ADVISORY_PASSAGE_CHARS).optional(),
    focusedSpan: StudioFocusedSpanSchema.nullable(),
    scopedConcepts: z
      .array(StudioScopedConceptContextSchema)
      .max(MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT),
  })
  .strict()
  .superRefine((req, ctx) => {
    if (req.focusedSpan) {
      if (req.focusedSpan.end > req.passageText.length) {
        ctx.addIssue({
          code: 'custom',
          message: 'focusedSpan exceeds passageText UTF-16 bounds.',
        });
      } else {
        const sliced = req.passageText.slice(req.focusedSpan.start, req.focusedSpan.end);
        if (sliced !== req.focusedSpan.surface) {
          ctx.addIssue({
            code: 'custom',
            message: `focusedSpan surface "${req.focusedSpan.surface}" does not match exact passage slice "${sliced}".`,
          });
        }
      }
    }
  });

export type StudioContextualAdvisoryRequest = z.infer<
  typeof StudioContextualAdvisoryRequestSchema
>;

export const StudioAdvisoryItemSchema = z
  .object({
    advisoryId: z.string().trim().min(1).max(64),
    focusSurface: z.string().trim().min(1).max(256),
    groundedConceptId: z.string().trim().min(1).max(128).nullable(),
    status: z.enum([
      'consistent',
      'terminology-drift',
      'register-advisory',
      'bilingual-alignment-note',
      'protected-term-notice',
    ]),
    explanation: z.string().trim().min(1).max(600),
    optionalSuggestedPhrasing: z.string().trim().min(1).max(400).nullable(),
    autoRewriteApplied: z.literal(false),
  })
  .strict();

export type StudioAdvisoryItem = z.infer<typeof StudioAdvisoryItemSchema>;

export const StudioContextualAdvisoryResponseSchema = z
  .object({
    schemaVersion: z.literal(1),
    provider: StudioAiProviderIdSchema,
    modelId: z.string().trim().min(1).max(128),
    advisoryOnly: z.literal(true),
    autoRewriteForbidden: z.literal(true),
    items: z.array(StudioAdvisoryItemSchema).max(6),
  })
  .strict();

export type StudioContextualAdvisoryResponse = z.infer<
  typeof StudioContextualAdvisoryResponseSchema
>;

export interface BoundedPassageWindow {
  readonly passageText: string;
  readonly windowOffset: number;
  readonly focusedSpan: StudioFocusedSpan | null;
}

export function extractBoundedPassageWindow(
  fullText: string,
  span: QaSpan | null,
  maxChars: number = MAX_STUDIO_ADVISORY_PASSAGE_CHARS,
): BoundedPassageWindow {
  if (!fullText) {
    return {
      passageText: '',
      windowOffset: 0,
      focusedSpan: null,
    };
  }
  const safeMax = Math.max(64, Math.min(maxChars, MAX_STUDIO_ADVISORY_PASSAGE_CHARS));
  if (
    !span ||
    span.start < 0 ||
    span.end > fullText.length ||
    span.end <= span.start ||
    span.end - span.start > safeMax
  ) {
    return {
      passageText: fullText.slice(0, safeMax),
      windowOffset: 0,
      focusedSpan: null,
    };
  }

  const spanLen = span.end - span.start;
  const padding = Math.floor((safeMax - spanLen) / 2);
  const windowStart = Math.max(0, span.start - padding);
  const windowEnd = Math.min(fullText.length, windowStart + safeMax);
  const passageText = fullText.slice(windowStart, windowEnd);
  const localStart = span.start - windowStart;
  const localEnd = span.end - windowStart;
  const surface = passageText.slice(localStart, localEnd);

  return {
    passageText,
    windowOffset: windowStart,
    focusedSpan:
      surface.length > 0 && surface.length <= 256
        ? {
            start: localStart,
            end: localEnd,
            surface,
          }
        : null,
  };
}

export function buildScopedConceptContexts(
  scopedGlossary: readonly QaGlossaryEntry[],
  selectedFinding: QaFinding | null,
): StudioScopedConceptContext[] {
  const prioritizedIds = new Set<string>(selectedFinding?.conceptIds ?? []);
  const sorted = [...scopedGlossary].sort((a, b) => {
    const aPrio = prioritizedIds.has(a.conceptId) ? 0 : 1;
    const bPrio = prioritizedIds.has(b.conceptId) ? 0 : 1;
    if (aPrio !== bPrio) return aPrio - bPrio;
    return a.conceptId.localeCompare(b.conceptId);
  });

  return sorted.slice(0, MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT).map((concept) => {
    const expressions = concept.expressions.map((e) => e.text).slice(0, 12);
    const preferred =
      concept.expressions.find((e) => e.role === 'preferred')?.text ??
      expressions[0] ??
      concept.conceptId;
    return {
      conceptId: concept.conceptId,
      preferredLabel: preferred.slice(0, 256),
      expressions: expressions.length > 0 ? expressions : [preferred.slice(0, 256)],
      protectedByAssertion: concept.hasProtectedExpression,
    };
  });
}

export function validateAndGroundStudioAdvisoryItems(
  rawPayload: unknown,
  request: StudioContextualAdvisoryRequest,
  provider: StudioAiProviderId,
  modelId: string,
): StudioContextualAdvisoryResponse {
  const allowedConceptMap = new Map(
    request.scopedConcepts.map((c) => [c.conceptId, c]),
  );
  const protectedSurfaces = new Set<string>();
  for (const concept of request.scopedConcepts) {
    if (concept.protectedByAssertion) {
      for (const expr of concept.expressions) {
        protectedSurfaces.add(expr);
      }
    }
  }

  const parsedObj =
    typeof rawPayload === 'object' && rawPayload !== null
      ? (rawPayload as Record<string, unknown>)
      : {};
  const rawItems = Array.isArray(parsedObj.items) ? parsedObj.items : [];

  const groundedItems: StudioAdvisoryItem[] = [];
  for (let i = 0; i < Math.min(rawItems.length, 6); i += 1) {
    const item = rawItems[i];
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const focusSurface =
      typeof rec.focusSurface === 'string' && rec.focusSurface.trim().length > 0
        ? rec.focusSurface.trim().slice(0, 256)
        : request.focusedSpan?.surface ?? request.passageText.slice(0, 48).trim();

    // Must occur in either source passageText or targetPassageText to remain grounded
    const inSource = request.passageText.includes(focusSurface);
    const inTarget = request.targetPassageText
      ? request.targetPassageText.includes(focusSurface)
      : false;
    if (!inSource && !inTarget) {
      continue;
    }

    const rawConceptId =
      typeof rec.groundedConceptId === 'string' && rec.groundedConceptId.trim().length > 0
        ? rec.groundedConceptId.trim()
        : null;
    const groundedConcept =
      rawConceptId && allowedConceptMap.has(rawConceptId)
        ? allowedConceptMap.get(rawConceptId)!
        : null;

    const isProtected =
      Boolean(groundedConcept?.protectedByAssertion) ||
      protectedSurfaces.has(focusSurface);

    const rawSuggestion =
      typeof rec.optionalSuggestedPhrasing === 'string' &&
      rec.optionalSuggestedPhrasing.trim().length > 0
        ? rec.optionalSuggestedPhrasing.trim().slice(0, 400)
        : null;

    const candidateItem = StudioAdvisoryItemSchema.parse({
      advisoryId:
        typeof rec.advisoryId === 'string' && rec.advisoryId.trim().length > 0
          ? rec.advisoryId.trim().slice(0, 64)
          : `adv-${i + 1}`,
      focusSurface,
      groundedConceptId: groundedConcept ? groundedConcept.conceptId : null,
      status: isProtected
        ? 'protected-term-notice'
        : rec.status === 'consistent' ||
            rec.status === 'terminology-drift' ||
            rec.status === 'register-advisory' ||
            rec.status === 'bilingual-alignment-note' ||
            rec.status === 'protected-term-notice'
          ? rec.status
          : 'register-advisory',
      explanation:
        typeof rec.explanation === 'string' && rec.explanation.trim().length > 0
          ? rec.explanation.trim().slice(0, 600)
          : 'Contextual advisory grounded on selected passage and Lexicon concept.',
      // Never emit replacement phrasing for protected canonical expressions
      optionalSuggestedPhrasing: isProtected ? null : rawSuggestion,
      autoRewriteApplied: false,
    });

    groundedItems.push(candidateItem);
  }

  return StudioContextualAdvisoryResponseSchema.parse({
    schemaVersion: 1,
    provider,
    modelId,
    advisoryOnly: true,
    autoRewriteForbidden: true,
    items: groundedItems,
  });
}
