import {
  loadWp06PolicyFromPortableBytes,
  loadWp06PolicyFromWorkspace,
  type LoadedWp06EditorialPolicy,
} from '@/application/writing-qa-editorial';
import { runScientificWritingQaAudit } from '@/application/writing-qa-engine';
import {
  exportWritingQaReport,
  type ExportedWritingQaReport,
  type WritingQaExportFormat,
} from '@/application/writing-qa-export';
import type { PhraseEditorialWorkspaceSnapshot } from '@/domain/phrasebank';
import { parseAndVerifyPhraseEditorialPortableBytes } from '@/domain/phrasebank-portable';
import type { LibrarySnapshot } from '@/domain/schema';
import { buildSyntheticPhraseEditorialSample } from '@/domain/synthetic-phrasebank-sample';
import {
  buildSyntheticWritingQaCanonicalSnapshot,
  SYNTHETIC_BILINGUAL_PAIR_FIXTURE,
  SYNTHETIC_SINGLE_MARKDOWN_FIXTURE,
} from '@/domain/synthetic-writing-qa-fixtures';
import {
  WRITING_QA_LIMITS,
  WRITING_QA_SCHEMA_VERSION,
  type QaAuditResult,
  type QaCheckId,
  type QaDocumentFormat,
  type QaLanguage,
  type QaMode,
  type QaPairedSegment,
  type QaSectionScope,
} from '@/domain/writing-qa';

export type QaControllerStatus = 'idle' | 'running' | 'ready' | 'error';

export interface WritingQaControllerState {
  readonly status: QaControllerStatus;
  readonly errorMessage: string | null;
  readonly mode: QaMode;
  readonly format: QaDocumentFormat;
  readonly sourceLanguage: QaLanguage;
  readonly targetLanguage: QaLanguage;
  readonly declaredSection: QaSectionScope;
  readonly singleText: string;
  readonly pairedSegments: readonly QaPairedSegment[];
  readonly enabledChecks: readonly QaCheckId[];
  readonly maxFindings: number;
  readonly usingSyntheticDemoSnapshot: boolean;
  readonly canonicalSnapshot: LibrarySnapshot | null;
  readonly policyWorkspace: PhraseEditorialWorkspaceSnapshot | null;
  readonly selectedPolicyProfileId: string | null;
  readonly loadedPolicy: LoadedWp06EditorialPolicy | null;
  readonly enableTurkishMorphologyAdvisories: boolean;
  readonly enableEnglishAdvisoryMorphology: boolean;
  readonly enableAcademicMarkupExclusion: boolean;
  readonly result: QaAuditResult | null;
  readonly selectedFindingKey: string | null;
}

const DEFAULT_SINGLE_CHECKS: readonly QaCheckId[] = [
  'terminology-occurrences',
  'terminology-consistency',
  'editorial-policy',
  'phrase-consistency',
];

const DEFAULT_BILINGUAL_CHECKS: readonly QaCheckId[] = [
  'bilingual-terminology',
  'bilingual-surface-checks',
];

export class WritingQaSessionController {
  private state: WritingQaControllerState;
  private listeners = new Set<() => void>();
  private activeAbort: AbortController | null = null;
  private runToken = 0;
  private policyEpoch = 0;
  private sessionEpoch = 0;
  private nextPairSeq = 0;
  private disposed = false;

  constructor() {
    this.state = {
      status: 'idle',
      errorMessage: null,
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      declaredSection: 'methods',
      singleText: '',
      pairedSegments: [],
      enabledChecks: [...DEFAULT_SINGLE_CHECKS],
      maxFindings: WRITING_QA_LIMITS.defaultMaxFindings,
      usingSyntheticDemoSnapshot: false,
      canonicalSnapshot: null,
      policyWorkspace: null,
      selectedPolicyProfileId: null,
      loadedPolicy: null,
      enableTurkishMorphologyAdvisories: false,
      enableEnglishAdvisoryMorphology: false,
      enableAcademicMarkupExclusion: false,
      result: null,
      selectedFindingKey: null,
    };
  }

  getState(): WritingQaControllerState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private invalidateResult(patch: Partial<WritingQaControllerState>): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.runToken += 1;
    this.state = {
      ...this.state,
      ...patch,
      status: 'idle',
      errorMessage: null,
      result: null,
      selectedFindingKey: null,
    };
    this.emit();
  }

  setCanonicalSnapshot(snapshot: LibrarySnapshot | null): void {
    if (this.state.usingSyntheticDemoSnapshot) return;
    const prevGeneration = this.state.canonicalSnapshot?.libraryGeneration ?? null;
    const nextGeneration = snapshot?.libraryGeneration ?? null;
    const prevRev = this.state.canonicalSnapshot?.libraryRevision ?? null;
    const nextRev = snapshot?.libraryRevision ?? null;
    const prevCount = this.state.canonicalSnapshot?.expressions.length ?? 0;
    const nextCount = snapshot?.expressions.length ?? 0;
    if (prevGeneration !== nextGeneration || prevRev !== nextRev || prevCount !== nextCount) {
      this.invalidateResult({ canonicalSnapshot: snapshot });
    } else {
      this.state = { ...this.state, canonicalSnapshot: snapshot };
      this.emit();
    }
  }

  enableSyntheticDemoTermbase(browserSnapshot: LibrarySnapshot | null): void {
    const demo = buildSyntheticWritingQaCanonicalSnapshot();
    this.invalidateResult({
      usingSyntheticDemoSnapshot: true,
      canonicalSnapshot: demo,
    });
    void browserSnapshot;
  }

  disableSyntheticDemoTermbase(browserSnapshot: LibrarySnapshot | null): void {
    this.invalidateResult({
      usingSyntheticDemoSnapshot: false,
      canonicalSnapshot: browserSnapshot,
    });
  }

  setMode(mode: QaMode): void {
    if (mode === this.state.mode) return;
    this.invalidateResult({
      mode,
      enabledChecks:
        mode === 'single-document' ? [...DEFAULT_SINGLE_CHECKS] : [...DEFAULT_BILINGUAL_CHECKS],
    });
  }

  setFormat(format: QaDocumentFormat): void {
    this.invalidateResult({ format });
  }

  setSourceLanguage(sourceLanguage: QaLanguage): void {
    this.invalidateResult({ sourceLanguage });
  }

  setTargetLanguage(targetLanguage: QaLanguage): void {
    this.invalidateResult({ targetLanguage });
  }

  setDeclaredSection(declaredSection: QaSectionScope): void {
    this.invalidateResult({ declaredSection });
  }

  setSingleText(singleText: string): void {
    this.invalidateResult({ singleText });
  }

  setPairedSegments(pairedSegments: readonly QaPairedSegment[]): void {
    this.invalidateResult({ pairedSegments: [...pairedSegments] });
  }

  private allocatePairedSegmentId(): string {
    const activeIds = new Set<string>();
    let maxSeq = this.nextPairSeq;
    for (const seg of this.state.pairedSegments) {
      activeIds.add(seg.id);
      const match = /^pair-(\d+)$/.exec(seg.id);
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isSafeInteger(parsed) && parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    }
    let seq = maxSeq + 1;
    let candidate = `pair-${String(seq).padStart(2, '0')}`;
    while (activeIds.has(candidate)) {
      seq += 1;
      candidate = `pair-${String(seq).padStart(2, '0')}`;
    }
    this.nextPairSeq = seq;
    return candidate;
  }

  addPairedSegment(): void {
    if (this.state.pairedSegments.length >= WRITING_QA_LIMITS.maxPairedSegments) return;
    const next: QaPairedSegment = {
      id: this.allocatePairedSegmentId(),
      section: this.state.declaredSection,
      sourceText: '',
      targetText: '',
    };
    this.invalidateResult({ pairedSegments: [...this.state.pairedSegments, next] });
  }

  updatePairedSegment(
    id: string,
    patch: Partial<Pick<QaPairedSegment, 'section' | 'sourceText' | 'targetText'>>,
  ): void {
    const next = this.state.pairedSegments.map((seg) =>
      seg.id === id ? { ...seg, ...patch } : seg,
    );
    this.invalidateResult({ pairedSegments: next });
  }

  removePairedSegment(id: string): void {
    this.invalidateResult({
      pairedSegments: this.state.pairedSegments.filter((seg) => seg.id !== id),
    });
  }

  toggleCheck(checkId: QaCheckId): void {
    const set = new Set(this.state.enabledChecks);
    if (set.has(checkId)) {
      if (set.size <= 1) return; // Keep at least one active check
      set.delete(checkId);
    } else {
      set.add(checkId);
    }
    this.invalidateResult({ enabledChecks: Array.from(set) });
  }

  setSelectedFindingKey(key: string | null): void {
    this.state = { ...this.state, selectedFindingKey: key };
    this.emit();
  }

  setEnableTurkishMorphologyAdvisories(enabled: boolean): void {
    this.invalidateResult({ enableTurkishMorphologyAdvisories: enabled });
  }

  setEnableEnglishAdvisoryMorphology(enabled: boolean): void {
    this.invalidateResult({ enableEnglishAdvisoryMorphology: enabled });
  }

  setEnableAcademicMarkupExclusion(enabled: boolean): void {
    this.invalidateResult({ enableAcademicMarkupExclusion: enabled });
  }

  loadSyntheticSingleMarkdownFixture(): void {
    this.invalidateResult({
      mode: 'single-document',
      format: 'markdown',
      sourceLanguage: 'en',
      declaredSection: SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.declaredSection,
      singleText: SYNTHETIC_SINGLE_MARKDOWN_FIXTURE.text,
      enabledChecks: [...DEFAULT_SINGLE_CHECKS],
    });
  }

  loadSyntheticBilingualPairFixture(): void {
    this.invalidateResult({
      mode: 'bilingual-pair',
      format: 'txt',
      sourceLanguage: 'en',
      targetLanguage: 'tr',
      declaredSection: 'all',
      pairedSegments: [...SYNTHETIC_BILINGUAL_PAIR_FIXTURE.segments],
      enabledChecks: [...DEFAULT_BILINGUAL_CHECKS],
    });
  }

  async loadSyntheticWp05EditorialSample(): Promise<boolean> {
    if (this.disposed) return false;
    const mySessionEpoch = this.sessionEpoch;
    const myPolicyEpoch = ++this.policyEpoch;
    const workspace = buildSyntheticPhraseEditorialSample();
    const firstProfile = workspace.profiles.find((p) => p.active) ?? workspace.profiles[0] ?? null;
    const loadedPolicy = firstProfile
      ? await loadWp06PolicyFromWorkspace(workspace, firstProfile.id)
      : null;
    if (
      this.disposed ||
      mySessionEpoch !== this.sessionEpoch ||
      myPolicyEpoch !== this.policyEpoch
    ) {
      return false;
    }
    this.invalidateResult({
      policyWorkspace: workspace,
      selectedPolicyProfileId: firstProfile?.id ?? null,
      loadedPolicy,
    });
    return true;
  }

  async loadSavedPhrasebankWorkspace(workspace: PhraseEditorialWorkspaceSnapshot): Promise<boolean> {
    if (this.disposed) return false;
    const mySessionEpoch = this.sessionEpoch;
    const myPolicyEpoch = ++this.policyEpoch;
    const firstProfile = workspace.profiles.find((profile) => profile.active) ?? workspace.profiles[0] ?? null;
    const loadedPolicy = firstProfile
      ? await loadWp06PolicyFromWorkspace(workspace, firstProfile.id)
      : null;
    if (this.disposed || mySessionEpoch !== this.sessionEpoch || myPolicyEpoch !== this.policyEpoch) return false;
    this.invalidateResult({
      policyWorkspace: workspace,
      selectedPolicyProfileId: firstProfile?.id ?? null,
      loadedPolicy,
    });
    return true;
  }

  async selectPolicyProfile(profileId: string | null): Promise<boolean> {
    if (this.disposed) return false;
    const mySessionEpoch = this.sessionEpoch;
    const myPolicyEpoch = ++this.policyEpoch;
    const workspace = this.state.policyWorkspace;
    if (!profileId || !workspace) {
      this.invalidateResult({
        selectedPolicyProfileId: null,
        loadedPolicy: null,
      });
      return true;
    }
    const loadedPolicy = await loadWp06PolicyFromWorkspace(workspace, profileId);
    if (
      this.disposed ||
      mySessionEpoch !== this.sessionEpoch ||
      myPolicyEpoch !== this.policyEpoch ||
      this.state.policyWorkspace !== workspace
    ) {
      return false;
    }
    this.invalidateResult({
      selectedPolicyProfileId: profileId,
      loadedPolicy,
    });
    return true;
  }

  async loadPortablePolicyFile(file: File, syntheticConsentChecked: boolean): Promise<boolean> {
    if (this.disposed) return false;
    const mySessionEpoch = this.sessionEpoch;
    const myPolicyEpoch = ++this.policyEpoch;
    if (!syntheticConsentChecked) {
      throw new Error(
        'Confirm synthetic-only consent (G4 NOT READY) before loading a WP05 portable editorial policy file.',
      );
    }
    // Pre-read byte-size guard BEFORE reading arrayBuffer()
    if (file.size > WRITING_QA_LIMITS.maxPortablePolicyBytes) {
      throw new RangeError(
        `Portable policy file "${file.name}" (${file.size.toLocaleString('en-US')} bytes) exceeds the 2 MiB (${WRITING_QA_LIMITS.maxPortablePolicyBytes.toLocaleString('en-US')} bytes) limit and was rejected before reading.`,
      );
    }
    try {
      const rawBuffer = await file.arrayBuffer();
      if (
        this.disposed ||
        mySessionEpoch !== this.sessionEpoch ||
        myPolicyEpoch !== this.policyEpoch
      ) {
        return false;
      }
      const bytes = new Uint8Array(rawBuffer);
      const verified = await parseAndVerifyPhraseEditorialPortableBytes(bytes);
      const firstProfile =
        verified.snapshot.profiles.find((p) => p.active) ?? verified.snapshot.profiles[0] ?? null;
      const loadedPolicy = firstProfile
        ? await loadWp06PolicyFromPortableBytes(bytes, firstProfile.id)
        : null;
      if (
        this.disposed ||
        mySessionEpoch !== this.sessionEpoch ||
        myPolicyEpoch !== this.policyEpoch
      ) {
        return false;
      }
      this.invalidateResult({
        policyWorkspace: verified.snapshot,
        selectedPolicyProfileId: firstProfile?.id ?? null,
        loadedPolicy,
      });
      return true;
    } catch (err) {
      if (
        this.disposed ||
        mySessionEpoch !== this.sessionEpoch ||
        myPolicyEpoch !== this.policyEpoch
      ) {
        return false;
      }
      throw err;
    }
  }

  clearPolicy(): void {
    this.policyEpoch += 1;
    this.invalidateResult({
      policyWorkspace: null,
      selectedPolicyProfileId: null,
      loadedPolicy: null,
    });
  }

  clearSession(browserSnapshot: LibrarySnapshot | null): void {
    this.sessionEpoch += 1;
    this.policyEpoch += 1;
    this.nextPairSeq = 0;
    this.invalidateResult({
      singleText: '',
      pairedSegments: [],
      usingSyntheticDemoSnapshot: false,
      canonicalSnapshot: browserSnapshot,
      policyWorkspace: null,
      selectedPolicyProfileId: null,
      loadedPolicy: null,
    });
  }

  cancelAudit(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    this.runToken += 1;
    if (this.state.status === 'running') {
      this.state = {
        ...this.state,
        status: 'idle',
        errorMessage: 'QA audit run was canceled before completion.',
      };
      this.emit();
    }
  }

  async runAudit(): Promise<QaAuditResult | null> {
    if (this.disposed) return null;
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    const abortController = new AbortController();
    this.activeAbort = abortController;
    const myToken = ++this.runToken;

    this.state = {
      ...this.state,
      status: 'running',
      errorMessage: null,
      result: null,
      selectedFindingKey: null,
    };
    this.emit();

    try {
      const snap = this.state.canonicalSnapshot;
      const pol = this.state.loadedPolicy;
      const result = await runScientificWritingQaAudit({
        request: {
          schemaVersion: WRITING_QA_SCHEMA_VERSION,
          mode: this.state.mode,
          format: this.state.format,
          sourceLanguage: this.state.sourceLanguage,
          targetLanguage: this.state.mode === 'bilingual-pair' ? this.state.targetLanguage : null,
          declaredSection: this.state.declaredSection,
          singleText: this.state.mode === 'single-document' ? this.state.singleText : null,
          pairedSegments:
            this.state.mode === 'bilingual-pair' ? [...this.state.pairedSegments] : [],
          enabledChecks: [...this.state.enabledChecks],
          libraryRevision: snap?.libraryRevision ?? null,
          selectedExpressionIds: null,
          policyProfileId: pol?.profileId ?? null,
          policyWorkspaceRevision: pol?.workspaceRevision ?? null,
          policyDigest: pol?.policyDigest ?? null,
          maxFindings: this.state.maxFindings,
        },
        snapshot: snap,
        policy: pol,
        enableTurkishMorphologyAdvisories: this.state.enableTurkishMorphologyAdvisories,
        enableEnglishAdvisoryMorphology: this.state.enableEnglishAdvisoryMorphology,
        enableAcademicMarkupExclusion: this.state.enableAcademicMarkupExclusion,
        signal: abortController.signal,
      });

      if (this.disposed || myToken !== this.runToken || abortController.signal.aborted) {
        return null;
      }

      this.activeAbort = null;
      this.state = {
        ...this.state,
        status: 'ready',
        errorMessage: null,
        result,
        selectedFindingKey: result.findings[0]?.key ?? null,
      };
      this.emit();
      return result;
    } catch (err) {
      if (this.disposed || myToken !== this.runToken) {
        return null;
      }
      this.activeAbort = null;
      if (err instanceof DOMException && err.name === 'AbortError') {
        this.state = {
          ...this.state,
          status: 'idle',
          errorMessage: 'QA audit run was canceled.',
        };
        this.emit();
        return null;
      }
      this.state = {
        ...this.state,
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Unexpected error during QA audit.',
        result: null,
      };
      this.emit();
      return null;
    }
  }

  buildExport(
    format: WritingQaExportFormat,
    includeExcerpts: boolean,
    syntheticExcerptConsent: boolean,
  ): ExportedWritingQaReport {
    if (!this.state.result) {
      throw new Error('No current QA audit result is available to export. Run an advisory QA audit first.');
    }
    return exportWritingQaReport({
      result: this.state.result,
      format,
      includeExcerpts,
      syntheticExcerptConsent,
      singleText: this.state.mode === 'single-document' ? this.state.singleText : null,
      pairedSegments: this.state.mode === 'bilingual-pair' ? this.state.pairedSegments : [],
    });
  }

  activate(): void {
    this.disposed = false;
  }

  dispose(): void {
    this.disposed = true;
    this.runToken += 1;
    this.policyEpoch += 1;
    this.sessionEpoch += 1;
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
    if (this.state.status === 'running') {
      this.state = { ...this.state, status: 'idle' };
    }
    this.listeners.clear();
  }
}
