import { describe, expect, it } from 'vitest';
import { captureDocumentSession, isDocumentSessionCurrent, type SharedDocumentSession } from '@/application/document-session-context';

const session: SharedDocumentSession = {
  documentId: 'doc-1', sessionId: 'session-1', epoch: 4, role: 'source',
  language: 'en', parsedDocument: { format: 'txt', text: 'αβ', parserVersion: 'txt-utf8-v1', sections: [], excludedRanges: [], warnings: [] },
  libraryGeneration: 'generation-1', libraryRevision: 7, policyIdentity: 'default', editorialProfileIdentity: null, retentionConsent: false,
};

describe('document session context identity', () => {
  it('rejects results captured before the shared document epoch changes', () => {
    const capture = captureDocumentSession(session)!;
    expect(isDocumentSessionCurrent({ ...session, epoch: 5 }, capture)).toBe(false);
  });

  it('preserves the exact source text and accepts an unchanged identity', () => {
    const capture = captureDocumentSession(session)!;
    expect(capture).not.toHaveProperty('parsedDocument');
    expect(session.parsedDocument.text).toBe('αβ');
    expect(isDocumentSessionCurrent(session, capture)).toBe(true);
  });

  it('rejects an async result after the selected editorial profile identity changes', () => {
    const capture = captureDocumentSession(session)!;
    const changed = { ...session, editorialProfileIdentity: { profileId: 'custom', workspaceRevision: 3, policyDigest: 'digest-a' } };
    expect(isDocumentSessionCurrent(changed, capture)).toBe(false);
  });
});
