import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { inspectAllLocalModelSources } from '@/server/local-model/local-model-filesystem';
import {
  LOCAL_MODEL_NO_STORE_HEADERS,
  verifyTrustedLoopbackRequest,
} from '@/server/local-model/loopback-guard';
import {
  getSharedManagedLocalInstaller,
  ManagedDiskInstallError,
} from '@/server/local-model/managed-local-installer';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ManageRequestSchema = z
  .object({
    action: z.enum(['install', 'repair', 'cancel', 'clear']),
    confirmClear: z.boolean().optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  const guard = verifyTrustedLoopbackRequest({
    method: 'POST',
    headers: req.headers,
    requireOrigin: true,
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

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'INVALID_JSON',
        errorMessage: 'Request body must be valid JSON.',
      },
      { status: 400, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }

  const parsed = ManageRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: 'INVALID_MANAGE_REQUEST',
        errorMessage:
          'Only explicit managed actions (install, repair, cancel, clear) with zero custom path fields are allowed.',
      },
      { status: 400, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }

  const installer = getSharedManagedLocalInstaller();
  const { action, confirmClear } = parsed.data;

  try {
    if (action === 'install' || action === 'repair') {
      const existingReport = await inspectAllLocalModelSources();
      if (existingReport.activeSource) {
        return NextResponse.json(
          {
            ok: true,
            loopbackHostEnabled: true,
            report: existingReport,
            managedInstall: await installer.refreshStateFromDisk(),
          },
          { status: 200, headers: LOCAL_MODEL_NO_STORE_HEADERS },
        );
      }

      // Start bounded background install or await completion?
      // Trigger start and immediately return 202 unless already synchronously settled
      const taskPromise = installer.startInstallOrRepair();
      await Promise.race([
        taskPromise,
        new Promise<void>((resolve) => setTimeout(resolve, 15)),
      ]);
      const report = await inspectAllLocalModelSources();
      const managedInstall = installer.getState();

      return NextResponse.json(
        {
          ok: managedInstall.status !== 'error',
          loopbackHostEnabled: true,
          report,
          managedInstall,
        },
        {
          status:
            managedInstall.status === 'downloading' ||
            managedInstall.status === 'validating'
              ? 202
              : 200,
          headers: LOCAL_MODEL_NO_STORE_HEADERS,
        },
      );
    }

    if (action === 'cancel') {
      const managedInstall = await installer.cancel();
      const report = await inspectAllLocalModelSources();
      return NextResponse.json(
        {
          ok: true,
          loopbackHostEnabled: true,
          report,
          managedInstall,
        },
        { status: 200, headers: LOCAL_MODEL_NO_STORE_HEADERS },
      );
    }

    const managedInstall = await installer.clearManagedDirectory(
      Boolean(confirmClear),
    );
    const report = await inspectAllLocalModelSources({ forceRehash: true });
    return NextResponse.json(
      {
        ok: true,
        loopbackHostEnabled: true,
        report,
        managedInstall,
      },
      { status: 200, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  } catch (err) {
    const isKnown = err instanceof ManagedDiskInstallError;
    return NextResponse.json(
      {
        ok: false,
        loopbackHostEnabled: true,
        errorCode: isKnown ? err.errorCode : 'MANAGE_OPERATION_FAILED',
        errorMessage: isKnown
          ? err.message
          : 'Managed local model operation failed.',
      },
      { status: 400, headers: LOCAL_MODEL_NO_STORE_HEADERS },
    );
  }
}
