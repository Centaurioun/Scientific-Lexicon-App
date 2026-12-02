import type { ParsedDocument } from '@/domain/document-input';

export interface EditorialProfileIdentity {
  readonly profileId: string;
  readonly workspaceRevision: number;
  readonly policyDigest: string;
}

export type DiscoverWorkspaceLayoutMode = 'research' | 'reading' | 'ai-assistance';

export interface DiscoverSharedSessionState {
  readonly runId: string | null;
  readonly sourceTitle: string;
  readonly layoutMode: DiscoverWorkspaceLayoutMode;
  readonly selectedGroupKey: string | null;
  readonly selectedOccurrenceId: string | null;
  readonly selectedGroupKeys: readonly string[];
  readonly libraryGeneration: string | null;
  readonly libraryRevision: number | null;
  readonly policyIdentity: string;
  readonly epoch: number;
}

export interface SharedDocumentSession {
  readonly documentId: string;
  readonly sessionId: string;
  readonly epoch: number;
  readonly role: 'source' | 'target';
  readonly language: 'en' | 'tr' | 'mixed' | 'undetermined';
  readonly parsedDocument: ParsedDocument;
  readonly libraryGeneration: string | null;
  readonly libraryRevision: number | null;
  readonly policyIdentity: string;
  readonly editorialProfileIdentity: EditorialProfileIdentity | null;
  readonly retentionConsent: boolean;
  readonly runId?: string | null;
  readonly documentRevision?: number;
}

export interface DocumentSessionCapture {
  readonly sessionId: string;
  readonly epoch: number;
  readonly documentId: string;
  readonly libraryGeneration: string | null;
  readonly libraryRevision: number | null;
  readonly policyIdentity: string;
  readonly language: SharedDocumentSession['language'];
  readonly editorialProfileIdentity: EditorialProfileIdentity | null;
  readonly runId?: string | null;
  readonly documentRevision?: number;
}

export function createEmptyDiscoverSharedSessionState(): DiscoverSharedSessionState {
  return Object.freeze({
    runId: null,
    sourceTitle: 'Temporary document',
    layoutMode: 'research',
    selectedGroupKey: null,
    selectedOccurrenceId: null,
    selectedGroupKeys: [],
    libraryGeneration: null,
    libraryRevision: null,
    policyIdentity: 'default',
    epoch: 0,
  });
}

export function isDiscoverSessionCompatibleWithLibrary(
  discoverState: DiscoverSharedSessionState,
  libraryGeneration: string | null,
  libraryRevision: number | null,
): boolean {
  if (!discoverState.runId) return true;
  return (
    discoverState.libraryGeneration === libraryGeneration &&
    discoverState.libraryRevision === libraryRevision
  );
}

export function captureDocumentSession(
  session: SharedDocumentSession | null,
): DocumentSessionCapture | null {
  if (!session) return null;
  return {
    sessionId: session.sessionId,
    epoch: session.epoch,
    documentId: session.documentId,
    libraryGeneration: session.libraryGeneration,
    libraryRevision: session.libraryRevision,
    policyIdentity: session.policyIdentity,
    language: session.language,
    editorialProfileIdentity: session.editorialProfileIdentity,
    ...(session.runId !== undefined ? { runId: session.runId } : {}),
    ...(session.documentRevision !== undefined
      ? { documentRevision: session.documentRevision }
      : {}),
  };
}

export function isDocumentSessionCurrent(
  session: SharedDocumentSession | null,
  capture: DocumentSessionCapture,
): boolean {
  return Boolean(
    session &&
      session.sessionId === capture.sessionId &&
      session.epoch === capture.epoch &&
      session.documentId === capture.documentId &&
      session.libraryGeneration === capture.libraryGeneration &&
      session.libraryRevision === capture.libraryRevision &&
      session.policyIdentity === capture.policyIdentity &&
      session.language === capture.language &&
      session.editorialProfileIdentity?.profileId === capture.editorialProfileIdentity?.profileId &&
      session.editorialProfileIdentity?.workspaceRevision === capture.editorialProfileIdentity?.workspaceRevision &&
      session.editorialProfileIdentity?.policyDigest === capture.editorialProfileIdentity?.policyDigest &&
      (capture.runId === undefined || session.runId === capture.runId) &&
      (capture.documentRevision === undefined || session.documentRevision === capture.documentRevision),
  );
}
