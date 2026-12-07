import {
  STUDIO_ADVISORY_DIGEST_VERSION,
  StudioContextualAdvisoryResponseSchema,
  type StudioAdvisoryCanonicalPayload,
  type StudioAiProviderId,
  type StudioContextualAdvisoryResponse,
} from '@/domain/writing-qa-advisory';

/**
 * FC03 (FC-B02) — Academic Studio Contextual Advisory Execution Controller
 *
 * Guarantees:
 * - Single monotonic executionToken + AbortController per request
 * - Bounded request timeout + disconnect/unmount/close cancellation
 * - Live context identity re-checked BEFORE send, AFTER fetch, AFTER body read, and BEFORE publish
 * - Explicit consent + SHA-256 digest + non-empty session caller token required before any fetch
 * - Strict response classification (gateway HTML vs non-JSON vs malformed schema vs provider error)
 */

export interface StudioAdvisoryLiveIdentity {
  readonly contextKey: string;
  readonly payloadDigest: string;
  readonly provider: StudioAiProviderId;
  readonly modelId: string;
  readonly sessionEpoch: number;
  readonly runDigest: string | null;
  readonly libraryGeneration: string | null;
  readonly libraryRevision: number | null;
  readonly policyIdentity: string | null;
  readonly documentEpoch: number;
  readonly segmentId: string | null;
  readonly findingKey: string | null;
}

export type StudioAdvisoryErrorCategory =
  | 'cancelled'
  | 'stale'
  | 'blocked'
  | 'timeout'
  | 'network'
  | 'gateway-html'
  | 'malformed-response'
  | 'provider-error';

export interface ExecuteStudioAdvisoryOptions {
  readonly endpoint?: string;
  readonly payload: StudioAdvisoryCanonicalPayload;
  readonly payloadDigest: string;
  readonly expectedIdentity: StudioAdvisoryLiveIdentity;
  readonly getLiveIdentity: () => StudioAdvisoryLiveIdentity | null;
  readonly userConsented: boolean;
  readonly authHeaders?: Record<string, string>;
  readonly requireCallerToken?: boolean;
  readonly chatgptConnectionMode?: 'chatgpt-plan' | 'api-key';
  readonly chatgptAccountRef?: string | null;
  readonly chatgptCredentialEpoch?: number | null;
  readonly requestTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly onStart?: () => void;
  readonly onSuccess?: (result: {
    readonly advisory: StudioContextualAdvisoryResponse;
    readonly payloadDigest: string;
    readonly rejectedItemCount: number;
    readonly rejectionReasons: readonly string[];
  }) => void;
  readonly onError?: (error: {
    readonly category: StudioAdvisoryErrorCategory;
    readonly message: string;
  }) => void;
}

export interface StudioAdvisoryExecutionOutcome {
  readonly status: 'completed' | 'cancelled' | 'stale-discarded' | 'blocked' | 'failed';
  readonly category?: StudioAdvisoryErrorCategory;
  readonly advisory?: StudioContextualAdvisoryResponse;
  readonly payloadDigest?: string;
  readonly rejectedItemCount?: number;
  readonly rejectionReasons?: readonly string[];
  readonly errorMessage?: string;
}

function isLiveIdentityMatching(
  expected: StudioAdvisoryLiveIdentity,
  live: StudioAdvisoryLiveIdentity | null,
): boolean {
  if (!live) return false;
  return (
    live.contextKey === expected.contextKey &&
    live.payloadDigest === expected.payloadDigest &&
    live.provider === expected.provider &&
    live.modelId === expected.modelId &&
    live.sessionEpoch === expected.sessionEpoch &&
    live.runDigest === expected.runDigest &&
    live.libraryGeneration === expected.libraryGeneration &&
    live.libraryRevision === expected.libraryRevision &&
    live.policyIdentity === expected.policyIdentity &&
    live.documentEpoch === expected.documentEpoch &&
    live.segmentId === expected.segmentId &&
    live.findingKey === expected.findingKey
  );
}

function looksLikeHtmlPayload(text: string, contentType: string | null): boolean {
  const ct = (contentType ?? '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  const trimmed = text.trimStart().toLowerCase();
  return (
    trimmed.startsWith('<!doctype html') ||
    trimmed.startsWith('<html') ||
    trimmed.startsWith('<head') ||
    trimmed.startsWith('<body')
  );
}

function sanitizeSafeErrorMessage(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) return fallback;
  const cleaned = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > 260 ? `${cleaned.slice(0, 260)}…` : cleaned;
}

export class StudioAdvisoryExecutionController {
  private executionToken = 0;
  private activeAbortController: AbortController | null = null;
  private disposed = false;

  getCurrentToken(): number {
    return this.executionToken;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  activate(): void {
    this.disposed = false;
  }

  invalidateAndAbort(): void {
    this.executionToken += 1;
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.invalidateAndAbort();
  }

  private isExecutionValid(
    token: number,
    expected: StudioAdvisoryLiveIdentity,
    getLiveIdentity: () => StudioAdvisoryLiveIdentity | null,
  ): boolean {
    if (this.disposed || token !== this.executionToken) return false;
    return isLiveIdentityMatching(expected, getLiveIdentity());
  }

  async execute(
    options: ExecuteStudioAdvisoryOptions,
  ): Promise<StudioAdvisoryExecutionOutcome> {
    if (!options.userConsented) {
      const message =
        'Explicit per-request consent is required for this exact bounded excerpt and digest before transmission.';
      options.onError?.({ category: 'blocked', message });
      return { status: 'blocked', category: 'blocked', errorMessage: message };
    }

    if (!/^[a-f0-9]{64}$/.test(options.payloadDigest)) {
      const message =
        'Outbound payload SHA-256 digest is not ready yet. Wait for preview verification and re-consent.';
      options.onError?.({ category: 'blocked', message });
      return { status: 'blocked', category: 'blocked', errorMessage: message };
    }

    const callerToken = options.authHeaders?.['x-termforge-ai-token']?.trim() ?? '';
    const requireCallerToken = options.requireCallerToken ?? true;
    if (requireCallerToken && !callerToken) {
      const message =
        'Session server caller access token is missing. Open "Manage AI connections" to enter your session caller token, or use deterministic Academic Studio QA offline.';
      options.onError?.({ category: 'blocked', message });
      return { status: 'blocked', category: 'blocked', errorMessage: message };
    }

    if (
      this.disposed ||
      !isLiveIdentityMatching(options.expectedIdentity, options.getLiveIdentity())
    ) {
      const message =
        'Active passage, finding, policy, or session credentials changed before transmission. Re-verify the preview before sending.';
      options.onError?.({ category: 'stale', message });
      return { status: 'stale-discarded', category: 'stale', errorMessage: message };
    }

    this.invalidateAndAbort();
    const myToken = this.executionToken;
    const runAbortController = new AbortController();
    this.activeAbortController = runAbortController;
    const fetchFn = options.fetchImpl ?? fetch;
    const timeoutMs = options.requestTimeoutMs ?? 30_000;
    const endpoint = options.endpoint ?? '/api/writing-qa/advisory';

    options.onStart?.();

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal =
      typeof AbortSignal.any === 'function'
        ? AbortSignal.any([runAbortController.signal, timeoutSignal])
        : runAbortController.signal;

    try {
      let res: Response;
      try {
        res = await fetchFn(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(options.chatgptConnectionMode
              ? { 'x-termforge-chatgpt-mode': options.chatgptConnectionMode }
              : {}),
            ...(options.chatgptConnectionMode === 'chatgpt-plan'
              ? {
                  'x-termforge-local-model-request': '1',
                  'x-termforge-chatgpt-account-ref': options.chatgptAccountRef ?? '',
                  'x-termforge-chatgpt-credential-epoch': String(options.chatgptCredentialEpoch ?? ''),
                }
              : {}),
            ...(options.authHeaders ?? {}),
          },
          signal: combinedSignal,
          body: JSON.stringify({
            payload: options.payload,
            consent: {
              userConsented: true,
              digestVersion: STUDIO_ADVISORY_DIGEST_VERSION,
              payloadDigest: options.payloadDigest,
            },
          }),
        });
      } catch (err) {
        if (runAbortController.signal.aborted) {
          const message = 'Contextual advisory request was cancelled.';
          if (!this.disposed && myToken === this.executionToken) {
            options.onError?.({ category: 'cancelled', message });
          }
          return { status: 'cancelled', category: 'cancelled', errorMessage: message };
        }

        if (
          !this.isExecutionValid(
            myToken,
            options.expectedIdentity,
            options.getLiveIdentity,
          )
        ) {
          const message =
            'Discarded in-flight advisory request after live Academic Studio context changed.';
          return { status: 'stale-discarded', category: 'stale', errorMessage: message };
        }

        const isTimeout = err instanceof Error && err.name === 'TimeoutError';
        const category: StudioAdvisoryErrorCategory = isTimeout ? 'timeout' : 'network';
        const message = isTimeout
          ? 'Contextual advisory request timed out before receiving a response. Deterministic QA remains active.'
          : sanitizeSafeErrorMessage(
              err instanceof Error ? err.message : '',
              'Network error while contacting contextual advisory endpoint.',
            );
        options.onError?.({ category, message });
        return { status: 'failed', category, errorMessage: message };
      }

      if (runAbortController.signal.aborted) {
        const message = 'Contextual advisory request was cancelled.';
        if (!this.disposed && myToken === this.executionToken) {
          options.onError?.({ category: 'cancelled', message });
        }
        return { status: 'cancelled', category: 'cancelled', errorMessage: message };
      }

      if (
        !this.isExecutionValid(
          myToken,
          options.expectedIdentity,
          options.getLiveIdentity,
        )
      ) {
        const message =
          'Discarded stale contextual advisory response after document, policy, provider, or credential state changed.';
        if (!this.disposed) {
          options.onError?.({ category: 'stale', message });
        }
        return { status: 'stale-discarded', category: 'stale', errorMessage: message };
      }

      let rawBodyText: string;
      try {
        rawBodyText = await res.text();
      } catch (err) {
        if (runAbortController.signal.aborted) {
          const message = 'Contextual advisory request was cancelled.';
          return { status: 'cancelled', category: 'cancelled', errorMessage: message };
        }
        if (
          !this.isExecutionValid(
            myToken,
            options.expectedIdentity,
            options.getLiveIdentity,
          )
        ) {
          return {
            status: 'stale-discarded',
            category: 'stale',
            errorMessage: 'Discarded stale response after live context changed.',
          };
        }
        const isTimeout = err instanceof Error && err.name === 'TimeoutError';
        const message = isTimeout
          ? 'Timed out while reading contextual advisory response body.'
          : 'Failed to read contextual advisory response stream.';
        options.onError?.({
          category: isTimeout ? 'timeout' : 'malformed-response',
          message,
        });
        return {
          status: 'failed',
          category: isTimeout ? 'timeout' : 'malformed-response',
          errorMessage: message,
        };
      }

      if (
        !this.isExecutionValid(
          myToken,
          options.expectedIdentity,
          options.getLiveIdentity,
        )
      ) {
        const message =
          'Discarded stale contextual advisory response after document, policy, provider, or credential state changed.';
        if (!this.disposed) {
          options.onError?.({ category: 'stale', message });
        }
        return { status: 'stale-discarded', category: 'stale', errorMessage: message };
      }

      const contentType = res.headers.get('content-type');
      if (looksLikeHtmlPayload(rawBodyText, contentType)) {
        const message =
          'Endpoint returned an HTML gateway or proxy page instead of structured JSON. Live provider access may be intercepted; deterministic Academic Studio QA remains active.';
        options.onError?.({ category: 'gateway-html', message });
        return { status: 'failed', category: 'gateway-html', errorMessage: message };
      }

      let parsedUnknown: unknown;
      try {
        parsedUnknown = rawBodyText.trim().length > 0 ? JSON.parse(rawBodyText) : null;
      } catch {
        const message =
          'Contextual advisory endpoint returned non-JSON output and was rejected fail-closed.';
        options.onError?.({ category: 'malformed-response', message });
        return { status: 'failed', category: 'malformed-response', errorMessage: message };
      }

      if (typeof parsedUnknown !== 'object' || parsedUnknown === null || Array.isArray(parsedUnknown)) {
        const message =
          'Contextual advisory endpoint returned a malformed non-object JSON payload.';
        options.onError?.({ category: 'malformed-response', message });
        return { status: 'failed', category: 'malformed-response', errorMessage: message };
      }

      const parsedObj = parsedUnknown as Record<string, unknown>;
      if (!res.ok || parsedObj.ok !== true) {
        const message = sanitizeSafeErrorMessage(
          parsedObj.errorMessage,
          `Contextual advisory request failed (HTTP ${res.status}).`,
        );
        options.onError?.({ category: 'provider-error', message });
        return { status: 'failed', category: 'provider-error', errorMessage: message };
      }

      const advisoryParsed = StudioContextualAdvisoryResponseSchema.safeParse(parsedObj.advisory);
      if (!advisoryParsed.success) {
        const message =
          'Provider advisory envelope failed strict schema validation and was discarded.';
        options.onError?.({ category: 'malformed-response', message });
        return { status: 'failed', category: 'malformed-response', errorMessage: message };
      }

      const advisory = advisoryParsed.data;
      if (
        advisory.provider !== options.payload.provider ||
        advisory.modelId !== options.payload.modelId
      ) {
        const message =
          'Returned provider or model identity did not match the consented request.';
        options.onError?.({ category: 'malformed-response', message });
        return { status: 'failed', category: 'malformed-response', errorMessage: message };
      }

      if (
        typeof parsedObj.payloadDigest === 'string' &&
        parsedObj.payloadDigest !== options.payloadDigest
      ) {
        const message =
          'Returned payloadDigest did not match the consented request digest.';
        options.onError?.({ category: 'stale', message });
        return { status: 'stale-discarded', category: 'stale', errorMessage: message };
      }

      if (
        !this.isExecutionValid(
          myToken,
          options.expectedIdentity,
          options.getLiveIdentity,
        )
      ) {
        const message =
          'Discarded stale contextual advisory response before displaying results.';
        if (!this.disposed) {
          options.onError?.({ category: 'stale', message });
        }
        return { status: 'stale-discarded', category: 'stale', errorMessage: message };
      }

      const rejectedItemCount =
        typeof parsedObj.rejectedItemCount === 'number' ? parsedObj.rejectedItemCount : 0;
      const rejectionReasons = Array.isArray(parsedObj.rejectionReasons)
        ? parsedObj.rejectionReasons.filter((r): r is string => typeof r === 'string')
        : [];

      const result = {
        advisory,
        payloadDigest: options.payloadDigest,
        rejectedItemCount,
        rejectionReasons,
      };
      options.onSuccess?.(result);
      return {
        status: 'completed',
        ...result,
      };
    } finally {
      if (this.activeAbortController === runAbortController) {
        this.activeAbortController = null;
      }
    }
  }
}
