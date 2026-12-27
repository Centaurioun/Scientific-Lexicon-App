'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { ContextualHelp } from '@/components/ContextualHelp';
import { useState, type ChangeEvent } from 'react';
import type { TopNRecommendationLimit, selectTopNRecommendedReviewGroups } from '@/application/candidate-quality';
import type { DiscoverWorkspaceLayoutMode } from '@/application/document-session-context';
import type { BlockExtractionCoverage } from '@/application/extraction-chunked';
import type { DocumentFormat, DocumentScopePreset } from '@/domain/document-input';
import { resolveChunkedDocumentCapacityBounds, type ProcessingLimits } from '@/domain/processing-limits';
import type { DiscoverSourceLanguageMode } from './bulk-approval-coordinator';

/** Controlled setup: policy invalidation, cancellation and analysis stay parent-owned. */
export function DiscoverDocumentSetup({
  processingLimits, inputFormat, onInputFormatChange, sourceLanguage, researchField, documentScope, topN, sourceText,
  applying, analyzing, readingFile, blockProgress, onCancelRead, loadingLibrary, processingLimitsReady, hasSnapshot,
  onLanguageChange, onResearchFieldChange, onDocumentScopeChange, onChangeTopN,
  onSourceTextChange, onFileChange, onAnalyze, onCancelAnalysis, onClearSession,
}: {
  processingLimits: ProcessingLimits;
  inputFormat: Exclude<DocumentFormat,'docx'>;
  onInputFormatChange: (value: Exclude<DocumentFormat,'docx'>)=>void;
  sourceLanguage: DiscoverSourceLanguageMode;
  researchField: string;
  documentScope: DocumentScopePreset;
  topN: TopNRecommendationLimit;
  sourceText: string;
  applying: boolean;
  analyzing: boolean;
  readingFile: boolean;
  blockProgress: { completedBlocks: number; totalBlocks: number } | null;
  onCancelRead: () => void;
  loadingLibrary: boolean;
  processingLimitsReady: boolean;
  hasSnapshot: boolean;
  onLanguageChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  onResearchFieldChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  onDocumentScopeChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  onChangeTopN: (value: TopNRecommendationLimit) => void;
  onSourceTextChange: (value: string) => void;
  onFileChange: (files: readonly File[], dropped: boolean) => void | Promise<void>;
  onAnalyze: () => void | Promise<void>;
  onCancelAnalysis: () => void;
  onClearSession: () => void;
}) {
  const { t, locale } = useUiLocale();
  const busy = applying || analyzing || readingFile;
  const [dragging, setDragging] = useState(false);
  const canLoad = !applying && !analyzing && processingLimitsReady;
  const tr = locale === 'tr';
  const sample = sourceLanguage==='tr'
    ? 'Periodontitis diş destek dokularını etkiler. Periodontal ligament hücreleri TNF-α eksprese eder.'
    : sourceLanguage==='mixed'
      ? 'Periodontal ligament cells express TNF-α. Periodontitis diş destek dokularını etkiler.'
      : 'Periodontal ligament cells express TNF-α and CD4+. Periodontitis affects tooth-supporting tissues.';
  const bounds = resolveChunkedDocumentCapacityBounds(processingLimits);
  return (
    <section className="panel stack-md document-entry" aria-labelledby="source-input-heading"
      data-testid="discover-document-entry" data-dragging={dragging && canLoad}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = canLoad ? 'copy' : 'none';
        setDragging(canLoad);
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
          setDragging(false);
        }
      }}
      onDrop={event => {
        setDragging(false);
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        if (canLoad) void onFileChange(Array.from(event.dataTransfer.files), true);
      }}>
      <div className="document-entry-heading">
        <h2 id="source-input-heading">{tr ? 'Metin ekle' : 'Add text'}</h2>
        <button type="button" className="btn btn-sm" data-testid="discover-example-text"
          title={sourceText ? t('discover.b03.exampleLoadingIsAvailableWhenThe') : undefined}
          disabled={busy || sourceText.length > 0}
          onClick={() => { if (!busy && !sourceText.length) onSourceTextChange(sample); }}>
          {t('discover.b03.loadExampleText')}
        </button>
      </div>
      <div className="document-source-box">
        <label htmlFor="source-text-area" className="sr-only">{t('discover.b03.scientificSourceText')}</label>
        <textarea id="source-text-area" className="textarea" value={sourceText}
          onChange={event=>onSourceTextChange(event.target.value)} disabled={applying}
          placeholder={t('discover.b03.pasteEnglishTurkishOrMixedScientific')} />
        <div className="document-file-row">
          <label className="btn btn-sm document-picker">
            {tr ? 'Dosya seç' : 'Choose file'}
            <input id="txt-file-input" type="file" accept=".txt,.md,.markdown,text/plain,text/markdown"
              aria-describedby="discover-file-hint" className="sr-only" disabled={!canLoad}
              onChange={event => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (files.length) void onFileChange(files, false);
              }}/>
          </label>
          <span className="small muted" id="discover-file-hint">
            {tr ? 'veya buraya UTF-8 TXT ya da Markdown dosyası bırakın' :
              'or drop a UTF-8 TXT or Markdown file here'}
          </span>
        </div>
      </div>
      <p className="small muted" data-testid="discover-test-boundary">{t('discover.b03.testExamplesOnlyRealDocumentsNot')}</p>
      {readingFile && <div className="row-inline">
        <span role="status">{locale === 'tr' ? 'Dosya bu cihazda okunuyor…' : 'Reading file on this device…'}</span>
        <button type="button" className="btn btn-sm" data-testid="cancel-file-read" onClick={onCancelRead}>
          {locale === 'tr' ? 'Okumayı iptal et' : 'Cancel file read'}
        </button>
      </div>}
      <div className="form-grid" data-testid="discover-setup-options">
        <div className="field">
          <div className="row-inline">
            <label htmlFor="discover-language-select">{t('discover.b03.language')}</label>
            <ContextualHelp label={t('home.documentHelp')}
              description={t('discover.b03.chooseTheDocumentLanguageIndependentlyOf')}
              example={t('discover.b03.chooseMixedForAnEnglishAbstract')}/>
          </div>
          <select id="discover-language-select" className="select" value={sourceLanguage} onChange={onLanguageChange} disabled={applying}>
            <option value="en">{t('discover.b03.english')}</option>
            <option value="tr">{t('discover.b03.turkish')}</option>
            <option value="mixed">{t('discover.b03.mixedEnTr')}</option>
          </select>
        </div>
        <div className="field">
          <div className="row-inline">
            <label htmlFor="input-format-select">{t('discover.b03.sourceDocumentFormat')}</label>
            <ContextualHelp label={t('discover.b03.aboutSourceFormat')}
            description={t('discover.b03.markdownExcludesCodeFencesInlineCode')}/>
          </div>
          <select id="input-format-select" className="select" value={inputFormat} disabled={applying||analyzing||!processingLimitsReady}
            onChange={event=>onInputFormatChange(event.target.value as Exclude<DocumentFormat,'docx'>)}>
            <option value="txt">{t('discover.b03.plainTextTxt')}</option>
            <option value="markdown">{t('discover.b03.structuredMarkdownMd')}</option>
          </select>
        </div>
      </div>
      {sourceLanguage!=='en'&&<div className="banner banner-warning small" data-testid="discover-turkish-language-notice">
        {t('discover.b03.turkishAndMixedCandidatesUseLanguage')}
      </div>}
      <div className="row-inline">
        <button type="button" className="btn btn-primary" disabled={busy||loadingLibrary||!processingLimitsReady||!hasSnapshot||!sourceText.trim()}
          onClick={()=>void onAnalyze()}>{analyzing?(t('discover.b03.analyzingLocally')):(t('discover.b03.analyzeLocally'))}</button>
        {analyzing && blockProgress && blockProgress.totalBlocks > 1 && (
          <label className="row-inline small">
            {locale === 'tr' ? 'İşlenen bölüm' : 'Blocks processed'} {blockProgress.completedBlocks}/{blockProgress.totalBlocks}
            <progress max={blockProgress.totalBlocks} value={blockProgress.completedBlocks} />
          </label>
        )}
        {analyzing&&<button type="button" className="btn btn-danger" onClick={onCancelAnalysis}>{t('discover.b03.cancelAnalysis')}</button>}
        <button type="button" className="btn" onClick={onClearSession} disabled={applying||(analyzing&&!sourceText)}>{t('discover.b03.clearSession')}</button>
      </div>
      <details data-testid="discover-document-options">
        <summary>{t('discover.b03.documentScopeAndRecommendations')}</summary>
        <div className="form-grid" style={{marginTop:'0.75rem'}}>
        <div className="field">
          <label htmlFor="discover-field-select">{t('discover.b03.researchField')}</label>
          <select
            id="discover-field-select"
            className="select"
            value={researchField}
            onChange={onResearchFieldChange}
            disabled={applying}
          >
            <option value="Periodontology / dentistry">{t('discover.b03.periodontologyDentistry')}</option>
            <option value="Biomedical / clinical">{t('discover.b03.biomedicalClinical')}</option>
            <option value="General scientific">{t('discover.b03.generalScientific')}</option>
          </select>
        </div>
    
        <div className="field">
          <label htmlFor="discover-scope-select">{t('discover.b03.documentScope')}</label>
          <select
            id="discover-scope-select"
            data-testid="discover-scope-select"
            className="select"
            value={documentScope}
            onChange={onDocumentScopeChange}
            disabled={applying}
          >
            <option value="main-text-and-methods">
              {t('discover.b03.mainTextAndMethodsExcludeReferences')}
            </option>
            <option value="main-text-tables-and-legends">
              {t('discover.b03.mainTextTablesAndLegendsExclude')}
            </option>
            <option value="all-eligible-sections">{t('discover.b03.allEligibleSections')}</option>
          </select>
        </div>
    
        <div className="field">
          <label htmlFor="discover-top-n-select">{t('discover.b03.recommendedTermsToHighlightTopN')}</label>
          <select
            id="discover-top-n-select"
            data-testid="discover-top-n-select"
            className="select"
            value={String(topN)}
            onChange={(e) => {
              const val = e.target.value;
              onChangeTopN(
                val === 'all' ? 'all' : (Number(val) as TopNRecommendationLimit),
              );
            }}
            disabled={applying}
          >
            <option value="50">{t('discover.b03.top50Recommended')}</option>
            <option value="100">{t('discover.b03.top100RecommendedDefault')}</option>
            <option value="250">{t('discover.b03.top250Recommended')}</option>
            <option value="500">{t('discover.b03.top500Recommended')}</option>
            <option value="all">{t('discover.b03.allEligibleScientificTerms')}</option>
          </select>
          <span className="small muted">
            {t('discover.b03.thisIsARecommendationCountAfter')}
          </span>
        </div>

        </div>
        <details className="small muted"><summary>{t('discover.b03.inputLimits')}</summary>
          {bounds.maxTxtInputBytes.toLocaleString(locale)} {t('discover.capacityBytes')} · {bounds.maxWholeDocumentUtf16CodeUnits.toLocaleString(locale)} UTF-16 ({bounds.maxPerBlockUtf16CodeUnits.toLocaleString(locale)}/{t('discover.capacityBlock')}) · {bounds.maxWholeRunCandidateOccurrences.toLocaleString(locale)} / {bounds.maxPerBlockCandidateOccurrences.toLocaleString(locale)} {t('discover.b03.occurrencesNoPartialResults')}
        </details>
      </details>
    </section>
  );
}

export function DiscoverSessionStrip({
  sourceLanguage, researchField, documentScope, excludedSectionLabels,
  topN, topNRecommendationResult, blockCoverage, sourceRetained,
  primaryLayout, aiAssistanceOpen, onChangeLayoutMode,
  visibleGroupsCount, selectedCount, onOpenAnalysisSettings, analysisSettingsOpen,
}: {
  sourceLanguage: DiscoverSourceLanguageMode;
  researchField: string;
  documentScope: DocumentScopePreset;
  excludedSectionLabels: readonly string[];
  topN: TopNRecommendationLimit;
  topNRecommendationResult: ReturnType<typeof selectTopNRecommendedReviewGroups>;
  blockCoverage: BlockExtractionCoverage | null;
  sourceRetained: boolean;
  primaryLayout: 'research' | 'reading';
  aiAssistanceOpen: boolean;
  onChangeLayoutMode: (mode: DiscoverWorkspaceLayoutMode) => void;
  visibleGroupsCount: number;
  selectedCount: number;
  onOpenAnalysisSettings: () => void;
  analysisSettingsOpen: boolean;
}) {
  const { t } = useUiLocale();
  return (
    <div className="d-session-strip" data-testid="discover-session-strip">
      <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <strong>
          {t('discover.b03.documentTemporaryManuscriptSession')}
        </strong>
        <span className="tag">
          {sourceLanguage==='en'?(t('discover.b03.english')):sourceLanguage==='tr'?(t('discover.b03.turkish')):(t('discover.b03.mixedEnTr'))}
        </span>
        <span className="tag">{researchField === 'Periodontology / dentistry' ? t('discover.b03.periodontologyDentistry') : researchField === 'Biomedical / clinical' ? t('discover.b03.biomedicalClinical') : researchField === 'General scientific' ? t('discover.b03.generalScientific') : researchField}</span>
        <span className="tag">
          {t('discover.scopeLabel')}{' '}
          {documentScope === 'main-text-and-methods'
            ? t('discover.scopeMainShort')
            : documentScope === 'main-text-tables-and-legends'
              ? t('discover.scopeTablesShort')
              : t('discover.scopeAllShort')}
        </span>
        {excludedSectionLabels.length > 0 && (
          <span className="tag tag-amber" data-testid="excluded-sections-tag">
            {t('discover.excludedSections')} ({excludedSectionLabels.length}):{' '}
            {excludedSectionLabels.join(', ')}
          </span>
        )}
        <span className="tag tag-accent" data-testid="top-n-summary-tag">
          Top-{topN === 'all' ? t('discover.topAll') : topN} {t('discover.shortlist')}{' '}
          {topNRecommendationResult.recommendedGroups.length} {t('lexicon.b03.of')}{' '}
          {topNRecommendationResult.eligibleCount} {t('discover.scientificTerms')}
          {topNRecommendationResult.totalEvaluatedGroups} {t('discover.totalAnalyzed')}
        </span>
        {blockCoverage && blockCoverage.totalBlocks > 1 && (
          <span className="tag" data-testid="block-coverage-tag">
            {t('discover.chunkedBlocks')} {blockCoverage.analyzedBlocks}/{blockCoverage.totalBlocks} (
            {blockCoverage.overlapChars} {t('discover.overlap')}
          </span>
        )}
      </div>
      <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
        <span className="small muted" data-testid="discover-review-scope">{visibleGroupsCount} {t('discover.b03.groupsInCurrentFilter')} · {selectedCount} {t('discover.b03.selectedAcrossTheRun')}</span>
        <button type="button" className="btn btn-sm" aria-expanded={analysisSettingsOpen} onClick={onOpenAnalysisSettings}>{t('discover.b03.analysisSettings')}</button>
        <span className={sourceRetained ? 'tag tag-green' : 'tag tag-amber'}>
          {sourceRetained ? (t('discover.b03.retainedLocally')) : (t('discover.b03.temporarySourceNotSaved'))}
        </span>
        <div className="tabs" role="group" aria-label={t('discover.b03.unifiedDiscoverViewSwitcher')}>
          <button
            type="button"
            className="tab-btn"
            data-testid="discover-layout-research-btn"
            aria-pressed={primaryLayout === 'research'}
            onClick={() => onChangeLayoutMode('research')}
          >
            {t('discover.b03.research')}
          </button>
          <button
            type="button"
            className="tab-btn"
            data-testid="discover-mode-reading-btn"
            aria-pressed={primaryLayout === 'reading'}
            onClick={() => onChangeLayoutMode('reading')}
          >
            {t('discover.b03.reading')}
          </button>
          <button
            type="button"
            className="tab-btn"
            data-testid="discover-layout-ai-btn"
            aria-pressed={aiAssistanceOpen}
            onClick={() => onChangeLayoutMode('ai-assistance')}
          >
            {t('discover.b03.aiAssistance')}
          </button>
        </div>
      </div>
    </div>
  );
}

export function DiscoverRunMetrics({
  counts, totalReviewGroupsCount, queuedBatchCount,
}: {
  counts: { total: number; uniqueConcepts: number; uniqueExpressions: number; known: number; newCand: number; ambiguous: number };
  totalReviewGroupsCount: number;
  queuedBatchCount: number;
}) {
  const { t } = useUiLocale();
  return (
    <div className="metrics-strip" style={{ marginBottom: 0 }}>
      <div className="metric-chip">
        <span>{t('discover.b03.reviewGroups')}</span>
        <strong data-testid="review-group-total">{totalReviewGroupsCount}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('discover.b03.occurrences')}</span>
        <strong data-testid="occurrence-total">{counts.total}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('discover.b03.uniqueConceptsMatched')}</span>
        <strong>{counts.uniqueConcepts}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('discover.b03.uniqueExpressionsMatched')}</span>
        <strong>{counts.uniqueExpressions}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('discover.b03.knownForms')}</span>
        <strong>{counts.known}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('discover.b03.newCandidates')}</span>
        <strong>{counts.newCand}</strong>
      </div>
      <div className="metric-chip">
        <span>{t('discover.b03.ambiguousPossible')}</span>
        <strong>{counts.ambiguous}</strong>
      </div>
      {queuedBatchCount > 0 && (
        <div className="metric-chip">
          <span>{t('discover.b03.queuedBulkBatches')}</span>
          <strong data-testid="queued-bulk-batches-count">{queuedBatchCount}</strong>
        </div>
      )}
    </div>
  );
}

export function DiscoverSelectionBar({
  selectedCount, runIsStale, applying, onClearSelection, onPreviewChanges, onShowSelected,
}: {
  selectedCount: number;
  runIsStale: boolean;
  applying: boolean;
  onShowSelected: () => void;
  onClearSelection: () => void;
  onPreviewChanges: () => void;
}) {
  const { t, locale } = useUiLocale();
  return (
    <>
      {/* OP03: Sticky bottom approval bar when items are selected */}
      {selectedCount > 0 && (
        <div className="d-action-bar discovery-actions" data-testid="discover-sticky-approval-bar">
          <div className="row-inline" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" data-testid="sticky-show-selected"
              disabled={applying} onClick={onShowSelected}>
              {locale === 'tr' ? 'Seçilenleri göster' : 'Show selected'} ({selectedCount})
            </button>
            <span className="small muted">
              {t('discover.selectionReview')}
            </span>
          </div>
          <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={applying}
              onClick={onClearSelection}
            >
              {t('discover.b03.clearSelection')}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="sticky-preview-changes-btn"
              disabled={runIsStale || applying}
              onClick={() => void onPreviewChanges()}
            >
              {t('discover.b03.previewChanges')} ({selectedCount})
            </button>
          </div>
        </div>
      )}
    </>
  );
}
