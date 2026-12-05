'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import { listLibrary } from '@/application/library';
import type { TurkishExportFormat } from '@/application/turkish-export';
import { AppHeader } from '@/components/AppHeader';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import type { LibrarySnapshot } from '@/domain/schema';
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

type UiLocale = 'tr' | 'en';
type ResultTab = TurkishResultTab;

const PAGE_SIZE = 25;

const COPY = {
  tr: {
    eyebrow: 'TÜRKÇE VE KARMA TERMİNOLOJİ ANALİZİ (WP07 · B1-05)',
    title: 'Türkçe Analiz ve Aday Keşfi Çalışma Alanı',
    subtitle:
      'Tarayıcı içi deterministik Türkçe/karma kesin terim eşleştirme, gözden geçirilmiş sözlüksel sınıflandırma gerektiren sınırlı ek hipotezleri (tr-morph-v3) ve boş sözlükle çalışan aday keşfi. Tüm analizler oturum içi ve salt okunurdur.',
    backExchange: 'Dışa Aktarım & Kurtarma (/exchange)',
    openLibrary: 'Kanonik Kütüphane (/library)',
    bannerTitle: 'Oturum İçi Danışma Analizi — Kanonik Yazma Yok:',
    bannerBody:
      'Gözden geçirilmiş sözlüksel sınıflandırma gerektiren sınırlı ek tablosu (tr-morph-v3; 3. tekil iyelik tamlaması ekleri, korumalı terim salt okunur tanıma ve doğrulanmış ünsüz yumuşaması dahil) tam Türkçe biçimbirim çözümleyici (Zemberek/TRmorph) veya POS etiketleyici değildir. Kök tahmini otomatik kütüphaneye yazılmaz ve yenilemede temizlenir (G4 NOT READY · G5 NOT ESTABLISHED · DOCX Dışlandı).',
    termbaseHeading: 'Kanonik Terim Kaynağı (Salt Okunur)',
    useDemo: 'Sentetik TR/Karma Terimbank Yükle (Oturum)',
    useBrowserLib: 'Tarayıcı Kütüphanesine Dön',
    loadFixture: 'Sentetik TR/Karma Fikstür Yükle',
    modeLabel: 'Dil Modu',
    modeTr: 'Yalnızca Türkçe (tr + ortak)',
    modeMixed: 'Karma (TR + EN + Bilimsel Semboller)',
    formatLabel: 'Belge Biçimi',
    formatMd: 'Markdown (.md — kod/URL dışlanır)',
    formatTxt: 'Düz Metin (.txt)',
    textLabel: 'Türkçe veya Karma Bilimsel Metin (Oturum İçi)',
    morphToggle: 'Gözden geçirilmiş sınıflandırmayla sınırlı ek hipotezleri üret (tr-morph-v3)',
    unknownToggle: 'Bilinmeyen yüzey aday keşfini çalıştır (≤5 belirteç, boş sözlükle uyumlu)',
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
    eyebrow: 'TURKISH & MIXED TERMINOLOGY ANALYSIS (WP07 · B1-05)',
    title: 'Turkish Analysis & Candidate Discovery Workspace',
    subtitle:
      'Browser-local deterministic Turkish/mixed exact term matching, bounded suffix hypotheses gated by reviewed lexical classification (tr-morph-v3), and empty-lexicon candidate discovery. Session-only and read-only.',
    backExchange: 'Export & Recovery (/exchange)',
    openLibrary: 'Canonical Library (/library)',
    bannerTitle: 'Session-Only Advisory Analysis — Zero Canonical Writes:',
    bannerBody:
      'The bounded suffix table (tr-morph-v3; reviewed lexical classification is required for morphology hypotheses, with protected-term read-only recognition and validated consonant softening) is NOT a full Turkish morphological analyzer (Zemberek/TRmorph) or POS tagger. Guessed stems never write to IndexedDB and clear on reload (G4 NOT READY · G5 NOT ESTABLISHED · DOCX Excluded).',
    termbaseHeading: 'Canonical Termbase Source (Read-Only)',
    useDemo: 'Load Synthetic TR/Mixed Termbase (Session)',
    useBrowserLib: 'Use Browser Canonical Library',
    loadFixture: 'Load Synthetic TR/Mixed Fixture',
    modeLabel: 'Language Mode',
    modeTr: 'Turkish Only (tr + shared)',
    modeMixed: 'Mixed (TR + EN + Scientific Symbols)',
    formatLabel: 'Document Format',
    formatMd: 'Markdown (.md — excludes code/URLs)',
    formatTxt: 'Plain Text (.txt)',
    textLabel: 'Turkish or Mixed Scientific Text (Session-Only)',
    morphToggle: 'Generate bounded suffix hypotheses with reviewed classification (tr-morph-v3)',
    unknownToggle: 'Run unknown surface candidate discovery (≤5 tokens, empty-lexicon safe)',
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

  const [locale, setLocale] = useState<UiLocale>('tr');
  const [state, setState] = useState<TurkishControllerState>(() => controller.getState());
  const [browserSnapshot, setBrowserSnapshot] = useState<LibrarySnapshot | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ResultTab>('combined');
  const [surfaceFilter, setSurfaceFilter] = useState('');
  const [page, setPage] = useState(1);

  const [includeExcerpts, setIncludeExcerpts] = useState(false);
  const [excerptConsent, setExcerptConsent] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const t = COPY[locale];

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

  // Read-only browser IndexedDB snapshot load (ZERO writes!)
  useEffect(() => {
    let active = true;
    const loadReadOnly = async () => {
      try {
        const repo = getBrowserLibraryRepository();
        const loaded = await listLibrary(repo);
        if (!active) return;
        setBrowserSnapshot(loaded);
        controller.setCanonicalSnapshot(loaded);
        setLibraryError(null);
      } catch (err) {
        if (!active) return;
        setLibraryError(
          err instanceof Error ? err.message : 'Yerel IndexedDB kütüphanesi okunamadı.',
        );
      }
    };
    void loadReadOnly();
    return () => {
      active = false;
    };
  }, [controller]);

  const digest = state.result?.inputDigest ?? null;
  useEffect(() => {
    setPage(1);
    setExportNotice(null);
    setExportError(null);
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
      setExportNotice(
        locale === 'tr'
          ? `"${report.filename}" tarayıcı indirmesi için hazırlandı (${report.byteLength.toLocaleString('en-US')} bayt).`
          : `Prepared "${report.filename}" for download (${report.byteLength.toLocaleString('en-US')} bytes).`,
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Rapor dışa aktarılamadı.');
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
          <div className="row-inline">
            <div className="tabs" role="tablist" aria-label="Workspace language toggle">
              <button
                type="button"
                role="tab"
                aria-selected={locale === 'tr'}
                className="tab-btn"
                data-testid="tr-locale-tr"
                onClick={() => setLocale('tr')}
              >
                Türkçe (TR)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={locale === 'en'}
                className="tab-btn"
                data-testid="tr-locale-en"
                onClick={() => setLocale('en')}
              >
                English (EN)
              </button>
            </div>
            <Link href="/library" className="btn" data-testid="tr-nav-library-link">
              {t.openLibrary}
            </Link>
            <Link href="/exchange" className="btn" data-testid="tr-nav-exchange-link">
              {t.backExchange}
            </Link>
          </div>
        </div>

        <div className="banner banner-warning" role="note" data-testid="tr-boundary-banner">
          <strong>{t.bannerTitle}</strong> {t.bannerBody}
        </div>

        {libraryError && (
          <div className="banner banner-error" role="alert">
            <strong>IndexedDB:</strong> {libraryError}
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
                    ? locale === 'tr'
                      ? 'Sentetik TR/Karma Terimbank (Oturum)'
                      : 'Synthetic TR/Mixed Termbase (Session)'
                    : locale === 'tr'
                      ? `Tarayıcı Kütüphanesi (Rev ${state.canonicalSnapshot?.libraryRevision ?? 0})`
                      : `Browser Canonical Library (Rev ${state.canonicalSnapshot?.libraryRevision ?? 0})`}
                </h2>
              </div>
              <span className="tag tag-mono" data-testid="tr-expr-count-tag">
                {state.canonicalSnapshot?.expressions.length ?? 0}{' '}
                {locale === 'tr' ? 'ifade' : 'expr'}
              </span>
            </div>

            <div className="row-inline">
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
                onClick={() => controller.loadSyntheticMarkdownFixture()}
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
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={state.includeUnknownDiscovery}
                  onChange={(e) => controller.setIncludeUnknownDiscovery(e.target.checked)}
                />
                <span>{t.unknownToggle}</span>
              </label>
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
                  Use shared document ({documentContext.source.parsedDocument.text.length.toLocaleString('en-US')} UTF-16 chars)
                </button>
                <button type="button" className="button button-ghost" onClick={() => documentContext.clear('source')}>Clear shared context</button>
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
                placeholder="Örn: periodontal bağın, CD4+ ve p53 değerlendirildi..."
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
                  onClick={() => controller.clearSession(browserSnapshot)}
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
            exportError={exportError}
            exportNotice={exportNotice}
            onExport={handleExport}
          />
        )}
      </main>
    </>
  );
}
