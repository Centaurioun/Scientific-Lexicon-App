'use client';

import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentPhrasebankNotice, presentPhrasebankError, presentPhrasebankContext, presentPhrasebankDenseBlock, presentPhrasebankFocusDetail, type PhrasebankFocusDetail } from './phrasebank-copy';
import { ContextualHelp } from '@/components/ContextualHelp';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  buildWp06EditorialQaPolicy,
  detectEditorialRuleConflicts,
  inspectEditorialProfile,
} from '@/application/editorial-profiles';
import { useCanonicalSnapshotSync } from '@/features/library/useCanonicalSnapshotSync';
import {
  buildFocusedPhrasebankQueryText,
  formatPhrasebankFilterSignature,
  isPhrasebankContextualRequestFresh,
  retrievePhrasebankContextualMatches,
  searchPhrasebank,
  type PhrasebankContextualRequestIdentity,
  type PhraseSearchLanguageFilter,
  type PhraseSearchEntry,
  type PhraseSearchSortMode,
} from '@/application/phrasebank-discovery';
import { formatOptionalScopeKey } from '@/application/semantic-similarity';
import type { PhrasebankPresentationFormat } from '@/application/phrasebank-export';
import { AppHeader } from '@/components/AppHeader';
import {
  ACADEMIC_REGISTER_LABELS,
  IMRAD_SECTION_LABELS,
  isPhraseEditorialWorkspaceEmpty,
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
import { PhrasebankCanonicalLookup, PhrasebankMetricsPanel, PhrasebankPersistencePanel, PhrasebankProposalPreview } from './PhrasebankWorkspacePanels';
import { PhrasebankContextResultsView } from './views/PhrasebankContextResultsView';
import { PhrasebankFilterView } from './views/PhrasebankFilterView';
import { PhrasebankRegisterView } from './views/PhrasebankRegisterView';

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
  const {t,locale}=useUiLocale();
  const controllerRef = useRef<PhrasebankSessionController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new PhrasebankSessionController();
  }
  const [state, setState] = useState<PhrasebankControllerState>(() =>
    controllerRef.current!.getState(),
  );

  // Read-only canonical snapshot sync (NEVER written from /phrasebank)
  const [lexiconUpdatedRevision, setLexiconUpdatedRevision] = useState<number | null>(null);
  const {
    snapshot: canonicalSnapshot,
    loading: canonicalLoading,
    error: canonicalError,
    stale: canonicalStale,
    refresh: refreshCanonicalSnapshot,
  } = useCanonicalSnapshotSync({
    onSnapshot: ({ snapshot: loaded, changed }) => {
      if (changed) {
        setLexiconUpdatedRevision(loaded.libraryRevision);
      }
    },
  });
  const [canonicalLookupQuery, setCanonicalLookupQuery] = useState('');

  // Tab navigation
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('phrases');
  const [focusedGlobalTarget, setFocusedGlobalTarget] = useState<{
    readonly kind: 'phrase' | 'rule';
    readonly id: string;
    readonly label: string;
    readonly detail: PhrasebankFocusDetail;
  } | null>(null);
  const [globalFocusWarning, setGlobalFocusWarning] = useState<import('@/features/ui-locale/locale-catalog').UiMessageKey | null>(null);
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
  const [inspectedPhraseId, setInspectedPhraseId] = useState<string | null>(null);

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

    return () => {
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
          detail: { kind: 'phrase', section: phrase.section, rhetoricalFunction: phrase.rhetoricalFunction, register: phrase.register },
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
          detail: { kind: 'rule', ruleKind: rule.kind, scope: rule.scopeSection, replacement: rule.preferredReplacement },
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
            'audit28.pb.focusOpen',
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
            'audit28.pb.focusGeneration',
          );
          return;
        }
        if (!applyFocusFromSnapshot(loadedState.workspace)) {
          setGlobalFocusWarning(
            'audit28.pb.focusMissing',
          );
        }
      });
      return;
    }

    setGlobalFocusWarning(
      'audit28.pb.focusUnsaved',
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

  const inspectedEntry = pageItems.find(entry => entry.phrase.id === inspectedPhraseId) ?? null;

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
      <main className="workspace-container stack-md phrasebank-workspace">
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">{t('pb.label')}</p>
            <h1>{t('nav.phrasebank')}</h1>
            <p className="muted small">
              {t('pb.intro')}
            </p>
          </div>
          <div className="row-inline" style={{ flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn"
              data-testid="pb-refresh-lexicon-btn"
              disabled={canonicalLoading}
              onClick={() => void refreshCanonicalSnapshot()}
            >
              {canonicalLoading ? t('lexiconSync.refreshing') : t('lexiconSync.refresh')}
            </button>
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
              {t('pb.example')}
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
              {t('pb.saveFile')}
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
              {t('pb.clear')}
            </button>
          </div>
        </div>

        <PhrasebankPersistencePanel
          state={state}
          workspaceIsEmpty={workspaceIsEmpty}
          durablePersistenceConsent={durablePersistenceConsent}
          setDurablePersistenceConsent={setDurablePersistenceConsent}
          durableDiscardConfirm={durableDiscardConfirm}
          setDurableDiscardConfirm={setDurableDiscardConfirm}
          onSave={() => void controllerRef.current!.enableDurablePersistence()}
          onOpen={() => void controllerRef.current!.openDurableWorkspace()}
          onStop={() => controllerRef.current!.stopDurablePersistence()}
          onDelete={() => void controllerRef.current!.deleteDurableWorkspace()}
        />

        {!workspaceIsEmpty && (
          <label className="checkbox-row small muted">
            <input
              type="checkbox"
              checked={sampleDiscardConfirm}
              onChange={(event) => setSampleDiscardConfirm(event.target.checked)}
            />
            <span>
              {t('pb.discard')}
            </span>
          </label>
        )}

        <PhrasebankMetricsPanel
          state={state}
          workspaceRuleConflictCount={workspaceRuleConflicts.length}
          canonicalSnapshot={canonicalSnapshot}
        />

        {state.error && (
          <div className="banner banner-error" role="alert" data-testid="phrasebank-error">
            <strong>{t('pb.audit.blocked')}</strong> {presentPhrasebankError(locale, state.error)}
          </div>
        )}

        {state.notice && (
          <div className="banner banner-info" role="status" data-testid="phrasebank-notice">
            {presentPhrasebankNotice(locale, state.notice)}
          </div>
        )}

        {(canonicalError || canonicalStale) && (
          <div className="banner banner-error" role="alert" data-testid="pb-lexicon-error-banner">
            <strong>IndexedDB:</strong> {canonicalError ?? t('lexiconSync.staleUnavailable')}
          </div>
        )}

        {lexiconUpdatedRevision !== null && (
          <div
            className="banner banner-info"
            role="status"
            data-testid="pb-lexicon-updated-banner"
          >
            <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span>
                {t('lexiconSync.phrasebankUpdated').replace('{revision}', String(lexiconUpdatedRevision))}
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

        {globalFocusWarning && (
          <div className="banner banner-warning" role="status" data-testid="phrasebank-focus-warning">
            <div className="row-inline" style={{ justifyContent: 'space-between', width: '100%' }}>
              <span>{t(globalFocusWarning)}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setGlobalFocusWarning(null)}
              >
                {t('qa.workspace.dismiss')}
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
                  {t(focusedGlobalTarget.kind === 'phrase' ? 'audit28.pb.focusPhrase' : 'audit28.pb.focusRule')}
                </strong>{' '}
                <span className="mono">{focusedGlobalTarget.label}</span> · {presentPhrasebankFocusDetail(locale, focusedGlobalTarget.detail)}
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setFocusedGlobalTarget(null)}
              >
                {t('lexicon.clearHighlight')}
              </button>
            </div>
          </div>
        )}

        <PhrasebankProposalPreview
          state={state}
          onApprove={() => void controllerRef.current!.approveAndApplyProposal()}
          onCancel={() => controllerRef.current!.cancelProposal()}
        />

        {/* Accessible Tabs */}
        <div
          role="tablist"
          aria-label={t('pb.audit.tabs')}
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
            {t('pb.phrases')} ({workspace.phrases.length})
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'editorial'}
            data-testid="tab-editorial"
            onClick={() => setActiveTab('editorial')}
          >
            {t('pb.rules')} ({workspace.rules.length})
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'ngram'}
            data-testid="tab-ngram"
            onClick={() => setActiveTab('ngram')}
          >
            {t('pb.ngram')}
          </button>
          <button
            type="button"
            role="tab"
            className="tab-btn"
            aria-selected={activeTab === 'portable'}
            data-testid="tab-portable"
            onClick={() => setActiveTab('portable')}
          >
            {t('pb.portable')}
          </button>
        </div>

        {/* TAB 1: PHRASES & COLLOCATIONS */}
        {activeTab === 'phrases' && (
          <div className="workbench-grid">
            <section className="panel stack-md" aria-labelledby="phrase-list-heading">
              <PhrasebankFilterView
                t={t}
                totalMatches={searchResult.totalMatches}
                isExactMatchMode={searchResult.matchMode === 'exact'}
                searchQuery={searchQuery}
                languageFilter={languageFilter}
                sectionFilter={sectionFilter}
                functionFilter={functionFilter}
                registerFilter={registerFilter}
                kindFilter={kindFilter}
                roleFilter={roleFilter}
                sortMode={sortMode}
                advisoryFoldedSearch={advisoryFoldedSearch}
                includeArchived={includeArchived}
                onSearchQueryChange={(query) => {
                  setSearchQuery(query);
                  setPageIndex(0);
                }}
                onLanguageFilterChange={(filter) => {
                  setLanguageFilter(filter);
                  setPageIndex(0);
                }}
                onSectionFilterChange={(filter) => {
                  setSectionFilter(filter);
                  setPageIndex(0);
                }}
                onFunctionFilterChange={(filter) => {
                  setFunctionFilter(filter);
                  setPageIndex(0);
                }}
                onRegisterFilterChange={(filter) => {
                  setRegisterFilter(filter);
                  setPageIndex(0);
                }}
                onKindFilterChange={(filter) => {
                  setKindFilter(filter);
                  setPageIndex(0);
                }}
                onRoleFilterChange={(filter) => {
                  setRoleFilter(filter);
                  setPageIndex(0);
                }}
                onSortModeChange={setSortMode}
                onAdvisoryFoldedSearchChange={(folded) => {
                  setAdvisoryFoldedSearch(folded);
                  setPageIndex(0);
                }}
                onIncludeArchivedChange={(include) => {
                  setIncludeArchived(include);
                  setPageIndex(0);
                }}
              />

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
                        {t('closure26.context.title')} (FC-B08B)
                      </span>
                      <h3 style={{ margin: '0.15rem 0 0' }}>
                        {t('closure26.context.ranked').replace('{matched}', String(contextualReport.phraseMatches.length)).replace('{eligible}', String(contextualReport.totalEligiblePhrases)).replace('{rules}', String(contextualReport.ruleMatches.length)).replace('{total}', String(contextualReport.totalEligibleRules))}
                      </h3>
                    </div>
                    <div className="row-inline" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                      <span
                        className="tag tag-indigo"
                        data-testid="phrasebank-contextual-mode-badge"
                      >
                        {contextualReport.mode === 'hybrid-rrf'
                          ? t('closure26.context.hybrid')
                          : t('closure26.context.lexical')}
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
                              ? t('closure26.context.embedding')
                              : contextualQueryEmbedding
                                ? t('retrieval.rerunSemantic')
                                : t('retrieval.runSemantic')}
                          </button>
                        )}
                      {contextualQueryBusy && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          data-testid="phrasebank-cancel-semantic-rrf-btn"
                          onClick={handleCancelPhrasebankSemanticRrf}
                        >
                          {t('closure26.context.cancel')}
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
                        {t('pb.audit.denseFacets')}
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
                        <span>{t('pb.audit.restrictRules')}</span>
                      </label>
                    )}
                  </div>

                  <div
                    className="small muted"
                    data-testid="phrasebank-contextual-coverage-note"
                  >
                    <span>{presentPhrasebankContext(locale, contextualReport.ruleScopeDisclosure)}</span>
                    {contextualReport.projectionNarrowedPhraseCount > 0 && (
                      <span>
                        {' '}
                        · {t('closure26.context.narrow').replace('{count}', String(contextualReport.projectionNarrowedPhraseCount))}
                      </span>
                    )}
                    {contextualReport.denseBlockedReason && (
                      <span> · {presentPhrasebankDenseBlock(locale, contextualReport.denseBlockedReason)}</span>
                    )}
                  </div>

                  {contextualQueryError && (
                    <div
                      className="banner banner-warning small"
                      role="status"
                      data-testid="phrasebank-contextual-error"
                      style={{ marginBottom: 0 }}
                    >
                      {locale === 'en' ? contextualQueryError : t('retrieval.queryFailed')}
                    </div>
                  )}

                  <PhrasebankContextResultsView
                    t={t}
                    locale={locale}
                    phraseMatches={contextualReport.phraseMatches}
                    ruleMatches={contextualReport.ruleMatches}
                    onFocusPhrase={(item) =>
                      setFocusedGlobalTarget({
                        kind: 'phrase',
                        id: item.phrase.id,
                        label: item.hit.primarySurface,
                        detail: { kind: 'phrase', section: item.phrase.section, rhetoricalFunction: item.phrase.rhetoricalFunction, advisoryLabel: item.hit.advisoryStatusLabel },
                      })
                    }
                    onInspectRule={(item) => {
                      setActiveTab('editorial');
                      setFocusedGlobalTarget({
                        kind: 'rule',
                        id: item.rule.id,
                        label: item.rule.literalTarget,
                        detail: { kind: 'rule', ruleKind: item.rule.kind, scope: item.rule.scopeSection },
                      });
                    }}
                  />
                </div>
              )}

              <PhrasebankRegisterView
                t={t}
                hasAnyPhrases={workspace.phrases.length > 0}
                pageItems={pageItems}
                inspectedPhraseId={inspectedPhraseId}
                addVariantTargetId={addVariantTargetId}
                extraVariantText={extraVariantText}
                extraVariantLang={extraVariantLang}
                extraVariantRole={extraVariantRole}
                safePageIndex={safePageIndex}
                totalPages={totalPages}
                totalMatchedItems={searchResult.items.length}
                pageSize={PAGE_SIZE}
                onInspectPhrase={setInspectedPhraseId}
                onToggleAddVariantTarget={(phraseId) =>
                  setAddVariantTargetId(
                    addVariantTargetId === phraseId ? null : phraseId,
                  )
                }
                onProposeArchivePhrase={(phraseId, archive) =>
                  void controllerRef.current!.proposeArchivePhrase(
                    phraseId,
                    archive,
                  )
                }
                onExtraVariantTextChange={setExtraVariantText}
                onExtraVariantLangChange={setExtraVariantLang}
                onExtraVariantRoleChange={setExtraVariantRole}
                onAddVariantSubmit={(event, phraseId) =>
                  void handleAddVariantSubmit(event, phraseId)
                }
                onCloseAddVariant={() => setAddVariantTargetId(null)}
                onPrevPage={() => setPageIndex((p) => Math.max(0, p - 1))}
                onNextPage={() => setPageIndex((p) => Math.min(totalPages - 1, p + 1))}
              />
            </section>

            {/* Right Sidebar: Create Phrase + Read-only Canonical Concept Lookup */}
            <aside className="stack-md sticky-panel phrasebank-inspector-column">
              <PhrasebankEntryInspector entry={inspectedEntry} onClear={() => setInspectedPhraseId(null)} />
              <section className="panel stack-sm" aria-labelledby="create-phrase-heading">
                <p className="status-label">{t('pb.audit.authoring')}</p>
                <h2 id="create-phrase-heading">{t('pb.newTitle')}</h2>
                <p className="muted small" style={{ margin: 0 }}>
                  {t('pb.previewBody')}
                </p>
                <ContextualHelp label={t('pb.kindHelp')} description={t('pb.kindBody')} example={t('pb.kindExample')}/>
                <form className="stack-sm" onSubmit={(event) => void handleCreatePhraseSubmit(event)}>
                  <div className="field">
                    <label htmlFor="new-variant-text">{t('pb.text')}</label>
                    <input
                      id="new-variant-text"
                      data-testid="new-phrase-text-input"
                      className="input"
                      required
                      placeholder={t('pb.audit.newPlaceholder')}
                      value={newVariantText}
                      onChange={(event) => setNewVariantText(event.target.value)}
                    />
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="new-phrase-kind">{t('pb.kind')}</label>
                      <select
                        id="new-phrase-kind"
                        className="select"
                        value={newPhraseKind}
                        onChange={(event) => setNewPhraseKind(event.target.value as PhraseKind)}
                      >
                        <option value="phrase">{t('pb.phrase')}</option>
                        <option value="collocation">{t('pb.collocation')}</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-variant-lang">{t('pb.language')}</label>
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
                      <label htmlFor="new-phrase-section">{t('pb.section')}</label>
                      <select
                        id="new-phrase-section"
                        className="select"
                        value={newPhraseSection}
                        onChange={(event) =>
                          setNewPhraseSection(event.target.value as ImradSection)
                        }
                      >
                        {(Object.keys(IMRAD_SECTION_LABELS) as ImradSection[]).map(k => (
                      <option key={k} value={k}>
                        {t(`pb.section.${k}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-phrase-fn">{t('pb.function')}</label>
                      <select
                        id="new-phrase-fn"
                        className="select"
                        value={newPhraseFn}
                        onChange={(event) =>
                          setNewPhraseFn(event.target.value as RhetoricalFunction)
                        }
                      >
                        {(Object.keys(RHETORICAL_FUNCTION_LABELS) as RhetoricalFunction[]).map(k => (
                      <option key={k} value={k}>
                        {t(`studio.rhetorical.${k}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-phrase-register">{t('pb.register')}</label>
                      <select
                        id="new-phrase-register"
                        className="select"
                        value={newPhraseRegister}
                        onChange={(event) =>
                          setNewPhraseRegister(event.target.value as AcademicRegister)
                        }
                      >
                        {(Object.keys(ACADEMIC_REGISTER_LABELS) as AcademicRegister[]).map(k => (
                      <option key={k} value={k}>
                        {t(`pb.registerLabel.${k}`)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-variant-role">{t('pb.role')}</label>
                      <select
                        id="new-variant-role"
                        className="select"
                        value={newVariantRole}
                        onChange={(event) => setNewVariantRole(event.target.value as VariantRole)}
                      >
                        <option value="preferred">{t('pb.audit.preferred')}</option>
                        <option value="alternative">{t('pb.audit.alternative')}</option>
                        <option value="unspecified">{t('pb.audit.unspecified')}</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="new-phrase-equiv">{t('pb.equivalence')}</label>
                      <select
                        id="new-phrase-equiv"
                        className="select"
                        value={newPhraseEquiv}
                        onChange={(event) =>
                          setNewPhraseEquiv(event.target.value as PhraseEquivalenceKind)
                        }
                      >
                        <option value="unpaired">{t('pb.audit.unpaired')}</option>
                        <option value="functional-equivalent">{t('pb.audit.functional')}</option>
                        <option value="approximate-related">{t('pb.audit.approximate')}</option>
                      </select>
                    </div>
                  </div>
                  <div className="field">
                    <label htmlFor="new-phrase-pattern">{t('pb.pattern')}</label>
                    <input
                      id="new-phrase-pattern"
                      className="input"
                      placeholder={t('pb.audit.patternPlaceholder')}
                      value={newPhrasePattern}
                      onChange={(event) => setNewPhrasePattern(event.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="new-phrase-restrictions">{t('pb.restrictions')}</label>
                    <input
                      id="new-phrase-restrictions"
                      className="input"
                      placeholder={t('pb.audit.restrictionPlaceholder')}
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
                    {t('pb.preview')}
                  </button>
                </form>
              </section>

              <PhrasebankCanonicalLookup
                canonicalSnapshot={canonicalSnapshot}
                canonicalLookupQuery={canonicalLookupQuery}
                setCanonicalLookupQuery={setCanonicalLookupQuery}
                canonicalLookupMatches={canonicalLookupMatches}
              />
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

function PhrasebankEntryInspector({ entry, onClear }: { entry: PhraseSearchEntry | null; onClear: () => void }) {
  const {t}=useUiLocale();
  if (!entry) return <section className="panel stack-xs" aria-label={t('pb.inspectorTitle')}><h2>{t('pb.inspectorTitle')}</h2><p className="small muted">{t('pb.inspectorEmpty')}</p></section>;
  return (
    <section className="panel stack-sm" aria-label={t('pb.inspectorTitle')} data-testid="phrasebank-entry-inspector">
      <div className="row-inline" style={{justifyContent:'space-between',flexWrap:'wrap'}}>
        <h2>{entry.primaryText}</h2>
        <button className="btn btn-sm" type="button" onClick={onClear}>{t('pb.clearInspection')}</button>
      </div>
      <p className="small muted">{entry.phrase.archived ? t('closure26.context.archived') : t('closure26.context.active')} · {entry.phrase.kind === 'phrase' ? t('pb.phrase') : t('pb.collocation')} · {entry.phrase.sourceMarker}</p>
      <dl className="settings-status-list">
        <dt>{t('pb.inspectorSection')}</dt><dd>{t(`pb.section.${entry.phrase.section}`)}</dd>
        <dt>{t('pb.inspectorFunction')}</dt><dd>{t(`studio.rhetorical.${entry.phrase.rhetoricalFunction}`)}</dd>
        <dt>{t('pb.register')}</dt><dd>{t(`pb.registerLabel.${entry.phrase.register}`)}</dd>
        <dt>{t('pb.inspectorUsage')}</dt><dd>{entry.phrase.usageRestrictions || t('closure26.context.noUsage')}</dd>
        <dt>{t('pb.inspectorEquivalence')}</dt><dd>{t(`pb.equivalenceLabel.${entry.phrase.equivalenceKind}`)} · {entry.phrase.equivalenceNote || t('pb.audit.noNote')}</dd>
      </dl>
      <h3>{t('pb.inspectorVariants')}</h3>
      {entry.variants.map(v => <p className="small" key={v.id}>{v.text} · {formatLanguageUse(v.language)} · {t(`termRole.${v.role}`)}</p>)}
      <p className="small muted">{t('pb.inspectorScope')}</p>
    </section>
  );
}
