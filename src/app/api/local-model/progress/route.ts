import { NextRequest, NextResponse } from 'next/server';
import {
  LOCAL_MODEL_NO_STORE_HEADERS,
  verifyTrustedLoopbackRequest,
} from '@/server/local-model/loopback-guard';
import { getSharedManagedLocalInstaller } from '@/server/local-model/managed-local-installer';
import { createManagedProgressStreamResponse } from '@/server/local-model/managed-local-progress-stream';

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
        loopbackHostEnabled: false,
        errorCode: guard.errorCode,
        errorMessage: guard.errorMessage,
      },
      { status: guard.status, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }

  const installer = getSharedManagedLocalInstaller();
  return createManagedProgressStreamResponse(installer, req.signal);
}
