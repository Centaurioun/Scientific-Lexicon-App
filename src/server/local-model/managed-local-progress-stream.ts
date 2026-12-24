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

/**
 * Streams live in-memory ManagedDiskInstallState updates over Server-Sent Events
 * without performing any filesystem inspection. Closes cleanly on terminal states
 * or client abort and always detaches its installer listener.
 */
export function createManagedProgressStreamResponse(
  installer: ManagedLocalDiskInstaller,
  signal?: AbortSignal,
): Response {
  let cleanup = (): void => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe: (() => void) | null = null;

      cleanup = () => {
        if (closed) return;
        closed = true;
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        signal?.removeEventListener('abort', onAbort);
        try {
          controller.close();
        } catch {
          // Stream may already be closed or errored by client disconnect.
        }
      };

      const onAbort = () => {
        cleanup();
      };

      const pushState = (nextState: ManagedDiskInstallState) => {
        if (closed) return;
        try {
          controller.enqueue(formatManagedProgressSseEvent(nextState));
        } catch {
          cleanup();
          return;
        }
        if (!isActiveManagedInstallStatus(nextState.status)) {
          cleanup();
        }
      };

      if (signal?.aborted) {
        cleanup();
        return;
      }

      signal?.addEventListener('abort', onAbort, { once: true });

      const initialState = installer.getState();
      pushState(initialState);
      if (closed) {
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
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: MANAGED_PROGRESS_SSE_HEADERS,
  });
}
