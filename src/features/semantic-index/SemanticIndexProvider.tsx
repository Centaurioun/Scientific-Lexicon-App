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
import { getBrowserDerivedSemanticIndexStore } from '@/adapters/storage/derived-semantic-index';
import {
  getBrowserLibraryRepository,
  probeIndexedDbAccess,
} from '@/adapters/storage/dexie-library';
import type { ScopedSemanticEmbeddingIndex } from '@/application/hybrid-retrieval';
import type { ReviewGroup } from '@/application/review-groups';
import type { ValidatedEmbeddingRecord } from '@/domain/semantic-embeddings';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexCoordinator } from './semantic-index-coordinator';
import type {
  DiscoverSessionIndexContext,
  SemanticIndexState,
} from './semantic-index-types';

export interface SemanticIndexContextValue {
  readonly state: SemanticIndexState;
  readonly index: ScopedSemanticEmbeddingIndex;
  readonly indexVersion: number;
  readonly reconcileNow: () => Promise<SemanticIndexState>;
  readonly setPersistenceEnabled: (enabled: boolean) => Promise<SemanticIndexState>;
  readonly buildOrUpdateIndex: () => Promise<SemanticIndexState>;
  readonly retryFailedOrMissing: () => Promise<SemanticIndexState>;
  readonly cancelJob: () => SemanticIndexState;
  readonly clearDerivedIndex: (confirmClear: boolean) => Promise<SemanticIndexState>;
  readonly indexDiscoverGroups: (
    groups: readonly ReviewGroup[],
    context: DiscoverSessionIndexContext,
  ) => Promise<SemanticIndexState>;
  readonly buildBoundedStsVectors: (options?: {
    readonly conceptIds?: readonly string[];
    readonly maxConcepts?: number;
  }) => Promise<SemanticIndexState>;
  readonly embedFocusedQuery: (
    queryText: string,
    language?: string,
    signal?: AbortSignal,
  ) => Promise<ValidatedEmbeddingRecord>;
}

const SemanticIndexContext = createContext<SemanticIndexContextValue | null>(null);

export interface SemanticIndexProviderProps {
  readonly children: React.ReactNode;
  /** Optional injected coordinator override for unit/integration tests. */
  readonly coordinator?: SemanticIndexCoordinator;
}

export function SemanticIndexProvider({
  children,
  coordinator: coordinatorOverride,
}: SemanticIndexProviderProps) {
  const { state: installState, runtimeState, embedTextBatch } = useLocalModel();
  const { source: sharedSource, discoverSession } = useDocumentContext();

  const installStateRef = useRef(installState);
  installStateRef.current = installState;
  const runtimeStateRef = useRef(runtimeState);
  runtimeStateRef.current = runtimeState;
  const embedTextBatchRef = useRef(embedTextBatch);
  embedTextBatchRef.current = embedTextBatch;

  const coordinatorRef = useRef<SemanticIndexCoordinator | null>(
    coordinatorOverride ?? null,
  );
  if (coordinatorOverride && coordinatorRef.current !== coordinatorOverride) {
    coordinatorRef.current = coordinatorOverride;
  }

  const ensureCoordinator = useCallback((): SemanticIndexCoordinator => {
    if (coordinatorOverride) {
      coordinatorRef.current = coordinatorOverride;
      return coordinatorOverride;
    }
    if (!coordinatorRef.current) {
      const repo = getBrowserLibraryRepository();
      const derivedStore = getBrowserDerivedSemanticIndexStore();
      coordinatorRef.current = new SemanticIndexCoordinator({
        readCanonicalLexicon: () => repo.snapshot(),
        readCanonicalPhrasebank: () => repo.readPhrasebankWorkspace(),
        readCanonicalRevisions: () => repo.readCanonicalRevisions(),
        getRuntimeState: () => runtimeStateRef.current,
        getInstallState: () => installStateRef.current,
        embedTextBatch: (inputs, taskProfile, signal) =>
          embedTextBatchRef.current(inputs, taskProfile, signal),
        derivedStore,
      });
    }
    return coordinatorRef.current;
  }, [coordinatorOverride]);

  const [state, setState] = useState<SemanticIndexState>(() =>
    ensureCoordinator().getState(),
  );

  // Subscribe to coordinator state and canonical Lexicon + Phrasebank changes
  useEffect(() => {
    const coord = ensureCoordinator();
    setState(coord.getState());

    const unsubscribeCoord = coord.subscribe((next) => {
      setState(next);
    });

    if (!coordinatorOverride) {
      void coord.initialize();
    }

    let unsubLexicon: (() => void) | null = null;
    let unsubPhrasebank: (() => void) | null = null;
    if (!coordinatorOverride && probeIndexedDbAccess().available) {
      const repo = getBrowserLibraryRepository();
      unsubLexicon = repo.subscribeRevision(() => {
        void coord.handleCanonicalSourceChanged();
      });
      unsubPhrasebank = repo.subscribePhrasebankChanged(() => {
        void coord.handleCanonicalSourceChanged();
      });
    }

    return () => {
      unsubscribeCoord();
      unsubLexicon?.();
      unsubPhrasebank?.();
      if (!coordinatorOverride && coordinatorRef.current === coord) {
        coord.dispose();
        coordinatorRef.current = null;
      }
    };
  }, [coordinatorOverride, ensureCoordinator]);

  // React to runtime backend / sourceGeneration changes
  useEffect(() => {
    const coord = ensureCoordinator();
    void coord.handleRuntimeOrSourceChanged();
  }, [
    ensureCoordinator,
    runtimeState.status,
    runtimeState.backend,
    installState.sourceGeneration,
  ]);

  // React to actual Discover document/run/policy/language lifecycle
  useEffect(() => {
    const coord = ensureCoordinator();
    if (!sharedSource && !discoverSession.runId) {
      coord.syncDiscoverSessionContext(null);
      return;
    }
    coord.syncDiscoverSessionContext({
      sessionRunId: discoverSession.runId ?? sharedSource?.runId ?? null,
      sessionEpoch: Math.max(sharedSource?.epoch ?? 0, discoverSession.epoch),
      sessionDocumentId: sharedSource?.documentId ?? null,
      sessionPolicyIdentity:
        discoverSession.policyIdentity || sharedSource?.policyIdentity || null,
      language: sharedSource?.language ?? 'undetermined',
    });
  }, [
    ensureCoordinator,
    sharedSource?.documentId,
    sharedSource?.epoch,
    sharedSource?.runId,
    sharedSource?.policyIdentity,
    sharedSource?.language,
    discoverSession.runId,
    discoverSession.epoch,
    discoverSession.policyIdentity,
  ]);

  const reconcileNow = useCallback(
    () => ensureCoordinator().reconcileWithCanonical(),
    [ensureCoordinator],
  );
  const setPersistenceEnabled = useCallback(
    (enabled: boolean) => ensureCoordinator().setPersistenceEnabled(enabled),
    [ensureCoordinator],
  );
  const buildOrUpdateIndex = useCallback(
    () => ensureCoordinator().buildOrUpdateDurableIndex({ retryFailedOnly: false }),
    [ensureCoordinator],
  );
  const retryFailedOrMissing = useCallback(
    () => ensureCoordinator().buildOrUpdateDurableIndex({ retryFailedOnly: true }),
    [ensureCoordinator],
  );
  const cancelJob = useCallback(
    () => ensureCoordinator().cancelActiveJob(),
    [ensureCoordinator],
  );
  const clearDerivedIndex = useCallback(
    (confirmClear: boolean) => ensureCoordinator().clearDerivedIndex(confirmClear),
    [ensureCoordinator],
  );
  const indexDiscoverGroups = useCallback(
    (groups: readonly ReviewGroup[], context: DiscoverSessionIndexContext) =>
      ensureCoordinator().indexDiscoverSessionGroups(groups, context),
    [ensureCoordinator],
  );
  const buildBoundedStsVectors = useCallback(
    (options?: { readonly conceptIds?: readonly string[]; readonly maxConcepts?: number }) =>
      ensureCoordinator().buildBoundedStsVectorsForConcepts(options),
    [ensureCoordinator],
  );
  const embedFocusedQuery = useCallback(
    (queryText: string, language?: string, signal?: AbortSignal) =>
      ensureCoordinator().embedEphemeralQuery(queryText, language, signal),
    [ensureCoordinator],
  );

  const index = ensureCoordinator().getIndex();

  const value = useMemo<SemanticIndexContextValue>(
    () => ({
      state,
      index,
      indexVersion: state.indexVersion,
      reconcileNow,
      setPersistenceEnabled,
      buildOrUpdateIndex,
      retryFailedOrMissing,
      cancelJob,
      clearDerivedIndex,
      indexDiscoverGroups,
      buildBoundedStsVectors,
      embedFocusedQuery,
    }),
    [
      state,
      index,
      reconcileNow,
      setPersistenceEnabled,
      buildOrUpdateIndex,
      retryFailedOrMissing,
      cancelJob,
      clearDerivedIndex,
      indexDiscoverGroups,
      buildBoundedStsVectors,
      embedFocusedQuery,
    ],
  );

  return (
    <SemanticIndexContext.Provider value={value}>
      {children}
    </SemanticIndexContext.Provider>
  );
}

export function useSemanticIndex(): SemanticIndexContextValue {
  const ctx = useContext(SemanticIndexContext);
  if (!ctx) {
    throw new Error('SemanticIndexProvider is missing in the component tree.');
  }
  return ctx;
}

export function useOptionalSemanticIndex(): SemanticIndexContextValue | null {
  return useContext(SemanticIndexContext);
}
