'use client';

import React from 'react';
import type { LibrarySnapshot } from '@/domain/schema';

export interface SourceRetentionOptInPanelProps {
  retentionTitle: string;
  retentionConsent: boolean;
  runIsStale: boolean;
  onRetentionTitleChange: (title: string) => void;
  onRetentionConsentChange: (consented: boolean) => void;
  onProposeRetainSource: () => void;
}

export function SourceRetentionOptInPanel({
  retentionTitle,
  retentionConsent,
  runIsStale,
  onRetentionTitleChange,
  onRetentionConsentChange,
  onProposeRetainSource,
}: SourceRetentionOptInPanelProps) {
  return (
    <section className="panel stack-md" aria-labelledby="retention-opt-in-heading">
      <div>
        <p className="status-label">OPTIONAL LOCAL SOURCE RETENTION (B5)</p>
        <h2 id="retention-opt-in-heading">Explicit consent to retain current source text</h2>
        <p className="muted small">
          By default, source text stays only in session RAM and disappears on reload. Saving
          a concept does <strong>not</strong> save the source document. Retain a source only
          if you want durable span provenance and cross-document retained evidence counts.
        </p>
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="retention-title-input">Source title for local retention</label>
          <input
            id="retention-title-input"
            type="text"
            className="input"
            value={retentionTitle}
            onChange={(event) => onRetentionTitleChange(event.target.value)}
            placeholder="e.g., Synthetic Periodontology Excerpt 1"
            disabled={runIsStale}
          />
        </div>
      </div>

      <label className="checkbox-row">
        <input
          type="checkbox"
          checked={retentionConsent}
          onChange={(event) => onRetentionConsentChange(event.target.checked)}
          disabled={runIsStale}
        />
        <span>
          I explicitly consent to retain this source text locally in browser IndexedDB for
          provenance spans. I understand that previously downloaded backup files cannot be
          revoked if I delete this source later.
        </span>
      </label>

      <div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={runIsStale || !retentionConsent || retentionTitle.trim().length === 0}
          onClick={onProposeRetainSource}
        >
          Retain source locally
        </button>
      </div>
    </section>
  );
}

export interface PersistedRetainedSourcesPanelProps {
  snapshot: LibrarySnapshot;
  highlightedDocumentId?: string | null;
  onProposeDeleteRetained: (documentId: string) => void;
}

export function PersistedRetainedSourcesPanel({
  snapshot,
  highlightedDocumentId = null,
  onProposeDeleteRetained,
}: PersistedRetainedSourcesPanelProps) {
  return (
    <section
      className="panel stack-md"
      aria-labelledby="retained-sources-heading"
      data-testid="persisted-retained-sources-panel"
    >
      <div>
        <p className="status-label">RETAINED LOCAL SOURCES</p>
        <h2 id="retained-sources-heading">
          Persisted source documents ({snapshot.documents.length})
        </h2>
        <p className="muted small">
          Deleting a retained source atomically removes the document, its retained runs, and
          linked provenance source pointers while preserving your concepts and expressions.
          Any previously downloaded backup files remain under your local file control and
          cannot be remotely revoked.
        </p>
      </div>

      {snapshot.documents.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          No source documents are persisted in IndexedDB.
        </p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Title</th>
                <th>Length</th>
                <th>Retained Runs</th>
                <th>Created</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {snapshot.documents.map((doc) => {
                const docRuns = snapshot.runs.filter((r) => r.documentId === doc.id);
                const isHighlighted = highlightedDocumentId === doc.id;
                return (
                  <tr
                    key={doc.id}
                    className={isHighlighted ? 'focused-record-highlight' : undefined}
                    data-testid="retained-source-row"
                    data-document-id={doc.id}
                    data-focused-retained-source={isHighlighted ? 'true' : undefined}
                  >
                    <td>
                      <strong data-testid="retained-source-title">{doc.title}</strong>
                      {isHighlighted && (
                        <span className="tag tag-accent" style={{ marginLeft: '0.4rem' }}>
                          Focused metadata
                        </span>
                      )}
                      <div className="mono muted small">{doc.id.slice(0, 8)}</div>
                    </td>
                    <td className="mono">{doc.text.length.toLocaleString('en-US')} chars</td>
                    <td className="mono" data-testid="retained-source-run-count">
                      {docRuns.length}
                    </td>
                    <td className="mono small">{doc.createdAt}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label={`Delete retained source ${doc.title}`}
                        onClick={() => onProposeDeleteRetained(doc.id)}
                      >
                        Delete source
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
