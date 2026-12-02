'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import { listLibrary } from '@/application/library';
import { groupQaFindingsBySpan } from '@/application/writing-qa-grouping';
import type { WritingQaExportFormat } from '@/application/writing-qa-export';
import { AppHeader } from '@/components/AppHeader';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import { BilingualAlignmentPanel } from './BilingualAlignmentPanel';
import type { LibrarySnapshot } from '@/domain/schema';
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

function severityTagClass(severity: QaFindingSeverity): string {
  if (severity === 'warning') return 'tag tag-danger';
  if (severity === 'advisory') return 'tag tag-amber';
  return 'tag tag-indigo';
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
  const documentContext = useDocumentContext();
  const controllerRef = useRef<WritingQaSessionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new WritingQaSessionController();
  }
  const controller = controllerRef.current;

  const [state, setState] = useState<WritingQaControllerState>(() => controller.getState());
  const [browserSnapshot, setBrowserSnapshot] = useState<LibrarySnapshot | null>(null);
  const [libraryLoadError, setLibraryLoadError] = useState<string | null>(null);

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

  // Read-only canonical snapshot load from browser IndexedDB (ZERO writes!)
  useEffect(() => {
    let active = true;
    const loadReadOnlyCanonical = async () => {
      try {
        const repo = getBrowserLibraryRepository();
        const loaded = await listLibrary(repo);
        if (!active) return;
        setBrowserSnapshot(loaded);
        controller.setCanonicalSnapshot(loaded);
        setLibraryLoadError(null);
      } catch (err) {
        if (!active) return;
        setLibraryLoadError(
          err instanceof Error ? err.message : 'Unable to read local canonical library.',
        );
      }
    };
    void loadReadOnlyCanonical();
    return () => {
      active = false;
    };
  }, [controller]);

  // Reset pagination & export notices whenever result changes
  const resultDigest = state.result?.inputDigest ?? null;
  useEffect(() => {
    setFindingsPage(1);
    setExportNotice(null);
    setExportError(null);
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
            <p className="eyebrow">ACADEMIC STUDIO</p>
            <h1>Academic writing and translation support</h1>
            <p className="muted small">
              Check terminology consistency in manuscripts, compare English and Turkish sections,
              and save reusable phrasing without mixing it into your Lexicon.
            </p>
          </div>
          <div className="row-inline">
            <Link href="/phrasebank" className="btn">
              Phrasebank &amp; Editorial
            </Link>
            <Link href="/turkish" className="btn">
              Turkish Morphology
            </Link>
            <Link href="/exchange" className="btn">
              Data Management
            </Link>
          </div>
        </div>

        {/* Academic Studio 3-task overview strip (Frame 10) */}
        <section
          aria-label="Academic Studio tasks"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
            gap: '0.75rem',
          }}
        >
          <button
            type="button"
            className="panel stack-xs"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              borderColor:
                state.mode === 'single-document' ? 'var(--d-primary)' : 'var(--d-border)',
              backgroundColor:
                state.mode === 'single-document' ? 'var(--d-primary-soft)' : 'var(--d-surface)',
              padding: '0.9rem 1rem',
            }}
            onClick={() => controller.setMode('single-document')}
          >
            <span className="status-label">01 / MANUSCRIPT QA</span>
            <strong style={{ fontSize: '1rem', color: 'var(--d-text)' }}>
              Check a manuscript
            </strong>
            <span className="small muted">
              Advisory terminology, protected expression, and editorial rule checks.
            </span>
          </button>

          <button
            type="button"
            className="panel stack-xs"
            style={{
              textAlign: 'left',
              cursor: 'pointer',
              borderColor:
                state.mode === 'bilingual-pair' ? 'var(--d-primary)' : 'var(--d-border)',
              backgroundColor:
                state.mode === 'bilingual-pair' ? 'var(--d-primary-soft)' : 'var(--d-surface)',
              padding: '0.9rem 1rem',
            }}
            onClick={() => controller.setMode('bilingual-pair')}
          >
            <span className="status-label">02 / EN–TR ALIGNMENT</span>
            <strong style={{ fontSize: '1rem', color: 'var(--d-text)' }}>
              Compare English and Turkish
            </strong>
            <span className="small muted">
              Review paragraph pairs before running bilingual terminology and surface parity QA.
            </span>
          </button>

          <Link
            href="/phrasebank"
            className="panel stack-xs"
            style={{
              textDecoration: 'none',
              padding: '0.9rem 1rem',
              backgroundColor: 'var(--d-surface)',
              borderColor: 'var(--d-border)',
              color: 'var(--d-text)',
            }}
          >
            <span className="status-label">03 / PHRASEBANK</span>
            <strong style={{ fontSize: '1rem' }}>Browse Academic Phrasebank &rarr;</strong>
            <span className="small muted">
              Reusable IMRaD academic phrasing and house-style rules kept separate from Lexicon.
            </span>
          </Link>
        </section>

        {/* Shared Temporary Document Session Strip (OP01b / Frame 10 & Frame 18) */}
        {documentContext.source && (
          <div className="d-session-strip" data-testid="studio-shared-document-strip">
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
              <span className="tag tag-green">Temporary document loaded</span>
              <strong className="small">
                {documentContext.discoverSession.sourceTitle ||
                  `Shared ${documentContext.source.parsedDocument.format.toUpperCase()} document`}
              </strong>
              <span className="small muted">
                {documentContext.source.parsedDocument.text.length.toLocaleString('en-US')} UTF-16
                chars · in browser memory only
              </span>
            </div>
            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.45rem' }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  controller.setMode('single-document');
                  controller.setFormat(
                    documentContext.source!.parsedDocument.format as QaDocumentFormat,
                  );
                  controller.setSingleText(documentContext.source!.parsedDocument.text);
                }}
              >
                Use in Manuscript QA
              </button>
              <Link href="/extraction" className="btn btn-sm">
                Return to Discover
              </Link>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => documentContext.clear('source')}
              >
                Clear
              </button>
            </div>
          </div>
        )}

        {/* Mandatory Session-Only & Synthetic-Only Warning Banner */}
        <div
          className="banner banner-warning"
          role="region"
          aria-label="Session-only advisory boundary"
          data-testid="writing-qa-session-warning"
          style={{ marginBottom: 0 }}
        >
          <strong>Session-only advisory QA (G4 NOT READY, G5 NOT ESTABLISHED):</strong> Synthetic
          test texts only — do not paste confidential or real unpublished manuscripts. No automatic
          rewrites are applied, no scientific/translation quality score is produced, zero writes are
          made to your canonical IndexedDB library, and all session text and findings clear on page
          reload.
        </div>

        {libraryLoadError && (
          <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
            <strong>Canonical library read error:</strong> {libraryLoadError}
          </div>
        )}

        {/* Configuration & Input Workbench */}
        <section className="panel stack-md" aria-labelledby="qa-setup-heading">
          <div className="panel-header" style={{ marginBottom: 0 }}>
            <div>
              <p className="status-label">1. AUDIT SCOPE &amp; SYNTHETIC INPUT</p>
              <h2 id="qa-setup-heading">Configure read-only advisory audit</h2>
            </div>
            <div className="tabs" role="tablist" aria-label="QA Mode">
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={state.mode === 'single-document'}
                data-testid="qa-mode-single"
                onClick={() => controller.setMode('single-document')}
              >
                Single Document QA
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={state.mode === 'bilingual-pair'}
                data-testid="qa-mode-bilingual"
                onClick={() => controller.setMode('bilingual-pair')}
              >
                Paired EN/TR Consistency
              </button>
            </div>
          </div>

          {/* Termbase Source & Explicit Synthetic Fixtures Bar */}
          <div className="row-inline">
            <span className="tag tag-indigo" data-testid="qa-termbase-badge">
              Termbase:{' '}
              {state.usingSyntheticDemoSnapshot
                ? `Read-only Synthetic Demo (${state.canonicalSnapshot?.expressions.length ?? 0} expr.)`
                : `Browser IndexedDB Rev ${browserSnapshot?.libraryRevision ?? 0} (${browserSnapshot?.expressions.length ?? 0} expr.)`}
            </span>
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
                ? 'Switch back to Browser Library'
                : 'Use Read-Only Synthetic Demo Termbase'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="load-synthetic-single-btn"
              onClick={() => controller.loadSyntheticSingleMarkdownFixture()}
            >
              Load Synthetic Markdown Fixture
            </button>
            <button
              type="button"
              className="btn btn-sm"
              data-testid="load-synthetic-bilingual-btn"
              onClick={() => controller.loadSyntheticBilingualPairFixture()}
            >
              Load Synthetic EN/TR Pair Fixture
            </button>
          </div>

          {/* Scope Selectors */}
          <div className="form-grid">
            <div className="field">
              <label htmlFor="qa-format">Input format (DOCX excluded)</label>
              <select
                id="qa-format"
                className="select"
                value={state.format}
                onChange={(e) => controller.setFormat(e.target.value as QaDocumentFormat)}
              >
                <option value="markdown">Markdown (.md — excludes code &amp; link URLs)</option>
                <option value="txt">Plain Text (.txt)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="qa-source-lang">
                {state.mode === 'single-document' ? 'Declared language' : 'Source language'}
              </label>
              <select
                id="qa-source-lang"
                className="select"
                value={state.sourceLanguage}
                onChange={(e) => controller.setSourceLanguage(e.target.value as QaLanguage)}
              >
                <option value="en">English (en)</option>
                <option value="tr">Turkish (tr — no silent I/İ/ı folding)</option>
                <option value="undetermined">Undetermined (conservative)</option>
              </select>
            </div>

            {state.mode === 'bilingual-pair' && (
              <div className="field">
                <label htmlFor="qa-target-lang">Target language</label>
                <select
                  id="qa-target-lang"
                  className="select"
                  value={state.targetLanguage}
                  onChange={(e) => controller.setTargetLanguage(e.target.value as QaLanguage)}
                >
                  <option value="tr">Turkish (tr)</option>
                  <option value="en">English (en)</option>
                  <option value="undetermined">Undetermined (skips assessment)</option>
                </select>
              </div>
            )}

            <div className="field">
              <label htmlFor="qa-section">Declared IMRaD section scope</label>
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
              <strong>Active deterministic checks:</strong>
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
                  <span>{chk.label}</span>
                </label>
              ))}
            </div>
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
                  Opt-in Turkish morphology advisories (tr-morph-v3 — requires reviewed lexical
                  classification; compound, possessive &amp; softening hypotheses stay advisory)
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
                  Opt-in English inflection &amp; sentence-initial case advisories (en-morph-v1)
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
                    Opt-in academic Markdown exclusion (md-academic-v1 — excludes math/citations/LaTeX
                    from prose &amp; terminology while preserving numeric QA access)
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
                  <strong>Optional WP05 Editorial Policy &amp; Phrasebank (Read-Only)</strong>
                  <p className="muted small" style={{ margin: 0 }}>
                    Load the WP05 synthetic sample or upload a SHA-256 verified WP05 portable JSON
                    (&le; 2 MiB). Archived phrases and inactive rules are automatically excluded.
                  </p>
                </div>
                <div className="row-inline">
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="load-wp05-sample-btn"
                    onClick={() => void handleLoadWp05Sample()}
                  >
                    Load WP05 Synthetic Sample
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    data-testid="load-saved-phrasebank-policy"
                    onClick={() => void handleLoadSavedPhrasebank()}
                  >
                    Load saved local Phrasebank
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
                      Clear policy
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
                  <span>Synthetic-only consent for portable WP05 JSON upload</span>
                </label>
                <label className="btn btn-sm">
                  Upload WP05 Portable JSON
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
                    <label htmlFor="qa-policy-profile">Active editorial profile</label>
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
                    <label>Loaded policy summary</label>
                    <div className="small muted">
                      {state.loadedPolicy
                        ? `${state.loadedPolicy.literalRules.length} active literal rule(s), ${state.loadedPolicy.preferredVariants.length} active phrase variant(s), ${state.loadedPolicy.conflicts.length} conflict(s), rev ${state.loadedPolicy.workspaceRevision}.`
                        : 'No profile selected.'}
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

          {/* Input Text Editor */}
          {state.mode === 'single-document' ? (
            <div className="field">
              {documentContext.source && (
                <div className="row-inline">
                  <button type="button" className="button button-secondary" onClick={() => { controller.setFormat(documentContext.source!.parsedDocument.format as QaDocumentFormat); controller.setSingleText(documentContext.source!.parsedDocument.text); }}>
                    Use shared document ({documentContext.source.parsedDocument.text.length.toLocaleString('en-US')} UTF-16 chars)
                  </button>
                  <button type="button" className="button button-ghost" onClick={() => documentContext.clear('source')}>Clear shared context</button>
                </div>
              )}
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <label htmlFor="qa-single-textarea">
                  Synthetic manuscript / section text (session-only, never auto-rewritten)
                </label>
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
                placeholder="Paste synthetic scientific text or click 'Load Synthetic Markdown Fixture' above..."
                value={state.singleText}
                onChange={(e) => controller.setSingleText(e.target.value)}
              />
            </div>
          ) : (
            <div className="stack-sm">
              <BilingualAlignmentPanel onApply={(segments) => controller.setPairedSegments(segments)} />
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <span className="small">
                  <strong>
                    Manually Paired Segments ({state.pairedSegments.length} /{' '}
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
                    + Add Segment Pair
                  </button>
                </div>
              </div>

              {state.pairedSegments.length === 0 ? (
                <div className="empty-state">
                  <h3>No paired segments yet</h3>
                  <p>
                    Add a manual source/target segment pair or load the synthetic EN/TR pair
                    fixture above.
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
                          Remove
                        </button>
                      </div>
                      <div className="workbench-grid-equal">
                        <div className="field">
                          <label htmlFor={`src-${seg.id}`}>
                            Source ({state.sourceLanguage})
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
                            Target ({state.targetLanguage})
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
          )}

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
                {state.status === 'running' ? 'Running advisory QA...' : 'Run Advisory QA'}
              </button>
              {state.status === 'running' && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => controller.cancelAudit()}
                >
                  Cancel run
                </button>
              )}
              <button
                type="button"
                className="btn"
                data-testid="clear-session-btn"
                onClick={() => {
                  controller.clearSession(browserSnapshot);
                  setPolicyStatusNotice(null);
                  setPolicyError(null);
                }}
              >
                Clear session
              </button>
            </div>
            <span className="small muted">
              Any edit invalidates prior results immediately to prevent stale review or export.
            </span>
          </div>

          {state.errorMessage && (
            <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
              <strong>QA Audit Notice:</strong> {state.errorMessage}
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
                <p className="status-label">2. READ-ONLY ADVISORY FINDINGS &amp; CONTEXT</p>
                <h2 id="qa-results-heading">
                  Audit Results ({state.result.findings.length} finding
                  {state.result.findings.length === 1 ? '' : 's'})
                </h2>
                <p className="muted small" style={{ margin: 0 }}>
                  {state.result.noQualityScoreDisclosure}
                </p>
              </div>
              <div className="row-inline">
                <span className="tag tag-mono">
                  Digest: {state.result.inputDigest.slice(0, 12)}
                </span>
                <span className="tag">
                  Expr scanned: {state.result.selectedExpressionCount}
                </span>
                <span className="tag">
                  Glossary concepts: {state.result.scopedGlossary.length}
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
                <strong>Incomplete Audit (Export Blocked):</strong>{' '}
                {state.result.incompleteReason}
              </div>
            )}

            {/* Read-only Source / Pair Context Viewer */}
            <div className="stack-sm" data-testid="qa-context-viewer">
              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <span className="small">
                  <strong>Read-only exact UTF-16 span highlight</strong>
                  {selectedFinding ? (
                    <>
                      {' '}
                      — selected: <span className="mono">{selectedFinding.kind}</span>{' '}
                      (<span className="mono">{selectedFinding.observedSurface || 'segment'}</span>)
                    </>
                  ) : null}
                </span>
                {selectedFinding?.protectedOverlap && (
                  <span className="tag tag-amber">
                    Protected Canonical Span — Replacement Disabled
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

            {/* Result Sub-tabs */}
            <div className="tabs" role="tablist" aria-label="QA Result Views">
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'findings'}
                data-testid="tab-qa-findings"
                onClick={() => setResultTab('findings')}
              >
                Findings ({state.result.findings.length})
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'glossary'}
                data-testid="tab-qa-glossary"
                onClick={() => setResultTab('glossary')}
              >
                Scoped Glossary ({state.result.scopedGlossary.length})
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'phrases'}
                data-testid="tab-qa-phrases"
                onClick={() => setResultTab('phrases')}
              >
                Phrase References ({state.result.phraseReferences.length})
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'coverage'}
                data-testid="tab-qa-coverage"
                onClick={() => setResultTab('coverage')}
              >
                Coverage &amp; Limitations
              </button>
              <button
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={resultTab === 'export'}
                data-testid="tab-qa-export"
                onClick={() => setResultTab('export')}
              >
                Advisory Report Export
              </button>
            </div>

            {/* Tab 1: Findings */}
            {resultTab === 'findings' && (
              <div className="stack-sm" data-testid="qa-findings-panel">
                <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                  <div className="row-inline">
                    <label className="small muted" htmlFor="qa-filter-cat">
                      Category:
                    </label>
                    <select
                      id="qa-filter-cat"
                      className="select"
                      style={{ width: 'auto' }}
                      value={categoryFilter}
                      onChange={(e) => {
                        setCategoryFilter(e.target.value as QaFindingCategory | 'all');
                        setFindingsPage(1);
                      }}
                    >
                      <option value="all">All categories</option>
                      <option value="terminology">Terminology</option>
                      <option value="editorial">Editorial</option>
                      <option value="phrasebank">Phrasebank</option>
                      <option value="bilingual">Bilingual</option>
                      <option value="surface">Surface</option>
                    </select>
                    <label className="small muted" htmlFor="qa-filter-sev">
                      Severity:
                    </label>
                    <select
                      id="qa-filter-sev"
                      className="select"
                      style={{ width: 'auto' }}
                      value={severityFilter}
                      onChange={(e) => {
                        setSeverityFilter(e.target.value as QaFindingSeverity | 'all');
                        setFindingsPage(1);
                      }}
                    >
                      <option value="all">All severities</option>
                      <option value="warning">Warning</option>
                      <option value="advisory">Advisory</option>
                      <option value="info">Info</option>
                    </select>
                  </div>
                  <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div className="tabs" role="tablist" aria-label="Findings layout">
                      <button
                        type="button"
                        role="tab"
                        className="tab-btn"
                        aria-selected={findingsViewMode === 'grouped'}
                        data-testid="qa-findings-grouped-toggle"
                        onClick={() => setFindingsViewMode('grouped')}
                      >
                        Grouped by passage ({groupedPageFindings.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        className="tab-btn"
                        aria-selected={findingsViewMode === 'table'}
                        data-testid="qa-findings-table-toggle"
                        onClick={() => setFindingsViewMode('table')}
                      >
                        Flat table ({pageFindings.length})
                      </button>
                    </div>
                    <span className="small muted">
                      Showing {pageFindings.length} of {filteredFindings.length} filtered finding(s)
                      (Page {safePage} / {totalPages})
                    </span>
                  </div>
                </div>

                {pageFindings.length === 0 ? (
                  <div className="empty-state">
                    <h3>No findings match the current filter</h3>
                    <p>Adjust the category/severity filter or run checks with another input.</p>
                  </div>
                ) : findingsViewMode === 'grouped' ? (
                  <div className="stack-sm" data-testid="qa-passage-grouped-list">
                    {groupedPageFindings.map((group) => (
                      <article
                        key={group.groupId}
                        className="concept-card stack-xs"
                        data-testid="qa-passage-group-card"
                      >
                        <div
                          className="row-inline"
                          style={{
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: '0.5rem',
                            borderBottom: '1px solid var(--d-border)',
                            paddingBottom: '0.45rem',
                          }}
                        >
                          <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                            <span className={severityTagClass(group.highestSeverity)}>
                              {group.highestSeverity}
                            </span>
                            <strong className="mono">{group.primarySurface}</strong>
                            <span className="tag">
                              {group.findings.length}{' '}
                              {group.findings.length === 1 ? 'finding' : 'findings on this span'}
                            </span>
                            {group.hasProtectedOverlap && (
                              <span className="tag tag-amber">PROTECTED</span>
                            )}
                            {group.hasAmbiguousHomonym && (
                              <span className="tag tag-amber">Homonym — needs manual choice</span>
                            )}
                          </div>
                          <span className="mono small muted">
                            {group.segmentId ? `${group.segmentId} · ` : ''}
                            {group.sourceSpan
                              ? `src [${group.sourceSpan.start}, ${group.sourceSpan.end})`
                              : ''}
                            {group.targetSpan
                              ? ` tgt [${group.targetSpan.start}, ${group.targetSpan.end})`
                              : ''}
                            {!group.sourceSpan && !group.targetSpan ? 'segment-level' : ''}
                          </span>
                        </div>

                        <div className="stack-xs">
                          {group.findings.map((f) => {
                            const isSelected = selectedFinding?.key === f.key;
                            return (
                              <div
                                key={f.key}
                                role="button"
                                tabIndex={0}
                                data-testid={`qa-finding-row-${f.kind}`}
                                onClick={() => controller.setSelectedFindingKey(f.key)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    controller.setSelectedFindingKey(f.key);
                                  }
                                }}
                                style={{
                                  cursor: 'pointer',
                                  padding: '0.55rem 0.7rem',
                                  borderRadius: '6px',
                                  border: `1px solid ${
                                    isSelected ? 'var(--d-primary)' : 'var(--d-border)'
                                  }`,
                                  backgroundColor: isSelected ? 'var(--d-primary-soft)' : '#ffffff',
                                }}
                              >
                                <div
                                  className="row-inline"
                                  style={{
                                    justifyContent: 'space-between',
                                    flexWrap: 'wrap',
                                    gap: '0.4rem',
                                  }}
                                >
                                  <div
                                    className="row-inline"
                                    style={{ flexWrap: 'wrap', gap: '0.4rem' }}
                                  >
                                    <span className={severityTagClass(f.severity)}>
                                      {f.severity}
                                    </span>
                                    <span className="mono small">{f.kind}</span>
                                    <strong className="mono small">
                                      {f.observedSurface || '—'}
                                    </strong>
                                    {f.protectedOverlap && (
                                      <span className="tag tag-amber">PROTECTED</span>
                                    )}
                                  </div>
                                  <div>
                                    {f.suggestedForm ? (
                                      <span className="tag tag-accent">
                                        Suggestion: {f.suggestedForm}
                                      </span>
                                    ) : (
                                      <span className="small muted">
                                        Suggestion: None (protected/disallowed/N/A)
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="small" style={{ marginTop: '0.3rem' }}>
                                  {f.rationale}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </article>
                    ))}
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Severity / Kind</th>
                          <th>Location (UTF-16)</th>
                          <th>Observed Surface</th>
                          <th>Advisory Suggestion</th>
                          <th>Rationale</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageFindings.map((f) => {
                          const isSelected = selectedFinding?.key === f.key;
                          return (
                            <tr
                              key={f.key}
                              className={isSelected ? 'row-selected' : undefined}
                              style={{ cursor: 'pointer' }}
                              data-testid={`qa-finding-row-${f.kind}`}
                              onClick={() => controller.setSelectedFindingKey(f.key)}
                            >
                              <td>
                                <div
                                  className="stack-sm"
                                  style={{ gap: '0.25rem', alignItems: 'flex-start' }}
                                >
                                  <span className={severityTagClass(f.severity)}>
                                    {f.severity}
                                  </span>
                                  <span className="mono">{f.kind}</span>
                                  <span className="small muted">{f.category}</span>
                                </div>
                              </td>
                              <td className="mono">
                                {f.segmentId ? <div>{f.segmentId}</div> : null}
                                {f.sourceSpan ? (
                                  <div>
                                    src [{f.sourceSpan.start}, {f.sourceSpan.end})
                                  </div>
                                ) : null}
                                {f.targetSpan ? (
                                  <div>
                                    tgt [{f.targetSpan.start}, {f.targetSpan.end})
                                  </div>
                                ) : null}
                                {!f.sourceSpan && !f.targetSpan ? (
                                  <span className="muted">segment-level</span>
                                ) : null}
                              </td>
                              <td>
                                <div
                                  className="stack-sm"
                                  style={{ gap: '0.25rem', alignItems: 'flex-start' }}
                                >
                                  <span className="mono">{f.observedSurface || '—'}</span>
                                  {f.protectedOverlap && (
                                    <span className="tag tag-amber">PROTECTED</span>
                                  )}
                                </div>
                              </td>
                              <td>
                                {f.suggestedForm ? (
                                  <span className="tag tag-accent">{f.suggestedForm}</span>
                                ) : (
                                  <span className="small muted">
                                    None (protected/disallowed/N/A)
                                  </span>
                                )}
                              </td>
                              <td className="small">{f.rationale}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {totalPages > 1 && (
                  <div className="row-inline" style={{ justifyContent: 'flex-end' }}>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage <= 1}
                      onClick={() => setFindingsPage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </button>
                    <span className="small muted">
                      Page {safePage} of {totalPages}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={safePage >= totalPages}
                      onClick={() => setFindingsPage((p) => Math.min(totalPages, p + 1))}
                    >
                      Next
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Scoped Relevant Glossary (Read-Only) */}
            {resultTab === 'glossary' && (
              <div className="stack-sm" data-testid="qa-glossary-panel">
                <p className="muted small" style={{ margin: 0 }}>
                  Read-only scoped glossary listing <strong>only</strong> canonical concepts
                  observed in the analyzed text. Protected expressions are marked explicitly.
                </p>
                {state.result.scopedGlossary.length === 0 ? (
                  <div className="empty-state">
                    <h3>No canonical concepts observed</h3>
                    <p>
                      Load the read-only synthetic demo termbase or add expressions in your local
                      Library to populate a scoped glossary.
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
                        {state.result.scopedGlossary.map((g) => (
                          <tr key={g.conceptId}>
                            <td className="mono">{g.conceptId}</td>
                            <td className="mono">{g.observedSurfaces.join(', ')}</td>
                            <td className="mono">{g.occurrenceCount}</td>
                            <td>
                              <div className="row-inline">
                                {g.ambiguous && (
                                  <span className="tag tag-danger">Ambiguous</span>
                                )}
                                {g.hasProtectedExpression && (
                                  <span className="tag tag-amber">Protected</span>
                                )}
                              </div>
                            </td>
                            <td className="small">
                              {g.expressions.map((e) => (
                                <div key={e.expressionId}>
                                  <span className="mono">{e.text}</span> ({e.languageLabel},{' '}
                                  {e.role}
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
            )}

            {/* Tab 3: Phrasebank References */}
            {resultTab === 'phrases' && (
              <div className="stack-sm" data-testid="qa-phrase-panel">
                <p className="muted small" style={{ margin: 0 }}>
                  Active non-archived WP05 phrasebank preferred variants filtered for language{' '}
                  <strong>{state.result.sourceLanguage}</strong> and section{' '}
                  <strong>{state.result.declaredSection}</strong>. Read-only reference only —
                  never treated as obligatory.
                </p>
                {state.result.phraseReferences.length === 0 ? (
                  <div className="empty-state">
                    <h3>No active phrasebank references in scope</h3>
                    <p>
                      Load the WP05 synthetic sample or a verified WP05 portable workspace in Single
                      Document mode to browse section-matched phrasing references.
                    </p>
                  </div>
                ) : (
                  <div className="concept-list">
                    {state.result.phraseReferences.map((ref) => (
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
            )}

            {/* Tab 4: Coverage, Conflicts & Limitations */}
            {resultTab === 'coverage' && (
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
                      {state.result.coverage.map((c) => (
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

                {state.result.conflicts.length > 0 && (
                  <div className="banner banner-warning" style={{ marginBottom: 0 }}>
                    <strong>Surfaced Editorial Rule Conflicts ({state.result.conflicts.length}):</strong>
                    <ul className="preview-list">
                      {state.result.conflicts.map((conf) => (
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
                    {state.result.limitations.map((lim) => (
                      <li key={lim}>{lim}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {/* Tab 5: Advisory Report Export */}
            {resultTab === 'export' && (
              <div className="stack-md" data-testid="qa-export-panel">
                <div className="banner banner-info" style={{ marginBottom: 0 }}>
                  <strong>Privacy-first advisory report export:</strong> By default, exports omit
                  full manuscript source text and unrequested surrounding context, while still
                  including <strong>matched surface substrings</strong> (
                  <code>observedSurface</code>), advisory suggestions, rationales, and scoped
                  glossary terms for emitted findings. Advisory JSON reports use format{' '}
                  <code>termforge-writing-qa-report</code> v1 and are intentionally incompatible
                  with canonical Library backups.
                </div>

                <div className="stack-sm">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={includeExcerpts}
                      data-testid="export-include-excerpts-checkbox"
                      onChange={(e) => {
                        setIncludeExcerpts(e.target.checked);
                        if (!e.target.checked) setSyntheticExcerptConsent(false);
                      }}
                    />
                    <span>
                      Include bounded context excerpts around matched spans (&plusmn;48 chars max)
                    </span>
                  </label>

                  {includeExcerpts && (
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={syntheticExcerptConsent}
                        data-testid="export-excerpt-consent-checkbox"
                        onChange={(e) => setSyntheticExcerptConsent(e.target.checked)}
                      />
                      <span>
                        I confirm this session contains synthetic text only and consent to exporting
                        bounded context excerpts (G4 NOT READY).
                      </span>
                    </label>
                  )}
                </div>

                <div className="row-inline">
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-testid="export-qa-json-btn"
                    disabled={
                      state.result.incomplete || (includeExcerpts && !syntheticExcerptConsent)
                    }
                    onClick={() => handleDownloadReport('json')}
                  >
                    Download JSON Report
                  </button>
                  <button
                    type="button"
                    className="btn"
                    data-testid="export-qa-md-btn"
                    disabled={
                      state.result.incomplete || (includeExcerpts && !syntheticExcerptConsent)
                    }
                    onClick={() => handleDownloadReport('markdown')}
                  >
                    Download Markdown Report
                  </button>
                  <button
                    type="button"
                    className="btn"
                    data-testid="export-qa-csv-btn"
                    disabled={
                      state.result.incomplete || (includeExcerpts && !syntheticExcerptConsent)
                    }
                    onClick={() => handleDownloadReport('csv')}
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
            )}
          </section>
        ) : (
          <section className="empty-state" data-testid="qa-empty-results">
            <h3>No active audit result</h3>
            <p>
              Enter synthetic text (or load a synthetic fixture above) and click{' '}
              <strong>Run Advisory QA</strong>. All inputs and results remain session-only in memory
              and clear automatically on page reload.
            </p>
          </section>
        )}
      </main>
    </>
  );
}
