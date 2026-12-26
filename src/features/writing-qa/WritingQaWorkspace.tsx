'use client';

import { ContextualHelp } from '@/components/ContextualHelp';
import { QaTestFileInput } from './QaTestFileInput';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import { groupQaFindingsBySpan } from '@/application/writing-qa-grouping';
import { useCanonicalSnapshotSync } from '@/features/library/useCanonicalSnapshotSync';
import type { WritingQaExportFormat } from '@/application/writing-qa-export';
import { AppHeader } from '@/components/AppHeader';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentQaEngineCopy } from './qa-result-copy';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { BilingualAlignmentPanel } from './BilingualAlignmentPanel';
import { WritingQaFindingsPanel } from './WritingQaFindingsPanel';
import { ContextualLlmAdvisoryPanel } from './ContextualLlmAdvisoryPanel';
import {
  WritingQaCoverageTabPanel,
  WritingQaExportTabPanel,
  WritingQaGlossaryTabPanel,
  WritingQaPhrasesTabPanel,
} from './WritingQaResultsPanels';
import {
  WRITING_QA_LIMITS,
  type QaCheckId,
  type QaDocumentFormat,
  type QaFinding,
  type QaFindingCategory,
  type QaFindingSeverity,
  type QaLanguage,
  type QaSectionScope,
  type QaSpan,
} from '@/domain/writing-qa';
import {
  WritingQaSessionController,
  type WritingQaControllerState,
} from './writing-qa-controller';

type ResultTab = 'findings' | 'glossary' | 'phrases' | 'coverage' | 'export';

const FINDINGS_PAGE_SIZE = 25;

const SECTION_OPTIONS: readonly { value: QaSectionScope; label: string }[] = [
  { value: 'all', label: 'All / Whole Manuscript' },
  { value: 'title', label: 'Title' },
  { value: 'abstract', label: 'Abstract' },
  { value: 'introduction', label: 'Introduction' },
  { value: 'methods', label: 'Methods' },
  { value: 'results', label: 'Results' },
  { value: 'discussion', label: 'Discussion' },
  { value: 'conclusion', label: 'Conclusion' },
  { value: 'acknowledgments', label: 'Acknowledgments' },
  { value: 'references', label: 'References' },
  { value: 'unknown', label: 'Unknown Section (All-scoped rules only)' },
];

const SINGLE_CHECK_LABELS: readonly { id: QaCheckId; label: string }[] = [
  { id: 'terminology-occurrences', label: 'Canonical terminology & protected spans' },
  { id: 'terminology-consistency', label: 'Variant consistency & ASCII case advisory' },
  { id: 'editorial-policy', label: 'WP05 literal editorial policy rules' },
  { id: 'phrase-consistency', label: 'WP05 phrasebank references & exact repetition' },
];

const BILINGUAL_CHECK_LABELS: readonly { id: QaCheckId; label: string }[] = [
  { id: 'bilingual-terminology', label: 'Paired EN/TR canonical terminology consistency' },
  { id: 'bilingual-surface-checks', label: 'Numeric, percentage & placeholder parity' },
];

function triggerBrowserDownload(content: string, filename: string, mimeType: string): void {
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

function HighlightedTextBox({
  text,
  span,
  label,
  testId,
}: {
  text: string;
  span: QaSpan | null;
  label: string;
  testId: string;
}) {
  if (!text) {
    return (
      <div className="source-context-box muted small" data-testid={testId}>
        <em>No text in {label}.</em>
      </div>
    );
  }
  if (!span || span.start < 0 || span.end > text.length || span.end <= span.start) {
    return (
      <div className="source-context-box reading-passage" data-testid={testId}>
        {text}
      </div>
    );
  }
  const before = text.slice(0, span.start);
  const exact = text.slice(span.start, span.end);
  const after = text.slice(span.end);

  return (
    <div className="source-context-box reading-passage" data-testid={testId}>
      {before}
      <mark className="occ-mark occ-ambiguous occ-active" data-testid="qa-highlighted-span">
        {exact}
      </mark>
      {after}
    </div>
  );
}

export function WritingQaWorkspace() {
  const { t,locale } = useUiLocale();
  const documentContext = useDocumentContext();
  const globalSearch = useOptionalGlobalSearch();
  const controllerRef = useRef<WritingQaSessionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new WritingQaSessionController();
  }
  const controller = controllerRef.current;

  const [state, setState] = useState<WritingQaControllerState>(() => controller.getState());
  const alignmentDraftRef=useRef(false);
  const [alignmentReset,setAlignmentReset]=useState(0);
  const [lexiconUpdatedRevision, setLexiconUpdatedRevision] = useState<number | null>(null);
  const [focusedSessionDocBanner, setFocusedSessionDocBanner] = useState<'qa.workspace.sourceFocus' | 'qa.workspace.targetFocus' | null>(null);

  // Policy portable upload state
  const [policyUploadConsent, setPolicyUploadConsent] = useState(false);
  const [policyStatusNotice, setPolicyStatusNotice] = useState<string | null>(null);
  const [policyError, setPolicyError] = useState<string | null>(null);

  // Results inspection state
  const [resultTab, setResultTab] = useState<ResultTab>('findings');
  const [findingsViewMode, setFindingsViewMode] = useState<'grouped' | 'table'>('grouped');
  const [categoryFilter, setCategoryFilter] = useState<QaFindingCategory | 'all'>('all');
  const [severityFilter, setSeverityFilter] = useState<QaFindingSeverity | 'all'>('all');
  const [findingsPage, setFindingsPage] = useState(1);

  // Export state
  const [includeExcerpts, setIncludeExcerpts] = useState(false);
  const [syntheticExcerptConsent, setSyntheticExcerptConsent] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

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

  useEffect(() => {
    const policy = state.loadedPolicy;
    documentContext.bindEditorialProfile(policy ? {
      profileId: policy.profileId,
      workspaceRevision: policy.workspaceRevision,
      policyDigest: policy.policyDigest,
    } : null);
  }, [documentContext, state.loadedPolicy]);

  const draftRef = useRef({ hasDraft: false });
  draftRef.current = {
    hasDraft:
      state.singleText.trim().length > 0 ||
      state.pairedSegments.some(
        (seg) => seg.sourceText.trim().length > 0 || seg.targetText.trim().length > 0,
      ),
  };

  // FC-B07: Register unsaved-state navigation guard for active Academic Studio draft text
  useEffect(() => {
    if (!globalSearch) return;
    return globalSearch.registerUnsavedGuard({
      id: 'writing-qa-workspace',
      route: '/writing-qa',
      hasUnsavedChanges: () => draftRef.current.hasDraft || alignmentDraftRef.current,
      summary: () =>
        'Academic Studio has active session manuscript text in memory.',
    });
  }, [globalSearch]);

  // FC-B07: Consume read-only Global Search focus intents for session documents
  const pendingFocusToken = globalSearch?.pendingFocusIntent?.token ?? null;
  useEffect(() => {
    if (!globalSearch || pendingFocusToken === null) return;
    const intent = globalSearch.consumeFocusIntent(
      (candidate) =>
        candidate.route === '/writing-qa' && (candidate.kind === 'session-document' ||
          (candidate.kind === 'workspace-route' && candidate.writingMode !== undefined)),
    );
    if (!intent) return;

    if (intent.kind === 'workspace-route' && intent.writingMode !== undefined) {
      controller.setMode(intent.writingMode);
      return;
    }

    if (intent.kind === 'session-document') {
      if (intent.role === 'target') {
        controller.setMode('bilingual-pair');
        setFocusedSessionDocBanner(
          'qa.workspace.targetFocus',
        );
      } else {
        setFocusedSessionDocBanner(
          'qa.workspace.sourceFocus',
        );
      }
    }
  }, [controller, globalSearch, pendingFocusToken]);

  const resetAlignment=()=>{alignmentDraftRef.current=false;setAlignmentReset(v=>v+1);};
  const captureSingleGuard=()=>{const before=controller.getState();return ()=>controller.getState()===before&&before.mode==='single-document';};
  const loadSingleExample=()=>{
    if(controller.getState().singleText.trim()&&!window.confirm(t('qa.replaceSingle')))return;
    controller.loadSyntheticSingleMarkdownFixture();
  };
  const loadPairExample=()=>{
    if((alignmentDraftRef.current||controller.getState().pairedSegments.length>0)&&!window.confirm(t('qa.replacePair')))return;
    resetAlignment();controller.loadSyntheticBilingualPairFixture();
  };

  // Read-only canonical snapshot sync from browser IndexedDB (ZERO writes!)
  const {
    snapshot: browserSnapshot,
    loading: libraryLoading,
    error: libraryLoadError,
    stale: libraryStale,
    refresh: refreshCanonicalSnapshot,
  } = useCanonicalSnapshotSync({
    defaultErrorMessage: 'Unable to read local canonical library.',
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

  // Reset pagination & export notices whenever result changes
  const resultDigest = state.result?.inputDigest ?? null;
  useEffect(() => {
    setFindingsPage(1);
    setExportNotice(null);
    setExportError(null);
    if (resultDigest !== null) {
      setLexiconUpdatedRevision(null);
    }
  }, [resultDigest]);

  const filteredFindings = useMemo(() => {
    if (!state.result) return [];
    return state.result.findings.filter((f) => {
      if (categoryFilter !== 'all' && f.category !== categoryFilter) return false;
      if (severityFilter !== 'all' && f.severity !== severityFilter) return false;
      return true;
    });
  }, [state.result, categoryFilter, severityFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredFindings.length / FINDINGS_PAGE_SIZE));
  const safePage = Math.min(findingsPage, totalPages);
  const pageFindings = useMemo(() => {
    const start = (safePage - 1) * FINDINGS_PAGE_SIZE;
    return filteredFindings.slice(start, start + FINDINGS_PAGE_SIZE);
  }, [filteredFindings, safePage]);

  const groupedPageFindings = useMemo(
    () => groupQaFindingsBySpan(pageFindings),
    [pageFindings],
  );

  const selectedFinding: QaFinding | null = useMemo(() => {
    if (!state.result) return null;
    if (!state.selectedFindingKey) return state.result.findings[0] ?? null;
    return (
      state.result.findings.find((f) => f.key === state.selectedFindingKey) ??
      state.result.findings[0] ??
      null
    );
  }, [state.result, state.selectedFindingKey]);

  const activePairedSegment = useMemo(() => {
    if (state.mode !== 'bilingual-pair') return null;
    if (selectedFinding?.segmentId) {
      return state.pairedSegments.find((s) => s.id === selectedFinding.segmentId) ?? null;
    }
    return state.pairedSegments[0] ?? null;
  }, [state.mode, state.pairedSegments, selectedFinding]);

  const totalInputChars = useMemo(() => {
    if (state.mode === 'single-document') return state.singleText.length;
    return state.pairedSegments.reduce(
      (sum, seg) => sum + seg.sourceText.length + seg.targetText.length,
      0,
    );
  }, [state.mode, state.singleText, state.pairedSegments]);

  const handleLoadWp05Sample = async () => {
    setPolicyError(null);
    setPolicyStatusNotice(null);
    try {
      const applied = await controller.loadSyntheticWp05EditorialSample();
      if (!applied) return;
      setPolicyStatusNotice(
        'Loaded WP05 synthetic phrasebank & editorial policy workspace (session-only, read-only).',
      );
    } catch (err) {
      setPolicyError(err instanceof Error ? err.message : 'Failed to load WP05 synthetic sample.');
    }
  };

  const handleLoadSavedPhrasebank = async () => {
    setPolicyError(null);
    setPolicyStatusNotice(null);
    try {
      const saved = await getBrowserLibraryRepository().readPhrasebankWorkspace();
      if (!saved) {
        setPolicyError('No saved local Phrasebank workspace is available. Save one explicitly from the Phrasebank workspace first.');
        return;
      }
      if (!(await controller.loadSavedPhrasebankWorkspace(saved.snapshot))) return;
      setPolicyStatusNotice(`Loaded saved local editorial workspace Rev ${saved.workspaceRevision}; choose its user-authored profile below to run advisory checks.`);
    } catch (err) {
      setPolicyError(err instanceof Error ? err.message : 'Could not verify the saved local Phrasebank workspace.');
    }
  };

  const handlePortablePolicyFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPolicyError(null);
    setPolicyStatusNotice(null);
    try {
      const applied = await controller.loadPortablePolicyFile(file, policyUploadConsent);
      if (!applied) return;
      setPolicyStatusNotice(
        `Verified and loaded WP05 portable policy "${file.name}" (session-only, SHA-256 verified).`,
      );
    } catch (err) {
      setPolicyError(err instanceof Error ? err.message : 'Failed to verify WP05 portable policy.');
    }
  };

  const handleDownloadReport = (format: WritingQaExportFormat) => {
    setExportError(null);
    setExportNotice(null);
    try {
      const exported = controller.buildExport(format, includeExcerpts, syntheticExcerptConsent);
      triggerBrowserDownload(exported.content, exported.filename, exported.mimeType);
      setExportNotice(
        `Advisory QA report "${exported.filename}" offered for download (${exported.byteLength.toLocaleString('en-US')} bytes, ${includeExcerpts ? 'with bounded excerpts' : 'matched substrings & findings included — full source omitted'}).`,
      );
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Failed to generate advisory report.');
    }
  };

  return (
    <>
      <AppHeader revision={browserSnapshot?.libraryRevision ?? null} />
      <main className="workspace-container stack-md">
        {/* Workspace Header (Unified Design D Frame 10: Academic Studio) */}
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">{t('qa.eyebrow')}</p>
            <h1>{t('nav.writing')}</h1>
            <p className="muted small">
              {t('qa.intro')}
            </p>
          </div>
        </div>

        <section className="panel task-navigation stack-xs" aria-label={t('qa.workspace.tasks')}>
          <div className="row-inline task-navigation-row">
            <div className="tabs" role="tablist" aria-label={t('qa.workspace.mode')}>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={state.mode === 'single-document'}
                data-testid="qa-mode-single"
                onClick={() => controller.setMode('single-document')}
              >
                {t('qa.singleTab')}
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={state.mode === 'bilingual-pair'}
                data-testid="qa-mode-bilingual"
                onClick={() => controller.setMode('bilingual-pair')}
              >
                {t('qa.pairTab')}
              </button>
            </div>
          </div>
          <p className="small muted">{t('qa.taskBody')}</p>
        </section>

        {/* Shared Temporary Document Session Strip (OP01b / Frame 10 & Frame 18) */}
        {documentContext.source && (
          <div className="d-session-strip" data-testid="studio-shared-document-strip">
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <span className="tag tag-green">{t('qa.workspace.temporary')}</span>
              <strong className="small">
                {documentContext.discoverSession.sourceTitle ||
                  `${t('qa.workspace.shared')} ${documentContext.source.parsedDocument.format.toUpperCase()} ${t('qa.workspace.document')}`}
              </strong>
              <span className="small muted">
                {documentContext.source.parsedDocument.text.length.toLocaleString(locale)} {t('qa.workspace.memory')}
              </span>
            </div>
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  if(controller.getState().singleText.trim()&&!window.confirm(t('qa.replaceSingle')))return;
                  controller.setMode('single-document');
                  controller.setFormat(
                    documentContext.source!.parsedDocument.format as QaDocumentFormat,
                  );
                  controller.setSingleText(documentContext.source!.parsedDocument.text);
                }}
              >
                {t('qa.workspace.useShared')}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => documentContext.clear('source')}
              >
                {t('qa.workspace.clear')}
              </button>
            </div>
          </div>
        )}

        {/* Mandatory Session-Only & Synthetic-Only Warning Banner */}
        <div
          className="banner banner-warning"
          role="region"
          aria-label={t('qa.workspace.boundary')}
          data-testid="writing-qa-session-warning"
          style={{ marginBottom: 0 }}
        >
          <strong>{t('qa.boundary')}</strong>{' '}
          {t('qa.boundaryBody')}
          <details><summary>{t('shell.details')}</summary>G4 NOT READY · G5 NOT ESTABLISHED</details>
        </div>

        {(libraryLoadError || libraryStale) && (
          <div
            className="banner banner-error"
            role="alert"
            data-testid="qa-lexicon-error-banner"
            style={{ marginBottom: 0 }}
          >
            <strong>{t('qa.workspace.libraryError')}</strong>{' '}
            {libraryLoadError ?? t('lexiconSync.staleUnavailable')}
          </div>
        )}

        {lexiconUpdatedRevision !== null && (
          <div
            className="banner banner-info"
            role="status"
            data-testid="qa-lexicon-updated-banner"
            style={{ marginBottom: 0 }}
          >
            <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span>
                {t('lexiconSync.qaUpdated').replace('{revision}', String(lexiconUpdatedRevision))}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setLexiconUpdatedRevision(null)}
              >
                {t('qa.workspace.dismiss')}
              </button>
            </div>
          </div>
        )}

        {focusedSessionDocBanner && (
          <div className="banner banner-info focused-record-highlight" role="status">
            <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span>{t(focusedSessionDocBanner)}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFocusedSessionDocBanner(null)}
              >
                {t('qa.workspace.dismiss')}
              </button>
            </div>
          </div>
        )}

        {/* Configuration & Input Workbench */}
        <section className="panel stack-md" aria-labelledby="qa-setup-heading">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <p className="status-label">{t('qa.entry')}</p>
              <h2 id="qa-setup-heading">{state.mode === 'single-document' ? t('qa.singleTitle') : t('qa.pairTitle')}</h2>
            </div>

          </div>

          {/* Scope Selectors */}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="qa-format">{t('qa.format')}</label>
              <select
                id="qa-format"
                className="select"
                value={state.format}
                onChange={(e) => controller.setFormat(e.target.value as QaDocumentFormat)}
              >
                <option value="markdown">{t('qa.option.markdown')}</option>
                <option value="txt">{t('qa.option.txt')}</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="qa-source-lang">
                {state.mode === 'single-document' ? t('qa.declaredLanguage') : t('qa.sourceLanguage')}
              </label>
              <select
                id="qa-source-lang"
                className="select"
                value={state.sourceLanguage}
                onChange={(e) => controller.setSourceLanguage(e.target.value as QaLanguage)}
              >
                <option value="en">{t('qa.option.en')}</option>
                <option value="tr">{t('qa.option.tr')}</option>
                <option value="undetermined">{t('qa.option.unknown')}</option>
              </select>
            </div>

            {state.mode === 'bilingual-pair' && (
              <div className="field">
                <label htmlFor="qa-target-lang">{t('qa.targetLanguage')}</label>
                <select
                  id="qa-target-lang"
                  className="select"
                  value={state.targetLanguage}
                  onChange={(e) => controller.setTargetLanguage(e.target.value as QaLanguage)}
                >
                  <option value="tr">{t('qa.option.targetTr')}</option>
                  <option value="en">{t('qa.option.en')}</option>
                  <option value="undetermined">{t('qa.option.targetUnknown')}</option>
                </select>
              </div>
            )}

          </div>
          {/* Input Text Editor */}
          {state.mode === 'single-document' ? (
            <div className="field">
              {documentContext.source && (
                <div className="row-inline">
                  <button type="button" className="button button-secondary" onClick={() => { if(controller.getState().singleText.trim()&&!window.confirm(t('qa.replaceSingle')))return; controller.setFormat(documentContext.source!.parsedDocument.format as QaDocumentFormat); controller.setSingleText(documentContext.source!.parsedDocument.text); }}>
                    {t('qa.useShared')} ({documentContext.source.parsedDocument.text.length.toLocaleString(locale)} UTF-16)
                  </button>
                </div>
              )}
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <label htmlFor="qa-single-textarea">{t('qa.textLabel')}</label>
                <span className="mono muted">
                  {totalInputChars.toLocaleString('en-US')} /{' '}
                  {WRITING_QA_LIMITS.maxInputUtf16Chars.toLocaleString('en-US')} UTF-16 chars
                </span>
              </div>
              <textarea
                id="qa-single-textarea"
                className="textarea mono"
                rows={8}
                data-testid="qa-single-textarea"
                placeholder={t('qa.placeholder')}
                value={state.singleText}
                onChange={(e) => controller.setSingleText(e.target.value)}
              />
              <div className="row-inline">
                <button type="button" className="btn btn-sm" data-testid="load-synthetic-single-btn" onClick={loadSingleExample}>{t('qa.loadSingle')}</button>
              </div>
              <QaTestFileInput side="single" captureGuard={captureSingleGuard} onAccept={(text,format)=>{controller.setFormat(format);controller.setSingleText(text);}}/>
            </div>
          ) : null}
          <div hidden={state.mode!=='bilingual-pair'} style={state.mode==='bilingual-pair'?undefined:{display:'none'}}>
            <div className="stack-sm">
              <button type="button" className="btn btn-sm" data-testid="load-synthetic-bilingual-btn" onClick={loadPairExample}>{t('qa.loadPair')}</button>
              <BilingualAlignmentPanel
                key={alignmentReset}
                active={state.mode==='bilingual-pair'}
                getParentState={()=>controller.getState()}
                onDraftChange={value=>{alignmentDraftRef.current=value;}}
                sourceLanguage={state.sourceLanguage}
                targetLanguage={state.targetLanguage}
                onApply={(segments) => controller.setPairedSegments(segments)}
                onInvalidateAppliedAlignment={() => controller.setPairedSegments([])}
              />
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <span className="small">
                  <strong>
                    {t('qa.manualPairs')} ({state.pairedSegments.length} /{' '}
                    {WRITING_QA_LIMITS.maxPairedSegments})
                  </strong>{' '}
                  — each segment is checked independently with exact per-side UTF-16 spans.
                </span>
                <div className="row-inline">
                  <span className="mono muted">
                    {totalInputChars.toLocaleString('en-US')} /{' '}
                    {WRITING_QA_LIMITS.maxInputUtf16Chars.toLocaleString('en-US')} UTF-16 chars
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => controller.addPairedSegment()}
                    disabled={state.pairedSegments.length >= WRITING_QA_LIMITS.maxPairedSegments}
                  >
                    {t('qa.addPair')}
                  </button>
                </div>
              </div>

              {state.pairedSegments.length === 0 ? (
                <div className="empty-state">
                  <h3>{t('qa.noPairs')}</h3>
                  <p>
                    {t('qa.emptyPairs')}
                  </p>
                </div>
              ) : (
                <div className="stack-sm">
                  {state.pairedSegments.map((seg) => (
                    <div key={seg.id} className="concept-card stack-sm">
                      <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                        <div className="row-inline">
                          <span className="tag tag-mono">{seg.id}</span>
                          <select
                            aria-label={`Section for ${seg.id}`}
                            className="select"
                            style={{ width: 'auto' }}
                            value={seg.section}
                            onChange={(e) =>
                              controller.updatePairedSegment(seg.id, {
                                section: e.target.value as QaSectionScope,
                              })
                            }
                          >
                            {SECTION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => controller.removePairedSegment(seg.id)}
                        >
                          {t('qa.remove')}
                        </button>
                      </div>
                      <div className="workbench-grid-equal">
                        <div className="field">
                          <label htmlFor={`src-${seg.id}`}>
                            {t('qa.sourceLanguage')} ({state.sourceLanguage})
                          </label>
                          <textarea
                            id={`src-${seg.id}`}
                            className="textarea"
                            rows={3}
                            value={seg.sourceText}
                            onChange={(e) =>
                              controller.updatePairedSegment(seg.id, {
                                sourceText: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`tgt-${seg.id}`}>
                            {t('qa.targetLanguage')} ({state.targetLanguage})
                          </label>
                          <textarea
                            id={`tgt-${seg.id}`}
                            className="textarea"
                            rows={3}
                            value={seg.targetText}
                            onChange={(e) =>
                              controller.updatePairedSegment(seg.id, {
                                targetText: e.target.value,
                              })
                            }
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          {/* Termbase Source & Explicit Synthetic Fixtures Bar */}
          <div className="row-inline" style={{ flexWrap: 'wrap' }}>
            <span className="tag tag-indigo" data-testid="qa-termbase-badge">
              {state.usingSyntheticDemoSnapshot?t('qa.exampleTerms'):t('qa.savedTerms')}{' '}
              {state.canonicalSnapshot? `(${state.canonicalSnapshot.expressions.length} ${t('qa.expressions')})`:`(${t('qa.unavailable')})`}
            </span>
            {browserSnapshot && (
              <span className="tag tag-mono" data-testid="qa-canonical-revision-tag">
                Rev {browserSnapshot.libraryRevision}
              </span>
            )}
            <button
              type="button"
              className="btn btn-sm"
              data-testid="qa-refresh-lexicon-btn"
              disabled={libraryLoading}
              onClick={() => void refreshCanonicalSnapshot()}
            >
              {libraryLoading ? t('lexiconSync.refreshing') : t('lexiconSync.refresh')}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="toggle-synthetic-termbase-btn"
              onClick={() => {
                if (state.usingSyntheticDemoSnapshot) {
                  controller.disableSyntheticDemoTermbase(browserSnapshot);
                } else {
                  controller.enableSyntheticDemoTermbase(browserSnapshot);
                }
              }}
            >
              {state.usingSyntheticDemoSnapshot
                ? t('qa.switchSaved')
                : t('qa.switchExample')}
            </button>
            <ContextualHelp label={t('qa.termsHelp')} description={t('qa.termsBody')}/>
          </div>

          {/* Action Bar */}
          <div className="row-inline" style={{ justifyContent: 'space-between' }}>
            <div className="row-inline">
              <button
                type="button"
                className="btn btn-primary"
                data-testid="run-qa-btn"
                disabled={
                  state.status === 'running' ||
                  (state.mode === 'single-document'
                    ? state.singleText.trim().length === 0
                    : state.pairedSegments.length === 0)
                }
                onClick={() => void controller.runAudit()}
              >
                {state.status==='running'?t('qa.running'):state.mode==='single-document'?t('qa.runSingle'):t('qa.runPair')}
              </button>
              {state.status === 'running' && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => controller.cancelAudit()}
                >
                  {t('qa.cancel')}
                </button>
              )}
              <button
                type="button"
                className="btn"
                data-testid="clear-session-btn"
                onClick={() => {
                  resetAlignment();
                  controller.clearSession(browserSnapshot);
                  setLexiconUpdatedRevision(null);
                  setPolicyStatusNotice(null);
                  setPolicyError(null);
                }}
              >
                {t('qa.clear')}
              </button>
            </div>
            <span className="small muted">
              {t('qa.invalidate')}
            </span>
          </div>

          <details data-testid="qa-advanced-options" className="stack-sm">
            <summary>{t('qa.advanced')}</summary>
            <div className="form-grid">            <div className="field">
              <label htmlFor="qa-section">{t('qa.section')}</label>
              <select
                id="qa-section"
                className="select"
                value={state.declaredSection}
                onChange={(e) => controller.setDeclaredSection(e.target.value as QaSectionScope)}
              >
                {SECTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
</div>
          {/* Enabled Checks */}
          <div className="stack-sm">
            <span className="small muted">
              <strong>{t('qa.activeChecks')}</strong>
            </span>
            <div className="row-inline">
              {(state.mode === 'single-document'
                ? SINGLE_CHECK_LABELS
                : BILINGUAL_CHECK_LABELS
              ).map((chk) => (
                <label key={chk.id} className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={state.enabledChecks.includes(chk.id)}
                    onChange={() => controller.toggleCheck(chk.id)}
                  />
                  <span>{t(`qa.check.${chk.id}`)}</span>
                </label>
              ))}
            </div>
            <ContextualHelp label={t('qa.checkHelp')} description={t('qa.checkBody')} example={t('qa.checkExample')}/>
            <div className="row-inline" style={{ marginTop: '0.25rem' }}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  data-testid="qa-enable-tr-morph-toggle"
                  checked={state.enableTurkishMorphologyAdvisories}
                  onChange={(e) =>
                    controller.setEnableTurkishMorphologyAdvisories(e.target.checked)
                  }
                />
                <span>
                  {t('qa.workspace.trMorph')}
                </span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  data-testid="qa-enable-en-morph-toggle"
                  checked={state.enableEnglishAdvisoryMorphology}
                  onChange={(e) =>
                    controller.setEnableEnglishAdvisoryMorphology(e.target.checked)
                  }
                />
                <span>
                  {t('qa.workspace.enMorph')}
                </span>
              </label>
              {state.format === 'markdown' && (
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    data-testid="qa-enable-academic-md-toggle"
                    checked={state.enableAcademicMarkupExclusion}
                    onChange={(e) =>
                      controller.setEnableAcademicMarkupExclusion(e.target.checked)
                    }
                  />
                  <span>
                    {t('qa.workspace.markdown')}
                  </span>
                </label>
              )}
            </div>
          </div>

          {/* Optional WP05 Editorial Policy Integration (Single Document Mode) */}
          {state.mode === 'single-document' && (
            <div className="concept-card stack-sm">
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <div>
                  <strong>{t('qa.policy')}</strong>
                  <p className="muted small" style={{ margin: 0 }}>
                    {t('qa.workspace.policyBody')}
                  </p>
                </div>
                <div className="row-inline">
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="load-wp05-sample-btn"
                    onClick={() => void handleLoadWp05Sample()}
                  >
                    {t('qa.loadPolicy')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="load-saved-phrasebank-policy"
                    onClick={() => void handleLoadSavedPhrasebank()}
                  >
                    {t('qa.savedPolicy')}
                  </button>
                  {state.policyWorkspace && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        controller.clearPolicy();
                        setPolicyStatusNotice(null);
                      }}
                    >
                      {t('qa.workspace.clearPolicy')}
                    </button>
                  )}
                </div>
              </div>

              <div className="row-inline">
                <label className="checkbox-row small">
                  <input
                    type="checkbox"
                    checked={policyUploadConsent}
                    onChange={(e) => setPolicyUploadConsent(e.target.checked)}
                  />
                  <span>{t('qa.workspace.policyConsent')}</span>
                </label>
                <label className="btn btn-sm">
                  {t('qa.workspace.uploadPolicy')}
                  <input
                    type="file"
                    accept="application/json,.json"
                    style={{ display: 'none' }}
                    onChange={(e) => void handlePortablePolicyFileChange(e)}
                  />
                </label>
              </div>

              {state.policyWorkspace && (
                <div className="form-grid">
                  <div className="field">
                    <label htmlFor="qa-policy-profile">{t('qa.workspace.profile')}</label>
                    <select
                      id="qa-policy-profile"
                      className="select"
                      data-testid="policy-profile-select"
                      value={state.selectedPolicyProfileId ?? ''}
                      onChange={(e) =>
                        void controller.selectPolicyProfile(e.target.value || null)
                      }
                    >
                      {state.policyWorkspace.profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.locale})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>{t('qa.workspace.policySummary')}</label>
                    <div className="small muted">
                      {state.loadedPolicy
                        ? t('qa.workspace.profileCounts').replace('{rules}', String(state.loadedPolicy.literalRules.length)).replace('{variants}', String(state.loadedPolicy.preferredVariants.length)).replace('{conflicts}', String(state.loadedPolicy.conflicts.length)).replace('{revision}', String(state.loadedPolicy.workspaceRevision))
                        : t('qa.workspace.noProfile')}
                    </div>
                  </div>
                </div>
              )}

              {policyStatusNotice && (
                <div className="small muted" data-testid="policy-status-notice">
                  {policyStatusNotice}
                </div>
              )}
              {policyError && (
                <div className="error-detail" role="alert">
                  {policyError}
                </div>
              )}
            </div>
          )}

          </details>

          {state.errorMessage && (
            <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
              <strong>{t('qa.workspace.auditNotice')}</strong> {state.errorMessage}
            </div>
          )}
        </section>

        {/* Results Workbench */}
        {state.result ? (
          <section
            className="panel stack-md"
            aria-labelledby="qa-results-heading"
            data-testid="qa-results-section"
          >
            <div className="panel-header" style={{ marginBottom: 0 }}>
              <div>
                <p className="status-label">{t('qa.resultsLabel')}</p>
                <h2 id="qa-results-heading">
                  {t('qa.results')} ({state.result.findings.length})
                </h2>
                <p className="muted small" style={{ margin: 0 }}>
                  {presentQaEngineCopy(locale, state.result.noQualityScoreDisclosure)}
                </p>
              </div>
              <div className="row-inline">
                <span className="tag tag-mono">
                  {t('qa.workspace.digest')} {state.result.inputDigest.slice(0, 12)}
                </span>
                <span className="tag">
                  {t('qa.workspace.scanned')} {state.result.selectedExpressionCount}
                </span>
                <span className="tag">
                  {t('qa.workspace.glossaryCount')} {state.result.scopedGlossary.length}
                </span>
              </div>
            </div>

            {state.result.incomplete && (
              <div
                className="banner banner-error"
                role="alert"
                data-testid="qa-incomplete-banner"
                style={{ marginBottom: 0 }}
              >
                <strong>{t('qa.workspace.incomplete')}</strong>{' '}
                {state.result.incompleteReason && presentQaEngineCopy(locale, state.result.incompleteReason)}
              </div>
            )}

            {/* Read-only Source / Pair Context Viewer */}
            <div className="stack-sm" data-testid="qa-context-viewer">
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <span className="small">
                  <strong>{t('qa.workspace.spanHighlight')}</strong>
                  {selectedFinding ? (
                    <>
                      {' '}
                      — {t('qa.workspace.selected')} <span className="mono">{t(`qa.kind.${selectedFinding.kind}`)}</span>{' '}
                      (<span className="mono">{selectedFinding.observedSurface || t('qa.workspace.segment')}</span>)
                    </>
                  ) : null}
                </span>
                {selectedFinding?.protectedOverlap && (
                  <span className="tag tag-amber">
                    {t('qa.workspace.protectedSpan')}
                  </span>
                )}
              </div>

              {state.mode === 'single-document' ? (
                <HighlightedTextBox
                  text={state.singleText}
                  span={selectedFinding?.sourceSpan ?? null}
                  label="source document"
                  testId="qa-single-context-box"
                />
              ) : activePairedSegment ? (
                <div className="workbench-grid-equal">
                  <div className="stack-sm">
                    <span className="small muted">
                      Source ({state.sourceLanguage}) · <code>{activePairedSegment.id}</code>
                    </span>
                    <HighlightedTextBox
                      text={activePairedSegment.sourceText}
                      span={selectedFinding?.sourceSpan ?? null}
                      label="source segment"
                      testId="qa-pair-source-context-box"
                    />
                  </div>
                  <div className="stack-sm">
                    <span className="small muted">
                      Target ({state.targetLanguage}) · <code>{activePairedSegment.id}</code>
                    </span>
                    <HighlightedTextBox
                      text={activePairedSegment.targetText}
                      span={selectedFinding?.targetSpan ?? null}
                      label="target segment"
                      testId="qa-pair-target-context-box"
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {/* Optional Contextual LLM Advisory (H08 / F08) */}
            <ContextualLlmAdvisoryPanel
              mode={state.mode}
              sourceLanguage={state.sourceLanguage}
              targetLanguage={state.targetLanguage}
              declaredSection={state.declaredSection}
              sourcePassageFullText={
                state.mode === 'single-document'
                  ? state.singleText
                  : activePairedSegment?.sourceText ?? ''
              }
              targetPassageFullText={
                state.mode === 'bilingual-pair' ? activePairedSegment?.targetText : undefined
              }
              selectedFinding={selectedFinding}
              scopedGlossary={state.result.scopedGlossary}
              runDigest={state.result.inputDigest}
              libraryGeneration={state.canonicalSnapshot?.libraryGeneration ?? null}
              libraryRevision={state.canonicalSnapshot?.libraryRevision ?? null}
              usingSyntheticDemoSnapshot={state.usingSyntheticDemoSnapshot}
              policyIdentity={
                state.loadedPolicy
                  ? `${state.loadedPolicy.profileId}:${state.loadedPolicy.workspaceRevision}:${state.loadedPolicy.policyDigest}`
                  : null
              }
              documentEpoch={documentContext.source?.epoch ?? 0}
              segmentId={activePairedSegment?.id ?? null}
              canonicalSnapshot={state.canonicalSnapshot}
              policyWorkspace={state.policyWorkspace}
              selectedPolicyProfileId={state.selectedPolicyProfileId}
            />

            {/* Result Sub-tabs */}
            <div className="tabs" role="tablist" aria-label={t('qa.workspace.views')}>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'findings'}
                data-testid="tab-qa-findings"
                onClick={() => setResultTab('findings')}
              >
                {t('qa.findings')} ({state.result.findings.length})
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'glossary'}
                data-testid="tab-qa-glossary"
                onClick={() => setResultTab('glossary')}
              >
                {t('qa.glossary')} ({state.result.scopedGlossary.length})
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'phrases'}
                data-testid="tab-qa-phrases"
                onClick={() => setResultTab('phrases')}
              >
                {t('qa.phrases')} ({state.result.phraseReferences.length})
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'coverage'}
                data-testid="tab-qa-coverage"
                onClick={() => setResultTab('coverage')}
              >
                {t('qa.coverage')}
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'export'}
                data-testid="tab-qa-export"
                onClick={() => setResultTab('export')}
              >
                {t('qa.export')}
              </button>
            </div>

            {/* Tab 1: Findings */}
            {resultTab === 'findings' && (
              <WritingQaFindingsPanel
                categoryFilter={categoryFilter}
                severityFilter={severityFilter}
                setCategoryFilter={setCategoryFilter}
                setSeverityFilter={setSeverityFilter}
                findingsViewMode={findingsViewMode}
                setFindingsViewMode={setFindingsViewMode}
                setFindingsPage={setFindingsPage}
                groupedPageFindings={groupedPageFindings}
                pageFindings={pageFindings}
                filteredFindingCount={filteredFindings.length}
                safePage={safePage}
                totalPages={totalPages}
                selectedFinding={selectedFinding}
                onSelectFinding={key => controller.setSelectedFindingKey(key)}
              />
            )}

            {/* Tab 2: Scoped Relevant Glossary (Read-Only) */}
            {resultTab === 'glossary' && <WritingQaGlossaryTabPanel result={state.result} />}

            {/* Tab 3: Phrasebank References */}
            {resultTab === 'phrases' && <WritingQaPhrasesTabPanel result={state.result} />}

            {/* Tab 4: Coverage, Conflicts & Limitations */}
            {resultTab === 'coverage' && <WritingQaCoverageTabPanel result={state.result} />}

            {/* Tab 5: Advisory Report Export */}
            {resultTab === 'export' && (
              <WritingQaExportTabPanel
                incomplete={state.result.incomplete}
                includeExcerpts={includeExcerpts}
                syntheticExcerptConsent={syntheticExcerptConsent}
                exportNotice={exportNotice}
                exportError={exportError}
                onToggleIncludeExcerpts={(checked) => {
                  setIncludeExcerpts(checked);
                  if (!checked) setSyntheticExcerptConsent(false);
                }}
                onToggleExcerptConsent={(checked) => setSyntheticExcerptConsent(checked)}
                onDownloadReport={(format) => handleDownloadReport(format)}
              />
            )}
          </section>
        ) : (
          <section className="empty-state" data-testid="qa-empty-results">
            <h3>{t('qa.workspace.empty')}</h3>
            <p>
              {t('qa.workspace.emptyBody')}
            </p>
          </section>
        )}
      </main>
    </>
  );
}
