import { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import { createEmptyPhraseEditorialWorkspace, PHRASEBANK_LIMITS } from '@/domain/phrasebank';
import { PhrasebankSessionController } from '@/features/phrasebank/phrasebank-controller';

const TS = '2026-12-02T12:00:00.000Z';

export async function runPhrasebankPersistenceHarness(prefix: string) {
  const writerRepo = new DexieLibraryRepository(`${prefix}-shared`);
  const staleRepo = new DexieLibraryRepository(`${prefix}-shared`);
  const writer = new PhrasebankSessionController({ workspaceStore: writerRepo, nowIso: () => TS });
  const staleTab = new PhrasebankSessionController({ workspaceStore: staleRepo, nowIso: () => TS });
  try {
    const defaultAbsent = !(await writer.inspectDurableWorkspace());
    const explicitOptIn = await writer.enableDurablePersistence();
    const staleOpened = await staleTab.openDurableWorkspace();
    const staleProposal = await staleTab.proposeCreatePhrase({
      kind: 'phrase', rhetoricalFunction: 'methods-analysis', section: 'methods', register: 'formal-academic',
      equivalenceKind: 'unpaired', firstVariantText: 'stale browser tab phrase',
      firstVariantLanguage: { kind: 'language', tag: 'en' }, firstVariantRole: 'preferred',
    });
    const writerProposal = await writer.proposeCreatePhrase({
      kind: 'phrase', rhetoricalFunction: 'methods-analysis', section: 'methods', register: 'formal-academic',
      equivalenceKind: 'unpaired', firstVariantText: 'current browser tab phrase',
      firstVariantLanguage: { kind: 'language', tag: 'en' }, firstVariantRole: 'preferred',
    });
    const writerApply = await writer.approveAndApplyProposal();
    const staleApply = await staleTab.approveAndApplyProposal();
    const afterRace = await writerRepo.readPhrasebankWorkspace();
    const staleRejected = staleApply.status === 'conflict' && staleTab.getState().workspace.workspaceRevision === 0;

    let enteredCas!: () => void;
    let releaseCas!: () => void;
    const casEntered = new Promise<void>((resolve) => { enteredCas = resolve; });
    const casGate = new Promise<void>((resolve) => { releaseCas = resolve; });
    const originalCas = writerRepo.compareAndSwapPhrasebankWorkspace.bind(writerRepo);
    writerRepo.compareAndSwapPhrasebankWorkspace = async (...args) => {
      enteredCas();
      await casGate;
      return originalCas(...args);
    };
    const variantProposal = await writer.proposeAddVariant({
      phraseId: writer.getState().workspace.phrases[0].id,
      text: 'second reviewed variant',
      language: { kind: 'language', tag: 'en' },
      role: 'alternative',
    });
    const applyDuringCas = writer.approveAndApplyProposal();
    await casEntered;
    writer.stopDurablePersistence();
    const stopBlockedDuringApply = writer.getState().persistenceIdentity !== null && Boolean(writer.getState().error);
    releaseCas();
    const secondApply = await applyDuringCas;
    writerRepo.compareAndSwapPhrasebankWorkspace = originalCas;

    writer.stopDurablePersistence();
    writer.clearSession();
    const preservedAfterClear = (await writerRepo.readPhrasebankWorkspace())?.workspaceRevision === 2;
    const explicitReopen = await writer.openDurableWorkspace();
    const reopenedRevision = writer.getState().workspace.workspaceRevision;

    const empty = createEmptyPhraseEditorialWorkspace();
    const huge = {
      ...empty,
      phrases: Array.from({ length: 30 }, (_, index) => ({
        id: `capacity-phrase-${index}`, revision: 0, kind: 'phrase' as const,
        rhetoricalFunction: 'methods-analysis' as const, section: 'methods' as const,
        register: 'formal-academic' as const, equivalenceKind: 'unpaired' as const,
        relatedCanonicalConceptIds: [], archived: false, sourceMarker: 'user-authored' as const,
        createdAt: TS, updatedAt: TS,
      })),
      variants: Array.from({ length: 30 }, (_, index) => ({
        id: `capacity-variant-${index}`, phraseId: `capacity-phrase-${index}`, revision: 0,
        text: `${index}${'x'.repeat(PHRASEBANK_LIMITS.maxFieldChars - String(index).length)}`,
        language: { kind: 'language' as const, tag: 'en' as const }, role: 'preferred' as const,
        createdAt: TS, updatedAt: TS,
      })),
    };
    let capacityRejected = false;
    try { await writerRepo.createPhrasebankWorkspace(huge, TS); } catch { capacityRejected = true; }
    const oversizedNotStored = (await writerRepo.readPhrasebankWorkspace())?.workspaceRevision === 2;

    return {
      defaultAbsent,
      explicitOptIn,
      staleOpened,
      proposalsCreated: Boolean(staleProposal && writerProposal),
      writerApply: writerApply.status,
      staleRejected,
      durableRevisionAfterRace: afterRace?.workspaceRevision,
      stopBlockedDuringApply: stopBlockedDuringApply && secondApply.status === 'applied' && Boolean(variantProposal),
      preservedAfterClear,
      explicitReopen,
      reopenedRevision,
      capacityRejected,
      oversizedNotStored,
    };
  } finally {
    writer.unmount();
    staleTab.unmount();
    writerRepo.close();
    staleRepo.close();
    await writerRepo.deleteDatabaseForTest();
  }
}

Object.assign(window, { __runPhrasebankPersistenceHarness: runPhrasebankPersistenceHarness });
