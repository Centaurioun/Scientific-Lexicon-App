'use client';

import { useMemo } from 'react';
import { translate, type UiLocale } from '@/features/ui-locale/locale-catalog';
import { createTurkishResultPresenter } from './turkish-result-copy';

import type { TurkishExportFormat } from '@/application/turkish-export';
import type {
  TurkishAnalysisResult,
  TurkishCandidateKind,
  TurkishCombinedSpanItem,
} from '@/domain/turkish-analysis';

export type TurkishResultTab =
  | 'combined'
  | 'exact'
  | 'morphology'
  | 'unknown'
  | 'glossary'
  | 'coverage'
  | 'export';

function kindBadge(kind: TurkishCandidateKind, locale: UiLocale): { cls: string; label: string } {
  if (kind === 'exact-registered') {
    return { cls: 'tag tag-indigo', label: locale === 'tr' ? 'Kesin Kayıtlı' : 'Exact Registered' };
  }
  if (kind === 'morphology-hypothesis') {
    return { cls: 'tag tag-amber', label: locale === 'tr' ? 'Ek Hipotezi' : 'Morph Hypothesis' };
  }
  return { cls: 'tag tag-accent', label: locale === 'tr' ? 'Yeni Aday' : 'Unknown Candidate' };
}

function HighlightedSourceBox({
  text,
  selected,
  locale,
}: {
  text: string;
  selected: TurkishCombinedSpanItem | null;
  locale: UiLocale;
}) {
  if (!text) {
    return (
      <div className="source-context-box muted small" data-testid="tr-context-viewer">
        <em>{locale === 'tr' ? 'Henüz metin girilmedi.' : 'No input text entered yet.'}</em>
      </div>
    );
  }
  if (
    !selected ||
    selected.start < 0 ||
    selected.end > text.length ||
    selected.end <= selected.start
  ) {
    return (
      <div className="source-context-box" data-testid="tr-context-viewer">
        {text}
      </div>
    );
  }
  return (
    <div className="source-context-box" data-testid="tr-context-viewer">
      {text.slice(0, selected.start)}
      <mark className="occ-mark occ-ambiguous occ-active" data-testid="tr-highlighted-span">
        {text.slice(selected.start, selected.end)}
      </mark>
      {text.slice(selected.end)}
    </div>
  );
}

export function TurkishResultsSection({
  locale,
  searchLabel,
  text,
  result,
  selectedItem,
  activeTab,
  onSelectTab,
  surfaceFilter,
  onChangeSurfaceFilter,
  safePage,
  totalPages,
  onChangePage,
  pageItems,
  onSelectSpanKey,
  includeExcerpts,
  onToggleIncludeExcerpts,
  excerptConsent,
  onToggleExcerptConsent,
  exportError,
  exportNotice,
  onExport,
}: {
  readonly locale: UiLocale;
  readonly searchLabel: string;
  readonly text: string;
  readonly result: TurkishAnalysisResult;
  readonly selectedItem: TurkishCombinedSpanItem | null;
  readonly activeTab: TurkishResultTab;
  readonly onSelectTab: (tab: TurkishResultTab) => void;
  readonly surfaceFilter: string;
  readonly onChangeSurfaceFilter: (filter: string) => void;
  readonly safePage: number;
  readonly totalPages: number;
  readonly onChangePage: (page: number) => void;
  readonly pageItems: readonly TurkishCombinedSpanItem[];
  readonly onSelectSpanKey: (spanKey: string) => void;
  readonly includeExcerpts: boolean;
  readonly onToggleIncludeExcerpts: (checked: boolean) => void;
  readonly excerptConsent: boolean;
  readonly onToggleExcerptConsent: (checked: boolean) => void;
  readonly exportError: string | null;
  readonly exportNotice: string | null;
  readonly onExport: (format: TurkishExportFormat) => void;
}) {
  const presenter = useMemo(() => createTurkishResultPresenter(locale, result), [locale, result]);
  return (
    <section className="stack-md" data-testid="tr-results-section">
      {result.incomplete && (
        <div className="banner banner-warning" role="alert" data-testid="tr-incomplete-banner">
          <strong>
            {locale === 'tr' ? 'Eksik Analiz (Üst Sınır):' : 'Incomplete Analysis (Cap Reached):'}
          </strong>{' '}
          {presenter.reason(result.incompleteReason)}{' '}
          {locale === 'tr'
            ? 'Eksik sonuçlar dışa aktarılamaz.'
            : 'Incomplete results cannot be exported.'}
        </div>
      )}

      <div className="metrics-strip">
        <div className="metric-chip">
          <strong>{result.exactMatches.length}</strong>
          <span>{locale === 'tr' ? 'Kesin Eşleşme' : 'Exact Matches'}</span>
        </div>
        <div className="metric-chip">
          <strong>{result.morphologyHypotheses.length}</strong>
          <span>{locale === 'tr' ? 'Ek Hipotezi' : 'Morph Hypotheses'}</span>
        </div>
        <div className="metric-chip">
          <strong>{result.unknownCandidates.length}</strong>
          <span>{locale === 'tr' ? 'Bilinmeyen Aday' : 'Unknown Candidates'}</span>
        </div>
        <div className="metric-chip">
          <strong>{result.uniqueSpanCount}</strong>
          <span>{locale === 'tr' ? 'Benzersiz Aralık' : 'Unique Spans'}</span>
        </div>
        <div className="metric-chip">
          <strong>{result.unsupportedNotices.length}</strong>
          <span>{locale === 'tr' ? 'Kapsam Dışı Uyarı' : 'Unsupported Notices'}</span>
        </div>
      </div>

      <div className="workbench-grid-equal turkish-context-grid">
        <div className="panel stack-sm">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <h3>
              {locale === 'tr'
                ? 'Özgün Metin Bağlamı (UTF-16 Tam Aralık)'
                : 'Exact UTF-16 Source Context'}
            </h3>
            {selectedItem && (
              <span className="tag tag-mono">
                [{selectedItem.start}, {selectedItem.end}) · &ldquo;{selectedItem.surface}&rdquo;
              </span>
            )}
          </div>
          <HighlightedSourceBox text={text} selected={selectedItem} locale={locale} />
        </div>

        <div className="panel stack-sm">
          <h3>{locale === 'tr' ? 'Seçili Öğe Ayrıntısı' : 'Selected Item Detail'}</h3>
          {selectedItem ? (
            <div className="stack-sm">
              <div data-testid="tr-observed-surface"><p className="status-label">{locale === 'tr' ? 'Gözlenen yüzey' : 'Observed surface'}</p><strong>{selectedItem.surface}</strong></div>
              <div className="row-inline">
                {selectedItem.kindsPresent.map((k) => {
                  const b = kindBadge(k, locale);
                  return (
                    <span key={k} className={b.cls}>
                      {b.label}
                    </span>
                  );
                })}
                {selectedItem.ambiguous && (
                  <span className="tag tag-amber">
                    {locale === 'tr' ? 'Belirsiz / Çoklu Kök' : 'Ambiguous'}
                  </span>
                )}
                {selectedItem.protectedByAssertion && (
                  <span className="tag tag-danger">
                    {locale === 'tr' ? 'Korumalı İfade' : 'Protected'}
                  </span>
                )}
              </div>
              <p className="small" style={{ margin: 0 }}>
                {presenter.combined(selectedItem)}
              </p>
              <p className="muted small" style={{ margin: 0 }}>
                {locale === 'tr'
                  ? 'Kanonik sözlüğe ekleme yalnızca /library üzerinden gözden geçirilmiş yüzey formu için elle yapılır; tahmin edilen ek kökleri kaydedilmez.'
                  : 'Canonical curation must be performed manually in /library for observed surfaces only; guessed stems are never saved.'}
              </p>
            </div>
          ) : (
            <p className="muted small">
              {locale === 'tr' ? 'Seçili aralık yok.' : 'No span selected.'}
            </p>
          )}
        </div>
      </div>

      <div className="tabs" role="tablist" aria-label={translate(locale, 'trResult.views')}>
        {(
          [
            [
              'combined',
              locale === 'tr'
                ? `Birleştirilmiş (${result.combinedSpans.length})`
                : `Combined (${result.combinedSpans.length})`,
            ],
            [
              'exact',
              locale === 'tr'
                ? `Kesin (${result.exactMatches.length})`
                : `Exact (${result.exactMatches.length})`,
            ],
            [
              'morphology',
              locale === 'tr'
                ? `Ek Hipotezleri (${result.morphologyHypotheses.length})`
                : `Morphology (${result.morphologyHypotheses.length})`,
            ],
            [
              'unknown',
              locale === 'tr'
                ? `Yeni Adaylar (${result.unknownCandidates.length})`
                : `Unknown (${result.unknownCandidates.length})`,
            ],
            [
              'glossary',
              locale === 'tr'
                ? `Sözlükçe (${result.scopedGlossary.length})`
                : `Glossary (${result.scopedGlossary.length})`,
            ],
            ['coverage', locale === 'tr' ? 'Kapsam & Sınırlar' : 'Coverage & Limits'],
            ['export', locale === 'tr' ? 'Rapor Dışa Aktarım' : 'Export Report'],
          ] as const
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            role="tab"
            aria-selected={activeTab === tabId}
            className="tab-btn"
            data-testid={`tr-tab-${tabId}`}
            onClick={() => onSelectTab(tabId)}
          >
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'combined' && (
        <div className="panel stack-md">
          <div className="toolbar" style={{ marginBottom: 0 }}>
            <div className="field field-grow">
              <label htmlFor="tr-surface-filter">{searchLabel}</label>
              <input
                id="tr-surface-filter"
                className="input"
                value={surfaceFilter}
                onChange={(e) => onChangeSurfaceFilter(e.target.value)}
                placeholder={translate(locale, 'trResult.searchPlaceholder')}
              />
            </div>
            <div className="row-inline">
              <button
                type="button"
                className="btn btn-sm"
                aria-label={locale === 'tr' ? 'Önceki sayfa' : 'Previous page'}
                disabled={safePage <= 1}
                onClick={() => onChangePage(Math.max(1, safePage - 1))}
              >
                <span aria-hidden="true">←</span>
              </button>
              <span className="small muted">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                aria-label={locale === 'tr' ? 'Sonraki sayfa' : 'Next page'}
                disabled={safePage >= totalPages}
                onClick={() => onChangePage(Math.min(totalPages, safePage + 1))}
              >
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{locale === 'tr' ? 'Yüzey' : 'Surface'}</th>
                  <th>{locale === 'tr' ? 'Katman' : 'Layer'}</th>
                  <th>{locale === 'tr' ? 'UTF-16 Aralık' : 'Span'}</th>
                  <th>{locale === 'tr' ? 'Sıklık' : 'Freq'}</th>
                  <th>{locale === 'tr' ? 'Gerekçe' : 'Rationale'}</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((item) => {
                  const badge = kindBadge(item.primaryKind, locale);
                  const isSelected = selectedItem?.spanKey === item.spanKey;
                  return (
                    <tr
                      key={item.spanKey}
                      className={isSelected ? 'row-selected' : undefined}
                      onClick={(e) => {
                        if (
                          e.target instanceof Element &&
                          e.target.closest('button, a, input, select, textarea, [role="button"]')
                        ) {
                          return;
                        }
                        onSelectSpanKey(item.spanKey);
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle mono"
                          aria-pressed={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSpanKey(item.spanKey);
                          }}
                        >
                          {item.surface}
                        </button>
                      </td>
                      <td>
                        <div className="stack-sm" style={{ alignItems: 'flex-start' }}>
                          <span className={badge.cls}>{badge.label}</span>
                          {item.ambiguous && (
                            <span className="tag tag-amber">
                              {locale === 'tr' ? 'Belirsiz' : 'Ambiguous'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="mono small">
                        [{item.start}, {item.end})
                      </td>
                      <td className="mono small">{item.occurrenceCountInDoc}×</td>
                      <td className="small">{presenter.combined(item)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'exact' && (
        <div className="panel">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{locale === 'tr' ? 'Yüzey' : 'Surface'}</th>
                  <th>{locale === 'tr' ? 'Kavram(lar)' : 'Concept(s)'}</th>
                  <th>{locale === 'tr' ? 'Diller' : 'Languages'}</th>
                  <th>UTF-16</th>
                  <th>{locale === 'tr' ? 'Gerekçe' : 'Rationale'}</th>
                </tr>
              </thead>
              <tbody>
                {result.exactMatches.map((m) => {
                  const spanKey = `${m.start}:${m.end}`;
                  const isSelected = selectedItem?.spanKey === spanKey;
                  return (
                    <tr
                      key={m.id}
                      className={isSelected ? 'row-selected' : undefined}
                      onClick={(e) => {
                        if (
                          e.target instanceof Element &&
                          e.target.closest('button, a, input, select, textarea, [role="button"]')
                        ) {
                          return;
                        }
                        onSelectSpanKey(spanKey);
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle mono"
                          aria-pressed={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSpanKey(spanKey);
                          }}
                        >
                          {m.surface}
                        </button>
                      </td>
                      <td className="mono small">{m.conceptIds.join(', ')}</td>
                      <td className="small">{m.languageLabels.join(', ')}</td>
                      <td className="mono small">
                        [{m.start}, {m.end})
                      </td>
                      <td className="small">{presenter.exact(m)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'morphology' && (
        <div className="panel">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{locale === 'tr' ? 'Gözlenen Yüzey' : 'Observed Surface'}</th>
                  <th>
                    {locale === 'tr'
                      ? 'Aday Kök & Ek Zinciri'
                      : 'Candidate Base & Suffix Chain'}
                  </th>
                  <th>{locale === 'tr' ? 'Uyum Kuralı' : 'Harmony Rule'}</th>
                  <th>{locale === 'tr' ? 'Çakışma' : 'Overlap'}</th>
                </tr>
              </thead>
              <tbody>
                {result.morphologyHypotheses.map((h) => {
                  const spanKey = `${h.start}:${h.end}`;
                  const isSelected = selectedItem?.spanKey === spanKey;
                  return (
                    <tr
                      key={h.id}
                      className={isSelected ? 'row-selected' : undefined}
                      onClick={(e) => {
                        if (
                          e.target instanceof Element &&
                          e.target.closest('button, a, input, select, textarea, [role="button"]')
                        ) {
                          return;
                        }
                        onSelectSpanKey(spanKey);
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle mono"
                          aria-pressed={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSpanKey(spanKey);
                          }}
                        >
                          {h.surface}
                        </button>
                      </td>
                      <td className="small">
                        {h.analyses
                          .map((a) => `${a.baseText} (+${a.suffixChain.join('-')})`)
                          .join(' · ')}
                      </td>
                      <td className="mono small">
                        {h.analyses.map((a) => `${a.ruleId} [${translate(locale, `trResult.harmony.${a.harmonyCheck}`)}]`).join('; ')}
                      </td>
                      <td className="small">
                        {h.exactRegisteredOverlap
                          ? locale === 'tr'
                            ? 'Kesin kayıtla çakışıyor'
                            : 'Overlaps exact registered match'
                          : locale === 'tr'
                            ? 'Yalnızca hipotez'
                            : 'Hypothesis only'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'unknown' && (
        <div className="panel">
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{locale === 'tr' ? 'Aday Yüzey' : 'Candidate Surface'}</th>
                  <th>{locale === 'tr' ? 'Belirteç' : 'Tokens'}</th>
                  <th>{locale === 'tr' ? 'Sıklık' : 'Freq'}</th>
                  <th>{locale === 'tr' ? 'Sembol İçeriği' : 'Symbol Token'}</th>
                  <th>{locale === 'tr' ? 'Açıklama' : 'Rationale'}</th>
                </tr>
              </thead>
              <tbody>
                {result.unknownCandidates.slice(0, 100).map((u) => {
                  const spanKey = `${u.start}:${u.end}`;
                  const isSelected = selectedItem?.spanKey === spanKey;
                  return (
                    <tr
                      key={u.id}
                      className={isSelected ? 'row-selected' : undefined}
                      onClick={(e) => {
                        if (
                          e.target instanceof Element &&
                          e.target.closest('button, a, input, select, textarea, [role="button"]')
                        ) {
                          return;
                        }
                        onSelectSpanKey(spanKey);
                      }}
                    >
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-subtle mono"
                          aria-pressed={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSpanKey(spanKey);
                          }}
                        >
                          {u.surface}
                        </button>
                      </td>
                      <td className="mono small">{u.tokenCount}</td>
                      <td className="mono small">{u.occurrenceCountInDoc}×</td>
                      <td className="small">
                        {u.containsSymbolOrCodeToken
                          ? locale === 'tr'
                            ? 'Evet'
                            : 'Yes'
                          : locale === 'tr'
                            ? 'Hayır'
                            : 'No'}
                      </td>
                      <td className="small">{presenter.unknown(u)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'glossary' && (
        <div className="panel stack-sm">
          <p className="muted small">
            {locale === 'tr'
              ? 'Yalnızca metinde gözlenen kavramların daraltılmış sözlükçe görünümü (salt okunur).'
              : 'Document-scoped glossary showing only concepts observed in the analyzed text (read-only).'}
          </p>
          {result.scopedGlossary.length === 0 ? (
            <p className="muted small">
              {locale === 'tr'
                ? 'Bu metinde kanonik sözlükten gözlenen kavram yok.'
                : 'No registered canonical concepts were observed in this text.'}
            </p>
          ) : (
            <div className="concept-list">
              {result.scopedGlossary.map((g) => (
                <div key={g.conceptId} className="concept-card">
                  <div className="concept-card-header">
                    <strong className="mono">{g.conceptId}</strong>
                    <span className="small muted">
                      {locale === 'tr' ? 'Kesin' : 'Exact'}:{' '}
                      {g.exactSurfacesObserved.join(', ') || '—'} ·{' '}
                      {locale === 'tr' ? 'Hipotez' : 'Hypothesis'}:{' '}
                      {g.hypothesisSurfacesObserved.join(', ') || '—'}
                    </span>
                  </div>
                  <ul className="preview-list">
                    {g.expressions.map((e) => (
                      <li key={e.expressionId} className="small">
                        <strong>{e.text}</strong> ({e.languageLabel} · {translate(locale, `termRole.${e.role}`)})
                        {e.protectedByAssertion
                          ? locale === 'tr'
                            ? ' [Korumalı]'
                            : ' [Protected]'
                          : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'coverage' && (
        <div className="panel stack-md">
          <h3>{locale === 'tr' ? 'Aşama Kapsamı' : 'Stage Coverage'}</h3>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{locale === 'tr' ? 'Aşama' : 'Stage'}</th>
                  <th>{locale === 'tr' ? 'Durum' : 'Status'}</th>
                  <th>{locale === 'tr' ? 'Öğe' : 'Items'}</th>
                  <th>{locale === 'tr' ? 'Özet' : 'Summary'}</th>
                </tr>
              </thead>
              <tbody>
                {result.coverage.map((c) => (
                  <tr key={c.stage}>
                    <td className="mono small">{translate(locale, `trResult.stage.${c.stage}`)}</td>
                    <td className="mono small">{translate(locale, `trResult.status.${c.status}`)}</td>
                    <td className="mono small">{c.itemCount}</td>
                    <td className="small">{presenter.coverage(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {result.unsupportedNotices.length > 0 && (
            <>
              <h3>
                {locale === 'tr'
                  ? 'Kapsam Dışı / Desteklenmeyen Durumlar'
                  : 'Unsupported / Out-of-Scope Cases'}
              </h3>
              <ul className="preview-list">
                {result.unsupportedNotices.map((n, idx) => (
                  <li key={`${n.reason}-${idx}`} className="small">
                    <span className="mono">[{translate(locale, `trResult.notice.${n.reason}`)}]</span>{' '}
                    {n.surface ? `"${n.surface}": ` : ''}
                    {presenter.notice(n)}
                  </li>
                ))}
              </ul>
            </>
          )}

          <h3>{locale === 'tr' ? 'Sınırlamalar' : 'Limitations'}</h3>
          <ul className="preview-list">
            {result.limitations.map((lim, idx) => (
              <li key={idx} className="small">
                {presenter.limitation(lim)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {activeTab === 'export' && (
        <div className="panel stack-md">
          <h3>
            {locale === 'tr'
              ? 'Yerel Danışma Raporu Dışa Aktarım'
              : 'Local Advisory Report Export'}
          </h3>
          <p className="muted small">
            {locale === 'tr'
              ? 'Varsayılan rapor tam ham girdi metnini ve çevresel bağlamı dışlar; ancak yakalanan eşleşen yüzey dizilerini (observedSurface), gerekçeleri ve hipotez satırlarını içerir. Kanonik yedeklerle uyumlu değildir.'
              : 'Default reports omit full raw source text and surrounding context, while still including matched surface substrings (observedSurface), rationales, and morphology/discovery rows. Incompatible with canonical backups.'}
          </p>

          <div className="stack-sm">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={includeExcerpts}
                onChange={(e) => onToggleIncludeExcerpts(e.target.checked)}
              />
              <span>
                {locale === 'tr'
                  ? 'Sınırlı bağlam kesitleri (±48 karakter) ekle'
                  : 'Include bounded context excerpts (±48 chars)'}
              </span>
            </label>
            {includeExcerpts && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={excerptConsent}
                  onChange={(e) => onToggleExcerptConsent(e.target.checked)}
                />
                <span>
                  {locale === 'tr'
                    ? 'Metnin sentetik test girdisi olduğunu onaylıyorum (G4 NOT READY)'
                    : 'I confirm the analyzed text is synthetic test input (G4 NOT READY)'}
                </span>
              </label>
            )}
          </div>

          {exportError && (
            <div className="banner banner-error" role="alert">
              {exportError}
            </div>
          )}
          {exportNotice && (
            <div className="banner banner-success" role="status" data-testid="tr-export-notice">
              {exportNotice}
            </div>
          )}

          <div className="row-inline">
            {(['json', 'csv', 'markdown', 'txt'] as const).map((fmt) => (
              <button
                key={fmt}
                type="button"
                className={fmt === 'json' ? 'btn btn-primary' : 'btn'}
                data-testid={`tr-export-${fmt}-btn`}
                disabled={result.incomplete}
                onClick={() => onExport(fmt)}
              >
                {locale === 'tr' ? `${fmt.toUpperCase()} İndir` : `Download ${fmt.toUpperCase()}`}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
