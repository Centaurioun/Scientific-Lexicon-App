// Browser-only React Profiler & behavioral qualification harness verifying
// GlobalSearchProvider context split, StrictMode/concurrent ref safety,
// closed-search gating & Settings readiness, unsaved guards, rapid open/close, and focus intent.
import React, { Profiler, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { usePathname, useRouter } from 'next/navigation';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import {
  GlobalSearchProvider,
  useGlobalSearch,
  useGlobalSearchActions,
  useGlobalSearchFocusIntent,
  useGlobalSearchOpen,
  useOptionalGlobalSearchActions,
} from '@/features/global-search/GlobalSearchProvider';
import type {
  AllowedWorkspaceRoute,
  GlobalNavigationIntent,
  GlobalSearchInventorySources,
} from '@/features/global-search/global-search-types';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelInferenceController } from '@/features/local-model/transformers-embeddinggemma2';
import type {
  LocalEmbeddingBatchResult,
  LocalEmbeddingInput,
  LocalEmbeddingTaskProfile,
  LocalModelInstallState,
  LocalModelRuntimeState,
} from '@/features/local-model/local-model-types';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { SemanticIndexCoordinator } from '@/features/semantic-index/semantic-index-coordinator';
import { SettingsInformationPanel } from '@/features/settings/SettingsInformationPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { InMemoryDerivedSemanticIndexStore } from '@/adapters/storage/derived-semantic-index';
import {
  PINNED_EMBEDDING_DIMENSION,
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
} from '@/domain/local-model-manifest';
import type { LibrarySnapshot } from '@/domain/schema';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';

function makeSnapshot(count: number): LibrarySnapshot {
  const concepts = Array.from({ length: count }, (_, i) =>
    conceptFixture(`perf-c-${i}`, {
      labels: [{ text: i === 0 ? 'p53' : `term-${i}`, language: { kind: 'shared' } }],
    }),
  );
  const expressions = Array.from({ length: count }, (_, i) =>
    expressionFixture(`perf-e-${i}`, `perf-c-${i}`, i === 0 ? 'p53' : `term-${i}`, {
      language: { kind: 'shared' },
    }),
  );
  return snapshotFixture({
    libraryRevision: 1,
    concepts,
    expressions,
  });
}

function makeUnitVector(): number[] {
  const vec = new Array<number>(PINNED_EMBEDDING_DIMENSION).fill(0);
  vec[0] = 1;
  return vec;
}

export interface ProfilerHarnessApi {
  readonly getMetrics: () => {
    readonly renderCounts: Record<string, number>;
    readonly guardRegistrations: Record<string, number>;
    readonly guardCleanups: Record<string, number>;
    readonly actionsIdentityChanges: number;
    readonly executeSearchCallCount: number;
    readonly settingsReadinessReason: string;
    readonly closedLexiconAvailability: string;
    readonly pathname: string;
    readonly isOpen: boolean;
    readonly consumedWritingModes: readonly string[];
    readonly secondConsumeReturnedNull: boolean;
  };
  readonly resetAfterMount: () => void;
  readonly emitDownloadChunks: (count: number) => void;
  readonly runSemanticIndexingBatch: () => Promise<void>;
  readonly unmountWorkspaces: () => void;
  readonly openSearch: (invokerTestId?: string) => void;
  readonly closeSearch: (restoreFocus?: boolean) => void;
  readonly setQuery: (q: string) => void;
  readonly setRoute: (route: AllowedWorkspaceRoute) => void;
  readonly setLibraryDirty: (dirty: boolean) => void;
  readonly navigateFromShell: (
    intent: GlobalNavigationIntent,
    invokerTestId: string,
  ) => boolean;
  readonly rapidOpenAndNavigateSameTick: (invokerTestId: string) => {
    readonly blockedWhileOpening: boolean;
  };
  readonly rapidOpenCloseOpenCycle: (invokerTestId: string) => void;
}

declare global {
  interface Window {
    GlobalSearchProfilerHarness?: {
      mount: () => Promise<ProfilerHarnessApi>;
    };
    profilerHarness?: ProfilerHarnessApi;
    __executeGlobalSearchSpyCount?: number;
  }
}

export async function mount(): Promise<ProfilerHarnessApi> {
  const renderCounts: Record<string, number> = {};
  const guardRegistrations: Record<string, number> = {};
  const guardCleanups: Record<string, number> = {};
  const consumedWritingModes: string[] = [];
  let secondConsumeReturnedNull = true;
  let actionsIdentityChanges = 0;
  let lastActionsRef: unknown = null;
  let libraryDirty = false;
  let currentPathname = '/settings';
  let routerRef: ReturnType<typeof useRouter> | null = null;

  const recordRender = (id: string) => {
    renderCounts[id] = (renderCounts[id] ?? 0) + 1;
  };

  function GuardedWorkspaceProbe({
    name,
    route,
    usesFocusIntent,
  }: {
    readonly name: string;
    readonly route: AllowedWorkspaceRoute;
    readonly usesFocusIntent: boolean;
  }) {
    const actions = useOptionalGlobalSearchActions();
    const pendingFocusIntent = usesFocusIntent ? useGlobalSearchFocusIntent() : null;
    const registerUnsavedGuard = actions?.registerUnsavedGuard;
    const consumeFocusIntent = actions?.consumeFocusIntent;

    if (lastActionsRef !== null && actions !== lastActionsRef) {
      actionsIdentityChanges += 1;
    }
    lastActionsRef = actions;

    useEffect(() => {
      if (!registerUnsavedGuard) return;
      guardRegistrations[name] = (guardRegistrations[name] ?? 0) + 1;
      const unregister = registerUnsavedGuard({
        id: `probe-${name}`,
        route,
        hasUnsavedChanges: () => (name === 'LibraryWorkspace' ? libraryDirty : false),
        summary: () => `${name} has unsaved edits.`,
      });
      return () => {
        guardCleanups[name] = (guardCleanups[name] ?? 0) + 1;
        unregister();
      };
    }, [name, registerUnsavedGuard, route]);

    const pendingToken = pendingFocusIntent?.token ?? null;
    useEffect(() => {
      if (!consumeFocusIntent || pendingToken === null) return;
      if (name === 'WritingQaWorkspace') {
        const consumed = consumeFocusIntent(
          (intent): intent is Extract<GlobalNavigationIntent, { kind: 'workspace-route' }> =>
            intent.kind === 'workspace-route' &&
            intent.route === '/writing-qa' &&
            intent.writingMode !== undefined,
        );
        if (consumed?.writingMode) {
          consumedWritingModes.push(consumed.writingMode);
          const second = consumeFocusIntent(() => true);
          if (second !== null) {
            secondConsumeReturnedNull = false;
          }
        }
        return;
      }
      consumeFocusIntent(() => false);
    }, [consumeFocusIntent, name, pendingToken]);

    return React.createElement('div', { 'data-testid': `probe-${name}` }, name);
  }

  function ActionButtonProbe({ name }: { readonly name: string }) {
    const actions = useGlobalSearchActions();
    return React.createElement(
      'button',
      {
        type: 'button',
        'data-testid': `probe-${name}`,
        onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
          actions.navigateFromShell(
            { kind: 'workspace-route', route: '/library', label: name },
            event.currentTarget,
          );
        },
      },
      name,
    );
  }

  let latestSearchControls: ReturnType<typeof useGlobalSearch> | null = null;
  function SearchControllerBridge() {
    const ctx = useGlobalSearch();
    latestSearchControls = ctx;
    currentPathname = usePathname();
    routerRef = useRouter();
    const isOpen = useGlobalSearchOpen();
    return React.createElement(
      'div',
      null,
      React.createElement('div', { 'data-testid': 'search-open-flag' }, String(isOpen)),
      React.createElement(
        'button',
        { type: 'button', 'data-testid': 'harness-invoker-btn' },
        'Search trigger',
      ),
    );
  }

  const snapshot = makeSnapshot(20);
  const sourcesOverride: GlobalSearchInventorySources = {
    librarySnapshot: snapshot,
    libraryError: null,
    phrasebankRecord: null,
    phrasebankError: null,
    activeRun: null,
    discoverGroups: [],
    discoverEpoch: 1,
    sharedSource: null,
    sharedTarget: null,
  };

  const installer = new LocalModelInstallationController({ localHostBridge: null });
  const inference = new LocalModelInferenceController(installer);
  let installState: LocalModelInstallState = {
    ...installer.getInstallState(),
    status: 'files-installed',
    manifestAdmitted: true,
    installSourceKind: 'browser-cache',
    sourceGeneration: 1,
  };
  let runtimeState: LocalModelRuntimeState = {
    ...inference.getRuntimeState(),
    status: 'ready',
    backend: 'webgpu',
    loadedSourceKind: 'browser-cache',
    loadedSourceGeneration: 1,
  };
  const installListeners = new Set<(state: LocalModelInstallState) => void>();
  const runtimeListeners = new Set<(state: LocalModelRuntimeState) => void>();
  installer.getInstallState = () => installState;
  installer.subscribe = (fn) => {
    installListeners.add(fn);
    return () => {
      installListeners.delete(fn);
    };
  };
  installer.initializeCheck = async () => installState;
  inference.getRuntimeState = () => runtimeState;
  inference.subscribe = (fn) => {
    runtimeListeners.add(fn);
    return () => {
      runtimeListeners.delete(fn);
    };
  };
  inference.handleSourceChanged = async () => runtimeState;

  const store = new InMemoryDerivedSemanticIndexStore();
  const coordinator = new SemanticIndexCoordinator({
    readCanonicalLexicon: async () => snapshot,
    readCanonicalPhrasebank: async () => null,
    getRuntimeState: () => runtimeState,
    getInstallState: () => installState,
    derivedStore: store,
    batchSize: 16,
    yieldBetweenBatches: async () => undefined,
    createBroadcastChannel: () => null,
    embedTextBatch: async (
      inputs: readonly LocalEmbeddingInput[],
      taskProfile: LocalEmbeddingTaskProfile,
    ): Promise<LocalEmbeddingBatchResult> => {
      const taskType =
        taskProfile === 'retrieval-query'
          ? 'RETRIEVAL_QUERY'
          : taskProfile === 'retrieval-document'
            ? 'RETRIEVAL_DOCUMENT'
            : taskProfile === 'sts-similarity'
              ? 'SEMANTIC_SIMILARITY'
              : 'CLUSTERING';
      return {
        vectors: inputs.map(() => makeUnitVector()),
        metadata: {
          modelId: PINNED_EMBEDDING_MODEL_ID,
          repoId: PINNED_EMBEDDING_REPO_ID,
          revision: PINNED_EMBEDDING_REVISION,
          quantization: 'q4',
          modality: 'text-only',
          backend: 'webgpu',
          taskProfile,
          taskType,
          taskProfileVersion: 'embeddinggemma2-prompts-v1',
          dimension: PINNED_EMBEDDING_DIMENSION,
          normalization: 'l2-unit-v1',
          executionIsolation: 'main-thread-bounded-async',
          sourceKind: 'browser-cache',
          sourceGeneration: 1,
          durationMs: 1,
          tokenCounts: inputs.map(() => 8),
          totalPaddedTokensProcessed: inputs.length * 8,
        },
      };
    },
  });

  await coordinator.initialize();
  await coordinator.setPersistenceEnabled(true);

  const workspaces: Array<{
    name: string;
    route: AllowedWorkspaceRoute;
    usesFocusIntent: boolean;
  }> = [
    { name: 'LibraryWorkspace', route: '/library', usesFocusIntent: true },
    { name: 'StagingCollectionsWorkspace', route: '/exchange', usesFocusIntent: false },
    { name: 'ExtractionWorkspace', route: '/extraction', usesFocusIntent: true },
    { name: 'PhrasebankWorkspace', route: '/phrasebank', usesFocusIntent: true },
    { name: 'WritingQaWorkspace', route: '/writing-qa', usesFocusIntent: true },
    { name: 'EnrichmentWorkspace', route: '/enrichment', usesFocusIntent: false },
    { name: 'TurkishWorkspace', route: '/turkish', usesFocusIntent: false },
  ];

  let setShowWorkspaces!: React.Dispatch<React.SetStateAction<boolean>>;

  function WorkspaceTree() {
    const [show, setShow] = useState(true);
    setShowWorkspaces = setShow;
    if (!show) return null;
    return React.createElement(
      React.Fragment,
      null,
      ...workspaces.map((ws) =>
        React.createElement(
          Profiler,
          { key: ws.name, id: ws.name, onRender: () => recordRender(ws.name) },
          React.createElement(GuardedWorkspaceProbe, ws),
        ),
      ),
      React.createElement(
        Profiler,
        { id: 'HomeAction', onRender: () => recordRender('HomeAction') },
        React.createElement(ActionButtonProbe, { name: 'HomeAction' }),
      ),
      React.createElement(
        Profiler,
        { id: 'WritingAction', onRender: () => recordRender('WritingAction') },
        React.createElement(ActionButtonProbe, { name: 'WritingAction' }),
      ),
    );
  }

  const rootEl = document.getElementById('fixture-root')!;
  const root = createRoot(rootEl);
  root.render(
    <StrictMode>
      <UiLocaleProvider>
        <LocalModelProvider controller={installer} inferenceController={inference}>
          <DocumentContextProvider>
            <SemanticIndexProvider coordinator={coordinator}>
              <GlobalSearchProvider initialOpen={false} sourcesOverride={sourcesOverride}>
                <WorkspaceTree />
                <SearchControllerBridge />
                <SettingsInformationPanel section="search-preferences" />
              </GlobalSearchProvider>
            </SemanticIndexProvider>
          </DocumentContextProvider>
        </LocalModelProvider>
      </UiLocaleProvider>
    </StrictMode>,
  );

  // Wait for initial mount & StrictMode double-effect commit
  await new Promise((resolve) => setTimeout(resolve, 60));

  const getInvoker = (testId?: string): HTMLElement | null =>
    testId ? (document.querySelector(`[data-testid="${testId}"]`) as HTMLElement | null) : null;

  return {
    getMetrics: () => ({
      renderCounts: { ...renderCounts },
      guardRegistrations: { ...guardRegistrations },
      guardCleanups: { ...guardCleanups },
      actionsIdentityChanges,
      executeSearchCallCount: window.__executeGlobalSearchSpyCount ?? 0,
      settingsReadinessReason:
        document
          .querySelector('[data-testid="settings-search-readiness"]')
          ?.getAttribute('data-readiness') ?? '',
      closedLexiconAvailability: latestSearchControls?.response.availability.lexicon ?? '',
      pathname: currentPathname,
      isOpen: latestSearchControls?.isOpen ?? false,
      consumedWritingModes: [...consumedWritingModes],
      secondConsumeReturnedNull,
    }),
    resetAfterMount: () => {
      for (const key of Object.keys(renderCounts)) {
        renderCounts[key] = 0;
      }
      actionsIdentityChanges = 0;
    },
    emitDownloadChunks: (count: number) => {
      for (let i = 1; i <= count; i++) {
        installState = {
          ...installState,
          status: 'downloading',
          downloadedBytes: i * 1024,
        };
        for (const listener of installListeners) {
          listener(installState);
        }
      }
      installState = {
        ...installState,
        status: 'files-installed',
        downloadedBytes: installState.totalBytesRequired,
        verifiedBytes: installState.totalBytesRequired,
      };
      for (const listener of installListeners) {
        listener(installState);
      }
    },
    runSemanticIndexingBatch: async () => {
      await coordinator.buildOrUpdateDurableIndex();
    },
    unmountWorkspaces: () => {
      setShowWorkspaces(false);
    },
    openSearch: (invokerTestId?: string) => {
      latestSearchControls?.openSearch(getInvoker(invokerTestId));
    },
    closeSearch: (restoreFocus = false) => {
      latestSearchControls?.closeSearch({ restoreFocus });
    },
    setQuery: (q: string) => {
      latestSearchControls?.setQuery(q);
    },
    setRoute: (route: AllowedWorkspaceRoute) => {
      routerRef?.push(route);
    },
    setLibraryDirty: (dirty: boolean) => {
      libraryDirty = dirty;
    },
    navigateFromShell: (intent: GlobalNavigationIntent, invokerTestId: string) => {
      const invoker = getInvoker(invokerTestId);
      if (!invoker || !latestSearchControls) return false;
      return latestSearchControls.navigateFromShell(intent, invoker);
    },
    rapidOpenAndNavigateSameTick: (invokerTestId: string) => {
      const invoker = getInvoker(invokerTestId);
      if (!invoker || !latestSearchControls) {
        return { blockedWhileOpening: false };
      }
      // Double open + immediate navigation in the same tick before React commits.
      latestSearchControls.openSearch(invoker);
      latestSearchControls.openSearch(invoker);
      const navResult = latestSearchControls.navigateFromShell(
        { kind: 'workspace-route', route: '/library', label: 'Library' },
        invoker,
      );
      return { blockedWhileOpening: navResult === false };
    },
    rapidOpenCloseOpenCycle: (invokerTestId: string) => {
      const invoker = getInvoker(invokerTestId);
      if (!invoker || !latestSearchControls) return;
      latestSearchControls.openSearch(invoker);
      latestSearchControls.closeSearch({ restoreFocus: false });
      latestSearchControls.openSearch(invoker);
    },
  };
}
