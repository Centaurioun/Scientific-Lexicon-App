import { listLibrary } from '@/application/library';
import type { LibraryRepository } from '@/domain/repository';
import type { LibrarySnapshot } from '@/domain/schema';

export interface ReadOnlyLibraryRefresherOptions {
  readonly getRepository: () => LibraryRepository;
  readonly onSnapshot: (snapshot: LibrarySnapshot) => void;
  readonly onError?: (error: unknown) => void;
  readonly onLoadingChange?: (loading: boolean) => void;
}

/**
 * Coordinates read-only canonical library snapshot loads (`listLibrary(repo)`)
 * for session-only workspaces. Guards against out-of-order overlapping refreshes
 * and post-unmount state updates without ever writing to the repository.
 */
export class ReadOnlyLibraryRefresher {
  private readonly options: ReadOnlyLibraryRefresherOptions;
  private requestId = 0;
  private disposed = false;

  constructor(options: ReadOnlyLibraryRefresherOptions) {
    this.options = options;
  }

  async refresh(): Promise<LibrarySnapshot | null> {
    if (this.disposed) return null;
    const token = ++this.requestId;
    this.options.onLoadingChange?.(true);

    try {
      const snapshot = await listLibrary(this.options.getRepository());
      if (this.disposed || token !== this.requestId) {
        return null;
      }
      this.options.onSnapshot(snapshot);
      return snapshot;
    } catch (err) {
      if (!this.disposed && token === this.requestId) {
        this.options.onError?.(err);
      }
      return null;
    } finally {
      if (!this.disposed && token === this.requestId) {
        this.options.onLoadingChange?.(false);
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    this.requestId += 1;
  }
}
