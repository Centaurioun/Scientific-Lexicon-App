import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DexieDerivedSemanticIndexStore } from '@/adapters/storage/derived-semantic-index';
import {
  DexieLibraryRepository,
  inspectBrowserStorageStatus,
  probeIndexedDbAccess,
} from '@/adapters/storage/dexie-library';
import { POST as embeddingsGeminiPost } from '@/app/api/embeddings/gemini/route';
import { GET as localModelStatusGet } from '@/app/api/local-model/status/route';
import { buildAdditiveImportPlan } from '@/application/import-planner';
import { createWorkspaceBundleEnvelope } from '@/application/workspace-bundle';
import { DELIMITED_INTAKE_LIMITS } from '@/domain/delimited-intake';
import {
  GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED,
  planReviewedAdditiveImportBatches,
  stageControlledSyntheticQualificationPreset,
} from '@/domain/general-delimited-intake';
import { createEmptySnapshot } from '@/domain/schema';
import {
  applyStagingMapping,
  STAGING_MAPPING_SCHEMA_VERSION,
  type StagingMappingSpec,
} from '@/domain/staging-mapping';
import {
  buildSuggestedInitialDecisions,
  evaluateStagingReview,
} from '@/domain/staging-review';
import { DocumentContextProvider } from '@/features/document-context/DocumentContextProvider';
import {
  createFetchLocalHostBridge,
  isBrowserLoopbackHostContext,
} from '@/features/local-model/local-host-bridge';
import { LocalModelInstallationController } from '@/features/local-model/local-model-installer';
import { LocalModelProvider } from '@/features/local-model/LocalModelProvider';
import { SemanticIndexProvider } from '@/features/semantic-index/SemanticIndexProvider';
import {
  LOCAL_MODEL_CUSTOM_HEADER,
  LOCAL_MODEL_CUSTOM_HEADER_VALUE,
} from '@/server/local-model/loopback-guard';

const PRESET_MAPPING_SPEC: StagingMappingSpec = {
  mappingVersion: STAGING_MAPPING_SCHEMA_VERSION,
  termColumnIndex: 1,
  languageSource: { kind: 'column', columnIndex: 2, missingPolicy: 'error' },
  roleSource: { kind: 'column', columnIndex: 3, missingPolicy: 'unspecified' },
  groupKeyColumnIndex: 0,
  textTransform: 'none',
};

describe('FC-B10: Integrated Verification & Regression Safeguards', () => {
  const originalEnv = { ...process.env };
  const originalIndexedDbDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'indexedDB',
  );
  const originalWindowDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'window',
  );

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    if (originalIndexedDbDescriptor) {
      Object.defineProperty(globalThis, 'indexedDB', originalIndexedDbDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'indexedDB');
    }
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, 'window', originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  });

  it('skips startup /api/local-model/status probes on 127.0.0.1 when loopbackHostEnabled is false while preserving fail-closed server 403 enforcement', async () => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: { hostname: '127.0.0.1' },
        isSecureContext: true,
      },
    });
    expect(isBrowserLoopbackHostContext()).toBe(true);

    const fetchSpy = vi.fn(async () => new Response('{}', { status: 403 }));
    const disabledBridge = createFetchLocalHostBridge({
      fetchFn: fetchSpy,
      isLoopback: () => false && isBrowserLoopbackHostContext(),
    });
    const controller = new LocalModelInstallationController({
      localHostBridge: disabledBridge,
      cacheEnv: { isSecureContext: false, cacheStorage: null, subtle: null },
    });

    const state = await controller.initializeCheck();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state.loopbackHostEnabled).toBe(false);

    // Server route itself MUST remain strictly fail-closed 403 when TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE is unset
    delete process.env.TERMFORGE_LOCAL_MODEL_LOOPBACK_MODE;
    const req = new NextRequest('http://127.0.0.1:3100/api/local-model/status', {
      method: 'GET',
      headers: {
        host: '127.0.0.1:3100',
        [LOCAL_MODEL_CUSTOM_HEADER]: LOCAL_MODEL_CUSTOM_HEADER_VALUE,
      },
    });
    const res = await localModelStatusGet(req);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { errorCode?: string };
    expect(body.errorCode).toBe('LOCAL_MODEL_HOST_DISABLED');
  });

  it('handles policy-denied window.indexedDB getters (SecurityError) without uncaught synchronous throws across storage, derived index, and root providers', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() {
        throw new DOMException('Storage denied by policy', 'SecurityError');
      },
    });

    // Probe reports unavailable cleanly with the real denial message
    const probe = probeIndexedDbAccess();
    expect(probe.available).toBe(false);
    expect(probe.reason).toMatch(/Storage denied by policy/i);

    // Derived semantic index store degrades cleanly instead of throwing during provider construction
    const derivedStore = new DexieDerivedSemanticIndexStore('fc10-denied-derived-test');
    expect(derivedStore.isSupported()).toBe(false);
    const metaResult = await derivedStore.readMeta();
    expect(metaResult.ok).toBe(false);

    // Canonical repository inspectStorageState and apply degrade cleanly; snapshot rejects with denial message
    const repo = new DexieLibraryRepository('fc10-denied-canonical-test');
    const inspection = await repo.inspectStorageState();
    expect(inspection.status).toBe('corrupted-or-unavailable');
    if (inspection.status === 'corrupted-or-unavailable') {
      expect(inspection.reason).toMatch(/Storage denied by policy/i);
    }

    await expect(repo.snapshot()).rejects.toThrow(/Storage denied by policy/i);

    const browserStatus = await inspectBrowserStorageStatus(false);
    expect(browserStatus.indexedDbAvailable).toBe(false);

    // Root LocalModelProvider + DocumentContextProvider + SemanticIndexProvider render cleanly under denied IndexedDB
    const html = renderToStaticMarkup(
      React.createElement(LocalModelProvider, {
        loopbackHostEnabled: false,
        children: React.createElement(DocumentContextProvider, {
          children: React.createElement(SemanticIndexProvider, {
            children: React.createElement('div', null, 'fc10-denied-storage-ok'),
          }),
        }),
      }),
    );
    expect(html).toContain('fc10-denied-storage-ok');
  });

  it('reconciles FC09 actual ChangeOp batch counts (166+154=320 and 186+186+108=480) under <=250 invariant and verifies gated flags remain false', async () => {
    expect(GENERAL_UNTRUSTED_CSV_INTAKE_ENABLED).toBe(false);
    expect(DELIMITED_INTAKE_LIMITS.maxAtomicChangeOperations).toBe(250);

    const emptySnap = createEmptySnapshot('fc10-reconcile-gen-1');
    const bundle = await createWorkspaceBundleEnvelope({
      lexiconSnapshot: emptySnap,
      phrasebankSnapshot: null,
    });
    expect(bundle.restorePolicy.combinedCrossStoreDestructiveRestoreEnabled).toBe(false);

    // Preset 1: 160 two-row groups = 320 actionable rows = 320 actual ChangeOps across 2 batches (166 + 154)
    const staged320 = await stageControlledSyntheticQualificationPreset(
      'synth-qual-multibatch-160groups-csv-v1',
    );
    const table320 = applyStagingMapping(
      staged320.stage,
      PRESET_MAPPING_SPEC,
      emptySnap.libraryRevision,
      emptySnap.libraryGeneration,
    );
    const decisions320 = buildSuggestedInitialDecisions(table320, emptySnap);
    const review320 = evaluateStagingReview(table320, emptySnap, decisions320);
    const batches320 = planReviewedAdditiveImportBatches(review320);

    expect(batches320.length).toBe(2);
    expect(batches320.map((b) => b.actualOperationCount)).toEqual([166, 154]);
    expect(batches320.reduce((sum, b) => sum + b.actualOperationCount, 0)).toBe(320);
    for (const batch of batches320) {
      expect(batch.actualOperationCount).toBeLessThanOrEqual(250);
    }

    const batch1Plan = await buildAdditiveImportPlan(review320, emptySnap, {
      batchRowIds: batches320[0].rowIds,
      batchIndex: 0,
      totalBatches: batches320.length,
    });
    expect(batch1Plan.proposal.payload.ops.length).toBe(166);

    // Preset 2: 160 three-row groups = 480 actionable rows = 480 actual ChangeOps across 3 batches (186 + 186 + 108)
    const staged480 = await stageControlledSyntheticQualificationPreset(
      'synth-qual-multibatch-480ops-csv-v1',
    );
    const table480 = applyStagingMapping(
      staged480.stage,
      PRESET_MAPPING_SPEC,
      emptySnap.libraryRevision,
      emptySnap.libraryGeneration,
    );
    const decisions480 = buildSuggestedInitialDecisions(table480, emptySnap);
    const review480 = evaluateStagingReview(table480, emptySnap, decisions480);
    const batches480 = planReviewedAdditiveImportBatches(review480);

    expect(batches480.length).toBe(3);
    expect(batches480.map((b) => b.actualOperationCount)).toEqual([186, 186, 108]);
    expect(batches480.reduce((sum, b) => sum + b.actualOperationCount, 0)).toBe(480);
    for (const batch of batches480) {
      expect(batch.actualOperationCount).toBeLessThanOrEqual(250);
    }
  });

  it('keeps legacy paid /api/embeddings/gemini endpoint permanently fail-closed (HTTP 410)', async () => {
    process.env.TERMFORGE_EXTERNAL_AI_ENABLED = 'true';
    process.env.TERMFORGE_AI_ACCESS_TOKEN = 'fc10-test-caller-token';
    const req = new NextRequest('http://127.0.0.1:3100/api/embeddings/gemini', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-termforge-ai-token': 'fc10-test-caller-token',
      },
      body: JSON.stringify({ items: [{ id: '1', text: 'p53' }] }),
    });
    const res = await embeddingsGeminiPost(req);
    expect(res.status).toBe(410);
    const payload = (await res.json()) as { ok: boolean; errorCode: string };
    expect(payload.ok).toBe(false);
    expect(payload.errorCode).toBe('PAID_EMBEDDING_RETIRED');
  });
});
