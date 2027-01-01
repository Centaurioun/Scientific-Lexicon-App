import {
  extractBoundedLocalNgramCandidates,
  type LocalNgramExtractionResult,
  type PhraseSearchFilters,
} from '@/application/phrasebank-discovery';
import {
  exportPhrasebankPresentation,
  type PhrasebankPresentationExportResult,
  type PhrasebankPresentationFormat,
} from '@/application/phrasebank-export';
import {
  applyPhraseEditorialChange,
  approvePhraseEditorialChange,
  proposePhraseEditorialChange,
  type PhraseEditorialChangeOp,
  type ProposedPhraseEditorialChange,
} from '@/application/phrasebank-session';
import {
  createEmptyPhraseEditorialWorkspace,
  isPhraseEditorialWorkspaceEmpty,
  PHRASEBANK_LIMITS,
  PHRASEBANK_SCHEMA_VERSION,
  type AcademicRegister,
  type EditorialProfileLocale,
  type EditorialRuleKind,
  type EditorialRuleScope,
  type ImradSection,
  type PhraseEditorialWorkspaceSnapshot,
  type PhraseEquivalenceKind,
  type PhraseKind,
  type RhetoricalFunction,
  type VariantRole,
} from '@/domain/phrasebank';
import {
  measurePhraseEditorialPortableBudget,
  parseAndVerifyPhraseEditorialPortableBytes,
  planPortableWorkspaceReopen,
  serializePhraseEditorialPortableWorkspace,
  type PhraseEditorialPortableEnvelope,
  type PortableWorkspaceBudget,
  type SerializedPortablePhraseWorkspace,
} from '@/domain/phrasebank-portable';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';
import type { LanguageUse } from '@/domain/schema';
import type { DexieLibraryRepository } from '@/adapters/storage/dexie-library';
import type { PhrasebankWorkspaceIdentity } from '@/domain/phrasebank-persistence';

export interface PortableFileLike {
  readonly name: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface StagedPortableWorkspace {
  readonly filename: string;
  readonly byteLength: number;
  readonly envelope: PhraseEditorialPortableEnvelope;
}

export interface PhrasebankControllerState {
  readonly workspace: PhraseEditorialWorkspaceSnapshot;
  readonly portableBudget: PortableWorkspaceBudget;
  readonly sampleLoaded: boolean;
  readonly pendingProposal: ProposedPhraseEditorialChange | null;
  readonly proposingBusy: boolean;
  readonly applyingProposal: boolean;
  readonly stagedPortable: StagedPortableWorkspace | null;
  readonly stagingPortableBusy: boolean;
  readonly lastSavedPortable: {
    readonly filename: string;
    readonly byteLength: number;
    readonly digest: string;
  } | null;
  readonly lastExportResult: PhrasebankPresentationExportResult | null;
  readonly lastNgramResult: LocalNgramExtractionResult | null;
  readonly notice: string | null;
  readonly error: string | null;
  readonly durableWorkspaceExists: boolean | null;
  readonly persistenceIdentity: PhrasebankWorkspaceIdentity | null;
  readonly persistenceBusy: boolean;
}

export interface CreatePhraseInput {
  readonly kind: PhraseKind;
  readonly rhetoricalFunction: RhetoricalFunction;
  readonly section: ImradSection;
  readonly register: AcademicRegister;
  readonly grammaticalPattern?: string;
  readonly usageRestrictions?: string;
  readonly equivalenceKind: PhraseEquivalenceKind;
  readonly equivalenceNote?: string;
  readonly relatedCanonicalConceptIds?: readonly string[];
  readonly firstVariantText: string;
  readonly firstVariantLanguage: LanguageUse;
  readonly firstVariantRole: VariantRole;
  readonly firstVariantUsageNote?: string;
}

export interface AddVariantInput {
  readonly phraseId: string;
  readonly text: string;
  readonly language: LanguageUse;
  readonly role: VariantRole;
  readonly usageNote?: string;
}

export interface CreateRuleInput {
  readonly kind: EditorialRuleKind;
  readonly language: LanguageUse;
  readonly scopeSection: EditorialRuleScope;
  readonly literalTarget: string;
  readonly preferredReplacement?: string;
  readonly rationale: string;
  readonly caseSensitive: boolean;
  readonly attachToProfileId?: string;
}

export interface CreateProfileInput {
  readonly name: string;
  readonly locale: EditorialProfileLocale;
  readonly description: string;
  readonly ruleIds: readonly string[];
}

export interface PhrasebankControllerDeps {
  readonly onStateChange?: (state: PhrasebankControllerState) => void;
  readonly nowIso?: () => string;
  readonly generateId?: (prefix: string) => string;
  readonly workspaceStore?: DexieLibraryRepository;
}

function defaultGenerateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function optionalTrimmed(raw?: string): string | undefined {
  if (raw === undefined) return undefined;
  return raw.trim().length > 0 ? raw : undefined;
}

/**
 * Session-only, race-hardened state controller for WP05 Phrasebank & Editorial (P7/P8).
 * Enforces:
 * - Empty initial workspace (never auto-loads synthetic sample)
 * - Explicit reviewed proposals (preview -> approve -> apply; zero unreviewed edits)
 * - Zero-gap synchronous pre-dispatch live verification boundary + monotonic generation counters
 * - Pre-read 2 MiB size guard on portable file uploads
 * - No storage writes unless an explicit durable workspace action was taken.
 */
export class PhrasebankSessionController {
  private state: PhrasebankControllerState;
  private mounted = true;
  private sessionEpoch = 0;
  private proposalGen = 0;
  private portableGen = 0;
  private applyingLock = false;
  private readonly onStateChange?: (state: PhrasebankControllerState) => void;
  private readonly nowIso: () => string;
  private readonly generateId: (prefix: string) => string;
  private readonly workspaceStore?: DexieLibraryRepository;

  constructor(deps: PhrasebankControllerDeps = {}) {
    this.onStateChange = deps.onStateChange;
    this.nowIso = deps.nowIso ?? (() => new Date().toISOString());
    this.generateId = deps.generateId ?? defaultGenerateId;
    this.workspaceStore = deps.workspaceStore;
    const initialWorkspace = createEmptyPhraseEditorialWorkspace();
    this.state = {
      workspace: initialWorkspace,
      portableBudget: measurePhraseEditorialPortableBudget(initialWorkspace),
      sampleLoaded: false,
      pendingProposal: null,
      proposingBusy: false,
      applyingProposal: false,
      stagedPortable: null,
      stagingPortableBusy: false,
      lastSavedPortable: null,
      lastExportResult: null,
      lastNgramResult: null,
      notice: null,
      error: null,
      durableWorkspaceExists: null,
      persistenceIdentity: null,
      persistenceBusy: false,
    };
  }

  async inspectDurableWorkspace(): Promise<boolean> {
    if (!this.mounted || !this.workspaceStore) return false;
    try {
      const record = await this.workspaceStore.readPhrasebankWorkspace();
      this.setState({ durableWorkspaceExists: record !== null });
      return record !== null;
    } catch (error) {
      this.setState({
        durableWorkspaceExists: null,
        error: error instanceof Error ? error.message : 'Could not inspect local Phrasebank storage.',
      });
      return false;
    }
  }

  async enableDurablePersistence(): Promise<boolean> {
    if (!this.mounted || !this.workspaceStore || this.state.persistenceBusy) return false;
    const capturedEpoch = this.sessionEpoch;
    const capturedWorkspace = this.state.workspace;
    this.setState({ persistenceBusy: true, error: null });
    try {
      const created = await this.workspaceStore.createPhrasebankWorkspace(capturedWorkspace, this.nowIso());
      if (created.status === 'exists') {
        this.setState({ durableWorkspaceExists: true, error: 'A saved local Phrasebank already exists. Open it explicitly before editing.' });
        return false;
      }
      if (!this.mounted || this.sessionEpoch !== capturedEpoch || this.state.workspace !== capturedWorkspace) {
        await this.workspaceStore.deletePhrasebankWorkspace(created.record);
        return false;
      }
      this.setState({
        durableWorkspaceExists: true,
        persistenceIdentity: created.record,
        notice: 'Local Phrasebank saving is enabled for this browser. The saved copy is separate from canonical library backups.',
      });
      return true;
    } catch (error) {
      this.setState({ error: error instanceof Error ? error.message : 'Could not save the local Phrasebank workspace.' });
      return false;
    } finally {
      this.setState({ persistenceBusy: false });
    }
  }

  async openDurableWorkspace(): Promise<boolean> {
    if (!this.mounted || !this.workspaceStore || this.state.persistenceBusy) return false;
    const capturedEpoch = this.sessionEpoch;
    this.setState({ persistenceBusy: true, error: null });
    try {
      const record = await this.workspaceStore.readPhrasebankWorkspace();
      if (!record) {
        this.setState({ durableWorkspaceExists: false, error: 'No saved local Phrasebank workspace was found.' });
        return false;
      }
      if (!this.mounted || this.sessionEpoch !== capturedEpoch) return false;
      this.sessionEpoch += 1;
      this.proposalGen += 1;
      this.setState({
        workspace: record.snapshot,
        sampleLoaded: false,
        pendingProposal: null,
        durableWorkspaceExists: true,
        persistenceIdentity: record,
        notice: `Opened saved local Phrasebank Rev ${record.workspaceRevision}; reviewed edits will use generation-bound compare-and-swap.`,
      });
      return true;
    } catch (error) {
      this.setState({ error: error instanceof Error ? error.message : 'Could not verify the saved local Phrasebank workspace.' });
      return false;
    } finally {
      this.setState({ persistenceBusy: false });
    }
  }

  stopDurablePersistence(): void {
    if (this.applyingLock || this.state.persistenceBusy) {
      this.setState({ error: 'Wait for the current storage operation to finish before stopping local saving.' });
      return;
    }
    this.sessionEpoch += 1;
    this.proposalGen += 1;
    this.setState({ persistenceIdentity: null, pendingProposal: null, notice: 'Further edits are session-only; the existing saved local copy remains available.' });
  }

  async deleteDurableWorkspace(): Promise<boolean> {
    const identity = this.state.persistenceIdentity;
    if (!this.workspaceStore || !identity || this.state.persistenceBusy) return false;
    this.setState({ persistenceBusy: true, error: null });
    try {
      const result = await this.workspaceStore.deletePhrasebankWorkspace(identity);
      if (result !== 'deleted') {
        this.setState({ persistenceIdentity: null, durableWorkspaceExists: true, error: 'Saved workspace changed in another tab. Reopen it before deleting.' });
        return false;
      }
      this.setState({ persistenceIdentity: null, durableWorkspaceExists: false, notice: 'Saved local Phrasebank deleted; the open session remains in memory only.' });
      return true;
    } catch (error) {
      this.setState({ error: error instanceof Error ? error.message : 'Could not delete the saved local Phrasebank.' });
      return false;
    } finally {
      this.setState({ persistenceBusy: false });
    }
  }

  getState(): PhrasebankControllerState {
    return this.state;
  }

  unmount(): void {
    this.mounted = false;
    this.sessionEpoch += 1;
    this.proposalGen += 1;
    this.portableGen += 1;
  }

  remount(): void {
    this.mounted = true;
  }

  private setState(patch: Partial<PhrasebankControllerState>): void {
    if (!this.mounted) return;
    const nextWorkspace = patch.workspace ?? this.state.workspace;
    const portableBudget =
      patch.workspace !== undefined
        ? measurePhraseEditorialPortableBudget(nextWorkspace)
        : this.state.portableBudget;
    this.state = { ...this.state, ...patch, portableBudget };
    this.onStateChange?.(this.state);
  }

  loadSyntheticSample(options: { confirmDiscardNonEmpty?: boolean } = {}): boolean {
    if (!this.mounted || this.state.persistenceBusy || this.applyingLock) return false;
    const isEmpty = isPhraseEditorialWorkspaceEmpty(this.state.workspace);
    if (!isEmpty && !options.confirmDiscardNonEmpty) {
      this.setState({
        error:
          'Current session workspace is non-empty. Save a portable workspace JSON or confirm discarding session edits before loading the synthetic sample.',
      });
      return false;
    }

    const sample = buildSyntheticPhraseEditorialSample();
    this.sessionEpoch += 1;
    this.proposalGen += 1;
    this.portableGen += 1;
    this.setState({
      workspace: sample,
      persistenceIdentity: null,
      sampleLoaded: true,
      pendingProposal: null,
      proposingBusy: false,
      applyingProposal: false,
      stagedPortable: null,
      stagingPortableBusy: false,
      error: null,
      notice: `Loaded project-authored synthetic EN/TR IMRaD sample (Rev ${sample.workspaceRevision}, ${sample.phrases.length} phrases, ${sample.rules.length} literal advisory rules). Session-only — unsaved edits are lost on reload.`,
    });
    return true;
  }

  clearSession(): void {
    if (this.applyingLock || this.state.persistenceBusy) {
      this.setState({ error: 'Wait for the current Phrasebank storage operation to finish before clearing the session.' });
      return;
    }
    this.sessionEpoch += 1;
    this.proposalGen += 1;
    this.portableGen += 1;
    this.setState({
      workspace: createEmptyPhraseEditorialWorkspace(),
      sampleLoaded: false,
      pendingProposal: null,
      proposingBusy: false,
      applyingProposal: false,
      stagedPortable: null,
      stagingPortableBusy: false,
      lastExportResult: null,
      lastNgramResult: null,
      persistenceIdentity: null,
      error: null,
      notice: 'Cleared the in-memory Phrasebank session. Any previously saved local copy remains unchanged; canonical terminology library was untouched.',
    });
  }

  cancelProposal(): void {
    this.proposalGen += 1;
    this.setState({
      pendingProposal: null,
      proposingBusy: false,
      error: null,
      notice: 'Pending Phrasebank & Editorial proposal canceled. No session state was mutated.',
    });
  }

  private async stageOpsProposal(ops: PhraseEditorialChangeOp[]): Promise<ProposedPhraseEditorialChange | null> {
    if (!this.mounted) return null;
    if (this.state.persistenceBusy || this.applyingLock) {
      this.setState({ error: 'Wait for the current Phrasebank storage operation to finish before proposing another change.' });
      return null;
    }
    const capturedEpoch = this.sessionEpoch;
    const capturedProposalGen = ++this.proposalGen;
    const baseSnapshot = this.state.workspace;

    this.setState({
      proposingBusy: true,
      pendingProposal: null,
      error: null,
      notice: null,
    });

    try {
      const proposal = await proposePhraseEditorialChange(baseSnapshot, {
        schemaVersion: PHRASEBANK_SCHEMA_VERSION,
        batchId: this.generateId('pb-batch'),
        baseWorkspaceRevision: baseSnapshot.workspaceRevision,
        ops,
      });

      if (
        !this.mounted ||
        this.sessionEpoch !== capturedEpoch ||
        this.proposalGen !== capturedProposalGen
      ) {
        return null;
      }

      this.setState({
        pendingProposal: proposal,
        proposingBusy: false,
        error: null,
        notice: `Prepared reviewed session proposal (${proposal.previews.length} atomic op${proposal.previews.length === 1 ? '' : 's'}). Inspect preview and explicitly approve to apply.`,
      });
      return proposal;
    } catch (error) {
      if (
        !this.mounted ||
        this.sessionEpoch !== capturedEpoch ||
        this.proposalGen !== capturedProposalGen
      ) {
        return null;
      }
      this.setState({
        proposingBusy: false,
        pendingProposal: null,
        error: error instanceof Error ? error.message : 'Unable to prepare phrase/editorial proposal.',
      });
      return null;
    }
  }

  async proposeCreatePhrase(input: CreatePhraseInput): Promise<ProposedPhraseEditorialChange | null> {
    const now = this.nowIso();
    const phraseId = this.generateId('phr');
    const variantId = this.generateId('pvar');
    const grammaticalPattern = optionalTrimmed(input.grammaticalPattern);
    const usageRestrictions = optionalTrimmed(input.usageRestrictions);
    const equivalenceNote = optionalTrimmed(input.equivalenceNote);
    const firstVariantUsageNote = optionalTrimmed(input.firstVariantUsageNote);

    const op: PhraseEditorialChangeOp = {
      kind: 'createPhrase',
      opId: this.generateId('op'),
      phrase: {
        id: phraseId,
        revision: 0,
        kind: input.kind,
        rhetoricalFunction: input.rhetoricalFunction,
        section: input.section,
        register: input.register,
        ...(grammaticalPattern !== undefined ? { grammaticalPattern } : {}),
        ...(usageRestrictions !== undefined ? { usageRestrictions } : {}),
        equivalenceKind: input.equivalenceKind,
        ...(equivalenceNote !== undefined ? { equivalenceNote } : {}),
        relatedCanonicalConceptIds: [...(input.relatedCanonicalConceptIds ?? [])],
        archived: false,
        sourceMarker: 'user-authored',
        createdAt: now,
        updatedAt: now,
      },
      firstVariant: {
        id: variantId,
        phraseId,
        revision: 0,
        text: input.firstVariantText,
        language: input.firstVariantLanguage,
        role: input.firstVariantRole,
        ...(firstVariantUsageNote !== undefined ? { usageNote: firstVariantUsageNote } : {}),
        createdAt: now,
        updatedAt: now,
      },
    };
    return this.stageOpsProposal([op]);
  }

  async proposeAddVariant(input: AddVariantInput): Promise<ProposedPhraseEditorialChange | null> {
    const parent = this.state.workspace.phrases.find((p) => p.id === input.phraseId);
    if (!parent) {
      this.setState({ error: `Phrase "${input.phraseId}" does not exist in current session.` });
      return null;
    }
    const now = this.nowIso();
    const usageNote = optionalTrimmed(input.usageNote);
    const op: PhraseEditorialChangeOp = {
      kind: 'addVariant',
      opId: this.generateId('op'),
      expectedPhraseRevision: parent.revision,
      variant: {
        id: this.generateId('pvar'),
        phraseId: parent.id,
        revision: 0,
        text: input.text,
        language: input.language,
        role: input.role,
        ...(usageNote !== undefined ? { usageNote } : {}),
        createdAt: now,
        updatedAt: now,
      },
    };
    return this.stageOpsProposal([op]);
  }

  async proposeArchivePhrase(
    phraseId: string,
    archived: boolean,
  ): Promise<ProposedPhraseEditorialChange | null> {
    const parent = this.state.workspace.phrases.find((p) => p.id === phraseId);
    if (!parent) {
      this.setState({ error: `Phrase "${phraseId}" does not exist in current session.` });
      return null;
    }
    const op: PhraseEditorialChangeOp = {
      kind: 'archivePhrase',
      opId: this.generateId('op'),
      phraseId: parent.id,
      expectedPhraseRevision: parent.revision,
      archived,
      updatedAt: this.nowIso(),
    };
    return this.stageOpsProposal([op]);
  }

  async proposeCreateRule(input: CreateRuleInput): Promise<ProposedPhraseEditorialChange | null> {
    const now = this.nowIso();
    const ruleId = this.generateId('rule');
    const preferredReplacement = optionalTrimmed(input.preferredReplacement);
    const ops: PhraseEditorialChangeOp[] = [
      {
        kind: 'createRule',
        opId: this.generateId('op'),
        rule: {
          id: ruleId,
          revision: 0,
          kind: input.kind,
          language: input.language,
          scopeSection: input.scopeSection,
          literalTarget: input.literalTarget,
          ...(preferredReplacement !== undefined ? { preferredReplacement } : {}),
          rationale: input.rationale,
          caseSensitive: input.caseSensitive,
          active: true,
          advisoryOnly: true,
          createdAt: now,
          updatedAt: now,
        },
      },
    ];

    if (input.attachToProfileId) {
      const profile = this.state.workspace.profiles.find((p) => p.id === input.attachToProfileId);
      if (profile) {
        ops.push({
          kind: 'updateProfile',
          opId: this.generateId('op'),
          profileId: profile.id,
          expectedProfileRevision: profile.revision,
          patch: {
            ruleIds: [...profile.ruleIds, ruleId],
            updatedAt: now,
          },
        });
      }
    }

    return this.stageOpsProposal(ops);
  }

  async proposeToggleRuleActive(
    ruleId: string,
    active: boolean,
  ): Promise<ProposedPhraseEditorialChange | null> {
    const rule = this.state.workspace.rules.find((r) => r.id === ruleId);
    if (!rule) {
      this.setState({ error: `Editorial rule "${ruleId}" does not exist in current session.` });
      return null;
    }
    const op: PhraseEditorialChangeOp = {
      kind: 'updateRule',
      opId: this.generateId('op'),
      ruleId: rule.id,
      expectedRuleRevision: rule.revision,
      patch: {
        active,
        updatedAt: this.nowIso(),
      },
    };
    return this.stageOpsProposal([op]);
  }

  async proposeCreateProfile(
    input: CreateProfileInput,
  ): Promise<ProposedPhraseEditorialChange | null> {
    const now = this.nowIso();
    const op: PhraseEditorialChangeOp = {
      kind: 'createProfile',
      opId: this.generateId('op'),
      profile: {
        id: this.generateId('prof'),
        revision: 0,
        name: input.name,
        locale: input.locale,
        description: input.description,
        ruleIds: [...input.ruleIds],
        active: true,
        createdAt: now,
        updatedAt: now,
      },
    };
    return this.stageOpsProposal([op]);
  }

  /**
   * Race-hardened reviewed apply with synchronous pre-dispatch live gate.
   * Rejects canceled, superseded, stale, unmounted, or re-entrant dispatch fail-closed.
   */
  async approveAndApplyProposal(): Promise<
    | { readonly status: 'applied' | 'replay'; readonly revision: number }
    | { readonly status: 'aborted' | 'stale' | 'conflict' | 'invalid'; readonly reason: string }
  > {
    if (!this.mounted) {
      return { status: 'aborted', reason: 'Workspace unmounted.' };
    }
    if (this.applyingLock) {
      return { status: 'aborted', reason: 'Another session apply is already in progress.' };
    }

    const capturedProposal = this.state.pendingProposal;
    if (!capturedProposal) {
      return { status: 'aborted', reason: 'No pending proposal to approve.' };
    }

    const capturedEpoch = this.sessionEpoch;
    const capturedProposalGen = this.proposalGen;
    const capturedWorkspace = this.state.workspace;

    const verifyLiveDispatchGate = (): boolean =>
      this.mounted &&
      this.sessionEpoch === capturedEpoch &&
      this.proposalGen === capturedProposalGen &&
      this.state.pendingProposal === capturedProposal &&
      this.state.workspace === capturedWorkspace;

    this.applyingLock = true;
    this.setState({ applyingProposal: true, error: null });

    try {
      if (!verifyLiveDispatchGate()) {
        return {
          status: 'aborted',
          reason: 'Proposal was canceled or superseded before approval dispatch.',
        };
      }

      const approval = approvePhraseEditorialChange(capturedProposal, this.nowIso());
      const result = await applyPhraseEditorialChange(capturedWorkspace, capturedProposal, approval);

      if (!verifyLiveDispatchGate()) {
        return {
          status: 'aborted',
          reason: 'Session state changed or proposal was canceled before commit completed.',
        };
      }

      if (result.status === 'applied' || result.status === 'replay') {
        let persistenceIdentity = this.state.persistenceIdentity;
        if (result.status === 'replay' && persistenceIdentity && this.workspaceStore) {
          const liveRecord = await this.workspaceStore.readPhrasebankWorkspace();
          if (
            !liveRecord ||
            liveRecord.workspaceGeneration !== persistenceIdentity.workspaceGeneration ||
            liveRecord.workspaceRevision !== persistenceIdentity.workspaceRevision ||
            liveRecord.snapshotDigest !== persistenceIdentity.snapshotDigest
          ) {
            this.setState({ persistenceIdentity: null, applyingProposal: false, error: 'Saved workspace changed in another tab. Reopen the saved workspace before continuing.' });
            return { status: 'conflict', reason: 'Persistent Phrasebank identity changed before replay.' };
          }
        }
        if (result.status === 'applied' && persistenceIdentity && this.workspaceStore) {
          const saved = await this.workspaceStore.compareAndSwapPhrasebankWorkspace(
            persistenceIdentity,
            result.nextSnapshot,
            this.nowIso(),
          );
          if (saved.status !== 'saved') {
            this.setState({
              applyingProposal: false,
              persistenceIdentity: null,
              error: 'Saved workspace changed in another tab. The approved edit was not applied; reopen the saved workspace and review again.',
            });
            return { status: 'conflict', reason: 'Persistent Phrasebank compare-and-swap conflict.' };
          }
          persistenceIdentity = saved.record;
        }
        this.proposalGen += 1;
        this.setState({
          workspace: result.nextSnapshot,
          persistenceIdentity,
          pendingProposal: null,
          applyingProposal: false,
          error: null,
          notice:
            result.status === 'applied'
              ? `Applied reviewed session change -> Workspace Rev ${result.revision}. Remember: session-only until saved via Portable Workspace JSON.`
              : `Batch already applied (idempotent replay at Workspace Rev ${result.revision}).`,
        });
        return { status: result.status, revision: result.revision };
      }

      this.setState({
        applyingProposal: false,
        error: result.reason,
      });
      return { status: result.status, reason: result.reason };
    } catch (error) {
      if (this.mounted && this.sessionEpoch === capturedEpoch) {
        this.setState({
          applyingProposal: false,
          error: error instanceof Error ? error.message : 'Failed to apply session proposal.',
        });
      }
      return {
        status: 'invalid',
        reason: error instanceof Error ? error.message : 'Failed to apply session proposal.',
      };
    } finally {
      this.applyingLock = false;
      if (this.mounted && this.state.applyingProposal) {
        this.setState({ applyingProposal: false });
      }
    }
  }

  async buildPortableSave(): Promise<SerializedPortablePhraseWorkspace | null> {
    if (!this.mounted) return null;
    try {
      const serialized = await serializePhraseEditorialPortableWorkspace(
        this.state.workspace,
        this.nowIso(),
      );
      if (!this.mounted) return null;
      this.setState({
        lastSavedPortable: {
          filename: serialized.filename,
          byteLength: serialized.byteLength,
          digest: serialized.envelope.digest,
        },
        error: null,
        notice: `Prepared separate Portable Phrase/Editorial Workspace "${serialized.filename}" (${serialized.byteLength} bytes, SHA-256 ${serialized.envelope.digest.slice(0, 12)}...). Not compatible with canonical LibrarySnapshot backups.`,
      });
      return serialized;
    } catch (error) {
      if (this.mounted) {
        this.setState({
          error:
            error instanceof Error
              ? error.message
              : 'Unable to serialize portable phrase/editorial workspace.',
        });
      }
      return null;
    }
  }

  clearStagedPortable(): void {
    this.portableGen += 1;
    this.setState({
      stagedPortable: null,
      stagingPortableBusy: false,
      error: null,
    });
  }

  async stagePortableFileUpload(file: PortableFileLike): Promise<boolean> {
    if (!this.mounted) return false;
    const capturedEpoch = this.sessionEpoch;
    const capturedPortableGen = ++this.portableGen;

    // Pre-read size guard BEFORE arrayBuffer() allocation
    if (file.size > PHRASEBANK_LIMITS.maxPortableBytes) {
      this.setState({
        stagedPortable: null,
        stagingPortableBusy: false,
        error: `Selected portable file "${file.name}" (${file.size} bytes) exceeds the 2 MiB (${PHRASEBANK_LIMITS.maxPortableBytes} bytes) limit and was rejected before reading.`,
      });
      return false;
    }

    this.setState({
      stagedPortable: null,
      stagingPortableBusy: true,
      error: null,
      notice: null,
    });

    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const envelope = await parseAndVerifyPhraseEditorialPortableBytes(bytes);

      if (
        !this.mounted ||
        this.sessionEpoch !== capturedEpoch ||
        this.portableGen !== capturedPortableGen
      ) {
        return false;
      }

      this.setState({
        stagedPortable: {
          filename: file.name,
          byteLength: bytes.byteLength,
          envelope,
        },
        stagingPortableBusy: false,
        error: null,
        notice: `Verified portable file "${file.name}" (Rev ${envelope.snapshot.workspaceRevision}, ${envelope.snapshot.phrases.length} phrases, ${envelope.snapshot.rules.length} rules, SHA-256 valid). Confirm consent to open.`,
      });
      return true;
    } catch (error) {
      if (
        !this.mounted ||
        this.sessionEpoch !== capturedEpoch ||
        this.portableGen !== capturedPortableGen
      ) {
        return false;
      }
      this.setState({
        stagedPortable: null,
        stagingPortableBusy: false,
        error:
          error instanceof Error
            ? error.message
            : 'Unable to verify portable phrase/editorial workspace file.',
      });
      return false;
    }
  }

  confirmOpenPortableWorkspace(options: {
    readonly syntheticConsentChecked: boolean;
    readonly confirmDiscardNonEmpty: boolean;
  }): boolean {
    if (!this.mounted || this.state.persistenceBusy || this.applyingLock) return false;
    const staged = this.state.stagedPortable;
    if (!staged) {
      this.setState({ error: 'No verified portable phrase/editorial file is staged.' });
      return false;
    }

    const plan = planPortableWorkspaceReopen(this.state.workspace, staged.envelope, options);
    if (!plan.ok) {
      this.setState({ error: plan.reason });
      return false;
    }

    this.sessionEpoch += 1;
    this.proposalGen += 1;
    this.portableGen += 1;

    this.setState({
      workspace: plan.nextSnapshot,
      persistenceIdentity: null,
      sampleLoaded: plan.nextSnapshot.phrases.some((p) => p.sourceMarker === 'synthetic-sample'),
      pendingProposal: null,
      proposingBusy: false,
      applyingProposal: false,
      stagedPortable: null,
      stagingPortableBusy: false,
      error: null,
      notice: `Opened verified portable workspace "${staged.filename}" (Rev ${plan.nextSnapshot.workspaceRevision}, ${plan.nextSnapshot.phrases.length} phrases, ${plan.nextSnapshot.rules.length} rules). Canonical terminology library was untouched.`,
    });
    return true;
  }

  runPresentationExport(
    format: PhrasebankPresentationFormat,
    filters: PhraseSearchFilters = {},
  ): PhrasebankPresentationExportResult {
    const result = exportPhrasebankPresentation(this.state.workspace, format, filters, this.nowIso());
    this.setState({
      lastExportResult: result,
      error: null,
      notice: `Generated ${format.toUpperCase()} presentation export "${result.filename}" (${result.rowCount} variant rows). Presentation export is NOT a recoverable backup — see explicit loss report below.`,
    });
    return result;
  }

  runBoundedNgramDemo(
    sourceText: string,
    minN: number,
    maxN: number,
  ): LocalNgramExtractionResult | null {
    try {
      const result = extractBoundedLocalNgramCandidates(sourceText, { minN, maxN });
      this.setState({
        lastNgramResult: result,
        error: null,
        notice: `Extracted ${result.candidates.length} bounded local ${minN}–${maxN} token n-gram candidates across ${result.sentenceCount} sentence(s). Descriptive frequency only — never auto-promoted.`,
      });
      return result;
    } catch (error) {
      this.setState({
        error: error instanceof Error ? error.message : 'Unable to run bounded local n-gram demo.',
      });
      return null;
    }
  }
}
