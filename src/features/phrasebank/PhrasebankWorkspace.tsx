'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  buildWp06EditorialQaPolicy,
  detectEditorialRuleConflicts,
  inspectEditorialProfile,
} from '@/application/editorial-profiles';
import { listLibrary } from '@/application/library';
import {
  searchPhrasebank,
  type PhraseSearchLanguageFilter,
  type PhraseSearchSortMode,
} from '@/application/phrasebank-discovery';
import type { PhrasebankPresentationFormat } from '@/application/phrasebank-export';
import { AppHeader } from '@/components/AppHeader';
import {
  ACADEMIC_REGISTER_LABELS,
  EDITORIAL_RULE_KIND_LABELS,
  IMRAD_SECTION_LABELS,
  isPhraseEditorialWorkspaceEmpty,
  PHRASEBANK_LIMITS,
  RHETORICAL_FUNCTION_LABELS,
  type AcademicRegister,
  type EditorialProfileLocale,
  type EditorialRuleKind,
  type EditorialRuleScope,
  type ImradSection,
  type PhraseEquivalenceKind,
  type PhraseKind,
  type RhetoricalFunction,
  type VariantRole,
} from '@/domain/phrasebank';
import {
  formatLanguageUse,
  type LanguageUse,
  type LibrarySnapshot,
} from '@/domain/schema';
import { SYNTHETIC_IMRAD_DEMO_TEXT } from '@/domain/synthetic-phrasebank-sample';
import {
  PhrasebankSessionController,
  type PhrasebankControllerState,
} from './phrasebank-controller';

type WorkspaceTab = 'phrases' | 'editorial' | 'ngram' | 'portable';

const PAGE_SIZE = 25;

function parseLanguageOption(code: string): LanguageUse {
  if (code === 'shared') return { kind: 'shared' };
  if (code === 'undetermined') return { kind: 'undetermined' };
  if (code === 'en' || code === 'en-US' || code === 'en-GB' || code === 'tr') {
    return { kind: 'language', tag: code };
  }
  return { kind: 'undetermined' };
}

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

export function PhrasebankWorkspace() {
  const controllerRef = useRef<PhrasebankSessionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new PhrasebankSessionController();
  }
  const [state, setState] = useState<PhrasebankControllerState>(() =>
    controllerRef.current!.getState(),
  );

  // Read-only canonical snapshot (NEVER written from /phrasebank)
  const [canonicalSnapshot, setCanonicalSnapshot] = useState<LibrarySnapshot | null>(null);
  const [canonicalLookupQuery, setCanonicalLookupQuery] = useState('');

  // Tab navigation
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('phrases');

  // Phrases search/filter & pagination state
  const [searchQuery, setSearchQuery] = useState('');
  const [advisoryFoldedSearch, setAdvisoryFoldedSearch] = useState(false);
  const [languageFilter, setLanguageFilter] = useState<PhraseSearchLanguageFilter>('all');
  const [sectionFilter, setSectionFilter] = useState<'all' | ImradSection>('all');
  const [functionFilter, setFunctionFilter] = useState<'all' | RhetoricalFunction>('all');
  const [registerFilter, setRegisterFilter] = useState<'all' | AcademicRegister>('all');
  const [kindFilter, setKindFilter] = useState<'all' | PhraseKind>('all');
  const [roleFilter, setRoleFilter] = useState<'all' | VariantRole>('all');
  const [sortMode, setSortMode] = useState<PhraseSearchSortMode>('alphabetical');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);

  // Create phrase form state
  const [newPhraseKind, setNewPhraseKind] = useState<PhraseKind>('phrase');
  const [newPhraseSection, setNewPhraseSection] = useState<ImradSection>('methods');
  const [newPhraseFn, setNewPhraseFn] = useState<RhetoricalFunction>('methods-analysis');
  const [newPhraseRegister, setNewPhraseRegister] = useState<AcademicRegister>('formal-academic');
  const [newPhraseEquiv, setNewPhraseEquiv] = useState<PhraseEquivalenceKind>('unpaired');
  const [newPhrasePattern, setNewPhrasePattern] = useState('');
  const [newPhraseRestrictions, setNewPhraseRestrictions] = useState('');
  const [newVariantText, setNewVariantText] = useState('');
  const [newVariantLang, setNewVariantLang] = useState('en');
  const [newVariantRole, setNewVariantRole] = useState<VariantRole>('preferred');

  // Add variant quick form state
  const [addVariantTargetId, setAddVariantTargetId] = useState<string | null>(null);
  const [extraVariantText, setExtraVariantText] = useState('');
  const [extraVariantLang, setExtraVariantLang] = useState('tr');
  const [extraVariantRole, setExtraVariantRole] = useState<VariantRole>('alternative');

  // Editorial profile & rule form state
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [newRuleKind, setNewRuleKind] = useState<EditorialRuleKind>('avoid-form');
  const [newRuleLang, setNewRuleLang] = useState('en');
  const [newRuleScope, setNewRuleScope] = useState<EditorialRuleScope>('methods');
  const [newRuleTarget, setNewRuleTarget] = useState('');
  const [newRuleReplacement, setNewRuleReplacement] = useState('');
  const [newRuleRationale, setNewRuleRationale] = useState('');
  const [newRuleCaseSensitive, setNewRuleCaseSensitive] = useState(true);
  const [attachRuleToProfile, setAttachRuleToProfile] = useState(true);

  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileLocale, setNewProfileLocale] =
    useState<EditorialProfileLocale>('bilingual-en-tr');
  const [newProfileDescription, setNewProfileDescription] = useState('');

  // Bounded N-Gram Demo state
  const [ngramText, setNgramText] = useState('');
  const [ngramMinN, setNgramMinN] = useState(2);
  const [ngramMaxN, setNgramMaxN] = useState(5);

  // Portable reopen consent checkboxes
  const [portableSyntheticConsent, setPortableSyntheticConsent] = useState(false);
  const [portableDiscardConfirm, setPortableDiscardConfirm] = useState(false);
  const [sampleDiscardConfirm, setSampleDiscardConfirm] = useState(false);
  const [durablePersistenceConsent, setDurablePersistenceConsent] = useState(false);
  const [durableDiscardConfirm, setDurableDiscardConfirm] = useState(false);
  const portableFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const controller = new PhrasebankSessionController({
      onStateChange: (next) => setState(next),
      workspaceStore: getBrowserLibraryRepository(),
    });
    controllerRef.current = controller;
    setState(controller.getState());
    void controller.inspectDurableWorkspace();

    let active = true;
    void (async () => {
      try {
        const snap = await listLibrary(getBrowserLibraryRepository());
        if (active) setCanonicalSnapshot(snap);
      } catch {
        // Read-only lookup degrades gracefully if IndexedDB is unavailable
      }
    })();

    return () => {
      active = false;
      controller.unmount();
    };
  }, []);

  const workspace = state.workspace;
  const workspaceIsEmpty = useMemo(
    () => isPhraseEditorialWorkspaceEmpty(workspace),
    [workspace],
  );

  // Keep selectedProfileId synced when profiles are loaded/cleared
  const effectiveProfileId = useMemo(() => {
    if (workspace.profiles.length === 0) return '';
    if (workspace.profiles.some((p) => p.id === selectedProfileId)) {
      return selectedProfileId;
    }
    return workspace.profiles[0].id;
  }, [workspace.profiles, selectedProfileId]);

  const searchResult = useMemo(
    () =>
      searchPhrasebank(workspace, {
        query: searchQuery,
        advisoryFoldedSearch,
        language: languageFilter,
        section: sectionFilter,
        rhetoricalFunction: functionFilter,
        register: registerFilter,
        kind: kindFilter,
        variantRole: roleFilter,
        sort: sortMode,
        includeArchived,
      }),
    [
      workspace,
      searchQuery,
      advisoryFoldedSearch,
      languageFilter,
      sectionFilter,
      functionFilter,
      registerFilter,
      kindFilter,
      roleFilter,
      sortMode,
      includeArchived,
    ],
  );

  const totalPages = Math.max(1, Math.ceil(searchResult.items.length / PAGE_SIZE));
  const safePageIndex = Math.min(pageIndex, totalPages - 1);
  const pageItems = useMemo(
    () => searchResult.items.slice(safePageIndex * PAGE_SIZE, (safePageIndex + 1) * PAGE_SIZE),
    [searchResult.items, safePageIndex],
  );

  const workspaceRuleConflicts = useMemo(
    () => detectEditorialRuleConflicts(workspace.rules),
    [workspace.rules],
  );

  const profileInspection = useMemo(() => {
    if (!effectiveProfileId) return null;
    try {
      return inspectEditorialProfile(workspace, effectiveProfileId);
    } catch {
      return null;
    }
  }, [workspace, effectiveProfileId]);

  const wp06PolicyPreview = useMemo(() => {
    if (!effectiveProfileId) return null;
    try {
      const protectedSurfaces = canonicalSnapshot
        ? canonicalSnapshot.expressions.map((e) => e.text)
        : [];
      return buildWp06EditorialQaPolicy(workspace, effectiveProfileId, protectedSurfaces);
    } catch {
      return null;
    }
  }, [workspace, effectiveProfileId, canonicalSnapshot]);

  const canonicalLookupMatches = useMemo(() => {
    if (!canonicalSnapshot || canonicalLookupQuery.trim().length === 0) return [];
    const q = canonicalLookupQuery.trim();
    return canonicalSnapshot.expressions
      .filter((expr) => expr.text.includes(q))
      .slice(0, 12);
  }, [canonicalSnapshot, canonicalLookupQuery]);

  const handleSavePortable = async () => {
    const serialized = await controllerRef.current!.buildPortableSave();
    if (serialized) {
      triggerBrowserDownload(
        serialized.jsonText,
        serialized.filename,
        'application/json;charset=utf-8',
      );
    }
  };

  const handleExportPresentation = (format: PhrasebankPresentationFormat) => {
    const result = controllerRef.current!.runPresentationExport(format, {
      query: searchQuery,
      advisoryFoldedSearch,
      language: languageFilter,
      section: sectionFilter,
      rhetoricalFunction: functionFilter,
      register: registerFilter,
      kind: kindFilter,
      variantRole: roleFilter,
      sort: sortMode,
      includeArchived,
    });
    triggerBrowserDownload(result.content, result.filename, result.mimeType);
  };

  const handleCreatePhraseSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const proposal = await controllerRef.current!.proposeCreatePhrase({
      kind: newPhraseKind,
      rhetoricalFunction: newPhraseFn,
      section: newPhraseSection,
      register: newPhraseRegister,
      grammaticalPattern: newPhrasePattern,
      usageRestrictions: newPhraseRestrictions,
      equivalenceKind: newPhraseEquiv,
      firstVariantText: newVariantText,
      firstVariantLanguage: parseLanguageOption(newVariantLang),
      firstVariantRole: newVariantRole,
    });
    if (proposal) {
      setNewVariantText('');
      setNewPhrasePattern('');
      setNewPhraseRestrictions('');
    }
  };

  const handleAddVariantSubmit = async (event: React.FormEvent, phraseId: string) => {
    event.preventDefault();
    const proposal = await controllerRef.current!.proposeAddVariant({
      phraseId,
      text: extraVariantText,
      language: parseLanguageOption(extraVariantLang),
      role: extraVariantRole,
    });
    if (proposal) {
      setExtraVariantText('');
      setAddVariantTargetId(null);
    }
  };

  const handleCreateRuleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const proposal = await controllerRef.current!.proposeCreateRule({
      kind: newRuleKind,
      language: parseLanguageOption(newRuleLang),
      scopeSection: newRuleScope,
      literalTarget: newRuleTarget,
      preferredReplacement: newRuleReplacement,
      rationale: newRuleRationale,
      caseSensitive: newRuleCaseSensitive,
      attachToProfileId: attachRuleToProfile && effectiveProfileId ? effectiveProfileId : undefined,
    });
    if (proposal) {
      setNewRuleTarget('');
      setNewRuleReplacement('');
      setNewRuleRationale('');
    }
  };

  const handleCreateProfileSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const proposal = await controllerRef.current!.proposeCreateProfile({
      name: newProfileName,
      locale: newProfileLocale,
      description: newProfileDescription,
      ruleIds: workspace.rules.filter((r) => r.active).map((r) => r.id),
    });
    if (proposal) {
      setNewProfileName('');
      setNewProfileDescription('');
    }
  };

  return (
    <>
      <AppHeader revision={canonicalSnapshot?.libraryRevision ?? null} />
      <main className="workspace-container stack-md">
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">ACADEMIC STUDIO / PHRASEBANK</p>
            <h1>Academic Phrasebank &amp; Editorial Profiles</h1>
            <p className="muted small">
              Reusable academic phrasing organized by manuscript section and rhetorical function,
              plus declarative house-style rules. Saved separately from your Lexicon — phrases never
              enter your terminology concepts or canonical library backups.
            </p>
          </div>
          <div className="row-inline">
            <Link href="/writing-qa" className="btn">
              Back to Academic Studio
            </Link>
            <Link href="/exchange" className="btn">
              Data Management
            </Link>
            <button
              type="button"
              className="btn"
              data-testid="load-synthetic-sample-btn"
              onClick={() => {
                const ok = controllerRef.current!.loadSyntheticSample({
                  confirmDiscardNonEmpty: sampleDiscardConfirm,
                });
                if (ok) setSampleDiscardConfirm(false);
              }}
            >
              Load synthetic EN/TR IMRaD sample
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-testid="save-portable-workspace-btn"
              disabled={!state.portableBudget.portableSaveable}
              title={
                state.portableBudget.portableSaveable
                  ? undefined
                  : 'Session exceeds the 200,000-char / 2 MiB portable JSON save limit'
              }
              onClick={() => void handleSavePortable()}
            >
              Save portable workspace JSON
            </button>
            <button
              type="button"
              className="btn"
              data-testid="clear-phrasebank-session-btn"
              onClick={() => {
                controllerRef.current!.clearSession();
                setPortableDiscardConfirm(false);
                setSampleDiscardConfirm(false);
              }}
            >
              Clear session
            </button>
          </div>
        </div>

        <section className="panel stack-sm" aria-labelledby="phrasebank-persistence-heading" data-testid="phrasebank-local-persistence">
          <h2 id="phrasebank-persistence-heading">Optional local Phrasebank persistence</h2>
          <p className="muted small" style={{ margin: 0 }}>
            Session memory remains the default. Saving here writes only the separate Phrasebank record in this browser; it never enters canonical library backups or leaves this device. Opening a saved workspace is always explicit.
          </p>
          {!state.persistenceIdentity && (
            <label className="checkbox-row small">
              <input
                type="checkbox"
                data-testid="phrasebank-persistence-consent"
                checked={durablePersistenceConsent}
                onChange={(event) => setDurablePersistenceConsent(event.target.checked)}
              />
              I explicitly consent to save this Phrasebank session in this browser’s local IndexedDB.
            </label>
          )}
          {state.durableWorkspaceExists && !workspaceIsEmpty && !state.persistenceIdentity && (
            <label className="checkbox-row small">
              <input type="checkbox" checked={durableDiscardConfirm} onChange={(event) => setDurableDiscardConfirm(event.target.checked)} />
              I reviewed that opening the saved workspace will replace this in-memory session.
            </label>
          )}
          <div className="row-inline">
            {!state.persistenceIdentity && (
              <button
                type="button"
                className="btn btn-primary"
                data-testid="save-phrasebank-locally"
                disabled={!durablePersistenceConsent || state.persistenceBusy || !state.portableBudget.portableSaveable}
                onClick={() => void controllerRef.current!.enableDurablePersistence()}
              >
                Save current session locally
              </button>
            )}
            {state.durableWorkspaceExists && !state.persistenceIdentity && (
              <button
                type="button"
                className="btn"
                data-testid="open-saved-phrasebank"
                disabled={state.persistenceBusy || (!workspaceIsEmpty && !durableDiscardConfirm)}
                onClick={() => void controllerRef.current!.openDurableWorkspace()}
              >
                Open saved local workspace
              </button>
            )}
            {state.persistenceIdentity && (
              <>
                <span className="muted small" data-testid="phrasebank-persistence-revision">
                  Saving locally · generation {state.persistenceIdentity.workspaceGeneration} · Rev {state.persistenceIdentity.workspaceRevision}
                </span>
                <button type="button" className="btn" data-testid="stop-phrasebank-local-saving" disabled={state.applyingProposal || state.persistenceBusy} onClick={() => controllerRef.current!.stopDurablePersistence()}>
                  Stop saving future edits
                </button>
                <button
                  type="button"
                  className="btn"
                  data-testid="delete-saved-phrasebank"
                  disabled={state.persistenceBusy}
                  onClick={() => {
                    if (window.confirm('Permanently delete the saved local Phrasebank workspace from this browser?')) {
                      void controllerRef.current!.deleteDurableWorkspace();
                    }
                  }}
                >
                  Delete saved local workspace
                </button>
              </>
            )}
          </div>
        </section>

        {/* Mandatory unsaved-session warning banner */}
        <div
          className="banner banner-warning"
          role="status"
          data-testid="phrasebank-session-warning"
          style={{ marginBottom: 0 }}
        >
          {state.persistenceIdentity ? (
            <>
              <strong>Explicit local persistence enabled (G4 NOT READY — synthetic fixtures only):</strong>{' '}
              Reviewed changes are saved to this browser’s independent Phrasebank workspace using revision checks. This record is{' '}
              <strong>NOT included</strong> in canonical <span className="mono">termforge-backup</span> v1 files.
            </>
          ) : (
            <>
              <strong>Session-only by default (G4 NOT READY — synthetic fixtures only):</strong>{' '}
              Unsaved Phrasebank &amp; Editorial changes are kept in browser memory only and are{' '}
              <strong>lost on page reload</strong>. Use <strong>Save portable workspace JSON</strong> or explicitly enable the separate local persistence option above to keep them across reloads. Neither option writes to the canonical terminology library.
            </>
          )}
        </div>

        {!workspaceIsEmpty && (
          <label className="checkbox-row small muted">
            <input
              type="checkbox"
              checked={sampleDiscardConfirm}
              onChange={(event) => setSampleDiscardConfirm(event.target.checked)}
            />
            <span>
              Confirm discarding current session workspace edits if reloading the built-in synthetic
              sample
            </span>
          </label>
        )}

        {/* Metrics strip */}
        <div className="metrics-strip" style={{ marginBottom: 0 }}>
          <div className="metric-chip" data-testid="phrasebank-revision">
            <strong>Rev {workspace.workspaceRevision}</strong>
            <span>session workspace</span>
          </div>
          <div className="metric-chip">
            <strong>
              {workspace.phrases.length} / {PHRASEBANK_LIMITS.maxPhrases}
            </strong>
            <span>phrases</span>
          </div>
          <div className="metric-chip">
            <strong>
              {workspace.variants.length} / {PHRASEBANK_LIMITS.maxVariants}
            </strong>
            <span>variants</span>
          </div>
          <div className="metric-chip">
            <strong>
              {workspace.rules.length} / {PHRASEBANK_LIMITS.maxRules}
            </strong>
            <span>literal rules</span>
          </div>
          <div className="metric-chip">
            <strong>
              {workspace.profiles.length} / {PHRASEBANK_LIMITS.maxProfiles}
            </strong>
            <span>profiles</span>
          </div>
          <div className="metric-chip">
            <strong>{workspaceRuleConflicts.length}</strong>
            <span>advisory conflicts</span>
          </div>
          <div className="metric-chip">
            <strong>
              {canonicalSnapshot ? `Rev ${canonicalSnapshot.libraryRevision}` : 'Read-only'}
            </strong>
            <span>canonical library (isolated)</span>
          </div>
          <div className="metric-chip" data-testid="phrasebank-portable-budget">
            <strong>
              {state.portableBudget.estimatedChars.toLocaleString('en-US')} /{' '}
              {state.portableBudget.maxPortableChars.toLocaleString('en-US')} chars
            </strong>
            <span>
              {state.portableBudget.portableSaveable
                ? `portable save OK (${state.portableBudget.utilizationPercent}%)`
                : 'exceeds portable cap'}
            </span>
          </div>
        </div>

        {(state.portableBudget.approachingLimit || !state.portableBudget.portableSaveable) && (
          <div
            className={state.portableBudget.portableSaveable ? 'banner banner-warning' : 'banner banner-error'}
            role={state.portableBudget.portableSaveable ? 'status' : 'alert'}
            data-testid="phrasebank-portable-limit-warning"
            style={{ marginBottom: 0 }}
          >
            <strong>
              {state.portableBudget.portableSaveable
                ? 'Approaching portable save limit:'
                : 'Portable JSON save limit exceeded (fail-closed):'}
            </strong>{' '}
            In-session state permits up to {PHRASEBANK_LIMITS.maxPhrases.toLocaleString('en-US')}{' '}
            phrases / {PHRASEBANK_LIMITS.maxVariants.toLocaleString('en-US')} variants, whereas
            portable workspace JSON files are capped at{' '}
            {state.portableBudget.maxPortableChars.toLocaleString('en-US')} UTF-16 chars / 2 MiB
            (current estimate: {state.portableBudget.estimatedChars.toLocaleString('en-US')} chars).{' '}
            {state.portableBudget.portableSaveable
              ? 'Save a portable workspace JSON or trim/archive entries before crossing 200,000 chars.'
              : 'Portable JSON saving is blocked to prevent oversized files; CSV/Markdown/TXT presentation export and session clearing remain available.'}
          </div>
        )}

        {state.error && (
          <div className="banner banner-error" role="alert" data-testid="phrasebank-error">
            <strong>Action blocked:</strong> {state.error}
          </div>
        )}

        {state.notice && (
          <div className="banner banner-info" role="status" data-testid="phrasebank-notice">
            {state.notice}
          </div>
        )}

        {/* Reviewed Session Change Preview (always visible when a proposal is staged) */}
        {state.pendingProposal && (
          <section
            className="panel stack-sm"
            aria-labelledby="proposal-preview-heading"
            data-testid="phrasebank-proposal-preview"
            style={{ borderColor: 'var(--accent)', borderWidth: '2px' }}
          >
            <div className="panel-header" style={{ marginBottom: 0 }}>
              <div>
                <p className="status-label">REVIEWED SESSION CHANGE PREVIEW</p>
                <h2 id="proposal-preview-heading">
                  Confirm before applying to session workspace (Rev {workspace.workspaceRevision}{' '}
                  &rarr; Rev {workspace.workspaceRevision + 1})
                </h2>
              </div>
              <span className="tag tag-mono">
                SHA-256 {state.pendingProposal.digest.slice(0, 14)}&hellip;
              </span>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              {state.pendingProposal.sessionOnlyDisclosure}
            </p>
            <ul className="preview-list">
              {state.pendingProposal.previews.map((item) => (
                <li key={item.opId}>
                  <span className="tag tag-accent">{item.kind}</span>{' '}
                  <span className="muted">Before:</span> {item.beforeSummary} &rarr;{' '}
                  <strong>After:</strong> {item.afterSummary}
                </li>
              ))}
            </ul>
            <div className="row-inline">
              <button
                type="button"
                className="btn btn-primary"
                data-testid="approve-phrasebank-proposal-btn"
                disabled={state.applyingProposal}
                onClick={() => void controllerRef.current!.approveAndApplyProposal()}
              >
                {state.applyingProposal ? 'Applying...' : 'Approve & apply to session'}
              </button>
              <button
                type="button"
                className="btn"
                data-testid="cancel-phrasebank-proposal-btn"
                disabled={state.applyingProposal}
                onClick={() => controllerRef.current!.cancelProposal()}
              >
                Cancel proposal
              </button>
            </div>
          </section>
        )}

        {/* Accessible Tabs */}
        <div
          role="tablist"
          aria-label="Phrasebank and Editorial Sections"
          className="tabs"
          style={{ alignSelf: 'flex-start' }}
        >
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'phrases'}
            data-testid="tab-phrases"
            onClick={() => setActiveTab('phrases')}
          >
            Phrases &amp; Collocations ({workspace.phrases.length})
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'editorial'}
            data-testid="tab-editorial"
            onClick={() => setActiveTab('editorial')}
          >
            Editorial Profiles &amp; Rules ({workspace.rules.length})
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'ngram'}
            data-testid="tab-ngram"
            onClick={() => setActiveTab('ngram')}
          >
            Bounded N-Gram Demo
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'portable'}
            data-testid="tab-portable"
            onClick={() => setActiveTab('portable')}
          >
            Portable Save / Open &amp; Export
          </button>
        </div>

        {/* TAB 1: PHRASES & COLLOCATIONS */}
        {activeTab === 'phrases' && (
          <div className="workbench-grid">
            <section className="panel stack-md" aria-labelledby="phrase-list-heading">
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <div>
                  <p className="status-label">EXACT &amp; MULTI-FACET DISCOVERY (P4)</p>
                  <h2 id="phrase-list-heading">
                    Phrasebank Entries ({searchResult.totalMatches})
                  </h2>
                </div>
                <span className="tag">
                  Mode: {searchResult.matchMode === 'exact' ? 'Exact UTF-16' : 'Advisory Folded'}
                </span>
              </div>

              {/* Unified Design D Frame 13: Quick manuscript section filter buttons */}
              <div
                className="row-inline"
                role="group"
                aria-label="Filter phrases by manuscript section"
                data-testid="phrasebank-section-quick-filters"
                style={{ flexWrap: 'wrap', gap: '0.4rem' }}
              >
                <button
                  type="button"
                  className={sectionFilter === 'all' ? 'btn btn-sm btn-primary' : 'btn btn-sm'}
                  onClick={() => {
                    setSectionFilter('all');
                    setPageIndex(0);
                  }}
                >
                  All sections
                </button>
                {(Object.entries(IMRAD_SECTION_LABELS) as Array<[ImradSection, string]>).map(
                  ([secKey, label]) => (
                    <button
                      key={secKey}
                      type="button"
                      className={
                        sectionFilter === secKey ? 'btn btn-sm btn-primary' : 'btn btn-sm'
                      }
                      onClick={() => {
                        setSectionFilter(secKey);
                        setPageIndex(0);
                      }}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>

              <div
                className="form-grid"
                style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(9.5rem, 1fr))', gap: '0.55rem' }}
              >
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label htmlFor="phrase-search-input">
                    Search phrases &amp; variants (exact case &amp; Unicode by default)
                  </label>
                  <input
                    id="phrase-search-input"
                    data-testid="phrase-search-input"
                    type="text"
                    className="input"
                    placeholder="Try p53, P53, İstatistiksel, et al., kısıtlılığı..."
                    value={searchQuery}
                    onChange={(event) => {
                      setSearchQuery(event.target.value);
                      setPageIndex(0);
                    }}
                  />
                </div>

                <div className="field">
                  <label htmlFor="filter-language">Language</label>
                  <select
                    id="filter-language"
                    className="select"
                    value={languageFilter}
                    onChange={(event) => {
                      setLanguageFilter(event.target.value as PhraseSearchLanguageFilter);
                      setPageIndex(0);
                    }}
                  >
                    <option value="all">All languages</option>
                    <option value="en">English (en)</option>
                    <option value="tr">Turkish (tr)</option>
                    <option value="shared">Shared</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="filter-section">IMRaD Section</label>
                  <select
                    id="filter-section"
                    className="select"
                    value={sectionFilter}
                    onChange={(event) => {
                      setSectionFilter(event.target.value as 'all' | ImradSection);
                      setPageIndex(0);
                    }}
                  >
                    <option value="all">All sections</option>
                    {Object.entries(IMRAD_SECTION_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="filter-function">Rhetorical Function</label>
                  <select
                    id="filter-function"
                    className="select"
                    value={functionFilter}
                    onChange={(event) => {
                      setFunctionFilter(event.target.value as 'all' | RhetoricalFunction);
                      setPageIndex(0);
                    }}
                  >
                    <option value="all">All functions</option>
                    {Object.entries(RHETORICAL_FUNCTION_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="filter-register">Register</label>
                  <select
                    id="filter-register"
                    className="select"
                    value={registerFilter}
                    onChange={(event) => {
                      setRegisterFilter(event.target.value as 'all' | AcademicRegister);
                      setPageIndex(0);
                    }}
                  >
                    <option value="all">All registers</option>
                    {Object.entries(ACADEMIC_REGISTER_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="filter-kind">Kind</label>
                  <select
                    id="filter-kind"
                    className="select"
                    value={kindFilter}
                    onChange={(event) => {
                      setKindFilter(event.target.value as 'all' | PhraseKind);
                      setPageIndex(0);
                    }}
                  >
                    <option value="all">Phrases &amp; Collocations</option>
                    <option value="phrase">Phrase</option>
                    <option value="collocation">Collocation</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="filter-role">Variant Role</label>
                  <select
                    id="filter-role"
                    className="select"
                    value={roleFilter}
                    onChange={(event) => {
                      setRoleFilter(event.target.value as 'all' | VariantRole);
                      setPageIndex(0);
                    }}
                  >
                    <option value="all">All roles</option>
                    <option value="preferred">Preferred</option>
                    <option value="alternative">Alternative</option>
                    <option value="unspecified">Unspecified</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="filter-sort">Deterministic Sort</label>
                  <select
                    id="filter-sort"
                    className="select"
                    value={sortMode}
                    onChange={(event) => setSortMode(event.target.value as PhraseSearchSortMode)}
                  >
                    <option value="alphabetical">Alphabetical (UTF-16)</option>
                    <option value="section">By IMRaD Section</option>
                    <option value="function">By Rhetorical Function</option>
                  </select>
                </div>
              </div>

              <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                <label className="checkbox-row small">
                  <input
                    type="checkbox"
                    data-testid="advisory-folded-search-toggle"
                    checked={advisoryFoldedSearch}
                    onChange={(event) => {
                      setAdvisoryFoldedSearch(event.target.checked);
                      setPageIndex(0);
                    }}
                  />
                  <span>
                    Advisory case-folded lookup (display filter only; never merges or alters exact
                    variants)
                  </span>
                </label>
                <label className="checkbox-row small">
                  <input
                    type="checkbox"
                    checked={includeArchived}
                    onChange={(event) => {
                      setIncludeArchived(event.target.checked);
                      setPageIndex(0);
                    }}
                  />
                  <span>Include archived</span>
                </label>
              </div>

              {pageItems.length === 0 ? (
                <div className="empty-state" data-testid="phrasebank-empty-state">
                  <h3>
                    {workspace.phrases.length === 0
                      ? 'Phrasebank session is empty (Rev 0)'
                      : 'No phrases match the active filters'}
                  </h3>
                  <p>
                    {workspace.phrases.length === 0
                      ? 'Load the project-authored synthetic EN/TR IMRaD sample, open a saved portable workspace file, or propose a new phrase on the right.'
                      : 'Adjust your search query or facet filters to view entries.'}
                  </p>
                </div>
              ) : (
                <div className="concept-list" data-testid="phrase-list">
                  {pageItems.map((entry) => (
                    <article
                      key={entry.phrase.id}
                      className="concept-card stack-sm"
                      data-testid={`phrase-card-${entry.phrase.id}`}
                    >
                      <div className="concept-card-header" style={{ marginBottom: 0 }}>
                        <div className="row-inline">
                          <span className="tag tag-accent">{entry.phrase.kind}</span>
                          <span className="tag tag-indigo">
                            {IMRAD_SECTION_LABELS[entry.phrase.section]}
                          </span>
                          <span className="tag">
                            {RHETORICAL_FUNCTION_LABELS[entry.phrase.rhetoricalFunction]}
                          </span>
                          <span className="tag">{entry.phrase.equivalenceKind}</span>
                          {entry.phrase.sourceMarker === 'synthetic-sample' && (
                            <span className="tag tag-amber">synthetic-sample</span>
                          )}
                          {entry.phrase.archived && (
                            <span className="tag tag-danger">archived</span>
                          )}
                        </div>
                        <div className="actions-nowrap">
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              setAddVariantTargetId(
                                addVariantTargetId === entry.phrase.id ? null : entry.phrase.id,
                              )
                            }
                          >
                            + Variant
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() =>
                              void controllerRef.current!.proposeArchivePhrase(
                                entry.phrase.id,
                                !entry.phrase.archived,
                              )
                            }
                          >
                            {entry.phrase.archived ? 'Restore' : 'Archive'}
                          </button>
                        </div>
                      </div>

                      {entry.phrase.relatedCanonicalConceptIds.length > 0 && (
                        <p className="muted small" data-testid={`unresolved-canonical-refs-${entry.phrase.id}`}>
                          Unresolved canonical concept IDs (never auto-linked across library generations):{' '}
                          <span className="mono">{entry.phrase.relatedCanonicalConceptIds.join(', ')}</span>
                        </p>
                      )}

                      <div className="stack-sm">
                        {entry.variants.map((variant) => (
                          <div
                            key={variant.id}
                            className="row-inline"
                            style={{ justifyContent: 'space-between' }}
                          >
                            <div>
                              <span className="tag tag-mono">
                                {formatLanguageUse(variant.language)}
                              </span>{' '}
                              <span className="tag">{variant.role}</span>{' '}
                              <strong>{variant.text}</strong>
                            </div>
                          </div>
                        ))}
                      </div>

                      {(entry.phrase.grammaticalPattern ||
                        entry.phrase.usageRestrictions ||
                        entry.phrase.equivalenceNote) && (
                        <div className="small muted">
                          {entry.phrase.grammaticalPattern && (
                            <div>
                              <strong>Pattern:</strong> {entry.phrase.grammaticalPattern}
                            </div>
                          )}
                          {entry.phrase.usageRestrictions && (
                            <div>
                              <strong>Usage:</strong> {entry.phrase.usageRestrictions}
                            </div>
                          )}
                          {entry.phrase.equivalenceNote && (
                            <div>
                              <strong>Equivalence note:</strong> {entry.phrase.equivalenceNote}
                            </div>
                          )}
                        </div>
                      )}

                      {addVariantTargetId === entry.phrase.id && (
                        <form
                          className="panel stack-sm"
                          style={{ background: 'var(--surface-subtle)', padding: '0.75rem' }}
                          onSubmit={(event) => void handleAddVariantSubmit(event, entry.phrase.id)}
                        >
                          <div className="form-grid">
                            <div className="field" style={{ gridColumn: '1 / -1' }}>
                              <label htmlFor={`extra-var-text-${entry.phrase.id}`}>
                                New variant text (exact Unicode/case preserved)
                              </label>
                              <input
                                id={`extra-var-text-${entry.phrase.id}`}
                                className="input"
                                required
                                value={extraVariantText}
                                onChange={(event) => setExtraVariantText(event.target.value)}
                              />
                            </div>
                            <div className="field">
                              <label htmlFor={`extra-var-lang-${entry.phrase.id}`}>Language</label>
                              <select
                                id={`extra-var-lang-${entry.phrase.id}`}
                                className="select"
                                value={extraVariantLang}
                                onChange={(event) => setExtraVariantLang(event.target.value)}
                              >
                                <option value="en">en</option>
                                <option value="tr">tr</option>
                                <option value="en-US">en-US</option>
                                <option value="en-GB">en-GB</option>
                                <option value="shared">shared</option>
                              </select>
                            </div>
                            <div className="field">
                              <label htmlFor={`extra-var-role-${entry.phrase.id}`}>Role</label>
                              <select
                                id={`extra-var-role-${entry.phrase.id}`}
                                className="select"
                                value={extraVariantRole}
                                onChange={(event) =>
                                  setExtraVariantRole(event.target.value as VariantRole)
                                }
                              >
                                <option value="preferred">preferred</option>
                                <option value="alternative">alternative</option>
                                <option value="unspecified">unspecified</option>
                              </select>
                            </div>
                          </div>
                          <div className="row-inline">
                            <button type="submit" className="btn btn-primary btn-sm">
                              Preview add variant
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setAddVariantTargetId(null)}
                            >
                              Close
                            </button>
                          </div>
                        </form>
                      )}
                    </article>
                  ))}
                </div>
              )}

              {searchResult.items.length > PAGE_SIZE && (
                <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePageIndex === 0}
                    onClick={() => setPageIndex((p) => Math.max(0, p - 1))}
                  >
                    Previous page
                  </button>
                  <span className="small muted">
                    Page {safePageIndex + 1} of {totalPages} ({searchResult.items.length} matching)
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={safePageIndex >= totalPages - 1}
                    onClick={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
                  >
                    Next page
                  </button>
                </div>
              )}
            </section>

            {/* Right Sidebar: Create Phrase + Read-only Canonical Concept Lookup */}
            <aside className="stack-md sticky-panel">
              <section className="panel stack-sm" aria-labelledby="create-phrase-heading">
                <p className="status-label">REVIEWED SESSION AUTHORING (P3)</p>
                <h2 id="create-phrase-heading">Propose New Phrase / Collocation</h2>
                <p className="muted small" style={{ margin: 0 }}>
                  Submitting builds an immutable preview first. Nothing mutates until you explicitly
                  approve.
                </p>
                <form className="stack-sm" onSubmit={(event) => void handleCreatePhraseSubmit(event)}>
                  <div className="field">
                    <label htmlFor="new-variant-text">Primary variant text *</label>
                    <input
                      id="new-variant-text"
                      data-testid="new-phrase-text-input"
                      className="input"
                      required
                      placeholder="e.g., Further longitudinal validation is required."
                      value={newVariantText}
                      onChange={(event) => setNewVariantText(event.target.value)}
                    />
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="new-phrase-kind">Kind</label>
                      <select
                        id="new-phrase-kind"
                        className="select"
                        value={newPhraseKind}
                        onChange={(event) => setNewPhraseKind(event.target.value as PhraseKind)}
                      >
                        <option value="phrase">Phrase</option>
                        <option value="collocation">Collocation</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-variant-lang">Language</label>
                      <select
                        id="new-variant-lang"
                        className="select"
                        value={newVariantLang}
                        onChange={(event) => setNewVariantLang(event.target.value)}
                      >
                        <option value="en">en</option>
                        <option value="tr">tr</option>
                        <option value="en-US">en-US</option>
                        <option value="en-GB">en-GB</option>
                        <option value="shared">shared</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-phrase-section">IMRaD Section</label>
                      <select
                        id="new-phrase-section"
                        className="select"
                        value={newPhraseSection}
                        onChange={(event) =>
                          setNewPhraseSection(event.target.value as ImradSection)
                        }
                      >
                        {Object.entries(IMRAD_SECTION_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-phrase-fn">Rhetorical Function</label>
                      <select
                        id="new-phrase-fn"
                        className="select"
                        value={newPhraseFn}
                        onChange={(event) =>
                          setNewPhraseFn(event.target.value as RhetoricalFunction)
                        }
                      >
                        {Object.entries(RHETORICAL_FUNCTION_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-phrase-register">Register</label>
                      <select
                        id="new-phrase-register"
                        className="select"
                        value={newPhraseRegister}
                        onChange={(event) =>
                          setNewPhraseRegister(event.target.value as AcademicRegister)
                        }
                      >
                        {Object.entries(ACADEMIC_REGISTER_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-variant-role">Role</label>
                      <select
                        id="new-variant-role"
                        className="select"
                        value={newVariantRole}
                        onChange={(event) => setNewVariantRole(event.target.value as VariantRole)}
                      >
                        <option value="preferred">Preferred</option>
                        <option value="alternative">Alternative</option>
                        <option value="unspecified">Unspecified</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-phrase-equiv">Equivalence Kind</label>
                      <select
                        id="new-phrase-equiv"
                        className="select"
                        value={newPhraseEquiv}
                        onChange={(event) =>
                          setNewPhraseEquiv(event.target.value as PhraseEquivalenceKind)
                        }
                      >
                        <option value="unpaired">Unpaired</option>
                        <option value="functional-equivalent">Functional equivalent</option>
                        <option value="approximate-related">Approximate / related</option>
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="new-phrase-pattern">Grammatical pattern (optional)</label>
                    <input
                      id="new-phrase-pattern"
                      className="input"
                      placeholder="e.g., Further [noun] evaluation is warranted."
                      value={newPhrasePattern}
                      onChange={(event) => setNewPhrasePattern(event.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-phrase-restrictions">Usage restrictions (optional)</label>
                    <input
                      id="new-phrase-restrictions"
                      className="input"
                      placeholder="Editorial scope note (advisory only)"
                      value={newPhraseRestrictions}
                      onChange={(event) => setNewPhraseRestrictions(event.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    data-testid="propose-create-phrase-btn"
                    disabled={state.proposingBusy}
                  >
                    Preview new phrase proposal
                  </button>
                </form>
              </section>

              {/* Read-only Canonical Library Lookup */}
              <section className="panel stack-sm" aria-labelledby="canonical-lookup-heading">
                <p className="status-label">READ-ONLY CANONICAL CROSS-REFERENCE</p>
                <h3 id="canonical-lookup-heading">Canonical Terminology Lookup</h3>
                <p className="muted small" style={{ margin: 0 }}>
                  Inspect existing canonical library expressions read-only (
                  {canonicalSnapshot
                    ? `${canonicalSnapshot.concepts.length} concepts, ${canonicalSnapshot.expressions.length} expressions`
                    : 'unavailable'}
                  ). Phrases remain strictly separate from scientific concepts.
                </p>
                <input
                  type="text"
                  className="input"
                  aria-label="Read-only canonical expression lookup"
                  placeholder="Exact search canonical expressions..."
                  value={canonicalLookupQuery}
                  onChange={(event) => setCanonicalLookupQuery(event.target.value)}
                />
                {canonicalLookupQuery.trim().length > 0 && (
                  <div className="small">
                    {canonicalLookupMatches.length === 0 ? (
                      <span className="muted">No exact canonical expressions match.</span>
                    ) : (
                      <ul style={{ margin: '0.25rem 0 0', paddingLeft: '1.1rem' }}>
                        {canonicalLookupMatches.map((expr) => (
                          <li key={expr.id}>
                            <strong>{expr.text}</strong>{' '}
                            <span className="mono muted">
                              ({formatLanguageUse(expr.language)}, concept {expr.conceptId})
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </section>
            </aside>
          </div>
        )}

        {/* TAB 2: EDITORIAL PROFILES & RULES */}
        {activeTab === 'editorial' && (
          <div className="workbench-grid">
            <section className="panel stack-md" aria-labelledby="editorial-rules-heading">
              <div className="panel-header" style={{ marginBottom: 0 }}>
                <div>
                  <p className="status-label">DECLARATIVE LITERAL PROFILES (P5 — ZERO REGEX)</p>
                  <h2 id="editorial-rules-heading">Editorial Profiles &amp; Conflict Inspector</h2>
                </div>
                <span className="tag tag-amber">Advisory Only — Preferred != Verified</span>
              </div>

              <div className="banner banner-info" style={{ marginBottom: 0 }}>
                Editorial rules are strictly declarative literal preferences (zero regex, zero
                automatic text rewriting). A preferred style form never implies scientific
                verification or overrides protected canonical terminology.
              </div>

              {workspace.profiles.length > 0 ? (
                <div className="field">
                  <label htmlFor="profile-selector">Active Editorial Profile for Inspection</label>
                  <select
                    id="profile-selector"
                    data-testid="editorial-profile-selector"
                    className="select"
                    value={effectiveProfileId}
                    onChange={(event) => setSelectedProfileId(event.target.value)}
                  >
                    {workspace.profiles.map((prof) => (
                      <option key={prof.id} value={prof.id}>
                        {prof.name} ({prof.locale}, {prof.ruleIds.length} rules)
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="empty-state">
                  <h3>No editorial profiles in session</h3>
                  <p>
                    Load the synthetic EN/TR IMRaD sample or create a declarative editorial profile
                    on the right.
                  </p>
                </div>
              )}

              {/* Advisory Conflict Inspector */}
              <div
                className="panel stack-sm"
                style={{ background: 'var(--surface-subtle)' }}
                data-testid="editorial-conflict-panel"
              >
                <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                  <h3 style={{ margin: 0 }}>Advisory Conflict Inspector</h3>
                  <span
                    className={`tag ${workspaceRuleConflicts.length > 0 ? 'tag-danger' : 'tag-accent'}`}
                  >
                    {workspaceRuleConflicts.length === 0
                      ? '0 conflicts detected'
                      : `${workspaceRuleConflicts.length} contradiction(s) flagged`}
                  </span>
                </div>
                {workspaceRuleConflicts.length === 0 ? (
                  <p className="small muted" style={{ margin: 0 }}>
                    No overlapping contradictions detected among active literal editorial rules.
                    Conflicts are surfaced explicitly and never silently auto-resolved.
                  </p>
                ) : (
                  <ul className="preview-list" style={{ margin: 0 }}>
                    {workspaceRuleConflicts.map((c) => (
                      <li key={c.conflictId}>
                        <span className="tag tag-danger">{c.kind}</span>{' '}
                        <span className="tag tag-mono">{c.language}</span> {c.explanation}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Rules Table */}
              {workspace.rules.length > 0 && (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Kind</th>
                        <th>Lang / Scope</th>
                        <th>Literal Target &rarr; Replacement</th>
                        <th>Case</th>
                        <th>Status</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workspace.rules.map((rule) => (
                        <tr key={rule.id}>
                          <td>
                            <span className="tag">{rule.kind}</span>
                          </td>
                          <td className="mono">
                            {formatLanguageUse(rule.language)} / {rule.scopeSection}
                          </td>
                          <td>
                            <strong>{rule.literalTarget}</strong>
                            {rule.preferredReplacement && (
                              <>
                                {' '}
                                &rarr; <strong>{rule.preferredReplacement}</strong>
                              </>
                            )}
                            <div className="small muted">{rule.rationale}</div>
                          </td>
                          <td className="small">{rule.caseSensitive ? 'Exact' : 'Folded'}</td>
                          <td>
                            <span className={`tag ${rule.active ? 'tag-accent' : ''}`}>
                              {rule.active ? 'active' : 'inactive'}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                void controllerRef.current!.proposeToggleRuleActive(
                                  rule.id,
                                  !rule.active,
                                )
                              }
                            >
                              {rule.active ? 'Disable' : 'Enable'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Read-only WP06 QA Policy Projection Preview */}
              {wp06PolicyPreview && profileInspection && (
                <div className="stack-sm" data-testid="wp06-policy-projection">
                  <h3>
                    Typed WP06 QA Policy Projection (Read-Only Boundary — WP06 Audit NOT Executed)
                  </h3>
                  <pre className="code-preview">
                    {JSON.stringify(
                      {
                        policyVersion: wp06PolicyPreview.policyVersion,
                        profileId: wp06PolicyPreview.profileId,
                        locale: wp06PolicyPreview.locale,
                        advisoryOnly: wp06PolicyPreview.advisoryOnly,
                        autoApplyForbidden: wp06PolicyPreview.autoApplyForbidden,
                        wp06AuditExecuted: wp06PolicyPreview.wp06AuditExecuted,
                        activeLiteralRules: wp06PolicyPreview.literalRules.length,
                        preferredVariants: wp06PolicyPreview.preferredVariants.length,
                        conflicts: wp06PolicyPreview.conflicts.length,
                        protectedCanonicalSurfacesCount:
                          wp06PolicyPreview.protectedCanonicalSurfaces.length,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </div>
              )}
            </section>

            {/* Right Sidebar: Author Literal Rule + Create Profile */}
            <aside className="stack-md sticky-panel">
              <section className="panel stack-sm" aria-labelledby="create-rule-heading">
                <p className="status-label">DECLARATIVE LITERAL RULE (P5)</p>
                <h2 id="create-rule-heading">Propose Advisory Rule</h2>
                <form className="stack-sm" onSubmit={(event) => void handleCreateRuleSubmit(event)}>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="new-rule-kind">Rule Kind</label>
                      <select
                        id="new-rule-kind"
                        data-testid="new-rule-kind-select"
                        className="select"
                        value={newRuleKind}
                        onChange={(event) =>
                          setNewRuleKind(event.target.value as EditorialRuleKind)
                        }
                      >
                        {Object.entries(EDITORIAL_RULE_KIND_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-rule-lang">Language</label>
                      <select
                        id="new-rule-lang"
                        className="select"
                        value={newRuleLang}
                        onChange={(event) => setNewRuleLang(event.target.value)}
                      >
                        <option value="en">en</option>
                        <option value="tr">tr</option>
                        <option value="en-US">en-US</option>
                        <option value="en-GB">en-GB</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-rule-scope">Scope Section</label>
                      <select
                        id="new-rule-scope"
                        data-testid="new-rule-scope-select"
                        className="select"
                        value={newRuleScope}
                        onChange={(event) =>
                          setNewRuleScope(event.target.value as EditorialRuleScope)
                        }
                      >
                        <option value="all">All sections</option>
                        {Object.entries(IMRAD_SECTION_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="new-rule-target">Literal target text * (no regex)</label>
                    <input
                      id="new-rule-target"
                      data-testid="new-rule-target-input"
                      className="input"
                      required
                      placeholder="e.g., utilize"
                      value={newRuleTarget}
                      onChange={(event) => setNewRuleTarget(event.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-rule-replacement">
                      Preferred replacement{' '}
                      {newRuleKind === 'preferred-form' ? '*' : '(optional)'}
                    </label>
                    <input
                      id="new-rule-replacement"
                      data-testid="new-rule-replacement-input"
                      className="input"
                      required={newRuleKind === 'preferred-form'}
                      placeholder="e.g., use"
                      value={newRuleReplacement}
                      onChange={(event) => setNewRuleReplacement(event.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-rule-rationale">Editorial rationale *</label>
                    <input
                      id="new-rule-rationale"
                      data-testid="new-rule-rationale-input"
                      className="input"
                      required
                      placeholder="House style rationale (advisory only)"
                      value={newRuleRationale}
                      onChange={(event) => setNewRuleRationale(event.target.value)}
                    />
                  </div>
                  <label className="checkbox-row small">
                    <input
                      type="checkbox"
                      checked={newRuleCaseSensitive}
                      onChange={(event) => setNewRuleCaseSensitive(event.target.checked)}
                    />
                    <span>Case-sensitive exact literal match</span>
                  </label>
                  {effectiveProfileId && (
                    <label className="checkbox-row small">
                      <input
                        type="checkbox"
                        checked={attachRuleToProfile}
                        onChange={(event) => setAttachRuleToProfile(event.target.checked)}
                      />
                      <span>Attach rule to currently selected editorial profile</span>
                    </label>
                  )}
                  <button
                    type="submit"
                    className="btn btn-primary"
                    data-testid="propose-create-rule-btn"
                  >
                    Preview new literal rule
                  </button>
                </form>
              </section>

              <section className="panel stack-sm" aria-labelledby="create-profile-heading">
                <p className="status-label">NEW EDITORIAL PROFILE</p>
                <h3 id="create-profile-heading">Propose Editorial Profile</h3>
                <form
                  className="stack-sm"
                  onSubmit={(event) => void handleCreateProfileSubmit(event)}
                >
                  <div className="field">
                    <label htmlFor="new-profile-name">Profile Name *</label>
                    <input
                      id="new-profile-name"
                      className="input"
                      required
                      placeholder="e.g., EN-GB Clinical Style (Synthetic)"
                      value={newProfileName}
                      onChange={(event) => setNewProfileName(event.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-profile-locale">Locale</label>
                    <select
                      id="new-profile-locale"
                      className="select"
                      value={newProfileLocale}
                      onChange={(event) =>
                        setNewProfileLocale(event.target.value as EditorialProfileLocale)
                      }
                    >
                      <option value="en-US">en-US</option>
                      <option value="en-GB">en-GB</option>
                      <option value="en">en</option>
                      <option value="tr">tr</option>
                      <option value="bilingual-en-tr">bilingual-en-tr</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="new-profile-desc">Description *</label>
                    <input
                      id="new-profile-desc"
                      className="input"
                      required
                      placeholder="Advisory scope description"
                      value={newProfileDescription}
                      onChange={(event) => setNewProfileDescription(event.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn">
                    Preview new profile
                  </button>
                </form>
              </section>
            </aside>
          </div>
        )}

        {/* TAB 3: BOUNDED N-GRAM DEMO */}
        {activeTab === 'ngram' && (
          <section className="panel stack-md" aria-labelledby="ngram-demo-heading">
            <div className="panel-header" style={{ marginBottom: 0 }}>
              <div>
                <p className="status-label">BOUNDED LOCAL N-GRAM CANDIDATE DEMO (P4)</p>
                <h2 id="ngram-demo-heading">Local 2–5 Token Phrase Discovery (Synthetic Text)</h2>
              </div>
              <div className="row-inline">
                <button
                  type="button"
                  className="btn"
                  data-testid="load-ngram-demo-text-btn"
                  onClick={() => setNgramText(SYNTHETIC_IMRAD_DEMO_TEXT)}
                >
                  Load synthetic IMRaD demo text
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="run-ngram-demo-btn"
                  disabled={ngramText.trim().length === 0}
                  onClick={() =>
                    controllerRef.current!.runBoundedNgramDemo(ngramText, ngramMinN, ngramMaxN)
                  }
                >
                  Run local n-gram demo
                </button>
              </div>
            </div>

            <div className="banner banner-info" style={{ marginBottom: 0 }}>
              <strong>Descriptive frequency only:</strong> Counts n-grams locally within sentence
              and IMRaD section boundaries (max 50,000 chars, max 200 candidates). Preserves exact
              UTF-16 spans, nested spans, abbreviations (e.g., <span className="mono">et al.</span>
              ), and exact case/Unicode (<span className="mono">p53</span> vs{' '}
              <span className="mono">P53</span>, <span className="mono">İ</span> vs{' '}
              <span className="mono">I</span> vs <span className="mono">ı</span>). Never
              auto-promotes to phrasebank or canonical terminology.
            </div>

            <div className="form-grid">
              <div className="field">
                <label htmlFor="ngram-min-n">Minimum tokens (2–5)</label>
                <select
                  id="ngram-min-n"
                  className="select"
                  value={ngramMinN}
                  onChange={(event) => {
                    const val = Number(event.target.value);
                    setNgramMinN(val);
                    if (ngramMaxN < val) setNgramMaxN(val);
                  }}
                >
                  <option value={2}>2 tokens</option>
                  <option value={3}>3 tokens</option>
                  <option value={4}>4 tokens</option>
                  <option value={5}>5 tokens</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="ngram-max-n">Maximum tokens (2–5)</label>
                <select
                  id="ngram-max-n"
                  className="select"
                  value={ngramMaxN}
                  onChange={(event) => {
                    const val = Number(event.target.value);
                    setNgramMaxN(val);
                    if (ngramMinN > val) setNgramMinN(val);
                  }}
                >
                  <option value={2}>2 tokens</option>
                  <option value={3}>3 tokens</option>
                  <option value={4}>4 tokens</option>
                  <option value={5}>5 tokens</option>
                </select>
              </div>
            </div>

            <div className="field">
              <label htmlFor="ngram-source-textarea">
                Synthetic IMRaD input text ({ngramText.length} / 50,000 UTF-16 chars)
              </label>
              <textarea
                id="ngram-source-textarea"
                data-testid="ngram-source-textarea"
                className="textarea"
                placeholder="Click 'Load synthetic IMRaD demo text' or enter synthetic academic sentences..."
                value={ngramText}
                onChange={(event) => setNgramText(event.target.value)}
              />
            </div>

            {state.lastNgramResult && (
              <div className="stack-sm" data-testid="ngram-results-section">
                <p className="small muted" style={{ margin: 0 }}>
                  {state.lastNgramResult.disclosure}
                </p>
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Surface (Exact UTF-16)</th>
                        <th>Tokens</th>
                        <th>Local Count</th>
                        <th>Sections</th>
                        <th>Exact UTF-16 Spans</th>
                        <th>Nested</th>
                      </tr>
                    </thead>
                    <tbody>
                      {state.lastNgramResult.candidates.slice(0, 40).map((cand) => (
                        <tr key={`${cand.tokenCount}-${cand.surface}`}>
                          <td>
                            <strong>{cand.surface}</strong>
                          </td>
                          <td className="mono">{cand.tokenCount}</td>
                          <td className="mono">{cand.frequency}</td>
                          <td>{cand.sections.join(', ')}</td>
                          <td className="mono small">
                            {cand.spans
                              .slice(0, 3)
                              .map((s) => `[${s.start}..${s.end}]`)
                              .join(', ')}
                          </td>
                          <td className="small">{cand.nestedInsideLonger ? 'Nested' : 'Maximal'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* TAB 4: PORTABLE SAVE / OPEN & PRESENTATION EXPORT */}
        {activeTab === 'portable' && (
          <div className="workbench-grid-equal">
            {/* Separate Portable Workspace Save / Reopen */}
            <section className="panel stack-md" aria-labelledby="portable-workspace-heading">
              <div>
                <p className="status-label">SEPARATE PORTABLE WORKSPACE (P6 — NOT CANONICAL BACKUP)</p>
                <h2 id="portable-workspace-heading">
                  Save &amp; Reopen Phrase/Editorial Workspace JSON
                </h2>
                <p className="muted small">
                  Uses the separate{' '}
                  <span className="mono">termforge-phrase-editorial-workspace</span> v1 envelope
                  with SHA-256 tamper/corruption integrity verification (max 2 MiB, synthetic-only).
                  Canonical <span className="mono">termforge-backup</span> v1 files are rejected
                  here and must be restored via <Link href="/exchange">/exchange</Link>.
                </p>
              </div>

              <div className="row-inline">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!state.portableBudget.portableSaveable}
                  onClick={() => void handleSavePortable()}
                >
                  Save portable workspace JSON
                </button>
                {state.lastSavedPortable && (
                  <span className="small muted mono">
                    Last saved: {state.lastSavedPortable.filename} (
                    {state.lastSavedPortable.byteLength} B)
                  </span>
                )}
              </div>

              <hr className="divider" />

              <div className="stack-sm">
                <h3>Reopen Verified Portable Workspace</h3>
                <div className="field">
                  <label htmlFor="open-portable-file-input">
                    Select portable workspace JSON (max 2 MiB)
                  </label>
                  <input
                    ref={portableFileInputRef}
                    id="open-portable-file-input"
                    data-testid="open-portable-file-input"
                    type="file"
                    accept=".json,application/json"
                    className="input"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) {
                        void controllerRef.current!.stagePortableFileUpload(file);
                      }
                    }}
                  />
                </div>

                {state.stagedPortable && (
                  <div
                    className="panel stack-sm"
                    style={{ background: 'var(--surface-subtle)' }}
                    data-testid="staged-portable-preview"
                  >
                    <div className="row-inline" style={{ justifyContent: 'space-between' }}>
                      <strong>{state.stagedPortable.filename}</strong>
                      <span className="tag tag-accent">SHA-256 Verified</span>
                    </div>
                    <p className="small muted" style={{ margin: 0 }}>
                      Workspace Rev {state.stagedPortable.envelope.snapshot.workspaceRevision} |{' '}
                      {state.stagedPortable.envelope.snapshot.phrases.length} phrases |{' '}
                      {state.stagedPortable.envelope.snapshot.variants.length} variants |{' '}
                      {state.stagedPortable.envelope.snapshot.rules.length} literal rules |{' '}
                      {state.stagedPortable.envelope.snapshot.profiles.length} profiles
                    </p>
                    <p className="small muted" style={{ margin: 0 }}>
                      {state.stagedPortable.envelope.integrityDisclosure}
                    </p>

                    <label className="checkbox-row small">
                      <input
                        type="checkbox"
                        data-testid="portable-open-consent"
                        checked={portableSyntheticConsent}
                        onChange={(event) => setPortableSyntheticConsent(event.target.checked)}
                      />
                      <span>
                        I confirm this file contains synthetic/non-confidential fixtures only (G4
                        NOT READY) and will load into this session-only Phrasebank &amp; Editorial
                        workspace.
                      </span>
                    </label>

                    {!workspaceIsEmpty && (
                      <label className="checkbox-row small">
                        <input
                          type="checkbox"
                          data-testid="portable-discard-confirm"
                          checked={portableDiscardConfirm}
                          onChange={(event) => setPortableDiscardConfirm(event.target.checked)}
                        />
                        <span>
                          Current session workspace is non-empty (Rev {workspace.workspaceRevision}
                          ). I have exported what I need and confirm discarding current session
                          edits.
                        </span>
                      </label>
                    )}

                    <div className="row-inline">
                      <button
                        type="button"
                        className="btn btn-primary"
                        data-testid="confirm-open-portable-btn"
                        onClick={() => {
                          const ok = controllerRef.current!.confirmOpenPortableWorkspace({
                            syntheticConsentChecked: portableSyntheticConsent,
                            confirmDiscardNonEmpty: portableDiscardConfirm,
                          });
                          if (ok) {
                            setPortableSyntheticConsent(false);
                            setPortableDiscardConfirm(false);
                            if (portableFileInputRef.current) {
                              portableFileInputRef.current.value = '';
                            }
                          }
                        }}
                      >
                        Open verified workspace
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          controllerRef.current!.clearStagedPortable();
                          if (portableFileInputRef.current) {
                            portableFileInputRef.current.value = '';
                          }
                        }}
                      >
                        Cancel file
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Presentation Exports + Explicit Loss Report */}
            <section className="panel stack-md" aria-labelledby="presentation-export-heading">
              <div>
                <p className="status-label">PRESENTATION EXPORTS WITH EXPLICIT LOSS REPORT (P6)</p>
                <h2 id="presentation-export-heading">CSV / Markdown / TXT Presentation Exports</h2>
                <p className="muted small">
                  Read-only flat projections of matching phrasebank variants (CSV applies formula
                  injection neutralization without mutating stored text). Explicitly{' '}
                  <strong>NOT</strong> a recoverable backup and <strong>NOT</strong> TBX/TMX
                  interchange.
                </p>
              </div>

              <div className="row-inline">
                <button
                  type="button"
                  className="btn btn-primary"
                  data-testid="export-presentation-csv-btn"
                  onClick={() => handleExportPresentation('csv')}
                >
                  Download CSV
                </button>
                <button
                  type="button"
                  className="btn"
                  data-testid="export-presentation-md-btn"
                  onClick={() => handleExportPresentation('md')}
                >
                  Download Markdown
                </button>
                <button
                  type="button"
                  className="btn"
                  data-testid="export-presentation-txt-btn"
                  onClick={() => handleExportPresentation('txt')}
                >
                  Download TXT
                </button>
              </div>

              {state.lastExportResult && (
                <div className="stack-sm" data-testid="export-loss-report">
                  <div className="banner banner-warning" style={{ marginBottom: 0 }}>
                    <strong>Explicit Export Loss Report:</strong>{' '}
                    {state.lastExportResult.lossReport.disclosure}
                  </div>
                  <div className="small">
                    <strong>Exported rows:</strong>{' '}
                    {state.lastExportResult.lossReport.exportedVariantRows} |{' '}
                    <strong>Omitted rules:</strong>{' '}
                    {state.lastExportResult.lossReport.omittedRuleCount} |{' '}
                    <strong>Omitted profiles:</strong>{' '}
                    {state.lastExportResult.lossReport.omittedProfileCount} |{' '}
                    <strong>Omitted batch audit IDs:</strong>{' '}
                    {state.lastExportResult.lossReport.omittedBatchAuditCount}
                  </div>
                  <ul className="preview-list" style={{ margin: 0 }}>
                    {state.lastExportResult.lossReport.lostFields.map((field) => (
                      <li key={field} className="small muted">
                        {field}
                      </li>
                    ))}
                  </ul>
                  <pre className="code-preview">
                    {state.lastExportResult.content || '(0 rows in presentation export)'}
                  </pre>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </>
  );
}
