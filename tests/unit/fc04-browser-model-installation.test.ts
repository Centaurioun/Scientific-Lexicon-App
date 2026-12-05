import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import {
  PINNED_EMBEDDING_GEMMA2_MANIFEST,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
  computeGitBlobSha1Hex,
  computeSha256Hex,
  resolvePinnedAssetUrl,
  validateLocalModelManifest,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  INSTALL_MARKER_FILENAME,
  TERMFORGE_MODEL_CACHE_PREFIX,
  buildInstallMarkerCacheKey,
  getModelCacheName,
  type BrowserModelCacheEnv,
  type CacheInstanceLike,
  type CacheResponseLike,
  type CacheStorageLike,
} from '@/features/local-model/browser-model-cache';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';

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
        targetStore.set(request, {
          bytes: new Uint8Array(buf),
          headers,
        });
      },
      async delete(request: string): Promise<boolean> {
        return targetStore.delete(request);
      },
    };
  }
}

async function createSyntheticFixture(): Promise<{
  manifest: LocalModelManifest;
  payloadsByPath: Map<string, Uint8Array>;
}> {
  const enc = new TextEncoder();
  const configBytes = enc.encode('{"model_type":"embedding_gemma2","dim":768}');
  const onnxGraphBytes = enc.encode('SYNTHETIC_Q4_ONNX_GRAPH_REF_model_q4.onnx_data');
  const onnxDataBytes = enc.encode('SYNTHETIC_EXTERNAL_WEIGHT_TENSORS_DATA_BLOCK_01');
  const readmeBytes = enc.encode('---\nlicense: apache-2.0\n---\n# EmbeddingGemma 2');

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
      description: 'Synthetic Q4 external weights',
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

  const revision = 'a'.repeat(40);
  const manifest: LocalModelManifest = {
    manifestVersion: 'fc04-local-model-v1',
    modelId: 'synthetic-embeddinggemma-2-q4',
    displayName: 'Synthetic EmbeddingGemma 2 Test Fixture',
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
      note: 'Declared in README.md frontmatter; standalone LICENSE absent.',
    },
    assets,
  };

  return { manifest, payloadsByPath };
}

function makeStreamingResponse(
  bytes: Uint8Array,
  options?: { contentType?: string; contentLengthHeader?: string; status?: number },
): Response {
  const half = Math.max(1, Math.floor(bytes.byteLength / 2));
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, half));
      if (half < bytes.byteLength) {
        controller.enqueue(bytes.slice(half));
      }
      controller.close();
    },
  });
  const headers = new Headers();
  headers.set('content-type', options?.contentType ?? 'application/octet-stream');
  if (options?.contentLengthHeader !== undefined) {
    headers.set('content-length', options.contentLengthHeader);
  } else {
    headers.set('content-length', String(bytes.byteLength));
  }
  return new Response(stream, {
    status: options?.status ?? 200,
    headers,
  });
}

function makeEnv(
  cacheStorage: CacheStorageLike,
  overrides?: Partial<BrowserModelCacheEnv>,
): BrowserModelCacheEnv {
  return {
    isSecureContext: true,
    cacheStorage,
    subtle: globalThis.crypto.subtle,
    storageManager: {
      async estimate() {
        return { usage: 1_000_000, quota: 2_000_000_000 };
      },
    },
    nowIso: () => '2026-12-03T18:05:00.000Z',
    ...overrides,
  };
}

describe('FC-B03 (FC04 Part A) — Browser local model manifest, cache, installer & UI', () => {
  it('validates real production pinned manifest invariants and rejects path traversal or non-pinned URLs', () => {
    const check = validateLocalModelManifest(PINNED_EMBEDDING_GEMMA2_MANIFEST);
    expect(check).toEqual({ valid: true });
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.repoId).toBe(PINNED_EMBEDDING_REPO_ID);
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.revision).toBe(PINNED_EMBEDDING_REVISION);
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.assets).toHaveLength(9);
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.runtimeBytes).toBe(206_700_595);
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.provenanceBytes).toBe(28_720);
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.totalRequiredBytes).toBe(206_729_315);
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.license.spdxId).toBe('Apache-2.0');
    expect(PINNED_EMBEDDING_GEMMA2_MANIFEST.license.licenseFileInPinnedRepo).toBe(false);

    const extData = PINNED_EMBEDDING_GEMMA2_MANIFEST.assets.find(
      (a) => a.path === 'onnx/model_q4.onnx_data',
    );
    expect(extData?.sizeBytes).toBe(174_028_800);
    expect(extData?.externalDataFor).toBe('onnx/model_q4.onnx');

    const okUrl = resolvePinnedAssetUrl(
      PINNED_EMBEDDING_GEMMA2_MANIFEST,
      'onnx/model_q4.onnx_data',
    );
    expect(okUrl.ok).toBe(true);
    if (okUrl.ok) {
      expect(okUrl.url).toBe(
        `https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/resolve/${PINNED_EMBEDDING_REVISION}/onnx/model_q4.onnx_data`,
      );
    }

    for (const badPath of [
      '',
      '../config.json',
      'onnx/../config.json',
      '/config.json',
      'onnx\\model_q4.onnx',
      'config.json?token=leak',
      'config.json#frag',
      'https://evil.example/config.json',
      'LICENSE',
      'unlisted_extra.bin',
    ]) {
      const bad = resolvePinnedAssetUrl(PINNED_EMBEDDING_GEMMA2_MANIFEST, badPath);
      expect(bad.ok).toBe(false);
    }
  });

  it('fails closed on unadmitted, unpinned, or missing-external-data manifests', async () => {
    const { manifest } = await createSyntheticFixture();
    const cacheStorage = new FakeCacheStorage();
    let fetchCalls = 0;

    const blockedManifest: LocalModelManifest = {
      ...manifest,
      admitted: false,
      blockedReason: 'ARTIFACT_METADATA_BLOCKED: awaiting verification',
    };
    const blockedCtrl = new LocalModelInstallationController({
      manifest: blockedManifest,
      cacheEnv: makeEnv(cacheStorage),
      fetchFn: async () => {
        fetchCalls++;
        throw new Error('Must not fetch');
      },
    });
    expect(blockedCtrl.getInstallState().status).toBe('metadata-blocked');
    const res = await blockedCtrl.installOrRepair();
    expect(res.status).toBe('metadata-blocked');
    expect(fetchCalls).toBe(0);

    const unpinnedBase: LocalModelManifest = {
      ...manifest,
      resolveBaseUrl: `https://huggingface.co/${manifest.repoId}/resolve/main`,
    };
    expect(validateLocalModelManifest(unpinnedBase)).toMatchObject({
      valid: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
    });

    const missingExternalData: LocalModelManifest = {
      ...manifest,
      assets: manifest.assets.filter((a) => a.path !== 'onnx/model_q4.onnx_data'),
      runtimeBytes:
        manifest.runtimeBytes -
        manifest.assets.find((a) => a.path === 'onnx/model_q4.onnx_data')!.sizeBytes,
      totalRequiredBytes:
        manifest.totalRequiredBytes -
        manifest.assets.find((a) => a.path === 'onnx/model_q4.onnx_data')!.sizeBytes,
    };
    expect(validateLocalModelManifest(missingExternalData)).toMatchObject({
      valid: false,
      errorCode: 'ARTIFACT_METADATA_BLOCKED',
    });
  });

  it('does zero automatic fetch at startup, installs explicitly with credentials omitted, and reuses cache across reload', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const cacheStorage = new FakeCacheStorage();
    const fetchedUrls: string[] = [];
    const seenInits: Array<RequestInit | undefined> = [];

    const fetchFn = async (url: string, init?: RequestInit) => {
      fetchedUrls.push(url);
      seenInits.push(init);
      const rel = url.slice(manifest.resolveBaseUrl.length + 1);
      const payload = payloadsByPath.get(rel);
      if (!payload) return new Response('Not Found', { status: 404 });
      return makeStreamingResponse(payload);
    };

    const ctrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(cacheStorage),
      fetchFn,
    });

    // Startup cache check must make zero network calls
    const initial = await ctrl.initializeCheck();
    expect(initial.status).toBe('not-installed');
    expect(fetchedUrls).toHaveLength(0);

    // Explicit install downloads & verifies all synthetic assets
    const installed = await ctrl.installOrRepair({ mode: 'install' });
    expect(installed.status).toBe('files-installed');
    expect(installed.statusLabel).toBe('Files installed');
    expect(installed.inferenceImplemented).toBe(true);
    expect(installed.verifiedFiles).toHaveLength(manifest.assets.length);
    expect(installed.verifiedBytes).toBe(manifest.totalRequiredBytes);
    expect(fetchedUrls).toHaveLength(manifest.assets.length);
    for (const init of seenInits) {
      expect(init?.credentials).toBe('omit');
    }

    // Simulated reload: new controller inspecting same cache hits offline with zero network calls
    let reloadFetchCalls = 0;
    const reloadedCtrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(cacheStorage),
      fetchFn: async () => {
        reloadFetchCalls++;
        throw new Error('Reload inspection must not call network');
      },
    });
    const afterReload = await reloadedCtrl.initializeCheck();
    expect(afterReload.status).toBe('files-installed');
    expect(afterReload.verifiedBytes).toBe(manifest.totalRequiredBytes);
    expect(reloadFetchCalls).toBe(0);

    const readGraph = await reloadedCtrl.readValidatedAssetBytes('onnx/model_q4.onnx');
    expect(readGraph.ok).toBe(true);
    if (readGraph.ok) {
      expect(readGraph.bytes).toEqual(payloadsByPath.get('onnx/model_q4.onnx'));
    }
    expect(reloadFetchCalls).toBe(0);
  });

  it('rejects size mismatch, oversized stream, digest mismatch, opaque/HTML responses, and never marks partial download complete', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();

    // 1. Oversized stream exceeding declared sizeBytes
    {
      const cacheStorage = new FakeCacheStorage();
      const ctrl = new LocalModelInstallationController({
        manifest,
        cacheEnv: makeEnv(cacheStorage),
        fetchFn: async (url) => {
          const rel = url.slice(manifest.resolveBaseUrl.length + 1);
          if (rel === 'config.json') {
            const extra = new Uint8Array(payloadsByPath.get(rel)!.byteLength + 50);
            return new Response(
              new ReadableStream({
                start(c) {
                  c.enqueue(extra);
                  c.close();
                },
              }),
              { status: 200 },
            );
          }
          return makeStreamingResponse(payloadsByPath.get(rel)!);
        },
      });
      const res = await ctrl.installOrRepair();
      expect(res.status).toBe('error');
      expect(res.errorCode).toBe('PAYLOAD_SIZE_EXCEEDED');
      expect(res.verifiedFiles).toHaveLength(0);
    }

    // 2. Digest mismatch (same byte length, altered content)
    {
      const cacheStorage = new FakeCacheStorage();
      const ctrl = new LocalModelInstallationController({
        manifest,
        cacheEnv: makeEnv(cacheStorage),
        fetchFn: async (url) => {
          const rel = url.slice(manifest.resolveBaseUrl.length + 1);
          const orig = payloadsByPath.get(rel)!;
          if (rel === 'onnx/model_q4.onnx_data') {
            const corrupted = orig.slice();
            corrupted[0] = (corrupted[0]! + 1) & 0xff;
            return makeStreamingResponse(corrupted);
          }
          return makeStreamingResponse(orig);
        },
      });
      const res = await ctrl.installOrRepair();
      expect(res.status).toBe('error');
      expect(res.errorCode).toBe('SHA256_MISMATCH');
      // First two assets succeeded, third failed; marker must NOT exist and state is never files-installed
      expect(res.verifiedFiles).toEqual(['config.json', 'onnx/model_q4.onnx']);
      expect(res.missingOrInvalidFiles).toContain('onnx/model_q4.onnx_data');
      const cache = await cacheStorage.open(getModelCacheName(manifest));
      expect(await cache.match(buildInstallMarkerCacheKey(manifest))).toBeUndefined();
    }

    // 3. HTML 200 portal response & opaque response rejected
    {
      const cacheStorage = new FakeCacheStorage();
      const htmlCtrl = new LocalModelInstallationController({
        manifest,
        cacheEnv: makeEnv(cacheStorage),
        fetchFn: async () =>
          new Response('<html><body>Portal</body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      });
      const htmlRes = await htmlCtrl.installOrRepair();
      expect(htmlRes.status).toBe('error');
      expect(htmlRes.errorCode).toBe('HTML_PORTAL_RESPONSE');

      const opaqueCtrl = new LocalModelInstallationController({
        manifest,
        cacheEnv: makeEnv(cacheStorage),
        fetchFn: async () =>
          ({
            ok: false,
            status: 0,
            type: 'opaque',
            headers: new Headers(),
            arrayBuffer: async () => new ArrayBuffer(0),
          }) as unknown as Response,
      });
      const opaqueRes = await opaqueCtrl.installOrRepair();
      expect(opaqueRes.status).toBe('error');
      expect(opaqueRes.errorCode).toBe('OPAQUE_RESPONSE');
    }
  });

  it('reuses valid cached files during repair and fetches only missing or evicted assets', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const cacheStorage = new FakeCacheStorage();

    // First install fails on missing external weights (404)
    let failExternal = true;
    const fetchedOrder: string[] = [];
    const ctrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(cacheStorage),
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        fetchedOrder.push(rel);
        if (failExternal && rel === 'onnx/model_q4.onnx_data') {
          return new Response('Missing', { status: 404 });
        }
        return makeStreamingResponse(payloadsByPath.get(rel)!);
      },
    });

    const partial = await ctrl.installOrRepair();
    expect(partial.status).toBe('error');
    expect(partial.verifiedFiles).toEqual(['config.json', 'onnx/model_q4.onnx']);

    // Check status offline without auto-fetching -> repair-required
    fetchedOrder.length = 0;
    const inspected = await ctrl.initializeCheck();
    expect(inspected.status).toBe('repair-required');
    expect(fetchedOrder).toHaveLength(0);

    // Repair now recovers external weights + README ONLY without re-fetching config.json or model_q4.onnx
    failExternal = false;
    const repaired = await ctrl.installOrRepair({ mode: 'repair' });
    expect(repaired.status).toBe('files-installed');
    expect(fetchedOrder).toEqual(['onnx/model_q4.onnx_data', 'README.md']);
  });

  it('prevents aborted or late-resolving fetches from publishing files-installed and coalesces concurrent installs', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const cacheStorage = new FakeCacheStorage();

    let releaseSecondFetch!: (res: Response) => void;
    let fetchCount = 0;
    const ctrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(cacheStorage),
      fetchFn: async (url) => {
        fetchCount++;
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        if (rel === 'onnx/model_q4.onnx') {
          return new Promise<Response>((resolve) => {
            releaseSecondFetch = resolve;
          });
        }
        return makeStreamingResponse(payloadsByPath.get(rel)!);
      },
    });

    // Two concurrent install calls coalesce
    const p1 = ctrl.installOrRepair();
    const p2 = ctrl.installOrRepair();
    expect(p1).toBe(p2);

    // Wait a tick for first asset to finish and second to hang
    await new Promise((r) => setTimeout(r, 15));
    expect(ctrl.getInstallState().status).toBe('downloading');

    const cancelled = await ctrl.cancelActiveOperation();
    expect(cancelled.status).toBe('cancelled');
    const fetchesAtCancel = fetchCount;

    // Late resolution of hung fetch MUST NOT write remaining assets or publish files-installed
    releaseSecondFetch(makeStreamingResponse(payloadsByPath.get('onnx/model_q4.onnx')!));
    await new Promise((r) => setTimeout(r, 15));
    await p1;

    expect(ctrl.getInstallState().status).toBe('cancelled');
    expect(ctrl.getInstallState().verifiedFiles).toEqual(['config.json']);
    expect(fetchCount).toBe(fetchesAtCancel);
  });

  it('enforces storage/secure-context/quota checks, detects eviction & corrupt marker, and clears ONLY TermForge namespace', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();

    // 1. Storage unsupported (non-secure context)
    const unsupportedCtrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(new FakeCacheStorage(), { isSecureContext: false }),
      fetchFn: async () => {
        throw new Error('Should not fetch');
      },
    });
    expect((await unsupportedCtrl.initializeCheck()).status).toBe(
      'unsupported-storage',
    );
    expect((await unsupportedCtrl.installOrRepair()).status).toBe(
      'unsupported-storage',
    );

    // 2. Quota insufficient
    const lowQuotaCtrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(new FakeCacheStorage(), {
        storageManager: {
          async estimate() {
            return { usage: 999_999_900, quota: 1_000_000_000 }; // only 100 bytes free
          },
        },
      }),
    });
    const quotaFail = await lowQuotaCtrl.installOrRepair();
    expect(quotaFail.status).toBe('error');
    expect(quotaFail.errorCode).toBe('INSUFFICIENT_STORAGE_QUOTA');

    // 3. Eviction, corrupt marker, and namespace-scoped clear
    const cacheStorage = new FakeCacheStorage();
    const unrelatedCache = await cacheStorage.open('unrelated-app-cache-v1');
    await unrelatedCache.put(
      'https://app.local/keep-me',
      new Response('keep-intact', { status: 200 }),
    );

    const ctrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(cacheStorage),
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        return makeStreamingResponse(payloadsByPath.get(rel)!);
      },
    });
    expect((await ctrl.installOrRepair()).status).toBe('files-installed');

    // Corrupt marker on disk -> initializeCheck detects repair-required without auto-fetching
    const tfCache = await cacheStorage.open(getModelCacheName(manifest));
    await tfCache.put(
      buildInstallMarkerCacheKey(manifest),
      new Response('{corrupt-json', { status: 200 }),
    );
    expect((await ctrl.initializeCheck()).status).toBe('repair-required');

    // Repair restores marker cleanly, then clear removes ONLY TermForge namespace
    expect((await ctrl.installOrRepair({ mode: 'repair' })).status).toBe(
      'files-installed',
    );
    const cleared = await ctrl.clearInstalledModel();
    expect(cleared.status).toBe('not-installed');
    expect(cleared.verifiedBytes).toBe(0);

    const cacheKeys = await cacheStorage.keys();
    expect(cacheKeys).toContain('unrelated-app-cache-v1');
    expect(
      cacheKeys.some((k) => k.startsWith(TERMFORGE_MODEL_CACHE_PREFIX)),
    ).toBe(false);
    expect(INSTALL_MARKER_FILENAME.length).toBeGreaterThan(0);
  });

  it('wires LocalModelProvider and AiConnectionSettingsPanel with honest status badges and never claims AI ready', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const cacheStorage = new FakeCacheStorage();
    const ctrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(cacheStorage),
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        return makeStreamingResponse(payloadsByPath.get(rel)!);
      },
    });

    await ctrl.initializeCheck();
    const beforeHtml = renderToStaticMarkup(
      React.createElement(UiLocaleProvider,null,React.createElement(AiSessionProvider, {
        children: React.createElement(LocalModelProvider, {
          controller: ctrl,
          children: React.createElement(AiConnectionSettingsPanel, null),
        }),
      })),
    );
    expect(beforeHtml).toContain('local-model-install-card');
    expect(beforeHtml).toContain('local-model-install-btn');
    expect(beforeHtml).toContain('Not installed');
    expect(beforeHtml).toContain('Apache-2.0');
    expect(beforeHtml).not.toContain('AI ready');

    await ctrl.installOrRepair();
    const afterHtml = renderToStaticMarkup(
      React.createElement(UiLocaleProvider,null,React.createElement(AiSessionProvider, {
        children: React.createElement(LocalModelProvider, {
          controller: ctrl,
          children: React.createElement(AiConnectionSettingsPanel, null),
        }),
      })),
    );
    expect(afterHtml).toContain('Files installed');
    expect(afterHtml).toContain('Not loaded');
    expect(afterHtml).toContain('local-model-load-test-btn');
    expect(afterHtml).toContain('local-model-clear-btn');
    expect(afterHtml).not.toContain('AI ready');
    expect(afterHtml).not.toContain('Semantic search active');
  });

  it('verifies Git blob SHA-1 digest on regular files and invokes Web Locks when supported', async () => {
    const { manifest, payloadsByPath } = await createSyntheticFixture();
    const lockNames: string[] = [];

    // 1. Corrupt expected gitBlobSha1 on config.json while keeping valid sha256
    const badGitBlobManifest: LocalModelManifest = {
      ...manifest,
      assets: manifest.assets.map((a) =>
        a.path === 'config.json' ? { ...a, gitBlobSha1: '0'.repeat(40) } : a,
      ),
    };
    const badCtrl = new LocalModelInstallationController({
      manifest: badGitBlobManifest,
      cacheEnv: makeEnv(new FakeCacheStorage()),
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        return makeStreamingResponse(payloadsByPath.get(rel)!);
      },
      verifyGitBlobSha1OnDownload: true,
    });
    const badRes = await badCtrl.installOrRepair();
    expect(badRes.status).toBe('error');
    expect(badRes.errorCode).toBe('GIT_BLOB_SHA1_MISMATCH');

    // 2. Web Locks coordination exercised for install and clear
    const lockedCtrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: makeEnv(new FakeCacheStorage(), {
        locks: {
          async request<T>(
            name: string,
            _optsOrCb: { mode?: 'exclusive' | 'shared' } | (() => Promise<T>),
            maybeCb?: () => Promise<T>,
          ): Promise<T> {
            lockNames.push(name);
            const cb = typeof _optsOrCb === 'function' ? _optsOrCb : maybeCb!;
            return cb();
          },
        },
      }),
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        return makeStreamingResponse(payloadsByPath.get(rel)!);
      },
    });
    expect((await lockedCtrl.installOrRepair()).status).toBe('files-installed');
    expect((await lockedCtrl.clearInstalledModel()).status).toBe('not-installed');
    expect(lockNames).toHaveLength(2);
  });
});
