import { LOCAL_MODEL_NO_STORE_HEADERS } from './loopback-guard';
import {
  isActiveManagedInstallStatus,
  type ManagedDiskInstallState,
  type ManagedLocalDiskInstaller,
} from './managed-local-installer';

const textEncoder = new TextEncoder();

export function formatManagedProgressSseEvent(
  state: ManagedDiskInstallState,
): Uint8Array {
  return textEncoder.encode(`event: progress\ndata: ${JSON.stringify(state)}\n\n`);
}

export const MANAGED_PROGRESS_SSE_HEADERS: Record<string, string> = {
  ...LOCAL_MODEL_NO_STORE_HEADERS,
  'content-type': 'text/event-stream; charset=utf-8',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
};

export const DEFAULT_MAX_PROGRESS_QUEUE_SIZE = 16 as const;
export const DEFAULT_MAX_CONCURRENT_PROGRESS_STREAMS = 16 as const;

export interface ManagedProgressStreamOptions {
  readonly maxQueueSize?: number;
  readonly maxConcurrentStreams?: number;
}

/**
 * Streams live in-memory ManagedDiskInstallState updates over Server-Sent Events
 * without performing any filesystem inspection. Uses a bounded pending queue with
 * backpressure coalescing so slow clients cannot grow memory unboundedly or stall
 * other clients, always delivers the latest/terminal state, closes cleanly on
 * terminal states or client abort, and always detaches its installer listener.
 */
export function createManagedProgressStreamResponse(
  installer: ManagedLocalDiskInstaller,
  signal?: AbortSignal,
  options?: ManagedProgressStreamOptions,
): Response {
  const maxQueueSize = Math.max(
    1,
    Math.floor(options?.maxQueueSize ?? DEFAULT_MAX_PROGRESS_QUEUE_SIZE),
  );
  const maxConcurrentStreams = Math.max(
    1,
    Math.floor(
      options?.maxConcurrentStreams ?? DEFAULT_MAX_CONCURRENT_PROGRESS_STREAMS,
    ),
  );

  if (
    !signal?.aborted &&
    isActiveManagedInstallStatus(installer.getState().status) &&
    installer.getListenerCount() >= maxConcurrentStreams
  ) {
    return new Response(
      JSON.stringify({
        ok: false,
        loopbackHostEnabled: true,
        errorCode: 'TOO_MANY_PROGRESS_STREAMS',
        errorMessage: 'Too many concurrent local model progress streams.',
      }),
      {
        status: 429,
        headers: {
          ...LOCAL_MODEL_NO_STORE_HEADERS,
          'content-type': 'application/json; charset=utf-8',
        },
      },
    );
  }

  let cleanup = (): void => {};
  let flushPending = (
    _controller: ReadableStreamDefaultController<Uint8Array>,
  ): void => {};

  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        let closed = false;
        let terminalQueued = false;
        let unsubscribe: (() => void) | null = null;
        const pendingQueue: ManagedDiskInstallState[] = [];

        const detachInstallerListener = () => {
          if (unsubscribe) {
            unsubscribe();
            unsubscribe = null;
          }
        };

        const onAbort = () => {
          cleanup();
        };

        cleanup = () => {
          if (closed) return;
          closed = true;
          pendingQueue.length = 0;
          detachInstallerListener();
          signal?.removeEventListener('abort', onAbort);
          try {
            controller.close();
          } catch {
            // Stream may already be closed or errored by client disconnect.
          }
        };

        flushPending = (ctrl) => {
          while (
            !closed &&
            pendingQueue.length > 0 &&
            (ctrl.desiredSize === null || ctrl.desiredSize > 0)
          ) {
            const next = pendingQueue.shift()!;
            try {
              ctrl.enqueue(formatManagedProgressSseEvent(next));
            } catch {
              cleanup();
              return;
            }
            if (!isActiveManagedInstallStatus(next.status)) {
              cleanup();
              return;
            }
          }
        };

        const pushState = (nextState: ManagedDiskInstallState) => {
          if (closed || terminalQueued) return;

          const isTerminal = !isActiveManagedInstallStatus(nextState.status);
          if (isTerminal) {
            terminalQueued = true;
            detachInstallerListener();
          }

          if (
            pendingQueue.length === 0 &&
            (controller.desiredSize === null || controller.desiredSize > 0)
          ) {
            try {
              controller.enqueue(formatManagedProgressSseEvent(nextState));
            } catch {
              cleanup();
              return;
            }
            if (isTerminal) {
              cleanup();
            }
            return;
          }

          // Consumer is backpressured: bound queued snapshots by dropping oldest
          // intermediate active states while always preserving the latest/terminal state.
          while (pendingQueue.length >= maxQueueSize) {
            pendingQueue.shift();
          }
          pendingQueue.push(nextState);
        };

        if (signal?.aborted) {
          cleanup();
          return;
        }

        signal?.addEventListener('abort', onAbort, { once: true });

        const initialState = installer.getState();
        pushState(initialState);
        if (closed || terminalQueued) {
          return;
        }

        unsubscribe = installer.subscribe((nextState) => {
          pushState(nextState);
        });

        // Re-check in case state transitioned or signal aborted between getState() and subscribe().
        if (signal?.aborted) {
          cleanup();
          return;
        }
        const latestState = installer.getState();
        if (latestState !== initialState) {
          pushState(latestState);
        }
      },
      pull(controller) {
        flushPending(controller);
      },
      cancel() {
        cleanup();
      },
    },
    new CountQueuingStrategy({ highWaterMark: 1 }),
  );

  return new Response(stream, {
    status: 200,
    headers: MANAGED_PROGRESS_SSE_HEADERS,
  });
}
