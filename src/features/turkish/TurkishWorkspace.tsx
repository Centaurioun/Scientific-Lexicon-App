'use client';

import { ContextualHelp } from '@/components/ContextualHelp';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TurkishExportFormat } from '@/application/turkish-export';
import { AppHeader } from '@/components/AppHeader';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { useCanonicalSnapshotSync } from '@/features/library/useCanonicalSnapshotSync';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import {
  TURKISH_LIMITS,
  type TurkishAnalysisMode,
  type TurkishDocumentFormat,
} from '@/domain/turkish-analysis';
import {
  TurkishSessionController,
  type TurkishControllerState,
} from './turkish-controller';
import { TurkishResultsSection, type TurkishResultTab } from './TurkishResultsPanels';
import { formatTurkishResultCopy } from './turkish-result-copy';
import type { UiMessageKey } from '@/features/ui-locale/locale-catalog';

type ResultTab = TurkishResultTab;

const PAGE_SIZE = 25;

const COPY = {
  tr: {
    eyebrow: 'TÜRKÇE SÖZCÜK ANALİZİ',
    title: 'Türkçe Sözcük Analizi',
    subtitle:
      'Tarayıcı içi deterministik Türkçe/karma kesin terim eşleştirme, gözden geçirilmiş sözlüksel sınıflandırma gerektiren sınırlı ek hipotezleri (tr-morph-v3) ve boş sözlükle çalışan aday keşfi. Tüm analizler oturum içi ve salt okunurdur.',
    backExchange: 'Dışa Aktarım & Kurtarma (/exchange)',
    openLibrary: 'Kanonik Kütüphane (/library)',
    bannerTitle: 'Oturum İçi Danışma Analizi — Kanonik Yazma Yok:',
    bannerBody:
      'Yalnızca test örnekleri. Tam Türkçe biçimbirim çözümleyici veya sözcük türü etiketleyici değildir. Ek hipotezleri incelenmiş sözcüksel sınıflandırma gerektirir. Kök tahminleri otomatik kaydedilmez; sayfa yenilendiğinde temizlenir. DOCX desteklenmiyor.',
    termbaseHeading: 'Terminoloji kaynağı',
    useDemo: 'Örnek terminolojiyi kullan',
    useBrowserLib: 'Kayıtlı terimlere dön',
    loadFixture: 'Örnek metin yükle',
    modeLabel: 'Dil Modu',
    modeTr: 'Yalnızca Türkçe (tr + ortak)',
    modeMixed: 'Karma (TR + EN + Bilimsel Semboller)',
    formatLabel: 'Belge Biçimi',
    formatMd: 'Markdown (.md — kod/URL dışlanır)',
    formatTxt: 'Düz Metin (.txt)',
    textLabel: 'Türkçe veya Karma Bilimsel Metin (Oturum İçi)',
    morphToggle: 'Sınırlı ek hipotezlerini göster',
    unknownToggle: 'Kayıtlı olmayan ifade adaylarını göster',
    mixedEnToggle: 'Karma modda İngilizce kesin eşleşmeleri tara',
    runBtn: 'Türkçe Analizi Çalıştır',
    runningBtn: 'Analiz Çalışıyor…',
    cancelBtn: 'İptal',
    clearBtn: 'Oturumu Temizle',
    searchLabel: 'Gözlenen Yüzeye Göre Süz',
    emptyTitle: 'Henüz analiz çalıştırılmadı',
    emptyBody:
      'Türkçe veya karma bir bilimsel metin yapıştırın ya da sentetik fikstürü yükleyip analizi çalıştırın. Kesin eşleşmeler, ek hipotezleri ve yeni adaylar ayrı katmanlar halinde sunulur.',
  },
  en: {
    eyebrow: 'TURKISH WORD ANALYSIS',
    title: 'Turkish Word Analysis',
    subtitle:
      'Browser-local deterministic Turkish/mixed exact term matching, bounded suffix hypotheses gated by reviewed lexical classification (tr-morph-v3), and empty-lexicon candidate discovery. Session-only and read-only.',
    backExchange: 'Export & Recovery (/exchange)',
    openLibrary: 'Canonical Library (/library)',
    bannerTitle: 'Session-Only Advisory Analysis — Zero Canonical Writes:',
    bannerBody:
      'Test examples only. This is not a full Turkish morphological analyzer or POS tagger. Suffix hypotheses require reviewed lexical classification. Guessed stems are never saved automatically and clear on reload. DOCX is not supported.',
    termbaseHeading: 'Terminology source',
    useDemo: 'Use example terminology',
    useBrowserLib: 'Use your saved terms',
    loadFixture: 'Load example text',
    modeLabel: 'Language Mode',
    modeTr: 'Turkish Only (tr + shared)',
    modeMixed: 'Mixed (TR + EN + Scientific Symbols)',
    formatLabel: 'Document Format',
    formatMd: 'Markdown (.md — excludes code/URLs)',
    formatTxt: 'Plain Text (.txt)',
    textLabel: 'Turkish or Mixed Scientific Text (Session-Only)',
    morphToggle: 'Show bounded suffix hypotheses',
    unknownToggle: 'Show unregistered surface candidates',
    mixedEnToggle: 'Scan English exact registered expressions in Mixed mode',
    runBtn: 'Run Turkish Analysis',
    runningBtn: 'Analyzing…',
    cancelBtn: 'Cancel',
    clearBtn: 'Clear Session',
    searchLabel: 'Filter Observed Surface',
    emptyTitle: 'No Turkish analysis run yet',
    emptyBody:
      'Paste Turkish or mixed scientific text, or load the synthetic fixture and run analysis. Exact matches, suffix hypotheses, and unknown surface candidates are reported separately.',
  },
} as const;

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TurkishWorkspace() {
  const documentContext = useDocumentContext();
  const controllerRef = useRef<TurkishSessionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new TurkishSessionController();
  }
  const controller = controllerRef.current;

  const { locale,t:ui } = useUiLocale();
  const [state, setState] = useState<TurkishControllerState>(() => controller.getState());
  const [lexiconUpdatedRevision, setLexiconUpdatedRevision] = useState<number | null>(null);

  const [activeTab, setActiveTab] = useState<ResultTab>('combined');
  const [surfaceFilter, setSurfaceFilter] = useState('');
  const [page, setPage] = useState(1);

  const [includeExcerpts, setIncludeExcerpts] = useState(false);
  const [excerptConsent, setExcerptConsent] = useState(false);
  const [exportNotice, setExportNotice] = useState<{ filename: string; byteLength: number } | null>(null);
  const [exportError, setExportError] = useState<UiMessageKey | null>(null);

  const t = COPY[locale];

  const globalSearch = useOptionalGlobalSearch();
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!globalSearch) return;
    return globalSearch.registerUnsavedGuard({
      id: 'turkish-workspace',
      route: '/turkish',
      hasUnsavedChanges: () => stateRef.current.text.trim().length > 0,
      summary: () =>
        'Turkish Word Analysis has active session manuscript text in memory.',
    });
  }, [globalSearch]);

  useEffect(() => {
    controller.activate();
    const unsub = controller.subscribe(() => {
      setState(controller.getState());
    });
    return () => {
      unsub();
      controller.dispose();
    };
  }, [controller]);

  // Read-only browser IndexedDB snapshot sync (ZERO writes!)
  const {
    snapshot: browserSnapshot,
    loading: libraryLoading,
    error: libraryError,
    stale: libraryStale,
    refresh: refreshCanonicalSnapshot,
  } = useCanonicalSnapshotSync({
    defaultErrorMessage: 'Yerel IndexedDB kütüphanesi okunamadı.',
    onSnapshot: ({ snapshot: loaded, changed }) => {
      const prevState = controller.getState();
      const hadSavedResultOrInFlight =
        (prevState.result !== null || prevState.status === 'running') &&
        !prevState.usingSyntheticDemoSnapshot;
      controller.setCanonicalSnapshot(loaded);
      if (changed && hadSavedResultOrInFlight) {
        setLexiconUpdatedRevision(loaded.libraryRevision);
      }
    },
  });

  const digest = state.result?.inputDigest ?? null;
  useEffect(() => {
    setPage(1);
    setExportNotice(null);
    setExportError(null);
    if (digest !== null) {
      setLexiconUpdatedRevision(null);
    }
  }, [digest]);

  const filteredCombined = useMemo(() => {
    if (!state.result) return [];
    const q = surfaceFilter.trim().toLocaleLowerCase('tr');
    return state.result.combinedSpans.filter((item) => {
      if (!q) return true;
      return item.surface.toLocaleLowerCase('tr').includes(q);
    });
  }, [state.result, surfaceFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredCombined.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredCombined.slice(start, start + PAGE_SIZE);
  }, [filteredCombined, safePage]);

  const selectedItem = useMemo(() => {
    if (!state.result) return null;
    if (!state.selectedSpanKey) return state.result.combinedSpans[0] ?? null;
    return (
      state.result.combinedSpans.find((i) => i.spanKey === state.selectedSpanKey) ??
      state.result.combinedSpans[0] ??
      null
    );
  }, [state.result, state.selectedSpanKey]);

  const handleExport = (format: TurkishExportFormat) => {
    setExportError(null);
    setExportNotice(null);
    try {
      const report = controller.buildExport(format, includeExcerpts, excerptConsent);
      triggerDownload(report.content, report.filename, report.mimeType);
      setExportNotice({ filename: report.filename, byteLength: report.byteLength });
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setExportError(message === 'Dışa aktarılacak güncel bir analiz sonucu yok. Önce analizi çalıştırın.'
        ? 'trResult.exportNoResult'
        : message === 'Rapor içerisine sınırlı bağlam kesitleri eklemek için açık sentetik veri onayı gereklidir.'
          ? 'trResult.exportConsent'
          : message.startsWith('Eksik (incomplete) analiz raporu dışa aktarılamaz (')
            ? 'trResult.exportIncomplete'
            : 'trResult.exportFailed');
    }
  };

  return (
    <>
      <AppHeader revision={browserSnapshot?.libraryRevision ?? null} />
      <main className="workspace-container stack-md turkish-workspace" lang={locale}>
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">{t.eyebrow}</p>
            <h1>{t.title}</h1>
            <p className="muted small">{t.subtitle}</p>
          </div>
        </div>

        <div className="banner banner-warning" role="note" data-testid="tr-boundary-banner">
          <strong>{t.bannerTitle}</strong> {t.bannerBody}
          <details><summary>{ui('shell.details')}</summary>G4 NOT READY · G5 NOT ESTABLISHED · tr-morph-v3</details>
        </div>

        {(libraryError || libraryStale) && (
          <div className="banner banner-error" role="alert" data-testid="tr-lexicon-error-banner">
            <strong>IndexedDB:</strong> {libraryError ?? ui('lexiconSync.staleUnavailable')}
          </div>
        )}

        {lexiconUpdatedRevision !== null && (
          <div
            className="banner banner-info"
            role="status"
            data-testid="tr-lexicon-updated-banner"
          >
            <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span>
                {ui('lexiconSync.turkishUpdated').replace('{revision}', String(lexiconUpdatedRevision))}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setLexiconUpdatedRevision(null)}
              >
                {ui('qa.workspace.dismiss')}
              </button>
            </div>
          </div>
        )}

        <div className="panel small" data-testid="tr-analysis-scope-summary">
          {locale === 'tr' ? 'Arayüz dili: ' : 'Interface language: '}{locale === 'tr' ? 'Türkçe' : 'English'} · {locale === 'tr' ? 'Metin modu: ' : 'Text mode: '}{state.mode === 'mixed' ? t.modeMixed : t.modeTr} · {locale === 'tr' ? 'Geçici oturum, salt okunur' : 'Temporary session, read-only'}
        </div>
        {/* Controls & Input Workbench */}
        <section className="workbench-grid-equal">
          <div className="panel stack-md">
            <div className="panel-header" style={{ marginBottom: 0 }}>
              <div>
                <p className="status-label">1. {t.termbaseHeading}</p>
                <h2>
                  {state.usingSyntheticDemoSnapshot
                    ? ui('qa.exampleTerms')
                    : ui('qa.savedTerms')}
                </h2>
              </div>
              <div className="row-inline">
                {browserSnapshot && (
                  <span className="tag tag-mono" data-testid="tr-canonical-revision-tag">
                    Rev {browserSnapshot.libraryRevision}
                  </span>
                )}
                <span className="tag tag-mono" data-testid="tr-expr-count-tag">
                  {state.canonicalSnapshot?state.canonicalSnapshot.expressions.length+' '+(locale==='tr'?'ifade':'expr'):ui('qa.unavailable')}
                </span>
              </div>
            </div>

            <div className="row-inline" style={{ flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn"
                data-testid="tr-refresh-lexicon-btn"
                disabled={libraryLoading}
                onClick={() => void refreshCanonicalSnapshot()}
              >
                {libraryLoading ? ui('lexiconSync.refreshing') : ui('lexiconSync.refresh')}
              </button>
              {!state.usingSyntheticDemoSnapshot ? (
                <button
                  type="button"
                  className="btn"
                  data-testid="tr-enable-demo-btn"
                  onClick={() => controller.enableSyntheticDemoTermbase(browserSnapshot)}
                >
                  {t.useDemo}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  data-testid="tr-disable-demo-btn"
                  onClick={() => controller.disableSyntheticDemoTermbase(browserSnapshot)}
                >
                  {t.useBrowserLib}
                </button>
              )}
              <button
                type="button"
                className="btn btn-subtle"
                data-testid="tr-load-fixture-btn"
                onClick={() => {if(state.text.trim()&&!window.confirm(ui('qa.replaceSingle')))return;controller.loadSyntheticMarkdownFixture();}}
              >
                {t.loadFixture}
              </button>
            </div>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="tr-mode-select">{t.modeLabel}</label>
                <select
                  id="tr-mode-select"
                  className="select"
                  value={state.mode}
                  onChange={(e) => controller.setMode(e.target.value as TurkishAnalysisMode)}
                >
                  <option value="mixed">{t.modeMixed}</option>
                  <option value="tr">{t.modeTr}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="tr-format-select">{t.formatLabel}</label>
                <select
                  id="tr-format-select"
                  className="select"
                  value={state.format}
                  onChange={(e) => controller.setFormat(e.target.value as TurkishDocumentFormat)}
                >
                  <option value="markdown">{t.formatMd}</option>
                  <option value="txt">{t.formatTxt}</option>
                </select>
              </div>
            </div>

            <div className="stack-sm">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={state.includeMorphologyHypotheses}
                  onChange={(e) => controller.setIncludeMorphologyHypotheses(e.target.checked)}
                />
                <span>{t.morphToggle}</span>
              </label>
              <ContextualHelp label={ui('tr.suffixHelp')} description={ui('tr.suffixBody')} example={ui('tr.suffixExample')}/>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={state.includeUnknownDiscovery}
                  onChange={(e) => controller.setIncludeUnknownDiscovery(e.target.checked)}
                />
                <span>{t.unknownToggle}</span>
              </label>
              <ContextualHelp label={ui('tr.unknownHelp')} description={ui('tr.unknownBody')} example={ui('tr.unknownExample')}/>
              {state.mode === 'mixed' && (
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={state.includeEnglishExactInMixed}
                    onChange={(e) => controller.setIncludeEnglishExactInMixed(e.target.checked)}
                  />
                  <span>{t.mixedEnToggle}</span>
                </label>
              )}
              {state.format === 'markdown' && (
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    data-testid="tr-enable-academic-md-toggle"
                    checked={state.enableAcademicMarkupExclusion}
                    onChange={(e) => controller.setEnableAcademicMarkupExclusion(e.target.checked)}
                  />
                  <span>
                    {locale === 'tr'
                      ? 'Akademik Markdown dışlama (md-academic-v1 — $...$, $$...$$, [@atıf] ve \\cite/\\ref komutlarını aday keşfinden dışla)'
                      : 'Opt-in academic Markdown exclusion (md-academic-v1 — exclude $...$, $$...$$, [@cite], and \\cite/\\ref from discovery)'}
                  </span>
                </label>
              )}
            </div>
          </div>

          <div className="panel stack-md">
            {documentContext.source && (
              <div className="row-inline">
                <button type="button" className="button button-secondary" onClick={() => { controller.setFormat(documentContext.source!.parsedDocument.format as TurkishDocumentFormat); controller.setText(documentContext.source!.parsedDocument.text); }}>
                  {ui('closure.turkish.shared').replace('{count}', String(documentContext.source.parsedDocument.text.length.toLocaleString(locale)))}
                </button>
                <button type="button" className="button button-ghost" onClick={() => documentContext.clear('source')}>{ui('closure.turkish.clear')}</button>
              </div>
            )}
            <div className="field">
              <label htmlFor="tr-text-input">{t.textLabel}</label>
              <textarea
                id="tr-text-input"
                className="textarea textarea-mono"
                rows={9}
                data-testid="tr-text-input"
                value={state.text}
                onChange={(e) => controller.setText(e.target.value)}
                placeholder={ui('closure.turkish.example')}
              />
            </div>

            <div className="row-inline" style={{ justifyContent: 'space-between' }}>
              <span className="muted small">
                {state.text.length.toLocaleString('en-US')} /{' '}
                {TURKISH_LIMITS.maxInputUtf16Chars.toLocaleString('en-US')} UTF-16 ·{' '}
                {locale === 'tr'
                  ? 'Salt okunur: eklenen hiçbir terim otomatik kaydedilmez'
                  : 'Read-only: no automatic canonical writes'}
              </span>
              <div className="row-inline">
                {state.status === 'running' && (
                  <button
                    type="button"
                    className="btn"
                    data-testid="tr-cancel-btn"
                    onClick={() => controller.cancelAnalysis()}
                  >
                    {t.cancelBtn}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-subtle"
                  data-testid="tr-clear-btn"
                  onClick={() => {
                    setLexiconUpdatedRevision(null);
                    controller.clearSession(browserSnapshot);
                  }}
                >
                  {t.clearBtn}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="tr-run-btn"
                  disabled={state.status === 'running' || state.text.trim().length === 0}
                  onClick={() => void controller.runAnalysis()}
                >
                  {state.status === 'running' ? t.runningBtn : t.runBtn}
                </button>
              </div>
            </div>

            {state.errorMessage && (
              <div className="banner banner-error" role="alert" data-testid="tr-error-banner">
                {state.errorMessage}
              </div>
            )}
          </div>
        </section>

        {/* Results or Empty State */}
        {!state.result ? (
          <section className="empty-state" data-testid="tr-empty-state">
            <h3>{t.emptyTitle}</h3>
            <p>{t.emptyBody}</p>
          </section>
        ) : (
          <TurkishResultsSection
            locale={locale}
            searchLabel={t.searchLabel}
            text={state.text}
            result={state.result}
            selectedItem={selectedItem}
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            surfaceFilter={surfaceFilter}
            onChangeSurfaceFilter={(val) => {
              setSurfaceFilter(val);
              setPage(1);
            }}
            safePage={safePage}
            totalPages={totalPages}
            onChangePage={setPage}
            pageItems={pageItems}
            onSelectSpanKey={(spanKey) => controller.setSelectedSpanKey(spanKey)}
            includeExcerpts={includeExcerpts}
            onToggleIncludeExcerpts={setIncludeExcerpts}
            excerptConsent={excerptConsent}
            onToggleExcerptConsent={setExcerptConsent}
            exportError={exportError ? ui(exportError) : null}
            exportNotice={exportNotice ? formatTurkishResultCopy(locale, 'trResult.exportPrepared', { filename: exportNotice.filename, bytes: exportNotice.byteLength.toLocaleString(locale) }) : null}
            onExport={handleExport}
          />
        )}
      </main>
    </>
  );
}
