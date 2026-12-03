'use client';

import type { WritingQaExportFormat } from '@/application/writing-qa-export';
import type { QaAuditResult } from '@/domain/writing-qa';

export function WritingQaGlossaryTabPanel({ result }: { readonly result: QaAuditResult }) {
  return (
    <div className="stack-sm" data-testid="qa-glossary-panel">
      <p className="muted small" style={{ margin: 0 }}>
        Read-only scoped glossary listing <strong>only</strong> canonical concepts observed in the
        analyzed text. Protected expressions are marked explicitly.
      </p>
      {result.scopedGlossary.length === 0 ? (
        <div className="empty-state">
          <h3>No canonical concepts observed</h3>
          <p>
            Load the read-only synthetic demo termbase or add expressions in your local Library to
            populate a scoped glossary.
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Concept ID</th>
                <th>Observed Surfaces</th>
                <th>Count</th>
                <th>Flags</th>
                <th>Registered Canonical Forms</th>
              </tr>
            </thead>
            <tbody>
              {result.scopedGlossary.map((g) => (
                <tr key={g.conceptId}>
                  <td className="mono">{g.conceptId}</td>
                  <td className="mono">{g.observedSurfaces.join(', ')}</td>
                  <td className="mono">{g.occurrenceCount}</td>
                  <td>
                    <div className="row-inline">
                      {g.ambiguous && <span className="tag tag-danger">Ambiguous</span>}
                      {g.hasProtectedExpression && <span className="tag tag-amber">Protected</span>}
                    </div>
                  </td>
                  <td className="small">
                    {g.expressions.map((e) => (
                      <div key={e.expressionId}>
                        <span className="mono">{e.text}</span> ({e.languageLabel}, {e.role}
                        {e.protectedByAssertion ? ', protected' : ''})
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function WritingQaPhrasesTabPanel({ result }: { readonly result: QaAuditResult }) {
  return (
    <div className="stack-sm" data-testid="qa-phrase-panel">
      <p className="muted small" style={{ margin: 0 }}>
        Active non-archived WP05 phrasebank preferred variants filtered for language{' '}
        <strong>{result.sourceLanguage}</strong> and section{' '}
        <strong>{result.declaredSection}</strong>. Read-only reference only — never treated as
        obligatory.
      </p>
      {result.phraseReferences.length === 0 ? (
        <div className="empty-state">
          <h3>No active phrasebank references in scope</h3>
          <p>
            Load the WP05 synthetic sample or a verified WP05 portable workspace in Single Document
            mode to browse section-matched phrasing references.
          </p>
        </div>
      ) : (
        <div className="concept-list">
          {result.phraseReferences.map((ref) => (
            <div key={ref.variantId} className="concept-card">
              <div className="row-inline" style={{ marginBottom: '0.35rem' }}>
                <span className="tag tag-indigo">{ref.section}</span>
                <span className="tag">{ref.language}</span>
                <span className="mono muted">{ref.phraseId}</span>
              </div>
              <div>{ref.text}</div>
              {ref.cautionNote && (
                <p className="muted small" style={{ margin: '0.35rem 0 0' }}>
                  Note: {ref.cautionNote}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function WritingQaCoverageTabPanel({ result }: { readonly result: QaAuditResult }) {
  return (
    <div className="stack-md" data-testid="qa-coverage-panel">
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Check ID</th>
              <th>Status</th>
              <th>Findings</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody>
            {result.coverage.map((c) => (
              <tr key={c.checkId}>
                <td className="mono">{c.checkId}</td>
                <td>
                  <span
                    className={
                      c.status === 'executed'
                        ? 'tag tag-accent'
                        : c.status === 'incomplete'
                          ? 'tag tag-danger'
                          : 'tag'
                    }
                  >
                    {c.status}
                  </span>
                </td>
                <td className="mono">{c.findingCount}</td>
                <td className="small">{c.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {result.conflicts.length > 0 && (
        <div className="banner banner-warning" style={{ marginBottom: 0 }}>
          <strong>Surfaced Editorial Rule Conflicts ({result.conflicts.length}):</strong>
          <ul className="preview-list">
            {result.conflicts.map((conf) => (
              <li key={`${conf.ruleIdA}:${conf.ruleIdB}:${conf.pattern}`}>
                <code>{conf.ruleIdA}</code> vs <code>{conf.ruleIdB}</code> (
                <code>{conf.pattern}</code>): {conf.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="concept-card">
        <h3>Explicit Scope Limitations</h3>
        <ul className="preview-list">
          {result.limitations.map((lim) => (
            <li key={lim}>{lim}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function WritingQaExportTabPanel({
  incomplete,
  includeExcerpts,
  syntheticExcerptConsent,
  exportNotice,
  exportError,
  onToggleIncludeExcerpts,
  onToggleExcerptConsent,
  onDownloadReport,
}: {
  readonly incomplete: boolean;
  readonly includeExcerpts: boolean;
  readonly syntheticExcerptConsent: boolean;
  readonly exportNotice: string | null;
  readonly exportError: string | null;
  readonly onToggleIncludeExcerpts: (checked: boolean) => void;
  readonly onToggleExcerptConsent: (checked: boolean) => void;
  readonly onDownloadReport: (format: WritingQaExportFormat) => void;
}) {
  return (
    <div className="stack-md" data-testid="qa-export-panel">
      <div className="banner banner-info" style={{ marginBottom: 0 }}>
        <strong>Privacy-first advisory report export:</strong> By default, exports omit full
        manuscript source text and unrequested surrounding context, while still including{' '}
        <strong>matched surface substrings</strong> (<code>observedSurface</code>), advisory
        suggestions, rationales, and scoped glossary terms for emitted findings. Advisory JSON
        reports use format <code>termforge-writing-qa-report</code> v1 and are intentionally
        incompatible with canonical Library backups.
      </div>

      <div className="stack-sm">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeExcerpts}
            data-testid="export-include-excerpts-checkbox"
            onChange={(e) => onToggleIncludeExcerpts(e.target.checked)}
          />
          <span>Include bounded context excerpts around matched spans (&plusmn;48 chars max)</span>
        </label>

        {includeExcerpts && (
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={syntheticExcerptConsent}
              data-testid="export-excerpt-consent-checkbox"
              onChange={(e) => onToggleExcerptConsent(e.target.checked)}
            />
            <span>
              I confirm this session contains synthetic text only and consent to exporting bounded
              context excerpts (G4 NOT READY).
            </span>
          </label>
        )}
      </div>

      <div className="row-inline">
        <button
          type="button"
          className="btn btn-primary"
          data-testid="export-qa-json-btn"
          disabled={incomplete || (includeExcerpts && !syntheticExcerptConsent)}
          onClick={() => onDownloadReport('json')}
        >
          Download JSON Report
        </button>
        <button
          type="button"
          className="btn"
          data-testid="export-qa-md-btn"
          disabled={incomplete || (includeExcerpts && !syntheticExcerptConsent)}
          onClick={() => onDownloadReport('markdown')}
        >
          Download Markdown Report
        </button>
        <button
          type="button"
          className="btn"
          data-testid="export-qa-csv-btn"
          disabled={incomplete || (includeExcerpts && !syntheticExcerptConsent)}
          onClick={() => onDownloadReport('csv')}
        >
          Download CSV Report (Formula-Safe)
        </button>
      </div>

      {exportNotice && (
        <div
          className="banner banner-success"
          role="status"
          data-testid="qa-export-notice"
          style={{ marginBottom: 0 }}
        >
          {exportNotice}
        </div>
      )}
      {exportError && (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
          {exportError}
        </div>
      )}
    </div>
  );
}
