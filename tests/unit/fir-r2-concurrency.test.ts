import { describe, expect, it } from 'vitest';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';
import { serializePhraseEditorialPortableWorkspace } from '@/domain/phrasebank-portable';
import { WritingQaSessionController } from '@/features/writing-qa/writing-qa-controller';
import { TurkishSessionController } from '@/features/turkish/turkish-controller';
import {
  LibraryMutationGuard,
  shouldApplyLibraryProposal,
  shouldApplyLibrarySnapshot,
} from '@/features/library/library-guards';

function makeSlowPortableFile(name: string, bytes: Uint8Array, delayMs: number): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  const origArrayBuffer = file.arrayBuffer.bind(file);
  Object.defineProperty(file, 'arrayBuffer', {
    value: () =>
      new Promise<ArrayBuffer>((resolve, reject) => {
        setTimeout(() => {
          origArrayBuffer().then(resolve, reject);
        }, delayMs);
      }),
  });
  return file;
}

describe('FIR-R2 concurrency & lifecycle hardening', () => {
  it('WritingQaSessionController: invalidates pre-dispose async work across StrictMode dispose -> activate', async () => {
    const ctrl = new WritingQaSessionController();
    ctrl.activate();
    ctrl.setSingleText('Periodontal ligament cells express TNF-α.');

    // Start an async audit and an async sample policy load before unmount
    const auditPromise = ctrl.runAudit();
    const policyPromise = ctrl.loadSyntheticWp05EditorialSample();

    // Simulate React StrictMode unmount -> remount synchronously
    ctrl.dispose();
    ctrl.activate();

    const [auditRes, policyApplied] = await Promise.all([auditPromise, policyPromise]);

    expect(auditRes).toBeNull();
    expect(policyApplied).toBe(false);
    // Remounted controller must stay clean: no stale errorMessage or pre-dispose policy
    expect(ctrl.getState().errorMessage).toBeNull();
    expect(ctrl.getState().status).toBe('idle');
    expect(ctrl.getState().policyWorkspace).toBeNull();
    expect(ctrl.getState().loadedPolicy).toBeNull();
  });

  it('WritingQaSessionController: clearPolicy cancels in-flight sample policy load and prevents stale overwrite', async () => {
    const ctrl = new WritingQaSessionController();
    ctrl.activate();

    const loadPromise = ctrl.loadSyntheticWp05EditorialSample();
    ctrl.clearPolicy();

    const applied = await loadPromise;
    expect(applied).toBe(false);
    expect(ctrl.getState().policyWorkspace).toBeNull();
    expect(ctrl.getState().loadedPolicy).toBeNull();
  });

  it('WritingQaSessionController: slow portable policy upload cannot clobber clearSession or newer failed upload', async () => {
    const ctrl = new WritingQaSessionController();
    ctrl.activate();

    const sample = buildSyntheticPhraseEditorialSample();
    const serialized = await serializePhraseEditorialPortableWorkspace(sample);
    const slowValidFile = makeSlowPortableFile(
      'slow-valid.json',
      new TextEncoder().encode(serialized.jsonText),
      40,
    );

    // Scenario A: slow upload followed by clearSession
    const p1 = ctrl.loadPortablePolicyFile(slowValidFile, true);
    ctrl.clearSession(null);
    const applied1 = await p1;
    expect(applied1).toBe(false);
    expect(ctrl.getState().policyWorkspace).toBeNull();
    expect(ctrl.getState().loadedPolicy).toBeNull();

    // Scenario B: slow valid upload followed synchronously by an unconsented/invalid newer upload
    const p2 = ctrl.loadPortablePolicyFile(slowValidFile, true);
    await expect(
      ctrl.loadPortablePolicyFile(new File(['{}'], 'bad.json', { type: 'application/json' }), false),
    ).rejects.toThrow(/synthetic-only consent/i);

    const applied2 = await p2;
    expect(applied2).toBe(false);
    expect(ctrl.getState().policyWorkspace).toBeNull();
  });

  it('WritingQaSessionController: clearPolicy supersedes in-flight selectPolicyProfile', async () => {
    const ctrl = new WritingQaSessionController();
    ctrl.activate();
    await ctrl.loadSyntheticWp05EditorialSample();
    const firstProfileId = ctrl.getState().selectedPolicyProfileId;
    expect(firstProfileId).toBeTruthy();

    const pSelect = ctrl.selectPolicyProfile(firstProfileId);
    ctrl.clearPolicy();
    const applied = await pSelect;

    expect(applied).toBe(false);
    expect(ctrl.getState().policyWorkspace).toBeNull();
    expect(ctrl.getState().selectedPolicyProfileId).toBeNull();
    expect(ctrl.getState().loadedPolicy).toBeNull();
  });

  it('TurkishSessionController: invalidates pre-dispose runAnalysis cancellation notice across StrictMode dispose -> activate', async () => {
    const ctrl = new TurkishSessionController();
    ctrl.activate();
    ctrl.setText('Periodontal ligament hücreleri üzerinde inceleme.');

    const runPromise = ctrl.runAnalysis();
    ctrl.dispose();
    ctrl.activate();

    const res = await runPromise;
    expect(res).toBeNull();
    expect(ctrl.getState().status).toBe('idle');
    expect(ctrl.getState().errorMessage).toBeNull();
  });

  it('LibraryMutationGuard: prevents double-submit approve and suppresses stale snapshot/proposal commits', () => {
    const guard = new LibraryMutationGuard();

    // Double-click approve synchronous lock
    expect(guard.tryAcquireApply()).toBe(true);
    expect(guard.tryAcquireApply()).toBe(false);
    guard.releaseApply();
    expect(guard.tryAcquireApply()).toBe(true);
    guard.releaseApply();

    // Stale snapshot load suppression
    expect(
      shouldApplyLibrarySnapshot({ mounted: true, capturedSeq: 2, currentSeq: 2 }),
    ).toBe(true);
    expect(
      shouldApplyLibrarySnapshot({ mounted: true, capturedSeq: 1, currentSeq: 2 }),
    ).toBe(false);
    expect(
      shouldApplyLibrarySnapshot({ mounted: false, capturedSeq: 2, currentSeq: 2 }),
    ).toBe(false);

    // Stale proposal suppression (revision moved or sequence advanced or applying)
    expect(
      shouldApplyLibraryProposal({
        mounted: true,
        applying: false,
        capturedSeq: 3,
        currentSeq: 3,
        capturedRevision: 4,
        currentRevision: 4,
      }),
    ).toBe(true);
    expect(
      shouldApplyLibraryProposal({
        mounted: true,
        applying: true,
        capturedSeq: 3,
        currentSeq: 3,
        capturedRevision: 4,
        currentRevision: 4,
      }),
    ).toBe(false);
    expect(
      shouldApplyLibraryProposal({
        mounted: true,
        applying: false,
        capturedSeq: 3,
        currentSeq: 4,
        capturedRevision: 4,
        currentRevision: 4,
      }),
    ).toBe(false);
    expect(
      shouldApplyLibraryProposal({
        mounted: true,
        applying: false,
        capturedSeq: 3,
        currentSeq: 3,
        capturedRevision: 4,
        currentRevision: 5,
      }),
    ).toBe(false);
  });
});
