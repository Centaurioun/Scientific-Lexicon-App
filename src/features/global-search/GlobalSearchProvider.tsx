'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  getBrowserLibraryRepository,
  probeIndexedDbAccess,
} from '@/adapters/storage/dexie-library';
import type { PhrasebankWorkspaceRecord } from '@/domain/phrasebank-persistence';
import type { LibrarySnapshot } from '@/domain/schema';
import { areEmbeddingSpacesCompatible, type ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import { collectTerminologyReadinessEvidence, deriveTerminologySearchReadiness, type TerminologySearchReadiness } from './terminology-search-readiness';
import { readinessMessage } from './terminology-search-copy';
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
  readonly readiness: TerminologySearchReadiness;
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

export interface GlobalSearchStore {
  readonly getSnapshot: () => GlobalSearchContextValue;
  readonly subscribe: (listener: () => void) => () => void;
  readonly publish: (next: GlobalSearchContextValue) => void;
}

const GlobalSearchStoreContext = createContext<GlobalSearchStore | null>(null);

const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const NOOP_SUBSCRIBE = () => () => {};

const CLOSED_GLOBAL_SEARCH_RESPONSE: GlobalSearchResponse = {
  query: '',
  isEmptyQuery: true,
  mode: 'exact-and-lexical-only',
  spaceIdentity: null,
  availability: {
    lexicon: 'empty',
    lexiconError: null,
    phrasebank: 'empty',
    phrasebankError: null,
    discover: 'empty',
    documents: 'empty',
    retainedDocumentsUnavailable: false,
    navigation: 'ready',
  },
  items: [],
  totalMatchedCount: 0,
  hasMore: false,
  categoryCounts: {
    all: 0,
    lexicon: 0,
    phrasebank: 0,
    discover: 0,
    documents: 0,
    navigation: 0,
  },
  archivedExcludedCount: 0,
  retrievalCoverage: null,
};

export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== 'object' ||
    a === null ||
    typeof b !== 'object' ||
    b === null
  ) {
    return false;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!Object.is(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i]!;
    if (
      !Object.prototype.hasOwnProperty.call(b, key) ||
      !Object.is(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      )
    ) {
      return false;
    }
  }
  return true;
}

export function createGlobalSearchStore(
  initialSnapshot: GlobalSearchContextValue,
): GlobalSearchStore {
  let snapshot = initialSnapshot;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    publish: (next: GlobalSearchContextValue) => {
      if (Object.is(snapshot, next)) return;
      snapshot = next;
      for (const listener of Array.from(listeners)) {
        listener();
      }
    },
  };
}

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
  const [acceptedSemanticIdentity, setAcceptedSemanticIdentity] = useState<string|null>(null);

  // Authoritative canonical reads (kept in RAM only while provider lives)
  const [librarySnapshot, setLibrarySnapshot] = useState<LibrarySnapshot | null>(null);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [phrasebankRecord, setPhrasebankRecord] =
    useState<PhrasebankWorkspaceRecord | null>(null);
  const [phrasebankError, setPhrasebankError] = useState<string | null>(null);
  const [loadingSources, setLoadingSources] = useState(!sourcesOverride);

  // RAM-only session Discover snapshot trigger
  const [sessionStoreVersion, setSessionStoreVersion] = useState(0);

  // Ephemeral semantic query embedding (RAM-only, cleared immediately on query change/close)
  const [ephemeralQueryVector, setEphemeralQueryVector] = useState<{
    readonly queryText: string;
    readonly record: ValidatedEmbeddingRecord;
    readonly indexVersion: number;
    readonly sourceGeneration: number;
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
  const canonicalReadIdRef = useRef(0);
  const semanticAbortRef = useRef<AbortController | null>(null);
  const unsavedGuardsRef = useRef<Map<string, UnsavedNavigationGuardRegistration>>(
    new Map(),
  );
  const routerRef = useRef(router);
  const pathnameRef = useRef(pathname);
  const isOpenRef = useRef(isOpen);
  const queryRef = useRef(query);
  const sourcesOverrideRef = useRef(sourcesOverride);
  const loadingSourcesRef = useRef(loadingSources);
  const librarySnapshotRef = useRef(librarySnapshot);
  const libraryErrorRef = useRef(libraryError);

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

    const readId = ++canonicalReadIdRef.current;
    const idbProbe = probeIndexedDbAccess();
    if (!idbProbe.available) {
      const reason =
        idbProbe.reason ?? 'Browser IndexedDB is unavailable in this environment.';
      setLibrarySnapshot(null); setLibraryError(reason);
      setPhrasebankRecord(null); setPhrasebankError(reason); setLoadingSources(false);
      return {librarySnapshot:null,libraryError:reason,phrasebankRecord:null,phrasebankError:reason};
    }

    const [lexResult, pbResult] = await Promise.allSettled([
      Promise.resolve().then(() => getBrowserLibraryRepository().snapshot()),
      Promise.resolve().then(() => getBrowserLibraryRepository().readPhrasebankWorkspace()),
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

    if (canonicalReadIdRef.current !== readId) return {librarySnapshot:null,libraryError:'Canonical read superseded.',phrasebankRecord:null,phrasebankError:'Canonical read superseded.'};
    setLibrarySnapshot(nextLib);
    setLibraryError(nextLibErr);
    setPhrasebankRecord(nextPb);
    setPhrasebankError(nextPbErr);
    setLoadingSources(false);

    return {
      librarySnapshot: nextLib,
      libraryError: nextLibErr,
      phrasebankRecord: nextPb,
      phrasebankError: nextPbErr,
    };
  }, [sourcesOverride]);

  const refreshCanonicalSourcesRef = useRef(refreshCanonicalSources);

  // Keep authoritative Lexicon freshness available even while the search dialog is closed
  // (Settings shares this readiness). Reads only; no model action or source persistence.
  useEffect(() => {
    const unsubSession = subscribeSessionRunStore(() => setSessionStoreVersion(v=>v+1));
    if (sourcesOverride) return unsubSession;
    const refresh = () => {
      setLoadingSources(true);
      void refreshCanonicalSources();
    };
    const probe = probeIndexedDbAccess();
    if (!probe.available) { refresh(); return unsubSession; }
    let unsubLib: (()=>void)|undefined;
    let unsubPb: (()=>void)|undefined;
    try {
      const repo = getBrowserLibraryRepository();
      unsubLib = repo.subscribeRevision(refresh);
      unsubPb = repo.subscribePhrasebankChanged(() => { void refreshCanonicalSources(); });
    } catch {
      // Read failures below surface as unavailable; never let a blocked browser store crash the shell.
      unsubLib?.(); unsubLib = undefined;
      unsubPb?.(); unsubPb = undefined;
    }
    refresh();
    return () => { canonicalReadIdRef.current++; unsubSession(); unsubLib?.(); unsubPb?.(); };
  }, [refreshCanonicalSources, sourcesOverride]);

  // Auto-invalidate stale ephemeral Discover/session focus intents if document/run resets
  const currentDiscoverEpoch = Math.max(
    sharedSource?.epoch ?? 0,
    discoverSession.epoch,
  );
  const currentDiscoverEpochRef = useRef(currentDiscoverEpoch);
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
      isOpenRef.current = false;
      setIsOpen(false);
      queryRef.current = '';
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

  const openSearch = useCallback((invoker?: HTMLElement | null) => {
    if (directRequestRef.current || isOpenRef.current) return;
    if (
      !sourcesOverrideRef.current &&
      !loadingSourcesRef.current &&
      (!librarySnapshotRef.current || libraryErrorRef.current)
    ) {
      setLoadingSources(true);
      void refreshCanonicalSourcesRef.current();
    }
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
    isOpenRef.current = true;
    setIsOpen(true);
  }, []);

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

  // One session preference and one Lexicon-specific readiness contract.
  const currentIndexVersion = semanticIndex?.indexVersion ?? 0;
  const currentSourceGeneration = localModelState.sourceGeneration;
  const trimmedQuery = query.trim();
  const readinessEvidence = useMemo(()=>collectTerminologyReadinessEvidence({
    install:localModelState,runtime:runtimeState,
    snapshot:sourcesOverride ? sourcesOverride.librarySnapshot : librarySnapshot,
    libraryLoading:loadingSources,
    libraryError:sourcesOverride ? sourcesOverride.libraryError??null : libraryError,
    indexState:semanticIndex?.state??null,index:semanticIndex?.index??null,
  }),[localModelState,runtimeState,sourcesOverride,librarySnapshot,loadingSources,libraryError,semanticIndex]);
  const readiness = useMemo(()=>deriveTerminologySearchReadiness(readinessEvidence.evidence),[readinessEvidence]);
  const semanticAvailable = readiness.available;
  const compatibleDocumentScope = semanticAvailable ? readinessEvidence.scope : null;
  const semanticUnavailableReason = semanticAvailable ? null : readinessMessage('en',readiness.reason);
  const optInIdentity = readinessEvidence.optInIdentity;
  // Check authorization in the render itself, before a passive effect can run.
  const semanticOptIn = semanticAvailable && optInIdentity!==null && acceptedSemanticIdentity===optInIdentity;
  const previousIdentity = useRef(optInIdentity);
  const semanticAvailableRef = useRef(semanticAvailable);
  const optInIdentityRef = useRef(optInIdentity);
  const acceptedSemanticIdentityRef = useRef(acceptedSemanticIdentity);

  const setSemanticOptIn = useCallback((next:boolean)=>{
    const nextIdentity = next && semanticAvailableRef.current ? optInIdentityRef.current : null;
    if (acceptedSemanticIdentityRef.current === nextIdentity) return;
    acceptedSemanticIdentityRef.current = nextIdentity;
    cancelInFlightSemanticQuery();
    setEphemeralQueryVector(null);
    setSemanticError(null);
    setAcceptedSemanticIdentity(nextIdentity);
  },[cancelInFlightSemanticQuery]);

  useEffect(()=>{
    const changed = previousIdentity.current !== optInIdentity;
    previousIdentity.current = optInIdentity;
    if(!semanticAvailable||changed){
      acceptedSemanticIdentityRef.current = null;
      cancelInFlightSemanticQuery();
      setEphemeralQueryVector(null);
      setAcceptedSemanticIdentity(null);
      setSemanticError(null);
    }
  },[cancelInFlightSemanticQuery,semanticAvailable,optInIdentity]);

  const embedFocusedQuery = semanticIndex?.embedFocusedQuery;
  useEffect(()=>{
    if(!isOpen||!semanticOptIn||!semanticAvailable||!compatibleDocumentScope||!embedFocusedQuery||!trimmedQuery){
      cancelInFlightSemanticQuery();
      setEphemeralQueryVector(null);
      setSemanticError(null);
      return;
    }
    const reqId=++semanticReqIdRef.current;
    const openToken=openTokenRef.current;
    const capturedQuery=trimmedQuery, capturedVersion=currentIndexVersion, capturedGeneration=currentSourceGeneration;
    const expectedSpace=compatibleDocumentScope.space;
    const controller=new AbortController();
    semanticAbortRef.current=controller;
    setEphemeralQueryVector(null);
    setEmbeddingInFlight(true);
    setSemanticError(null);
    const timer=setTimeout(()=>{
      if(controller.signal.aborted||semanticReqIdRef.current!==reqId) return;
      void embedFocusedQuery(capturedQuery,'undetermined',controller.signal).then(record=>{
        if(controller.signal.aborted||semanticReqIdRef.current!==reqId||openTokenRef.current!==openToken) return;
        if(record.kind!=='ephemeral-query'||record.surface!==capturedQuery||record.scope.taskProfile!=='retrieval-query'||record.scope.taskType!=='RETRIEVAL_QUERY'||
          record.freshness.sourceGeneration!==capturedGeneration||!areEmbeddingSpacesCompatible(record.scope.space,expectedSpace)){
          setSemanticError('Local query vector incompatible.');setEmbeddingInFlight(false);return;
        }
        setEphemeralQueryVector({queryText:capturedQuery,record,indexVersion:capturedVersion,sourceGeneration:capturedGeneration});
        setEmbeddingInFlight(false);
      }).catch(()=>{
        if(controller.signal.aborted||semanticReqIdRef.current!==reqId)return;
        setEphemeralQueryVector(null);setEmbeddingInFlight(false);
        setSemanticError('Local semantic query failed.');
      });
    },SEMANTIC_QUERY_DEBOUNCE_MS);
    return ()=>{clearTimeout(timer);controller.abort();if(semanticAbortRef.current===controller)semanticAbortRef.current=null;};
  },[cancelInFlightSemanticQuery,compatibleDocumentScope,currentIndexVersion,currentSourceGeneration,embedFocusedQuery,isOpen,semanticAvailable,semanticOptIn,query,trimmedQuery]);

  // Assemble live inventory sources
  const liveSources: GlobalSearchInventorySources = useMemo(() => {
    if (sourcesOverride) return sourcesOverride;
    // Reference sessionStoreVersion so memo updates when RAM run/groups change
    void sessionStoreVersion;
    return {
      librarySnapshot: loadingSources ? null : librarySnapshot,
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
    loadingSources,
    phrasebankError,
    phrasebankRecord,
    sessionStoreVersion,
    sharedSource,
    sharedTarget,
    sourcesOverride,
  ]);

  const liveSourcesRef = useRef(liveSources);

  const activeQueryEmbedding = useMemo(() => {
    if (!semanticAvailable || !semanticOptIn || !compatibleDocumentScope || !ephemeralQueryVector ||
        ephemeralQueryVector.queryText !== trimmedQuery || ephemeralQueryVector.indexVersion!==currentIndexVersion ||
        ephemeralQueryVector.sourceGeneration!==currentSourceGeneration ||
        !areEmbeddingSpacesCompatible(ephemeralQueryVector.record.scope.space,compatibleDocumentScope.space)) return undefined;
    return ephemeralQueryVector.record;
  }, [compatibleDocumentScope,currentIndexVersion,currentSourceGeneration,ephemeralQueryVector,semanticAvailable,semanticOptIn,trimmedQuery]);

  const response = useMemo<GlobalSearchResponse>(() => {
    if (!isOpen) {
      return CLOSED_GLOBAL_SEARCH_RESPONSE;
    }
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
    isOpen,
    liveSources,
    pageLimit,
    query,
    semanticIndex?.index,
    semanticOptIn,
  ]);

  const setQuery = useCallback((next: string) => {
    const sanitized = sanitizeGlobalSearchQuery(next);
    if (sanitized === queryRef.current) return;
    queryRef.current = sanitized;
    cancelInFlightSemanticQuery();
    setEphemeralQueryVector(null); setSemanticError(null);
    setQueryState(sanitized);
    setPageLimit(DEFAULT_GLOBAL_SEARCH_PAGE_SIZE);
    setUnavailableNotice(null);
    setPendingUnsavedConfirmation(null);
  }, [cancelInFlightSemanticQuery]);

  const setCategory = useCallback((next: GlobalSearchCategory) => {
    setCategoryState(next === 'lexicon' ? 'lexicon' : 'all');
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
      const currentPathname = pathnameRef.current;
      if (targetRoute === currentPathname) return null;
      const summaries: string[] = [];
      for (const guard of unsavedGuardsRef.current.values()) {
        if (guard.route === currentPathname && guard.hasUnsavedChanges()) {
          summaries.push(guard.summary());
        }
      }
      if (summaries.length === 0) return null;
      return summaries.join(' ');
    },
    [],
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
      issuedAtEpoch: currentDiscoverEpochRef.current,
      intent,
    };
    pendingFocusIntentRef.current = next;
    setPendingFocusIntent(next);
  }, []);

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
      const currentPathname = pathnameRef.current;
      if (isOpenRef.current || directRequestRef.current || !invoker.isConnected ||
          intent.kind !== 'workspace-route' ||
          !validateNavigationIntentTarget(intent, liveSourcesRef.current).valid) return false;
      // Mode-specific entry is Home-only, never a same-route draft reset or a searchable action.
      if (intent.writingMode !== undefined && currentPathname !== '/') return false;
      if (currentPathname === intent.route) return true;
      const summary = checkUnsavedGuardForRouteChange(intent.route);
      if (summary) {
        const pending = { intent, summary, origin: currentPathname, invoker };
        directRequestRef.current = pending;
        setDirectRequest(pending);
        return false;
      }
      setDirectFocusIntent(intent);
      routerRef.current.push(intent.route);
      return true;
    },
    [checkUnsavedGuardForRouteChange, setDirectFocusIntent],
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
      readiness,
      enabled: semanticOptIn && semanticAvailable,
      embeddingInFlight,
      reason: semanticUnavailableReason,
      activeQueryMatchedVector: Boolean(activeQueryEmbedding),
      error: semanticError,
    }),
    [
      activeQueryEmbedding,
      embeddingInFlight,
      readiness,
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

  const storeRef = useRef<GlobalSearchStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createGlobalSearchStore(value);
  }

  useIsomorphicLayoutEffect(() => {
    routerRef.current = router;
    pathnameRef.current = pathname;
    isOpenRef.current = isOpen;
    queryRef.current = query;
    sourcesOverrideRef.current = sourcesOverride;
    loadingSourcesRef.current = loadingSources;
    librarySnapshotRef.current = librarySnapshot;
    libraryErrorRef.current = libraryError;
    refreshCanonicalSourcesRef.current = refreshCanonicalSources;
    currentDiscoverEpochRef.current = currentDiscoverEpoch;
    semanticAvailableRef.current = semanticAvailable;
    optInIdentityRef.current = optInIdentity;
    acceptedSemanticIdentityRef.current = acceptedSemanticIdentity;
    liveSourcesRef.current = liveSources;
    storeRef.current?.publish(value);
  }, [
    acceptedSemanticIdentity,
    currentDiscoverEpoch,
    isOpen,
    libraryError,
    librarySnapshot,
    liveSources,
    loadingSources,
    optInIdentity,
    pathname,
    query,
    refreshCanonicalSources,
    router,
    semanticAvailable,
    sourcesOverride,
    value,
  ]);

  return (
    <GlobalSearchStoreContext.Provider value={storeRef.current}>
      {children}
      <GlobalSearchDialog />
      {directRequest && directRequest.origin === pathname && (
        <DirectNavigationConfirmation
          summary={directRequest.summary}
          onStay={cancelDirectNavigation}
          onLeave={confirmDirectNavigation}
        />
      )}
    </GlobalSearchStoreContext.Provider>
  );
}

function useStoreSelector<T>(
  store: GlobalSearchStore | null,
  selector: (state: GlobalSearchContextValue) => T,
  equalityFn: (a: T, b: T) => boolean,
): T | null {
  const instRef = useRef<{
    hasValue: boolean;
    store: GlobalSearchStore | null;
    value: T | null;
  }>({
    hasValue: false,
    store: null,
    value: null,
  });

  const [getSelection, getServerSelection] = useMemo(() => {
    let hasMemo = false;
    let memoizedSnapshot: GlobalSearchContextValue | null = null;
    let memoizedSelection: T | null = null;

    const memoizedSelector = (nextSnapshot: GlobalSearchContextValue): T => {
      if (!hasMemo) {
        hasMemo = true;
        memoizedSnapshot = nextSnapshot;
        const nextSelection = selector(nextSnapshot);
        if (instRef.current.hasValue && instRef.current.store === store) {
          const currentSelection = instRef.current.value as T;
          if (equalityFn(currentSelection, nextSelection)) {
            memoizedSelection = currentSelection;
            return currentSelection;
          }
        }
        memoizedSelection = nextSelection;
        return nextSelection;
      }

      if (Object.is(memoizedSnapshot, nextSnapshot)) {
        return memoizedSelection as T;
      }

      const nextSelection = selector(nextSnapshot);
      if (equalityFn(memoizedSelection as T, nextSelection)) {
        memoizedSnapshot = nextSnapshot;
        return memoizedSelection as T;
      }

      memoizedSnapshot = nextSnapshot;
      memoizedSelection = nextSelection;
      return nextSelection;
    };

    const getSnapshot = (): T | null => {
      if (!store) return null;
      return memoizedSelector(store.getSnapshot());
    };

    return [getSnapshot, getSnapshot] as const;
  }, [store, selector, equalityFn]);

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!store) return NOOP_SUBSCRIBE();
      return store.subscribe(listener);
    },
    [store],
  );

  const value = useSyncExternalStore(
    subscribe,
    getSelection,
    getServerSelection,
  );

  useIsomorphicLayoutEffect(() => {
    instRef.current.hasValue = true;
    instRef.current.store = store;
    instRef.current.value = value;
  }, [store, value]);

  return value;
}

export function useGlobalSearchSelector<T>(
  selector: (state: GlobalSearchContextValue) => T,
  equalityFn: (a: T, b: T) => boolean = shallowEqual,
): T {
  const store = useContext(GlobalSearchStoreContext);
  if (!store) {
    throw new Error('GlobalSearchProvider is missing in the component tree.');
  }
  return useStoreSelector(store, selector, equalityFn) as T;
}

export function useOptionalGlobalSearchSelector<T>(
  selector: (state: GlobalSearchContextValue) => T,
  equalityFn: (a: T, b: T) => boolean = shallowEqual,
): T | null {
  const store = useContext(GlobalSearchStoreContext);
  return useStoreSelector(store, selector, equalityFn);
}

const identitySelector = (state: GlobalSearchContextValue) => state;

export function useGlobalSearch(): GlobalSearchContextValue {
  return useGlobalSearchSelector(identitySelector, Object.is);
}

export function useOptionalGlobalSearch(): GlobalSearchContextValue | null {
  return useOptionalGlobalSearchSelector(identitySelector, Object.is);
}
