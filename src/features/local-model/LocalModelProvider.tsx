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
import {
  PINNED_EMBEDDING_GEMMA2_MANIFEST,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  DEFAULT_LOCAL_MODEL_MEMORY_BOUND_NOTE,
  DEFAULT_LOCAL_MODEL_STORAGE_SCOPE_NOTE,
  type LocalEmbeddingBatchResult,
  type LocalEmbeddingInput,
  type LocalEmbeddingTaskProfile,
  type LocalModelAssetResolver,
  type LocalModelInstallState,
  type LocalModelRuntimeState,
} from './local-model-types';
import {
  describeInstallStatusLabel,
  LocalModelInstallationController,
} from './local-model-installer';
import {
  createFetchLocalHostBridge,
  isBrowserLoopbackHostContext,
} from './local-host-bridge';
import {
  describeRuntimeStatusLabel,
  LocalModelInferenceController,
} from './transformers-embeddinggemma2';

export interface LocalModelContextValue {
  readonly manifest: LocalModelManifest;
  readonly state: LocalModelInstallState;
  readonly runtimeState: LocalModelRuntimeState;
  readonly resolver: LocalModelAssetResolver;
  readonly installModel: () => Promise<LocalModelInstallState>;
  readonly repairModel: () => Promise<LocalModelInstallState>;
  readonly installManagedDisk: () => Promise<LocalModelInstallState>;
  readonly repairManagedDisk: () => Promise<LocalModelInstallState>;
  readonly cancelInstall: () => Promise<LocalModelInstallState>;
  readonly clearModel: () => Promise<LocalModelInstallState>;
  readonly clearManagedDisk: (confirmClear: boolean) => Promise<LocalModelInstallState>;
  readonly refreshStatus: (refreshLocal?: boolean) => Promise<LocalModelInstallState>;
  readonly loadAndTestModel: (signal?: AbortSignal) => Promise<LocalModelRuntimeState>;
  readonly unloadModel: () => Promise<LocalModelRuntimeState>;
  readonly cancelModelLoad: () => Promise<LocalModelRuntimeState>;
  readonly embedTextBatch: (
    inputs: readonly LocalEmbeddingInput[],
    taskProfile: LocalEmbeddingTaskProfile,
    signal?: AbortSignal,
  ) => Promise<LocalEmbeddingBatchResult>;
}

function createHydrationSafeInitialState(
  manifest: LocalModelManifest,
): LocalModelInstallState {
  return {
    status: 'checking',
    statusLabel: describeInstallStatusLabel('checking'),
    manifestAdmitted: manifest.admitted,
    blockedReason: manifest.blockedReason ?? null,
    storageSupported: true,
    storageSupportReason: null,
    browserCacheSupported: true,
    browserCacheSupportReason: null,
    storageScopeNote: DEFAULT_LOCAL_MODEL_STORAGE_SCOPE_NOTE,
    memoryBoundNote: DEFAULT_LOCAL_MODEL_MEMORY_BOUND_NOTE,
    crossTabCoordinationNote:
      'Inspecting local sources, browser cache, and coordination capabilities…',
    quotaEstimate: {
      usageBytes: null,
      quotaBytes: null,
      availableBytes: null,
      sufficient: null,
    },
    totalBytesRequired: manifest.totalRequiredBytes,
    verifiedBytes: 0,
    downloadedBytes: 0,
    verifiedFiles: [],
    missingOrInvalidFiles: manifest.assets.map((a) => a.path),
    currentFilePath: null,
    lastVerifiedIso: null,
    errorCode: null,
    errorMessage: null,
    installSourceKind: 'none',
    sourceLabel: 'Checking…',
    sourceReadOnly: false,
    sourceGeneration: 0,
    loopbackHostEnabled: false,
    activeDownloadTarget: null,
    managedDiskHasPartialOrInstalled: false,
    browserCacheHasPartialOrInstalled: false,
    inferenceImplemented: true,
  };
}

function createInitialRuntimeState(): LocalModelRuntimeState {
  return {
    status: 'unloaded',
    statusLabel: describeRuntimeStatusLabel('unloaded', 'none'),
    backend: 'none',
    backendReason: null,
    executionIsolation: 'main-thread-bounded-async',
    loadedSourceKind: 'none',
    loadedSourceGeneration: null,
    diagnostic: null,
    errorCode: null,
    errorMessage: null,
  };
}

const fallbackController = new LocalModelInstallationController();
const fallbackInferenceController = new LocalModelInferenceController(
  fallbackController,
);

const LocalModelContext = createContext<LocalModelContextValue>({
  manifest: PINNED_EMBEDDING_GEMMA2_MANIFEST,
  state: createHydrationSafeInitialState(PINNED_EMBEDDING_GEMMA2_MANIFEST),
  runtimeState: createInitialRuntimeState(),
  resolver: fallbackController,
  installModel: async () => fallbackController.getInstallState(),
  repairModel: async () => fallbackController.getInstallState(),
  installManagedDisk: async () => fallbackController.getInstallState(),
  repairManagedDisk: async () => fallbackController.getInstallState(),
  cancelInstall: async () => fallbackController.getInstallState(),
  clearModel: async () => fallbackController.getInstallState(),
  clearManagedDisk: async () => fallbackController.getInstallState(),
  refreshStatus: async () => fallbackController.getInstallState(),
  loadAndTestModel: async () => fallbackInferenceController.getRuntimeState(),
  unloadModel: async () => fallbackInferenceController.getRuntimeState(),
  cancelModelLoad: async () => fallbackInferenceController.getRuntimeState(),
  embedTextBatch: (inputs, taskProfile, signal) =>
    fallbackInferenceController.embedTextBatch(inputs, taskProfile, signal),
});

export interface LocalModelProviderProps {
  readonly children: React.ReactNode;
  /** Optional server-evaluated loopback host capability flag (false skips startup /api/local-model/status probes). */
  readonly loopbackHostEnabled?: boolean;
  /** Optional shared controller override for unit/integration tests. */
  readonly controller?: LocalModelInstallationController;
  /** Optional shared inference controller override for unit/integration tests. */
  readonly inferenceController?: LocalModelInferenceController;
}

export function LocalModelProvider({
  children,
  loopbackHostEnabled,
  controller: controllerOverride,
  inferenceController: inferenceOverride,
}: LocalModelProviderProps) {
  const controllerRef = useRef<LocalModelInstallationController | null>(
    controllerOverride ?? null,
  );
  if (controllerOverride && controllerRef.current !== controllerOverride) {
    controllerRef.current = controllerOverride;
  }

  const inferenceRef = useRef<LocalModelInferenceController | null>(
    inferenceOverride ?? null,
  );
  if (inferenceOverride && inferenceRef.current !== inferenceOverride) {
    inferenceRef.current = inferenceOverride;
  }

  const [state, setState] = useState<LocalModelInstallState>(() =>
    controllerOverride
      ? controllerOverride.getInstallState()
      : createHydrationSafeInitialState(PINNED_EMBEDDING_GEMMA2_MANIFEST),
  );

  const [runtimeState, setRuntimeState] = useState<LocalModelRuntimeState>(() =>
    inferenceOverride
      ? inferenceOverride.getRuntimeState()
      : createInitialRuntimeState(),
  );

  const ensureController = useCallback((): LocalModelInstallationController => {
    if (!controllerRef.current) {
      controllerRef.current = new LocalModelInstallationController(
        loopbackHostEnabled === undefined
          ? undefined
          : {
              localHostBridge: createFetchLocalHostBridge({
                isLoopback: () =>
                  loopbackHostEnabled && isBrowserLoopbackHostContext(),
              }),
            },
      );
    }
    return controllerRef.current;
  }, [loopbackHostEnabled]);

  const ensureInferenceController =
    useCallback((): LocalModelInferenceController => {
      if (inferenceOverride) {
        inferenceRef.current = inferenceOverride;
        return inferenceOverride;
      }
      if (!inferenceRef.current) {
        inferenceRef.current = new LocalModelInferenceController(
          ensureController(),
        );
      }
      return inferenceRef.current;
    }, [ensureController, inferenceOverride]);

  useEffect(() => {
    const ctrl = ensureController();
    const infCtrl = ensureInferenceController();

    setState(ctrl.getInstallState());
    setRuntimeState(infCtrl.getRuntimeState());

    const unsubscribeInstall = ctrl.subscribe((next) => {
      setState(next);
      void infCtrl.handleSourceChanged();
    });
    const unsubscribeRuntime = infCtrl.subscribe((nextRuntime) => {
      setRuntimeState(nextRuntime);
    });

    if (!controllerOverride) {
      void ctrl.initializeCheck();
    }

    return () => {
      unsubscribeInstall();
      unsubscribeRuntime();
      if (!controllerOverride && controllerRef.current === ctrl) {
        ctrl.dispose();
      }
      if (!inferenceOverride && inferenceRef.current === infCtrl) {
        void infCtrl.dispose();
        inferenceRef.current = null;
      }
    };
  }, [
    controllerOverride,
    ensureController,
    ensureInferenceController,
    inferenceOverride,
  ]);

  const installModel = useCallback(
    () => ensureController().installOrRepair({ mode: 'install' }),
    [ensureController],
  );
  const repairModel = useCallback(
    () => ensureController().installOrRepair({ mode: 'repair' }),
    [ensureController],
  );
  const installManagedDisk = useCallback(
    () => ensureController().installOrRepairManagedDisk('install'),
    [ensureController],
  );
  const repairManagedDisk = useCallback(
    () => ensureController().installOrRepairManagedDisk('repair'),
    [ensureController],
  );
  const cancelInstall = useCallback(
    () => ensureController().cancelActiveOperation(),
    [ensureController],
  );
  const clearModel = useCallback(
    () => ensureController().clearInstalledModel(),
    [ensureController],
  );
  const clearManagedDisk = useCallback(
    (confirmClear: boolean) =>
      ensureController().clearManagedDiskModel(confirmClear),
    [ensureController],
  );
  const refreshStatus = useCallback(
    (refreshLocal?: boolean) =>
      ensureController().initializeCheck({ refreshLocal }),
    [ensureController],
  );

  const loadAndTestModel = useCallback(
    (signal?: AbortSignal) =>
      ensureInferenceController().runSyntheticDiagnostic(signal),
    [ensureInferenceController],
  );
  const unloadModel = useCallback(
    () => ensureInferenceController().unloadModel(),
    [ensureInferenceController],
  );
  const cancelModelLoad = useCallback(
    () => ensureInferenceController().cancelLoad(),
    [ensureInferenceController],
  );
  const embedTextBatch = useCallback(
    (
      inputs: readonly LocalEmbeddingInput[],
      taskProfile: LocalEmbeddingTaskProfile,
      signal?: AbortSignal,
    ) =>
      ensureInferenceController().embedTextBatch(inputs, taskProfile, signal),
    [ensureInferenceController],
  );

  const manifest = controllerOverride
    ? controllerOverride.getManifest()
    : PINNED_EMBEDDING_GEMMA2_MANIFEST;

  const resolver = controllerRef.current ?? fallbackController;

  const value = useMemo<LocalModelContextValue>(
    () => ({
      manifest,
      state,
      runtimeState,
      resolver,
      installModel,
      repairModel,
      installManagedDisk,
      repairManagedDisk,
      cancelInstall,
      clearModel,
      clearManagedDisk,
      refreshStatus,
      loadAndTestModel,
      unloadModel,
      cancelModelLoad,
      embedTextBatch,
    }),
    [
      manifest,
      state,
      runtimeState,
      resolver,
      installModel,
      repairModel,
      installManagedDisk,
      repairManagedDisk,
      cancelInstall,
      clearModel,
      clearManagedDisk,
      refreshStatus,
      loadAndTestModel,
      unloadModel,
      cancelModelLoad,
      embedTextBatch,
    ],
  );

  return (
    <LocalModelContext.Provider value={value}>
      {children}
    </LocalModelContext.Provider>
  );
}

export function useLocalModel(): LocalModelContextValue {
  return useContext(LocalModelContext);
}
