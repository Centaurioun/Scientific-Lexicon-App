import type {
  ProviderReviewInvokeResponse,
} from '@/application/ai-providers';
import {
  isDiscoverAiPacketPlanFresh,
  mergeEvaluatedDiscoverAiReviews,
  validateAndGroundDiscoverAiReviewResponse,
  type DiscoverAiMultiPacketPlan,
  type DiscoverAiPacketExecutionStatus,
  type DiscoverAiPacketPlanItem,
  type EvaluatedDiscoverAiReview,
} from '@/application/discover-ai-review';
import type { ReviewGroup } from '@/application/review-groups';
import type {
  DiscoverAiProviderId,
  DiscoverAiReviewPacketV1,
} from '@/domain/discover-ai-review';
import type { ExtractionRun } from '@/domain/extraction';
import type { LibrarySnapshot } from '@/domain/schema';

/**
 * R1 (H03) & R4 — Provider-Plan Execution Controller & Pure Ledger Reducer
 *
 * Guarantees:
 * - Single monotonic executionToken + live identity getter (runId, libraryGeneration,
 *   libraryRevision, providerId, modelId, refinementInstruction, scopeKey, sessionEpoch)
 * - Per-run AbortController + timeout; aborts active fetch on cancel, identity change, or dispose
 * - Identity & token re-checked BEFORE request, AFTER fetch, AFTER grounding, and BEFORE publish
 * - Mutually exclusive packet statuses; rejected/aborted requests never stay 'running'
 * - Ordinary start/resume never retransmits already completed packets
 * - Retry failed runs failed packets only; completed valid evidence is preserved on cancel/failure
 * - Validates response group coverage; omitted groups are explicitly accounted for, never marked reviewed
 */

export interface AiReviewLiveIdentity {
  readonly run: ExtractionRun;
  readonly groups: readonly ReviewGroup[];
  readonly snapshot: LibrarySnapshot;
  readonly providerId: DiscoverAiProviderId;
  readonly connectionMode?: 'chatgpt-plan' | 'api-key';
  readonly modelId: string;
  readonly refinementInstruction: string;
  readonly reviewObjective?: import('@/domain/shared-terminology-review').ReviewObjective;
  readonly deepReview?: boolean;
  readonly scopeKey?: string;
  readonly sessionEpoch?: number;
  readonly orderedTargetIds?: readonly string[];
  readonly providerReady?: boolean;
  readonly maxGroupsPerPacket?: number;
  readonly customFreshnessCheck?: () => boolean;
}

export type AiReviewLedgerAction =
  | { readonly type: 'MARK_RUNNING'; readonly packetIndex: number }
  | {
      readonly type: 'MARK_COMPLETED';
      readonly packetIndex: number;
      readonly evaluated: EvaluatedDiscoverAiReview;
      readonly omittedGroupKeys: readonly string[];
    }
  | {
      readonly type: 'MARK_FAILED';
      readonly packetIndex: number;
      readonly errorMessage: string;
    }
  | {
      readonly type: 'MARK_UNKNOWN';
      readonly packetIndex: number;
      readonly errorMessage: string;
    }
  | {
      readonly type: 'MARK_CANCELLED';
      readonly packetIndex: number;
      readonly errorMessage?: string;
    }
  | {
      readonly type: 'CANCEL_ALL_PENDING_AND_RUNNING';
      readonly errorMessage?: string;
    };

export interface AiReviewLedgerState {
  readonly plan: DiscoverAiMultiPacketPlan;
  readonly evaluationsByPacket: ReadonlyMap<number, EvaluatedDiscoverAiReview>;
  readonly omittedGroupKeysByPacket: ReadonlyMap<number, readonly string[]>;
  readonly mergedEvaluation: EvaluatedDiscoverAiReview | null;
}

export interface AiReviewLedgerSummary {
  readonly totalEligibleGroups: number;
  readonly pendingGroups: number;
  readonly runningGroups: number;
  readonly reviewedGroups: number;
  readonly failedGroups: number;
  readonly unknownGroups: number;
  readonly cancelledGroups: number;
  readonly excludedOrOmittedGroups: number;
  readonly isComplete: boolean;
  readonly isPartial: boolean;
}

export function createInitialAiReviewLedger(
  plan: DiscoverAiMultiPacketPlan,
): AiReviewLedgerState {
  return {
    plan,
    evaluationsByPacket: new Map(),
    omittedGroupKeysByPacket: new Map(),
    mergedEvaluation: null,
  };
}

function rebuildMergedEvaluation(
  evaluationsByPacket: ReadonlyMap<number, EvaluatedDiscoverAiReview>,
): EvaluatedDiscoverAiReview | null {
  if (evaluationsByPacket.size === 0) return null;
  const ordered = Array.from(evaluationsByPacket.entries())
    .sort(([a], [b]) => a - b)
    .map(([, ev]) => ev);
  return mergeEvaluatedDiscoverAiReviews(ordered);
}

/**
 * Pure, deterministic ledger reducer ensuring mutually exclusive packet transitions
 * and preserving completed valid evaluations on partial failure or cancellation.
 */
export function reduceAiReviewLedger(
  state: AiReviewLedgerState,
  action: AiReviewLedgerAction,
): AiReviewLedgerState {
  const nextPackets: DiscoverAiPacketPlanItem[] = [...state.plan.packets];
  const nextEvals = new Map(state.evaluationsByPacket);
  const nextOmitted = new Map(state.omittedGroupKeysByPacket);

  switch (action.type) {
    case 'MARK_RUNNING': {
      const current = nextPackets[action.packetIndex];
      if (!current || current.status === 'completed') return state;
      nextPackets[action.packetIndex] = {
        ...current,
        status: 'running',
        errorMessage: undefined,
      };
      break;
    }
    case 'MARK_COMPLETED': {
      const current = nextPackets[action.packetIndex];
      if (!current) return state;
      nextPackets[action.packetIndex] = {
        ...current,
        status: 'completed',
        errorMessage:
          action.omittedGroupKeys.length > 0
            ? `${action.omittedGroupKeys.length} group(s) omitted by provider response (not marked reviewed).`
            : undefined,
        evaluated: action.evaluated,
      };
      nextEvals.set(action.packetIndex, action.evaluated);
      if (action.omittedGroupKeys.length > 0) {
        nextOmitted.set(action.packetIndex, [...action.omittedGroupKeys]);
      } else {
        nextOmitted.delete(action.packetIndex);
      }
      break;
    }
    case 'MARK_FAILED': {
      const current = nextPackets[action.packetIndex];
      if (!current || current.status === 'completed') return state;
      nextPackets[action.packetIndex] = {
        ...current,
        status: 'failed',
        errorMessage: action.errorMessage,
      };
      break;
    }
    case 'MARK_UNKNOWN': {
      const current = nextPackets[action.packetIndex];
      if (!current || current.status === 'completed') return state;
      nextPackets[action.packetIndex] = {
        ...current,
        status: 'unknown',
        errorMessage: action.errorMessage,
      };
      break;
    }
    case 'MARK_CANCELLED': {
      const current = nextPackets[action.packetIndex];
      if (!current || current.status === 'completed') return state;
      nextPackets[action.packetIndex] = {
        ...current,
        status: 'cancelled',
        errorMessage: action.errorMessage ?? 'Cancelled by user.',
      };
      break;
    }
    case 'CANCEL_ALL_PENDING_AND_RUNNING': {
      for (let i = 0; i < nextPackets.length; i += 1) {
        const item = nextPackets[i]!;
        if (item.status === 'running') {
          // An in-flight packet was already dispatched; cancelling it leaves provider execution uncertain ('unknown')
          nextPackets[i] = {
            ...item,
            status: 'unknown',
            errorMessage:
              action.errorMessage ??
              'Cancelled while in-flight after dispatch (uncertain provider completion).',
          };
        } else if (item.status === 'pending') {
          // Unstarted packets were never dispatched and may be safely resumed later
          nextPackets[i] = {
            ...item,
            status: 'cancelled',
            errorMessage: action.errorMessage ?? 'Cancelled by user before dispatch.',
          };
        }
      }
      break;
    }
  }

  return {
    plan: {
      ...state.plan,
      packets: nextPackets,
    },
    evaluationsByPacket: nextEvals,
    omittedGroupKeysByPacket: nextOmitted,
    mergedEvaluation: rebuildMergedEvaluation(nextEvals),
  };
}

/**
 * Computes strictly mutually exclusive group-level coverage totals:
 * pendingGroups + runningGroups + reviewedGroups + failedGroups + unknownGroups + cancelledGroups + excludedOrOmittedGroups === totalEligibleGroups
 */
export function summarizeAiReviewLedger(
  state: AiReviewLedgerState,
): AiReviewLedgerSummary {
  let pendingGroups = 0;
  let runningGroups = 0;
  let reviewedGroups = 0;
  let failedGroups = 0;
  let unknownGroups = 0;
  let cancelledGroups = 0;
  let excludedOrOmittedGroups = 0;
  let accountedPacketGroups = 0;

  for (let idx = 0; idx < state.plan.packets.length; idx += 1) {
    const item = state.plan.packets[idx]!;
    accountedPacketGroups += item.groupCount;
    if (item.status === 'pending') {
      pendingGroups += item.groupCount;
    } else if (item.status === 'running') {
      runningGroups += item.groupCount;
    } else if (item.status === 'completed') {
      const omitted = state.omittedGroupKeysByPacket.get(idx)?.length ?? 0;
      const boundedOmitted = Math.min(item.groupCount, omitted);
      reviewedGroups += item.groupCount - boundedOmitted;
      excludedOrOmittedGroups += boundedOmitted;
    } else if (item.status === 'failed') {
      failedGroups += item.groupCount;
    } else if (item.status === 'unknown') {
      unknownGroups += item.groupCount;
    } else if (item.status === 'cancelled') {
      cancelledGroups += item.groupCount;
    }
  }

  const unallocated = Math.max(0, state.plan.totalEligibleGroups - accountedPacketGroups);
  excludedOrOmittedGroups += unallocated;

  const isComplete =
    state.plan.totalEligibleGroups > 0 &&
    reviewedGroups === state.plan.totalEligibleGroups &&
    pendingGroups === 0 &&
    runningGroups === 0 &&
    failedGroups === 0 &&
    unknownGroups === 0 &&
    cancelledGroups === 0;

  const isPartial =
    reviewedGroups > 0 && !isComplete;

  return {
    totalEligibleGroups: state.plan.totalEligibleGroups,
    pendingGroups,
    runningGroups,
    reviewedGroups,
    failedGroups,
    unknownGroups,
    cancelledGroups,
    excludedOrOmittedGroups,
    isComplete,
    isPartial,
  };
}

export type AiReviewExecutionMode =
  | 'start-or-resume'
  | 'retry-failed'
  | 'retry-unknown-consented'
  | 'continue-remaining';

export function selectTargetPacketIndexes(
  plan: DiscoverAiMultiPacketPlan,
  mode: AiReviewExecutionMode,
): number[] {
  const allowed: ReadonlySet<DiscoverAiPacketExecutionStatus> =
    mode === 'retry-failed'
      ? new Set(['failed'])
      : mode === 'retry-unknown-consented'
        ? new Set(['unknown'])
        : mode === 'continue-remaining'
          ? new Set(['pending', 'cancelled'])
          : new Set(['pending', 'failed', 'cancelled']); // never retransmits 'completed' or 'unknown' without explicit 'retry-unknown-consented'

  const indexes: number[] = [];
  for (let i = 0; i < plan.packets.length; i += 1) {
    if (allowed.has(plan.packets[i]!.status)) {
      indexes.push(i);
    }
  }
  return indexes;
}

// Headers alone cannot establish whether a dispatched request consumed quota.
// Keep unreadable and incomplete replies out of the ordinary retry path.
async function readProviderReply(response: Response): Promise<ProviderReviewInvokeResponse | null> {
  let reply: ProviderReviewInvokeResponse | null;
  try {
    reply = await response.json();
  } catch {
    return null;
  }
  if (!reply || typeof reply.ok !== 'boolean') return null;
  if (reply.ok) {
    return response.ok && typeof reply.rawResponseJson === 'string' && reply.rawResponseJson.trim()
      ? reply
      : null;
  }
  if (reply.outcomeClassification === 'rejected-before-dispatch' ||
      reply.outcomeClassification === 'rejected-by-provider' ||
      reply.outcomeClassification === 'uncertain-after-dispatch') return reply;
  // Legacy routes report a structured error without an explicit classification.
  return !response.ok && (typeof reply.errorCode === 'string' || typeof reply.errorMessage === 'string')
    ? reply
    : null;
}

function classifyFailedOrUnknownResponse(params: {
  readonly httpStatus: number;
  readonly data: ProviderReviewInvokeResponse;
}): 'failed' | 'unknown' {
  if (
    params.data.outcomeClassification === 'uncertain-after-dispatch' ||
    (params.data.errorBoundary === 'unknown' &&
      (params.data.errorCode === 'UPSTREAM_TRANSPORT_ERROR' ||
        params.data.errorCode === 'REQUEST_CANCELLED'))
  ) {
    return 'unknown';
  }
  if (
    params.data.outcomeClassification === 'rejected-before-dispatch' ||
    params.data.outcomeClassification === 'rejected-by-provider'
  ) {
    return 'failed';
  }
  if (params.httpStatus === 504) {
    return 'unknown';
  }
  if (
    params.data.errorCode === 'RESPONSE_INCOMPLETE' ||
    params.data.errorCode === 'STREAM_NOT_COMPLETED' ||
    params.data.errorCode === 'REQUEST_INTERRUPTED' ||
    params.data.errorCode === 'UPSTREAM_TIMEOUT'
  ) {
    return 'unknown';
  }
  return 'failed';
}

export interface ExecuteExternalPlanOptions {
  readonly plan: DiscoverAiMultiPacketPlan;
  readonly initialLedger?: AiReviewLedgerState;
  readonly mode: AiReviewExecutionMode;
  readonly endpoint: string;
  readonly getLiveIdentity: () => AiReviewLiveIdentity | null;
  readonly expectedScopeKey?: string;
  readonly expectedSessionEpoch?: number;
  readonly requireCallerToken?: boolean;
  readonly userConsented: boolean;
  /** Required when mode === 'retry-unknown-consented' to guarantee fresh explicit user acknowledgement of uncertain packets */
  readonly explicitUnknownRetryConsented?: boolean;
  readonly authHeaders?: Record<string, string>;
  readonly chatgptConnectionMode?: 'chatgpt-plan' | 'api-key';
  readonly chatgptAccountRef?: string | null;
  readonly chatgptCredentialEpoch?: number | null;
  readonly requestTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly onLedgerUpdate: (
    ledger: AiReviewLedgerState,
    summary: AiReviewLedgerSummary,
  ) => void;
  readonly onStatusMessage?: (message: string) => void;
  readonly onErrorMessage?: (message: string) => void;
  readonly onProviderSuccess?: (providerId: DiscoverAiProviderId) => void;
  readonly customGroundingValidator?: (params: {
    readonly rawJsonText: string;
    readonly expectedPacket: DiscoverAiReviewPacketV1;
    readonly live: AiReviewLiveIdentity;
  }) =>
    | { readonly ok: true; readonly evaluated: EvaluatedDiscoverAiReview }
    | { readonly ok: false; readonly error: string };
}

export interface ExecutionOutcome {
  readonly status: 'completed' | 'partial' | 'cancelled' | 'stale-discarded' | 'blocked';
  readonly paused?: boolean;
  readonly ledger: AiReviewLedgerState;
  readonly summary: AiReviewLedgerSummary;
}

export class DiscoverAiPlanExecutionController {
  private executionToken = 0;
  private activeAbortController: AbortController | null = null;
  private disposed = false;
  private pauseRequested = false;

  getCurrentToken(): number {
    return this.executionToken;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  isPauseRequested(): boolean {
    return this.pauseRequested;
  }

  activate(): void {
    this.disposed = false;
  }

  /**
   * Requests a clean pause after the currently in-flight packet completes,
   * leaving remaining unstarted packets in 'pending' status so they can be
   * resumed via 'continue-remaining' without aborting the in-flight packet.
   */
  pauseAfterCurrentPacket(): void {
    this.pauseRequested = true;
  }

  invalidateAndAbort(): void {
    this.executionToken += 1;
    this.pauseRequested = false;
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.invalidateAndAbort();
  }

  private isExecutionStillValid(
    token: number,
    plan: DiscoverAiMultiPacketPlan,
    getLiveIdentity: () => AiReviewLiveIdentity | null,
    expectedScopeKey?: string,
    expectedSessionEpoch?: number,
  ): { readonly valid: true; readonly identity: AiReviewLiveIdentity } | { readonly valid: false } {
    if (this.disposed || token !== this.executionToken) {
      return { valid: false };
    }
    const live = getLiveIdentity();
    if (!live) return { valid: false };
    if (live.providerReady === false) {
      return { valid: false };
    }
    if (expectedScopeKey !== undefined && live.scopeKey !== expectedScopeKey) {
      return { valid: false };
    }
    if (expectedSessionEpoch !== undefined && live.sessionEpoch !== expectedSessionEpoch) {
      return { valid: false };
    }
    const fresh = isDiscoverAiPacketPlanFresh({
      plan,
      run: live.run,
      snapshot: live.snapshot,
      providerId: live.providerId,
      connectionMode: live.connectionMode,
      modelId: live.modelId,
      refinementInstruction: live.refinementInstruction,
      reviewObjective: live.reviewObjective,
      deepReview: live.deepReview,
      totalEligibleGroups: live.groups.length,
      maxGroupsPerPacket:
        live.maxGroupsPerPacket ?? plan.effectiveMaxGroupsPerPacket,
      expectedOrderedTargetIds: live.orderedTargetIds,
    });
    if (!fresh) return { valid: false };
    if (live.customFreshnessCheck && !live.customFreshnessCheck()) {
      return { valid: false };
    }
    return { valid: true, identity: live };
  }

  async execute(options: ExecuteExternalPlanOptions): Promise<ExecutionOutcome> {
    let ledger = options.initialLedger ?? createInitialAiReviewLedger(options.plan);

    if (!options.userConsented) {
      options.onErrorMessage?.(
        'Explicit per-run consent is required for this exact packet plan before transmission.',
      );
      return {
        status: 'blocked',
        ledger,
        summary: summarizeAiReviewLedger(ledger),
      };
    }

    if (
      options.mode === 'retry-unknown-consented' &&
      !options.explicitUnknownRetryConsented
    ) {
      options.onErrorMessage?.(
        'Retrying uncertain (unknown) packets requires explicit re-consent acknowledging that an interrupted request may have already consumed provider quota.',
      );
      return {
        status: 'blocked',
        ledger,
        summary: summarizeAiReviewLedger(ledger),
      };
    }

    if (
      options.requireCallerToken &&
      !options.authHeaders?.['x-termforge-ai-token']?.trim()
    ) {
      options.onErrorMessage?.(
        'Session server caller access token is required before sending requests to an external provider. Enter it under "Manage AI connections", or use Local Rule Review.',
      );
      return {
        status: 'blocked',
        ledger,
        summary: summarizeAiReviewLedger(ledger),
      };
    }

    // Abort any previous in-flight run and claim next monotonic token
    this.invalidateAndAbort();
    this.pauseRequested = false;
    const myToken = this.executionToken;
    const runAbortController = new AbortController();
    this.activeAbortController = runAbortController;
    const fetchFn = options.fetchImpl ?? fetch;
    const timeoutMs = options.requestTimeoutMs ?? 30_000;

    const targetIndexes = selectTargetPacketIndexes(ledger.plan, options.mode);
    if (targetIndexes.length === 0) {
      const summary = summarizeAiReviewLedger(ledger);
      return {
        status: summary.isComplete ? 'completed' : 'partial',
        ledger,
        summary,
      };
    }

    const publish = (nextLedger: AiReviewLedgerState): boolean => {
      const check = this.isExecutionStillValid(
        myToken,
        options.plan,
        options.getLiveIdentity,
        options.expectedScopeKey,
        options.expectedSessionEpoch,
      );
      if (!check.valid) return false;
      ledger = nextLedger;
      options.onLedgerUpdate(ledger, summarizeAiReviewLedger(ledger));
      return true;
    };

    let pausedByUser = false;

    try {
      for (const packetIdx of targetIndexes) {
        if (this.pauseRequested) {
          pausedByUser = true;
          break;
        }

        if (runAbortController.signal.aborted) {
          const cancelled = reduceAiReviewLedger(ledger, {
            type: 'CANCEL_ALL_PENDING_AND_RUNNING',
            errorMessage: 'Cancelled by user.',
          });
          if (!this.disposed && myToken === this.executionToken) {
            ledger = cancelled;
            options.onLedgerUpdate(ledger, summarizeAiReviewLedger(ledger));
          }
          return {
            status: 'cancelled',
            ledger,
            summary: summarizeAiReviewLedger(ledger),
          };
        }

        const preCheck = this.isExecutionStillValid(
          myToken,
          options.plan,
          options.getLiveIdentity,
          options.expectedScopeKey,
          options.expectedSessionEpoch,
        );
        if (!preCheck.valid) {
          return {
            status: 'stale-discarded',
            ledger,
            summary: summarizeAiReviewLedger(ledger),
          };
        }

        const item = ledger.plan.packets[packetIdx];
        if (!item || item.status === 'completed') continue;

        if (!publish(reduceAiReviewLedger(ledger, { type: 'MARK_RUNNING', packetIndex: packetIdx }))) {
          return {
            status: 'stale-discarded',
            ledger,
            summary: summarizeAiReviewLedger(ledger),
          };
        }

        const discardRunningPacket = (
          message: string,
          cancelRemainingPending = false,
        ): AiReviewLedgerState => {
          let cleaned = ledger;
          if (cleaned.plan.packets[packetIdx]?.status === 'running') {
            cleaned = reduceAiReviewLedger(cleaned, {
              type: 'MARK_UNKNOWN',
              packetIndex: packetIdx,
              errorMessage: message,
            });
          }
          if (cancelRemainingPending) {
            cleaned = reduceAiReviewLedger(cleaned, {
              type: 'CANCEL_ALL_PENDING_AND_RUNNING',
              errorMessage: message,
            });
          }
          if (!this.disposed && myToken === this.executionToken) {
            ledger = cleaned;
            options.onLedgerUpdate(ledger, summarizeAiReviewLedger(ledger));
          }
          return cleaned;
        };

        const packetTimeout = AbortSignal.timeout(timeoutMs);
        const combinedSignal =
          typeof AbortSignal.any === 'function'
            ? AbortSignal.any([runAbortController.signal, packetTimeout])
            : runAbortController.signal;

        let res: Response;
        try {
          res = await fetchFn(options.endpoint, {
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
              packet: item.packet,
              modelId: options.plan.modelId,
              planDigest: options.plan.planDigest,
              expectedPacketDigest: item.packet.packetDigest,
              userConsented: true,
            }),
          });
        } catch (err) {
          // If cancelled while in-flight after dispatch, mark the in-flight packet 'unknown'
          // and any unstarted pending packets 'cancelled' so the in-flight packet is NOT ordinarily retryable.
          if (runAbortController.signal.aborted) {
            const cancelled = reduceAiReviewLedger(ledger, {
              type: 'CANCEL_ALL_PENDING_AND_RUNNING',
              errorMessage:
                'Cancelled while in-flight after dispatch (uncertain provider completion).',
            });
            if (!this.disposed && myToken === this.executionToken) {
              ledger = cancelled;
              options.onLedgerUpdate(ledger, summarizeAiReviewLedger(ledger));
            }
            return {
              status: 'cancelled',
              ledger: cancelled,
              summary: summarizeAiReviewLedger(cancelled),
            };
          }

          const postErrCheck = this.isExecutionStillValid(
            myToken,
            options.plan,
            options.getLiveIdentity,
            options.expectedScopeKey,
            options.expectedSessionEpoch,
          );
          if (!postErrCheck.valid) {
            const cleaned = discardRunningPacket(
              'Discarded in-flight request after live context changed (uncertain provider completion).',
            );
            return {
              status: 'stale-discarded',
              ledger: cleaned,
              summary: summarizeAiReviewLedger(cleaned),
            };
          }

          // Any timeout or network exception after fetchFn dispatch has an uncertain provider outcome -> 'unknown'
          const isTimeout =
            (err instanceof Error &&
              (err.name === 'TimeoutError' || err.name === 'AbortError')) ||
            packetTimeout.aborted;
          const errMsg = isTimeout
            ? `Packet ${packetIdx + 1} timed out after dispatch (uncertain provider completion).`
            : `Packet ${packetIdx + 1} interrupted after dispatch (${
                err instanceof Error ? err.message : 'Network connection error'
              }; uncertain provider completion).`;
          publish(
            reduceAiReviewLedger(ledger, {
              type: 'MARK_UNKNOWN',
              packetIndex: packetIdx,
              errorMessage: errMsg,
            }),
          );
          options.onErrorMessage?.(
            `Packet ${packetIdx + 1} of ${ledger.plan.packets.length} outcome uncertain: ${errMsg}`,
          );
          break;
        }

        // Re-check live identity & executionToken immediately after await fetch
        const postFetchCheck = this.isExecutionStillValid(
          myToken,
          options.plan,
          options.getLiveIdentity,
          options.expectedScopeKey,
          options.expectedSessionEpoch,
        );
        if (!postFetchCheck.valid || runAbortController.signal.aborted) {
          const cleaned = discardRunningPacket(
            runAbortController.signal.aborted
              ? 'Cancelled while in-flight after dispatch (uncertain provider completion).'
              : 'Discarded stale response after live context changed (uncertain provider completion).',
            runAbortController.signal.aborted,
          );
          return {
            status: runAbortController.signal.aborted ? 'cancelled' : 'stale-discarded',
            ledger: cleaned,
            summary: summarizeAiReviewLedger(cleaned),
          };
        }

        const data = await readProviderReply(res);
        const postBodyCheck = this.isExecutionStillValid(
          myToken,
          options.plan,
          options.getLiveIdentity,
          options.expectedScopeKey,
          options.expectedSessionEpoch,
        );
        if (!postBodyCheck.valid || runAbortController.signal.aborted) {
          const cancelled = runAbortController.signal.aborted;
          const cleaned = discardRunningPacket(
            cancelled
              ? 'Cancelled while reading response (uncertain provider completion).'
              : 'Discarded stale response after live context changed.',
            cancelled,
          );
          return {
            status: cancelled ? 'cancelled' : 'stale-discarded',
            ledger: cleaned,
            summary: summarizeAiReviewLedger(cleaned),
          };
        }

        if (!data) {
          const message = `Packet ${packetIdx + 1} outcome uncertain. The response was unreadable or incomplete.`;
          discardRunningPacket(message);
          options.onErrorMessage?.(message);
          break;
        }

        if (!res.ok || !data.ok || !data.rawResponseJson) {
          const diagSuffix = data.stageDiagnostic
            ? ` [stage=${data.stageDiagnostic.stage}, outcome=${data.stageDiagnostic.outcomeClassification}, duration=${Math.max(0, Math.round(data.stageDiagnostic.durationMs))}ms, req=${Math.max(0, Math.round(data.stageDiagnostic.requestByteLength))}B${
                typeof data.stageDiagnostic.responseByteLength === 'number'
                  ? `, res=${Math.max(0, Math.round(data.stageDiagnostic.responseByteLength))}B`
                  : ''
              }${
                typeof data.stageDiagnostic.errorCode === 'string'
                  ? `, code=${data.stageDiagnostic.errorCode}`
                  : ''
              }]`
            : '';
          const errText = `${data.errorMessage || 'Provider request failed.'}${
            data.setupInstructions ? ` (${data.setupInstructions})` : ''
          }${diagSuffix}`;
          const targetStatus = classifyFailedOrUnknownResponse({
            httpStatus: res.status,
            data,
          });
          publish(
            reduceAiReviewLedger(ledger, {
              type: targetStatus === 'unknown' ? 'MARK_UNKNOWN' : 'MARK_FAILED',
              packetIndex: packetIdx,
              errorMessage: errText,
            }),
          );
          options.onErrorMessage?.(
            `Packet ${packetIdx + 1} of ${ledger.plan.packets.length} ${targetStatus === 'unknown' ? 'outcome uncertain' : 'failed'}: ${errText}`,
          );
          break;
        }

        const live = postBodyCheck.identity;
        const grounded = options.customGroundingValidator
          ? options.customGroundingValidator({
              rawJsonText: data.rawResponseJson,
              expectedPacket: item.packet,
              live,
            })
          : validateAndGroundDiscoverAiReviewResponse({
              rawJsonText: data.rawResponseJson,
              expectedPacket: item.packet,
              run: live.run,
              groups: live.groups,
              snapshot: live.snapshot,
            });

        if (!grounded.ok) {
          publish(
            reduceAiReviewLedger(ledger, {
              type: 'MARK_FAILED',
              packetIndex: packetIdx,
              errorMessage: grounded.error,
            }),
          );
          options.onErrorMessage?.(
            `Packet ${packetIdx + 1} response rejected: ${grounded.error}`,
          );
          break;
        }

        // Validate coverage per group: omitted groups are explicitly recorded, never silently reviewed
        const returnedKeys = new Set(
          grounded.evaluated.groundedGroups.map((g) => g.group.key),
        );
        const omittedGroupKeys = item.packet.candidateGroups
          .map((g) => g.groupKey)
          .filter((key) => !returnedKeys.has(key));

        if (
          !publish(
            reduceAiReviewLedger(ledger, {
              type: 'MARK_COMPLETED',
              packetIndex: packetIdx,
              evaluated: grounded.evaluated,
              omittedGroupKeys,
            }),
          )
        ) {
          const cleaned = discardRunningPacket(
            'Discarded stale response after live context changed.',
          );
          return {
            status: 'stale-discarded',
            ledger: cleaned,
            summary: summarizeAiReviewLedger(cleaned),
          };
        }
        options.onProviderSuccess?.(options.plan.providerId);

        if (this.pauseRequested) {
          pausedByUser = true;
          break;
        }
      }

      const finalSummary = summarizeAiReviewLedger(ledger);
      if (finalSummary.isComplete) {
        options.onStatusMessage?.(
          `Completed external review across all ${ledger.plan.packets.length} packet(s) (${finalSummary.reviewedGroups} of ${finalSummary.totalEligibleGroups} candidate groups reviewed).`,
        );
        return { status: 'completed', ledger, summary: finalSummary };
      }

      if (finalSummary.reviewedGroups > 0) {
        options.onStatusMessage?.(
          `Partial review: ${finalSummary.reviewedGroups} of ${finalSummary.totalEligibleGroups} candidate groups reviewed (${finalSummary.failedGroups + finalSummary.unknownGroups} failed, ${finalSummary.pendingGroups} pending, ${finalSummary.cancelledGroups} cancelled, ${finalSummary.excludedOrOmittedGroups} omitted).`,
        );
      }
      return {
        status: 'partial',
        ...(pausedByUser ? { paused: true } : {}),
        ledger,
        summary: finalSummary,
      };
    } finally {
      if (this.activeAbortController === runAbortController) {
        this.activeAbortController = null;
      }
    }
  }
}
