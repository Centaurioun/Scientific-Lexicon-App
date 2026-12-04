import { z } from 'zod';
import { digest } from './changes';
import {
  compareCodeUnits,
  isExpressionProtected,
  type LibrarySnapshot,
} from './schema';
import type { QaFinding, QaGlossaryEntry, QaSpan } from './writing-qa';

export const StudioAiProviderIdSchema = z.enum(['gemini', 'chatgpt-siwc', 'claude']);
export type StudioAiProviderId = z.infer<typeof StudioAiProviderIdSchema>;

export const MAX_STUDIO_ADVISORY_PASSAGE_CHARS = 1_200 as const;
export const MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT = 8 as const;
export const STUDIO_ADVISORY_DIGEST_VERSION = 'studio-advisory-v1' as const;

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

function validateCanonicalAdvisoryModeAndSpans(
  req: {
    readonly mode: 'single-document' | 'bilingual-pair';
    readonly targetLanguage?: 'en' | 'tr' | 'undetermined';
    readonly passageText: string;
    readonly targetPassageText?: string;
    readonly focusedSpan: StudioFocusedSpan | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (req.mode === 'single-document') {
    if (req.targetLanguage !== undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'targetLanguage is not valid in single-document mode.',
      });
    }
    if (req.targetPassageText !== undefined && req.targetPassageText.length > 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'targetPassageText is not valid in single-document mode.',
      });
    }
  } else {
    if (req.targetLanguage === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'targetLanguage is required in bilingual-pair mode.',
      });
    }
    if (!req.targetPassageText || req.targetPassageText.trim().length === 0) {
      ctx.addIssue({
        code: 'custom',
        message: 'targetPassageText is required in bilingual-pair mode.',
      });
    }
  }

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
}

/**
 * Canonical exact outbound advisory payload (separated from consent/token envelope).
 * Only these bounded fields are hashed into payloadDigest and transmitted to the provider.
 */
export const StudioAdvisoryCanonicalPayloadSchema = z
  .object({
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
  .superRefine(validateCanonicalAdvisoryModeAndSpans);

export type StudioAdvisoryCanonicalPayload = z.infer<typeof StudioAdvisoryCanonicalPayloadSchema>;

export const StudioAdvisoryConsentEnvelopeSchema = z
  .object({
    userConsented: z.literal(true),
    digestVersion: z.literal(STUDIO_ADVISORY_DIGEST_VERSION),
    payloadDigest: z.string().regex(/^[a-f0-9]{64}$/),
    oauthAccessToken: z.string().min(1).max(4096).optional(),
  })
  .strict();

export type StudioAdvisoryConsentEnvelope = z.infer<typeof StudioAdvisoryConsentEnvelopeSchema>;

export const StudioContextualAdvisoryEnvelopeSchema = z
  .object({
    payload: StudioAdvisoryCanonicalPayloadSchema,
    consent: StudioAdvisoryConsentEnvelopeSchema,
  })
  .strict();

export type StudioContextualAdvisoryEnvelope = z.infer<
  typeof StudioContextualAdvisoryEnvelopeSchema
>;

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
    digestVersion: z.literal(STUDIO_ADVISORY_DIGEST_VERSION).optional(),
    payloadDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    oauthAccessToken: z.string().min(1).max(4096).optional(),
  })
  .strict()
  .superRefine(validateCanonicalAdvisoryModeAndSpans);

export type StudioContextualAdvisoryRequest = z.infer<
  typeof StudioContextualAdvisoryRequestSchema
>;

export function toCanonicalAdvisoryPayload(
  req: StudioAdvisoryCanonicalPayload | StudioContextualAdvisoryRequest,
): StudioAdvisoryCanonicalPayload {
  return {
    provider: req.provider,
    modelId: req.modelId,
    mode: req.mode,
    sourceLanguage: req.sourceLanguage,
    ...(req.targetLanguage !== undefined ? { targetLanguage: req.targetLanguage } : {}),
    declaredSection: req.declaredSection,
    passageText: req.passageText,
    ...(req.targetPassageText !== undefined ? { targetPassageText: req.targetPassageText } : {}),
    focusedSpan: req.focusedSpan,
    scopedConcepts: req.scopedConcepts,
  };
}

/**
 * Versioned SHA-256 digest computed strictly over canonical exact outbound fields.
 * Excludes manuscript full text, internal UI IDs, and caller/session credentials.
 */
export async function computeStudioAdvisoryPayloadDigest(
  payload: StudioAdvisoryCanonicalPayload,
): Promise<string> {
  return digest({
    digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
    provider: payload.provider,
    modelId: payload.modelId,
    mode: payload.mode,
    sourceLanguage: payload.sourceLanguage,
    targetLanguage: payload.targetLanguage ?? null,
    declaredSection: payload.declaredSection,
    passageText: payload.passageText,
    targetPassageText: payload.targetPassageText ?? null,
    focusedSpan: payload.focusedSpan,
    scopedConcepts: payload.scopedConcepts.map((c) => ({
      conceptId: c.conceptId,
      preferredLabel: c.preferredLabel,
      expressions: [...c.expressions],
      protectedByAssertion: c.protectedByAssertion,
    })),
  });
}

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

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff;
}

function clampToSafeSurrogateBoundaries(
  fullText: string,
  start: number,
  end: number,
  protectedSpanStart?: number,
  protectedSpanEnd?: number,
): { start: number; end: number } {
  let safeStart = Math.max(0, start);
  let safeEnd = Math.min(fullText.length, end);

  if (
    safeStart > 0 &&
    safeStart < fullText.length &&
    isLowSurrogate(fullText.charCodeAt(safeStart)) &&
    isHighSurrogate(fullText.charCodeAt(safeStart - 1))
  ) {
    const candidate = safeStart + 1;
    if (protectedSpanStart === undefined || candidate <= protectedSpanStart) {
      safeStart = candidate;
    }
  }

  if (
    safeEnd > safeStart &&
    safeEnd < fullText.length &&
    isHighSurrogate(fullText.charCodeAt(safeEnd - 1)) &&
    isLowSurrogate(fullText.charCodeAt(safeEnd))
  ) {
    const candidate = safeEnd - 1;
    if (protectedSpanEnd === undefined || candidate >= protectedSpanEnd) {
      safeEnd = candidate;
    }
  }

  return { start: safeStart, end: safeEnd };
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
    const bounded = clampToSafeSurrogateBoundaries(fullText, 0, Math.min(fullText.length, safeMax));
    return {
      passageText: fullText.slice(bounded.start, bounded.end),
      windowOffset: bounded.start,
      focusedSpan: null,
    };
  }

  const spanLen = span.end - span.start;
  const padding = Math.floor((safeMax - spanLen) / 2);
  const rawStart = Math.max(0, span.start - padding);
  const rawEnd = Math.min(fullText.length, rawStart + safeMax);
  const bounded = clampToSafeSurrogateBoundaries(fullText, rawStart, rawEnd, span.start, span.end);
  const passageText = fullText.slice(bounded.start, bounded.end);
  const localStart = span.start - bounded.start;
  const localEnd = span.end - bounded.start;
  const surface = passageText.slice(localStart, localEnd);

  return {
    passageText,
    windowOffset: bounded.start,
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

export interface BuildScopedConceptContextsOptions {
  readonly passageText?: string;
  readonly targetPassageText?: string;
  readonly focusedSpan?: StudioFocusedSpan | null;
  /**
   * Optional relevance scores (e.g., RRF or deterministic lexical similarity)
   * keyed by `conceptId` to break ties among non-direct glossary entries.
   */
  readonly relevanceScoresByConceptId?:
    | ReadonlyMap<string, number>
    | Readonly<Record<string, number>>;
  /**
   * Optional locally retrieved canonical concepts that the user has EXPLICITLY
   * selected to include in the outbound advisory context. Admitted only if they
   * pass grounding/authorization rules and fit within MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT (8).
   */
  readonly userSelectedAdditionalConcepts?: readonly StudioScopedConceptContext[];
  /**
   * Optional active canonical snapshot used to verify that any
   * `userSelectedAdditionalConcepts` are genuine active concepts in the current
   * non-mixed termbase snapshot.
   */
  readonly canonicalSnapshot?: LibrarySnapshot | null;
}

function readConceptRelevanceScore(
  scores:
    | ReadonlyMap<string, number>
    | Readonly<Record<string, number>>
    | undefined,
  conceptId: string,
): number {
  if (!scores) return 0;
  if (scores instanceof Map) {
    const val = (scores as ReadonlyMap<string, number>).get(conceptId);
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  }
  const val = (scores as Readonly<Record<string, number>>)[conceptId];
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

function evaluateGlossaryEntryEvidenceTier(
  entry: QaGlossaryEntry,
  focusSurface: string,
  passageText: string,
  targetPassageText: string,
): number {
  const surfaces = [
    ...entry.observedSurfaces,
    ...entry.expressions.map((e) => e.text),
  ]
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (focusSurface.length > 0) {
    // Tier 4: exact case & Unicode match to focused span / finding surface
    if (surfaces.some((s) => s === focusSurface)) {
      return 4;
    }
    const lowerFocus = focusSurface.toLowerCase();
    // Tier 3: case-insensitive exact match to focused span / finding surface
    if (surfaces.some((s) => s.toLowerCase() === lowerFocus)) {
      return 3;
    }
    // Tier 2: exact substring overlap with focused span / finding surface
    if (
      surfaces.some(
        (s) => focusSurface.includes(s) || s.includes(focusSurface),
      )
    ) {
      return 2;
    }
  }

  // Tier 1: verbatim occurrence inside the bounded source or target passage window
  if (passageText.length > 0 || targetPassageText.length > 0) {
    if (
      surfaces.some(
        (s) =>
          (passageText.length > 0 && passageText.includes(s)) ||
          (targetPassageText.length > 0 && targetPassageText.includes(s)),
      )
    ) {
      return 1;
    }
  }

  return 0;
}

function validateUserSelectedCanonicalConcept(
  candidate: StudioScopedConceptContext,
  snapshot: LibrarySnapshot | null | undefined,
): StudioScopedConceptContext | null {
  const parsed = StudioScopedConceptContextSchema.safeParse({
    conceptId: candidate.conceptId.trim().slice(0, 128),
    preferredLabel: candidate.preferredLabel.trim().slice(0, 256),
    expressions: candidate.expressions
      .map((e) => e.trim().slice(0, 256))
      .filter((e) => e.length > 0)
      .slice(0, 12),
    protectedByAssertion: Boolean(candidate.protectedByAssertion),
  });
  if (!parsed.success) return null;

  if (snapshot) {
    const canonicalConcept = snapshot.concepts.find(
      (c) => c.id === parsed.data.conceptId && c.lifecycleStatus === 'active',
    );
    if (!canonicalConcept) return null;
    const activeExprs = snapshot.expressions.filter(
      (e) =>
        e.conceptId === canonicalConcept.id && e.lifecycleStatus === 'active',
    );
    if (activeExprs.length === 0) return null;
    const expressions = activeExprs
      .map((e) => e.text.trim().slice(0, 256))
      .filter((t) => t.length > 0)
      .slice(0, 12);
    if (expressions.length === 0) return null;
    const preferred =
      activeExprs.find((e) => e.role === 'preferred')?.text.trim().slice(0, 256) ??
      expressions[0]!;
    const protectedByAssertion = activeExprs.some((e) =>
      isExpressionProtected(e, snapshot.assertions),
    );
    return {
      conceptId: canonicalConcept.id,
      preferredLabel: preferred,
      expressions,
      protectedByAssertion,
    };
  }

  return parsed.data;
}

export function buildScopedConceptContexts(
  scopedGlossary: readonly QaGlossaryEntry[],
  selectedFinding: QaFinding | null,
  options?: BuildScopedConceptContextsOptions,
): StudioScopedConceptContext[] {
  const prioritizedIds = new Set<string>(selectedFinding?.conceptIds ?? []);
  const focusSurface = (
    options?.focusedSpan?.surface ??
    selectedFinding?.observedSurface ??
    ''
  ).trim();
  const passageText = options?.passageText ?? '';
  const targetPassageText = options?.targetPassageText ?? '';

  const evidenceById = new Map<string, number>();
  const relevanceById = new Map<string, number>();
  for (const entry of scopedGlossary) {
    evidenceById.set(
      entry.conceptId,
      evaluateGlossaryEntryEvidenceTier(
        entry,
        focusSurface,
        passageText,
        targetPassageText,
      ),
    );
    relevanceById.set(
      entry.conceptId,
      readConceptRelevanceScore(
        options?.relevanceScoresByConceptId,
        entry.conceptId,
      ),
    );
  }

  const sorted = [...scopedGlossary].sort((a, b) => {
    const aPrio = prioritizedIds.has(a.conceptId) ? 0 : 1;
    const bPrio = prioritizedIds.has(b.conceptId) ? 0 : 1;
    if (aPrio !== bPrio) return aPrio - bPrio;

    const aEv = evidenceById.get(a.conceptId) ?? 0;
    const bEv = evidenceById.get(b.conceptId) ?? 0;
    if (bEv !== aEv) return bEv - aEv;

    const aRel = relevanceById.get(a.conceptId) ?? 0;
    const bRel = relevanceById.get(b.conceptId) ?? 0;
    if (bRel !== aRel) return bRel - aRel;

    if (b.occurrenceCount !== a.occurrenceCount) {
      return b.occurrenceCount - a.occurrenceCount;
    }

    const aProt = a.hasProtectedExpression ? 1 : 0;
    const bProt = b.hasProtectedExpression ? 1 : 0;
    if (bProt !== aProt) return bProt - aProt;

    return compareCodeUnits(a.conceptId, b.conceptId);
  });

  const baseMapped: StudioScopedConceptContext[] = sorted
    .slice(0, MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT)
    .map((concept) => {
      const expressions = concept.expressions
        .map((e) => e.text.trim().slice(0, 256))
        .filter((e) => e.length > 0)
        .slice(0, 12);
      const preferred =
        concept.expressions
          .find((e) => e.role === 'preferred')
          ?.text.trim()
          .slice(0, 256) ??
        expressions[0] ??
        concept.conceptId.slice(0, 256);
      return {
        conceptId: concept.conceptId,
        preferredLabel: preferred,
        expressions: expressions.length > 0 ? expressions : [preferred],
        protectedByAssertion: concept.hasProtectedExpression,
      };
    });

  if (
    !options?.userSelectedAdditionalConcepts ||
    options.userSelectedAdditionalConcepts.length === 0
  ) {
    return baseMapped;
  }

  const validatedAdditional: StudioScopedConceptContext[] = [];
  const seenAdditionalIds = new Set<string>();
  for (const extra of options.userSelectedAdditionalConcepts) {
    if (seenAdditionalIds.has(extra.conceptId)) continue;
    const validated = validateUserSelectedCanonicalConcept(
      extra,
      options.canonicalSnapshot,
    );
    if (!validated) continue;
    seenAdditionalIds.add(validated.conceptId);
    validatedAdditional.push(validated);
  }

  if (validatedAdditional.length === 0) {
    return baseMapped;
  }

  // Preserve direct finding concepts and exact-evidence glossary concepts first,
  // then admit explicitly user-selected grounded canonical concepts, then remaining
  // glossary concepts up to MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT (8).
  const out: StudioScopedConceptContext[] = [];
  const emittedIds = new Set<string>();

  for (const item of baseMapped) {
    const ev = evidenceById.get(item.conceptId) ?? 0;
    if (prioritizedIds.has(item.conceptId) || ev >= 2) {
      if (out.length < MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT) {
        out.push(item);
        emittedIds.add(item.conceptId);
      }
    }
  }

  for (const extra of validatedAdditional) {
    if (out.length >= MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT) break;
    if (emittedIds.has(extra.conceptId)) continue;
    out.push(extra);
    emittedIds.add(extra.conceptId);
  }

  for (const item of baseMapped) {
    if (out.length >= MAX_STUDIO_ADVISORY_CONCEPT_CONTEXT) break;
    if (emittedIds.has(item.conceptId)) continue;
    out.push(item);
    emittedIds.add(item.conceptId);
  }

  return out;
}

const VALID_ADVISORY_STATUSES = new Set<StudioAdvisoryItem['status']>([
  'consistent',
  'terminology-drift',
  'register-advisory',
  'bilingual-alignment-note',
  'protected-term-notice',
]);

export interface StudioAdvisoryGroundingEvaluation {
  readonly ok: true;
  readonly advisory: StudioContextualAdvisoryResponse;
  readonly rejectedItemCount: number;
  readonly rejectionReasons: readonly string[];
}

export interface StudioAdvisoryGroundingFailure {
  readonly ok: false;
  readonly errorCode: 'MALFORMED_ADVISORY_ENVELOPE' | 'UNGROUNDED_ADVISORY_RESPONSE';
  readonly errorMessage: string;
}

export function evaluateAndGroundStudioAdvisoryItems(
  rawPayload: unknown,
  request: StudioAdvisoryCanonicalPayload | StudioContextualAdvisoryRequest,
  provider: StudioAiProviderId,
  modelId: string,
): StudioAdvisoryGroundingEvaluation | StudioAdvisoryGroundingFailure {
  if (typeof rawPayload !== 'object' || rawPayload === null || Array.isArray(rawPayload)) {
    return {
      ok: false,
      errorCode: 'MALFORMED_ADVISORY_ENVELOPE',
      errorMessage: 'Provider advisory response must be a JSON object with an "items" array.',
    };
  }

  const parsedObj = rawPayload as Record<string, unknown>;
  if (!Array.isArray(parsedObj.items)) {
    return {
      ok: false,
      errorCode: 'MALFORMED_ADVISORY_ENVELOPE',
      errorMessage: 'Provider advisory response omitted the required "items" array.',
    };
  }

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

  const rawItems = parsedObj.items;
  const groundedItems: StudioAdvisoryItem[] = [];
  const rejectionReasons: string[] = [];

  for (let i = 0; i < Math.min(rawItems.length, 6); i += 1) {
    const item = rawItems[i];
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      rejectionReasons.push(`Item ${i + 1}: non-object entry rejected.`);
      continue;
    }

    const rec = item as Record<string, unknown>;
    if (rec.autoRewriteApplied === true) {
      rejectionReasons.push(`Item ${i + 1}: autoRewriteApplied=true forbidden.`);
      continue;
    }

    if (typeof rec.focusSurface !== 'string' || rec.focusSurface.trim().length === 0) {
      rejectionReasons.push(`Item ${i + 1}: missing focusSurface.`);
      continue;
    }
    const focusSurface = rec.focusSurface.trim().slice(0, 256);

    const inSource = request.passageText.includes(focusSurface);
    const inTarget = request.targetPassageText
      ? request.targetPassageText.includes(focusSurface)
      : false;
    if (!inSource && !inTarget) {
      rejectionReasons.push(`Item ${i + 1}: ungrounded focusSurface absent from excerpt.`);
      continue;
    }

    if (typeof rec.explanation !== 'string' || rec.explanation.trim().length === 0) {
      rejectionReasons.push(`Item ${i + 1}: missing explanation.`);
      continue;
    }
    const explanation = rec.explanation.trim().slice(0, 600);

    if (
      typeof rec.status !== 'string' ||
      !VALID_ADVISORY_STATUSES.has(rec.status as StudioAdvisoryItem['status'])
    ) {
      rejectionReasons.push(`Item ${i + 1}: invalid advisory status.`);
      continue;
    }
    const rawStatus = rec.status as StudioAdvisoryItem['status'];

    let groundedConcept: StudioScopedConceptContext | null = null;
    if (rec.groundedConceptId !== undefined && rec.groundedConceptId !== null) {
      if (typeof rec.groundedConceptId !== 'string') {
        rejectionReasons.push(`Item ${i + 1}: invalid groundedConceptId type.`);
        continue;
      }
      const trimmedId = rec.groundedConceptId.trim();
      if (trimmedId.length > 0) {
        const matched = allowedConceptMap.get(trimmedId);
        if (!matched) {
          rejectionReasons.push(
            `Item ${i + 1}: unknown groundedConceptId "${trimmedId.slice(0, 48)}" outside scoped Lexicon concepts.`,
          );
          continue;
        }
        groundedConcept = matched;
      }
    }

    const isProtected =
      Boolean(groundedConcept?.protectedByAssertion) ||
      protectedSurfaces.has(focusSurface);

    const rawSuggestion =
      typeof rec.optionalSuggestedPhrasing === 'string' &&
      rec.optionalSuggestedPhrasing.trim().length > 0
        ? rec.optionalSuggestedPhrasing.trim().slice(0, 400)
        : null;

    const advisoryId =
      typeof rec.advisoryId === 'string' && rec.advisoryId.trim().length > 0
        ? rec.advisoryId.trim().slice(0, 64)
        : `adv-${i + 1}`;

    const candidateItem = StudioAdvisoryItemSchema.parse({
      advisoryId,
      focusSurface,
      groundedConceptId: groundedConcept ? groundedConcept.conceptId : null,
      status: isProtected ? 'protected-term-notice' : rawStatus,
      explanation,
      // Never emit replacement phrasing for protected canonical expressions
      optionalSuggestedPhrasing: isProtected ? null : rawSuggestion,
      autoRewriteApplied: false,
    });

    groundedItems.push(candidateItem);
  }

  if (rawItems.length > 0 && groundedItems.length === 0) {
    return {
      ok: false,
      errorCode: 'UNGROUNDED_ADVISORY_RESPONSE',
      errorMessage: `All ${Math.min(rawItems.length, 6)} provider advisory item(s) failed grounding or schema validation (${rejectionReasons[0] ?? 'ungrounded output'}).`,
    };
  }

  return {
    ok: true,
    advisory: StudioContextualAdvisoryResponseSchema.parse({
      schemaVersion: 1,
      provider,
      modelId,
      advisoryOnly: true,
      autoRewriteForbidden: true,
      items: groundedItems,
    }),
    rejectedItemCount: rejectionReasons.length,
    rejectionReasons,
  };
}

export function validateAndGroundStudioAdvisoryItems(
  rawPayload: unknown,
  request: StudioAdvisoryCanonicalPayload | StudioContextualAdvisoryRequest,
  provider: StudioAiProviderId,
  modelId: string,
): StudioContextualAdvisoryResponse {
  const evaluated = evaluateAndGroundStudioAdvisoryItems(
    rawPayload,
    request,
    provider,
    modelId,
  );
  if (!evaluated.ok) {
    throw new Error(evaluated.errorMessage);
  }
  return evaluated.advisory;
}
