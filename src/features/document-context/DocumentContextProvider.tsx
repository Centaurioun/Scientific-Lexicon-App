'use client';

import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import type { LibrarySnapshot } from '@/domain/schema';
import type { ParsedDocument } from '@/domain/document-input';
import type { SharedDocumentSession } from '@/application/document-session-context';
import type { EditorialProfileIdentity } from '@/application/document-session-context';

interface DocumentContextValue {
  readonly source: SharedDocumentSession | null;
  readonly target: SharedDocumentSession | null;
  share(document: ParsedDocument, role: 'source' | 'target', library: LibrarySnapshot | null, policyIdentity: string, language: 'en' | 'tr' | 'mixed' | 'undetermined'): void;
  bindEditorialProfile(identity: EditorialProfileIdentity | null): void;
  clear(role?: 'source' | 'target'): void;
}

const DocumentContext = createContext<DocumentContextValue | null>(null);

export function DocumentContextProvider({ children }: { children: ReactNode }) {
  const [documents, setDocuments] = useState<{ source: SharedDocumentSession | null; target: SharedDocumentSession | null }>({ source: null, target: null });
  const epochRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  if (!sessionIdRef.current) sessionIdRef.current = crypto.randomUUID();

  const value = useMemo<DocumentContextValue>(() => ({
    ...documents,
    share(document, role, library, policyIdentity, language) {
      const epoch = ++epochRef.current;
      const session = Object.freeze({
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
      });
      setDocuments((current) => ({ ...current, [role]: session }));
    },
    bindEditorialProfile(identity) {
      setDocuments((current) => {
        const source = current.source;
        if (!source) return current;
        const prior = source.editorialProfileIdentity;
        if (prior?.profileId === identity?.profileId && prior?.workspaceRevision === identity?.workspaceRevision && prior?.policyDigest === identity?.policyDigest) return current;
        return { ...current, source: Object.freeze({ ...source, epoch: ++epochRef.current, editorialProfileIdentity: identity }) };
      });
    },
    clear(role) {
      ++epochRef.current;
      setDocuments((current) => role ? { ...current, [role]: null } : { source: null, target: null });
    },
  }), [documents]);

  return <DocumentContext.Provider value={value}>{children}</DocumentContext.Provider>;
}

export function useDocumentContext(): DocumentContextValue {
  const context = useContext(DocumentContext);
  if (!context) throw new Error('DocumentContextProvider is missing.');
  return context;
}
