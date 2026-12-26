import { promises as fsPromises } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeGitBlobSha1Hex,
  computeSha256Hex,
  PINNED_EMBEDDING_GEMMA2_MANIFEST,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  clearLocalModelFsMemoForTests,
  resolveDefaultAppOwnedModelDir,
} from '@/server/local-model/local-model-filesystem';
import {
  LOCAL_MODEL_CUSTOM_HEADER,
  LOCAL_MODEL_CUSTOM_HEADER_VALUE,
  LOCAL_MODEL_NO_STORE_HEADERS,
} from '@/server/local-model/loopback-guard';
import {
  getSharedManagedLocalInstaller,
  ManagedLocalDiskInstaller,
  type ManagedDiskInstallState,
} from '@/server/local-model/managed-local-installer';
import { createManagedProgressStreamResponse } from '@/server/local-model/managed-local-progress-stream';
import { GET as getProgressRoute } from '@/app/api/local-model/progress/route';
import { GET as getStatusRoute } from '@/app/api/local-model/status/route';
import {
  type CacheInstanceLike,
  type CacheResponseLike,
  type CacheStorageLike,
} from '@/features/local-model/browser-model-cache';
import {
  createFetchLocalHostBridge,
  parseManagedInstallProgress,
} from '@/features/local-model/local-host-bridge';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import type {
  LocalHostBridgeStatus,
  LocalHostManagedInstallProgress,
  LocalModelInstallState,
} from '@/features/local-model/local-model-types';

const tempDirsToClean: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  clearLocalModelFsMemoForTests();
  while (tempDirsToClean.length > 0) {
    const dir = tempDirsToClean.pop()!;
    await fsPromises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirsToClean.push(dir);
  return dir;
}

class CountingCacheStorage implements CacheStorageLike {
  readonly stores = new Map<string, Map<string, Uint8Array>>();
  hasCalls = 0;
  openCalls = 0;

  async keys(): Promise<string[]> {
    return Array.from(this.stores.keys());
  }

  async has(cacheName: string): Promise<boolean> {
    this.hasCalls += 1;
    return this.stores.has(cacheName);
  }

  async delete(cacheName: string): Promise<boolean> {
    return this.stores.delete(cacheName);
  }

  async open(cacheName: string): Promise<CacheInstanceLike> {
    this.openCalls += 1;
    let store = this.stores.get(cacheName);
    if (!store) {
      store = new Map<string, Uint8Array>();
      this.stores.set(cacheName, store);
    }
    const target = store;
    return {
      async match(req: string): Promise<CacheResponseLike | undefined> {
        const bytes = target.get(req);
        if (!bytes) return undefined;
        return {
          ok: true,
          async arrayBuffer() {
            return bytes.slice().buffer;
          },
        };
      },
      async put(req: string, res: Response | CacheResponseLike): Promise<void> {
        const ab = await res.arrayBuffer();
        target.set(req, new Uint8Array(ab));
      },
      async delete(req: string): Promise<boolean> {
        return target.delete(req);
      },
    };
  }
}

async function createSyntheticFixture(): Promise<{
  manifest: LocalModelManifest;
  payloadsByPath: Map<string, Uint8Array>;
}> {
  const enc = new TextEncoder();
  const files = [
    {
      path: 'config.json',
      role: 'runtime' as const,
      storageKind: 'git-blob' as const,
      bytes: enc.encode('{"model_type":"embedding_gemma2","dim":768}'),
      contentType: 'application/json',
      description: 'Synthetic config',
    },
    {
      path: 'onnx/model_q4.onnx',
      role: 'runtime' as const,
      storageKind: 'lfs' as const,
      bytes: enc.encode('SYNTHETIC_Q4_GRAPH_REF_model_q4.onnx_data'),
      contentType: 'application/octet-stream',
      description: 'Synthetic Q4 graph',
    },
    {
      path: 'onnx/model_q4.onnx_data',
      role: 'runtime' as const,
      storageKind: 'lfs' as const,
      bytes: enc.encode('SYNTHETIC_Q4_EXTERNAL_DATA_TENSORS_PAYLOAD'),
      contentType: 'application/octet-stream',
      externalDataFor: 'onnx/model_q4.onnx',
      description: 'Synthetic external weights',
    },
    {
      path: 'README.md',
      role: 'provenance' as const,
      storageKind: 'git-blob' as const,
      bytes: enc.encode('---\nlicense: apache-2.0\n---\n# Synthetic Model Card'),
      contentType: 'text/markdown; charset=utf-8',
      description: 'Synthetic README',
    },
  ];

  const payloadsByPath = new Map<string, Uint8Array>();
  const assets: LocalModelManifest['assets'] = [];
  let runtimeBytes = 0;
  let provenanceBytes = 0;
  let maxSingleAssetBytes = 0;

  for (const f of files) {
    payloadsByPath.set(f.path, f.bytes);
    const sha256 = await computeSha256Hex(f.bytes);
    const gitBlobSha1 =
      f.storageKind === 'git-blob'
        ? await computeGitBlobSha1Hex(f.bytes)
        : undefined;
    if (f.role === 'runtime') runtimeBytes += f.bytes.byteLength;
    else provenanceBytes += f.bytes.byteLength;
    if (f.bytes.byteLength > maxSingleAssetBytes) {
      maxSingleAssetBytes = f.bytes.byteLength;
    }

    assets.push({
      path: f.path,
      role: f.role,
      storageKind: f.storageKind,
      sizeBytes: f.bytes.byteLength,
      sha256,
      ...(gitBlobSha1 ? { gitBlobSha1 } : {}),
      contentType: f.contentType,
      ...(f.externalDataFor ? { externalDataFor: f.externalDataFor } : {}),
      description: f.description,
    });
  }

  const revision = 'c'.repeat(40);
  const manifest: LocalModelManifest = {
    manifestVersion: 'fc04-local-model-v1',
    modelId: 'synthetic-sse-embeddinggemma-2',
    displayName: 'Synthetic SSE EmbeddingGemma 2',
    repoId: 'onnx-community/embeddinggemma-2-ONNX',
    revision,
    resolveBaseUrl: `https://termforge-test.invalid/onnx-community/embeddinggemma-2-ONNX/resolve/${revision}`,
    quantization: 'q4',
    modality: 'text-only',
    embeddingDimension: 768,
    admitted: true,
    runtimeBytes,
    provenanceBytes,
    totalRequiredBytes: runtimeBytes + provenanceBytes,
    maxSingleAssetBytes,
    verificationMethod: 'Synthetic SSE unit fixture',
    provenanceVerifiedIso: '2026-12-24T00:00:00Z',
    license: {
      spdxId: 'Apache-2.0',
      declaredInFiles: ['README.md'],
      licenseFileInPinnedRepo: false,
      upstreamBaseModel: 'google/embeddinggemma-2',
      upstreamLicenseUrl: 'https://ai.google.dev/gemma/docs/gemma_4_license',
      note: 'Declared in README.md frontmatter.',
    },
    assets,
  };

  return { manifest, payloadsByPath };
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
  }
}

describe('Local model SSE progress stream & single idle status inspection', () => {
  it('emits immutable ManagedDiskInstallState snapshots to subscribers and stops after unsubscribe', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const fakeHome = await makeTempDir('tf-sse-home-');
    const appCacheRoot = await makeTempDir('tf-sse-cache-');

    const installer = new ManagedLocalDiskInstaller({
      manifest,
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        const bytes = payloadsByPath.get(rel)!.slice();
        const half = Math.max(1, Math.floor(bytes.byteLength / 2));
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes.slice(0, half));
            controller.enqueue(bytes.slice(half));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-length': String(bytes.byteLength) },
        });
      },
    });

    const events: ManagedDiskInstallState[] = [];
    const unsubscribe = installer.subscribe((state) => {
      expect(Object.isFrozen(state)).toBe(true);
      expect(Object.isFrozen(state.verifiedFiles)).toBe(true);
      expect(Object.isFrozen(state.missingOrInvalidFiles)).toBe(true);
      events.push(state);
    });
    expect(installer.getListenerCount()).toBe(1);

    const finalState = await installer.startInstallOrRepair();
    expect(finalState.status).toBe('installed');
    expect(events.some((e) => e.status === 'downloading')).toBe(true);
    expect(events.some((e) => e.status === 'validating')).toBe(true);
    expect(events[events.length - 1]?.status).toBe('installed');

    const countBeforeUnsub = events.length;
    unsubscribe();
    expect(installer.getListenerCount()).toBe(0);

    await installer.clearManagedDirectory(true);
    expect(events.length).toBe(countBeforeUnsub);
  });

  it('rejects non-loopback requests on GET /api/local-model/progress and cleans up listener on abort', async () => {
    const validHeaders = new Headers({
      host: '127.0.0.1:3000',
      'sec-fetch-site': 'same-origin',
      [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
    });

    // Hosted mode (TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE unset) fails closed with 403
    const hostedRes = await getProgressRoute(
      new NextRequest('http://127.0.0.1:3000/api/local-model/progress', {
        headers: validHeaders,
      }),
    );
    expect(hostedRes.status).toBe(403);
    expect(hostedRes.headers.get('cache-control')).toBe(
      LOCAL_MODEL_NO_STORE_HEADERS['cache-control'],
    );

    // Enable loopback mode temporarily and test missing header + non-loopback host
    const prevMode = process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE;
    const prevHost = process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST;
    const prevPort = process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT;
    process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE = 'true';
    process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST = '127.0.0.1';
    process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT = '3000';

    try {
      const missingHeaderRes = await getProgressRoute(
        new NextRequest('http://127.0.0.1:3000/api/local-model/progress', {
          headers: new Headers({
            host: '127.0.0.1:3000',
            'sec-fetch-site': 'same-origin',
          }),
        }),
      );
      expect(missingHeaderRes.status).toBe(403);

      const wrongHostRes = await getProgressRoute(
        new NextRequest('http://127.0.0.1:3000/api/local-model/progress', {
          headers: new Headers({
            host: 'localhost:3000',
            'sec-fetch-site': 'same-origin',
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          }),
        }),
      );
      expect(wrongHostRes.status).toBe(403);

      // Valid request on idle installer emits initial state and closes cleanly without disk reads
      const openSpy = vi.spyOn(fsPromises, 'open');
      const okRes = await getProgressRoute(
        new NextRequest('http://127.0.0.1:3000/api/local-model/progress', {
          headers: validHeaders,
        }),
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get('content-type')).toContain('text/event-stream');
      expect(okRes.headers.get('cache-control')).toBe(
        LOCAL_MODEL_NO_STORE_HEADERS['cache-control'],
      );
      const bodyText = await okRes.text();
      expect(bodyText).toContain('event: progress');
      expect(bodyText).toContain('"status":"idle"');
      expect(openSpy).not.toHaveBeenCalled();
      expect(getSharedManagedLocalInstaller().getListenerCount()).toBe(0);
    } finally {
      if (prevMode === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE;
      else process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE = prevMode;
      if (prevHost === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST;
      else process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST = prevHost;
      if (prevPort === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT;
      else process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT = prevPort;
    }

    // Active download stream: client abort cleans up installer listener immediately
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const fakeHome = await makeTempDir('tf-abort-home-');
    const appCacheRoot = await makeTempDir('tf-abort-cache-');
    let releaseDownload!: () => void;
    const downloadGate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });

    const installer = new ManagedLocalDiskInstaller({
      manifest,
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
      fetchFn: async (url, init) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        const bytes = payloadsByPath.get(rel)!.slice();
        if (rel === 'config.json') {
          await Promise.race([
            downloadGate,
            new Promise<void>((resolve) => {
              init?.signal?.addEventListener('abort', () => resolve(), { once: true });
            }),
          ]);
        }
        return new Response(bytes, { status: 200 });
      },
    });

    const installPromise = installer.startInstallOrRepair();
    await waitForCondition(() => installer.getState().status === 'downloading');

    const abortController = new AbortController();
    const streamRes = createManagedProgressStreamResponse(
      installer,
      abortController.signal,
    );
    expect(installer.getListenerCount()).toBe(1);

    const reader = streamRes.body!.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    expect(new TextDecoder().decode(firstChunk.value)).toContain('"status":"downloading"');

    abortController.abort('CLIENT_DISCONNECTED');
    expect(installer.getListenerCount()).toBe(0);
    const afterAbort = await reader.read();
    expect(afterAbort.done).toBe(true);
    reader.releaseLock();

    releaseDownload();
    await installPromise;
  });

  it('streams managed install progress via fetch SSE without polling GET /api/local-model/status or hashing browser cache until completion', async () => {
    const { manifest } = await createSyntheticFixture();
    const cacheStorage = new CountingCacheStorage();
    // Pre-populate cache namespace so inspectModelCacheInventory would open & hash if called
    const cache = await cacheStorage.open(`termforge-local-model-${manifest.modelId}-${manifest.revision}`);
    await cache.put('https://example.invalid/marker', new Response('{}'));
    cacheStorage.hasCalls = 0;
    cacheStorage.openCalls = 0;

    let statusCalls = 0;
    let progressCalls = 0;
    let progressCustomHeader: string | null = null;
    let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const enc = new TextEncoder();

    const installedHostStatus: LocalHostBridgeStatus = {
      loopbackHostEnabled: true,
      activeSource: {
        kind: 'managed-local-dir',
        label: 'Managed local installation (TermForge app cache)',
        readOnly: false,
        verifiedFiles: manifest.assets.map((a) => a.path),
        verifiedBytes: manifest.totalRequiredBytes,
        totalBytesRequired: manifest.totalRequiredBytes,
      },
      managedSource: {
        exists: true,
        complete: true,
        verifiedFiles: manifest.assets.map((a) => a.path),
        missingOrInvalidFiles: [],
        verifiedBytes: manifest.totalRequiredBytes,
        errorCode: null,
        errorMessage: null,
      },
      managedInstall: {
        status: 'installed',
        currentFilePath: null,
        downloadedBytes: manifest.totalRequiredBytes,
        verifiedBytes: manifest.totalRequiredBytes,
        verifiedFiles: manifest.assets.map((a) => a.path),
        missingOrInvalidFiles: [],
        errorCode: null,
        errorMessage: null,
      },
    };

    const bridge = createFetchLocalHostBridge({
      isLoopback: () => true,
      fetchFn: async (url, init) => {
        if (url === '/api/local-model/manage') {
          return new Response(
            JSON.stringify({
              ok: true,
              loopbackHostEnabled: true,
              report: {
                manifestModelId: manifest.modelId,
                manifestRevision: manifest.revision,
                activeSource: null,
                managedSource: {
                  kind: 'managed-local-dir',
                  label: 'Managed local installation (TermForge app cache)',
                  readOnly: false,
                  exists: true,
                  complete: false,
                  verifiedFiles: [],
                  missingOrInvalidFiles: manifest.assets.map((a) => a.path),
                  verifiedBytes: 0,
                  totalBytesRequired: manifest.totalRequiredBytes,
                  errorCode: null,
                  errorMessage: null,
                },
                candidates: [],
              },
              managedInstall: {
                status: 'downloading',
                currentFilePath: 'config.json',
                downloadedBytes: 10,
                verifiedBytes: 0,
                totalBytesRequired: manifest.totalRequiredBytes,
                verifiedFiles: [],
                missingOrInvalidFiles: manifest.assets.map((a) => a.path),
                errorCode: null,
                errorMessage: null,
              },
            }),
            { status: 202, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url === '/api/local-model/progress') {
          progressCalls += 1;
          progressCustomHeader = new Headers(init?.headers).get(
            LOCAL_MODEL_CUSTOM_HEADER,
          );
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
            },
          });
          return new Response(stream, {
            status: 200,
            headers: { 'content-type': 'text/event-stream; charset=utf-8' },
          });
        }

        if (url.startsWith('/api/local-model/status')) {
          statusCalls += 1;
          return new Response(
            JSON.stringify({
              ok: true,
              loopbackHostEnabled: true,
              report: {
                manifestModelId: manifest.modelId,
                manifestRevision: manifest.revision,
                activeSource: installedHostStatus.activeSource,
                managedSource: installedHostStatus.managedSource,
                candidates: [],
              },
              managedInstall: installedHostStatus.managedInstall,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        return new Response('Not Found', { status: 404 });
      },
    });

    const ctrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: {
        isSecureContext: true,
        cacheStorage,
        subtle: globalThis.crypto.subtle,
      },
      localHostBridge: bridge,
    });

    const observedStatuses: LocalModelInstallState['status'][] = [];
    ctrl.subscribe((state) => {
      observedStatuses.push(state.status);
    });

    const started = await ctrl.installOrRepairManagedDisk('install');
    expect(started.status).toBe('downloading');
    expect(started.activeDownloadTarget).toBe('managed-local-dir');
    await waitForCondition(() => streamController !== null);
    expect(progressCalls).toBe(1);
    expect(progressCustomHeader).toBe(LOCAL_MODEL_CUSTOM_HEADER_VALUE);

    // Emit chunked downloading and validating SSE frames split across chunk boundaries
    const downloadingPayload = JSON.stringify({
      status: 'downloading',
      currentFilePath: 'onnx/model_q4.onnx_data',
      downloadedBytes: 60,
      verifiedBytes: 40,
      verifiedFiles: ['config.json'],
      missingOrInvalidFiles: ['onnx/model_q4.onnx', 'onnx/model_q4.onnx_data', 'README.md'],
      errorCode: null,
      errorMessage: null,
    });
    const sseChunk1 = `event: progress\r\ndata: ${downloadingPayload.slice(0, 35)}`;
    const sseChunk2 = `${downloadingPayload.slice(35)}\r\n\r\n`;
    streamController!.enqueue(enc.encode(sseChunk1));
    streamController!.enqueue(enc.encode(sseChunk2));

    await waitForCondition(() => ctrl.getInstallState().downloadedBytes === 60);
    expect(ctrl.getInstallState().currentFilePath).toBe('onnx/model_q4.onnx_data');

    streamController!.enqueue(
      enc.encode(
        `event: progress\ndata: ${JSON.stringify({
          status: 'validating',
          currentFilePath: 'onnx/model_q4.onnx_data',
          downloadedBytes: manifest.totalRequiredBytes,
          verifiedBytes: 80,
          verifiedFiles: ['config.json', 'onnx/model_q4.onnx'],
          missingOrInvalidFiles: ['onnx/model_q4.onnx_data', 'README.md'],
          errorCode: null,
          errorMessage: null,
        })}\n\n`,
      ),
    );
    await waitForCondition(() => ctrl.getInstallState().status === 'validating');

    // Assert ZERO status polls, ZERO cache inspections, and ZERO checking flashes during active download
    expect(statusCalls).toBe(0);
    expect(cacheStorage.hasCalls).toBe(0);
    expect(cacheStorage.openCalls).toBe(0);
    expect(observedStatuses).not.toContain('checking');

    // Emit terminal installed event -> triggers exactly ONE initializeCheck()
    streamController!.enqueue(
      enc.encode(
        `event: progress\ndata: ${JSON.stringify(installedHostStatus.managedInstall)}\n\n`,
      ),
    );
    streamController!.close();

    await waitForCondition(() => ctrl.getInstallState().status === 'files-installed');
    expect(statusCalls).toBe(1);
    expect(cacheStorage.hasCalls).toBe(1);
    expect(ctrl.getInstallState().installSourceKind).toBe('managed-local-dir');
    ctrl.dispose();
  });

  it('reconciles terminal repair-required, error, and cancelled SSE events cleanly with one initializeCheck()', async () => {
    const { manifest } = await createSyntheticFixture();

    const cases: Array<{
      readonly name: string;
      readonly terminalEvent: LocalHostManagedInstallProgress;
      readonly statusResponse: LocalHostBridgeStatus;
      readonly expectedStatus: LocalModelInstallState['status'];
    }> = [
      {
        name: 'repair-required',
        terminalEvent: {
          status: 'repair-required',
          currentFilePath: null,
          downloadedBytes: 42,
          verifiedBytes: 42,
          verifiedFiles: ['config.json'],
          missingOrInvalidFiles: ['onnx/model_q4.onnx', 'onnx/model_q4.onnx_data', 'README.md'],
          errorCode: null,
          errorMessage: null,
        },
        statusResponse: {
          loopbackHostEnabled: true,
          activeSource: null,
          managedSource: {
            exists: true,
            complete: false,
            verifiedFiles: ['config.json'],
            missingOrInvalidFiles: ['onnx/model_q4.onnx', 'onnx/model_q4.onnx_data', 'README.md'],
            verifiedBytes: 42,
            errorCode: null,
            errorMessage: null,
          },
          managedInstall: {
            status: 'repair-required',
            currentFilePath: null,
            downloadedBytes: 42,
            verifiedBytes: 42,
            verifiedFiles: ['config.json'],
            missingOrInvalidFiles: ['onnx/model_q4.onnx', 'onnx/model_q4.onnx_data', 'README.md'],
            errorCode: null,
            errorMessage: null,
          },
        },
        expectedStatus: 'repair-required',
      },
      {
        name: 'error',
        terminalEvent: {
          status: 'error',
          currentFilePath: null,
          downloadedBytes: 0,
          verifiedBytes: 0,
          verifiedFiles: [],
          missingOrInvalidFiles: manifest.assets.map((a) => a.path),
          errorCode: 'HTTP_ERROR',
          errorMessage: 'Model asset download returned HTTP 503.',
        },
        statusResponse: {
          loopbackHostEnabled: true,
          activeSource: null,
          managedSource: {
            exists: false,
            complete: false,
            verifiedFiles: [],
            missingOrInvalidFiles: manifest.assets.map((a) => a.path),
            verifiedBytes: 0,
            errorCode: null,
            errorMessage: null,
          },
          managedInstall: {
            status: 'error',
            currentFilePath: null,
            downloadedBytes: 0,
            verifiedBytes: 0,
            verifiedFiles: [],
            missingOrInvalidFiles: manifest.assets.map((a) => a.path),
            errorCode: 'HTTP_ERROR',
            errorMessage: 'Model asset download returned HTTP 503.',
          },
        },
        expectedStatus: 'error',
      },
      {
        name: 'cancelled -> not-installed when no verified files exist',
        terminalEvent: {
          status: 'cancelled',
          currentFilePath: null,
          downloadedBytes: 0,
          verifiedBytes: 0,
          verifiedFiles: [],
          missingOrInvalidFiles: manifest.assets.map((a) => a.path),
          errorCode: 'USER_CANCELLED',
          errorMessage: 'Cancelled.',
        },
        statusResponse: {
          loopbackHostEnabled: true,
          activeSource: null,
          managedSource: {
            exists: false,
            complete: false,
            verifiedFiles: [],
            missingOrInvalidFiles: manifest.assets.map((a) => a.path),
            verifiedBytes: 0,
            errorCode: null,
            errorMessage: null,
          },
          managedInstall: {
            status: 'idle',
            currentFilePath: null,
            downloadedBytes: 0,
            verifiedBytes: 0,
            verifiedFiles: [],
            missingOrInvalidFiles: manifest.assets.map((a) => a.path),
            errorCode: null,
            errorMessage: null,
          },
        },
        expectedStatus: 'not-installed',
      },
    ];

    for (const tc of cases) {
      let fetchStatusCount = 0;
      let emitProgress!: (p: LocalHostManagedInstallProgress) => void;
      const ctrl = new LocalModelInstallationController({
        manifest,
        cacheEnv: {
          isSecureContext: true,
          cacheStorage: new CountingCacheStorage(),
          subtle: globalThis.crypto.subtle,
        },
        localHostBridge: {
          isLoopbackContextSupported: () => true,
          fetchStatus: async () => {
            fetchStatusCount += 1;
            if (fetchStatusCount === 1) {
              // Initial mount detects active download (reload scenario)
              return {
                loopbackHostEnabled: true,
                activeSource: null,
                managedSource: null,
                managedInstall: {
                  status: 'downloading',
                  currentFilePath: 'config.json',
                  downloadedBytes: 10,
                  verifiedBytes: 0,
                  verifiedFiles: [],
                  missingOrInvalidFiles: manifest.assets.map((a) => a.path),
                  errorCode: null,
                  errorMessage: null,
                },
              };
            }
            return tc.statusResponse;
          },
          fetchAssetBytes: async () => ({
            ok: false,
            errorCode: 'ASSET_MISSING',
            errorMessage: 'Missing',
          }),
          subscribeManagedProgress: ({ onProgress }) => {
            emitProgress = onProgress;
            return () => {};
          },
        },
      });

      const initial = await ctrl.initializeCheck();
      expect(initial.status).toBe('downloading');
      expect(fetchStatusCount).toBe(1);

      emitProgress(tc.terminalEvent);
      await waitForCondition(() => ctrl.getInstallState().status === tc.expectedStatus);
      expect(fetchStatusCount).toBe(2);
      ctrl.dispose();
    }
  });

  it('inspects managed-local-dir only once in GET /api/local-model/status when installer is idle', async () => {
    const appCacheRoot = await makeTempDir('tf-status-single-inspect-');
    const emptyHome = await makeTempDir('tf-status-empty-home-');
    const managedDir = resolveDefaultAppOwnedModelDir(
      PINNED_EMBEDDING_GEMMA2_MANIFEST,
      {
        homedir: emptyHome,
        env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
      },
    );
    await fsPromises.mkdir(managedDir, { recursive: true });
    // Create a partial managed directory with 1 file of exact manifest size so it hashes on inspection
    const firstAsset = PINNED_EMBEDDING_GEMMA2_MANIFEST.assets[0]!;
    const assetPath = path.join(managedDir, ...firstAsset.path.split('/'));
    await fsPromises.mkdir(path.dirname(assetPath), { recursive: true });
    await fsPromises.writeFile(assetPath, new Uint8Array(firstAsset.sizeBytes));

    const prevMode = process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE;
    const prevHost = process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST;
    const prevPort = process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT;
    const prevCacheRoot = process.env.TERMFORGE_APP_MODEL_CACHE_ROOT;
    const prevLocalDir = process.env.TERMFORGE_LOCAL_MODEL_DIR;
    process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE = 'true';
    process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST = '127.0.0.1';
    process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT = '3000';
    process.env.TERMFORGE_APP_MODEL_CACHE_ROOT = appCacheRoot;
    delete process.env.TERMFORGE_LOCAL_MODEL_DIR;

    const refreshSpy = vi.spyOn(
      ManagedLocalDiskInstaller.prototype,
      'refreshStateFromDisk',
    );
    const openSpy = vi.spyOn(fsPromises, 'open');

    try {
      const res = await getStatusRoute(
        new NextRequest('http://127.0.0.1:3000/api/local-model/status', {
          headers: new Headers({
            host: '127.0.0.1:3000',
            'sec-fetch-site': 'same-origin',
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          }),
        }),
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        report: { managedSource: { exists: boolean; complete: boolean } };
        managedInstall: { status: string };
      };
      expect(body.ok).toBe(true);
      expect(body.report.managedSource.exists).toBe(true);
      expect(body.report.managedSource.complete).toBe(false);

      // Must NOT invoke installer.refreshStateFromDisk()
      expect(refreshSpy).not.toHaveBeenCalled();

      // The partial managed file must be opened & verified from disk only ONCE, not twice
      const managedOpens = openSpy.mock.calls.filter(([filePath]) =>
        String(filePath).startsWith(managedDir),
      );
      expect(managedOpens).toHaveLength(1);
    } finally {
      if (prevMode === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE;
      else process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE = prevMode;
      if (prevHost === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST;
      else process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST = prevHost;
      if (prevPort === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT;
      else process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT = prevPort;
      if (prevCacheRoot === undefined) delete process.env.TERMFORGE_APP_MODEL_CACHE_ROOT;
      else process.env.TERMFORGE_APP_MODEL_CACHE_ROOT = prevCacheRoot;
      if (prevLocalDir !== undefined) process.env.TERMFORGE_LOCAL_MODEL_DIR = prevLocalDir;
    }
  });

  it('falls back to bounded reconnect and a single delayed status check if the SSE stream disconnects unexpectedly', async () => {
    vi.useFakeTimers();
    try {
      const { manifest } = await createSyntheticFixture();
      let subscribeAttempts = 0;
      let statusCalls = 0;

      const ctrl = new LocalModelInstallationController({
        manifest,
        cacheEnv: {
          isSecureContext: true,
          cacheStorage: new CountingCacheStorage(),
          subtle: globalThis.crypto.subtle,
        },
        localHostBridge: {
          isLoopbackContextSupported: () => true,
          fetchStatus: async () => {
            statusCalls += 1;
            if (statusCalls === 1) {
              return {
                loopbackHostEnabled: true,
                activeSource: null,
                managedSource: null,
                managedInstall: {
                  status: 'downloading',
                  currentFilePath: 'config.json',
                  downloadedBytes: 5,
                  verifiedBytes: 0,
                  verifiedFiles: [],
                  missingOrInvalidFiles: manifest.assets.map((a) => a.path),
                  errorCode: null,
                  errorMessage: null,
                },
              };
            }
            return {
              loopbackHostEnabled: true,
              activeSource: {
                kind: 'managed-local-dir',
                label: 'Managed local installation (TermForge app cache)',
                readOnly: false,
                verifiedFiles: manifest.assets.map((a) => a.path),
                verifiedBytes: manifest.totalRequiredBytes,
                totalBytesRequired: manifest.totalRequiredBytes,
              },
              managedSource: {
                exists: true,
                complete: true,
                verifiedFiles: manifest.assets.map((a) => a.path),
                missingOrInvalidFiles: [],
                verifiedBytes: manifest.totalRequiredBytes,
                errorCode: null,
                errorMessage: null,
              },
              managedInstall: {
                status: 'installed',
                currentFilePath: null,
                downloadedBytes: manifest.totalRequiredBytes,
                verifiedBytes: manifest.totalRequiredBytes,
                verifiedFiles: manifest.assets.map((a) => a.path),
                missingOrInvalidFiles: [],
                errorCode: null,
                errorMessage: null,
              },
            };
          },
          fetchAssetBytes: async () => ({
            ok: false,
            errorCode: 'ASSET_MISSING',
            errorMessage: 'Missing',
          }),
          subscribeManagedProgress: ({ onError }) => {
            subscribeAttempts += 1;
            queueMicrotask(() => onError?.(new Error('stream dropped')));
            return () => {};
          },
        },
      });

      const initial = await ctrl.initializeCheck();
      expect(initial.status).toBe('downloading');
      expect(statusCalls).toBe(1);
      expect(subscribeAttempts).toBe(1);

      // Flush initial disconnect + 2 bounded reconnect attempts + 1 delayed fallback status check
      await vi.advanceTimersByTimeAsync(2000);

      // 1 initial attempt + 2 bounded retries = 3 total stream attempts, then 1 fallback status check
      expect(subscribeAttempts).toBe(3);
      expect(statusCalls).toBe(2);
      expect(ctrl.getInstallState().status).toBe('files-installed');
      ctrl.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds queued SSE snapshots under backpressure for slow clients while preserving terminal state delivery', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const fakeHome = await makeTempDir('tf-backpressure-home-');
    const appCacheRoot = await makeTempDir('tf-backpressure-cache-');

    let releaseFirstChunk!: () => void;
    const firstChunkGate = new Promise<void>((resolve) => {
      releaseFirstChunk = resolve;
    });

    const installer = new ManagedLocalDiskInstaller({
      manifest,
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        const bytes = payloadsByPath.get(rel)!.slice();
        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            if (rel === 'config.json') {
              await firstChunkGate;
            }
            // Emit 1-byte chunks to generate many progress transitions (> maxQueueSize)
            for (let i = 0; i < bytes.byteLength; i += 4) {
              controller.enqueue(bytes.slice(i, Math.min(i + 4, bytes.byteLength)));
            }
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-length': String(bytes.byteLength) },
        });
      },
    });

    let totalInstallerTransitions = 0;
    const unsubCounter = installer.subscribe(() => {
      totalInstallerTransitions += 1;
    });

    const installPromise = installer.startInstallOrRepair();
    await waitForCondition(() => installer.getState().status === 'downloading');

    // Open a slow client with a small bounded queue (maxQueueSize = 2) and DO NOT read yet
    const slowRes = createManagedProgressStreamResponse(installer, undefined, {
      maxQueueSize: 2,
    });
    expect(installer.getListenerCount()).toBe(2);

    // Let the entire download run to completion while slowRes is unread (backpressured)
    releaseFirstChunk();
    const finalState = await installPromise;
    expect(finalState.status).toBe('installed');
    expect(totalInstallerTransitions).toBeGreaterThan(10);

    // Listener must be detached immediately once terminal state is queued, even before slow client drains
    expect(installer.getListenerCount()).toBe(1);
    unsubCounter();
    expect(installer.getListenerCount()).toBe(0);

    // Now drain the slow client and verify bounded frame count and guaranteed terminal delivery
    const reader = slowRes.body!.getReader();
    const decoder = new TextDecoder();
    const frames: ManagedDiskInstallState[] = [];
    let raw = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    reader.releaseLock();

    for (const part of raw.split('\n\n')) {
      const dataLine = part
        .split('\n')
        .find((line) => line.startsWith('data:'));
      if (dataLine) {
        frames.push(JSON.parse(dataLine.slice(5).trim()) as ManagedDiskInstallState);
      }
    }

    // At most 1 initial frame + 2 queued frames = 3 frames despite >10 installer transitions
    expect(frames.length).toBeLessThanOrEqual(3);
    expect(frames[0]?.status).toBe('downloading');
    expect(frames[frames.length - 1]?.status).toBe('installed');
  });

  it('isolates fast, slow, and aborting concurrent SSE clients and enforces maxConcurrentStreams with 429', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const fakeHome = await makeTempDir('tf-multi-home-');
    const appCacheRoot = await makeTempDir('tf-multi-cache-');

    let releaseDownload!: () => void;
    const downloadGate = new Promise<void>((resolve) => {
      releaseDownload = resolve;
    });

    const installer = new ManagedLocalDiskInstaller({
      manifest,
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        const bytes = payloadsByPath.get(rel)!.slice();
        if (rel === 'config.json') {
          await downloadGate;
        }
        return new Response(bytes, { status: 200 });
      },
    });

    const installPromise = installer.startInstallOrRepair();
    await waitForCondition(() => installer.getState().status === 'downloading');

    const fastRes = createManagedProgressStreamResponse(installer, undefined, {
      maxQueueSize: 8,
      maxConcurrentStreams: 3,
    });
    const slowRes = createManagedProgressStreamResponse(installer, undefined, {
      maxQueueSize: 2,
      maxConcurrentStreams: 3,
    });
    const abortController = new AbortController();
    const abortingRes = createManagedProgressStreamResponse(
      installer,
      abortController.signal,
      {
        maxQueueSize: 4,
        maxConcurrentStreams: 3,
      },
    );
    expect(installer.getListenerCount()).toBe(3);

    // 4th concurrent active client exceeds maxConcurrentStreams=3 -> HTTP 429 with no-store headers
    const rejectedRes = createManagedProgressStreamResponse(installer, undefined, {
      maxConcurrentStreams: 3,
    });
    expect(rejectedRes.status).toBe(429);
    for (const [key, value] of Object.entries(LOCAL_MODEL_NO_STORE_HEADERS)) {
      expect(rejectedRes.headers.get(key)).toBe(value);
    }

    // Start fast client reading immediately
    const fastFramesPromise = fastRes.text();

    // Abort 3rd client mid-download -> decrements listener count and closes immediately
    abortController.abort('CLIENT_GONE');
    expect(installer.getListenerCount()).toBe(2);
    await abortingRes.text();

    // Release download: fast client finishes without waiting on unread slow client
    releaseDownload();
    const [finalState, fastText] = await Promise.all([
      installPromise,
      fastFramesPromise,
    ]);
    expect(finalState.status).toBe('installed');
    expect(fastText).toContain('"status":"installed"');
    expect(installer.getListenerCount()).toBe(0);

    // Slow client still receives terminal installed state when it drains later
    const slowText = await slowRes.text();
    expect(slowText).toContain('"status":"installed"');
  });

  it('closes server SSE streams cleanly on terminal cancelled and error states with zero leaked listeners', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();

    // 1. Error terminal state
    {
      const fakeHome = await makeTempDir('tf-term-err-home-');
      const appCacheRoot = await makeTempDir('tf-term-err-cache-');
      let releaseFail!: () => void;
      const failGate = new Promise<void>((resolve) => {
        releaseFail = resolve;
      });

      const installer = new ManagedLocalDiskInstaller({
        manifest,
        homedir: fakeHome,
        env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
        fetchFn: async () => {
          await failGate;
          return new Response('Service Unavailable', { status: 503 });
        },
      });

      const installPromise = installer.startInstallOrRepair();
      await waitForCondition(() => installer.getState().status === 'downloading');

      const streamRes = createManagedProgressStreamResponse(installer);
      expect(installer.getListenerCount()).toBe(1);

      releaseFail();
      const [finalState, streamText] = await Promise.all([
        installPromise,
        streamRes.text(),
      ]);
      expect(finalState.status).toBe('error');
      expect(streamText).toContain('"status":"error"');
      expect(installer.getListenerCount()).toBe(0);
    }

    // 2. Cancelled terminal state
    {
      const fakeHome = await makeTempDir('tf-term-cancel-home-');
      const appCacheRoot = await makeTempDir('tf-term-cancel-cache-');
      const installer = new ManagedLocalDiskInstaller({
        manifest,
        homedir: fakeHome,
        env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
        fetchFn: async (url, init) => {
          const rel = url.slice(manifest.resolveBaseUrl.length + 1);
          const bytes = payloadsByPath.get(rel)!.slice();
          await new Promise<void>((resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true },
            );
          });
          return new Response(bytes, { status: 200 });
        },
      });

      const installPromise = installer.startInstallOrRepair();
      await waitForCondition(() => installer.getState().status === 'downloading');

      const streamRes = createManagedProgressStreamResponse(installer);
      expect(installer.getListenerCount()).toBe(1);

      const cancelPromise = installer.cancel();
      const [, cancelledState, streamText] = await Promise.all([
        installPromise,
        cancelPromise,
        streamRes.text(),
      ]);
      expect(cancelledState.status).toBe('cancelled');
      expect(installer.getState().status).toBe('cancelled');
      expect(streamText).toContain('"status":"cancelled"');
      expect(installer.getListenerCount()).toBe(0);
    }
  });

  it('rejects malformed progress payloads in parseManagedInstallProgress and SSE stream instead of coercing values', async () => {
    const validBase = {
      status: 'downloading',
      currentFilePath: 'config.json',
      downloadedBytes: 100,
      verifiedBytes: 50,
      totalBytesRequired: 200,
      verifiedFiles: ['config.json'],
      missingOrInvalidFiles: ['README.md'],
      errorCode: null,
      errorMessage: null,
    };

    expect(parseManagedInstallProgress(validBase)).toEqual({
      status: 'downloading',
      currentFilePath: 'config.json',
      downloadedBytes: 100,
      verifiedBytes: 50,
      verifiedFiles: ['config.json'],
      missingOrInvalidFiles: ['README.md'],
      errorCode: null,
      errorMessage: null,
    });

    // Reject invalid/missing statuses (must NOT coerce to 'idle')
    expect(parseManagedInstallProgress({ ...validBase, status: 'bogus' })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, status: '' })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, status: 42 })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, status: undefined })).toBeNull();

    // Reject non-finite, negative, fractional, string, or missing numeric fields
    for (const badNum of [NaN, Infinity, -Infinity, -1, 1.5, '100', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
      expect(
        parseManagedInstallProgress({ ...validBase, downloadedBytes: badNum }),
      ).toBeNull();
      expect(
        parseManagedInstallProgress({ ...validBase, verifiedBytes: badNum }),
      ).toBeNull();
    }
    expect(
      parseManagedInstallProgress({ ...validBase, verifiedBytes: 250, totalBytesRequired: 200 }),
    ).toBeNull();

    // Reject malformed arrays, nullable strings, and non-object roots
    expect(parseManagedInstallProgress({ ...validBase, verifiedFiles: 'config.json' })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, verifiedFiles: [123] })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, missingOrInvalidFiles: null })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, currentFilePath: 123 })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, errorCode: {} })).toBeNull();
    expect(parseManagedInstallProgress({ ...validBase, errorMessage: true })).toBeNull();
    expect(parseManagedInstallProgress(null)).toBeNull();
    expect(parseManagedInstallProgress([])).toBeNull();
    expect(parseManagedInstallProgress('downloading')).toBeNull();

    // Verify SSE bridge ignores comment frames and rejects malformed data frames via onError without calling onProgress
    const enc = new TextEncoder();
    const receivedProgress: LocalHostManagedInstallProgress[] = [];
    const receivedErrors: Error[] = [];
    let closedWithoutError = false;

    const bridge = createFetchLocalHostBridge({
      isLoopback: () => true,
      fetchFn: async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(enc.encode(': keep-alive\n\n'));
            controller.enqueue(
              enc.encode(
                `event: progress\ndata: ${JSON.stringify({
                  ...validBase,
                  status: 'corrupted-status',
                })}\n\n`,
              ),
            );
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream; charset=utf-8' },
        });
      },
    });

    const unsubscribe = bridge.subscribeManagedProgress!({
      onProgress: (p) => receivedProgress.push(p),
      onError: (err) => receivedErrors.push(err),
      onClose: () => {
        closedWithoutError = true;
      },
    });

    await waitForCondition(() => receivedErrors.length === 1);
    expect(receivedProgress).toHaveLength(0);
    expect(receivedErrors[0]?.message).toContain('Malformed');
    expect(closedWithoutError).toBe(false);
    unsubscribe();
  });

  it('enforces all loopback guard checks and LOCAL_MODEL_NO_STORE_HEADERS on 403 and 200 progress responses', async () => {
    const prevMode = process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE;
    const prevHost = process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST;
    const prevPort = process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT;
    process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE = 'true';
    process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST = '127.0.0.1';
    process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT = '3000';

    try {
      const rejectedCases: Array<{ readonly label: string; readonly headers: Record<string, string> }> = [
        {
          label: 'cross-site sec-fetch-site',
          headers: {
            host: '127.0.0.1:3000',
            'sec-fetch-site': 'cross-site',
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          },
        },
        {
          label: 'untrusted origin',
          headers: {
            host: '127.0.0.1:3000',
            origin: 'https://evil.example',
            'sec-fetch-site': 'same-origin',
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          },
        },
        {
          label: 'forwarded proxy header',
          headers: {
            host: '127.0.0.1:3000',
            forwarded: 'for=198.51.100.1;proto=https',
            'sec-fetch-site': 'same-origin',
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          },
        },
      ];

      for (const tc of rejectedCases) {
        const res = await getProgressRoute(
          new NextRequest('http://127.0.0.1:3000/api/local-model/progress', {
            headers: new Headers(tc.headers),
          }),
        );
        expect(res.status, tc.label).toBe(403);
        for (const [key, value] of Object.entries(LOCAL_MODEL_NO_STORE_HEADERS)) {
          expect(res.headers.get(key), `${tc.label} header ${key}`).toBe(value);
        }
      }

      const okRes = await getProgressRoute(
        new NextRequest('http://127.0.0.1:3000/api/local-model/progress', {
          headers: new Headers({
            host: '127.0.0.1:3000',
            'sec-fetch-site': 'same-origin',
            [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
          }),
        }),
      );
      expect(okRes.status).toBe(200);
      for (const [key, value] of Object.entries(LOCAL_MODEL_NO_STORE_HEADERS)) {
        expect(okRes.headers.get(key), `200 header ${key}`).toBe(value);
      }
      expect(okRes.headers.get('content-type')).toBe(
        'text/event-stream; charset=utf-8',
      );
      expect(okRes.headers.get('x-accel-buffering')).toBe('no');
      await okRes.text();
    } finally {
      if (prevMode === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE;
      else process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE = prevMode;
      if (prevHost === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST;
      else process.env.TERMFORGE_LOCAL_MODEL_BIND_HOST = prevHost;
      if (prevPort === undefined) delete process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT;
      else process.env.TERMFORGE_LOCAL_MODEL_BIND_PORT = prevPort;
    }
  });

  it('recovers via SSE reconnect after a transient disconnect and reconciles once on terminal completion', async () => {
    vi.useFakeTimers();
    try {
      const { manifest } = await createSyntheticFixture();
      let subscribeAttempts = 0;
      let statusCalls = 0;
      let secondStreamOnProgress: ((p: LocalHostManagedInstallProgress) => void) | null = null;

      const ctrl = new LocalModelInstallationController({
        manifest,
        cacheEnv: {
          isSecureContext: true,
          cacheStorage: new CountingCacheStorage(),
          subtle: globalThis.crypto.subtle,
        },
        localHostBridge: {
          isLoopbackContextSupported: () => true,
          fetchStatus: async () => {
            statusCalls += 1;
            if (statusCalls === 1) {
              return {
                loopbackHostEnabled: true,
                activeSource: null,
                managedSource: null,
                managedInstall: {
                  status: 'downloading',
                  currentFilePath: 'config.json',
                  downloadedBytes: 10,
                  verifiedBytes: 0,
                  verifiedFiles: [],
                  missingOrInvalidFiles: manifest.assets.map((a) => a.path),
                  errorCode: null,
                  errorMessage: null,
                },
              };
            }
            return {
              loopbackHostEnabled: true,
              activeSource: {
                kind: 'managed-local-dir',
                label: 'Managed local installation (TermForge app cache)',
                readOnly: false,
                verifiedFiles: manifest.assets.map((a) => a.path),
                verifiedBytes: manifest.totalRequiredBytes,
                totalBytesRequired: manifest.totalRequiredBytes,
              },
              managedSource: {
                exists: true,
                complete: true,
                verifiedFiles: manifest.assets.map((a) => a.path),
                missingOrInvalidFiles: [],
                verifiedBytes: manifest.totalRequiredBytes,
                errorCode: null,
                errorMessage: null,
              },
              managedInstall: {
                status: 'installed',
                currentFilePath: null,
                downloadedBytes: manifest.totalRequiredBytes,
                verifiedBytes: manifest.totalRequiredBytes,
                verifiedFiles: manifest.assets.map((a) => a.path),
                missingOrInvalidFiles: [],
                errorCode: null,
                errorMessage: null,
              },
            };
          },
          fetchAssetBytes: async () => ({
            ok: false,
            errorCode: 'ASSET_MISSING',
            errorMessage: 'Missing',
          }),
          subscribeManagedProgress: ({ onProgress, onClose }) => {
            subscribeAttempts += 1;
            if (subscribeAttempts === 1) {
              // Simulate unexpected premature close on first connection
              queueMicrotask(() => onClose?.());
            } else {
              secondStreamOnProgress = onProgress;
            }
            return () => {};
          },
        },
      });

      const initial = await ctrl.initializeCheck();
      expect(initial.status).toBe('downloading');
      expect(statusCalls).toBe(1);
      expect(subscribeAttempts).toBe(1);

      // Advance past first reconnect backoff (250ms)
      await vi.advanceTimersByTimeAsync(300);
      expect(subscribeAttempts).toBe(2);
      expect(statusCalls).toBe(1);
      expect(secondStreamOnProgress).not.toBeNull();

      // Deliver active progress on reconnected stream (still zero extra status polls)
      secondStreamOnProgress!({
        status: 'validating',
        currentFilePath: 'onnx/model_q4.onnx_data',
        downloadedBytes: manifest.totalRequiredBytes,
        verifiedBytes: 80,
        verifiedFiles: ['config.json', 'onnx/model_q4.onnx'],
        missingOrInvalidFiles: ['onnx/model_q4.onnx_data', 'README.md'],
        errorCode: null,
        errorMessage: null,
      });
      expect(ctrl.getInstallState().status).toBe('validating');
      expect(statusCalls).toBe(1);

      // Deliver terminal installed state -> triggers single reconciliation status call
      secondStreamOnProgress!({
        status: 'installed',
        currentFilePath: null,
        downloadedBytes: manifest.totalRequiredBytes,
        verifiedBytes: manifest.totalRequiredBytes,
        verifiedFiles: manifest.assets.map((a) => a.path),
        missingOrInvalidFiles: [],
        errorCode: null,
        errorMessage: null,
      });
      await vi.advanceTimersByTimeAsync(50);
      expect(statusCalls).toBe(2);
      expect(ctrl.getInstallState().status).toBe('files-installed');
      ctrl.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
