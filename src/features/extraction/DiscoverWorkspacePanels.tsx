'use client';

import Link from 'next/link';
import type { ChangeEvent } from 'react';
import type { TopNRecommendationLimit, selectTopNRecommendedReviewGroups } from '@/application/candidate-quality';
import type { DiscoverWorkspaceLayoutMode } from '@/application/document-session-context';
import type { BlockExtractionCoverage } from '@/application/extraction-chunked';
import type { DocumentScopePreset } from '@/domain/document-input';
import { resolveChunkedDocumentCapacityBounds, type ProcessingLimits } from '@/domain/processing-limits';
import type { DiscoverSourceLanguageMode } from './bulk-approval-coordinator';

/** Controlled setup: policy invalidation, cancellation and analysis stay parent-owned. */
export function DiscoverDocumentSetup({
  processingLimits, sourceLanguage, researchField, documentScope, topN, sourceText,
  applying, analyzing, loadingLibrary, processingLimitsReady, hasSnapshot,
  onLanguageChange, onResearchFieldChange, onDocumentScopeChange, onChangeTopN,
  onSourceTextChange, onFileChange, onAnalyze, onCancelAnalysis, onClearSession,
}: {
  processingLimits: ProcessingLimits;
  sourceLanguage: DiscoverSourceLanguageMode;
  researchField: string;
  documentScope: DocumentScopePreset;
  topN: TopNRecommendationLimit;
  sourceText: string;
  applying: boolean;
  analyzing: boolean;
  loadingLibrary: boolean;
  processingLimitsReady: boolean;
  hasSnapshot: boolean;
  onLanguageChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  onResearchFieldChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  onDocumentScopeChange: (event: ChangeEvent<HTMLSelectElement>) => void;
  onChangeTopN: (value: TopNRecommendationLimit) => void;
  onSourceTextChange: (value: string) => void;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void | Promise<void>;
  onAnalyze: () => void | Promise<void>;
  onCancelAnalysis: () => void;
  onClearSession: () => void;
}) {
  return (
    <section className="panel stack-md" aria-labelledby="source-input-heading">
      <div className="panel-header" style={{ marginBottom: 0 }}>
        <div>
          <p className="status-label">DISCOVER · DOCUMENT SETUP (BROWSER-LOCAL)</p>
          <h2 id="source-input-heading">Find scientific terms in a manuscript</h2>
          <p className="muted small" style={{ marginTop: '0.2rem' }}>
            Paste or upload a scientific text. Your document is analyzed in temporary browser
            memory and is not saved unless you explicitly retain it.
          </p>
        </div>
        {(() => {
          const bounds = resolveChunkedDocumentCapacityBounds(processingLimits);
          return (
            <div className="small muted">
              Bounded limits: {bounds.maxTxtInputBytes.toLocaleString('en-US')} TXT/MD bytes ·{' '}
              {bounds.maxWholeDocumentUtf16CodeUnits.toLocaleString('en-US')} whole-doc UTF-16 chars ({bounds.maxPerBlockUtf16CodeUnits.toLocaleString('en-US')}/block) ·{' '}
              {bounds.maxWholeRunCandidateOccurrences.toLocaleString('en-US')} whole-run / {bounds.maxPerBlockCandidateOccurrences.toLocaleString('en-US')} per-block occurrence spans (strict reject, no partial results)
            </div>
          );
        })()}
      </div>
    
      <div
        className="form-grid"
        data-testid="discover-setup-options"
        style={{
          padding: '0.75rem 0.9rem',
          background: 'var(--d-bg)',
          border: '1px solid var(--d-border)',
          borderRadius: '0.5rem',
        }}
      >
        <div className="field">
          <label htmlFor="discover-language-select">Language</label>
          <select
            id="discover-language-select"
            className="select"
            value={sourceLanguage}
            onChange={onLanguageChange}
            disabled={applying}
          >
            <option value="en">English</option>
            <option value="tr">Turkish</option>
            <option value="mixed">Mixed (EN / TR)</option>
          </select>
        </div>
    
        <div className="field">
          <label htmlFor="discover-field-select">Research field</label>
          <select
            id="discover-field-select"
            className="select"
            value={researchField}
            onChange={onResearchFieldChange}
            disabled={applying}
          >
            <option value="Periodontology / dentistry">Periodontology / dentistry</option>
            <option value="Biomedical / clinical">Biomedical / clinical</option>
            <option value="General scientific">General scientific</option>
          </select>
        </div>
    
        <div className="field">
          <label htmlFor="discover-scope-select">Document scope</label>
          <select
            id="discover-scope-select"
            data-testid="discover-scope-select"
            className="select"
            value={documentScope}
            onChange={onDocumentScopeChange}
            disabled={applying}
          >
            <option value="main-text-and-methods">
              Main text and methods (exclude references, declarations &amp; tables)
            </option>
            <option value="main-text-tables-and-legends">
              Main text, tables and legends (exclude references &amp; declarations)
            </option>
            <option value="all-eligible-sections">All eligible sections</option>
          </select>
        </div>
    
        <div className="field">
          <label htmlFor="discover-top-n-select">Recommended terms to highlight (Top-N)</label>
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
            <option value="50">Top 50 recommended</option>
            <option value="100">Top 100 recommended (default)</option>
            <option value="250">Top 250 recommended</option>
            <option value="500">Top 500 recommended</option>
            <option value="all">All eligible scientific terms</option>
          </select>
          <span className="small muted">
            This is a recommendation count after full scope analysis, not an analysis capacity
            limit.
          </span>
        </div>
      </div>
    
      {sourceLanguage !== 'en' && (
        <div
          className="banner banner-warning row-between"
          data-testid="discover-turkish-language-notice"
          style={{ flexWrap: 'wrap', gap: '0.6rem' }}
        >
          <div className="small">
            <strong>
              {sourceLanguage === 'tr' ? 'Turkish' : 'Mixed (EN / TR)'} language policy active:
            </strong>{' '}
            Discovered candidates are tagged using language-aware rules (<code>tr</code> for
            Turkish surfaces). Because Wink POS tagging is English-calibrated, use the dedicated
            Turkish suffix-aware morphology workbench for inflectional stem matching.
          </div>
          <Link className="btn btn-sm" href="/turkish">
            Open Turkish morphology workbench
          </Link>
        </div>
      )}
    
      <div className="field">
        <label htmlFor="source-text-area">English scientific source text</label>
        <textarea
          id="source-text-area"
          className="textarea"
          value={sourceText}
          onChange={(event) => onSourceTextChange(event.target.value)}
          disabled={applying}
          placeholder="Paste synthetic English scientific text or Markdown (e.g., Periodontal ligament-derived stem cells express TNF-α and Na+/K+-ATPase.)"
        />
      </div>
    
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <div className="field">
          <label htmlFor="txt-file-input">Or load local UTF-8 .txt or .md file</label>
          <input
            id="txt-file-input"
            type="file"
            accept=".txt,.md,.markdown,text/plain,text/markdown"
            className="input"
            disabled={applying}
            onChange={(event) => void onFileChange(event)}
          />
        </div>
    
        <div className="row-inline">
          <button
            type="button"
            className="btn btn-primary"
            disabled={analyzing || loadingLibrary || !processingLimitsReady || !hasSnapshot || sourceText.trim().length === 0}
            onClick={() => void onAnalyze()}
          >
            {analyzing ? 'Analyzing locally…' : 'Analyze locally'}
          </button>
          {analyzing && (
            <button type="button" className="btn btn-danger" onClick={onCancelAnalysis}>
              Cancel analysis
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={onClearSession}
            disabled={analyzing && !sourceText}
          >
            Clear session
          </button>
        </div>
      </div>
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
  return (
    <div className="d-session-strip" data-testid="discover-session-strip">
      <div className="row-inline" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <strong>
          Document: Temporary manuscript session
        </strong>
        <span className="tag">
          {sourceLanguage === 'en'
            ? 'English'
            : sourceLanguage === 'tr'
              ? 'Turkish'
              : 'Mixed (EN / TR)'}
        </span>
        <span className="tag">{researchField}</span>
        <span className="tag">
          Scope:{' '}
          {documentScope === 'main-text-and-methods'
            ? 'Main text & methods'
            : documentScope === 'main-text-tables-and-legends'
              ? 'Main text, tables & legends'
              : 'All eligible sections'}
        </span>
        {excludedSectionLabels.length > 0 && (
          <span className="tag tag-amber" data-testid="excluded-sections-tag">
            Excluded sections ({excludedSectionLabels.length}):{' '}
            {excludedSectionLabels.join(', ')}
          </span>
        )}
        <span className="tag tag-accent" data-testid="top-n-summary-tag">
          Top-{topN === 'all' ? 'All' : topN} shortlist:{' '}
          {topNRecommendationResult.recommendedGroups.length} of{' '}
          {topNRecommendationResult.eligibleCount} scientific terms (
          {topNRecommendationResult.totalEvaluatedGroups} total groups analyzed)
        </span>
        {blockCoverage && blockCoverage.totalBlocks > 1 && (
          <span className="tag" data-testid="block-coverage-tag">
            Chunked blocks: {blockCoverage.analyzedBlocks}/{blockCoverage.totalBlocks} (
            {blockCoverage.overlapChars} char overlap)
          </span>
        )}
      </div>
      <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
        <span className="small muted" data-testid="discover-review-scope">{visibleGroupsCount} groups in current filter · {selectedCount} selected across the run</span>
        <button type="button" className="btn btn-sm" aria-expanded={analysisSettingsOpen} onClick={onOpenAnalysisSettings}>Analysis settings</button>
        <span className={sourceRetained ? 'tag tag-green' : 'tag tag-amber'}>
          {sourceRetained ? 'Retained locally' : 'Temporary — source not saved'}
        </span>
        <div className="tabs" role="group" aria-label="Unified Discover view switcher">
          <button
            type="button"
            className="tab-btn"
            data-testid="discover-layout-research-btn"
            aria-pressed={primaryLayout === 'research'}
            onClick={() => onChangeLayoutMode('research')}
          >
            Research
          </button>
          <button
            type="button"
            className="tab-btn"
            data-testid="discover-mode-reading-btn"
            aria-pressed={primaryLayout === 'reading'}
            onClick={() => onChangeLayoutMode('reading')}
          >
            Reading
          </button>
          <button
            type="button"
            className="tab-btn"
            data-testid="discover-layout-ai-btn"
            aria-pressed={aiAssistanceOpen}
            onClick={() => onChangeLayoutMode('ai-assistance')}
          >
            AI assistance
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
  return (
    <div className="metrics-strip" style={{ marginBottom: 0 }}>
      <div className="metric-chip">
        <span>Review groups</span>
        <strong data-testid="review-group-total">{totalReviewGroupsCount}</strong>
      </div>
      <div className="metric-chip">
        <span>Occurrences</span>
        <strong data-testid="occurrence-total">{counts.total}</strong>
      </div>
      <div className="metric-chip">
        <span>Unique concepts matched</span>
        <strong>{counts.uniqueConcepts}</strong>
      </div>
      <div className="metric-chip">
        <span>Unique expressions matched</span>
        <strong>{counts.uniqueExpressions}</strong>
      </div>
      <div className="metric-chip">
        <span>Known forms</span>
        <strong>{counts.known}</strong>
      </div>
      <div className="metric-chip">
        <span>New candidates</span>
        <strong>{counts.newCand}</strong>
      </div>
      <div className="metric-chip">
        <span>Ambiguous / possible</span>
        <strong>{counts.ambiguous}</strong>
      </div>
      {queuedBatchCount > 0 && (
        <div className="metric-chip">
          <span>Queued bulk batches</span>
          <strong data-testid="queued-bulk-batches-count">{queuedBatchCount}</strong>
        </div>
      )}
    </div>
  );
}

export function DiscoverSelectionBar({
  selectedCount, runIsStale, applying, onClearSelection, onPreviewChanges,
}: {
  selectedCount: number;
  runIsStale: boolean;
  applying: boolean;
  onClearSelection: () => void;
  onPreviewChanges: () => void;
}) {
  return (
    <>
      {/* OP03: Sticky bottom approval bar when items are selected */}
      {selectedCount > 0 && (
        <div className="d-action-bar" data-testid="discover-sticky-approval-bar">
          <div className="row-inline" style={{ gap: '0.6rem', flexWrap: 'wrap' }}>
            <strong>{selectedCount} selected</strong>
            <span className="small muted">
              Review selected groups before saving · Lexicon · no additional source retention in this action
            </span>
          </div>
          <div className="row-inline" style={{ gap: '0.45rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={applying}
              onClick={onClearSelection}
            >
              Clear selection
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              data-testid="sticky-preview-changes-btn"
              disabled={runIsStale || applying}
              onClick={() => void onPreviewChanges()}
            >
              Preview changes ({selectedCount})
            </button>
          </div>
        </div>
      )}
    </>
  );
}
