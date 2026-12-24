import React, { Profiler, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { InMemoryDerivedSemanticIndexStore } from '@/adapters/storage/derived-semantic-index';
import {
  PINNED_EMBEDDING_DIMENSION,
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
} from '@/domain/local-model-manifest';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import {
  GlobalSearchProvider,
  useGlobalSearchSelector,
  useOptionalGlobalSearchSelector,
} from '@/features/global-search/GlobalSearchProvider';
import type { GlobalSearchInventorySources } from '@/features/global-search/global-search-types';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import type {
  LocalEmbeddingBatchResult,
  LocalEmbeddingInput,
  LocalEmbeddingTaskProfile,
  LocalModelInstallState,
  LocalModelRuntimeState,
} from '@/features/local-model/local-model-types';
import { LocalModelInferenceController } from '@/features/local-model/transformers-embeddinggemma2';
import { SemanticIndexCoordinator } from '@/features/semantic-index/semantic-index-coordinator';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { SettingsInformationPanel } from '@/features/settings/SettingsInformationPanel';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { AppHeader } from '@/components/AppHeader';
import {
  conceptFixture,
  expressionFixture,
  snapshotFixture,
} from '../fixtures/canonical-v2';

declare global {
  interface Window {
    GlobalSearchIsolationHarness?: {
      mount: () => Promise<GlobalSearchIsolationController>;
    };
    globalSearchIsolation?: GlobalSearchIsolationController;
  }
}

export interface GlobalSearchIsolationController {
  emitModelDownloadProgress: (steps: number) => Promise<void>;
  runSemanticIndexBatches: () => Promise<void>;
  unmountWorkspaces: () => Promise<void>;
  getMetrics: () => {
    renderCounts: Record<string, number>;
    guardRegistrations: Record<string, number>;
    guardCleanups: Record<string, number>;
    settingsRenderCount: number;
    batchCounter: number;
    consoleErrors: string[];
    consoleWarnings: string[];
  };
  dispose: () => void;
}

const TS = '2026-12-24T10:00:00.000Z';

function buildFixtureSnapshot(conceptCount: number) {
  return snapshotFixture({
    libraryGeneration: 'isolation-gen-1',
    libraryRevision: 1,
    concepts: Array.from({ length: conceptCount }, (_, i) =>
      conceptFixture(`c-${i + 1}`, {
        createdAt: TS,
        updatedAt: TS,
      }),
    ),
    expressions: Array.from({ length: conceptCount }, (_, i) =>
      expressionFixture(`e-${i + 1}`, `c-${i + 1}`, `term-${i + 1}`, {
        createdAt: TS,
      }),
    ),
  });
}

function makeUnitVector(seed: number): number[] {
  const vec = new Array<number>(PINNED_EMBEDDING_DIMENSION).fill(0);
  vec[seed % PINNED_EMBEDDING_DIMENSION] = 1;
  return vec;
}

const SINGLE_FIELD_WORKSPACES = [
  'StagingCollectionsWorkspace',
  'EnrichmentWorkspace',
  'TurkishWorkspace',
] as const;

const MULTI_FIELD_WORKSPACES = [
  'ExtractionWorkspace',
  'PhrasebankWorkspace',
  'LibraryWorkspace',
  'WritingQaWorkspace',
] as const;

export async function mount(): Promise<GlobalSearchIsolationController> {
  const consoleErrors: string[] = [];
  const consoleWarnings: string[] = [];
  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...args: unknown[]) => {
    consoleErrors.push(args.map(String).join(' '));
    origError(...args);
  };
  console.warn = (...args: unknown[]) => {
    consoleWarnings.push(args.map(String).join(' '));
    origWarn(...args);
  };

  const renderCounts: Record<string, number> = {
    HomeAction: 0,
    WritingAction: 0,
    StagingCollectionsWorkspace: 0,
    EnrichmentWorkspace: 0,
    TurkishWorkspace: 0,
    ExtractionWorkspace: 0,
    PhrasebankWorkspace: 0,
    LibraryWorkspace: 0,
    WritingQaWorkspace: 0,
  };
  const guardRegistrations: Record<string, number> = {};
  const guardCleanups: Record<string, number> = {};
  let settingsRenderCount = 0;

  // 36 concepts -> 36+ eligible items -> 3 batches of DEFAULT_INDEX_BATCH_SIZE = 16 (16 + 16 + 4)
  const snapshot = buildFixtureSnapshot(36);
  const sources: GlobalSearchInventorySources = {
    librarySnapshot: snapshot,
    libraryError: null,
    phrasebankRecord: null,
    phrasebankError: null,
    activeRun: null,
    discoverGroups: [],
    discoverEpoch: 0,
    discoverPolicyIdentity: 'default',
    sharedSource: null,
    sharedTarget: null,
    sourceTitle: null,
  };

  const installer = new LocalModelInstallationController({ localHostBridge: null });
  const inference = new LocalModelInferenceController(installer);
  let installState: LocalModelInstallState = {
    ...installer.getInstallState(),
    status: 'files-installed',
    manifestAdmitted: true,
    installSourceKind: 'configured-local-dir',
    sourceGeneration: 1,
  };
  const runtimeState: LocalModelRuntimeState = {
    ...inference.getRuntimeState(),
    status: 'ready',
    backend: 'webgpu',
    loadedSourceKind: 'configured-local-dir',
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
  inference.handleSourceChanged = async () => runtimeState;
  inference.getRuntimeState = () => runtimeState;
  inference.subscribe = (fn) => {
    runtimeListeners.add(fn);
    return () => {
      runtimeListeners.delete(fn);
    };
  };

  let batchCounter = 0;
  const coordinator = new SemanticIndexCoordinator({
    readCanonicalLexicon: async () => snapshot,
    readCanonicalPhrasebank: async () => null,
    getRuntimeState: () => runtimeState,
    getInstallState: () => installState,
    embedTextBatch: async (
      inputs: readonly LocalEmbeddingInput[],
      taskProfile: LocalEmbeddingTaskProfile,
    ): Promise<LocalEmbeddingBatchResult> => {
      batchCounter += 1;
      await new Promise((r) => setTimeout(r, 5));
      const taskType =
        taskProfile === 'retrieval-query'
          ? 'RETRIEVAL_QUERY'
          : taskProfile === 'retrieval-document'
            ? 'RETRIEVAL_DOCUMENT'
            : taskProfile === 'sts-similarity'
              ? 'SEMANTIC_SIMILARITY'
              : 'CLUSTERING';
      return {
        vectors: inputs.map((_, idx) => makeUnitVector(batchCounter * 31 + idx)),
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
          sourceKind: 'local-directory',
          sourceGeneration: installState.sourceGeneration,
          durationMs: 2,
          tokenCounts: inputs.map(() => 12),
          totalPaddedTokensProcessed: inputs.length * 12,
        },
      };
    },
    derivedStore: new InMemoryDerivedSemanticIndexStore(),
  });

  function HomeActionProbe() {
    const navigateFromShell = useGlobalSearchSelector((s) => s.navigateFromShell);
    return (
      <button
        type="button"
        data-testid="probe-home-action"
        onClick={(e) => {
          navigateFromShell(
            { kind: 'workspace-route', route: '/library', label: 'Lexicon' },
            e.currentTarget,
          );
        }}
      >
        HomeAction
      </button>
    );
  }

  function WritingActionProbe() {
    const navigateFromShell = useGlobalSearchSelector((s) => s.navigateFromShell);
    return (
      <button
        type="button"
        data-testid="probe-writing-action"
        onClick={(e) => {
          navigateFromShell(
            {
              kind: 'workspace-route',
              route: '/writing-qa',
              label: 'Writing',
              writingMode: 'single-document',
            },
            e.currentTarget,
          );
        }}
      >
        WritingAction
      </button>
    );
  }

  function SingleFieldWorkspaceProbe({ name }: { name: string }) {
    const registerUnsavedGuard = useOptionalGlobalSearchSelector(
      (s) => s.registerUnsavedGuard,
    );
    useEffect(() => {
      if (!registerUnsavedGuard) return;
      guardRegistrations[name] = (guardRegistrations[name] ?? 0) + 1;
      const unsub = registerUnsavedGuard({
        id: `probe-${name}`,
        route: '/',
        hasUnsavedChanges: () => false,
        summary: () => name,
      });
      return () => {
        guardCleanups[name] = (guardCleanups[name] ?? 0) + 1;
        unsub();
      };
    }, [name, registerUnsavedGuard]);
    return <div data-testid={`probe-${name}`}>{name}</div>;
  }

  function MultiFieldWorkspaceProbe({ name }: { name: string }) {
    const globalSearch = useOptionalGlobalSearchSelector((s) => ({
      pendingFocusIntent: s.pendingFocusIntent,
      consumeFocusIntent: s.consumeFocusIntent,
      registerUnsavedGuard: s.registerUnsavedGuard,
    }));
    const pendingFocusIntent = globalSearch?.pendingFocusIntent ?? null;
    const consumeFocusIntent = globalSearch?.consumeFocusIntent ?? null;
    const registerUnsavedGuard = globalSearch?.registerUnsavedGuard ?? null;

    useEffect(() => {
      if (!registerUnsavedGuard) return;
      guardRegistrations[name] = (guardRegistrations[name] ?? 0) + 1;
      const unsub = registerUnsavedGuard({
        id: `probe-${name}`,
        route: '/',
        hasUnsavedChanges: () => false,
        summary: () => name,
      });
      return () => {
        guardCleanups[name] = (guardCleanups[name] ?? 0) + 1;
        unsub();
      };
    }, [name, registerUnsavedGuard]);

    useEffect(() => {
      if (!consumeFocusIntent || !pendingFocusIntent) return;
      consumeFocusIntent(() => false);
    }, [consumeFocusIntent, pendingFocusIntent]);

    return <div data-testid={`probe-${name}`}>{name}</div>;
  }

  let setMountedWorkspacesFn: React.Dispatch<React.SetStateAction<boolean>> | null =
    null;

  const MemoizedWorkspaceTree = React.memo(function MemoizedWorkspaceTree() {
    const [mounted, setMounted] = useState(true);
    setMountedWorkspacesFn = setMounted;
    if (!mounted) return null;
    return (
      <>
        <Profiler
          id="HomeAction"
          onRender={(id) => {
            renderCounts[id] = (renderCounts[id] ?? 0) + 1;
          }}
        >
          <HomeActionProbe />
        </Profiler>
        <Profiler
          id="WritingAction"
          onRender={(id) => {
            renderCounts[id] = (renderCounts[id] ?? 0) + 1;
          }}
        >
          <WritingActionProbe />
        </Profiler>
        {SINGLE_FIELD_WORKSPACES.map((name) => (
          <Profiler
            key={name}
            id={name}
            onRender={(id) => {
              renderCounts[id] = (renderCounts[id] ?? 0) + 1;
            }}
          >
            <SingleFieldWorkspaceProbe name={name} />
          </Profiler>
        ))}
        {MULTI_FIELD_WORKSPACES.map((name) => (
          <Profiler
            key={name}
            id={name}
            onRender={(id) => {
              renderCounts[id] = (renderCounts[id] ?? 0) + 1;
            }}
          >
            <MultiFieldWorkspaceProbe name={name} />
          </Profiler>
        ))}
      </>
    );
  });

  const MemoizedSettingsPanel = React.memo(function MemoizedSettingsPanel() {
    return (
      <Profiler
        id="SettingsInformationPanel"
        onRender={() => {
          settingsRenderCount += 1;
        }}
      >
        <SettingsInformationPanel section="search-preferences" />
      </Profiler>
    );
  });

  const rootEl = document.getElementById('fixture-root')!;
  const root: Root = createRoot(rootEl);

  root.render(
    <UiLocaleProvider>
      <LocalModelProvider controller={installer} inferenceController={inference}>
        <DocumentContextProvider>
          <SemanticIndexProvider coordinator={coordinator}>
            <GlobalSearchProvider sourcesOverride={sources}>
              <AppHeader />
              <MemoizedWorkspaceTree />
              <MemoizedSettingsPanel />
            </GlobalSearchProvider>
          </SemanticIndexProvider>
        </DocumentContextProvider>
      </LocalModelProvider>
    </UiLocaleProvider>,
  );

  // Wait for initial mount & effects to flush
  await new Promise((r) => setTimeout(r, 60));

  return {
    async emitModelDownloadProgress(steps: number) {
      for (let i = 1; i <= steps; i += 1) {
        installState = {
          ...installState,
          status: 'downloading',
          downloadedBytes: i * 1024,
        };
        for (const fn of installListeners) fn(installState);
        await new Promise((r) => setTimeout(r, 15));
      }
      installState = {
        ...installState,
        status: 'files-installed',
        downloadedBytes: steps * 1024,
      };
      for (const fn of installListeners) fn(installState);
      await new Promise((r) => setTimeout(r, 30));
    },
    async runSemanticIndexBatches() {
      await coordinator.buildOrUpdateDurableIndex();
      await new Promise((r) => setTimeout(r, 40));
    },
    async unmountWorkspaces() {
      setMountedWorkspacesFn?.(false);
      await new Promise((r) => setTimeout(r, 30));
    },
    getMetrics() {
      return {
        renderCounts: { ...renderCounts },
        guardRegistrations: { ...guardRegistrations },
        guardCleanups: { ...guardCleanups },
        settingsRenderCount,
        batchCounter,
        consoleErrors: [...consoleErrors],
        consoleWarnings: [...consoleWarnings],
      };
    },
    dispose() {
      root.unmount();
      coordinator.dispose();
      console.error = origError;
      console.warn = origWarn;
    },
  };
}

window.GlobalSearchIsolationHarness = { mount };
