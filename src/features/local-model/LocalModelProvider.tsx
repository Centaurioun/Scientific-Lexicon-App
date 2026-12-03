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
  type LocalModelAssetResolver,
  type LocalModelInstallState,
} from './local-model-types';
import {
  describeInstallStatusLabel,
  LocalModelInstallationController,
} from './local-model-installer';

export interface LocalModelContextValue {
  readonly manifest: LocalModelManifest;
  readonly state: LocalModelInstallState;
  readonly resolver: LocalModelAssetResolver;
  readonly installModel: () => Promise<LocalModelInstallState>;
  readonly repairModel: () => Promise<LocalModelInstallState>;
  readonly installManagedDisk: () => Promise<LocalModelInstallState>;
  readonly repairManagedDisk: () => Promise<LocalModelInstallState>;
  readonly cancelInstall: () => Promise<LocalModelInstallState>;
  readonly clearModel: () => Promise<LocalModelInstallState>;
  readonly clearManagedDisk: (confirmClear: boolean) => Promise<LocalModelInstallState>;
  readonly refreshStatus: (refreshLocal?: boolean) => Promise<LocalModelInstallState>;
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
    inferenceImplemented: false,
  };
}

const fallbackController = new LocalModelInstallationController();

const LocalModelContext = createContext<LocalModelContextValue>({
  manifest: PINNED_EMBEDDING_GEMMA2_MANIFEST,
  state: createHydrationSafeInitialState(PINNED_EMBEDDING_GEMMA2_MANIFEST),
  resolver: fallbackController,
  installModel: async () => fallbackController.getInstallState(),
  repairModel: async () => fallbackController.getInstallState(),
  installManagedDisk: async () => fallbackController.getInstallState(),
  repairManagedDisk: async () => fallbackController.getInstallState(),
  cancelInstall: async () => fallbackController.getInstallState(),
  clearModel: async () => fallbackController.getInstallState(),
  clearManagedDisk: async () => fallbackController.getInstallState(),
  refreshStatus: async () => fallbackController.getInstallState(),
});

export interface LocalModelProviderProps {
  readonly children: React.ReactNode;
  /** Optional shared controller override for unit/integration tests. */
  readonly controller?: LocalModelInstallationController;
}

export function LocalModelProvider({
  children,
  controller: controllerOverride,
}: LocalModelProviderProps) {
  const controllerRef = useRef<LocalModelInstallationController | null>(
    controllerOverride ?? null,
  );
  if (controllerOverride && controllerRef.current !== controllerOverride) {
    controllerRef.current = controllerOverride;
  }

  const [state, setState] = useState<LocalModelInstallState>(() =>
    controllerOverride
      ? controllerOverride.getInstallState()
      : createHydrationSafeInitialState(PINNED_EMBEDDING_GEMMA2_MANIFEST),
  );

  const ensureController = useCallback((): LocalModelInstallationController => {
    if (!controllerRef.current) {
      controllerRef.current = new LocalModelInstallationController();
    }
    return controllerRef.current;
  }, []);

  useEffect(() => {
    const ctrl = ensureController();
    setState(ctrl.getInstallState());
    const unsubscribe = ctrl.subscribe((next) => {
      setState(next);
    });
    if (!controllerOverride) {
      void ctrl.initializeCheck();
    }
    return () => {
      unsubscribe();
    };
  }, [controllerOverride, ensureController]);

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

  const manifest = controllerOverride
    ? controllerOverride.getManifest()
    : PINNED_EMBEDDING_GEMMA2_MANIFEST;

  const resolver = controllerRef.current ?? fallbackController;

  const value = useMemo<LocalModelContextValue>(
    () => ({
      manifest,
      state,
      resolver,
      installModel,
      repairModel,
      installManagedDisk,
      repairManagedDisk,
      cancelInstall,
      clearModel,
      clearManagedDisk,
      refreshStatus,
    }),
    [
      manifest,
      state,
      resolver,
      installModel,
      repairModel,
      installManagedDisk,
      repairManagedDisk,
      cancelInstall,
      clearModel,
      clearManagedDisk,
      refreshStatus,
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
