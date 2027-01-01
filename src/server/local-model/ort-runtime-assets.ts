/**
 * Strict hardcoded allowlist of ONNX Runtime Web JS/WASM assets provided by
 * `onnxruntime-web` inside `@huggingface/transformers@4.3.2`.
 * Never reads arbitrary paths, directory listings, or user directories.
 */
const ALLOWED_ORT_RUNTIME_ASSETS: ReadonlyMap<
  string,
  { readonly filename: string; readonly contentType: string }
> = new Map([
  [
    'ort-wasm-simd-threaded.asyncify.mjs',
    {
      filename: 'ort-wasm-simd-threaded.asyncify.mjs',
      contentType: 'application/javascript; charset=utf-8',
    },
  ],
  [
    'ort-wasm-simd-threaded.asyncify.wasm',
    {
      filename: 'ort-wasm-simd-threaded.asyncify.wasm',
      contentType: 'application/wasm',
    },
  ],
  [
    'ort-wasm-simd-threaded.mjs',
    {
      filename: 'ort-wasm-simd-threaded.mjs',
      contentType: 'application/javascript; charset=utf-8',
    },
  ],
  [
    'ort-wasm-simd-threaded.wasm',
    {
      filename: 'ort-wasm-simd-threaded.wasm',
      contentType: 'application/wasm',
    },
  ],
  [
    'ort-wasm-simd-threaded.jsep.mjs',
    {
      filename: 'ort-wasm-simd-threaded.jsep.mjs',
      contentType: 'application/javascript; charset=utf-8',
    },
  ],
  [
    'ort-wasm-simd-threaded.jsep.wasm',
    {
      filename: 'ort-wasm-simd-threaded.jsep.wasm',
      contentType: 'application/wasm',
    },
  ],
  [
    'ort-wasm-simd-threaded.jspi.mjs',
    {
      filename: 'ort-wasm-simd-threaded.jspi.mjs',
      contentType: 'application/javascript; charset=utf-8',
    },
  ],
  [
    'ort-wasm-simd-threaded.jspi.wasm',
    {
      filename: 'ort-wasm-simd-threaded.jspi.wasm',
      contentType: 'application/wasm',
    },
  ],
]);

export function resolveAllowlistedOrtRuntimeAsset(
  requestedFile: string,
): { readonly filename: string; readonly contentType: string } | null {
  if (typeof requestedFile !== 'string' || requestedFile.length === 0) {
    return null;
  }
  return ALLOWED_ORT_RUNTIME_ASSETS.get(requestedFile) ?? null;
}

export function getAllowedOrtRuntimeFilenames(): readonly string[] {
  return Array.from(ALLOWED_ORT_RUNTIME_ASSETS.keys());
}
