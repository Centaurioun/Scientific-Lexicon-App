'use client';

import { DataTable, DataTableHeaderCell } from '@/components/DataTable';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';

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
  const { t } = useUiLocale();
  return (
    <section className="panel stack-md" aria-labelledby="retention-opt-in-heading">
      <div>
        <p className="status-label">{t('discover.b03.optionalLocalSourceRetention')}</p>
        <h2 id="retention-opt-in-heading">{t('discover.b03.explicitConsentToRetainCurrentSource')}</h2>
        <p className="muted small">
          {t('discover.b03.byDefaultSourceTextStaysOnly')}
        </p>
      </div>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="retention-title-input">{t('discover.b03.sourceTitleForLocalRetention')}</label>
          <input
            id="retention-title-input"
            type="text"
            className="input"
            value={retentionTitle}
            onChange={(event) => onRetentionTitleChange(event.target.value)}
            placeholder={t('retention.placeholder')}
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
          {t('discover.b03.iExplicitlyConsentToRetainThis')}
        </span>
      </label>

      <div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={runIsStale || !retentionConsent || retentionTitle.trim().length === 0}
          onClick={onProposeRetainSource}
        >
          {t('discover.b03.retainSourceLocally')}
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
  const { t, locale } = useUiLocale();
  return (
    <section
      className="panel stack-md"
      aria-labelledby="retained-sources-heading"
      data-testid="persisted-retained-sources-panel"
    >
      <div>
        <p className="status-label">{t('discover.b03.retainedLocalSources')}</p>
        <h2 id="retained-sources-heading">
          {t('discover.b03.persistedSourceDocuments')} ({snapshot.documents.length})
        </h2>
        <p className="muted small">
          {t('discover.b03.deletingARetainedSourceAtomicallyRemoves')}
        </p>
      </div>

      {snapshot.documents.length === 0 ? (
        <p className="muted small" style={{ margin: 0 }}>
          {t('discover.b03.noSourceDocumentsArePersistedIn')}
        </p>
      ) : (
        <DataTable wrapped caption={t('tableCaption.extractionRetainedSources')}>
          <thead>
            <tr>
              <DataTableHeaderCell>{t('discover.b03.title')}</DataTableHeaderCell>
              <DataTableHeaderCell>{t('discover.b03.length')}</DataTableHeaderCell>
              <DataTableHeaderCell>{t('discover.b03.retainedRuns')}</DataTableHeaderCell>
              <DataTableHeaderCell>{t('discover.b03.created')}</DataTableHeaderCell>
              <DataTableHeaderCell>{t('discover.b03.action')}</DataTableHeaderCell>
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
                          {t('retention.focus')}
                        </span>
                      )}
                      <div className="mono muted small">{doc.id.slice(0, 8)}</div>
                    </td>
                    <td className="mono">{doc.text.length.toLocaleString(locale)} {t('retention.chars')}</td>
                    <td className="mono" data-testid="retained-source-run-count">
                      {docRuns.length}
                    </td>
                    <td className="mono small">{doc.createdAt}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        aria-label={(t('discover.b03.deleteRetainedSource')) + doc.title}
                        onClick={() => onProposeDeleteRetained(doc.id)}
                      >
                        {t('discover.b03.deleteSource')}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
        </DataTable>
      )}
    </section>
  );
}
