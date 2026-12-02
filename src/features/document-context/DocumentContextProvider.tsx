'use client';

import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LibrarySnapshot } from '@/domain/schema';
import type { ParsedDocument } from '@/domain/document-input';
import {
  createEmptyDiscoverSharedSessionState,
  type DiscoverSharedSessionState,
  type DiscoverWorkspaceLayoutMode,
  type EditorialProfileIdentity,
  type SharedDocumentSession,
} from '@/application/document-session-context';

interface DocumentContextValue {
  readonly source: SharedDocumentSession | null;
  readonly target: SharedDocumentSession | null;
  readonly discoverSession: DiscoverSharedSessionState;
  share(
    document: ParsedDocument,
    role: 'source' | 'target',
    library: LibrarySnapshot | null,
    policyIdentity: string,
    language: 'en' | 'tr' | 'mixed' | 'undetermined',
    runId?: string | null,
  ): void;
  bindEditorialProfile(identity: EditorialProfileIdentity | null): void;
  updateDiscoverLayoutAndSelection(patch: {
    readonly layoutMode?: DiscoverWorkspaceLayoutMode;
    readonly selectedGroupKey?: string | null;
    readonly selectedOccurrenceId?: string | null;
    readonly selectedGroupKeys?: readonly string[];
    readonly sourceTitle?: string;
  }): void;
  bindDiscoverRun(params: {
    readonly runId: string | null;
    readonly sourceTitle?: string;
    readonly libraryGeneration: string | null;
    readonly libraryRevision: number | null;
    readonly policyIdentity: string;
    readonly selectedGroupKey?: string | null;
    readonly selectedOccurrenceId?: string | null;
  }): void;
  clear(role?: 'source' | 'target'): void;
}

const DocumentContext = createContext<DocumentContextValue | null>(null);

export function DocumentContextProvider({ children }: { children: ReactNode }) {
  const [documents, setDocuments] = useState<{
    source: SharedDocumentSession | null;
    target: SharedDocumentSession | null;
  }>({ source: null, target: null });
  const [discoverSession, setDiscoverSession] = useState<DiscoverSharedSessionState>(() =>
    createEmptyDiscoverSharedSessionState(),
  );
  const epochRef = useRef(0);
  const docRevRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  if (!sessionIdRef.current) sessionIdRef.current = crypto.randomUUID();

  const value = useMemo<DocumentContextValue>(
    () => ({
      ...documents,
      discoverSession,
      share(document, role, library, policyIdentity, language, runId = null) {
        const epoch = ++epochRef.current;
        const documentRevision = ++docRevRef.current;
        const session: SharedDocumentSession = Object.freeze({
          documentId: crypto.randomUUID(),
          sessionId: sessionIdRef.current!,
          epoch,
          role,
          language,
          parsedDocument: document,
          libraryGeneration: library?.libraryGeneration ?? null,
          libraryRevision: library?.libraryRevision ?? null,
          policyIdentity,
          editorialProfileIdentity: null,
          retentionConsent: false,
          runId,
          documentRevision,
        });
        setDocuments((current) => ({ ...current, [role]: session }));
      },
      bindEditorialProfile(identity) {
        setDocuments((current) => {
          const source = current.source;
          if (!source) return current;
          const prior = source.editorialProfileIdentity;
          if (
            prior?.profileId === identity?.profileId &&
            prior?.workspaceRevision === identity?.workspaceRevision &&
            prior?.policyDigest === identity?.policyDigest
          ) {
            return current;
          }
          return {
            ...current,
            source: Object.freeze({
              ...source,
              epoch: ++epochRef.current,
              editorialProfileIdentity: identity,
            }),
          };
        });
      },
      updateDiscoverLayoutAndSelection(patch) {
        // Layout/filter/paging/selection changes do NOT increment epoch or invalidate run
        setDiscoverSession((current) =>
          Object.freeze({
            ...current,
            ...(patch.layoutMode !== undefined ? { layoutMode: patch.layoutMode } : {}),
            ...(patch.selectedGroupKey !== undefined
              ? { selectedGroupKey: patch.selectedGroupKey }
              : {}),
            ...(patch.selectedOccurrenceId !== undefined
              ? { selectedOccurrenceId: patch.selectedOccurrenceId }
              : {}),
            ...(patch.selectedGroupKeys !== undefined
              ? { selectedGroupKeys: [...patch.selectedGroupKeys] }
              : {}),
            ...(patch.sourceTitle !== undefined ? { sourceTitle: patch.sourceTitle } : {}),
          }),
        );
      },
      bindDiscoverRun(params) {
        const epoch = ++epochRef.current;
        setDiscoverSession((current) =>
          Object.freeze({
            ...current,
            runId: params.runId,
            sourceTitle: params.sourceTitle ?? current.sourceTitle,
            libraryGeneration: params.libraryGeneration,
            libraryRevision: params.libraryRevision,
            policyIdentity: params.policyIdentity,
            selectedGroupKey:
              params.selectedGroupKey !== undefined ? params.selectedGroupKey : null,
            selectedOccurrenceId:
              params.selectedOccurrenceId !== undefined ? params.selectedOccurrenceId : null,
            selectedGroupKeys: params.runId === current.runId ? current.selectedGroupKeys : [],
            epoch,
          }),
        );
      },
      clear(role) {
        ++epochRef.current;
        setDocuments((current) =>
          role ? { ...current, [role]: null } : { source: null, target: null },
        );
        if (!role || role === 'source') {
          setDiscoverSession(createEmptyDiscoverSharedSessionState());
        }
      },
    }),
    [documents, discoverSession],
  );

  return <DocumentContext.Provider value={value}>{children}</DocumentContext.Provider>;
}

export function useDocumentContext(): DocumentContextValue {
  const context = useContext(DocumentContext);
  if (!context) throw new Error('DocumentContextProvider is missing.');
  return context;
}
