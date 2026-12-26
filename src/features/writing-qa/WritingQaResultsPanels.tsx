'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentQaEngineCopy, presentQaConflictReason } from './qa-result-copy';

import type { WritingQaExportFormat } from '@/application/writing-qa-export';
import type { QaAuditResult } from '@/domain/writing-qa';

export function WritingQaGlossaryTabPanel({ result }: { readonly result: QaAuditResult }) {
  const { t } = useUiLocale();
  return (
    <div className="stack-sm" data-testid="qa-glossary-panel">
      <p className="muted small" style={{ margin: 0 }}>
        {t('qa.results.glossaryBody')}
      </p>
      {result.scopedGlossary.length === 0 ? (
        <div className="empty-state">
          <h3>{t('qa.results.glossaryEmpty')}</h3>
          <p>
            {t('qa.results.glossaryEmptyBody')}
          </p>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">{t('table.caption.qaGlossary')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('qa.results.conceptId')}</th>
                <th scope="col">{t('qa.results.observed')}</th>
                <th scope="col">{t('qa.results.count')}</th>
                <th scope="col">{t('qa.results.flags')}</th>
                <th scope="col">{t('qa.results.forms')}</th>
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
                      {g.ambiguous && <span className="tag tag-danger">{t('qa.results.ambiguous')}</span>}
                      {g.hasProtectedExpression && <span className="tag tag-amber">{t('qa.results.protected')}</span>}
                    </div>
                  </td>
                  <td className="small">
                    {g.expressions.map((e) => (
                      <div key={e.expressionId}>
                        <span className="mono">{e.text}</span> ({e.languageLabel}, {t(`termRole.${e.role}`)}
                        {e.protectedByAssertion ? ', ' + t('qa.results.protected').toLocaleLowerCase() : ''})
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
  const { t } = useUiLocale();
  return (
    <div className="stack-sm" data-testid="qa-phrase-panel">
      <p className="muted small" style={{ margin: 0 }}>
        {t('qa.results.phraseBody').replace('{language}', t(`qa.resultLanguage.${result.sourceLanguage}`)).replace('{section}', t(`qa.sectionLabel.${result.declaredSection}`))}
      </p>
      {result.phraseReferences.length === 0 ? (
        <div className="empty-state">
          <h3>{t('qa.results.phraseEmpty')}</h3>
          <p>
            {t('qa.results.phraseEmptyBody')}
          </p>
        </div>
      ) : (
        <div className="concept-list">
          {result.phraseReferences.map((ref) => (
            <div key={ref.variantId} className="concept-card">
              <div className="row-inline" style={{ marginBottom: '0.35rem' }}>
                <span className="tag tag-indigo">{t(`qa.sectionLabel.${ref.section}`)}</span>
                <span className="tag">{t(`qa.resultLanguage.${ref.language}`)}</span>
                <span className="mono muted">{ref.phraseId}</span>
              </div>
              <div>{ref.text}</div>
              {ref.cautionNote && (
                <p className="muted small" style={{ margin: '0.35rem 0 0' }}>
                  {t('qa.results.note')} {ref.cautionNote}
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
  const { t, locale } = useUiLocale();
  return (
    <div className="stack-md" data-testid="qa-coverage-panel">
      <div className="table-wrap">
        <table className="data-table">
          <caption className="sr-only">{t('table.caption.qaCoverage')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('qa.results.checkId')}</th>
              <th scope="col">{t('qa.results.status')}</th>
              <th scope="col">{t('qa.results.findings')}</th>
              <th scope="col">{t('qa.results.summary')}</th>
            </tr>
          </thead>
          <tbody>
            {result.coverage.map((c) => (
              <tr key={c.checkId}>
                <td className="small"><code>{c.checkId}</code>{locale === 'tr' && <div>{t(`qa.check.${c.checkId}`)}</div>}</td>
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
                    {t(`qa.coverageStatus.${c.status}`)}
                  </span>
                </td>
                <td className="mono">{c.findingCount}</td>
                <td className="small">{presentQaEngineCopy(locale, c.summary)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {result.conflicts.length > 0 && (
        <div className="banner banner-warning" style={{ marginBottom: 0 }}>
          <strong>{t('qa.results.conflicts')} ({result.conflicts.length}):</strong>
          <ul className="preview-list">
            {result.conflicts.map((conf) => (
              <li key={`${conf.ruleIdA}:${conf.ruleIdB}:${conf.pattern}`}>
                <code>{conf.ruleIdA}</code> vs <code>{conf.ruleIdB}</code> (
                <code>{conf.pattern}</code>): {presentQaConflictReason(locale, conf)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="concept-card">
        <h3>{t('qa.results.limits')}</h3>
        <ul className="preview-list">
          {result.limitations.map((lim) => (
            <li key={lim}>{presentQaEngineCopy(locale, lim)}</li>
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
  const { t, locale } = useUiLocale();
  return (
    <div className="stack-md" data-testid="qa-export-panel">
      <div className="banner banner-info" style={{ marginBottom: 0 }}>
        {t('qa.results.exportPrivacy')}
      </div>

      <div className="stack-sm">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={includeExcerpts}
            data-testid="export-include-excerpts-checkbox"
            onChange={(e) => onToggleIncludeExcerpts(e.target.checked)}
          />
          <span>{t('qa.results.excerpts')}</span>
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
              {t('qa.results.excerptConsent')}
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
          {t('qa.results.downloadJson')}
        </button>
        <button
          type="button"
          className="btn"
          data-testid="export-qa-md-btn"
          disabled={incomplete || (includeExcerpts && !syntheticExcerptConsent)}
          onClick={() => onDownloadReport('markdown')}
        >
          {t('qa.results.downloadMd')}
        </button>
        <button
          type="button"
          className="btn"
          data-testid="export-qa-csv-btn"
          disabled={incomplete || (includeExcerpts && !syntheticExcerptConsent)}
          onClick={() => onDownloadReport('csv')}
        >
          {t('qa.results.downloadCsv')}
        </button>
      </div>

      {exportNotice && (
        <div
          className="banner banner-success"
          role="status"
          data-testid="qa-export-notice"
          style={{ marginBottom: 0 }}
        >
          {presentQaEngineCopy(locale, exportNotice)}
        </div>
      )}
      {exportError && (
        <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
          {presentQaEngineCopy(locale, exportError)}
        </div>
      )}
    </div>
  );
}
