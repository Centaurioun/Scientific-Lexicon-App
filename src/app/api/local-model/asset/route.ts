import { NextRequest, NextResponse } from 'next/server';
import { readAssetFromPriorityLocalSource } from '@/server/local-model/local-model-filesystem';
import {
  LOCAL_MODEL_NO_STORE_HEADERS,
  verifyTrustedLoopbackRequest,
} from '@/server/local-model/loopback-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const guard = verifyTrustedLoopbackRequest({
    method: 'GET',
    headers: req.headers,
    requireOrigin: false,
  });

  if (!guard.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: guard.errorCode,
        errorMessage: guard.errorMessage,
      },
      { status: guard.status, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }

  const paramKeys = Array.from(req.nextUrl.searchParams.keys());
  const rawPath = req.nextUrl.searchParams.get('path');
  if (
    paramKeys.length !== 1 ||
    paramKeys[0] !== 'path' ||
    rawPath === null ||
    rawPath.length === 0
  ) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'INVALID_ASSET_QUERY',
        errorMessage:
          'Endpoint requires exactly one manifest-relative "path" query parameter.',
      },
      { status: 400, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }

  const assetResult = await readAssetFromPriorityLocalSource(rawPath);
  if (!assetResult.ok) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: assetResult.errorCode,
        errorMessage: assetResult.errorMessage,
      },
      { status: assetResult.status, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }

  return new NextResponse(assetResult.bytes as unknown as BodyInit, {
    status: 200,
    headers: {
      ...LOCAL_MODEL_NO_STORE_HEADERS,
      'content-type': assetResult.entry.contentType,
      'content-length': String(assetResult.bytes.byteLength),
      'x-termforge-local-source-kind': assetResult.sourceKind,
    },
  });
}
