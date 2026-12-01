export interface LibrarySnapshotGuardInput {
  readonly mounted: boolean;
  readonly capturedSeq: number;
  readonly currentSeq: number;
}

export function shouldApplyLibrarySnapshot(input: LibrarySnapshotGuardInput): boolean {
  return input.mounted && input.capturedSeq === input.currentSeq;
}

export interface LibraryProposalGuardInput {
  readonly mounted: boolean;
  readonly applying: boolean;
  readonly capturedSeq: number;
  readonly currentSeq: number;
  readonly capturedRevision: number | null;
  readonly currentRevision: number | null;
}

export function shouldApplyLibraryProposal(input: LibraryProposalGuardInput): boolean {
  return (
    input.mounted &&
    !input.applying &&
    input.capturedSeq === input.currentSeq &&
    input.capturedRevision !== null &&
    input.capturedRevision === input.currentRevision
  );
}

/**
 * Synchronous in-flight apply lock preventing double-submit races on Approve & Save
 * before React re-renders the disabled state, while tagging self-initiated revision updates.
 */
export class LibraryMutationGuard {
  private applying = false;

  isApplying(): boolean {
    return this.applying;
  }

  tryAcquireApply(): boolean {
    if (this.applying) return false;
    this.applying = true;
    return true;
  }

  releaseApply(): void {
    this.applying = false;
  }
}
