import fs from 'node:fs';
import { promises as fsPromises } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { resolveAllowlistedOrtRuntimeAsset } from '@/server/local-model/ort-runtime-assets';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ file: string }> },
) {
  const { file } = await context.params;
  const entry = resolveAllowlistedOrtRuntimeAsset(file);
  if (!entry) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'ORT_RUNTIME_ASSET_NOT_FOUND',
        errorMessage: 'Requested ONNX Runtime Web asset is not in the pinned allowlist.',
      },
      { status: 404 },
    );
  }

  const distRoot = path.resolve(
    process.cwd(),
    'node_modules',
    'onnxruntime-web',
    'dist',
  );
  const fullPath = path.resolve(distRoot, entry.filename);
  const relative = path.relative(distRoot, fullPath);
  if (
    relative !== entry.filename ||
    relative.startsWith('..') ||
    path.isAbsolute(relative)
  ) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'ORT_RUNTIME_ASSET_BLOCKED',
        errorMessage: 'Asset path verification failed.',
      },
      { status: 403 },
    );
  }

  let stat: fs.Stats;
  try {
    stat = await fsPromises.lstat(fullPath);
  } catch {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'ORT_RUNTIME_ASSET_MISSING',
        errorMessage: 'Bundled ONNX Runtime Web asset is not installed.',
      },
      { status: 404 },
    );
  }

  if (stat.isSymbolicLink() || !stat.isFile()) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'ORT_RUNTIME_ASSET_BLOCKED',
        errorMessage: 'ONNX Runtime Web asset must be a regular file.',
      },
      { status: 403 },
    );
  }

  const bytes = await fsPromises.readFile(fullPath);
  return new NextResponse(bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      'content-type': entry.contentType,
      'content-length': String(bytes.byteLength),
      'cache-control': 'public, max-age=3600',
      'x-content-type-options': 'nosniff',
    },
  });
}
