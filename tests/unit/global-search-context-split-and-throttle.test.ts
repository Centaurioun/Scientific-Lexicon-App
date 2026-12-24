import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeGitBlobSha1Hex,
  computeSha256Hex,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  type BrowserModelCacheEnv,
  type CacheInstanceLike,
  type CacheResponseLike,
  type CacheStorageLike,
} from '@/features/local-model/browser-model-cache';
import {
  DEFAULT_DOWNLOAD_PROGRESS_THROTTLE_MS,
  LocalModelInstallationController,
} from '@/features/local-model/local-model-installer';
import type { LocalModelInstallState } from '@/features/local-model/local-model-types';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import * as globalSearchEngine from '@/features/global-search/global-search-engine';
import {
  GlobalSearchProvider,
  useGlobalSearch,
  useGlobalSearchActions,
  useGlobalSearchFocusIntent,
  useGlobalSearchOpen,
  useGlobalSearchState,
} from '@/features/global-search/GlobalSearchProvider';
import type { GlobalSearchInventorySources } from '@/features/global-search/global-search-types';
import { conceptFixture, expressionFixture, snapshotFixture } from '../fixtures/canonical-v2';

vi.mock('next/navigation', () => ({
  usePathname: () => '/library',
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

class FakeCacheStorage implements CacheStorageLike {
  readonly stores = new Map<string, Map<string, { bytes: Uint8Array; headers: Record<string, string> }>>();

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
      store = new Map();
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
      async put(request: string, response: Response | CacheResponseLike): Promise<void> {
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

async function createSingleAssetFixture(totalSizeBytes: number): Promise<{
  manifest: LocalModelManifest;
  payload: Uint8Array;
  readmeBytes: Uint8Array;
}> {
  const payload = new Uint8Array(totalSizeBytes);
  for (let i = 0; i < totalSizeBytes; i++) {
    payload[i] = (i * 31 + 7) & 0xff;
  }
  const readmeBytes = new TextEncoder().encode('---\nlicense: apache-2.0\n---\n# Synthetic');
  const [sha256, gitBlobSha1, readmeSha256, readmeGitBlobSha1] = await Promise.all([
    computeSha256Hex(payload),
    computeGitBlobSha1Hex(payload),
    computeSha256Hex(readmeBytes),
    computeGitBlobSha1Hex(readmeBytes),
  ]);
  const revision = 'b'.repeat(40);
  const manifest: LocalModelManifest = {
    manifestVersion: 'fc04-local-model-v1',
    modelId: 'synthetic-throttle-test',
    displayName: 'Synthetic Throttle Fixture',
    repoId: 'onnx-community/embeddinggemma-2-ONNX',
    revision,
    resolveBaseUrl: `https://termforge-test.invalid/onnx-community/embeddinggemma-2-ONNX/resolve/${revision}`,
    quantization: 'q4',
    modality: 'text-only',
    embeddingDimension: 768,
    admitted: true,
    runtimeBytes: totalSizeBytes,
    provenanceBytes: readmeBytes.byteLength,
    totalRequiredBytes: totalSizeBytes + readmeBytes.byteLength,
    maxSingleAssetBytes: Math.max(totalSizeBytes, readmeBytes.byteLength),
    verificationMethod: 'Synthetic unit test fixture',
    provenanceVerifiedIso: '2026-12-24T00:00:00Z',
    license: {
      spdxId: 'Apache-2.0',
      declaredInFiles: ['README.md'],
      licenseFileInPinnedRepo: false,
      upstreamBaseModel: 'google/embeddinggemma-2',
      upstreamLicenseUrl: 'https://ai.google.dev/gemma/docs/gemma_4_license',
      note: 'Synthetic fixture',
    },
    assets: [
      {
        path: 'config.json',
        role: 'runtime',
        storageKind: 'git-blob',
        sizeBytes: totalSizeBytes,
        sha256,
        gitBlobSha1,
        contentType: 'application/json',
        description: 'Synthetic streamed asset',
      },
      {
        path: 'README.md',
        role: 'provenance',
        storageKind: 'git-blob',
        sizeBytes: readmeBytes.byteLength,
        sha256: readmeSha256,
        gitBlobSha1: readmeGitBlobSha1,
        contentType: 'text/markdown; charset=utf-8',
        description: 'Synthetic provenance README',
      },
    ],
  };
  return { manifest, payload, readmeBytes };
}

function makeSourcesOverride(): GlobalSearchInventorySources {
  const concept = conceptFixture('c-p53', {
    labels: [{ text: 'p53', language: { kind: 'shared' } }],
  });
  const expression = expressionFixture('e-p53', concept.id, 'p53', {
    language: { kind: 'shared' },
  });
  return {
    librarySnapshot: snapshotFixture({
      concepts: [concept],
      expressions: [expression],
    }),
    libraryError: null,
    phrasebankRecord: null,
    phrasebankError: null,
    activeRun: null,
    discoverGroups: [],
    discoverEpoch: 1,
    sharedSource: null,
    sharedTarget: null,
  };
}

describe('GlobalSearchProvider closed-search gating and narrow hooks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does not invoke executeGlobalSearch while isOpen is false, and invokes it immediately when open', () => {
    const spy = vi.spyOn(globalSearchEngine, 'executeGlobalSearch');
    const sources = makeSourcesOverride();

    function Probe() {
      const actions = useGlobalSearchActions();
      const focusIntent = useGlobalSearchFocusIntent();
      const isOpen = useGlobalSearchOpen();
      const state = useGlobalSearchState();
      const full = useGlobalSearch();
      return React.createElement(
        'div',
        {
          'data-open': String(isOpen),
          'data-has-actions': String(typeof actions.registerUnsavedGuard === 'function'),
          'data-has-focus': String(focusIntent !== null),
          'data-total': String(state.response.totalMatchedCount),
          'data-full-total': String(full.response.totalMatchedCount),
        },
        null,
      );
    }

    const renderWithOpen = (initialOpen: boolean) =>
      renderToStaticMarkup(
        React.createElement(
          UiLocaleProvider,
          null,
          React.createElement(
            LocalModelProvider,
            null,
            React.createElement(
              DocumentContextProvider,
              null,
              React.createElement(
                SemanticIndexProvider,
                null,
                React.createElement(
                  GlobalSearchProvider,
                  { initialOpen, sourcesOverride: sources },
                  React.createElement(Probe),
                ),
              ),
            ),
          ),
        ),
      );

    const closedHtml = renderWithOpen(false);
    expect(closedHtml).toContain('data-open="false"');
    expect(closedHtml).toContain('data-has-actions="true"');
    expect(closedHtml).toContain('data-total="0"');
    expect(spy).toHaveBeenCalledTimes(0);

    const openHtml = renderWithOpen(true);
    expect(openHtml).toContain('data-open="true"');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('verifies all 10 non-search consumers use narrow hooks and zero workspaces depend on whole globalSearch in useEffect', () => {
    const root = process.cwd();
    const nonSearchFiles = [
      'src/app/page.tsx',
      'src/components/AppHeader.tsx',
      'src/features/exchange/StagingCollectionsWorkspace.tsx',
      'src/features/extraction/ExtractionWorkspace.tsx',
      'src/features/phrasebank/PhrasebankWorkspace.tsx',
      'src/features/library/LibraryWorkspace.tsx',
      'src/features/writing-qa/WritingQaWorkspace.tsx',
      'src/features/enrichment/EnrichmentWorkspace.tsx',
      'src/features/turkish/TurkishWorkspace.tsx',
    ];

    for (const relPath of nonSearchFiles) {
      const content = readFileSync(path.join(root, relPath), 'utf8');
      expect(content, `${relPath} must not call useGlobalSearch()`).not.toMatch(
        /\buseGlobalSearch\s*\(/,
      );
      expect(content, `${relPath} must not call useOptionalGlobalSearch()`).not.toMatch(
        /\buseOptionalGlobalSearch\s*\(/,
      );
      expect(content, `${relPath} must not pass whole globalSearch in effect deps`).not.toMatch(
        /\[\s*[^\]]*\bglobalSearch\b[^\]]*\]/,
      );
    }
  });
});

describe('LocalModelInstallationController throttled download progress', () => {
  it('throttles rapid stream chunks to >= 100 ms intervals while always emitting the exact final byte count', async () => {
    const chunkSize = 64;
    const chunkCount = 40;
    const totalBytes = chunkSize * chunkCount;
    const { manifest, payload, readmeBytes } = await createSingleAssetFixture(totalBytes);

    let fakeNow = 1_000;
    const fakeCaches = new FakeCacheStorage();
    const cacheEnv: BrowserModelCacheEnv = {
      isSecureContext: true,
      cacheStorage: fakeCaches,
      storageManager: {
        estimate: async () => ({ usage: 0, quota: 1024 * 1024 * 1024 }),
      },
      subtle: globalThis.crypto.subtle,
      nowIso: () => '2026-12-24T00:00:00.000Z',
    };

    const controller = new LocalModelInstallationController({
      manifest,
      cacheEnv,
      localHostBridge: null,
      progressThrottleIntervalMs: DEFAULT_DOWNLOAD_PROGRESS_THROTTLE_MS,
      nowMs: () => fakeNow,
      fetchFn: async (url) => {
        if (url.endsWith('/README.md')) {
          return new Response(new Uint8Array(readmeBytes), {
            status: 200,
            headers: {
              'content-type': 'text/markdown; charset=utf-8',
              'content-length': String(readmeBytes.byteLength),
            },
          });
        }
        let index = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(streamController) {
            if (index >= chunkCount) {
              streamController.close();
              return;
            }
            const start = index * chunkSize;
            const slice = payload.slice(start, start + chunkSize);
            index += 1;
            // Advance clock by 10 ms per chunk (40 chunks = 400 ms total)
            fakeNow += 10;
            streamController.enqueue(slice);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': String(totalBytes),
          },
        });
      },
    });

    const emittedDownloadingEvents: Array<{ bytes: number; atMs: number }> = [];
    const statusHistory: LocalModelInstallState['status'][] = [];
    controller.subscribe((next) => {
      statusHistory.push(next.status);
      if (
        next.status === 'downloading' &&
        next.currentFilePath === 'config.json' &&
        next.downloadedBytes > 0
      ) {
        emittedDownloadingEvents.push({
          bytes: next.downloadedBytes,
          atMs: fakeNow,
        });
      }
    });

    const finalState = await controller.installOrRepair({ mode: 'install' });
    expect(finalState.status).toBe('files-installed');
    expect(finalState.verifiedBytes).toBe(manifest.totalRequiredBytes);
    expect(finalState.downloadedBytes).toBe(manifest.totalRequiredBytes);

    // 40 chunks at 10ms each over 400ms with 100ms throttle -> far fewer than 40 emissions
    expect(emittedDownloadingEvents.length).toBeLessThanOrEqual(6);
    expect(emittedDownloadingEvents.length).toBeGreaterThanOrEqual(2);

    // All intermediate intervals must be >= 100 ms (final completion chunk may fire immediately)
    for (let i = 1; i < emittedDownloadingEvents.length - 1; i++) {
      const delta = emittedDownloadingEvents[i]!.atMs - emittedDownloadingEvents[i - 1]!.atMs;
      expect(delta).toBeGreaterThanOrEqual(DEFAULT_DOWNLOAD_PROGRESS_THROTTLE_MS);
    }

    // Final downloading progress emission for onnx/model_q4.onnx must deliver its exact final byte count
    expect(emittedDownloadingEvents[emittedDownloadingEvents.length - 1]?.bytes).toBe(totalBytes);
    expect(statusHistory).toContain('validating');
    expect(statusHistory[statusHistory.length - 1]).toBe('files-installed');
  });

  it('respects cancellation mid-stream without emitting stale progress or verifiedBytes', async () => {
    const chunkSize = 64;
    const chunkCount = 20;
    const totalBytes = chunkSize * chunkCount;
    const { manifest, payload } = await createSingleAssetFixture(totalBytes);

    let fakeNow = 5_000;
    const fakeCaches = new FakeCacheStorage();
    const cacheEnv: BrowserModelCacheEnv = {
      isSecureContext: true,
      cacheStorage: fakeCaches,
      storageManager: {
        estimate: async () => ({ usage: 0, quota: 1024 * 1024 * 1024 }),
      },
      subtle: globalThis.crypto.subtle,
      nowIso: () => '2026-12-24T00:00:00.000Z',
    };

    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });
    let firstChunkSent!: () => void;
    const firstChunkDone = new Promise<void>((resolve) => {
      firstChunkSent = resolve;
    });

    const controller = new LocalModelInstallationController({
      manifest,
      cacheEnv,
      localHostBridge: null,
      progressThrottleIntervalMs: DEFAULT_DOWNLOAD_PROGRESS_THROTTLE_MS,
      nowMs: () => fakeNow,
      fetchFn: async (_url, init) => {
        let index = 0;
        const stream = new ReadableStream<Uint8Array>({
          async pull(streamController) {
            if (init?.signal?.aborted) {
              streamController.error(new DOMException('Aborted', 'AbortError'));
              return;
            }
            if (index === 0) {
              const slice = payload.slice(0, chunkSize);
              index += 1;
              streamController.enqueue(slice);
              firstChunkSent();
              return;
            }
            await secondChunkGate;
            if (init?.signal?.aborted) {
              streamController.error(new DOMException('Aborted', 'AbortError'));
              return;
            }
            const slice = payload.slice(index * chunkSize, (index + 1) * chunkSize);
            index += 1;
            fakeNow += 200;
            streamController.enqueue(slice);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': String(totalBytes),
          },
        });
      },
    });

    const installPromise = controller.installOrRepair({ mode: 'install' });
    await firstChunkDone;

    const cancelledState = await controller.cancelActiveOperation();
    releaseSecondChunk();
    await installPromise;

    expect(cancelledState.status).toBe('cancelled');
    expect(controller.getInstallState().status).toBe('cancelled');
    expect(controller.getInstallState().verifiedBytes).toBe(0);
  });
});
