import { promises as fsPromises } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UiLocaleProvider } from '@/features/ui-locale/UiLocaleProvider';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  computeGitBlobSha1Hex,
  computeSha256Hex,
  type LocalModelManifest,
} from '@/domain/local-model-manifest';
import {
  clearLocalModelFsMemoForTests,
  inspectAllLocalModelSources,
  readAndVerifyLocalAssetFromRoot,
  readAssetFromPriorityLocalSource,
  resolveDefaultAppOwnedModelDir,
  resolveManifestEntryForAssetKey,
} from '@/server/local-model/local-model-filesystem';
import {
  LOCAL_MODEL_CUSTOM_HEADER,
  LOCAL_MODEL_CUSTOM_HEADER_VALUE,
  verifyTrustedLoopbackRequest,
} from '@/server/local-model/loopback-guard';
import { ManagedLocalDiskInstaller } from '@/server/local-model/managed-local-installer';
import { GET as getStatusRoute } from '@/app/api/local-model/status/route';
import { GET as getAssetRoute } from '@/app/api/local-model/asset/route';
import { POST as postManageRoute } from '@/app/api/local-model/manage/route';
import {
  type CacheInstanceLike,
  type CacheResponseLike,
  type CacheStorageLike,
} from '@/features/local-model/browser-model-cache';
import { createFetchLocalHostBridge } from '@/features/local-model/local-host-bridge';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { AiSessionProvider } from '@/features/ai-session/AiSessionProvider';
import { AiConnectionSettingsPanel } from '@/components/AiConnectionSettingsPanel';
import {
  buildLocalModelLaunchEnv,
  normalizeLocalModelDevArgs,
  runLocalModelDev,
} from '../../scripts/local-model-dev.mjs';

const tempDirsToClean: string[] = [];

afterEach(async () => {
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

async function createSyntheticLocalFixture(): Promise<{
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
      bytes: enc.encode('SYNTHETIC_Q4_EXTERNAL_DATA_TENSORS'),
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

  const revision = 'b'.repeat(40);
  const manifest: LocalModelManifest = {
    manifestVersion: 'fc04-local-model-v1',
    modelId: 'synthetic-local-embeddinggemma-2',
    displayName: 'Synthetic Local EmbeddingGemma 2',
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
    verificationMethod: 'Synthetic FC-B04 unit fixture',
    provenanceVerifiedIso: '2026-12-03T18:30:00Z',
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

async function writeFixtureFilesToDir(
  dir: string,
  payloadsByPath: Map<string, Uint8Array>,
  skipPaths: string[] = [],
): Promise<void> {
  for (const [relPath, bytes] of payloadsByPath.entries()) {
    if (skipPaths.includes(relPath)) continue;
    const target = path.join(dir, ...relPath.split('/'));
    await fsPromises.mkdir(path.dirname(target), { recursive: true });
    await fsPromises.writeFile(target, bytes);
  }
}

describe('FC-B04 (FC04 Part B) — Loopback launcher, local directory verifier, priority & managed install', () => {
  it('enforces 127.0.0.1 bind in local launcher, preserves optional dir/port, and rejects public hosts', () => {
    const def = normalizeLocalModelDevArgs([], {});
    expect(def.bindHost).toBe('127.0.0.1');
    expect(def.bindPort).toBe('3000');
    expect(def.nextArgs).toEqual(['--hostname', '127.0.0.1', '--webpack', '--port', '3000']);

    const custom = normalizeLocalModelDevArgs(
      ['--port', '3105', '--model-dir', '/tmp/my-onnx-model'],
      {},
    );
    expect(custom.bindPort).toBe('3105');
    expect(custom.modelDir).toBe('/tmp/my-onnx-model');
    expect(custom.nextArgs).toEqual(['--hostname', '127.0.0.1', '--webpack', '--port', '3105']);
    const launchEnv = buildLocalModelLaunchEnv({}, custom);
    expect(launchEnv.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE).toBe('true');
    expect(launchEnv.TERMFORGE_LOCAL_MODEL_BIND_HOST).toBe('127.0.0.1');
    expect(launchEnv.TERMFORGE_LOCAL_MODEL_BIND_PORT).toBe('3105');
    expect(launchEnv.TERMFORGE_LOCAL_SIWC_ENABLED).toBe('true');
    expect(launchEnv.TERMFORGE_LOCAL_MODEL_DIR).toBe('/tmp/my-onnx-model');

    expect(() => normalizeLocalModelDevArgs(['--host', '0.0.0.0'], {})).toThrow();
    expect(() => normalizeLocalModelDevArgs(['--hostname=localhost'], {})).toThrow();
    expect(() => normalizeLocalModelDevArgs(['-H', '::1'], {})).toThrow();
    expect(() =>
      normalizeLocalModelDevArgs(['--model-dir', 'relative/path'], {}),
    ).toThrow();

    let spawnedArgs: string[] = [];
    let spawnedEnv: Record<string, string | undefined> | undefined;
    runLocalModelDev({
      argv: ['--port=3200'],
      env: {},
      resolveNextBin: () => '/fake/next-bin.js',
      spawnFn: ((_cmd: string, args: string[], opts: { env?: Record<string, string | undefined> }) => {
        spawnedArgs = args;
        spawnedEnv = opts.env;
        return { killed: false, kill: () => {}, on: () => {} };
      }) as never,
    });
    expect(spawnedArgs).toEqual([
      '/fake/next-bin.js',
      'dev',
      '--hostname',
      '127.0.0.1',
      '--webpack',
      '--port=3200',
    ]);
    expect(spawnedEnv?.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE).toBe('true');
  });

  it('denies hosted mode BEFORE touching filesystem and enforces Host, Origin, Sec-Fetch-Site, and custom header', async () => {
    const hostedEnv: Record<string, string | undefined> = {};
    const validLoopbackHeaders = new Headers({
      host: '127.0.0.1:3000',
      origin: 'http://127.0.0.1:3000',
      'sec-fetch-site': 'same-origin',
      [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
    });

    // Hosted disabled
    expect(
      verifyTrustedLoopbackRequest({
        method: 'GET',
        headers: validLoopbackHeaders,
        env: hostedEnv,
      }),
    ).toMatchObject({ ok: false, status: 403, errorCode: 'LOCAL_MODEL_HOST_DISABLED' });

    const loopbackEnv: Record<string, string | undefined> = {
      TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE: 'true',
      TERMFORGE_LOCAL_MODEL_BIND_HOST: '127.0.0.1',
      TERMFORGE_LOCAL_MODEL_BIND_PORT: '3000',
    };

    expect(
      verifyTrustedLoopbackRequest({
        method: 'POST',
        headers: validLoopbackHeaders,
        requireOrigin: true,
        env: loopbackEnv,
      }).ok,
    ).toBe(true);

    // Next.js direct loopback requests add normalized forwarding headers; mismatches remain rejected.
    expect(
      verifyTrustedLoopbackRequest({
        method: 'GET',
        headers: new Headers({
          host: '127.0.0.1:3000',
          'sec-fetch-site': 'same-origin',
          [LOCAL_MODEL_CUSTOM_HEADER]: '1',
          'x-forwarded-host': 'evil.example',
        }),
        env: loopbackEnv,
      }),
    ).toMatchObject({ ok: false, errorCode: 'PROXY_HEADER_REJECTED' });

    expect(
      verifyTrustedLoopbackRequest({
        method: 'GET',
        headers: new Headers({
          host: '127.0.0.1:3000',
          'sec-fetch-site': 'same-origin',
          [LOCAL_MODEL_CUSTOM_HEADER]: '1',
          'x-forwarded-host': '127.0.0.1:3000',
          'x-forwarded-proto': 'http',
          'x-forwarded-for': '::ffff:127.0.0.1',
        }),
        env: loopbackEnv,
      }).ok,
    ).toBe(true);

    const unexpectedProxyHeaders: Record<string, string>[] = [
      { forwarded: 'host=127.0.0.1:3000' },
      { 'x-forwarded-proto': 'https' },
      { 'x-forwarded-for': '203.0.113.5' },
    ];
    for (const proxyHeader of unexpectedProxyHeaders) {
      expect(
        verifyTrustedLoopbackRequest({
          method: 'GET',
          headers: new Headers({
            host: '127.0.0.1:3000',
            'sec-fetch-site': 'same-origin',
            [LOCAL_MODEL_CUSTOM_HEADER]: '1',
            ...proxyHeader,
          }),
          env: loopbackEnv,
        }),
      ).toMatchObject({ ok: false, errorCode: 'PROXY_HEADER_REJECTED' });
    }

    expect(
      verifyTrustedLoopbackRequest({
        method: 'GET',
        headers: new Headers({
          host: 'localhost:3000',
          'sec-fetch-site': 'same-origin',
          [LOCAL_MODEL_CUSTOM_HEADER]: '1',
        }),
        env: loopbackEnv,
      }),
    ).toMatchObject({ ok: false, errorCode: 'HOST_MISMATCH' });

    expect(
      verifyTrustedLoopbackRequest({
        method: 'GET',
        headers: new Headers({
          host: '127.0.0.1:3000',
          'sec-fetch-site': 'cross-site',
          [LOCAL_MODEL_CUSTOM_HEADER]: '1',
        }),
        env: loopbackEnv,
      }),
    ).toMatchObject({ ok: false, errorCode: 'CROSS_ORIGIN_REJECTED' });

    expect(
      verifyTrustedLoopbackRequest({
        method: 'GET',
        headers: new Headers({
          host: '127.0.0.1:3000',
          'sec-fetch-site': 'same-origin',
        }),
        env: loopbackEnv,
      }),
    ).toMatchObject({ ok: false, errorCode: 'MISSING_CUSTOM_HEADER' });

    expect(
      verifyTrustedLoopbackRequest({
        method: 'POST',
        headers: new Headers({
          host: '127.0.0.1:3000',
          'sec-fetch-site': 'same-origin',
          [LOCAL_MODEL_CUSTOM_HEADER]: '1',
        }),
        requireOrigin: true,
        env: loopbackEnv,
      }),
    ).toMatchObject({ ok: false, errorCode: 'ORIGIN_MISMATCH' });

    // Next.js routes fail closed in default hosted process.env (no TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE)
    const statusRes = await getStatusRoute(
      new NextRequest('http://127.0.0.1:3000/api/local-model/status', {
        headers: validLoopbackHeaders,
      }),
    );
    expect(statusRes.status).toBe(403);
    const assetRes = await getAssetRoute(
      new NextRequest('http://127.0.0.1:3000/api/local-model/asset?path=config.json', {
        headers: validLoopbackHeaders,
      }),
    );
    expect(assetRes.status).toBe(403);
    const manageRes = await postManageRoute(
      new NextRequest('http://127.0.0.1:3000/api/local-model/manage', {
        method: 'POST',
        headers: validLoopbackHeaders,
        body: JSON.stringify({ action: 'install' }),
      }),
    );
    expect(manageRes.status).toBe(403);
  });

  it('resolves priority directories cleanly, ignores extra LICENSE, blocks VIP folder, symlinks, traversal, nonregular files, and file swaps', async () => {
    const { manifest, payloadsByPath } = await createSyntheticLocalFixture();
    const fakeHome = await makeTempDir('tf-home-');
    const configuredDir = await makeTempDir('tf-configured-');
    const portableDir = path.join(fakeHome, 'embeddinggemma-2-onnx');
    const vipDir = path.join(fakeHome, 'embeddinggemma-2');
    const appCacheRoot = await makeTempDir('tf-appcache-');

    await writeFixtureFilesToDir(portableDir, payloadsByPath);
    // Extra LICENSE file in portable user directory must be ignored cleanly
    await fsPromises.writeFile(path.join(portableDir, 'LICENSE'), 'Apache 2.0 text');
    await fsPromises.mkdir(vipDir, { recursive: true });
    await fsPromises.writeFile(path.join(vipDir, 'config.json'), '{}');

    // 1. Portable home dir wins when configured dir is not set, and raw paths never leak
    const portableReport = await inspectAllLocalModelSources({
      manifest,
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
    });
    expect(portableReport.activeSource?.kind).toBe('portable-home-local-dir');
    expect(portableReport.activeSource?.complete).toBe(true);
    expect(JSON.stringify(portableReport)).not.toContain(fakeHome);

    // 2. Configured TERMFORGE_LOCAL_MODEL_DIR overrides portable home dir when complete
    await writeFixtureFilesToDir(configuredDir, payloadsByPath);
    const configuredReport = await inspectAllLocalModelSources({
      manifest,
      homedir: fakeHome,
      env: {
        TERMFORGE_LOCAL_MODEL_DIR: configuredDir,
        TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot,
      },
    });
    expect(configuredReport.activeSource?.kind).toBe('configured-local-dir');

    // 3. VIP ~/embeddinggemma-2 folder is strictly blocked even if configured explicitly
    const vipBlockedReport = await inspectAllLocalModelSources({
      manifest,
      homedir: fakeHome,
      env: {
        TERMFORGE_LOCAL_MODEL_DIR: vipDir,
        TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot,
      },
    });
    expect(vipBlockedReport.candidates[0]?.errorCode).toBe('INVALID_CONFIGURED_LOCAL_DIR');

    // 4. Reject missing external data, traversal, encoded separators, symlinks, non-regular files, and same-size corruption
    const corruptDir = await makeTempDir('tf-corrupt-');
    await writeFixtureFilesToDir(corruptDir, payloadsByPath, ['onnx/model_q4.onnx_data']);
    const missingExtReport = await inspectAllLocalModelSources({
      manifest,
      homedir: await makeTempDir('tf-empty-home-'),
      env: {
        TERMFORGE_LOCAL_MODEL_DIR: corruptDir,
        TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot,
      },
    });
    expect(missingExtReport.activeSource).toBeNull();
    expect(missingExtReport.candidates[0]?.missingOrInvalidFiles).toContain(
      'onnx/model_q4.onnx_data',
    );

    expect(resolveManifestEntryForAssetKey(manifest, '../secret').ok).toBe(false);
    expect(resolveManifestEntryForAssetKey(manifest, '%2e%2e%2fconfig.json').ok).toBe(false);
    expect(resolveManifestEntryForAssetKey(manifest, 'onnx%2fmodel_q4.onnx').ok).toBe(false);

    // Symlink escape rejection
    const outsideSecret = path.join(await makeTempDir('tf-outside-'), 'secret.json');
    await fsPromises.writeFile(outsideSecret, payloadsByPath.get('config.json')!);
    const symlinkDir = await makeTempDir('tf-symlink-');
    await writeFixtureFilesToDir(symlinkDir, payloadsByPath, ['config.json']);
    await fsPromises.symlink(outsideSecret, path.join(symlinkDir, 'config.json'));
    const symlinkRead = await readAndVerifyLocalAssetFromRoot(
      symlinkDir,
      manifest.assets[0]!,
      { homedir: fakeHome },
    );
    expect(symlinkRead.ok).toBe(false);
    if (!symlinkRead.ok) {
      expect(symlinkRead.errorCode).toBe('SYMLINK_REJECTED');
    }

    // Non-regular file (directory replacing config.json)
    const dirFileDir = await makeTempDir('tf-nonreg-');
    await writeFixtureFilesToDir(dirFileDir, payloadsByPath, ['config.json']);
    await fsPromises.mkdir(path.join(dirFileDir, 'config.json'));
    const dirFileRead = await readAndVerifyLocalAssetFromRoot(
      dirFileDir,
      manifest.assets[0]!,
      { homedir: fakeHome },
    );
    expect(dirFileRead.ok).toBe(false);
    if (!dirFileRead.ok) {
      expect(dirFileRead.errorCode).toBe('NON_REGULAR_FILE');
    }

    // Asset read ALWAYS re-verifies SHA-256 even if inspected earlier
    const origConfig = payloadsByPath.get('config.json')!;
    const sameSizeCorrupt = origConfig.slice();
    sameSizeCorrupt[0] = sameSizeCorrupt[0] === 0x7b ? 0x20 : 0x7b;
    await fsPromises.writeFile(path.join(configuredDir, 'config.json'), sameSizeCorrupt);
    const directCorruptRead = await readAndVerifyLocalAssetFromRoot(
      configuredDir,
      manifest.assets[0]!,
      { homedir: fakeHome },
    );
    expect(directCorruptRead.ok).toBe(false);
    if (!directCorruptRead.ok) {
      expect(directCorruptRead.errorCode).toBe('SHA256_MISMATCH');
    }

    const isolatedCorruptRead = await readAssetFromPriorityLocalSource('config.json', {
      manifest,
      homedir: await makeTempDir('tf-isolated-home-'),
      env: {
        TERMFORGE_LOCAL_MODEL_DIR: configuredDir,
        TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot,
      },
    });
    expect(isolatedCorruptRead.ok).toBe(false);
    if (!isolatedCorruptRead.ok) {
      expect(isolatedCorruptRead.errorCode).toBe('NO_COMPLETE_LOCAL_SOURCE');
    }
  });

  it('installs safely into app-owned managed directory with staging/redirect guard/cancel/clear without touching user dirs', async () => {
    const { manifest, payloadsByPath } = await createSyntheticLocalFixture();
    const fakeHome = await makeTempDir('tf-home-');
    const appCacheRoot = await makeTempDir('tf-appcache-');
    const portableDir = path.join(fakeHome, 'embeddinggemma-2-onnx');
    await fsPromises.mkdir(portableDir, { recursive: true });
    await fsPromises.writeFile(path.join(portableDir, 'user-note.txt'), 'keep me intact');

    // 1. Unapproved redirect host fails closed
    const badRedirectInstaller = new ManagedLocalDiskInstaller({
      manifest,
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
      fetchFn: async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://evil.example/payload' },
        }),
    });
    const badRedirectRes = await badRedirectInstaller.startInstallOrRepair();
    expect(badRedirectRes.status).toBe('error');
    expect(badRedirectRes.errorCode).toBe('UNAPPROVED_REDIRECT_HOST');

    // 2. Partial failure then repair + confirmed clear leaving user dir untouched
    let failOnThird = true;
    const fetchedPaths: string[] = [];
    const installer = new ManagedLocalDiskInstaller({
      manifest,
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
      fetchFn: async (url, init) => {
        expect(init?.credentials).toBe('omit');
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        fetchedPaths.push(rel);
        if (failOnThird && rel === 'onnx/model_q4.onnx_data') {
          return new Response('Missing', { status: 404 });
        }
        return new Response(payloadsByPath.get(rel)!.slice(), { status: 200 });
      },
    });

    const partial = await installer.startInstallOrRepair();
    expect(partial.status).toBe('error');
    expect(partial.verifiedFiles).toEqual(['config.json', 'onnx/model_q4.onnx']);

    failOnThird = false;
    fetchedPaths.length = 0;
    const repaired = await installer.startInstallOrRepair();
    expect(repaired.status).toBe('installed');
    expect(fetchedPaths).toEqual(['onnx/model_q4.onnx_data', 'README.md']);

    // Clear requires explicit confirmClear=true and ONLY removes app-owned dir
    await expect(installer.clearManagedDirectory(false)).rejects.toThrow();
    const cleared = await installer.clearManagedDirectory(true);
    expect(cleared.status).toBe('idle');
    const managedPath = resolveDefaultAppOwnedModelDir(manifest, {
      homedir: fakeHome,
      env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
    });
    await expect(fsPromises.stat(managedPath)).rejects.toThrow();
    expect(
      await fsPromises.readFile(path.join(portableDir, 'user-note.txt'), 'utf8'),
    ).toBe('keep me intact');
  });

  it('prioritizes valid local source over unsupported/empty browser cache, falls back safely, and protects disk from cache clear', async () => {
    const { manifest, payloadsByPath } = await createSyntheticLocalFixture();
    const fakeHome = await makeTempDir('tf-home-');
    const appCacheRoot = await makeTempDir('tf-appcache-');
    const portableDir = path.join(fakeHome, 'embeddinggemma-2-onnx');
    await writeFixtureFilesToDir(portableDir, payloadsByPath);

    let hubFetches = 0;
    let hostFetches = 0;
    let managedClearCalls = 0;

    const loopbackBridge = createFetchLocalHostBridge({
      isLoopback: () => true,
      fetchFn: async (url, init) => {
        hostFetches++;
        if (url.startsWith('/api/local-model/status')) {
          const report = await inspectAllLocalModelSources({
            manifest,
            homedir: fakeHome,
            env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
          });
          return new Response(
            JSON.stringify({
              ok: true,
              loopbackHostEnabled: true,
              report,
              managedInstall: {
                status: 'idle',
                currentFilePath: null,
                downloadedBytes: 0,
                verifiedBytes: 0,
                totalBytesRequired: manifest.totalRequiredBytes,
                verifiedFiles: [],
                missingOrInvalidFiles: manifest.assets.map((a) => a.path),
                errorCode: null,
                errorMessage: null,
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url.startsWith('/api/local-model/asset')) {
          const parsed = new URL(url, 'http://127.0.0.1:3000');
          const rel = parsed.searchParams.get('path') ?? '';
          const readRes = await readAssetFromPriorityLocalSource(rel, {
            manifest,
            homedir: fakeHome,
            env: { TERMFORGE_APP_MODEL_CACHE_ROOT: appCacheRoot },
          });
          if (!readRes.ok) {
            return new Response(
              JSON.stringify({
                ok: false,
                errorCode: readRes.errorCode,
                errorMessage: readRes.errorMessage,
              }),
              { status: readRes.status },
            );
          }
          return new Response(readRes.bytes.slice(), {
            status: 200,
            headers: {
              'content-type': readRes.entry.contentType,
              'x-termforge-local-source-kind': readRes.sourceKind,
            },
          });
        }
        if (url === '/api/local-model/manage') {
          const body = JSON.parse(String(init?.body ?? '{}')) as { action?: string };
          if (body.action === 'clear') managedClearCalls++;
        }
        return new Response('Not Found', { status: 404 });
      },
    });

    // 1. Even with Browser Cache Storage UNSUPPORTED (isSecureContext: false), valid local directory wins!
    const cacheStorage = new FakeCacheStorage();
    const unsupportedCacheCtrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: {
        isSecureContext: false,
        cacheStorage: null,
        subtle: globalThis.crypto.subtle,
      },
      localHostBridge: loopbackBridge,
      fetchFn: async () => {
        hubFetches++;
        throw new Error('Must never fetch from HF Hub when local directory valid');
      },
    });

    const localFirstState = await unsupportedCacheCtrl.initializeCheck();
    expect(localFirstState.status).toBe('files-installed');
    expect(localFirstState.statusLabel).toBe('Files installed');
    expect(localFirstState.installSourceKind).toBe('portable-home-local-dir');
    expect(localFirstState.sourceReadOnly).toBe(true);
    expect(localFirstState.storageSupported).toBe(true);

    const readLocalAsset =
      await unsupportedCacheCtrl.readValidatedAssetBytes('onnx/model_q4.onnx');
    expect(readLocalAsset.ok).toBe(true);
    if (readLocalAsset.ok) {
      expect(readLocalAsset.sourceKind).toBe('local-directory');
      expect(readLocalAsset.localSourceKind).toBe('portable-home-local-dir');
    }
    expect(hubFetches).toBe(0);

    // 2. Render shared UI via LocalModelProvider + AiConnectionSettingsPanel
    const html = renderToStaticMarkup(
      React.createElement(UiLocaleProvider,null,React.createElement(AiSessionProvider, {
        children: React.createElement(LocalModelProvider, {
          controller: unsupportedCacheCtrl,
          children: React.createElement(AiConnectionSettingsPanel, null),
        }),
      })),
    );
    expect(html).toContain('Local home folder (read-only)');
    expect(html).toContain('Read-only user directory');
    expect(html).toContain('127.0.0.1 loopback mode');
    expect(html).toContain('Files installed');
    expect(html).toContain('Not loaded');
    expect(html).not.toContain('local-model-clear-managed-btn');
    expect(html).not.toContain('AI ready');

    // 3. Clearing browser cache NEVER deletes local disk model files
    await unsupportedCacheCtrl.clearInstalledModel();
    expect(managedClearCalls).toBe(0);
    expect(hostFetches).toBeGreaterThan(0);

    // 4. Delete external weights on disk -> falls back cleanly to pre-populated Browser Cache Storage without Hub download!
    const fallbackCtrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: {
        isSecureContext: true,
        cacheStorage,
        subtle: globalThis.crypto.subtle,
        nowIso: () => '2026-12-03T18:35:00.000Z',
      },
      localHostBridge: loopbackBridge,
      fetchFn: async (url) => {
        const rel = url.slice(manifest.resolveBaseUrl.length + 1);
        return new Response(payloadsByPath.get(rel)!.slice(), { status: 200 });
      },
    });
    // Temporarily move portable dir away to install browser cache cleanly
    const tempMoved = path.join(fakeHome, 'temp-moved-onnx');
    await fsPromises.rename(portableDir, tempMoved);
    const browserInstalled = await fallbackCtrl.installOrRepair();
    expect(browserInstalled.status).toBe('files-installed');
    expect(browserInstalled.installSourceKind).toBe('browser-cache');

    // Restore portable dir -> local dir wins without touching browser cache; then corrupt local dir -> falls back to browser cache
    await fsPromises.rename(tempMoved, portableDir);
    const localWins = await fallbackCtrl.initializeCheck({ refreshLocal: true });
    expect(localWins.installSourceKind).toBe('portable-home-local-dir');

    await fsPromises.rm(path.join(portableDir, 'onnx', 'model_q4.onnx_data'));
    const fellBack = await fallbackCtrl.initializeCheck({ refreshLocal: true });
    expect(fellBack.status).toBe('files-installed');
    expect(fellBack.installSourceKind).toBe('browser-cache');

    // 5. Hosted context makes ZERO local host probe requests
    let hostedProbes = 0;
    const hostedCtrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: {
        isSecureContext: true,
        cacheStorage,
        subtle: globalThis.crypto.subtle,
      },
      localHostBridge: createFetchLocalHostBridge({
        isLoopback: () => false,
        fetchFn: async () => {
          hostedProbes++;
          throw new Error('Hosted mode must never probe loopback bridge');
        },
      }),
    });
    const hostedCheck = await hostedCtrl.initializeCheck();
    expect(hostedCheck.status).toBe('files-installed');
    expect(hostedCheck.installSourceKind).toBe('browser-cache');
    expect(hostedProbes).toBe(0);
  });

  it('discards stale local asset reads if sourceGeneration changes mid-flight', async () => {
    const { manifest, payloadsByPath } = await createSyntheticLocalFixture();
    let resolveSlowAsset!: (res: { ok: true; bytes: Uint8Array; sourceKind: 'portable-home-local-dir' }) => void;

    const slowBridge = createFetchLocalHostBridge({
      isLoopback: () => true,
      fetchFn: async () => new Response('{}'),
    });
    slowBridge.fetchStatus = async () => ({
      loopbackHostEnabled: true,
      activeSource: {
        kind: 'portable-home-local-dir',
        label: 'Existing local model (~/embeddinggemma-2-onnx)',
        readOnly: true,
        verifiedFiles: manifest.assets.map((a) => a.path),
        verifiedBytes: manifest.totalRequiredBytes,
        totalBytesRequired: manifest.totalRequiredBytes,
      },
      managedSource: null,
      managedInstall: null,
    });
    slowBridge.fetchAssetBytes = () =>
      new Promise((resolve) => {
        resolveSlowAsset = resolve;
      });

    const ctrl = new LocalModelInstallationController({
      manifest,
      cacheEnv: {
        isSecureContext: true,
        cacheStorage: new FakeCacheStorage(),
        subtle: globalThis.crypto.subtle,
      },
      localHostBridge: slowBridge,
    });

    await ctrl.initializeCheck();
    const pendingAssetRead = ctrl.readValidatedAssetBytes('config.json');
    await ctrl.clearInstalledModel(); // bumps sourceGeneration while asset read is pending

    resolveSlowAsset({
      ok: true,
      bytes: payloadsByPath.get('config.json')!,
      sourceKind: 'portable-home-local-dir',
    });

    const staleOutcome = await pendingAssetRead;
    expect(staleOutcome.ok).toBe(false);
    if (!staleOutcome.ok) {
      expect(staleOutcome.errorCode).toBe('SOURCE_STALE_OR_CHANGED');
    }
  });
});
