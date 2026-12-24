'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import { listLibrary } from '@/application/library';
import type { LibraryRepository } from '@/domain/repository';
import type { LibrarySnapshot } from '@/domain/schema';
import { shouldApplySnapshotLoad } from '@/features/extraction/concurrency-controller';

export interface CanonicalRevisionMeta {
  readonly libraryRevision: number;
  readonly libraryGeneration: string;
}

export interface CanonicalSnapshotSyncSource extends Pick<LibraryRepository, 'snapshot'> {
  subscribeRevision(listener: (revision: number, generation: string) => void): () => void;
  readRevisionMeta?(): Promise<CanonicalRevisionMeta | null>;
}

export type CanonicalSnapshotSyncTrigger =
  | 'initial'
  | 'revision-event'
  | 'visibility-focus'
  | 'manual';

export interface CanonicalSnapshotLoadEvent {
  readonly snapshot: LibrarySnapshot;
  readonly trigger: CanonicalSnapshotSyncTrigger;
  readonly previousRevision: number | null;
  readonly previousGeneration: string | null;
  readonly changed: boolean;
}

export type CanonicalSnapshotSyncStatus =
  | 'idle'
  | 'loading'
  | 'synced'
  | 'stale-unavailable'
  | 'unavailable';

export interface CanonicalSnapshotSyncState {
  readonly snapshot: LibrarySnapshot | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly status: CanonicalSnapshotSyncStatus;
  readonly stale: boolean;
  readonly loadedRevision: number | null;
  readonly loadedGeneration: string | null;
}

export interface VisibilityFocusTargets {
  readonly document?: {
    readonly visibilityState?: string;
    addEventListener(type: 'visibilitychange', listener: () => void): void;
    removeEventListener(type: 'visibilitychange', listener: () => void): void;
  } | null;
  readonly window?: {
    addEventListener(type: 'focus', listener: () => void): void;
    removeEventListener(type: 'focus', listener: () => void): void;
  } | null;
}

export interface CanonicalSnapshotSyncControllerOptions {
  readonly source: CanonicalSnapshotSyncSource;
  readonly defaultErrorMessage?: string;
  readonly onSnapshot?: (event: CanonicalSnapshotLoadEvent) => void;
}

/**
 * Shared read-only canonical snapshot synchronization controller for analysis workspaces
 * (WritingQaWorkspace, TurkishWorkspace, PhrasebankWorkspace).
 *
 * Guarantees:
 * - Zero canonical writes (reads only via `listLibrary` and optional `readRevisionMeta`).
 * - Guards every async snapshot load with `shouldApplySnapshotLoad` and a lifecycle epoch
 *   to prevent out-of-order, post-stop, or cross-restart races.
 * - Subscribes to same-instance `repo.subscribeRevision` and checks for cross-tab IndexedDB
 *   updates on `visibilitychange` (`visible`) and `focus`.
 * - Coalesces focus/visibility triggers arriving during an in-flight load or metadata probe
 *   into a follow-up check so cross-tab updates are never silently dropped.
 * - Surfaces explicit `stale` / `status` (`stale-unavailable` | `unavailable`) and `error`
 *   when metadata is null after load or throws, rather than presenting stale storage as current.
 */
export class CanonicalSnapshotSyncController {
  private readonly source: CanonicalSnapshotSyncSource;
  private readonly defaultErrorMessage: string;
  private onSnapshotCallback: ((event: CanonicalSnapshotLoadEvent) => void) | undefined;

  private state: CanonicalSnapshotSyncState = {
    snapshot: null,
    loading: false,
    error: null,
    status: 'idle',
    stale: false,
    loadedRevision: null,
    loadedGeneration: null,
  };

  private listeners = new Set<() => void>();
  private mounted = false;
  private lifecycleEpoch = 0;
  private loadSeq = 0;
  private checkingExternal = false;
  private pendingExternalCheck = false;
  private activeExternalCheckPromise: Promise<LibrarySnapshot | null> | null = null;
  private unsubRevision: (() => void) | null = null;
  private cleanupEvents: (() => void) | null = null;

  constructor(options: CanonicalSnapshotSyncControllerOptions) {
    this.source = options.source;
    this.defaultErrorMessage =
      options.defaultErrorMessage ?? 'Unable to read local canonical library.';
    this.onSnapshotCallback = options.onSnapshot;
  }

  setOnSnapshot(callback: ((event: CanonicalSnapshotLoadEvent) => void) | undefined): void {
    this.onSnapshotCallback = callback;
  }

  getState(): CanonicalSnapshotSyncState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private setState(patch: Partial<CanonicalSnapshotSyncState>): void {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  private isDifferentRevision(revision: number, generation: string): boolean {
    return (
      this.state.loadedRevision !== revision ||
      this.state.loadedGeneration !== generation
    );
  }

  private isCurrentLifecycle(capturedEpoch: number): boolean {
    return this.mounted && capturedEpoch === this.lifecycleEpoch;
  }

  start(targets?: VisibilityFocusTargets): void {
    if (this.mounted) return;
    this.mounted = true;
    this.lifecycleEpoch += 1;
    this.checkingExternal = false;
    this.pendingExternalCheck = false;
    this.activeExternalCheckPromise = null;

    void this.loadSnapshot('initial');

    this.unsubRevision = this.source.subscribeRevision((revision, generation) => {
      if (!this.mounted) return;
      if (this.isDifferentRevision(revision, generation)) {
        void this.loadSnapshot('revision-event');
      }
    });

    const doc = targets !== undefined ? targets.document : typeof document !== 'undefined' ? document : null;
    const win = targets !== undefined ? targets.window : typeof window !== 'undefined' ? window : null;

    const handleVisibilityChange = () => {
      if (!this.mounted) return;
      if (doc && doc.visibilityState && doc.visibilityState !== 'visible') return;
      void this.checkForExternalRevision();
    };

    const handleFocus = () => {
      if (!this.mounted) return;
      void this.checkForExternalRevision();
    };

    doc?.addEventListener('visibilitychange', handleVisibilityChange);
    win?.addEventListener('focus', handleFocus);

    this.cleanupEvents = () => {
      doc?.removeEventListener('visibilitychange', handleVisibilityChange);
      win?.removeEventListener('focus', handleFocus);
    };
  }

  stop(): void {
    this.mounted = false;
    this.lifecycleEpoch += 1;
    this.checkingExternal = false;
    this.pendingExternalCheck = false;
    this.activeExternalCheckPromise = null;
    this.unsubRevision?.();
    this.unsubRevision = null;
    this.cleanupEvents?.();
    this.cleanupEvents = null;
  }

  async refresh(): Promise<LibrarySnapshot | null> {
    if (!this.mounted) return null;
    return this.loadSnapshot('manual');
  }

  async checkForExternalRevision(): Promise<LibrarySnapshot | null> {
    if (!this.mounted) {
      return null;
    }

    if (this.checkingExternal) {
      this.pendingExternalCheck = true;
      return this.activeExternalCheckPromise ?? this.state.snapshot;
    }

    if (this.state.loading) {
      this.pendingExternalCheck = true;
      return this.state.snapshot;
    }

    const capturedEpoch = this.lifecycleEpoch;
    this.checkingExternal = true;

    const run = (async (): Promise<LibrarySnapshot | null> => {
      let lastResult: LibrarySnapshot | null = this.state.snapshot;
      try {
        do {
          this.pendingExternalCheck = false;
          if (!this.isCurrentLifecycle(capturedEpoch)) {
            return null;
          }

          if (this.source.readRevisionMeta) {
            let meta: CanonicalRevisionMeta | null = null;
            try {
              meta = await this.source.readRevisionMeta();
            } catch (err) {
              if (!this.isCurrentLifecycle(capturedEpoch)) return null;
              const message = err instanceof Error ? err.message : this.defaultErrorMessage;
              this.setState({
                error: message,
                stale: true,
                status: this.state.snapshot !== null ? 'stale-unavailable' : 'unavailable',
              });
              lastResult = this.state.snapshot;
              continue;
            }

            if (!this.isCurrentLifecycle(capturedEpoch)) return null;

            if (meta === null) {
              if (this.state.loadedRevision !== null) {
                this.setState({
                  error: this.defaultErrorMessage,
                  stale: true,
                  status: 'stale-unavailable',
                });
                lastResult = this.state.snapshot;
                continue;
              }
              lastResult = await this.loadSnapshot('visibility-focus');
              continue;
            }

            if (
              this.state.loadedRevision !== null &&
              meta.libraryRevision === this.state.loadedRevision &&
              meta.libraryGeneration === this.state.loadedGeneration
            ) {
              if (this.state.stale || this.state.error !== null || this.state.status !== 'synced') {
                this.setState({
                  error: null,
                  stale: false,
                  status: 'synced',
                });
              }
              lastResult = this.state.snapshot;
              continue;
            }
          }

          lastResult = await this.loadSnapshot('visibility-focus');
        } while (
          this.isCurrentLifecycle(capturedEpoch) &&
          this.pendingExternalCheck &&
          !this.state.loading
        );

        return lastResult;
      } finally {
        if (capturedEpoch === this.lifecycleEpoch) {
          this.checkingExternal = false;
          this.activeExternalCheckPromise = null;
        }
      }
    })();

    this.activeExternalCheckPromise = run;
    return run;
  }

  private async loadSnapshot(
    trigger: CanonicalSnapshotSyncTrigger,
  ): Promise<LibrarySnapshot | null> {
    const capturedEpoch = this.lifecycleEpoch;
    const capturedLoadSeq = ++this.loadSeq;
    if (this.isCurrentLifecycle(capturedEpoch)) {
      this.setState({ loading: true, error: null, status: 'loading' });
    }

    try {
      const loaded = await listLibrary({
        snapshot: () => this.source.snapshot(),
      } as LibraryRepository);
      if (
        !this.isCurrentLifecycle(capturedEpoch) ||
        !shouldApplySnapshotLoad({
          mounted: this.mounted,
          capturedLoadSeq,
          currentLoadSeq: this.loadSeq,
        })
      ) {
        return null;
      }

      const previousRevision = this.state.loadedRevision;
      const previousGeneration = this.state.loadedGeneration;
      const changed =
        previousRevision !== null &&
        (previousRevision !== loaded.libraryRevision ||
          previousGeneration !== loaded.libraryGeneration);

      this.setState({
        snapshot: loaded,
        loading: false,
        error: null,
        status: 'synced',
        stale: false,
        loadedRevision: loaded.libraryRevision,
        loadedGeneration: loaded.libraryGeneration,
      });

      this.onSnapshotCallback?.({
        snapshot: loaded,
        trigger,
        previousRevision,
        previousGeneration,
        changed,
      });

      if (
        this.isCurrentLifecycle(capturedEpoch) &&
        this.pendingExternalCheck &&
        !this.checkingExternal
      ) {
        this.pendingExternalCheck = false;
        void this.checkForExternalRevision();
      }

      return loaded;
    } catch (err) {
      if (
        !this.isCurrentLifecycle(capturedEpoch) ||
        !shouldApplySnapshotLoad({
          mounted: this.mounted,
          capturedLoadSeq,
          currentLoadSeq: this.loadSeq,
        })
      ) {
        return null;
      }
      this.setState({
        loading: false,
        error: err instanceof Error ? err.message : this.defaultErrorMessage,
        stale: true,
        status: this.state.snapshot !== null ? 'stale-unavailable' : 'unavailable',
      });

      if (
        this.isCurrentLifecycle(capturedEpoch) &&
        this.pendingExternalCheck &&
        !this.checkingExternal
      ) {
        this.pendingExternalCheck = false;
        void this.checkForExternalRevision();
      }

      return null;
    }
  }
}

export interface UseCanonicalSnapshotSyncOptions {
  readonly defaultErrorMessage?: string;
  readonly onSnapshot?: (event: CanonicalSnapshotLoadEvent) => void;
}

export interface UseCanonicalSnapshotSyncResult {
  readonly snapshot: LibrarySnapshot | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly status: CanonicalSnapshotSyncStatus;
  readonly stale: boolean;
  readonly refresh: () => Promise<LibrarySnapshot | null>;
}

export function useCanonicalSnapshotSync(
  options: UseCanonicalSnapshotSyncOptions = {},
): UseCanonicalSnapshotSyncResult {
  const controllerRef = useRef<CanonicalSnapshotSyncController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new CanonicalSnapshotSyncController({
      source: getBrowserLibraryRepository(),
      defaultErrorMessage: options.defaultErrorMessage,
      onSnapshot: options.onSnapshot,
    });
  }

  controllerRef.current.setOnSnapshot(options.onSnapshot);

  const [state, setState] = useState<CanonicalSnapshotSyncState>(() =>
    controllerRef.current!.getState(),
  );

  useEffect(() => {
    const controller = controllerRef.current!;
    const unsubscribe = controller.subscribe(() => {
      setState(controller.getState());
    });
    controller.start();
    return () => {
      unsubscribe();
      controller.stop();
    };
  }, []);

  const refresh = useCallback(() => controllerRef.current!.refresh(), []);

  return {
    snapshot: state.snapshot,
    loading: state.loading,
    error: state.error,
    status: state.status,
    stale: state.stale,
    refresh,
  };
}
