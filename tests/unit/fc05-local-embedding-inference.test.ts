import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  PINNED_EMBEDDING_DIMENSION,
  PINNED_EMBEDDING_MODEL_ID,
  PINNED_EMBEDDING_REPO_ID,
  PINNED_EMBEDDING_REVISION,
  computeGitBlobSha1Hex,
  computeSha256Hex,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import { GET as getOrtRuntimeRoute } from '@/app/api/local-model/ort-runtime/[file]/route';
import {
  getAllowedOrtRuntimeFilenames,
  resolveAllowlistedOrtRuntimeAsset,
} from '@/server/local-model/ort-runtime-assets';
import {
  type CacheInstanceLike,
  type CacheResponseLike,
  type CacheStorageLike,
} from '@/features/local-model/browser-model-cache';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import {
  LOCAL_EMBEDDING_WEBGPU_TOKEN_LIMIT,
  LocalEmbeddingInferenceError,
  LocalModelInferenceController,
  SYNTHETIC_EN_TR_DIAGNOSTIC_PAIR,
  buildSameOriginOrtWasmPaths,
  buildScopedLocalModelPrefix,
  createFailClosedOfflineEnvFetch,
  createScopedManifestCache,
  extractValidatedEmbeddingsFromSentenceTensor,
  formatEmbeddingPrompt,
  partitionPromptsIntoTokenSafeBatches,
  resolveScopedManifestAssetPath,
  type DisposableTensorLike,
  type LoadedConfigLike,
  type LoadedModelLike,
  type TransformersRuntimeModuleLike,
} from '@/features/local-model/transformers-embeddinggemma2';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';

class FakeCacheStorage implements CacheStorageLike {
  readonly stores = new Map<string, Map<string, Uint8Array>>();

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

async function createInstalledResolverFixture(): Promise<{
  manifest: LocalModelManifest;
  payloadsByPath: Map<string, Uint8Array>;
  controller: LocalModelInstallationController;
  cacheStorage: FakeCacheStorage;
}> {
  const enc = new TextEncoder();
  const files = [
    {
      path: 'config.json',
      role: 'runtime' as const,
      storageKind: 'git-blob' as const,
      bytes: enc.encode(
        JSON.stringify({
          model_type: 'embedding_gemma2',
          architectures: ['EmbeddingGemma2Model'],
          vision_config: { hidden_size: 768 },
          audio_config: { hidden_size: 1024 },
          text_config: { hidden_size: 512, embedding_dim: 768 },
        }),
      ),
      contentType: 'application/json',
      description: 'Synthetic model config',
    },
    {
      path: 'tokenizer_config.json',
      role: 'runtime' as const,
      storageKind: 'git-blob' as const,
      bytes: enc.encode('{"tokenizer_class":"GemmaTokenizer"}'),
      contentType: 'application/json',
      description: 'Synthetic tokenizer config',
    },
    {
      path: 'tokenizer.json',
      role: 'runtime' as const,
      storageKind: 'lfs' as const,
      bytes: enc.encode('{"version":"1.0","model":{"vocab":{}}}'),
      contentType: 'application/json',
      description: 'Synthetic tokenizer vocab',
    },
    {
      path: 'onnx/model_q4.onnx',
      role: 'runtime' as const,
      storageKind: 'lfs' as const,
      bytes: enc.encode('SYNTHETIC_Q4_GRAPH'),
      contentType: 'application/octet-stream',
      description: 'Synthetic Q4 graph',
    },
    {
      path: 'onnx/model_q4.onnx_data',
      role: 'runtime' as const,
      storageKind: 'lfs' as const,
      bytes: enc.encode('SYNTHETIC_Q4_EXTERNAL_WEIGHTS'),
      contentType: 'application/octet-stream',
      externalDataFor: 'onnx/model_q4.onnx',
      description: 'Synthetic external weights',
    },
    {
      path: 'README.md',
      role: 'provenance' as const,
      storageKind: 'git-blob' as const,
      bytes: enc.encode('---\nlicense: apache-2.0\n---\n# Synthetic Card'),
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

  const revision = PINNED_EMBEDDING_REVISION;
  const manifest: LocalModelManifest = {
    manifestVersion: 'fc04-local-model-v1',
    modelId: PINNED_EMBEDDING_MODEL_ID,
    displayName: 'Synthetic EmbeddingGemma 2 Q4',
    repoId: PINNED_EMBEDDING_REPO_ID,
    revision,
    resolveBaseUrl: `https://termforge-test.invalid/${PINNED_EMBEDDING_REPO_ID}/resolve/${revision}`,
    quantization: 'q4',
    modality: 'text-only',
    embeddingDimension: 768,
    admitted: true,
    runtimeBytes,
    provenanceBytes,
    totalRequiredBytes: runtimeBytes + provenanceBytes,
    maxSingleAssetBytes,
    verificationMethod: 'Synthetic FC05 unit fixture',
    provenanceVerifiedIso: '2026-12-03T19:00:00Z',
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

  const cacheStorage = new FakeCacheStorage();
  const controller = new LocalModelInstallationController({
    manifest,
    cacheEnv: {
      isSecureContext: true,
      cacheStorage,
      subtle: globalThis.crypto.subtle,
      nowIso: () => '2026-12-03T19:05:00.000Z',
    },
    localHostBridge: null,
    fetchFn: async (url) => {
      const rel = url.slice(manifest.resolveBaseUrl.length + 1);
      const payload = payloadsByPath.get(rel);
      if (!payload) return new Response('Not Found', { status: 404 });
      return new Response(payload.slice(), {
        status: 200,
        headers: { 'content-length': String(payload.byteLength) },
      });
    },
  });

  await controller.installOrRepair({ mode: 'install' });
  return { manifest, payloadsByPath, controller, cacheStorage };
}

function makeMockEmbeddingTensor(
  batchSize: number,
  seedOffset: number,
  disposedTracker?: number[],
): DisposableTensorLike {
  const data = new Float32Array(batchSize * PINNED_EMBEDDING_DIMENSION);
  for (let row = 0; row < batchSize; row++) {
    for (let col = 0; col < PINNED_EMBEDDING_DIMENSION; col++) {
      data[row * PINNED_EMBEDDING_DIMENSION + col] =
        ((row + 1 + seedOffset) * 0.01) + ((col % 7) + 1) * 0.005;
    }
  }
  return {
    dims: [batchSize, PINNED_EMBEDDING_DIMENSION],
    data,
    dispose() {
      disposedTracker?.push(batchSize);
    },
  };
}

describe('FC-B05 (FC05) — Exact @huggingface/transformers@4.3.2 admission, ORT runtime serving, and local EmbeddingGemma 2 inference', () => {
  it('verifies exact @huggingface/transformers@4.3.2 package pin, resolves real module exports, and serves allowlisted ORT runtime assets without CDN', async () => {
    const pkgJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };
    expect(pkgJson.dependencies?.['@huggingface/transformers']).toBe('4.3.2');

    const transformersPkg = (await import('@huggingface/transformers')) as {
      env?: { version?: string };
      AutoConfig?: unknown;
      AutoTokenizer?: unknown;
      AutoModel?: unknown;
    };
    expect(transformersPkg.env?.version).toBe('4.3.2');
    expect(typeof transformersPkg.AutoConfig).toBe('function');
    expect(typeof transformersPkg.AutoTokenizer).toBe('function');
    expect(typeof transformersPkg.AutoModel).toBe('function');

    // Verify allowlisted same-origin ORT route serves real bundled WASM/MJS assets and blocks unknown/traversal paths
    const allowedFiles = getAllowedOrtRuntimeFilenames();
    expect(allowedFiles).toContain('ort-wasm-simd-threaded.asyncify.mjs');
    expect(allowedFiles).toContain('ort-wasm-simd-threaded.asyncify.wasm');
    expect(resolveAllowlistedOrtRuntimeAsset('../secret.js')).toBeNull();
    expect(resolveAllowlistedOrtRuntimeAsset('ort-wasm-simd-threaded.asyncify.mjs')?.contentType).toContain('javascript');

    const okRes = await getOrtRuntimeRoute(
      new NextRequest('http://127.0.0.1:3000/api/local-model/ort-runtime/ort-wasm-simd-threaded.asyncify.mjs'),
      { params: Promise.resolve({ file: 'ort-wasm-simd-threaded.asyncify.mjs' }) },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('content-type')).toContain('javascript');
    expect(Number(okRes.headers.get('content-length'))).toBeGreaterThan(1000);

    const badRes = await getOrtRuntimeRoute(
      new NextRequest('http://127.0.0.1:3000/api/local-model/ort-runtime/config.json'),
      { params: Promise.resolve({ file: 'config.json' }) },
    );
    expect(badRes.status).toBe(404);

    // Same-origin WASM path builder matches 4.3.2 Safari <26 rule without CDN
    const standardPaths = buildSameOriginOrtWasmPaths('https://app.termforge.local');
    expect(standardPaths.mjs).toBe(
      'https://app.termforge.local/api/local-model/ort-runtime/ort-wasm-simd-threaded.asyncify.mjs',
    );
    expect(standardPaths.wasm).toBe(
      'https://app.termforge.local/api/local-model/ort-runtime/ort-wasm-simd-threaded.asyncify.wasm',
    );
    expect(standardPaths.mjs).not.toContain('cdn.jsdelivr.net');

    const oldSafariNoWebGpu = buildSameOriginOrtWasmPaths('https://app.termforge.local', {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
      hasWebGpu: false,
    });
    expect(oldSafariNoWebGpu.mjs.endsWith('/ort-wasm-simd-threaded.mjs')).toBe(true);
  });

  it('builds exact EmbeddingGemma 2 task prompts, enforces <2700 token batch partitioning, rejects blank/oversize, and validates [batch, 768] L2 vectors', () => {
    const unicodeText = 'İstanbul α-helix (Ca²⁺) — H₂O₂  ';
    expect(formatEmbeddingPrompt(unicodeText, 'retrieval-query').prompt).toBe(
      `task: search result | query: ${unicodeText}`,
    );
    expect(formatEmbeddingPrompt(unicodeText, 'retrieval-document').prompt).toBe(
      `title: none | text: ${unicodeText}`,
    );
    expect(
      formatEmbeddingPrompt(
        { text: unicodeText, title: 'Biochemistry\nNotes|v1' },
        'retrieval-document',
      ).prompt,
    ).toBe(`title: Biochemistry Notes v1 | text: ${unicodeText}`);
    expect(formatEmbeddingPrompt(unicodeText, 'sts-similarity').prompt).toBe(
      `task: sentence similarity | query: ${unicodeText}`,
    );
    expect(formatEmbeddingPrompt(unicodeText, 'clustering').prompt).toBe(
      `task: clustering | query: ${unicodeText}`,
    );

    expect(() => formatEmbeddingPrompt('   \t\n ', 'retrieval-query')).toThrow(
      LocalEmbeddingInferenceError,
    );
    expect(() =>
      formatEmbeddingPrompt('valid', 'classification' as never),
    ).toThrow(LocalEmbeddingInferenceError);

    // Padded token budget stays strictly < 2700 across variable-length sequences
    const partitions = partitionPromptsIntoTokenSafeBatches([
      900, 900, 900, 400, 400, 1800,
    ]);
    for (const part of partitions) {
      expect(part.paddedTokenBudget).toBeLessThan(LOCAL_EMBEDDING_WEBGPU_TOKEN_LIMIT);
    }
    expect(partitions.flatMap((p) => p.indices)).toEqual([0, 1, 2, 3, 4, 5]);

    // Never silently truncates oversized input
    expect(() => partitionPromptsIntoTokenSafeBatches([2200])).toThrow(
      /no silent truncation/i,
    );

    // Validates finite nonzero [batch, 768] vectors and fails whole batch on malformed/NaN/zero output
    const validVecs = extractValidatedEmbeddingsFromSentenceTensor(
      makeMockEmbeddingTensor(2, 1),
      2,
    );
    expect(validVecs).toHaveLength(2);
    for (const v of validVecs) {
      expect(v).toHaveLength(768);
      const norm = Math.sqrt(v.reduce((acc, x) => acc + x * x, 0));
      expect(norm).toBeCloseTo(1, 5);
    }

    expect(() =>
      extractValidatedEmbeddingsFromSentenceTensor(
        { dims: [1, 768], data: new Float32Array(768) }, // zero-norm
        1,
      ),
    ).toThrow(LocalEmbeddingInferenceError);

    const nanData = new Float32Array(768).fill(1);
    nanData[12] = Number.NaN;
    expect(() =>
      extractValidatedEmbeddingsFromSentenceTensor(
        { dims: [1, 768], data: nanData },
        1,
      ),
    ).toThrow(LocalEmbeddingInferenceError);

    expect(() =>
      extractValidatedEmbeddingsFromSentenceTensor(
        { dims: [2, 512], data: new Float32Array(1024).fill(1) },
        2,
      ),
    ).toThrow(/shape/i);
  });

  it('routes asset loads strictly through LocalModelAssetResolver customCache, nulls multimodal configs BEFORE AutoModel, enforces offline fetch block, and detects sourceGeneration changes', async () => {
    const { manifest, controller } = await createInstalledResolverFixture();
    const state = controller.getInstallState();
    expect(state.status).toBe('files-installed');

    // Scoped cache maps ONLY pinned runtime files and rejects unlisted/main/vision/audio keys
    expect(
      resolveScopedManifestAssetPath(
        manifest,
        `https://huggingface.co/${manifest.repoId}/resolve/${manifest.revision}/onnx/model_q4.onnx_data`,
      )?.path,
    ).toBe('onnx/model_q4.onnx_data');
    expect(
      resolveScopedManifestAssetPath(
        manifest,
        `${buildScopedLocalModelPrefix(manifest)}${manifest.repoId}/tokenizer_config.json`,
      )?.path,
    ).toBe('tokenizer_config.json');
    expect(
      resolveScopedManifestAssetPath(
        manifest,
        `https://huggingface.co/${manifest.repoId}/resolve/main/config.json`,
      ),
    ).toBeNull();
    expect(
      resolveScopedManifestAssetPath(
        manifest,
        `https://huggingface.co/${manifest.repoId}/resolve/${manifest.revision}/onnx/vision_encoder_q4.onnx`,
      ),
    ).toBeNull();

    const scopedCache = createScopedManifestCache({
      resolver: controller,
      expectedSourceGeneration: state.sourceGeneration,
      expectedSourceKind: state.installSourceKind,
      isAborted: () => false,
    });

    const extRes = await scopedCache.match(
      `https://huggingface.co/${manifest.repoId}/resolve/${manifest.revision}/onnx/model_q4.onnx_data`,
    );
    expect(extRes).toBeDefined();
    expect(new TextDecoder().decode(await extRes!.arrayBuffer())).toBe(
      'SYNTHETIC_Q4_EXTERNAL_WEIGHTS',
    );
    expect(
      await scopedCache.match(
        `https://huggingface.co/${manifest.repoId}/resolve/${manifest.revision}/onnx/audio_encoder_q4.onnx`,
      ),
    ).toBeUndefined();

    // Fail-closed offline env.fetch blocks HF Hub and jsDelivr CDN, allows ONLY same-origin ORT runtime
    let fetchedUrl = '';
    const offlineFetch = createFailClosedOfflineEnvFetch({
      allowedOrigin: 'https://termforge.local',
      baseFetch: async (url) => {
        fetchedUrl = String(url);
        return new Response('ok', { status: 200 });
      },
    });
    await expect(
      offlineFetch('https://cdn.jsdelivr.net/npm/onnxruntime-web/dist/ort.wasm'),
    ).rejects.toThrow(/OFFLINE_NETWORK_BLOCKED|Blocked outbound/);
    await expect(
      offlineFetch('https://huggingface.co/onnx-community/embeddinggemma-2-ONNX/resolve/main/config.json'),
    ).rejects.toThrow(/Blocked outbound/);
    await offlineFetch('/api/local-model/ort-runtime/ort-wasm-simd-threaded.asyncify.wasm');
    expect(fetchedUrl).toBe(
      'https://termforge.local/api/local-model/ort-runtime/ort-wasm-simd-threaded.asyncify.wasm',
    );

    // Mock Transformers.js module verifying exact config & loader sequence
    const modelCreateSnapshots: Array<{
      device?: unknown;
      cache_dir?: unknown;
      dtype?: unknown;
      vision_config?: unknown;
      audio_config?: unknown;
      local_files_only?: unknown;
      revision?: unknown;
    }> = [];
    const accessedAssetKeys: string[] = [];
    const disposedOutputCount: number[] = [];
    let modelDisposals = 0;

    const fakeRuntime: TransformersRuntimeModuleLike = {
      env: {
        allowRemoteModels: true,
        allowLocalModels: false,
        localModelPath: '/models/',
        useFS: true,
        useFSCache: true,
        useBrowserCache: true,
        useCustomCache: false,
        customCache: null,
        useWasmCache: true,
        backends: { onnx: { wasm: { proxy: true } } },
      },
      AutoConfig: {
        async from_pretrained(modelId, opts) {
          const hit = await fakeRuntime.env.customCache!.match(
            `https://huggingface.co/${modelId}/resolve/${String(opts?.revision)}/config.json`,
          );
          if (!hit) throw new Error('config.json missing from customCache');
          accessedAssetKeys.push('config.json');
          return JSON.parse(await hit.text()) as LoadedConfigLike;
        },
      },
      AutoTokenizer: {
        async from_pretrained(modelId) {
          const tokHit = await fakeRuntime.env.customCache!.match(
            `${fakeRuntime.env.localModelPath}${modelId}/tokenizer_config.json`,
          );
          if (!tokHit) throw new Error('tokenizer_config.json missing');
          accessedAssetKeys.push('tokenizer_config.json');
          return ((input: string | string[]) => {
            const arr = Array.isArray(input) ? input : [input];
            return {
              input_ids: {
                dims: [arr.length, 6],
                data: new BigInt64Array(arr.length * 6),
                dispose() {},
              },
              attention_mask: {
                dims: [arr.length, 6],
                data: new BigInt64Array(arr.length * 6),
                dispose() {},
              },
            };
          }) as TransformersRuntimeModuleLike['AutoTokenizer']['from_pretrained'] extends (
            ...args: never[]
          ) => Promise<infer R>
            ? R
            : never;
        },
      },
      AutoModel: {
        async from_pretrained(modelId, opts) {
          const cfg = opts?.config as LoadedConfigLike;
          modelCreateSnapshots.push({
            device: opts?.device,
            cache_dir: opts?.cache_dir,
            dtype: opts?.dtype,
            vision_config: cfg.vision_config,
            audio_config: cfg.audio_config,
            local_files_only: opts?.local_files_only,
            revision: opts?.revision,
          });
          // Simulate loading graph + companion external weights via customCache
          const g = await fakeRuntime.env.customCache!.match(
            `https://huggingface.co/${modelId}/resolve/${String(opts?.revision)}/onnx/model_q4.onnx`,
          );
          const d = await fakeRuntime.env.customCache!.match(
            `https://huggingface.co/${modelId}/resolve/${String(opts?.revision)}/onnx/model_q4.onnx_data`,
          );
          if (!g || !d) throw new Error('Missing ONNX Q4 graph or external data');
          accessedAssetKeys.push('onnx/model_q4.onnx', 'onnx/model_q4.onnx_data');

          // Fail WebGPU to prove partial disposal + automatic WASM fallback!
          if (opts?.device === 'webgpu') {
            throw new Error('WebGPU pipeline creation failed on synthetic adapter');
          }

          const model: LoadedModelLike = Object.assign(
            async (inputs: Record<string, unknown>) => {
              const ids = inputs.input_ids as DisposableTensorLike;
              const batchSize = Number(ids.dims?.[0] ?? 1);
              return {
                sentence_embedding: makeMockEmbeddingTensor(
                  batchSize,
                  batchSize,
                  disposedOutputCount,
                ),
              };
            },
            {
              async dispose() {
                modelDisposals++;
              },
            },
          );
          return model;
        },
      },
    };

    let runtimeImportCalls = 0;
    const infCtrl = new LocalModelInferenceController(controller, {
      loadRuntime: async () => {
        runtimeImportCalls++;
        return fakeRuntime;
      },
      getOrigin: () => 'https://termforge.local',
      probeWebGpu: async () => true,
      isWasmSupported: () => true,
      nowIso: () => '2026-12-03T19:10:00.000Z',
    });

    // No SSR/startup load yet
    expect(runtimeImportCalls).toBe(0);
    expect(infCtrl.getRuntimeState().status).toBe('unloaded');

    // Concurrent ensureLoaded calls share single flight, fall back cleanly WebGPU -> WASM
    const [st1, st2] = await Promise.all([
      infCtrl.ensureLoaded(),
      infCtrl.ensureLoaded(),
    ]);
    expect(runtimeImportCalls).toBe(1);
    expect(st1.status).toBe('ready');
    expect(st2.status).toBe('ready');
    expect(st1.backend).toBe('wasm');
    expect(st1.backendReason).toMatch(/webgpu failed/i);
    expect(st1.diagnostic?.shape).toEqual([2, 768]);

    // Exact config & loader invariants verified
    expect(modelCreateSnapshots).toHaveLength(2);
    // Transformers keys a pending file read by revision and cache_dir, not by device.
    // An unfinished WebGPU read must never be shared with the WASM fallback.
    expect(modelCreateSnapshots[0]?.cache_dir).not.toBe(modelCreateSnapshots[1]?.cache_dir);
    for (const snap of modelCreateSnapshots) {
      expect(snap.vision_config).toBeNull();
      expect(snap.audio_config).toBeNull();
      expect(snap.dtype).toBe('q4');
      expect(snap.local_files_only).toBe(true);
      expect(snap.revision).toBe(PINNED_EMBEDDING_REVISION);
    }
    expect(fakeRuntime.env.allowRemoteModels).toBe(false);
    expect(fakeRuntime.env.allowLocalModels).toBe(true);
    expect(fakeRuntime.env.useBrowserCache).toBe(false);
    expect(fakeRuntime.env.useFS).toBe(false);
    expect(fakeRuntime.env.useCustomCache).toBe(true);
    expect(fakeRuntime.env.backends.onnx.wasm?.wasmPaths).toEqual({
      mjs: 'https://termforge.local/api/local-model/ort-runtime/ort-wasm-simd-threaded.asyncify.mjs',
      wasm: 'https://termforge.local/api/local-model/ort-runtime/ort-wasm-simd-threaded.asyncify.wasm',
    });
    expect(accessedAssetKeys).toContain('onnx/model_q4.onnx_data');

    // Re-running synthetic diagnostic reuses same single loaded model instance
    const diag2 = await infCtrl.runSyntheticDiagnostic();
    expect(diag2.status).toBe('ready');
    expect(diag2.diagnostic?.reusedLoadedInstance).toBe(true);
    expect(runtimeImportCalls).toBe(1);
    expect(disposedOutputCount.length).toBeGreaterThanOrEqual(2);

    // Real embedTextBatch preserves exact input order, provenance metadata, and normalization
    const batchRes = await infCtrl.embedTextBatch(
      ['alpha-1', { text: 'beta-2', title: 'Doc Title' }, 'gamma-3'],
      'retrieval-document',
    );
    expect(batchRes.vectors).toHaveLength(3);
    expect(batchRes.metadata).toMatchObject({
      repoId: PINNED_EMBEDDING_REPO_ID,
      revision: PINNED_EMBEDDING_REVISION,
      quantization: 'q4',
      modality: 'text-only',
      backend: 'wasm',
      taskProfile: 'retrieval-document',
      taskType: 'RETRIEVAL_DOCUMENT',
      dimension: 768,
      normalization: 'l2-unit-v1',
      sourceKind: 'browser-cache',
    });

    // Clearing browser cache invalidates sourceGeneration & disposes loaded RAM session once!
    await controller.clearInstalledModel();
    await infCtrl.handleSourceChanged();
    expect(modelDisposals).toBe(1);
    expect(infCtrl.getRuntimeState().status).toBe('unloaded');
  });

  it.each(['config.json', 'tokenizer.json'])(
    'isolates an immediate retry while a cancelled %s read is pending',
    async (delayedFile) => {
      const { controller } = await createInstalledResolverFixture();
      let signalFirst!: () => void;
      let signalRetry!: () => void;
      let rejectFirst!: (error: Error) => void;
      const firstStarted = new Promise<void>(resolve => { signalFirst = resolve; });
      const retryStarted = new Promise<void>(resolve => { signalRetry = resolve; });
      const pending = new Promise<void>((_, reject) => { rejectFirst = reject; });

      // Transformers 4.3.2 shares an in-flight read when the file, revision
      // and cache_dir match. Hold the first read until the retry requests it.
      const reads = new Map<unknown, Promise<void>>();
      function read(file: string, cacheDir: unknown) {
        if (file !== delayedFile) return;
        if (reads.size === 0) {
          reads.set(cacheDir, pending);
          signalFirst();
        } else {
          signalRetry();
        }
        return reads.get(cacheDir);
      }

      const infCtrl = new LocalModelInferenceController(controller, {
        loadRuntime: async () => ({
          env: {
            allowRemoteModels: false, allowLocalModels: true, localModelPath: '/models/',
            useFS: false, useFSCache: false, useBrowserCache: false,
            useCustomCache: true, customCache: null, useWasmCache: false,
            backends: { onnx: { wasm: {} } },
          },
          AutoConfig: { async from_pretrained(_, options) {
            await read('config.json', options?.cache_dir);
            return {};
          } },
          AutoTokenizer: { async from_pretrained(_, options) {
            await read('tokenizer.json', options?.cache_dir);
            return () => ({ input_ids: [[1], [2]] });
          } },
          AutoModel: { from_pretrained: async () => async () => ({
            sentence_embedding: makeMockEmbeddingTensor(2, 1),
          }) },
        }),
        probeWebGpu: async () => false,
        isWasmSupported: () => true,
      });

      const cancelled = infCtrl.ensureLoaded();
      await firstStarted;
      await infCtrl.cancelLoad();
      const retry = infCtrl.ensureLoaded();
      await retryStarted;
      rejectFirst(new Error('Cancelled asset read'));
      expect((await cancelled).status).toBe('cancelled');
      expect((await retry).status).toBe('ready');
      expect(infCtrl.getRuntimeState().status).toBe('ready');
      await infCtrl.dispose();
    },
  );

  it('delays safe model disposal until non-interruptible inference settles, never double-disposes, and discards cancelled outputs', async () => {
    const { controller } = await createInstalledResolverFixture();

    let resolveSlowForward!: (val: { sentence_embedding: DisposableTensorLike }) => void;
    let forwardCallCount = 0;
    let disposeCalls = 0;

    const fakeRuntime: TransformersRuntimeModuleLike = {
      env: {
        allowRemoteModels: true,
        allowLocalModels: false,
        localModelPath: '/models/',
        useFS: true,
        useFSCache: true,
        useBrowserCache: true,
        useCustomCache: false,
        customCache: null,
        useWasmCache: true,
        backends: { onnx: { wasm: {} } },
      },
      AutoConfig: {
        async from_pretrained() {
          return {
            vision_config: { hidden_size: 1 },
            audio_config: { hidden_size: 1 },
          };
        },
      },
      AutoTokenizer: {
        async from_pretrained() {
          return ((input: string | string[]) => {
            const arr = Array.isArray(input) ? input : [input];
            return {
              input_ids: {
                dims: [arr.length, 4],
                data: new BigInt64Array(arr.length * 4),
              },
            };
          }) as never;
        },
      },
      AutoModel: {
        async from_pretrained() {
          return Object.assign(
            async () => {
              forwardCallCount++;
              if (forwardCallCount === 1) {
                // Synthetic startup probe succeeds immediately
                return { sentence_embedding: makeMockEmbeddingTensor(2, 1) };
              }
              // Second call is a slow non-interruptible GPU/WASM run
              return new Promise<{ sentence_embedding: DisposableTensorLike }>(
                (resolve) => {
                  resolveSlowForward = resolve;
                },
              );
            },
            {
              async dispose() {
                disposeCalls++;
              },
            },
          );
        },
      },
    };

    const infCtrl = new LocalModelInferenceController(controller, {
      loadRuntime: async () => fakeRuntime,
      probeWebGpu: async () => false,
      isWasmSupported: () => true,
    });

    const ready = await infCtrl.ensureLoaded();
    expect(ready.status).toBe('ready');

    const abortController = new AbortController();
    const pendingBatch = infCtrl.embedTextBatch(
      ['First scientific concept'],
      'clustering',
      abortController.signal,
    );

    // Wait a tick for runTrackedForward to be inside the slow promise
    await new Promise((r) => setTimeout(r, 15));
    expect(forwardCallCount).toBe(2);

    // Unload while forward is in-flight: must NOT dispose immediately!
    const unloadedState = await infCtrl.unloadModel();
    expect(unloadedState.status).toBe('unloaded');
    expect(disposeCalls).toBe(0);

    // Now the non-interruptible forward settles: pendingBatch MUST fail cleanly & delayed disposal MUST execute ONCE!
    resolveSlowForward({ sentence_embedding: makeMockEmbeddingTensor(1, 2) });
    await expect(pendingBatch).rejects.toThrow(/SOURCE_STALE_OR_CHANGED|changed/);
    expect(disposeCalls).toBe(1);

    // Calling dispose again never double-releases
    await infCtrl.dispose();
    expect(disposeCalls).toBe(1);
  });

  it.each([
    { wasm: false, code: 'NO_SUPPORTED_BACKEND' },
    { wasm: true, code: 'ALL_BACKENDS_FAILED' },
  ])('keeps installed files separate from inference readiness on $code', async ({ wasm, code }) => {
    const { controller } = await createInstalledResolverFixture();

    const unsupportedInfCtrl = new LocalModelInferenceController(controller, {
      loadRuntime: async () => ({
        env: {
          allowRemoteModels: true,
          allowLocalModels: false,
          localModelPath: '/models/',
          useFS: true,
          useFSCache: true,
          useBrowserCache: true,
          useCustomCache: false,
          customCache: null,
          useWasmCache: true,
          backends: { onnx: { wasm: {} } },
        },
        AutoConfig: { from_pretrained: async () => ({}) },
        AutoTokenizer: { from_pretrained: async () => (() => ({ input_ids: [] })) as never },
        AutoModel: { from_pretrained: async () => {
          throw new Error('Could not find an implementation for GatherBlockQuantized(1)');
        } },
      }),
      probeWebGpu: async () => false,
      isWasmSupported: () => wasm,
    });

    const failedState = await unsupportedInfCtrl.runSyntheticDiagnostic();
    expect(failedState.status).toBe('error');
    expect(failedState.backend).toBe('none');
    expect(failedState.errorCode).toBe(code);

    const html = renderToStaticMarkup(
      React.createElement(UiLocaleProvider,null,React.createElement(AiSessionProvider, {
        children: React.createElement(LocalModelProvider, {
          controller,
          inferenceController: unsupportedInfCtrl,
          children: React.createElement(AiConnectionSettingsPanel, null),
        }),
      })),
    );

    expect(html).toContain('Files installed');
    expect(html).toContain('Runtime failed');
    expect(html).toContain('Retry load &amp; test');
    expect(html).toContain('Try a browser with WebGPU');
    expect(html).not.toContain('GatherBlockQuantized');
    expect(html).toContain('use lexical search without the model');
    expect(html).not.toContain('AI ready');
    expect(html).not.toContain('Semantic search active');
    expect(SYNTHETIC_EN_TR_DIAGNOSTIC_PAIR).toHaveLength(2);
  });
});
