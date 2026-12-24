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

export interface CanonicalSnapshotSyncState {
  readonly snapshot: LibrarySnapshot | null;
  readonly loading: boolean;
  readonly error: string | null;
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
 * - Guards every async snapshot load with `shouldApplySnapshotLoad` to prevent out-of-order
 *   or post-unmount state updates.
 * - Subscribes to same-instance `repo.subscribeRevision` and checks for cross-tab IndexedDB
 *   updates on `visibilitychange` (`visible`) and `focus`.
 */
export class CanonicalSnapshotSyncController {
  private readonly source: CanonicalSnapshotSyncSource;
  private readonly defaultErrorMessage: string;
  private onSnapshotCallback: ((event: CanonicalSnapshotLoadEvent) => void) | undefined;

  private state: CanonicalSnapshotSyncState = {
    snapshot: null,
    loading: false,
    error: null,
    loadedRevision: null,
    loadedGeneration: null,
  };

  private listeners = new Set<() => void>();
  private mounted = false;
  private loadSeq = 0;
  private checkingExternal = false;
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

  start(targets?: VisibilityFocusTargets): void {
    if (this.mounted) return;
    this.mounted = true;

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
    if (!this.mounted || this.checkingExternal || this.state.loading) {
      return this.state.snapshot;
    }

    this.checkingExternal = true;
    try {
      if (this.source.readRevisionMeta) {
        let meta: CanonicalRevisionMeta | null = null;
        try {
          meta = await this.source.readRevisionMeta();
        } catch {
          return this.state.snapshot;
        }
        if (!this.mounted) return null;
        if (
          meta !== null &&
          this.state.loadedRevision !== null &&
          meta.libraryRevision === this.state.loadedRevision &&
          meta.libraryGeneration === this.state.loadedGeneration
        ) {
          return this.state.snapshot;
        }
        if (meta === null && this.state.loadedRevision !== null) {
          return this.state.snapshot;
        }
      }
      return await this.loadSnapshot('visibility-focus');
    } finally {
      this.checkingExternal = false;
    }
  }

  private async loadSnapshot(
    trigger: CanonicalSnapshotSyncTrigger,
  ): Promise<LibrarySnapshot | null> {
    const capturedLoadSeq = ++this.loadSeq;
    if (this.mounted) {
      this.setState({ loading: true, error: null });
    }

    try {
      const loaded = await listLibrary({
        snapshot: () => this.source.snapshot(),
      } as LibraryRepository);
      if (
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

      return loaded;
    } catch (err) {
      if (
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
      });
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
    refresh,
  };
}
