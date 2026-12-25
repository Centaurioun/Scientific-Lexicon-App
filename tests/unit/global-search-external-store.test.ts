import React from 'react';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeGitBlobSha1Hex,
  computeSha256Hex,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import { createEmptySnapshot } from '@/domain/schema';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import * as globalSearchEngine from '@/features/global-search/global-search-engine';
import {
  createGlobalSearchStore,
  GlobalSearchProvider,
  shallowEqual,
  useGlobalSearch,
  useGlobalSearchSelector,
  useOptionalGlobalSearch,
  useOptionalGlobalSearchSelector,
  type GlobalSearchContextValue,
} from '@/features/global-search/GlobalSearchProvider';
import type { GlobalSearchInventorySources } from '@/features/global-search/global-search-types';
import {
  type BrowserModelCacheEnv,
  type CacheInstanceLike,
  type CacheResponseLike,
  type CacheStorageLike,
} from '@/features/local-model/browser-model-cache';
import { LocalModelInferenceController } from '@/features/local-model/transformers-embeddinggemma2';
import {
  DOWNLOAD_PROGRESS_THROTTLE_MS,
  LocalModelInstallationController,
  type LocalModelFetchFn,
} from '@/features/local-model/local-model-installer';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import type { LocalModelInstallState } from '@/features/local-model/local-model-types';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
}));

interface FakeStoredEntry {
  bytes: Uint8Array;
  headers: Record<string, string>;
}

class FakeCacheStorage implements CacheStorageLike {
  readonly stores = new Map<string, Map<string, FakeStoredEntry>>();

  async keys(): Promise<string[]> {
    return Array.from(this.stores.keys());
  }

  async has(cacheName: string): Promise<boolean> {
    return this.stores.has(cacheName);
  }

  async delete(cacheName: string): Promise<boolean> {
    return this.stores.delete(cacheName);
  }

  async open(cacheName: string): Promise<CacheInstanceLike> {
    let store = this.stores.get(cacheName);
    if (!store) {
      store = new Map<string, FakeStoredEntry>();
      this.stores.set(cacheName, store);
    }
    const targetStore = store;
    return {
      async match(request: string): Promise<CacheResponseLike | undefined> {
        const hit = targetStore.get(request);
        if (!hit) return undefined;
        return {
          ok: true,
          headers: {
            get(name: string) {
              return hit.headers[name.toLowerCase()] ?? null;
            },
          },
          async arrayBuffer() {
            return hit.bytes.slice().buffer;
          },
        };
      },
      async put(
        request: string,
        response: Response | CacheResponseLike,
      ): Promise<void> {
        const buf = await response.arrayBuffer();
        const headers: Record<string, string> = {};
        if (response.headers && 'forEach' in response.headers) {
          (response.headers as Headers).forEach((v, k) => {
            headers[k.toLowerCase()] = v;
          });
        }
        targetStore.set(request, { bytes: new Uint8Array(buf), headers });
      },
      async delete(request: string): Promise<boolean> {
        return targetStore.delete(request);
      },
    };
  }
}

function makeSourcesOverride(): GlobalSearchInventorySources {
  return {
    librarySnapshot: createEmptySnapshot('00000000-0000-4000-8000-000000000001'),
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
}

function renderWithProviders(
  child: React.ReactNode,
  options: { initialOpen?: boolean } = {},
): string {
  const installer = new LocalModelInstallationController({ localHostBridge: null });
  const inference = new LocalModelInferenceController(installer);
  return renderToStaticMarkup(
    React.createElement(
      UiLocaleProvider,
      null,
      React.createElement(LocalModelProvider, {
        controller: installer,
        inferenceController: inference,
        children: React.createElement(
          DocumentContextProvider,
          null,
          React.createElement(
            GlobalSearchProvider,
            {
              initialOpen: options.initialOpen ?? false,
              sourcesOverride: makeSourcesOverride(),
            },
            child,
          ),
        ),
      }),
    ),
  );
}

describe('GlobalSearchProvider external store, selectors, isOpen gating, and download throttling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shallowEqual compares primitives, NaN, arrays, and plain objects accurately', () => {
    expect(shallowEqual(1, 1)).toBe(true);
    expect(shallowEqual(Number.NaN, Number.NaN)).toBe(true);
    expect(shallowEqual('a', 'b')).toBe(false);
    expect(shallowEqual(null, {})).toBe(false);
    expect(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'x' })).toBe(true);
    expect(shallowEqual({ a: 1, b: 'x' }, { a: 1, b: 'y' })).toBe(false);
    expect(shallowEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(shallowEqual([1, 2], [1, 2])).toBe(true);
    expect(shallowEqual([1, 2], [1, 3])).toBe(false);
    expect(shallowEqual([1, 2], [1])).toBe(false);
  });

  it('skips executeGlobalSearch while isOpen is false and runs it when isOpen is true', () => {
    const spy = vi.spyOn(globalSearchEngine, 'executeGlobalSearch');

    renderWithProviders(React.createElement('div', null, 'closed'), {
      initialOpen: false,
    });
    expect(spy).toHaveBeenCalledTimes(0);

    renderWithProviders(React.createElement('div', null, 'open'), {
      initialOpen: true,
    });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('supports single-field, multi-field shallow-equal, and legacy full-snapshot selectors during SSR without warnings', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    function MultiFieldConsumer() {
      const slice = useGlobalSearchSelector((s) => ({
        isOpen: s.isOpen,
        pendingFocusIntent: s.pendingFocusIntent,
        consumeFocusIntent: s.consumeFocusIntent,
        registerUnsavedGuard: s.registerUnsavedGuard,
      }));
      const optionalSlice = useOptionalGlobalSearchSelector((s) => ({
        isOpen: s.isOpen,
        navigateFromShell: s.navigateFromShell,
      }));
      const full = useGlobalSearch();
      const optionalFull = useOptionalGlobalSearch();
      return React.createElement(
        'div',
        {
          'data-open': String(slice.isOpen),
          'data-optional-open': String(optionalSlice?.isOpen),
          'data-full-open': String(full.isOpen),
          'data-optional-full': String(optionalFull !== null),
          'data-has-fns': String(
            typeof slice.consumeFocusIntent === 'function' &&
              typeof slice.registerUnsavedGuard === 'function' &&
              typeof optionalSlice?.navigateFromShell === 'function',
          ),
        },
        'ok',
      );
    }

    const html = renderWithProviders(React.createElement(MultiFieldConsumer), {
      initialOpen: false,
    });
    expect(html).toContain('data-open="false"');
    expect(html).toContain('data-optional-open="false"');
    expect(html).toContain('data-full-open="false"');
    expect(html).toContain('data-optional-full="true"');
    expect(html).toContain('data-has-fns="true"');

    // Optional selector outside provider returns null cleanly
    function OutsideConsumer() {
      const value = useOptionalGlobalSearchSelector((s) => ({
        isOpen: s.isOpen,
      }));
      return React.createElement('span', null, value === null ? 'null' : 'present');
    }
    expect(renderToStaticMarkup(React.createElement(OutsideConsumer))).toBe(
      '<span>null</span>',
    );

    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('createGlobalSearchStore skips Object.is publishes and safely cleans up unsubscribed listeners', () => {
    const snap1 = { isOpen: false, query: '' } as unknown as GlobalSearchContextValue;
    const snap2 = { isOpen: true, query: 'alpha' } as unknown as GlobalSearchContextValue;
    const snap3 = { isOpen: true, query: 'beta' } as unknown as GlobalSearchContextValue;

    const store = createGlobalSearchStore(snap1);
    expect(store.getSnapshot()).toBe(snap1);

    let countA = 0;
    let countB = 0;
    let unsubA: (() => void) | null = null;
    unsubA = store.subscribe(() => {
      countA += 1;
      // Unsubscribing during publish must not skip sibling listeners
      unsubA?.();
    });
    const unsubB = store.subscribe(() => {
      countB += 1;
    });

    // Publishing identical snapshot is a no-op
    store.publish(snap1);
    expect(countA).toBe(0);
    expect(countB).toBe(0);

    // Publishing snap2 notifies both A and B; A unsubscribes itself
    store.publish(snap2);
    expect(store.getSnapshot()).toBe(snap2);
    expect(countA).toBe(1);
    expect(countB).toBe(1);

    // Publishing snap3 notifies only B
    store.publish(snap3);
    expect(store.getSnapshot()).toBe(snap3);
    expect(countA).toBe(1);
    expect(countB).toBe(2);

    // After unsubscribing B, further publishes notify nobody
    unsubB();
    store.publish(snap1);
    expect(countA).toBe(1);
    expect(countB).toBe(2);
  });

  it('renderToString produces deterministic SSR markup with selector hooks and zero warnings', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    function SsrConsumer() {
      const slice = useGlobalSearchSelector((s) => ({
        isOpen: s.isOpen,
        query: s.query,
      }));
      return React.createElement(
        'div',
        { 'data-ssr-open': String(slice.isOpen), 'data-ssr-query': slice.query },
        'ssr-ok',
      );
    }

    const installer = new LocalModelInstallationController({ localHostBridge: null });
    const inference = new LocalModelInferenceController(installer);
    const html = renderToString(
      React.createElement(
        UiLocaleProvider,
        null,
        React.createElement(LocalModelProvider, {
          controller: installer,
          inferenceController: inference,
          children: React.createElement(
            DocumentContextProvider,
            null,
            React.createElement(
              GlobalSearchProvider,
              {
                initialOpen: false,
                sourcesOverride: makeSourcesOverride(),
              },
              React.createElement(SsrConsumer),
            ),
          ),
        }),
      ),
    );

    expect(html).toContain('data-ssr-open="false"');
    expect(html).toContain('data-ssr-query=""');
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('throttles LocalModelInstallationController streaming download progress to >= 100 ms intervals while guaranteeing the final byte count', async () => {
    const enc = new TextEncoder();
    const configBytes = enc.encode('{"model_type":"embedding_gemma2","dim":768}');
    const onnxGraphBytes = enc.encode('SYNTHETIC_Q4_ONNX_GRAPH_REF_model_q4.onnx_data');
    const readmeBytes = enc.encode('---\nlicense: apache-2.0\n---\n# Synthetic');
    // Stream onnx/model_q4.onnx_data (160 bytes) in 20 chunks of 8 bytes.
    const streamedBytes = 160;
    const onnxDataBytes = new Uint8Array(streamedBytes);
    for (let i = 0; i < streamedBytes; i += 1) {
      onnxDataBytes[i] = (i * 13 + 7) & 0xff;
    }

    const files = [
      {
        path: 'config.json',
        role: 'runtime' as const,
        storageKind: 'git-blob' as const,
        bytes: configBytes,
        contentType: 'application/json',
        description: 'Synthetic config',
      },
      {
        path: 'onnx/model_q4.onnx',
        role: 'runtime' as const,
        storageKind: 'lfs' as const,
        bytes: onnxGraphBytes,
        contentType: 'application/octet-stream',
        description: 'Synthetic Q4 graph',
      },
      {
        path: 'onnx/model_q4.onnx_data',
        role: 'runtime' as const,
        storageKind: 'lfs' as const,
        bytes: onnxDataBytes,
        contentType: 'application/octet-stream',
        externalDataFor: 'onnx/model_q4.onnx',
        description: 'Synthetic streamed weights',
      },
      {
        path: 'README.md',
        role: 'provenance' as const,
        storageKind: 'git-blob' as const,
        bytes: readmeBytes,
        contentType: 'text/markdown; charset=utf-8',
        description: 'Synthetic README provenance',
      },
    ];

    const assets: LocalModelManifest['assets'] = [];
    const payloadsByPath = new Map<string, Uint8Array>();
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

    const revision = '0123456789abcdef0123456789abcdef01234567';
    const manifest: LocalModelManifest = {
      manifestVersion: 'fc04-local-model-v1',
      modelId: 'synthetic-throttle-model-q4',
      displayName: 'Synthetic Throttle Model',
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
      verificationMethod: 'Synthetic unit test fixture',
      provenanceVerifiedIso: '2026-12-03T18:00:00Z',
      license: {
        spdxId: 'Apache-2.0',
        declaredInFiles: ['README.md'],
        licenseFileInPinnedRepo: false,
        upstreamBaseModel: 'google/embeddinggemma-2',
        upstreamLicenseUrl: 'https://ai.google.dev/gemma/docs/gemma_4_license',
        note: 'Synthetic fixture.',
      },
      assets,
    };

    let fakeNow = 1_000;
    vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);

    // 20 chunks of 8 bytes each for onnx/model_q4.onnx_data:
    // - Chunks 0..9 arrive at t = 1000..1045 (every 5ms -> only chunk 0 should emit)
    // - Chunk 10 arrives at t = 1110 (+110ms since t=1000 -> should emit)
    // - Chunks 11..18 arrive at t = 1115..1150 (every 5ms -> suppressed)
    // - Chunk 19 (final byte 160) arrives at t = 1155 (<100ms since t=1110, but final -> MUST emit)
    const chunkSize = 8;
    const chunkCount = streamedBytes / chunkSize;
    const fetchFn: LocalModelFetchFn = async (input) => {
      const entry = manifest.assets.find((a) =>
        input.endsWith(`/${a.path}`) || input.includes(`/${a.path}?`),
      );
      if (!entry) {
        return new Response('Not Found', { status: 404 });
      }
      const bytes = payloadsByPath.get(entry.path)!;
      if (entry.path !== 'onnx/model_q4.onnx_data') {
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: {
            'content-type': entry.contentType,
            'content-length': String(bytes.byteLength),
          },
        });
      }
      let index = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (index >= chunkCount) {
            controller.close();
            return;
          }
          if (index === 0) {
            fakeNow = 1_000;
          } else if (index < 10) {
            fakeNow += 5;
          } else if (index === 10) {
            fakeNow = 1_110;
          } else {
            fakeNow += 5;
          }
          const start = index * chunkSize;
          controller.enqueue(bytes.slice(start, start + chunkSize));
          index += 1;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          'content-type': entry.contentType,
          'content-length': String(bytes.byteLength),
        },
      });
    };

    const cacheStorage = new FakeCacheStorage();
    const env: BrowserModelCacheEnv = {
      cacheStorage,
      storageManager: {
        estimate: async () => ({ quota: 64 * 1024 * 1024, usage: 0 }),
      },
      subtle: globalThis.crypto.subtle,
      isSecureContext: true,
    };

    const controller = new LocalModelInstallationController({
      manifest,
      cacheEnv: env,
      fetchFn,
      localHostBridge: null,
    });

    const dataDownloadingStates: LocalModelInstallState[] = [];
    const unsub = controller.subscribe((state) => {
      if (
        state.status === 'downloading' &&
        state.currentFilePath === 'onnx/model_q4.onnx_data'
      ) {
        dataDownloadingStates.push(state);
      }
    });

    const finalState = await controller.installOrRepair({ mode: 'install' });
    unsub();

    expect(finalState.errorMessage).toBeNull();
    expect(finalState.status).toBe('files-installed');
    expect(finalState.verifiedBytes).toBe(manifest.totalRequiredBytes);
    expect(DOWNLOAD_PROGRESS_THROTTLE_MS).toBe(100);

    // For onnx/model_q4.onnx_data (verifiedBytes before it = config + onnxGraph):
    // 20 chunks of 8 bytes are throttled to only 3 stream progress emissions
    // (initial chunk, first chunk after >= 100 ms elapsed, and guaranteed final byte count):
    const priorVerified = configBytes.byteLength + onnxGraphBytes.byteLength;
    const relativeBytes = dataDownloadingStates.map(
      (s) => s.downloadedBytes - priorVerified,
    );
    expect(relativeBytes).toEqual([0, 8, 80, 160]);
  });
});
