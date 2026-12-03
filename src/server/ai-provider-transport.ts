import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import {
  isAllowedEmbeddingModel,
  isAllowedProviderModel,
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
    oauthAccessToken: z.string().min(1).max(4096).optional(),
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
 * or contacting any upstream provider. Consent alone is NEVER caller authentication.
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
  const res = serverQuotaLimiter.tryAcquire(callerKey, config);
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
    refinementInstruction: (packet.refinementInstruction ?? '').trim(),
    candidateGroupKeys: packet.candidateGroups.map((g) => g.groupKey),
    lexiconConceptIds: packet.lexiconConcepts.map((c) => c.conceptId),
  });
}

export async function validateDiscoverAiReviewRequest(params: {
  readonly rawBodyText: string;
  readonly providerId: Exclude<DiscoverAiProviderId, 'manual-packet'>;
  readonly configuredDefaultModel: string;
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

  const modelCheck = resolveStrictProviderModel(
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
