import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  DEFAULT_REVIEW_MODELS,
  isAllowedEmbeddingModel,
  isAllowedProviderModel,
  parseUpstreamProviderJsonResponse,
  type ProviderReachabilityStatus,
  type ProviderReviewInvokeRequest,
} from '@/application/ai-providers';
import { digest } from '@/domain/changes';
import {
  DISCOVER_AI_REVIEW_SCHEMA_VERSION,
  MAX_DISCOVER_AI_REVIEW_PACKET_BYTES,
  type DiscoverAiProviderId,
  type DiscoverAiReviewPacketV1,
} from '@/domain/discover-ai-review';
import type {
  EmbeddingTaskType,
  GeminiEmbeddingBatchRequest,
} from '@/domain/semantic-embeddings';
import {
  computeStudioAdvisoryPayloadDigest,
  StudioContextualAdvisoryEnvelopeSchema,
  StudioContextualAdvisoryRequestSchema,
  toCanonicalAdvisoryPayload,
  type StudioAdvisoryCanonicalPayload,
  type StudioAiProviderId,
} from '@/domain/writing-qa-advisory';

/**
 * R1 (H02 / H13) — Shared Server-Only External Provider Transport Boundary
 *
 * Enforces:
 * - Explicit server-only caller authorization gate (consent alone is NOT auth)
 * - Streaming byte-bounded intake BEFORE allocating or parsing JSON bodies
 * - Full request, packet, and embedding Zod schema validation
 * - Cryptographic packetDigest recomputation & consent/model binding
 * - Strict allowlist model validation (including configured defaults)
 * - Per-caller bounded concurrency & rate quota (single-process memory scope)
 * - Explicit timeout + request disconnect abort propagation
 * - Sanitized error reporting (never leaks secrets, bodies, or raw error stacks)
 */

export const MAX_AI_REVIEW_HTTP_BODY_BYTES = MAX_DISCOVER_AI_REVIEW_PACKET_BYTES + 32 * 1024; // 288 KiB
export const MAX_EMBEDDING_HTTP_BODY_BYTES = 128 * 1024; // 128 KiB
export const MAX_GROUPS_PER_PACKET = 120;
export const MAX_LEXICON_CONCEPTS_PER_PACKET = 120;
export const MAX_EMBEDDING_ITEMS_PER_REQUEST = 120;
export const DEFAULT_UPSTREAM_TIMEOUT_MS = 30_000;

const MIN_ACCESS_TOKEN_LENGTH = 16;

const PacketCandidateGroupSchema = z
  .object({
    groupKey: z.string().min(1).max(300),
    displaySurface: z.string().min(1).max(300),
    normalizedSurface: z.string().min(1).max(300),
    languageTag: z.enum(['en', 'en-US', 'en-GB', 'tr']),
    occurrenceCount: z.number().int().min(1).max(100_000),
    representativeOccurrenceId: z.string().min(1).max(200),
    representativeSpan: z
      .object({
        start: z.number().int().min(0),
        end: z.number().int().min(0),
      })
      .strict(),
    variants: z
      .array(
        z
          .object({
            surface: z.string().min(1).max(300),
            count: z.number().int().min(1).max(100_000),
          })
          .strict(),
      )
      .max(64),
    states: z.array(z.enum(['known-form', 'new-candidate', 'possible-new-form', 'ambiguous'])).max(8),
    matchedConceptIds: z.array(z.string().min(1).max(120)).max(32),
    qualityCategory: z.string().min(1).max(80),
    priorityTier: z.string().min(1).max(80),
    contextSnippet: z.string().max(600),
  })
  .strict();

const PacketLexiconConceptSchema = z
  .object({
    conceptId: z.string().min(1).max(120),
    preferredLabel: z.string().min(1).max(300),
    subjectFields: z.array(z.string().min(1).max(120)).max(16),
    lifecycleStatus: z.enum(['active', 'archived', 'merged']),
    hasProtectedExpressions: z.boolean(),
    expressions: z.array(z.string().min(1).max(300)).max(32),
  })
  .strict();

const DiscoverAiPacketSchema = z
  .object({
    schemaVersion: z.literal(DISCOVER_AI_REVIEW_SCHEMA_VERSION),
    packetDigest: z.string().regex(/^[a-f0-9]{64}$/),
    exportedAtIso: z.string().min(10).max(64),
    runId: z.string().min(1).max(200),
    sourceTextDigest: z.string().regex(/^[a-f0-9]{64}$/),
    libraryGeneration: z.string().min(1).max(200),
    baseLibraryRevision: z.number().int().min(0),
    reviewObjective: z
      .enum(['fill-missing', 'audit-existing', 'comprehensive', 'assessment-only'])
      .optional(),
    deepReview: z.boolean().optional(),
    refinementInstruction: z.string().max(1000).optional(),
    candidateGroups: z.array(PacketCandidateGroupSchema).min(1).max(MAX_GROUPS_PER_PACKET),
    lexiconConcepts: z.array(PacketLexiconConceptSchema).max(MAX_LEXICON_CONCEPTS_PER_PACKET),
  })
  .strict();

const ProviderReviewInvokeRequestSchema = z
  .object({
    packet: DiscoverAiPacketSchema,
    modelId: z.string().min(1).max(80).optional(),
    userConsented: z.literal(true),
    planDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    expectedPacketDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  })
  .strict();

const EmbeddingTaskTypeSchema = z.enum([
  'SEMANTIC_SIMILARITY',
  'CLUSTERING',
  'RETRIEVAL_DOCUMENT',
  'RETRIEVAL_QUERY',
]);

const GeminiEmbeddingRequestSchema = z
  .object({
    userConsented: z.literal(true),
    modelId: z.string().min(1).max(80).optional(),
    taskType: EmbeddingTaskTypeSchema.optional(),
    outputDimensionality: z.number().int().min(64).max(3072).optional(),
    items: z
      .array(
        z
          .object({
            itemId: z.string().min(1).max(200),
            surface: z.string().min(1).max(300),
            language: z.enum(['en', 'tr', 'shared', 'undetermined']),
            kind: z.enum(['candidate-group', 'lexicon-concept']),
            conceptId: z.string().min(1).max(120).optional(),
            contextHint: z.string().max(400).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_EMBEDDING_ITEMS_PER_REQUEST),
  })
  .strict();

export interface TransportFailure {
  readonly ok: false;
  readonly httpStatus: number;
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly reachabilityStatus: ProviderReachabilityStatus;
  readonly errorBoundary: 'app-route' | 'upstream-gateway-or-proxy' | 'upstream-provider' | 'unknown';
}

export interface TransportQuotaConfig {
  readonly maxRequestsPerWindow: number;
  readonly windowMs: number;
  readonly maxConcurrentPerCaller: number;
  readonly maxConcurrentGlobal: number;
}

const DEFAULT_QUOTA_CONFIG: TransportQuotaConfig = {
  maxRequestsPerWindow: 20,
  windowMs: 60_000,
  maxConcurrentPerCaller: 2,
  maxConcurrentGlobal: 6,
};

class InMemoryTransportQuotaLimiter {
  private readonly timestampsByCaller = new Map<string, number[]>();
  private readonly activeByCaller = new Map<string, number>();
  private activeGlobal = 0;

  tryAcquire(
    callerKey: string,
    config: TransportQuotaConfig = DEFAULT_QUOTA_CONFIG,
  ):
    | { readonly ok: true; readonly release: () => void }
    | { readonly ok: false; readonly errorCode: string; readonly errorMessage: string } {
    const now = Date.now();
    const cutoff = now - config.windowMs;
    const recent = (this.timestampsByCaller.get(callerKey) ?? []).filter((t) => t > cutoff);

    if (recent.length >= config.maxRequestsPerWindow) {
      this.timestampsByCaller.set(callerKey, recent);
      return {
        ok: false,
        errorCode: 'RATE_LIMIT_EXCEEDED',
        errorMessage: `External provider rate quota exceeded (max ${config.maxRequestsPerWindow} requests per ${Math.round(config.windowMs / 1000)}s). Wait briefly or use Local Rule Review.`,
      };
    }

    const callerActive = this.activeByCaller.get(callerKey) ?? 0;
    if (callerActive >= config.maxConcurrentPerCaller || this.activeGlobal >= config.maxConcurrentGlobal) {
      return {
        ok: false,
        errorCode: 'CONCURRENCY_LIMIT_EXCEEDED',
        errorMessage:
          'Too many concurrent external provider requests are in flight. Wait for active requests to finish.',
      };
    }

    recent.push(now);
    this.timestampsByCaller.set(callerKey, recent);
    this.activeByCaller.set(callerKey, callerActive + 1);
    this.activeGlobal += 1;

    let released = false;
    return {
      ok: true,
      release: () => {
        if (released) return;
        released = true;
        this.activeGlobal = Math.max(0, this.activeGlobal - 1);
        const cur = this.activeByCaller.get(callerKey) ?? 0;
        if (cur <= 1) {
          this.activeByCaller.delete(callerKey);
        } else {
          this.activeByCaller.set(callerKey, cur - 1);
        }
      },
    };
  }

  reset(): void {
    this.timestampsByCaller.clear();
    this.activeByCaller.clear();
    this.activeGlobal = 0;
  }
}

const serverQuotaLimiter = new InMemoryTransportQuotaLimiter();
const lastSuccessByKey = new Map<string, string>();

export function resetServerTransportStateForTests(): void {
  serverQuotaLimiter.reset();
  lastSuccessByKey.clear();
}

export function recordProviderSuccess(providerKey: string): string {
  const iso = new Date().toISOString();
  lastSuccessByKey.set(providerKey, iso);
  return iso;
}

export function getProviderLastSuccessIso(providerKey: string): string | null {
  return lastSuccessByKey.get(providerKey) ?? null;
}

export function isPlaceholderGeminiApiKey(apiKey: string | undefined): boolean {
  const trimmed = apiKey?.trim() ?? '';
  if (!trimmed) return false;
  return (
    trimmed === 'MY_GEMINI_API_KEY' ||
    trimmed === 'GEMINI_API_KEY' ||
    trimmed === 'YOUR_GEMINI_API_KEY'
  );
}

function unattachedGeminiKey(): TransportFailure {
  return {
    ok: false,
    httpStatus: 422,
    errorCode: 'GEMINI_API_KEY_UNATTACHED',
    errorMessage: 'Replace the GEMINI_API_KEY placeholder with a server-side API key.',
    reachabilityStatus: 'auth-or-config-missing',
    errorBoundary: 'app-route',
  };
}

export function isExternalAiEndpointAuthConfigured(): boolean {
  const enabled = process.env.TERMFORGE_EXTERNAL_AI_ENABLED?.trim().toLowerCase() === 'true';
  const accessToken = process.env.TERMFORGE_AI_ACCESS_TOKEN?.trim() ?? '';
  return enabled && accessToken.length >= MIN_ACCESS_TOKEN_LENGTH;
}

function timingSafeCompareStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Enforces explicit server-side caller authorization BEFORE reading request bodies
 * or contacting any upstream provider. Provider credentials and hosting environment
 * configuration do not establish caller identity; consent alone is NEVER caller auth.
 */
export function verifyAuthorizedExternalCaller(
  req: Request,
): { readonly ok: true; readonly callerKey: string } | TransportFailure {
  if (!isExternalAiEndpointAuthConfigured()) {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: 'EXTERNAL_AI_AUTH_UNCONFIGURED',
      errorMessage:
        'External AI API routes are disabled by default until server-side caller authorization (TERMFORGE_EXTERNAL_AI_ENABLED=true and TERMFORGE_AI_ACCESS_TOKEN) is configured. Consent alone is not authentication. Use Local Rule Review or Manual Packet Exchange.',
      reachabilityStatus: 'blocked-auth-unconfigured',
      errorBoundary: 'app-route',
    };
  }

  const expectedToken = process.env.TERMFORGE_AI_ACCESS_TOKEN!.trim();
  const headerToken = req.headers.get('x-termforge-ai-token')?.trim() ?? '';
  const authHeader = req.headers.get('authorization')?.trim() ?? '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  const suppliedToken = headerToken || bearerToken;

  if (!suppliedToken || !timingSafeCompareStrings(suppliedToken, expectedToken)) {
    return {
      ok: false,
      httpStatus: 401,
      errorCode: 'UNAUTHORIZED_CALLER',
      errorMessage:
        'Unauthorized external AI request: valid caller authorization token is required. Researcher consent alone does not authorize server-side provider egress.',
      reachabilityStatus: 'auth-or-config-missing',
      errorBoundary: 'app-route',
    };
  }

  const callerHash = createHash('sha256').update(suppliedToken).digest('hex').slice(0, 16);
  return { ok: true, callerKey: `caller:${callerHash}` };
}

export function acquireTransportQuota(
  callerKey: string,
  config?: TransportQuotaConfig,
): { readonly ok: true; readonly release: () => void } | TransportFailure {
  const effectiveConfig = config ?? DEFAULT_QUOTA_CONFIG;
  const res = serverQuotaLimiter.tryAcquire(callerKey, effectiveConfig);
  if (!res.ok) {
    return {
      ok: false,
      httpStatus: 429,
      errorCode: res.errorCode,
      errorMessage: res.errorMessage,
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }
  return res;
}

/**
 * Streams request body bytes with a hard ceiling BEFORE decoding UTF-8 or running JSON.parse.
 * Prevents unbounded memory allocation from oversized payloads.
 */
export async function readBoundedUtf8RequestBody(
  req: Request,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly text: string; readonly byteLength: number } | TransportFailure> {
  const contentLengthHeader = req.headers.get('content-length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return {
        ok: false,
        httpStatus: 413,
        errorCode: 'PAYLOAD_TOO_LARGE',
        errorMessage: `Request payload exceeds bounded ${maxBytes}-byte limit and was rejected before buffering.`,
        reachabilityStatus: 'unverified',
        errorBoundary: 'app-route',
      };
    }
  }

  if (!req.body) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'EMPTY_REQUEST_BODY',
      errorMessage: 'Request body is empty.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return {
          ok: false,
          httpStatus: 413,
          errorCode: 'PAYLOAD_TOO_LARGE',
          errorMessage: `Request payload exceeded bounded ${maxBytes}-byte streaming limit and was aborted.`,
          reachabilityStatus: 'unverified',
          errorBoundary: 'app-route',
        };
      }
      chunks.push(value);
    }
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'REQUEST_READ_FAILED',
      errorMessage: 'Unable to read request body stream.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  if (totalBytes === 0) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'EMPTY_REQUEST_BODY',
      errorMessage: 'Request body is empty.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
    return { ok: true, text, byteLength: totalBytes };
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_UTF8_BODY',
      errorMessage: 'Request body is not valid UTF-8.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }
}

/**
 * Strictly validates BOTH the configured default model AND any requested model
 * against the provider's allowlist. Never silently falls back outside the allowlist.
 */
export function resolveStrictProviderModel(
  providerId: Exclude<DiscoverAiProviderId, 'manual-packet'>,
  requestedModel: string | undefined,
  configuredDefaultModel: string,
): { readonly ok: true; readonly modelId: string } | TransportFailure {
  const defaultTrimmed = configuredDefaultModel.trim();
  if (!isAllowedProviderModel(providerId, defaultTrimmed)) {
    return {
      ok: false,
      httpStatus: 500,
      errorCode: 'INVALID_CONFIGURED_MODEL',
      errorMessage: `Server-configured default model for ${providerId} is not in the approved model allowlist.`,
      reachabilityStatus: 'auth-or-config-missing',
      errorBoundary: 'app-route',
    };
  }

  const candidate = (requestedModel ?? defaultTrimmed).trim();
  if (!isAllowedProviderModel(providerId, candidate)) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_MODEL',
      errorMessage: `Requested model "${candidate.slice(0, 64)}" is not in the approved allowlist for ${providerId}.`,
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  return { ok: true, modelId: candidate };
}

export function resolveStrictEmbeddingModel(
  requestedModel: string | undefined,
  configuredDefaultModel: string,
): { readonly ok: true; readonly modelId: string } | TransportFailure {
  const defaultTrimmed = configuredDefaultModel.trim().replace(/^models\//, '');
  if (!isAllowedEmbeddingModel(defaultTrimmed)) {
    return {
      ok: false,
      httpStatus: 500,
      errorCode: 'INVALID_CONFIGURED_MODEL',
      errorMessage: 'Server-configured default embedding model is not in the approved allowlist.',
      reachabilityStatus: 'auth-or-config-missing',
      errorBoundary: 'app-route',
    };
  }

  const candidate = (requestedModel ?? defaultTrimmed).trim().replace(/^models\//, '');
  if (!isAllowedEmbeddingModel(candidate)) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_MODEL',
      errorMessage: `Requested embedding model "${candidate.slice(0, 64)}" is not in the approved allowlist.`,
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  return { ok: true, modelId: candidate };
}

export async function computeExpectedDiscoverPacketDigest(
  packet: DiscoverAiReviewPacketV1,
): Promise<string> {
  return digest({
    schemaVersion: packet.schemaVersion,
    runId: packet.runId,
    sourceTextDigest: packet.sourceTextDigest,
    libraryGeneration: packet.libraryGeneration,
    baseLibraryRevision: packet.baseLibraryRevision,
    ...(packet.reviewObjective ? { reviewObjective: packet.reviewObjective } : {}),
    ...(packet.deepReview ? { deepReview: packet.deepReview } : {}),
    refinementInstruction: (packet.refinementInstruction ?? '').trim(),
    candidateGroupKeys: packet.candidateGroups.map((g) => g.groupKey),
    lexiconConceptIds: packet.lexiconConcepts.map((c) => c.conceptId),
  });
}

export async function validateDiscoverAiReviewRequest(params: {
  readonly rawBodyText: string;
  readonly providerId: Exclude<DiscoverAiProviderId, 'manual-packet'>;
  readonly configuredDefaultModel: string;
  readonly dynamicAllowedModelIds?: readonly string[];
}): Promise<
  | {
      readonly ok: true;
      readonly request: ProviderReviewInvokeRequest;
      readonly modelId: string;
    }
  | TransportFailure
> {
  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(params.rawBodyText);
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_JSON',
      errorMessage: 'Request body must be valid JSON.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  if (
    typeof rawParsed === 'object' &&
    rawParsed !== null &&
    (rawParsed as Record<string, unknown>).userConsented !== true
  ) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'CONSENT_REQUIRED',
      errorMessage:
        'Explicit per-run researcher consent is required before sending candidate groups to an external provider.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  const parsed = ProviderReviewInvokeRequestSchema.safeParse(rawParsed);
  if (!parsed.success) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_PACKET_SCHEMA',
      errorMessage: 'Request failed strict DiscoverAiReviewPacketV1 schema validation.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  const modelCheck = params.dynamicAllowedModelIds
    ? (params.dynamicAllowedModelIds.includes(params.configuredDefaultModel)
      ? { ok: true as const, modelId: params.configuredDefaultModel }
      : {
          ok: false as const,
          httpStatus: 400 as const,
          errorCode: 'MODEL_NOT_IN_ACCOUNT_CATALOG',
          errorMessage: 'Select and test a model from the current signed-in ChatGPT account catalogue.',
          reachabilityStatus: 'unverified' as const,
          errorBoundary: 'app-route' as const,
        })
    : resolveStrictProviderModel(
        params.providerId,
        parsed.data.modelId,
        params.configuredDefaultModel,
      );
  if (!modelCheck.ok) return modelCheck;

  const packet = parsed.data.packet;
  const serializedPacketBytes = new TextEncoder().encode(JSON.stringify(packet)).byteLength;
  if (serializedPacketBytes > MAX_DISCOVER_AI_REVIEW_PACKET_BYTES) {
    return {
      ok: false,
      httpStatus: 413,
      errorCode: 'PACKET_TOO_LARGE',
      errorMessage: `Serialized packet (${serializedPacketBytes} bytes) exceeds 256 KiB ceiling.`,
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  const recomputedDigest = await computeExpectedDiscoverPacketDigest(packet);
  if (recomputedDigest !== packet.packetDigest) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'PACKET_DIGEST_MISMATCH',
      errorMessage:
        'Packet SHA-256 digest does not match canonical packet contents. Re-build and re-consent to the packet plan.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  if (
    parsed.data.expectedPacketDigest &&
    parsed.data.expectedPacketDigest !== packet.packetDigest
  ) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'CONSENT_DIGEST_MISMATCH',
      errorMessage:
        'Consented expectedPacketDigest does not match transmitted packetDigest.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  return {
    ok: true,
    request: parsed.data,
    modelId: modelCheck.modelId,
  };
}

export function validateGeminiEmbeddingBatchPayload(params: {
  readonly rawBodyText: string;
  readonly configuredDefaultModel: string;
}):
  | {
      readonly ok: true;
      readonly request: GeminiEmbeddingBatchRequest;
      readonly modelId: string;
      readonly taskType: EmbeddingTaskType;
    }
  | TransportFailure {
  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(params.rawBodyText);
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_JSON',
      errorMessage: 'Embedding request body must be valid JSON.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  if (
    typeof rawParsed === 'object' &&
    rawParsed !== null &&
    (rawParsed as Record<string, unknown>).userConsented !== true
  ) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'CONSENT_REQUIRED',
      errorMessage:
        'Explicit per-run researcher consent is required before sending strings to Gemini Embeddings.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  const parsed = GeminiEmbeddingRequestSchema.safeParse(rawParsed);
  if (!parsed.success) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_EMBEDDING_SCHEMA',
      errorMessage: 'Request failed strict GeminiEmbeddingBatchRequest schema validation.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  const modelCheck = resolveStrictEmbeddingModel(
    parsed.data.modelId,
    params.configuredDefaultModel,
  );
  if (!modelCheck.ok) return modelCheck;

  return {
    ok: true,
    request: parsed.data,
    modelId: modelCheck.modelId,
    taskType: parsed.data.taskType ?? 'SEMANTIC_SIMILARITY',
  };
}

export function createUpstreamAbortSignal(
  requestSignal?: AbortSignal,
  timeoutMs: number = DEFAULT_UPSTREAM_TIMEOUT_MS,
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!requestSignal) return timeoutSignal;
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([requestSignal, timeoutSignal]);
  }
  return timeoutSignal;
}

export function sanitizeTransportException(
  err: unknown,
  providerLabel: string,
): {
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly httpStatus: number;
  readonly reachabilityStatus: ProviderReachabilityStatus;
} {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') {
      return {
        errorCode: 'UPSTREAM_TIMEOUT',
        errorMessage: `${providerLabel} request timed out before returning a response.`,
        httpStatus: 504,
        reachabilityStatus: 'unverified',
      };
    }
    if (err.name === 'AbortError') {
      return {
        errorCode: 'REQUEST_CANCELLED',
        errorMessage: `${providerLabel} request was cancelled before completion.`,
        httpStatus: 499,
        reachabilityStatus: 'unverified',
      };
    }
  }

  return {
    errorCode: 'UPSTREAM_TRANSPORT_ERROR',
    errorMessage: `${providerLabel} upstream transport error occurred (sanitized; inspect server health or use Local Rule Review).`,
    httpStatus: 502,
    reachabilityStatus: 'unverified',
  };
}

export const APPROVED_PROVIDER_ORIGINS: Record<
  Exclude<DiscoverAiProviderId, 'manual-packet'>,
  string
> = {
  gemini: 'https://generativelanguage.googleapis.com',
  'chatgpt-siwc': 'https://api.openai.com',
  claude: 'https://api.anthropic.com',
};

/**
 * Constrains outbound provider requests exclusively to approved HTTPS provider origins.
 * Rejects arbitrary endpoints, HTTP downgrades, and userinfo URL tricks before any fetch.
 */
export function resolveApprovedProviderEndpoint(
  providerId: Exclude<DiscoverAiProviderId, 'manual-packet'>,
  configuredOverrideUrl: string | undefined,
  defaultEndpoint: string,
): { readonly ok: true; readonly url: string } | TransportFailure {
  const candidate = configuredOverrideUrl?.trim() || defaultEndpoint;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      httpStatus: 500,
      errorCode: 'INVALID_PROVIDER_ENDPOINT',
      errorMessage: `Configured endpoint for ${providerId} is not a valid URL.`,
      reachabilityStatus: 'auth-or-config-missing',
      errorBoundary: 'app-route',
    };
  }

  const expectedOrigin = APPROVED_PROVIDER_ORIGINS[providerId];
  if (
    parsed.protocol !== 'https:' ||
    parsed.origin !== expectedOrigin ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    return {
      ok: false,
      httpStatus: 500,
      errorCode: 'DISALLOWED_PROVIDER_ORIGIN',
      errorMessage: `Configured endpoint for ${providerId} is outside the approved provider origin (${expectedOrigin}).`,
      reachabilityStatus: 'auth-or-config-missing',
      errorBoundary: 'app-route',
    };
  }

  return { ok: true, url: parsed.toString() };
}

export function resolveConfiguredProviderDefaultModel(provider: StudioAiProviderId): string {
  if (provider === 'gemini') {
    return process.env.GEMINI_REVIEW_MODEL?.trim() || DEFAULT_REVIEW_MODELS.gemini;
  }
  if (provider === 'chatgpt-siwc') {
    return process.env.OPENAI_REVIEW_MODEL?.trim() || DEFAULT_REVIEW_MODELS['chatgpt-siwc'];
  }
  return process.env.ANTHROPIC_REVIEW_MODEL?.trim() || DEFAULT_REVIEW_MODELS.claude;
}

export interface ResolvedProviderCredential {
  readonly bearerOrKey: string;
  readonly authKind: 'server-api-key';
}

/**
 * Resolves API-key credentials. ChatGPT plan OAuth is handled by the local
 * SIWC RAM-session runtime and never accepts a browser-pasted bearer token.
 */
export function resolveProviderCredentialForExecution(
  provider: StudioAiProviderId,
):
  | { readonly ok: true; readonly credential: ResolvedProviderCredential }
  | (TransportFailure & { readonly setupInstructions?: string }) {
  if (provider === 'gemini') {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (isPlaceholderGeminiApiKey(apiKey)) return unattachedGeminiKey();
    if (!apiKey) {
      return {
        ok: false,
        httpStatus: 503,
        errorCode: 'GEMINI_API_KEY_MISSING',
        errorMessage:
          'Server environment variable GEMINI_API_KEY is not configured. Open Settings > Secrets to verify or attach your Gemini API key, or export the packet for offline review.',
        setupInstructions:
          'Set GEMINI_API_KEY in Settings > Secrets or the server environment (.env.local) to enable direct server-side Gemini calls.',
        reachabilityStatus: 'auth-or-config-missing',
        errorBoundary: 'app-route',
      };
    }
    return { ok: true, credential: { bearerOrKey: apiKey, authKind: 'server-api-key' } };
  }

  if (provider === 'claude') {
    const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
    if (!apiKey) {
      return {
        ok: false,
        httpStatus: 503,
        errorCode: 'ANTHROPIC_API_KEY_MISSING',
        errorMessage: 'Server environment variable ANTHROPIC_API_KEY is not configured.',
        setupInstructions:
          'Configure a commercial Anthropic Console API key (ANTHROPIC_API_KEY) on the server, or use manual packet exchange.',
        reachabilityStatus: 'auth-or-config-missing',
        errorBoundary: 'app-route',
      };
    }
    return { ok: true, credential: { bearerOrKey: apiKey, authKind: 'server-api-key' } };
  }

  const openAiApiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiApiKey) {
    return { ok: true, credential: { bearerOrKey: openAiApiKey, authKind: 'server-api-key' } };
  }
  return {
    ok: false,
    httpStatus: 503,
    errorCode: 'OPENAI_API_KEY_MISSING',
    errorMessage: 'OPENAI_API_KEY is not configured for the separately billed OpenAI API mode.',
    setupInstructions: 'Configure OPENAI_API_KEY only if separately billed API access is intended, or connect ChatGPT plan access in the local AI Control Center.',
    reachabilityStatus: 'auth-or-config-missing',
    errorBoundary: 'app-route',
  };
}

function parseOrRecoverServerModelJsonObject(
  rawText: string,
): Record<string, unknown> | null {
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (!cleaned) return null;

  const normalizeCandidate = (val: unknown): Record<string, unknown> | null => {
    if (Array.isArray(val)) {
      return { groupRecommendations: val, items: val };
    }
    if (typeof val === 'object' && val !== null) {
      return val as Record<string, unknown>;
    }
    return null;
  };

  try {
    const direct = normalizeCandidate(JSON.parse(cleaned));
    if (direct) return direct;
  } catch {
    // continue to brace extraction / partial-array recovery
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const sliced = normalizeCandidate(JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)));
      if (sliced) return sliced;
    } catch {
      // continue to array item salvage
    }
  }

  const arrayMatch =
    /"(?:groupRecommendations|recommendations|candidateGroups|items)"\s*:\s*\[/.exec(cleaned);
  if (arrayMatch) {
    const arrayStartIdx = arrayMatch.index + arrayMatch[0].length;
    const salvagedItems: Record<string, unknown>[] = [];
    let inString = false;
    let escaped = false;
    let depth = 0;
    let objStart = -1;

    for (let i = arrayStartIdx; i < cleaned.length; i++) {
      const ch = cleaned[i]!;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth += 1;
      } else if (ch === '}') {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const itemSlice = cleaned.slice(objStart, i + 1);
          try {
            const parsedItem = JSON.parse(itemSlice) as unknown;
            if (
              typeof parsedItem === 'object' &&
              parsedItem !== null &&
              !Array.isArray(parsedItem)
            ) {
              salvagedItems.push(parsedItem as Record<string, unknown>);
            }
          } catch {
            // skip malformed trailing object
          }
          objStart = -1;
        }
      } else if (ch === ']' && depth === 0) {
        break;
      }
    }

    if (salvagedItems.length > 0) {
      return {
        groupRecommendations: salvagedItems,
        items: salvagedItems,
      };
    }
  }

  return null;
}

export async function invokeApprovedProviderJsonPrompt(params: {
  readonly provider: StudioAiProviderId;
  readonly modelId: string;
  readonly prompt: string;
  readonly credential: ResolvedProviderCredential;
  readonly requestSignal?: AbortSignal;
  readonly maxOutputTokens?: number;
  readonly timeoutMs?: number;
  readonly labelPrefix?: string;
}): Promise<
  | { readonly ok: true; readonly parsedJson: Record<string, unknown> }
  | TransportFailure
> {
  const signal = createUpstreamAbortSignal(
    params.requestSignal,
    params.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS,
  );

  if (params.provider === 'gemini') {
    if (isPlaceholderGeminiApiKey(params.credential.bearerOrKey)) {
      return unattachedGeminiKey();
    }

    const endpointCheck = resolveApprovedProviderEndpoint(
      'gemini',
      undefined,
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.modelId)}:generateContent`,
    );
    if (!endpointCheck.ok) return endpointCheck;

    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
    };
    if (params.modelId.startsWith('gemini-2.5-')) {
      generationConfig.temperature = 0.1;
    }
    if (typeof params.maxOutputTokens === 'number' && params.maxOutputTokens > 0) {
      generationConfig.maxOutputTokens = params.maxOutputTokens;
    }

    const upstream = await fetch(endpointCheck.url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'aistudio-build',
        'x-goog-api-key': params.credential.bearerOrKey,
      },
      signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: params.prompt }] }],
        generationConfig,
      }),
    });

    const parsedUpstreamRes = await parseUpstreamProviderJsonResponse<{
      promptFeedback?: { blockReason?: string };
      candidates?: Array<{
        finishReason?: string;
        content?: { parts?: Array<{ text?: string }> };
      }>;
    }>(upstream, `${params.labelPrefix ?? 'Gemini API'}`);
    if (!parsedUpstreamRes.ok) {
      const isClientUpstreamError =
        parsedUpstreamRes.errorBoundary === 'upstream-provider' &&
        upstream.status >= 400 &&
        upstream.status < 500;
      return {
        ok: false,
        httpStatus: isClientUpstreamError ? upstream.status : 502,
        errorCode: parsedUpstreamRes.errorCode,
        errorMessage: parsedUpstreamRes.errorMessage,
        reachabilityStatus: parsedUpstreamRes.reachabilityStatus,
        errorBoundary: parsedUpstreamRes.errorBoundary,
      };
    }

    const blockReason = parsedUpstreamRes.data.promptFeedback?.blockReason;
    if (typeof blockReason === 'string' && blockReason.trim().length > 0) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: 'PROVIDER_CONTENT_FILTERED',
        errorMessage: `Gemini blocked the request before completion (blockReason: ${blockReason}).`,
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }

    const firstCandidate = parsedUpstreamRes.data.candidates?.[0];
    const finishReason = firstCandidate?.finishReason;
    if (finishReason === 'MAX_TOKENS') {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: 'PROVIDER_OUTPUT_TRUNCATED',
        errorMessage:
          'Gemini output was truncated at the token limit (finishReason: MAX_TOKENS). Partial output was discarded; reduce packet size or group count.',
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }
    if (
      finishReason === 'SAFETY' ||
      finishReason === 'RECITATION' ||
      finishReason === 'BLOCKLIST' ||
      finishReason === 'PROHIBITED_CONTENT' ||
      finishReason === 'SPII'
    ) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: 'PROVIDER_CONTENT_FILTERED',
        errorMessage: `Gemini stopped generation due to safety or policy filtering (finishReason: ${finishReason}). Partial output was discarded.`,
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }

    const rawText = (
      firstCandidate?.content?.parts
        ?.map((p) => p.text ?? '')
        .join('') ?? ''
    ).trim();
    if (!rawText) {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: 'EMPTY_MODEL_RESPONSE',
        errorMessage: 'Gemini returned an empty response.',
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }
    const candidate = parseOrRecoverServerModelJsonObject(rawText);
    if (!candidate) {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: 'MALFORMED_MODEL_JSON',
        errorMessage: 'Gemini returned malformed JSON content.',
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }
    return { ok: true, parsedJson: candidate };
  }

  if (params.provider === 'chatgpt-siwc') {
    const endpointCheck = resolveApprovedProviderEndpoint(
      'chatgpt-siwc',
      process.env.OPENAI_RESPONSES_API_URL,
      'https://api.openai.com/v1/responses',
    );
    if (!endpointCheck.ok) return endpointCheck;

    const upstream = await fetch(endpointCheck.url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.credential.bearerOrKey}`,
      },
      signal,
      body: JSON.stringify({
        model: params.modelId,
        input: params.prompt,
        text: { format: { type: 'json_object' } },
      }),
    });

    const parsedUpstream = await parseUpstreamProviderJsonResponse<{
      status?: string;
      output_text?: string;
      output?: Array<{ content?: Array<{ text?: string }> }>;
    }>(upstream, 'OpenAI Responses API');
    if (!parsedUpstream.ok) {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: parsedUpstream.errorCode,
        errorMessage: parsedUpstream.errorMessage,
        reachabilityStatus: parsedUpstream.reachabilityStatus,
        errorBoundary: parsedUpstream.errorBoundary,
      };
    }

    if (parsedUpstream.data?.status === 'incomplete') {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: 'PROVIDER_OUTPUT_TRUNCATED',
        errorMessage:
          'OpenAI Responses API returned an incomplete (truncated) response. Partial output was discarded.',
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }

    const nestedTexts: string[] = [];
    if (Array.isArray(parsedUpstream.data?.output)) {
      for (const item of parsedUpstream.data.output) {
        if (item && Array.isArray(item.content)) {
          for (const part of item.content) {
            if (part && typeof part.text === 'string') {
              nestedTexts.push(part.text);
            }
          }
        }
      }
    }

    const outputText = (
      parsedUpstream.data?.output_text ??
      nestedTexts.join('')
    ).trim();
    if (!outputText) {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: 'EMPTY_MODEL_RESPONSE',
        errorMessage: 'OpenAI Responses API returned an empty output payload.',
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }

    try {
      const candidate = JSON.parse(outputText);
      if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
        throw new Error('non-object');
      }
      return { ok: true, parsedJson: candidate as Record<string, unknown> };
    } catch {
      return {
        ok: false,
        httpStatus: 502,
        errorCode: 'MALFORMED_MODEL_JSON',
        errorMessage: 'OpenAI Responses API returned malformed JSON content.',
        reachabilityStatus: 'unverified',
        errorBoundary: 'upstream-provider',
      };
    }
  }

  const endpointCheck = resolveApprovedProviderEndpoint(
    'claude',
    process.env.ANTHROPIC_MESSAGES_API_URL,
    'https://api.anthropic.com/v1/messages',
  );
  if (!endpointCheck.ok) return endpointCheck;

  const upstream = await fetch(endpointCheck.url, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': params.credential.bearerOrKey,
      'anthropic-version': '2023-06-01',
    },
    signal,
    body: JSON.stringify({
      model: params.modelId,
      max_tokens: params.maxOutputTokens ?? 4096,
      messages: [{ role: 'user', content: params.prompt }],
    }),
  });

  const parsedUpstream = await parseUpstreamProviderJsonResponse<{
    stop_reason?: string;
    content?: Array<{ type?: string; text?: string }>;
  }>(upstream, 'Anthropic Messages API');
  if (!parsedUpstream.ok) {
    return {
      ok: false,
      httpStatus: 502,
      errorCode: parsedUpstream.errorCode,
      errorMessage: parsedUpstream.errorMessage,
      reachabilityStatus: parsedUpstream.reachabilityStatus,
      errorBoundary: parsedUpstream.errorBoundary,
    };
  }

  if (parsedUpstream.data?.stop_reason === 'max_tokens') {
    return {
      ok: false,
      httpStatus: 422,
      errorCode: 'PROVIDER_OUTPUT_TRUNCATED',
      errorMessage:
        'Anthropic Messages API truncated the response at max_tokens. Partial output was discarded.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'upstream-provider',
    };
  }

  const contentBlock = Array.isArray(parsedUpstream.data?.content)
    ? parsedUpstream.data.content.find((b) => b.type === 'text')
    : undefined;
  const rawText = (contentBlock?.text ?? '').trim();
  if (!rawText) {
    return {
      ok: false,
      httpStatus: 502,
      errorCode: 'EMPTY_MODEL_RESPONSE',
      errorMessage: 'Anthropic Messages API returned an empty text block.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'upstream-provider',
    };
  }

  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  const jsonString = jsonMatch ? jsonMatch[0] : rawText;
  try {
    const candidate = JSON.parse(jsonString);
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
      throw new Error('non-object');
    }
    return { ok: true, parsedJson: candidate as Record<string, unknown> };
  } catch {
    return {
      ok: false,
      httpStatus: 502,
      errorCode: 'MALFORMED_MODEL_JSON',
      errorMessage: 'Anthropic Messages API returned malformed JSON content.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'upstream-provider',
    };
  }
}

export async function validateStudioAdvisoryEnvelopeRequest(params: {
  readonly rawBodyText: string;
  readonly dynamicAllowedModelIds?: readonly string[];
}): Promise<
  | {
      readonly ok: true;
      readonly payload: StudioAdvisoryCanonicalPayload;
      readonly modelId: string;
      readonly suppliedDigest: string | undefined;
      readonly computedDigest: string;
    }
  | TransportFailure
> {
  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(params.rawBodyText);
  } catch {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: 'INVALID_REQUEST',
      errorMessage: 'Request body must be valid JSON.',
      reachabilityStatus: 'unverified',
      errorBoundary: 'app-route',
    };
  }

  let payload: StudioAdvisoryCanonicalPayload;
  let suppliedDigest: string | undefined;

  const envelopeAttempt = StudioContextualAdvisoryEnvelopeSchema.safeParse(rawParsed);
  if (envelopeAttempt.success) {
    payload = envelopeAttempt.data.payload;
    suppliedDigest = envelopeAttempt.data.consent.payloadDigest;
  } else {
    const flatAttempt = StudioContextualAdvisoryRequestSchema.safeParse(rawParsed);
    if (!flatAttempt.success) {
      const issueMsg =
        envelopeAttempt.error.issues[0]?.message ??
        flatAttempt.error.issues[0]?.message ??
        'schema mismatch';
      return {
        ok: false,
        httpStatus: 400,
        errorCode: 'INVALID_REQUEST',
        errorMessage: `Invalid Studio contextual advisory request: ${issueMsg}`,
        reachabilityStatus: 'unverified',
        errorBoundary: 'app-route',
      };
    }
    payload = toCanonicalAdvisoryPayload(flatAttempt.data);
    suppliedDigest = flatAttempt.data.payloadDigest;
  }

  const configuredDefault = resolveConfiguredProviderDefaultModel(payload.provider);
  const modelCheck = params.dynamicAllowedModelIds
    ? (params.dynamicAllowedModelIds.includes(payload.modelId)
      ? { ok: true as const, modelId: payload.modelId }
      : {
          ok: false as const,
          httpStatus: 400 as const,
          errorCode: 'MODEL_NOT_IN_ACCOUNT_CATALOG',
          errorMessage: 'Select a model from the current signed-in ChatGPT account catalogue.',
          reachabilityStatus: 'unverified' as const,
          errorBoundary: 'app-route' as const,
        })
    : resolveStrictProviderModel(payload.provider, payload.modelId, configuredDefault);
  if (!modelCheck.ok) return modelCheck;

  const computedDigest = await computeStudioAdvisoryPayloadDigest(payload);
  return {
    ok: true,
    payload,
    modelId: modelCheck.modelId,
    suppliedDigest,
    computedDigest,
  };
}
