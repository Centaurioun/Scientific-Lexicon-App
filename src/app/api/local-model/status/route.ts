import { NextRequest, NextResponse } from 'next/server';
import {
  inspectAllLocalModelSources,
  type LocalModelDirectoryStatusReport,
} from '@/server/local-model/local-model-filesystem';
import {
  LOCAL_MODEL_NO_STORE_HEADERS,
  verifyTrustedLoopbackRequest,
} from '@/server/local-model/loopback-guard';
import {
  getSharedManagedLocalInstaller,
  type ManagedDiskInstallState,
} from '@/server/local-model/managed-local-installer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface LocalModelHostStatusResponse {
  readonly ok: boolean;
  readonly loopbackHostEnabled: boolean;
  readonly report?: LocalModelDirectoryStatusReport;
  readonly managedInstall?: ManagedDiskInstallState;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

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
      } satisfies LocalModelHostStatusResponse,
      { status: guard.status, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }

  const refreshParam = req.nextUrl.searchParams.get('refresh');
  const forceRehash = refreshParam === '1' || refreshParam === 'true';

  const report = await inspectAllLocalModelSources({ forceRehash });
  const installer = getSharedManagedLocalInstaller();
  const currentInstallState = installer.getState();
  const managedInstall =
    currentInstallState.status === 'downloading' ||
    currentInstallState.status === 'validating'
      ? currentInstallState
      : installer.syncStateFromSummary(report.managedSource, {
          preserveError: !forceRehash,
        });

  return NextResponse.json(
    {
      ok: true,
      loopbackHostEnabled: true,
      report,
      managedInstall,
    } satisfies LocalModelHostStatusResponse,
    { status: 200, headers: LOCAL_MODEL_NO_STORE_HEADERS },
  );
}
