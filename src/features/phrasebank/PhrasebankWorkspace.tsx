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
  buildFocusedPhrasebankQueryText,
  formatPhrasebankFilterSignature,
  isPhrasebankContextualRequestFresh,
  retrievePhrasebankContextualMatches,
  searchPhrasebank,
  type PhrasebankContextualRequestIdentity,
  type PhraseSearchLanguageFilter,
  type PhraseSearchSortMode,
} from '@/application/phrasebank-discovery';
import { formatOptionalScopeKey } from '@/application/semantic-similarity';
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
import {
  PhrasebankSessionController,
  type PhrasebankControllerState,
} from './phrasebank-controller';
import {
  PhrasebankEditorialTabPanel,
  PhrasebankNgramDemoTabPanel,
  PhrasebankPortableExportTabPanel,
} from './PhrasebankSecondaryTabPanels';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';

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
  const [focusedGlobalTarget, setFocusedGlobalTarget] = useState<{
    readonly kind: 'phrase' | 'rule';
    readonly id: string;
    readonly label: string;
    readonly detail: string;
  } | null>(null);
  const [globalFocusWarning, setGlobalFocusWarning] = useState<string | null>(null);
  const globalSearch = useOptionalGlobalSearch();
  const semanticIndex = useOptionalSemanticIndex();
  const localModel = useLocalModel();
  const localRuntimeReady = localModel.runtimeState.status === 'ready';
  const localSourceGeneration = String(
    localModel.runtimeState.loadedSourceGeneration ??
      localModel.state.sourceGeneration ??
      '0',
  );
  const localRuntimeBackend =
    localModel.runtimeState.backend === 'webgpu' ||
    localModel.runtimeState.backend === 'wasm'
      ? localModel.runtimeState.backend
      : null;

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

  // FC-B08B: Contextual / related Phrasebank & rule retrieval state
  const [includeContextInDenseQuery, setIncludeContextInDenseQuery] = useState(false);
  const [onlyActiveProfileRules, setOnlyActiveProfileRules] = useState(false);
  const [contextualQueryEmbedding, setContextualQueryEmbedding] =
    useState<ValidatedEmbeddingRecord | null>(null);
  const [contextualQueryBusy, setContextualQueryBusy] = useState(false);
  const [contextualQueryError, setContextualQueryError] = useState<string | null>(null);
  const contextualRequestIdRef = useRef(0);
  const contextualAbortRef = useRef<AbortController | null>(null);

  // Create phrase form state (H09: neutral staging defaults instead of universal 'methods' / 'methods-analysis')
  const [newPhraseKind, setNewPhraseKind] = useState<PhraseKind>('phrase');
  const [newPhraseSection, setNewPhraseSection] = useState<ImradSection>('general');
  const [newPhraseFn, setNewPhraseFn] = useState<RhetoricalFunction>('general-hedging');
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

  // Editorial profile & rule form state (H09: neutral 'all' scope default instead of 'methods')
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [newRuleKind, setNewRuleKind] = useState<EditorialRuleKind>('avoid-form');
  const [newRuleLang, setNewRuleLang] = useState('en');
  const [newRuleScope, setNewRuleScope] = useState<EditorialRuleScope>('all');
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

  const unsavedStateRef = useRef({
    hasUnsaved: false,
    hasPendingProposal: false,
  });
  unsavedStateRef.current = {
    hasUnsaved:
      (!workspaceIsEmpty && !state.persistenceIdentity) ||
      state.pendingProposal !== null,
    hasPendingProposal: state.pendingProposal !== null,
  };

  // FC-B07: Register unsaved-state navigation guard for unsaved Phrasebank session edits
  useEffect(() => {
    if (!globalSearch) return;
    return globalSearch.registerUnsavedGuard({
      id: 'phrasebank-workspace',
      route: '/phrasebank',
      hasUnsavedChanges: () => unsavedStateRef.current.hasUnsaved,
      summary: () =>
        unsavedStateRef.current.hasPendingProposal
          ? 'Phrasebank has a pending reviewed proposal awaiting approval.'
          : 'Phrasebank has session-only edits that are not persisted to local storage.',
    });
  }, [globalSearch]);

  // FC-B07: Consume one-shot RAM-only Global Search focus intents for Phrasebank entries & editorial rules
  const pendingFocusToken = globalSearch?.pendingFocusIntent?.token ?? null;
  useEffect(() => {
    if (!globalSearch || pendingFocusToken === null) return;
    const intent = globalSearch.consumeFocusIntent(
      (
        candidate,
      ): candidate is Extract<
        typeof candidate,
        { kind: 'phrasebank-entry' | 'phrasebank-rule' }
      > =>
        candidate.kind === 'phrasebank-entry' || candidate.kind === 'phrasebank-rule',
    );
    if (!intent) return;

    const applyFocusFromSnapshot = (
      targetSnap: typeof workspace,
    ): boolean => {
      if (intent.kind === 'phrasebank-entry') {
        const phrase = targetSnap.phrases.find((p) => p.id === intent.phraseId);
        if (!phrase) return false;
        const primaryVariant =
          targetSnap.variants.find((v) => v.phraseId === phrase.id && v.role === 'preferred') ??
          targetSnap.variants.find((v) => v.phraseId === phrase.id);
        setActiveTab('phrases');
        if (phrase.archived) setIncludeArchived(true);
        setGlobalFocusWarning(null);
        setFocusedGlobalTarget({
          kind: 'phrase',
          id: phrase.id,
          label: primaryVariant?.text ?? phrase.grammaticalPattern ?? phrase.id,
          detail: `${IMRAD_SECTION_LABELS[phrase.section]} · ${RHETORICAL_FUNCTION_LABELS[phrase.rhetoricalFunction]} · ${ACADEMIC_REGISTER_LABELS[phrase.register]}`,
        });
        return true;
      }

      if (intent.kind === 'phrasebank-rule') {
        const rule = targetSnap.rules.find((r) => r.id === intent.ruleId);
        if (!rule) return false;
        setActiveTab('editorial');
        setGlobalFocusWarning(null);
        setFocusedGlobalTarget({
          kind: 'rule',
          id: rule.id,
          label: rule.literalTarget,
          detail: `${EDITORIAL_RULE_KIND_LABELS[rule.kind]} · scope: ${rule.scopeSection}${rule.preferredReplacement ? ` → ${rule.preferredReplacement}` : ''}`,
        });
        return true;
      }
      return false;
    };

    if (applyFocusFromSnapshot(workspace)) {
      return;
    }

    // If session workspace is currently empty, safely open the verified durable workspace read-only
    if (workspaceIsEmpty && controllerRef.current) {
      void controllerRef.current.openDurableWorkspace().then((opened) => {
        if (!opened || !controllerRef.current) {
          setGlobalFocusWarning(
            'Global Search target could not be opened from the verified Phrasebank workspace.',
          );
          return;
        }
        const loadedState = controllerRef.current.getState();
        if (
          loadedState.persistenceIdentity &&
          loadedState.persistenceIdentity.workspaceGeneration !==
            intent.expectedWorkspaceGeneration
        ) {
          setGlobalFocusWarning(
            'Global Search target belongs to a previous Phrasebank workspace generation.',
          );
          return;
        }
        if (!applyFocusFromSnapshot(loadedState.workspace)) {
          setGlobalFocusWarning(
            'Global Search target no longer exists in the verified Phrasebank workspace.',
          );
        }
      });
      return;
    }

    setGlobalFocusWarning(
      'Global Search target belongs to the saved local Phrasebank workspace and was not loaded over your current unsaved session.',
    );
  }, [globalSearch, pendingFocusToken, workspace, workspaceIsEmpty]);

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

  // FC-B08B: Focused query spec & freshness identity for Phrasebank contextual retrieval
  const focusedPhrasebankQuery = useMemo(
    () =>
      buildFocusedPhrasebankQueryText({
        query: searchQuery,
        includeContextInDenseQuery,
        section: sectionFilter,
        rhetoricalFunction: functionFilter,
        register: registerFilter,
        language: languageFilter,
      }),
    [
      searchQuery,
      includeContextInDenseQuery,
      sectionFilter,
      functionFilter,
      registerFilter,
      languageFilter,
    ],
  );

  const filterSignature = useMemo(
    () =>
      formatPhrasebankFilterSignature(
        {
          language: languageFilter,
          section: sectionFilter,
          rhetoricalFunction: functionFilter,
          register: registerFilter,
          kind: kindFilter,
          variantRole: roleFilter,
          includeArchived,
        },
        effectiveProfileId || null,
      ),
    [
      languageFilter,
      sectionFilter,
      functionFilter,
      registerFilter,
      kindFilter,
      roleFilter,
      includeArchived,
      effectiveProfileId,
    ],
  );

  const activeDocumentScope = semanticIndex?.state.activeDocumentScope ?? null;
  const activeDocumentScopeKey = useMemo(
    () => formatOptionalScopeKey(activeDocumentScope),
    [activeDocumentScope],
  );

  const currentContextualIdentity = useMemo<PhrasebankContextualRequestIdentity>(
    () => ({
      requestId: contextualRequestIdRef.current,
      rawQuery: focusedPhrasebankQuery.rawQuery,
      focusedQueryText: focusedPhrasebankQuery.focusedQueryText,
      workspaceId: state.persistenceIdentity?.workspaceId ?? null,
      workspaceGeneration: state.persistenceIdentity?.workspaceGeneration ?? null,
      workspaceRevision: workspace.workspaceRevision,
      snapshotDigest: state.persistenceIdentity?.snapshotDigest ?? null,
      filterSignature,
      activeProfileId: effectiveProfileId || null,
      sourceGeneration: localSourceGeneration,
      backend: activeDocumentScope?.space.backend ?? localRuntimeBackend,
      indexVersion: semanticIndex?.indexVersion ?? 0,
      documentScopeKey: activeDocumentScopeKey,
    }),
    [
      focusedPhrasebankQuery.rawQuery,
      focusedPhrasebankQuery.focusedQueryText,
      state.persistenceIdentity,
      workspace.workspaceRevision,
      filterSignature,
      effectiveProfileId,
      localSourceGeneration,
      activeDocumentScope?.space.backend,
      localRuntimeBackend,
      semanticIndex?.indexVersion,
      activeDocumentScopeKey,
    ],
  );

  const liveContextualIdentityRef =
    useRef<PhrasebankContextualRequestIdentity>(currentContextualIdentity);
  liveContextualIdentityRef.current = currentContextualIdentity;

  // Invalidate any in-flight or stale dense query vector whenever query/facets/workspace/runtime change
  useEffect(() => {
    contextualAbortRef.current?.abort();
    contextualAbortRef.current = null;
    contextualRequestIdRef.current += 1;
    setContextualQueryBusy(false);
    setContextualQueryEmbedding(null);
    setContextualQueryError(null);
  }, [
    focusedPhrasebankQuery.rawQuery,
    focusedPhrasebankQuery.focusedQueryText,
    state.persistenceIdentity?.workspaceId,
    state.persistenceIdentity?.workspaceGeneration,
    state.persistenceIdentity?.snapshotDigest,
    workspace.workspaceRevision,
    state.pendingProposal,
    filterSignature,
    onlyActiveProfileRules,
    localSourceGeneration,
    localRuntimeBackend,
    semanticIndex?.indexVersion,
    activeDocumentScopeKey,
  ]);

  useEffect(() => {
    return () => {
      contextualAbortRef.current?.abort();
    };
  }, []);

  const contextualReport = useMemo(() => {
    if (!focusedPhrasebankQuery.rawQuery) return null;
    return retrievePhrasebankContextualMatches({
      query: focusedPhrasebankQuery.rawQuery,
      workspace,
      filters: {
        language: languageFilter,
        section: sectionFilter,
        rhetoricalFunction: functionFilter,
        register: registerFilter,
        kind: kindFilter,
        variantRole: roleFilter,
        includeArchived,
      },
      activeProfileId: effectiveProfileId || null,
      onlyActiveProfileRules,
      includeRules: true,
      includeContextLexicalFields: true,
      persistenceIdentity: state.persistenceIdentity,
      hasPendingProposal: state.pendingProposal !== null,
      embeddingIndex: semanticIndex?.index,
      documentScope: activeDocumentScope,
      queryEmbedding: contextualQueryEmbedding,
      topK: 25,
    });
  }, [
    focusedPhrasebankQuery.rawQuery,
    workspace,
    languageFilter,
    sectionFilter,
    functionFilter,
    registerFilter,
    kindFilter,
    roleFilter,
    includeArchived,
    effectiveProfileId,
    onlyActiveProfileRules,
    state.persistenceIdentity,
    state.pendingProposal,
    semanticIndex?.index,
    activeDocumentScope,
    contextualQueryEmbedding,
  ]);

  const handleRunPhrasebankSemanticRrf = async () => {
    if (
      !semanticIndex ||
      !localRuntimeReady ||
      !focusedPhrasebankQuery.focusedQueryText ||
      contextualQueryBusy
    ) {
      return;
    }
    contextualAbortRef.current?.abort();
    const abortController = new AbortController();
    contextualAbortRef.current = abortController;
    const reqId = contextualRequestIdRef.current + 1;
    contextualRequestIdRef.current = reqId;
    const capturedIdentity: PhrasebankContextualRequestIdentity = {
      ...liveContextualIdentityRef.current,
      requestId: reqId,
    };

    setContextualQueryBusy(true);
    setContextualQueryError(null);

    try {
      const langHint =
        languageFilter === 'en' || languageFilter === 'tr'
          ? languageFilter
          : 'undetermined';
      const vec = await semanticIndex.embedFocusedQuery(
        focusedPhrasebankQuery.focusedQueryText,
        langHint,
        abortController.signal,
      );
      if (abortController.signal.aborted) return;
      const currentLive: PhrasebankContextualRequestIdentity = {
        ...liveContextualIdentityRef.current,
        requestId: contextualRequestIdRef.current,
      };
      if (!isPhrasebankContextualRequestFresh(capturedIdentity, currentLive)) {
        return;
      }
      setContextualQueryEmbedding(vec);
    } catch (err) {
      if (abortController.signal.aborted) return;
      setContextualQueryError(
        err instanceof Error
          ? err.message
          : 'Local semantic query embedding failed; deterministic lexical results remain active.',
      );
    } finally {
      if (contextualAbortRef.current === abortController) {
        contextualAbortRef.current = null;
        setContextualQueryBusy(false);
      }
    }
  };

  const handleCancelPhrasebankSemanticRrf = () => {
    contextualAbortRef.current?.abort();
    contextualAbortRef.current = null;
    contextualRequestIdRef.current += 1;
    setContextualQueryBusy(false);
  };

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

        {globalFocusWarning && (
          <div className="banner banner-warning" role="status" data-testid="phrasebank-focus-warning">
            <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span>{globalFocusWarning}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setGlobalFocusWarning(null)}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {focusedGlobalTarget && (
          <div
            className="banner banner-info focused-record-highlight"
            role="status"
            data-testid="phrasebank-focused-target"
            data-target-kind={focusedGlobalTarget.kind}
            data-target-id={focusedGlobalTarget.id}
          >
            <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span>
                <strong>
                  Focused {focusedGlobalTarget.kind === 'phrase' ? 'Phrasebank Entry' : 'Editorial Rule'} (read-only):
                </strong>{' '}
                <span className="mono">{focusedGlobalTarget.label}</span> · {focusedGlobalTarget.detail}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFocusedGlobalTarget(null)}
              >
                Clear highlight
              </button>
            </div>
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

              {/* FC-B08B: Contextual & Related Phrasebank / Editorial Rule Retrieval Panel */}
              {focusedPhrasebankQuery.rawQuery.length > 0 && contextualReport && (
                <div
                  className="panel stack-sm"
                  style={{ background: 'var(--d-surface-subtle, #f8fafc)' }}
                  data-testid="phrasebank-contextual-retrieval-panel"
                >
                  <div
                    className="row-inline"
                    style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
                  >
                    <div>
                      <span className="status-label">
                        CONTEXTUAL &amp; RELATED PHRASEBANK DISCOVERY (FC-B08B)
                      </span>
                      <h3 style={{ margin: '0.15rem 0 0' }}>
                        Ranked Related Phrases ({contextualReport.phraseMatches.length} /{' '}
                        {contextualReport.totalEligiblePhrases} eligible) &amp; Scoped Rules (
                        {contextualReport.ruleMatches.length} / {contextualReport.totalEligibleRules}{' '}
                        eligible)
                      </h3>
                    </div>
                    <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                      <span
                        className="tag tag-indigo"
                        data-testid="phrasebank-contextual-mode-badge"
                      >
                        {contextualReport.mode === 'hybrid-rrf'
                          ? 'Hybrid RRF (Exact + Lexical + Local EmbeddingGemma 2)'
                          : 'Exact + Deterministic Lexical Trigram'}
                      </span>
                      {localRuntimeReady &&
                        !contextualReport.denseBlockedReason && (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            data-testid="phrasebank-run-semantic-rrf-btn"
                            disabled={contextualQueryBusy}
                            onClick={() => void handleRunPhrasebankSemanticRrf()}
                          >
                            {contextualQueryBusy
                              ? 'Embedding query…'
                              : contextualQueryEmbedding
                                ? 'Re-run local semantic RRF'
                                : 'Run local semantic RRF'}
                          </button>
                        )}
                      {contextualQueryBusy && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="phrasebank-cancel-semantic-rrf-btn"
                          onClick={handleCancelPhrasebankSemanticRrf}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>

                  <div
                    className="row-inline"
                    style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem' }}
                  >
                    <label className="checkbox-row small">
                      <input
                        type="checkbox"
                        data-testid="phrasebank-dense-context-toggle"
                        checked={includeContextInDenseQuery}
                        onChange={(e) => setIncludeContextInDenseQuery(e.target.checked)}
                      />
                      <span>
                        Include active section, function &amp; register facets in local dense query
                        (exact tier always uses raw query)
                      </span>
                    </label>
                    {workspace.profiles.length > 0 && (
                      <label className="checkbox-row small">
                        <input
                          type="checkbox"
                          data-testid="phrasebank-only-profile-rules-toggle"
                          checked={onlyActiveProfileRules}
                          onChange={(e) => setOnlyActiveProfileRules(e.target.checked)}
                        />
                        <span>Restrict editorial rules to active profile</span>
                      </label>
                    )}
                  </div>

                  <div
                    className="small muted"
                    data-testid="phrasebank-contextual-coverage-note"
                  >
                    <span>{contextualReport.ruleScopeDisclosure}</span>
                    {contextualReport.projectionNarrowedPhraseCount > 0 && (
                      <span>
                        {' '}
                        · {contextualReport.projectionNarrowedPhraseCount} phrase(s) had variants
                        filtered by active language/role facets (dense vector conservatively omitted
                        for narrowed variant projections).
                      </span>
                    )}
                    {contextualReport.denseBlockedReason && (
                      <span> · {contextualReport.denseBlockedReason}</span>
                    )}
                  </div>

                  {contextualQueryError && (
                    <div
                      className="banner banner-warning small"
                      role="status"
                      data-testid="phrasebank-contextual-error"
                      style={{ marginBottom: 0 }}
                    >
                      {contextualQueryError}
                    </div>
                  )}

                  {contextualReport.phraseMatches.length > 0 && (
                    <div className="stack-xs" data-testid="phrasebank-contextual-phrases-list">
                      <strong className="small">
                        Contextual Phrase &amp; Collocation Matches ({contextualReport.phraseMatches.length})
                      </strong>
                      {contextualReport.phraseMatches.slice(0, 8).map((item) => (
                        <div
                          key={item.phrase.id}
                          className="concept-card stack-xs"
                          data-testid={`phrasebank-contextual-phrase-${item.phrase.id}`}
                        >
                          <div
                            className="row-inline"
                            style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                          >
                            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                              <span className="tag tag-mono">#{item.hit.fusedRank}</span>
                              <strong>{item.hit.primarySurface}</strong>
                              <span className="tag tag-indigo">
                                {IMRAD_SECTION_LABELS[item.phrase.section]}
                              </span>
                              <span className="tag">
                                {RHETORICAL_FUNCTION_LABELS[item.phrase.rhetoricalFunction]}
                              </span>
                              <span className="tag">{item.hit.advisoryStatusLabel}</span>
                              {item.hit.matchedField && item.hit.matchedField !== 'surface' && (
                                <span className="tag tag-amber">
                                  via {item.hit.matchedField}: {item.hit.matchedSurface}
                                </span>
                              )}
                              {item.denseOmittedByFacetProjection && (
                                <span className="tag">
                                  Lexical only (facet-filtered variant projection)
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() =>
                                setFocusedGlobalTarget({
                                  kind: 'phrase',
                                  id: item.phrase.id,
                                  label: item.hit.primarySurface,
                                  detail: `${IMRAD_SECTION_LABELS[item.phrase.section]} · ${RHETORICAL_FUNCTION_LABELS[item.phrase.rhetoricalFunction]} · ${item.hit.advisoryStatusLabel}`,
                                })
                              }
                            >
                              Focus entry
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {contextualReport.ruleMatches.length > 0 && (
                    <div className="stack-xs" data-testid="phrasebank-contextual-rules-list">
                      <strong className="small">
                        Separately Scoped Declarative Editorial Rule Matches (
                        {contextualReport.ruleMatches.length})
                      </strong>
                      {contextualReport.ruleMatches.slice(0, 6).map((item) => (
                        <div
                          key={item.rule.id}
                          className="concept-card stack-xs"
                          data-testid={`phrasebank-contextual-rule-${item.rule.id}`}
                        >
                          <div
                            className="row-inline"
                            style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}
                          >
                            <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.35rem' }}>
                              <span className="tag tag-amber">Declarative Rule</span>
                              <strong className="mono">{item.rule.literalTarget}</strong>
                              {item.rule.preferredReplacement && (
                                <span className="tag tag-accent">
                                  &rarr; {item.rule.preferredReplacement}
                                </span>
                              )}
                              <span className="tag">scope: {item.rule.scopeSection}</span>
                              <span className="tag tag-mono">
                                {formatLanguageUse(item.rule.language)}
                              </span>
                              {item.attachedToActiveProfile && (
                                <span className="tag tag-indigo">in active profile</span>
                              )}
                            </div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => {
                                setActiveTab('editorial');
                                setFocusedGlobalTarget({
                                  kind: 'rule',
                                  id: item.rule.id,
                                  label: item.rule.literalTarget,
                                  detail: `${EDITORIAL_RULE_KIND_LABELS[item.rule.kind]} · scope: ${item.rule.scopeSection}`,
                                });
                              }}
                            >
                              Inspect rule in Editorial tab
                            </button>
                          </div>
                          <p className="small muted" style={{ margin: 0 }}>
                            {item.rule.rationale}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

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
          <PhrasebankEditorialTabPanel
            workspace={workspace}
            effectiveProfileId={effectiveProfileId}
            onSelectProfileId={setSelectedProfileId}
            workspaceRuleConflicts={workspaceRuleConflicts}
            wp06PolicyPreview={wp06PolicyPreview}
            profileInspection={profileInspection}
            controller={controllerRef.current!}
            newRuleKind={newRuleKind}
            onChangeNewRuleKind={setNewRuleKind}
            newRuleLang={newRuleLang}
            onChangeNewRuleLang={setNewRuleLang}
            newRuleScope={newRuleScope}
            onChangeNewRuleScope={setNewRuleScope}
            newRuleTarget={newRuleTarget}
            onChangeNewRuleTarget={setNewRuleTarget}
            newRuleReplacement={newRuleReplacement}
            onChangeNewRuleReplacement={setNewRuleReplacement}
            newRuleRationale={newRuleRationale}
            onChangeNewRuleRationale={setNewRuleRationale}
            newRuleCaseSensitive={newRuleCaseSensitive}
            onChangeNewRuleCaseSensitive={setNewRuleCaseSensitive}
            attachRuleToProfile={attachRuleToProfile}
            onChangeAttachRuleToProfile={setAttachRuleToProfile}
            onCreateRuleSubmit={(event) => void handleCreateRuleSubmit(event)}
            newProfileName={newProfileName}
            onChangeNewProfileName={setNewProfileName}
            newProfileLocale={newProfileLocale}
            onChangeNewProfileLocale={setNewProfileLocale}
            newProfileDescription={newProfileDescription}
            onChangeNewProfileDescription={setNewProfileDescription}
            onCreateProfileSubmit={(event) => void handleCreateProfileSubmit(event)}
          />
        )}

        {/* TAB 3: BOUNDED N-GRAM DEMO */}
        {activeTab === 'ngram' && (
          <PhrasebankNgramDemoTabPanel
            ngramText={ngramText}
            onChangeNgramText={setNgramText}
            ngramMinN={ngramMinN}
            onChangeNgramMinN={setNgramMinN}
            ngramMaxN={ngramMaxN}
            onChangeNgramMaxN={setNgramMaxN}
            state={state}
            controller={controllerRef.current!}
          />
        )}

        {/* TAB 4: PORTABLE SAVE / OPEN & PRESENTATION EXPORT */}
        {activeTab === 'portable' && (
          <PhrasebankPortableExportTabPanel
            state={state}
            workspace={workspace}
            workspaceIsEmpty={workspaceIsEmpty}
            controller={controllerRef.current!}
            portableFileInputRef={portableFileInputRef}
            portableSyntheticConsent={portableSyntheticConsent}
            onChangePortableSyntheticConsent={setPortableSyntheticConsent}
            portableDiscardConfirm={portableDiscardConfirm}
            onChangePortableDiscardConfirm={setPortableDiscardConfirm}
            onSavePortable={() => void handleSavePortable()}
            onExportPresentation={handleExportPresentation}
          />
        )}
      </main>
    </>
  );
}
