import React, {
  Profiler,
  startTransition,
  useEffect,
  useState,
} from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { useRouter } from 'next/navigation';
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
  shallowEqual,
  useGlobalSearchSelector,
  useOptionalGlobalSearchSelector,
  type GlobalSearchContextValue,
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
import { SettingsWorkspace } from '@/features/settings/SettingsWorkspace';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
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
  runRapidSameTickQueryTests: () => Promise<{
    afterRevertToEmpty: string;
    afterRevertToAlpha: string;
    afterCloseReopenSetAlpha: { isOpen: boolean; query: string };
  }>;
  runRapidSameTickConsentTests: () => Promise<{
    afterGrantThenRevoke: boolean;
    afterGrantRevokeGrant: boolean;
    settingsWorkspaceRenderDelta: number;
    settingsPanelRenderDelta: number;
  }>;
  runEqualityFnSwitchTest: () => Promise<{
    valueWhileLoose: string;
    valueAfterStrictSwitch: string;
    rendersWhileLoose: number;
    rendersAfterStrictSwitch: number;
  }>;
  runConcurrentTransitionTest: () => Promise<{
    isOpen: boolean;
    query: string;
    transitionCount: number;
  }>;
  runStaleNavigationAndConsentRefsTest: () => Promise<{
    sameNavigateRef: boolean;
    sameConsentRef: boolean;
    homeToLibraryAccepted: boolean;
    writingModeRejectedOnLibrary: boolean;
    sameRouteLibraryAccepted: boolean;
    guardedLibraryToSettingsBlocked: boolean;
    directConfirmVisible: boolean;
    consentBlockedWhenUnavailable: boolean;
    consentEnabledWhenAvailable: boolean;
  }>;
  runHydrationParityTest: () => Promise<{
    ssrHtmlValid: boolean;
    hydratedOpenAfterAction: string | null;
    hydratedQueryAfterAction: string | null;
    hydrationErrors: string[];
    hydrationWarnings: string[];
  }>;
  unmountWorkspaces: () => Promise<void>;
  getMetrics: () => {
    renderCounts: Record<string, number>;
    guardRegistrations: Record<string, number>;
    guardCleanups: Record<string, number>;
    settingsRenderCount: number;
    settingsWorkspaceRenderCount: number;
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
  let settingsWorkspaceRenderCount = 0;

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
  let runtimeState: LocalModelRuntimeState = {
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

  const MemoizedSettingsWorkspace = React.memo(
    function MemoizedSettingsWorkspace() {
      return (
        <Profiler
          id="SettingsWorkspace"
          onRender={() => {
            settingsWorkspaceRenderCount += 1;
          }}
        >
          <SettingsWorkspace />
        </Profiler>
      );
    },
  );

  let latestSnapshot: GlobalSearchContextValue | null = null;
  let initialNavigateFromShell: GlobalSearchContextValue['navigateFromShell'] | null =
    null;
  let initialSetSemanticOptIn: GlobalSearchContextValue['setSemanticOptIn'] | null =
    null;
  let navRouter: ReturnType<typeof useRouter> | null = null;

  const ControlBridge = React.memo(function ControlBridge() {
    const router = useRouter();
    navRouter = router;
    const snap = useGlobalSearchSelector((s) => s, Object.is);
    latestSnapshot = snap;
    if (initialNavigateFromShell === null) {
      initialNavigateFromShell = snap.navigateFromShell;
    }
    if (initialSetSemanticOptIn === null) {
      initialSetSemanticOptIn = snap.setSemanticOptIn;
    }
    return null;
  });

  let setEqualityProbeState: React.Dispatch<
    React.SetStateAction<{ mounted: boolean; strict: boolean }>
  > | null = null;
  let equalityProbeValue = '';
  let equalityProbeRenders = 0;

  const alwaysEqual = () => true;

  function EqualitySwitchInner({ strict }: { strict: boolean }) {
    const slice = useGlobalSearchSelector(
      (s) => ({ query: s.query }),
      strict ? shallowEqual : alwaysEqual,
    );
    equalityProbeValue = slice.query;
    equalityProbeRenders += 1;
    return <div data-testid="equality-probe">{slice.query}</div>;
  }

  const EqualitySwitchHost = React.memo(function EqualitySwitchHost() {
    const [probeState, setProbeState] = useState({
      mounted: false,
      strict: false,
    });
    setEqualityProbeState = setProbeState;
    if (!probeState.mounted) return null;
    return <EqualitySwitchInner strict={probeState.strict} />;
  });

  let setTransitionCountFn: React.Dispatch<React.SetStateAction<number>> | null =
    null;
  let latestTransitionCount = 0;

  const ConcurrentTransitionProbe = React.memo(
    function ConcurrentTransitionProbe() {
      const [count, setCount] = useState(0);
      setTransitionCountFn = setCount;
      latestTransitionCount = count;
      const slice = useGlobalSearchSelector((s) => ({
        isOpen: s.isOpen,
        query: s.query,
      }));
      return (
        <div
          data-testid="concurrent-probe"
          data-count={String(count)}
          data-open={String(slice.isOpen)}
          data-query={slice.query}
        />
      );
    },
  );

  const rootEl = document.getElementById('fixture-root')!;
  const root: Root = createRoot(rootEl);

  root.render(
    <UiLocaleProvider>
      <LocalModelProvider controller={installer} inferenceController={inference}>
        <DocumentContextProvider>
          <SemanticIndexProvider coordinator={coordinator}>
            <GlobalSearchProvider sourcesOverride={sources}>
              <ControlBridge />
              <MemoizedSettingsWorkspace />
              <MemoizedWorkspaceTree />
              <MemoizedSettingsPanel />
              <EqualitySwitchHost />
              <ConcurrentTransitionProbe />
            </GlobalSearchProvider>
          </SemanticIndexProvider>
        </DocumentContextProvider>
      </LocalModelProvider>
    </UiLocaleProvider>,
  );

  const flush = (ms = 35) => new Promise((r) => setTimeout(r, ms));
  // Wait for initial mount & effects to flush
  await flush(60);

  return {
    async emitModelDownloadProgress(steps: number) {
      for (let i = 1; i <= steps; i += 1) {
        installState = {
          ...installState,
          status: 'downloading',
          downloadedBytes: i * 1024,
        };
        for (const fn of installListeners) fn(installState);
        await flush(15);
      }
      installState = {
        ...installState,
        status: 'files-installed',
        downloadedBytes: steps * 1024,
      };
      for (const fn of installListeners) fn(installState);
      await flush(30);
    },
    async runSemanticIndexBatches() {
      await coordinator.buildOrUpdateDurableIndex();
      await flush(40);
    },
    async runRapidSameTickQueryTests() {
      const snap = latestSnapshot!;
      snap.openSearch();
      await flush();

      // 1. Rapid same-tick setQuery('alpha') -> setQuery('') must revert to ''
      latestSnapshot!.setQuery('alpha');
      latestSnapshot!.setQuery('');
      await flush();
      const afterRevertToEmpty = latestSnapshot!.query;

      // 2. Commit 'alpha', then same-tick setQuery('beta') -> setQuery('alpha') must stay 'alpha'
      latestSnapshot!.setQuery('alpha');
      await flush();
      latestSnapshot!.setQuery('beta');
      latestSnapshot!.setQuery('alpha');
      await flush();
      const afterRevertToAlpha = latestSnapshot!.query;

      // 3. Same-tick closeSearch() -> openSearch() -> setQuery('alpha') must apply 'alpha'
      latestSnapshot!.closeSearch({ restoreFocus: false });
      latestSnapshot!.openSearch();
      latestSnapshot!.setQuery('alpha');
      await flush();
      const afterCloseReopenSetAlpha = {
        isOpen: latestSnapshot!.isOpen,
        query: latestSnapshot!.query,
      };

      latestSnapshot!.closeSearch({ restoreFocus: false });
      await flush();
      return {
        afterRevertToEmpty,
        afterRevertToAlpha,
        afterCloseReopenSetAlpha,
      };
    },
    async runRapidSameTickConsentTests() {
      const wsBefore = settingsWorkspaceRenderCount;
      const panelBefore = settingsRenderCount;

      // 1. Same-tick grant then revoke must leave semantic opt-in disabled
      latestSnapshot!.setSemanticOptIn(true);
      latestSnapshot!.setSemanticOptIn(false);
      await flush();
      const afterGrantThenRevoke = latestSnapshot!.semanticStatus.enabled;

      // 2. Same-tick grant -> revoke -> grant must leave semantic opt-in enabled
      latestSnapshot!.setSemanticOptIn(true);
      latestSnapshot!.setSemanticOptIn(false);
      latestSnapshot!.setSemanticOptIn(true);
      await flush();
      const afterGrantRevokeGrant = latestSnapshot!.semanticStatus.enabled;

      const settingsWorkspaceRenderDelta =
        settingsWorkspaceRenderCount - wsBefore;
      const settingsPanelRenderDelta = settingsRenderCount - panelBefore;

      // Reset consent off
      latestSnapshot!.setSemanticOptIn(false);
      await flush();

      return {
        afterGrantThenRevoke,
        afterGrantRevokeGrant,
        settingsWorkspaceRenderDelta,
        settingsPanelRenderDelta,
      };
    },
    async runEqualityFnSwitchTest() {
      equalityProbeValue = '';
      equalityProbeRenders = 0;
      setEqualityProbeState?.({ mounted: true, strict: false });
      await flush();

      const rendersBeforeQuery = equalityProbeRenders;
      latestSnapshot!.openSearch();
      latestSnapshot!.setQuery('equality-switch-check');
      await flush();
      const valueWhileLoose = equalityProbeValue;
      const rendersWhileLoose = equalityProbeRenders - rendersBeforeQuery;

      // Switch equalityFn from loose (() => true) to shallowEqual without new store publish
      setEqualityProbeState?.({ mounted: true, strict: true });
      await flush();
      const valueAfterStrictSwitch = equalityProbeValue;
      const rendersAfterStrictSwitch = equalityProbeRenders - rendersBeforeQuery;

      // Unmount dynamic subscriber and publish again to verify subscription cleanup
      setEqualityProbeState?.({ mounted: false, strict: true });
      await flush();
      latestSnapshot!.setQuery('after-unmount');
      latestSnapshot!.closeSearch({ restoreFocus: false });
      await flush();

      return {
        valueWhileLoose,
        valueAfterStrictSwitch,
        rendersWhileLoose,
        rendersAfterStrictSwitch,
      };
    },
    async runConcurrentTransitionTest() {
      for (let i = 1; i <= 3; i += 1) {
        startTransition(() => {
          setTransitionCountFn?.((c) => c + 1);
        });
        latestSnapshot!.openSearch();
        latestSnapshot!.setQuery(`concurrent-${i}`);
      }
      latestSnapshot!.closeSearch({ restoreFocus: false });
      await flush(50);
      return {
        isOpen: latestSnapshot!.isOpen,
        query: latestSnapshot!.query,
        transitionCount: latestTransitionCount,
      };
    },
    async runStaleNavigationAndConsentRefsTest() {
      const capturedNav = initialNavigateFromShell!;
      const capturedConsent = initialSetSemanticOptIn!;
      const sameNavigateRef = capturedNav === latestSnapshot!.navigateFromShell;
      const sameConsentRef = capturedConsent === latestSnapshot!.setSemanticOptIn;

      // Start at '/' so Home -> '/library' is a real route transition
      navRouter!.push('/');
      await flush();

      const btn = document.createElement('button');
      document.body.appendChild(btn);

      // Register an unsaved guard on '/library'
      const unsubGuard = latestSnapshot!.registerUnsavedGuard({
        id: 'stale-nav-ref-guard',
        route: '/library',
        hasUnsavedChanges: () => true,
        summary: () => 'Unsaved library edits',
      });

      // Navigate '/' -> '/library' using original captured navigateFromShell
      const homeToLibraryAccepted = capturedNav(
        { kind: 'workspace-route', route: '/library', label: 'Lexicon' },
        btn,
      );
      await flush();

      // Now on '/library': writingMode is Home-only -> MUST be rejected (pathnameRef not stale '/')
      const writingModeRejectedOnLibrary = !capturedNav(
        {
          kind: 'workspace-route',
          route: '/writing-qa',
          label: 'Writing',
          writingMode: 'single-document',
        },
        btn,
      );

      // Same-route '/library' -> MUST return true without triggering guard
      const sameRouteLibraryAccepted = capturedNav(
        { kind: 'workspace-route', route: '/library', label: 'Lexicon' },
        btn,
      );

      // '/library' -> '/settings' with active '/library' guard -> MUST block and show confirmation
      const guardedLibraryToSettingsBlocked = !capturedNav(
        { kind: 'workspace-route', route: '/settings', label: 'Settings' },
        btn,
      );
      await flush();
      const directConfirmVisible =
        document.querySelector('[data-testid="direct-navigation-confirmation"]') !== null;

      // Clean up guard and dismiss confirmation by navigating back to '/settings'
      unsubGuard();
      navRouter!.push('/settings');
      await flush();
      btn.remove();

      // Consent ref staleness check across runtimeState unavailable -> available transition
      const prevRuntime = runtimeState;
      runtimeState = { ...prevRuntime, status: 'error' };
      for (const fn of runtimeListeners) fn(runtimeState);
      await flush();

      capturedConsent(true);
      await flush();
      const consentBlockedWhenUnavailable =
        !latestSnapshot!.semanticStatus.enabled;

      runtimeState = { ...prevRuntime, status: 'ready' };
      for (const fn of runtimeListeners) fn(runtimeState);
      await flush();

      capturedConsent(true);
      await flush();
      const consentEnabledWhenAvailable =
        latestSnapshot!.semanticStatus.enabled;

      capturedConsent(false);
      await flush();

      return {
        sameNavigateRef,
        sameConsentRef,
        homeToLibraryAccepted,
        writingModeRejectedOnLibrary,
        sameRouteLibraryAccepted,
        guardedLibraryToSettingsBlocked,
        directConfirmVisible,
        consentBlockedWhenUnavailable,
        consentEnabledWhenAvailable,
      };
    },
    async runHydrationParityTest() {
      const hydrationErrors: string[] = [];
      const hydrationWarnings: string[] = [];
      const prevErr = console.error;
      const prevWarn = console.warn;
      console.error = (...args: unknown[]) => {
        hydrationErrors.push(args.map(String).join(' '));
        prevErr(...args);
      };
      console.warn = (...args: unknown[]) => {
        hydrationWarnings.push(args.map(String).join(' '));
        prevWarn(...args);
      };

      let hydratedActions: {
        openSearch: GlobalSearchContextValue['openSearch'];
        setQuery: GlobalSearchContextValue['setQuery'];
      } | null = null;

      function HydratedProbe() {
        const slice = useGlobalSearchSelector((s) => ({
          isOpen: s.isOpen,
          query: s.query,
          openSearch: s.openSearch,
          setQuery: s.setQuery,
        }));
        const optional = useOptionalGlobalSearchSelector((s) => s.isOpen);
        hydratedActions = {
          openSearch: slice.openSearch,
          setQuery: slice.setQuery,
        };
        return (
          <div
            data-testid="hydrated-probe"
            data-open={String(slice.isOpen)}
            data-optional-open={String(optional)}
            data-query={slice.query}
          >
            {slice.query || 'empty'}
          </div>
        );
      }

      const makeTree = () => {
        const localInstaller = new LocalModelInstallationController({
          localHostBridge: null,
        });
        const localInference = new LocalModelInferenceController(localInstaller);
        return (
          <UiLocaleProvider>
            <LocalModelProvider
              controller={localInstaller}
              inferenceController={localInference}
            >
              <DocumentContextProvider>
                <GlobalSearchProvider sourcesOverride={sources}>
                  <HydratedProbe />
                </GlobalSearchProvider>
              </DocumentContextProvider>
            </LocalModelProvider>
          </UiLocaleProvider>
        );
      };

      const ssrHtml = renderToString(makeTree());
      const ssrHtmlValid =
        ssrHtml.includes('data-open="false"') &&
        ssrHtml.includes('data-optional-open="false"') &&
        ssrHtml.includes('data-query=""');

      const container = document.createElement('div');
      container.innerHTML = ssrHtml;
      document.body.appendChild(container);

      const hydratedRoot = hydrateRoot(container, makeTree());
      await flush(50);

      hydratedActions!.openSearch();
      hydratedActions!.setQuery('hydrated-query');
      await flush(50);

      const probeEl = container.querySelector('[data-testid="hydrated-probe"]');
      const hydratedOpenAfterAction = probeEl?.getAttribute('data-open') ?? null;
      const hydratedQueryAfterAction =
        probeEl?.getAttribute('data-query') ?? null;

      hydratedRoot.unmount();
      container.remove();
      console.error = prevErr;
      console.warn = prevWarn;

      return {
        ssrHtmlValid,
        hydratedOpenAfterAction,
        hydratedQueryAfterAction,
        hydrationErrors,
        hydrationWarnings,
      };
    },
    async unmountWorkspaces() {
      setMountedWorkspacesFn?.(false);
      await flush(30);
    },
    getMetrics() {
      return {
        renderCounts: { ...renderCounts },
        guardRegistrations: { ...guardRegistrations },
        guardCleanups: { ...guardCleanups },
        settingsRenderCount,
        settingsWorkspaceRenderCount,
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
