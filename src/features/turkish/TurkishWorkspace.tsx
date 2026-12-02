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
  type TurkishCandidateKind,
  type TurkishCombinedSpanItem,
  type TurkishDocumentFormat,
} from '@/domain/turkish-analysis';
import {
  TurkishSessionController,
  type TurkishControllerState,
} from './turkish-controller';

type UiLocale = 'tr' | 'en';
type ResultTab =
  | 'combined'
  | 'exact'
  | 'morphology'
  | 'unknown'
  | 'glossary'
  | 'coverage'
  | 'export';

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

function kindBadge(kind: TurkishCandidateKind, locale: UiLocale): { cls: string; label: string } {
  if (kind === 'exact-registered') {
    return { cls: 'tag tag-indigo', label: locale === 'tr' ? 'Kesin Kayıtlı' : 'Exact Registered' };
  }
  if (kind === 'morphology-hypothesis') {
    return { cls: 'tag tag-amber', label: locale === 'tr' ? 'Ek Hipotezi' : 'Morph Hypothesis' };
  }
  return { cls: 'tag tag-accent', label: locale === 'tr' ? 'Yeni Aday' : 'Unknown Candidate' };
}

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
      <main className="workspace-container stack-md" lang={locale}>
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
          <section className="stack-md" data-testid="tr-results-section">
            {state.result.incomplete && (
              <div className="banner banner-warning" role="alert" data-testid="tr-incomplete-banner">
                <strong>
                  {locale === 'tr' ? 'Eksik Analiz (Üst Sınır):' : 'Incomplete Analysis (Cap Reached):'}
                </strong>{' '}
                {state.result.incompleteReason}{' '}
                {locale === 'tr'
                  ? 'Eksik sonuçlar dışa aktarılamaz.'
                  : 'Incomplete results cannot be exported.'}
              </div>
            )}

            <div className="metrics-strip">
              <div className="metric-chip">
                <strong>{state.result.exactMatches.length}</strong>
                <span>{locale === 'tr' ? 'Kesin Eşleşme' : 'Exact Matches'}</span>
              </div>
              <div className="metric-chip">
                <strong>{state.result.morphologyHypotheses.length}</strong>
                <span>{locale === 'tr' ? 'Ek Hipotezi' : 'Morph Hypotheses'}</span>
              </div>
              <div className="metric-chip">
                <strong>{state.result.unknownCandidates.length}</strong>
                <span>{locale === 'tr' ? 'Bilinmeyen Aday' : 'Unknown Candidates'}</span>
              </div>
              <div className="metric-chip">
                <strong>{state.result.uniqueSpanCount}</strong>
                <span>{locale === 'tr' ? 'Benzersiz Aralık' : 'Unique Spans'}</span>
              </div>
              <div className="metric-chip">
                <strong>{state.result.unsupportedNotices.length}</strong>
                <span>{locale === 'tr' ? 'Kapsam Dışı Uyarı' : 'Unsupported Notices'}</span>
              </div>
            </div>

            {/* Source Context + Selected Span Inspector */}
            <div className="workbench-grid">
              <div className="panel stack-sm">
                <div className="panel-header" style={{ marginBottom: 0 }}>
                  <h3>
                    {locale === 'tr' ? 'Özgün Metin Bağlamı (UTF-16 Tam Aralık)' : 'Exact UTF-16 Source Context'}
                  </h3>
                  {selectedItem && (
                    <span className="tag tag-mono">
                      [{selectedItem.start}, {selectedItem.end}) · &ldquo;{selectedItem.surface}&rdquo;
                    </span>
                  )}
                </div>
                <HighlightedSourceBox text={state.text} selected={selectedItem} locale={locale} />
              </div>

              <div className="panel stack-sm">
                <h3>{locale === 'tr' ? 'Seçili Öğe Ayrıntısı' : 'Selected Item Detail'}</h3>
                {selectedItem ? (
                  <div className="stack-sm">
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
                      {selectedItem.rationale}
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

            {/* Tabs */}
            <div className="tabs" role="tablist" aria-label="Turkish analysis views">
              {(
                [
                  ['combined', locale === 'tr' ? `Birleştirilmiş (${state.result.combinedSpans.length})` : `Combined (${state.result.combinedSpans.length})`],
                  ['exact', locale === 'tr' ? `Kesin (${state.result.exactMatches.length})` : `Exact (${state.result.exactMatches.length})`],
                  ['morphology', locale === 'tr' ? `Ek Hipotezleri (${state.result.morphologyHypotheses.length})` : `Morphology (${state.result.morphologyHypotheses.length})`],
                  ['unknown', locale === 'tr' ? `Yeni Adaylar (${state.result.unknownCandidates.length})` : `Unknown (${state.result.unknownCandidates.length})`],
                  ['glossary', locale === 'tr' ? `Sözlükçe (${state.result.scopedGlossary.length})` : `Glossary (${state.result.scopedGlossary.length})`],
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
                  onClick={() => setActiveTab(tabId)}
                >
                  {label}
                </button>
              ))}
            </div>

            {activeTab === 'combined' && (
              <div className="panel stack-md">
                <div className="toolbar" style={{ marginBottom: 0 }}>
                  <div className="field field-grow">
                    <label htmlFor="tr-surface-filter">{t.searchLabel}</label>
                    <input
                      id="tr-surface-filter"
                      className="input"
                      value={surfaceFilter}
                      onChange={(e) => {
                        setSurfaceFilter(e.target.value);
                        setPage(1);
                      }}
                      placeholder="Örn: periodontal, p53, CD4+"
                    />
                  </div>
                  <div className="row-inline">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      ←
                    </button>
                    <span className="small muted">
                      {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    >
                      →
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
                        return (
                          <tr
                            key={item.spanKey}
                            className={selectedItem?.spanKey === item.spanKey ? 'row-selected' : undefined}
                            onClick={() => controller.setSelectedSpanKey(item.spanKey)}
                          >
                            <td>
                              <button
                                type="button"
                                className="btn btn-sm btn-subtle mono"
                                onClick={() => controller.setSelectedSpanKey(item.spanKey)}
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
                            <td className="small">{item.rationale}</td>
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
                      {state.result.exactMatches.map((m) => (
                        <tr key={m.id} onClick={() => controller.setSelectedSpanKey(`${m.start}:${m.end}`)}>
                          <td className="mono">{m.surface}</td>
                          <td className="mono small">{m.conceptIds.join(', ')}</td>
                          <td className="small">{m.languageLabels.join(', ')}</td>
                          <td className="mono small">[{m.start}, {m.end})</td>
                          <td className="small">{m.rationale}</td>
                        </tr>
                      ))}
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
                        <th>{locale === 'tr' ? 'Aday Kök & Ek Zinciri' : 'Candidate Base & Suffix Chain'}</th>
                        <th>{locale === 'tr' ? 'Uyum Kuralı' : 'Harmony Rule'}</th>
                        <th>{locale === 'tr' ? 'Çakışma' : 'Overlap'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.result.morphologyHypotheses.map((h) => (
                        <tr key={h.id} onClick={() => controller.setSelectedSpanKey(`${h.start}:${h.end}`)}>
                          <td className="mono">{h.surface}</td>
                          <td className="small">
                            {h.analyses
                              .map((a) => `${a.baseText} (+${a.suffixChain.join('-')})`)
                              .join(' · ')}
                          </td>
                          <td className="mono small">
                            {h.analyses.map((a) => `${a.ruleId} [${a.harmonyCheck}]`).join('; ')}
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
                      ))}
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
                      {state.result.unknownCandidates.slice(0, 100).map((u) => (
                        <tr key={u.id} onClick={() => controller.setSelectedSpanKey(`${u.start}:${u.end}`)}>
                          <td className="mono">{u.surface}</td>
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
                          <td className="small">{u.rationale}</td>
                        </tr>
                      ))}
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
                {state.result.scopedGlossary.length === 0 ? (
                  <p className="muted small">
                    {locale === 'tr'
                      ? 'Bu metinde kanonik sözlükten gözlenen kavram yok.'
                      : 'No registered canonical concepts were observed in this text.'}
                  </p>
                ) : (
                  <div className="concept-list">
                    {state.result.scopedGlossary.map((g) => (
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
                              <strong>{e.text}</strong> ({e.languageLabel} · {e.role})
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
                      {state.result.coverage.map((c) => (
                        <tr key={c.stage}>
                          <td className="mono small">{c.stage}</td>
                          <td className="mono small">{c.status}</td>
                          <td className="mono small">{c.itemCount}</td>
                          <td className="small">{c.summary}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {state.result.unsupportedNotices.length > 0 && (
                  <>
                    <h3>
                      {locale === 'tr'
                        ? 'Kapsam Dışı / Desteklenmeyen Durumlar'
                        : 'Unsupported / Out-of-Scope Cases'}
                    </h3>
                    <ul className="preview-list">
                      {state.result.unsupportedNotices.map((n, idx) => (
                        <li key={`${n.reason}-${idx}`} className="small">
                          <span className="mono">[{n.reason}]</span>{' '}
                          {n.surface ? `"${n.surface}": ` : ''}
                          {n.message}
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                <h3>{locale === 'tr' ? 'Sınırlamalar' : 'Limitations'}</h3>
                <ul className="preview-list">
                  {state.result.limitations.map((lim, idx) => (
                    <li key={idx} className="small">
                      {lim}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {activeTab === 'export' && (
              <div className="panel stack-md">
                <h3>{locale === 'tr' ? 'Yerel Danışma Raporu Dışa Aktarım' : 'Local Advisory Report Export'}</h3>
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
                      onChange={(e) => setIncludeExcerpts(e.target.checked)}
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
                        onChange={(e) => setExcerptConsent(e.target.checked)}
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
                      disabled={state.result?.incomplete}
                      onClick={() => handleExport(fmt)}
                    >
                      {locale === 'tr' ? `${fmt.toUpperCase()} İndir` : `Download ${fmt.toUpperCase()}`}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </>
  );
}
