'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  getBrowserLibraryRepository,
  probeIndexedDbAccess,
} from '@/adapters/storage/dexie-library';
import type { PhrasebankWorkspaceRecord } from '@/domain/phrasebank-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import {
  getSessionExtractionRun,
  getSessionReviewGroups,
  subscribeSessionRunStore,
} from '@/features/extraction/session-run-store';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';
import {
  DEFAULT_GLOBAL_SEARCH_PAGE_SIZE,
  executeGlobalSearch,
  sanitizeGlobalSearchQuery,
  validateNavigationIntentTarget,
} from './global-search-engine';
import type {
  GlobalNavigationIntent,
  GlobalSearchCategory,
  GlobalSearchInventorySources,
  GlobalSearchResponse,
  PendingGlobalFocusIntent,
  UnsavedNavigationGuardRegistration,
} from './global-search-types';
import { GlobalSearchDialog } from './GlobalSearchDialog';
import { DirectNavigationConfirmation } from './DirectNavigationConfirmation';

export interface PendingUnsavedNavigationConfirmation {
  readonly intent: GlobalNavigationIntent;
  readonly summary: string;
}

export interface GlobalSearchSemanticStatus {
  readonly available: boolean;
  readonly enabled: boolean;
  readonly embeddingInFlight: boolean;
  readonly reason: string | null;
  readonly activeQueryMatchedVector: boolean;
  readonly error: string | null;
}

export interface GlobalSearchContextValue {
  readonly isOpen: boolean;
  readonly query: string;
  readonly category: GlobalSearchCategory;
  readonly includeArchived: boolean;
  readonly pageLimit: number;
  readonly loadingSources: boolean;
  readonly response: GlobalSearchResponse;
  readonly semanticStatus: GlobalSearchSemanticStatus;
  readonly unavailableNotice: string | null;
  readonly pendingUnsavedConfirmation: PendingUnsavedNavigationConfirmation | null;
  readonly pendingFocusIntent: PendingGlobalFocusIntent | null;
  readonly openSearch: (invoker?: HTMLElement | null) => void;
  readonly closeSearch: (options?: { readonly restoreFocus?: boolean }) => void;
  readonly setQuery: (next: string) => void;
  readonly setCategory: (next: GlobalSearchCategory) => void;
  readonly setIncludeArchived: (next: boolean) => void;
  readonly setSemanticOptIn: (next: boolean) => void;
  readonly showMoreResults: () => void;
  readonly selectIntent: (intent: GlobalNavigationIntent) => Promise<boolean>;
  readonly navigateFromShell: (intent: GlobalNavigationIntent, invoker: HTMLElement) => boolean;
  readonly confirmPendingUnsavedNavigation: () => Promise<boolean>;
  readonly cancelPendingUnsavedNavigation: () => void;
  readonly clearUnavailableNotice: () => void;
  consumeFocusIntent<T extends GlobalNavigationIntent>(
    predicate: (intent: GlobalNavigationIntent) => intent is T,
  ): T | null;
  consumeFocusIntent(
    predicate: (intent: GlobalNavigationIntent) => boolean,
  ): GlobalNavigationIntent | null;
  readonly registerUnsavedGuard: (
    guard: UnsavedNavigationGuardRegistration,
  ) => () => void;
}

const GlobalSearchContext = createContext<GlobalSearchContextValue | null>(null);

export interface GlobalSearchProviderProps {
  readonly children?: React.ReactNode;
  /** Optional deterministic override for unit/integration tests. */
  readonly initialOpen?: boolean;
  readonly sourcesOverride?: GlobalSearchInventorySources;
}

function isOtherModalOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return (
    document.querySelector(
      '[role="dialog"][aria-modal="true"]:not([data-global-search-dialog="true"])',
    ) !== null
  );
}

const SEMANTIC_QUERY_DEBOUNCE_MS = 220;

export function GlobalSearchProvider({
  children,
  initialOpen = false,
  sourcesOverride,
}: GlobalSearchProviderProps) {
  const router = useRouter();
  const pathname = usePathname() || '/';
  const {
    source: sharedSource,
    target: sharedTarget,
    discoverSession,
  } = useDocumentContext();
  const { state: localModelState, runtimeState } = useLocalModel();
  const semanticIndex = useOptionalSemanticIndex();

  const [isOpen, setIsOpen] = useState(initialOpen);
  const [query, setQueryState] = useState('');
  const [category, setCategoryState] = useState<GlobalSearchCategory>('all');
  const [includeArchived, setIncludeArchivedState] = useState(false);
  const [pageLimit, setPageLimit] = useState<number>(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
  const [semanticOptIn, setSemanticOptInState] = useState(false);

  // Authoritative canonical reads (kept in RAM only while provider lives)
  const [librarySnapshot, setLibrarySnapshot] = useState<LibrarySnapshot | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [phrasebankRecord, setPhrasebankRecord] =
    useState<PhrasebankWorkspaceRecord | null>(null);
  const [phrasebankError, setPhrasebankError] = useState<string | null>(null);
  const [loadingSources, setLoadingSources] = useState(false);

  // RAM-only session Discover snapshot trigger
  const [sessionStoreVersion, setSessionStoreVersion] = useState(0);

  // Ephemeral semantic query embedding (RAM-only, cleared immediately on query change/close)
  const [ephemeralQueryVector, setEphemeralQueryVector] = useState<{
    readonly queryText: string;
    readonly record: ValidatedEmbeddingRecord;
  } | null>(null);
  const [embeddingInFlight, setEmbeddingInFlight] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);

  // Navigation & focus-intent coordination
  const [unavailableNotice, setUnavailableNotice] = useState<string | null>(null);
  const [pendingUnsavedConfirmation, setPendingUnsavedConfirmation] =
    useState<PendingUnsavedNavigationConfirmation | null>(null);
  const [pendingFocusIntent, setPendingFocusIntent] =
    useState<PendingGlobalFocusIntent | null>(null);

  // Shell confirmations are independent of the search dialog's lifecycle.
  // All fixed, allowlisted shell destinations use the same guarded path.
  type DirectRequest = PendingUnsavedNavigationConfirmation & {
    readonly origin: string;
    readonly invoker: HTMLElement;
  };
  const [directRequest, setDirectRequest] = useState<DirectRequest | null>(null);
  const directRequestRef = useRef<DirectRequest | null>(null);
  const pendingFocusIntentRef = useRef<PendingGlobalFocusIntent | null>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const focusTokenRef = useRef(0);
  const openTokenRef = useRef(0);
  const semanticReqIdRef = useRef(0);
  const semanticAbortRef = useRef<AbortController | null>(null);
  const unsavedGuardsRef = useRef<Map<string, UnsavedNavigationGuardRegistration>>(
    new Map(),
  );

  // Keep latest live canonical reads accessible for immediate revalidation
  const refreshCanonicalSources = useCallback(async (): Promise<{
    readonly librarySnapshot: LibrarySnapshot | null;
    readonly libraryError: string | null;
    readonly phrasebankRecord: PhrasebankWorkspaceRecord | null;
    readonly phrasebankError: string | null;
  }> => {
    if (sourcesOverride) {
      return {
        librarySnapshot: sourcesOverride.librarySnapshot,
        libraryError: sourcesOverride.libraryError ?? null,
        phrasebankRecord: sourcesOverride.phrasebankRecord,
        phrasebankError: sourcesOverride.phrasebankError ?? null,
      };
    }

    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      const reason =
        idbProbe.reason ?? 'Browser IndexedDB is unavailable in this environment.';
      return {
        librarySnapshot: null,
        libraryError: reason,
        phrasebankRecord: null,
        phrasebankError: reason,
      };
    }

    const repo = getBrowserLibraryRepository();
    const [lexResult, pbResult] = await Promise.allSettled([
      repo.snapshot(),
      repo.readPhrasebankWorkspace(),
    ]);

    let nextLib: LibrarySnapshot | null = null;
    let nextLibErr: string | null = null;
    if (lexResult.status === 'fulfilled') {
      nextLib = lexResult.value;
    } else {
      nextLibErr =
        lexResult.reason instanceof Error
          ? lexResult.reason.message
          : 'Unable to read canonical Lexicon store.';
    }

    let nextPb: PhrasebankWorkspaceRecord | null = null;
    let nextPbErr: string | null = null;
    if (pbResult.status === 'fulfilled') {
      nextPb = pbResult.value;
    } else {
      nextPbErr =
        pbResult.reason instanceof Error
          ? pbResult.reason.message
          : 'Unable to read verified Phrasebank store.';
    }

    setLibrarySnapshot(nextLib);
    setLibraryError(nextLibErr);
    setPhrasebankRecord(nextPb);
    setPhrasebankError(nextPbErr);

    return {
      librarySnapshot: nextLib,
      libraryError: nextLibErr,
      phrasebankRecord: nextPb,
      phrasebankError: nextPbErr,
    };
  }, [sourcesOverride]);

  // Subscribe to session-run store and canonical IndexedDB updates
  useEffect(() => {
    const unsubSession = subscribeSessionRunStore(() => {
      setSessionStoreVersion((v) => v + 1);
    });

    if (sourcesOverride || !probeIndexedDbAccess().available) {
      return () => {
        unsubSession();
      };
    }

    const repo = getBrowserLibraryRepository();
    const unsubLib = repo.subscribeRevision(() => {
      if (isOpen) {
        void refreshCanonicalSources();
      }
    });
    const unsubPb = repo.subscribePhrasebankChanged(() => {
      if (isOpen) {
        void refreshCanonicalSources();
      }
    });

    return () => {
      unsubSession();
      unsubLib();
      unsubPb();
    };
  }, [isOpen, refreshCanonicalSources, sourcesOverride]);

  // Refresh canonical collections whenever the dialog opens
  useEffect(() => {
    if (!isOpen || sourcesOverride) return;
    let cancelled = false;
    setLoadingSources(true);
    void refreshCanonicalSources().finally(() => {
      if (!cancelled) setLoadingSources(false);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, refreshCanonicalSources, sourcesOverride]);

  // Auto-invalidate stale ephemeral Discover/session focus intents if document/run resets
  const currentDiscoverEpoch = Math.max(
    sharedSource?.epoch ?? 0,
    discoverSession.epoch,
  );
  const currentRunId = discoverSession.runId ?? sharedSource?.runId ?? null;
  const currentSourceDocId = sharedSource?.documentId ?? null;
  const currentTargetDocId = sharedTarget?.documentId ?? null;

  useEffect(() => {
    setPendingFocusIntent((prev) => {
      if (!prev) {
        pendingFocusIntentRef.current = null;
        return null;
      }
      if (prev.intent.kind === 'discover-group') {
        if (
          prev.intent.expectedRunId !== currentRunId ||
          (prev.intent.expectedDocumentId &&
            prev.intent.expectedDocumentId !== currentSourceDocId)
        ) {
          pendingFocusIntentRef.current = null;
          return null;
        }
      } else if (prev.intent.kind === 'session-document') {
        const expectedDoc =
          prev.intent.role === 'source' ? currentSourceDocId : currentTargetDocId;
        if (prev.intent.documentId !== expectedDoc) {
          pendingFocusIntentRef.current = null;
          return null;
        }
      }
      pendingFocusIntentRef.current = prev;
      return prev;
    });
  }, [currentDiscoverEpoch, currentRunId, currentSourceDocId, currentTargetDocId]);

  const cancelInFlightSemanticQuery = useCallback(() => {
    semanticReqIdRef.current += 1;
    if (semanticAbortRef.current) {
      semanticAbortRef.current.abort();
      semanticAbortRef.current = null;
    }
    setEmbeddingInFlight(false);
  }, []);

  const closeSearch = useCallback(
    (options?: { readonly restoreFocus?: boolean }) => {
      const shouldRestore = options?.restoreFocus ?? true;
      cancelInFlightSemanticQuery();
      setIsOpen(false);
      setQueryState('');
      setCategoryState('all');
      setPageLimit(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
      setEphemeralQueryVector(null);
      setSemanticError(null);
      setUnavailableNotice(null);
      setPendingUnsavedConfirmation(null);

      if (shouldRestore) {
        const target = invokerRef.current;
        invokerRef.current = null;
        if (target && typeof target.focus === 'function' && target.isConnected) {
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              if (target.isConnected) target.focus();
            });
          } else {
            target.focus();
          }
        }
      } else {
        invokerRef.current = null;
      }
    },
    [cancelInFlightSemanticQuery],
  );

  const openSearch = useCallback(
    (invoker?: HTMLElement | null) => {
      if (directRequestRef.current) return;
      if (invoker) {
        invokerRef.current = invoker;
      } else if (
        typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLElement
      ) {
        invokerRef.current = document.activeElement;
      }
      openTokenRef.current += 1;
      setUnavailableNotice(null);
      setPendingUnsavedConfirmation(null);
      setPageLimit(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
      setIsOpen(true);
    },
    [],
  );

  // Single root Cmd+K / Ctrl+K shortcut registration
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'k'
      ) {
        if (isOpen) {
          event.preventDefault();
          closeSearch({ restoreFocus: true });
          return;
        }
        if (isOtherModalOpen()) {
          return;
        }
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeSearch, isOpen, openSearch]);

  // Semantic availability check: never auto-loads, auto-downloads, or auto-builds
  const runtimeReady = runtimeState.status === 'ready';
  const activeDocumentScope = semanticIndex?.state.activeDocumentScope ?? null;
  const activeBackend = runtimeState.backend;
  const compatibleDocumentScope = useMemo(() => {
    if (!runtimeReady || !activeDocumentScope || !activeBackend) return null;
    if (activeDocumentScope.space.backend !== activeBackend) return null;
    if (activeDocumentScope.taskProfile !== 'retrieval-document') return null;
    return activeDocumentScope;
  }, [activeBackend, activeDocumentScope, runtimeReady]);

  const semanticAvailable = Boolean(semanticIndex && compatibleDocumentScope);
  const semanticUnavailableReason = useMemo(() => {
    if (!semanticIndex) {
      return 'Shared semantic index provider is unavailable.';
    }
    if (!runtimeReady) {
      return 'Load local EmbeddingGemma 2 in Settings to enable optional semantic RRF (lexical search works immediately).';
    }
    if (!compatibleDocumentScope) {
      return 'Build the local semantic index for the active backend to enable semantic RRF (lexical search remains active).';
    }
    return null;
  }, [compatibleDocumentScope, runtimeReady, semanticIndex]);

  const setSemanticOptIn = useCallback(
    (next: boolean) => {
      setSemanticError(null);
      if (!next) {
        cancelInFlightSemanticQuery();
        setEphemeralQueryVector(null);
        setSemanticOptInState(false);
        return;
      }
      if (!semanticAvailable || !semanticIndex) {
        setSemanticOptInState(false);
        return;
      }
      setSemanticOptInState(true);
      // Reconcile canonical freshness without triggering model download/index build
      void semanticIndex.reconcileNow().catch(() => {
        // Reconcile errors surface cleanly without breaking lexical search
      });
    },
    [cancelInFlightSemanticQuery, semanticAvailable, semanticIndex],
  );

  // If runtime becomes unavailable or backend changes while opted in, drop ephemeral vector
  useEffect(() => {
    if (!semanticAvailable) {
      cancelInFlightSemanticQuery();
      setEphemeralQueryVector(null);
      if (semanticOptIn) {
        setSemanticOptInState(false);
      }
    }
  }, [cancelInFlightSemanticQuery, semanticAvailable, semanticOptIn]);

  // Debounced, cancellable ephemeral query embedding ONLY when explicitly opted in
  const trimmedQuery = query.trim();
  const currentIndexVersion = semanticIndex?.indexVersion ?? 0;
  const currentSourceGeneration = localModelState.sourceGeneration;

  useEffect(() => {
    if (!isOpen || !semanticOptIn || !semanticAvailable || !semanticIndex || !trimmedQuery) {
      cancelInFlightSemanticQuery();
      setEphemeralQueryVector(null);
      setSemanticError(null);
      return;
    }

    const reqId = ++semanticReqIdRef.current;
    const capturedOpenToken = openTokenRef.current;
    const capturedQuery = trimmedQuery;
    const capturedIndexVersion = currentIndexVersion;
    const capturedSourceGen = currentSourceGeneration;
    const capturedBackend = activeBackend;

    const controller = new AbortController();
    semanticAbortRef.current = controller;

    const timer = setTimeout(() => {
      if (controller.signal.aborted || semanticReqIdRef.current !== reqId) return;
      setEmbeddingInFlight(true);
      setSemanticError(null);

      void semanticIndex
        .embedFocusedQuery(capturedQuery, 'undetermined', controller.signal)
        .then((record) => {
          // Strict post-await staleness check
          if (
            controller.signal.aborted ||
            semanticReqIdRef.current !== reqId ||
            openTokenRef.current !== capturedOpenToken ||
            record.scope.taskProfile !== 'retrieval-query' ||
            record.scope.space.backend !== capturedBackend
          ) {
            return;
          }
          setEphemeralQueryVector({
            queryText: capturedQuery,
            record,
          });
          setEmbeddingInFlight(false);
        })
        .catch((err) => {
          if (controller.signal.aborted || semanticReqIdRef.current !== reqId) {
            return;
          }
          setEphemeralQueryVector(null);
          setEmbeddingInFlight(false);
          setSemanticError(
            err instanceof Error
              ? err.message
              : 'Local semantic query embedding failed; showing exact and lexical matches.',
          );
        });
    }, SEMANTIC_QUERY_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
      if (semanticAbortRef.current === controller) {
        semanticAbortRef.current = null;
      }
      // Keep stale-guard deterministic across version/source shifts
      void capturedIndexVersion;
      void capturedSourceGen;
    };
  }, [
    activeBackend,
    cancelInFlightSemanticQuery,
    currentIndexVersion,
    currentSourceGeneration,
    isOpen,
    semanticAvailable,
    semanticIndex,
    semanticOptIn,
    trimmedQuery,
  ]);

  // Assemble live inventory sources
  const liveSources: GlobalSearchInventorySources = useMemo(() => {
    if (sourcesOverride) return sourcesOverride;
    // Reference sessionStoreVersion so memo updates when RAM run/groups change
    void sessionStoreVersion;
    return {
      librarySnapshot,
      libraryError,
      phrasebankRecord,
      phrasebankError,
      activeRun: getSessionExtractionRun(),
      discoverGroups: getSessionReviewGroups(),
      discoverEpoch: currentDiscoverEpoch,
      discoverPolicyIdentity:
        discoverSession.policyIdentity || sharedSource?.policyIdentity || 'default',
      sharedSource,
      sharedTarget,
      sourceTitle: discoverSession.sourceTitle || null,
    };
  }, [
    currentDiscoverEpoch,
    discoverSession.policyIdentity,
    discoverSession.sourceTitle,
    libraryError,
    librarySnapshot,
    phrasebankError,
    phrasebankRecord,
    sessionStoreVersion,
    sharedSource,
    sharedTarget,
    sourcesOverride,
  ]);

  const activeQueryEmbedding = useMemo(() => {
    if (!semanticOptIn || !compatibleDocumentScope || !ephemeralQueryVector) {
      return undefined;
    }
    if (ephemeralQueryVector.queryText !== trimmedQuery) {
      return undefined;
    }
    if (
      ephemeralQueryVector.record.scope.space.backend !==
      compatibleDocumentScope.space.backend
    ) {
      return undefined;
    }
    return ephemeralQueryVector.record;
  }, [compatibleDocumentScope, ephemeralQueryVector, semanticOptIn, trimmedQuery]);

  const response = useMemo<GlobalSearchResponse>(() => {
    return executeGlobalSearch({
      query,
      sources: liveSources,
      category,
      includeArchived,
      limit: pageLimit,
      semanticEnabled: Boolean(
        semanticOptIn && activeQueryEmbedding && compatibleDocumentScope,
      ),
      embeddingIndex: semanticIndex?.index,
      documentScope: compatibleDocumentScope ?? undefined,
      queryEmbedding: activeQueryEmbedding,
    });
  }, [
    activeQueryEmbedding,
    category,
    compatibleDocumentScope,
    includeArchived,
    liveSources,
    pageLimit,
    query,
    semanticIndex?.index,
    semanticOptIn,
  ]);

  const setQuery = useCallback((next: string) => {
    setQueryState(sanitizeGlobalSearchQuery(next));
    setPageLimit(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
    setUnavailableNotice(null);
    setPendingUnsavedConfirmation(null);
  }, []);

  const setCategory = useCallback((next: GlobalSearchCategory) => {
    setCategoryState(next);
    setPageLimit(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
    setUnavailableNotice(null);
  }, []);

  const setIncludeArchived = useCallback((next: boolean) => {
    setIncludeArchivedState(next);
    setPageLimit(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
    setUnavailableNotice(null);
  }, []);

  const showMoreResults = useCallback(() => {
    setPageLimit((prev) => prev + DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
  }, []);

  const registerUnsavedGuard = useCallback(
    (guard: UnsavedNavigationGuardRegistration): (() => void) => {
      unsavedGuardsRef.current.set(guard.id, guard);
      return () => {
        unsavedGuardsRef.current.delete(guard.id);
      };
    },
    [],
  );

  const checkUnsavedGuardForRouteChange = useCallback(
    (targetRoute: string): string | null => {
      if (targetRoute === pathname) return null;
      const summaries: string[] = [];
      for (const guard of unsavedGuardsRef.current.values()) {
        if (guard.route === pathname && guard.hasUnsavedChanges()) {
          summaries.push(guard.summary());
        }
      }
      if (summaries.length === 0) return null;
      return summaries.join(' ');
    },
    [pathname],
  );

  const cancelDirectNavigation = useCallback(() => {
    const pending = directRequestRef.current;
    directRequestRef.current = null;
    setDirectRequest(null);
    if (pending?.invoker.isConnected) {
      requestAnimationFrame(() => {
        if (pending.invoker.isConnected) pending.invoker.focus();
      });
    }
  }, []);

  useEffect(() => {
    const pending = directRequestRef.current;
    if (pending && (pending.origin !== pathname || !pending.invoker.isConnected)) {
      directRequestRef.current = null;
      setDirectRequest(null);
    }
  }, [pathname]);

  const setDirectFocusIntent = useCallback((intent: Extract<GlobalNavigationIntent, { kind: 'workspace-route' }>) => {
    const next: PendingGlobalFocusIntent | null = intent.writingMode === undefined ? null : {
      token: ++focusTokenRef.current,
      issuedAtEpoch: currentDiscoverEpoch,
      intent,
    };
    pendingFocusIntentRef.current = next;
    setPendingFocusIntent(next);
  }, [currentDiscoverEpoch]);

  // Discard a Home task intent if navigation lands somewhere other than Home or its target.
  useEffect(() => {
    const pending = pendingFocusIntentRef.current;
    if (pending?.intent.kind === 'workspace-route' && pending.intent.writingMode !== undefined &&
        pathname !== '/' && pathname !== pending.intent.route) {
      pendingFocusIntentRef.current = null;
      setPendingFocusIntent(prev => prev?.token === pending.token ? null : prev);
    }
  }, [pathname]);

  // Static destinations require no canonical reads. Validate synchronously so
  // a second click or an asynchronous store refresh cannot overwrite a guard.
  const navigateFromShell = useCallback(
    (intent: GlobalNavigationIntent, invoker: HTMLElement): boolean => {
      if (isOpen || directRequestRef.current || !invoker.isConnected ||
          intent.kind !== 'workspace-route' ||
          !validateNavigationIntentTarget(intent, liveSources).valid) return false;
      // Mode-specific entry is Home-only, never a same-route draft reset or a searchable action.
      if (intent.writingMode !== undefined && pathname !== '/') return false;
      if (pathname === intent.route) return true;
      const summary = checkUnsavedGuardForRouteChange(intent.route);
      if (summary) {
        const pending = { intent, summary, origin: pathname, invoker };
        directRequestRef.current = pending;
        setDirectRequest(pending);
        return false;
      }
      setDirectFocusIntent(intent);
      router.push(intent.route);
      return true;
    },
    [checkUnsavedGuardForRouteChange, isOpen, liveSources, pathname, router, setDirectFocusIntent],
  );

  const confirmDirectNavigation = useCallback(() => {
    const pending = directRequestRef.current;
    if (!pending || pending.origin !== pathname || !pending.invoker.isConnected ||
        pending.intent.kind !== 'workspace-route' ||
        !validateNavigationIntentTarget(pending.intent, liveSources).valid) {
      cancelDirectNavigation();
      return;
    }
    directRequestRef.current = null;
    setDirectRequest(null);
    setDirectFocusIntent(pending.intent);
    router.push(pending.intent.route);
  }, [cancelDirectNavigation, liveSources, pathname, router, setDirectFocusIntent]);

  const buildFreshValidationSources = useCallback(async (): Promise<GlobalSearchInventorySources> => {
    if (sourcesOverride) return sourcesOverride;
    const fresh = await refreshCanonicalSources();
    return {
      librarySnapshot: fresh.librarySnapshot,
      libraryError: fresh.libraryError,
      phrasebankRecord: fresh.phrasebankRecord,
      phrasebankError: fresh.phrasebankError,
      activeRun: getSessionExtractionRun(),
      discoverGroups: getSessionReviewGroups(),
      discoverEpoch: currentDiscoverEpoch,
      discoverPolicyIdentity:
        discoverSession.policyIdentity || sharedSource?.policyIdentity || 'default',
      sharedSource,
      sharedTarget,
    };
  }, [
    currentDiscoverEpoch,
    discoverSession.policyIdentity,
    refreshCanonicalSources,
    sharedSource,
    sharedTarget,
    sourcesOverride,
  ]);

  const executeValidatedNavigation = useCallback(
    async (intent: GlobalNavigationIntent): Promise<boolean> => {
      const freshSources = await buildFreshValidationSources();
      const validation = validateNavigationIntentTarget(intent, freshSources);
      if (!validation.valid) {
        setUnavailableNotice(validation.reason);
        setPendingUnsavedConfirmation(null);
        return false;
      }

      focusTokenRef.current += 1;
      const nextFocus: PendingGlobalFocusIntent = {
        token: focusTokenRef.current,
        issuedAtEpoch: currentDiscoverEpoch,
        intent,
      };
      const nextStored = intent.kind === 'workspace-route' ? null : nextFocus;
      pendingFocusIntentRef.current = nextStored;
      setPendingFocusIntent(nextStored);
      closeSearch({ restoreFocus: false });

      if (intent.route !== pathname) {
        // Strictly push the allowlisted static route path — never put query/title/session IDs in the URL.
        router.push(intent.route);
      }
      return true;
    },
    [
      buildFreshValidationSources,
      closeSearch,
      currentDiscoverEpoch,
      pathname,
      router,
    ],
  );

  const selectIntent = useCallback(
    async (intent: GlobalNavigationIntent): Promise<boolean> => {
      if (directRequestRef.current || (intent.kind === 'workspace-route' && intent.writingMode !== undefined)) return false;
      setUnavailableNotice(null);

      // First revalidate target immediately against live canonical/session state
      const freshSources = await buildFreshValidationSources();
      const validation = validateNavigationIntentTarget(intent, freshSources);
      if (!validation.valid) {
        setUnavailableNotice(validation.reason);
        setPendingUnsavedConfirmation(null);
        return false;
      }

      // Guard cross-route navigation if current workspace has unsaved edits/cart/drafts
      const unsavedSummary = checkUnsavedGuardForRouteChange(intent.route);
      if (unsavedSummary) {
        setPendingUnsavedConfirmation({
          intent,
          summary: unsavedSummary,
        });
        return false;
      }

      return executeValidatedNavigation(intent);
    },
    [
      buildFreshValidationSources,
      checkUnsavedGuardForRouteChange,
      executeValidatedNavigation,
    ],
  );

  const confirmPendingUnsavedNavigation = useCallback(async (): Promise<boolean> => {
    if (!pendingUnsavedConfirmation) return false;
    const intent = pendingUnsavedConfirmation.intent;
    setPendingUnsavedConfirmation(null);
    return executeValidatedNavigation(intent);
  }, [executeValidatedNavigation, pendingUnsavedConfirmation]);

  const cancelPendingUnsavedNavigation = useCallback(() => {
    setPendingUnsavedConfirmation(null);
  }, []);

  const clearUnavailableNotice = useCallback(() => {
    setUnavailableNotice(null);
  }, []);

  const consumeFocusIntent = useCallback(
    <T extends GlobalNavigationIntent>(
      predicate: (intent: GlobalNavigationIntent) => boolean,
    ): T | null => {
      const current = pendingFocusIntentRef.current;
      if (!current || !predicate(current.intent)) {
        return null;
      }
      pendingFocusIntentRef.current = null;
      setPendingFocusIntent((prev) =>
        prev && prev.token === current.token ? null : prev,
      );
      return current.intent as T;
    },
    [],
  );

  const semanticStatus = useMemo<GlobalSearchSemanticStatus>(
    () => ({
      available: semanticAvailable,
      enabled: semanticOptIn && semanticAvailable,
      embeddingInFlight,
      reason: semanticUnavailableReason,
      activeQueryMatchedVector: Boolean(activeQueryEmbedding),
      error: semanticError,
    }),
    [
      activeQueryEmbedding,
      embeddingInFlight,
      semanticAvailable,
      semanticError,
      semanticOptIn,
      semanticUnavailableReason,
    ],
  );

  const value = useMemo<GlobalSearchContextValue>(
    () => ({
      isOpen,
      query,
      category,
      includeArchived,
      pageLimit,
      loadingSources,
      response,
      semanticStatus,
      unavailableNotice,
      pendingUnsavedConfirmation,
      pendingFocusIntent,
      openSearch,
      closeSearch,
      setQuery,
      setCategory,
      setIncludeArchived,
      setSemanticOptIn,
      showMoreResults,
      selectIntent,
      navigateFromShell,
      confirmPendingUnsavedNavigation,
      cancelPendingUnsavedNavigation,
      clearUnavailableNotice,
      consumeFocusIntent,
      registerUnsavedGuard,
    }),
    [
      cancelPendingUnsavedNavigation,
      category,
      clearUnavailableNotice,
      closeSearch,
      confirmPendingUnsavedNavigation,
      consumeFocusIntent,
      includeArchived,
      isOpen,
      loadingSources,
      navigateFromShell,
      openSearch,
      pageLimit,
      pendingFocusIntent,
      pendingUnsavedConfirmation,
      query,
      registerUnsavedGuard,
      response,
      selectIntent,
      semanticStatus,
      setCategory,
      setIncludeArchived,
      setQuery,
      setSemanticOptIn,
      showMoreResults,
      unavailableNotice,
    ],
  );

  return (
    <GlobalSearchContext.Provider value={value}>
      {children}
      <GlobalSearchDialog />
      {directRequest && directRequest.origin === pathname && (
        <DirectNavigationConfirmation
          summary={directRequest.summary}
          onStay={cancelDirectNavigation}
          onLeave={confirmDirectNavigation}
        />
      )}
    </GlobalSearchContext.Provider>
  );
}

export function useGlobalSearch(): GlobalSearchContextValue {
  const ctx = useContext(GlobalSearchContext);
  if (!ctx) {
    throw new Error('GlobalSearchProvider is missing in the component tree.');
  }
  return ctx;
}

export function useOptionalGlobalSearch(): GlobalSearchContextValue | null {
  return useContext(GlobalSearchContext);
}
