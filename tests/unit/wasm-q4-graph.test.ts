import { InferenceSession, Tensor, env } from 'onnxruntime-web';
import { describe, expect, it } from 'vitest';
import { PINNED_EMBEDDING_GEMMA2_MANIFEST as manifest } from '@/domain/local-model-manifest';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { createScopedManifestCache } from '@/features/local-model/transformers-embeddinggemma2';

const graphPath = 'onnx/model_q4.onnx';
const output = '/model/embed_tokens/Gather/output_0';

// An in-memory ONNX model with synthetic rows supplied as inputs. Pad name
// and doc_string to match the pinned wire layout without shipping a model.
function syntheticGraph() {
  function field(tag: number, payload: number[] | string) {
    const data = typeof payload === 'string' ? [...Buffer.from(payload)] : payload;
    const n = data.length;
    const length = n < 128 ? [n] : n < 16384 ? [(n & 127) | 128, n >> 7] :
      [(n & 127) | 128, ((n >> 7) & 127) | 128, n >> 14];
    return [tag, ...length, ...data];
  }
  function tensor(name: string, type: number, dims: number[], tag = 90) {
    const shape = dims.flatMap(d => field(10, d < 128 ? [8, d] : [8, 128 | (d & 127), d >> 7]));
    return field(tag, [...field(10, name), ...field(18, field(10, [8, type, ...field(18, shape)]))]);
  }
  const body = [
    ...field(18, 'n'.repeat(3695)),
    ...field(10, [
      ...field(26, 'g'.repeat(176)), ...field(34, 'GatherBlockQuantized'), ...field(50, 'd'.repeat(87)),
    ]),
    ...tensor('input_ids', 7, [2, 3]),
    ...tensor('model_embed_tokens_weight_quant', 2, [2, 256]),
    ...tensor('model_embed_tokens_weight_scales', 1, [2, 16]),
    ...tensor('model_embed_tokens_weight_zp', 2, [2, 8]),
    ...tensor(output, 1, [2, 3, 512], 98),
  ];
  const graph = [...body, ...field(50, ' '.repeat(490698 - body.length - 4))];
  return Uint8Array.from([
    8, 10, ...field(18, 'syntheticTF'), ...field(58, graph),
    ...field(66, [10, 0, 16, 21]), ...field(66, [...field(10, 'com.microsoft'), 16, 1]),
  ]);
}

// Stub only the already-verified resolver boundary, never a production cache.
async function readGraph(bytes: Uint8Array, backend: 'wasm' | 'webgpu') {
  const install = new LocalModelInstallationController({ localHostBridge: null });
  const entry = manifest.assets.find(a => a.path === graphPath)!;
  const cache = createScopedManifestCache({
    backend,
    expectedSourceGeneration: 1, expectedSourceKind: 'browser-cache', isAborted: () => false,
    resolver: {
      getManifest: () => manifest,
      getInstallState: () => ({
        ...install.getInstallState(), sourceGeneration: 1, status: 'files-installed', installSourceKind: 'browser-cache',
      }),
      hasValidatedAsset: async () => true,
      readValidatedAssetBytes: async () => ({ ok: true, bytes, entry, sourceKind: 'browser-cache' }),
    },
  });
  const response = await cache.match(manifest.resolveBaseUrl + '/' + graphPath);
  const data = new Uint8Array(await response!.arrayBuffer());
  expect(Number(response!.headers.get('content-length'))).toEqual(data.byteLength);
  return data;
}

describe('Q4 embedding lookup in WASM', () => {
  it('keeps WebGPU and source bytes intact and rejects an unexpected layout on WASM', async () => {
    const original = syntheticGraph();
    const bytes = original.slice();
    await readGraph(bytes, 'wasm');
    expect(Buffer.from(bytes).equals(original)).toBe(true);
    expect(Buffer.from(await readGraph(bytes, 'webgpu')).equals(original)).toBe(true);
    await expect(readGraph(bytes.subarray(1), 'wasm')).rejects.toThrow(/layout/);
    bytes[3901] = 0;
    await expect(readGraph(bytes, 'wasm')).rejects.toThrow(/layout/);
  });

  it('executes the replacement in the locked WASM runtime with packed zero points and signed scales', async () => {
    const bytes = await readGraph(syntheticGraph(), 'wasm');
    const previousThreads = env.wasm.numThreads;
    let session: InferenceSession | undefined;
    try {
      env.wasm.numThreads = 1;
      session = await InferenceSession.create(bytes, { executionProviders: ['wasm'] });
      const ids = BigInt64Array.of(1n, 0n, 1n, 1n, 1n, 0n);
      const weights = Uint8Array.from({ length: 512 }, (_, i) => ((19 * i) ^ 174) + (i >> 8));
      const zero = Uint8Array.from({ length: 16 }, (_, i) => (i * 17) ^ 141);
      const scales = Float32Array.from({ length: 32 }, (_, i) => (i - 16) / 16);
      const result = await session.run({
        input_ids: new Tensor('int64', ids, [2, 3]),
        model_embed_tokens_weight_quant: new Tensor('uint8', weights, [2, 256]),
        model_embed_tokens_weight_scales: new Tensor('float32', scales, [2, 16]),
        model_embed_tokens_weight_zp: new Tensor('uint8', zero, [2, 8]),
      });
      const nibble = (a: Uint8Array, i: number) => (a[i >> 1] >> ((i % 2) * 4)) & 15;
      const expected = Float32Array.from({ length: 3072 }, (_, i) => {
        const index = Number(ids[Math.floor(i / 512)]) * 512 + i % 512;
        const block = Math.floor(index / 32);
        return (nibble(weights, index) - nibble(zero, block)) * scales[block];
      });
      expect(result[output].dims).toEqual([2, 3, 512]);
      expect(result[output].data).toEqual(expected);
    } finally {
      env.wasm.numThreads = previousThreads;
      await session?.release();
    }
  });
});
