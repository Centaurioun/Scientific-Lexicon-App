'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useUiLocale } from '@/features/ui-locale/UiLocaleProvider';
import { presentStorageNotice } from '@/features/ui-locale/controller-notice-copy';
import { presentScientificWorkflowNotice, presentScientificWorkflowError } from '@/features/ui-locale/scientific-workflow-copy';
import { RevisionCachedRegisteredMatcher } from '@/adapters/matching/registered-matcher';
import { BrowserLocalNlpEngine } from '@/adapters/nlp/wink-engine';
import { getBrowserLibraryRepository } from '@/adapters/storage/dexie-library';
import {
  addCartItem,
  buildCurationCartProposalPayload,
  createEmptyCurationCart,
  MAX_CURATION_CART_OPS,
  planBulkCurationForGroups,
  reconcileCurationCartAfterOwnCommit,
  reconcileExtractionRunAfterOwnCommit,
  removeCartItem,
  updateCartItem,
  type CurationCartItemDraft,
  type CurationCartItemPatch,
  type CurationCartState,
} from '@/application/curation-cart';
import {
  selectCandidates,
} from '@/application/extraction';
import {
  analyzeTextInBoundedBlocks,
  type BlockExtractionCoverage,
} from '@/application/extraction-chunked';
import {
  applyChange,
  approveChange,
  createHomonymOverrideDecisionOp,
  evaluateCandidateDuplicatePreflight,
  listLibrary,
  proposeChange,
} from '@/application/library';
import {
  assessReviewGroupsScientificQuality,
  matchesScientificQualityFilter,
  selectTopNRecommendedReviewGroups,
  sortReviewGroupsByScientificPriority,
  type ScientificQualityFilterMode,
  type TopNRecommendationLimit,
} from '@/application/candidate-quality';
import type { DiscoverWorkspaceLayoutMode } from '@/application/document-session-context';
import { ScopedSemanticEmbeddingIndex } from '@/application/semantic-similarity';
import { parseDocumentText, readDocument } from '@/application/document-input';
import { projectDiscoveryShortlist } from '@/application/discovery-shortlist';
import { rankCandidates } from '@/application/ranking';
import { makeReviewGroupKey, projectReviewGroups, type ReviewGroup } from '@/application/review-groups';
import { readDictionaryPackFile } from '@/application/dictionary-pack-file';
import { AppHeader } from '@/components/AppHeader';
import {
  ChangeApprovalDialog,
  type BatchApprovalProgressSummary,
} from '@/components/ChangeApprovalDialog';
import type { CandidateGrammarMode } from '@/domain/candidate-evidence';
import type { ChangeOp, ChangePayload } from '@/domain/changes';
import {
  type DictionaryPack,
} from '@/domain/dictionary-pack';
import {
  applyDocumentScopePreset,
  type DocumentFormat,
  type DocumentScopePreset,
} from '@/domain/document-input';
import type { CandidateFilter, ExtractionRun } from '@/domain/extraction';
import {
  DEFAULT_PROCESSING_LIMITS,
  type ProcessingLimits,
} from '@/domain/processing-limits';
import type { RankMode } from '@/domain/ranking';
import {
  formatLanguageUse,
  type ExpressionRole,
  type LanguageUse,
  type LibrarySnapshot,
  type Occurrence,
  createConceptRecord,
  createExpressionRecord,
  createProvenanceRecord,
} from '@/domain/schema';
import {
  createEmptyPhraseEditorialWorkspace,
  parsePhraseEditorialWorkspaceSnapshot,
  type ImradSection,
  type PhraseRecord,
  type PhraseVariantRecord,
} from '@/domain/phrasebank';
import { CandidateTable } from './CandidateTable';
import { DiscoverDocumentSetup, DiscoverSessionStrip, DiscoverRunMetrics, DiscoverSelectionBar } from './DiscoverWorkspacePanels';
import { AiReviewPanel, type CanonicalCommitReceiptNotification } from './AiReviewPanel';
import { reconcileSharedReviewBatchAgainstSnapshot } from '@/application/shared-terminology-review';
import { DiscoverInspector } from './DiscoverInspector';
import { DiscoverCandidateReviewHeaderView } from './views/DiscoverCandidateReviewHeaderView';
import { DiscoverScientificControlsView } from './views/DiscoverScientificControlsView';
import {
  clearSessionDictionaryPack,
  getSessionDictionaryPack,
  setSessionDictionaryPack,
} from './dictionary-pack-store';
import { ProcessingLimitsPanel } from './ProcessingLimitsPanel';
import { RankingControls } from './RankingControls';
import { readProcessingLimits, writeProcessingLimits } from './processing-limits-store';
import {
  clearSessionExtractionRun,
  getSessionCurationCart,
  getSessionDiscoverLayoutMode,
  getSessionExtractionRun,
  getSessionSelectedGroupKey,
  getSessionSelectedGroupKeys,
  getSessionSelectedOccurrenceId,
  getSessionTopN,
  setSessionCurationCart,
  setSessionDiscoverLayoutMode,
  setSessionExtractionRun,
  setSessionReviewGroups,
  setSessionSelectedGroupKey,
  setSessionSelectedGroupKeys,
  setSessionSelectedOccurrenceId,
  setSessionTopN,
} from './session-run-store';
import {
  RevisionReconciliationController,
  shouldApplyProposalResult,
  shouldApplySnapshotLoad,
  type PendingProposalEntry,
  type RetainedRunMeta,
} from './concurrency-controller';
import { SourceContext } from './SourceContext';
import { StagedCurationCartPanel } from './StagedCurationCartPanel';
import {
  PersistedRetainedSourcesPanel,
  SourceRetentionOptInPanel,
} from './SourceRetentionPanels';
import {
  advanceBulkApprovalSequenceAfterCommit,
  buildLiveBatchProposalPayload,
  createInitialBulkApprovalSequenceState,
  inferDiscoverExpressionLanguage,
  partitionDraftsIntoAtomicBatches,
  startBulkApprovalSequence,
  stopBulkApprovalSequenceOnFailureOrStale,
  type BulkApprovalSequenceState,
} from './bulk-approval-coordinator';
import { useDocumentContext } from '@/features/document-context/DocumentContextProvider';
import { useOptionalGlobalSearch } from '@/features/global-search/GlobalSearchProvider';
import { useLocalModel } from '@/features/local-model/LocalModelProvider';
import { useOptionalSemanticIndex } from '@/features/semantic-index/SemanticIndexProvider';

const CANDIDATE_FILTER_ORDER: readonly CandidateFilter[] = [
  'all',
  'new-candidate',
  'known-form',
  'ambiguous',
  'possible-new-form',
];

export function ExtractionWorkspace() {
  const { t, locale } = useUiLocale();
  const documentContext = useDocumentContext();
  const globalSearch = useOptionalGlobalSearch();
  const [snapshot, setSnapshot] = useState<LibrarySnapshot | null>(null);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [revealedHiddenGroupKey, setRevealedHiddenGroupKey] = useState<string | null>(null);
  const [highlightedRetainedDocumentId, setHighlightedRetainedDocumentId] = useState<string | null>(null);

  const [sourceText, setSourceText] = useState('');
  const [run, setRun] = useState<ExtractionRun | null>(() => getSessionExtractionRun());
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [processingLimits, setProcessingLimits] = useState<ProcessingLimits>(DEFAULT_PROCESSING_LIMITS);
  const [processingLimitsReady, setProcessingLimitsReady] = useState(false);
  const [processingLimitsNotice, setProcessingLimitsNotice] = useState<import('@/features/ui-locale/locale-catalog').UiMessageKey | null>(null);

  // UXP-04: advanced analysis controls are explicit and initially collapsed.
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  const [sourceSetupCollapsed, setSourceSetupCollapsed] = useState(true);
  const [pageKeys, setPageKeys] = useState<ReadonlySet<string>>(new Set());
  const [bucket, setBucket] = useState<'newTerms' | 'known' | 'needsReview' | 'excluded' | 'all' | 'selected'>('newTerms');
  const [termSearch, setTermSearch] = useState('');
  const shortlistSearch = useRef<HTMLInputElement>(null);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const focusAfterAnalysis = useRef<ExtractionRun | null>(null);
  useLayoutEffect(() => {
    if (!run || focusAfterAnalysis.current !== run || !resultsHeading.current) return;
    focusAfterAnalysis.current = null;
    resultsHeading.current.focus({ preventScroll: true });
    resultsHeading.current.scrollIntoView({ block: 'start' });
  }, [run]);
  const tr = locale === 'tr';
  const activeForms = useMemo(() => {
    if (!snapshot) return null;
    const activeIds = new Set(snapshot.concepts.filter(c => c.lifecycleStatus === 'active').map(c => c.id));
    return snapshot.expressions.filter(e => e.lifecycleStatus === 'active' && activeIds.has(e.conceptId)).length;
  }, [snapshot]);
  const importLabel = tr ? 'Örnek liste içe aktar' : 'Import a test list';
  const initialSessionLayout = getSessionDiscoverLayoutMode();
  const [primaryLayout, setPrimaryLayout] = useState<'research' | 'reading'>(() =>
    initialSessionLayout === 'reading' ? 'reading' : 'research',
  );
  const [aiAssistanceOpen, setAiAssistanceOpen] = useState<boolean>(
    () => initialSessionLayout === 'ai-assistance',
  );
  const discoverLayoutMode: DiscoverWorkspaceLayoutMode = aiAssistanceOpen
    ? 'ai-assistance'
    : primaryLayout;
  const centerViewMode = aiAssistanceOpen ? 'ai-review' : 'candidates';
  const setCenterViewMode = (mode: 'candidates' | 'ai-review') => {
    const nextAiOpen = mode === 'ai-review';
    setAiAssistanceOpen(nextAiOpen);
    setSessionDiscoverLayoutMode(nextAiOpen ? 'ai-assistance' : primaryLayout);
  };

  // OP02a/OP02b: Unified Design D Discover setup controls
  const [sourceLanguage, setSourceLanguage] = useState<'en' | 'tr' | 'mixed'>('en');
  const [researchField, setResearchField] = useState<string>('Periodontology / dentistry');
  const [documentScope, setDocumentScope] = useState<DocumentScopePreset>('main-text-and-methods');
  const [excludedSectionLabels, setExcludedSectionLabels] = useState<readonly string[]>([]);
  const [blockCoverage, setBlockCoverage] = useState<BlockExtractionCoverage | null>(null);
  const [topN, setTopN] = useState<TopNRecommendationLimit>(() => getSessionTopN());

  const [filter, setFilter] = useState<CandidateFilter>('all');
  const [grammarMode, setGrammarMode] = useState<CandidateGrammarMode>('s1-grammar-1');
  const [inputFormat, setInputFormat] = useState<Exclude<DocumentFormat, 'docx'>>('txt');
  const [rankMode, setRankMode] = useState<RankMode>('source-order');
  const [groupedView, setGroupedView] = useState(true);
  const [enableEnglishAdvisoryMorphology, setEnableEnglishAdvisoryMorphology] = useState(false);
  const [enableAcademicMarkupExclusion, setEnableAcademicMarkupExclusion] = useState(false);
  const [dictionaryPack, setDictionaryPack] = useState<DictionaryPack | null>(() =>
    getSessionDictionaryPack(),
  );
  const [usePackAsHints, setUsePackAsHints] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [selectedOccurrenceId, setSelectedOccurrenceId] = useState<string | null>(() =>
    getSessionSelectedOccurrenceId(),
  );
  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(() =>
    getSessionSelectedGroupKey(),
  );
  const [revealOccurrenceSeq, setRevealOccurrenceSeq] = useState(0);
  const [lastRejection, setLastRejection] = useState<{
    before: Set<string>; after: Set<string>; count: number;
  } | null>(null);
  const [rejectedIds, setRejectedIds] = useState<Set<string>>(() => new Set());
  const [sessionResolvedMap, setSessionResolvedMap] = useState<Map<string, string>>(
    () => new Map(),
  );

  // PR04 / OP03 / R4: Multi-selection & sequential batch queue with batch accounting
  const [selectedGroupKeys, setSelectedGroupKeys] = useState<Set<string>>(
    () => new Set(getSessionSelectedGroupKeys()),
  );
  const [bulkSequence, setBulkSequence] = useState<BulkApprovalSequenceState>(() =>
    createInitialBulkApprovalSequenceState(),
  );
  const queuedBatchDrafts = bulkSequence.pendingBatches;
  const totalBulkBatchesPlanned = bulkSequence.totalBatchesPlanned;
  const committedBulkBatchesCount = bulkSequence.committedBatchesCount;
  const partialCoverageApprovalWarning = bulkSequence.partialCoverageWarning;

  // PR10: Reversible scientific quality filter & priority sort
  const [qualityFilter, setQualityFilter] = useState<ScientificQualityFilterMode>('all');
  const [prioritizeScientificQuality, setPrioritizeScientificQuality] = useState(false);

  // Shared local EmbeddingGemma 2 semantic index coordinator (Lexicon/Phrasebank derived cache + RAM-only Discover groups)
  const { runtimeState: localModelRuntimeState } = useLocalModel();
  const semanticIdx = useOptionalSemanticIndex();
  const semanticIndex: ScopedSemanticEmbeddingIndex | null =
    semanticIdx?.index ?? null;
  const localRuntimeReady = localModelRuntimeState.status === 'ready';

  // Explicit opt-in retention state (session-only by default!)
  const [retentionTitle, setRetentionTitle] = useState('');
  const [retentionConsent, setRetentionConsent] = useState(false);
  const [retainedRunLink, setRetainedRunLink] = useState<RetainedRunMeta | null>(null);
  const [curationCart, setCurationCart] = useState<CurationCartState | null>(() =>
    getSessionCurationCart(),
  );
  const [includeRetainInCart, setIncludeRetainInCart] = useState(false);

  const [pendingEntry, setPendingEntry] = useState<PendingProposalEntry | null>(null);
  const [applying, setApplying] = useState(false);

  // G01-F04: Multi-batch canonical payload sequence & post-commit target receipt notifications
  const pendingCanonicalPayloadQueue = pendingEntry?.canonicalQueue;
  const [lastCommittedCanonicalReceipt, setLastCommittedCanonicalReceipt] =
    useState<CanonicalCommitReceiptNotification | null>(null);
  const [lastCancelledCanonicalSeq, setLastCancelledCanonicalSeq] = useState<number>(0);
  const canonicalReceiptSeqRef = useRef<number>(0);

  const nlpRef = useRef<BrowserLocalNlpEngine | null>(null);
  const matcherRef = useRef<RevisionCachedRegisteredMatcher | null>(null);
  const reconcilerRef = useRef<RevisionReconciliationController | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const pendingFile = useRef<AbortController | null>(null);
  const [readingFile, setReadingFile] = useState(false);
  const [blockProgress, setBlockProgress] = useState<{ completedBlocks: number; totalBlocks: number } | null>(null);
  const cancelFileRead = useCallback(() => {
    pendingFile.current?.abort();
    pendingFile.current = null;
    setReadingFile(false);
  }, []);
  const proposalSeqRef = useRef(0);
  const packUploadSeqRef = useRef(0);
  const snapshotLoadSeqRef = useRef(0);
  const activeRunIdRef = useRef<string | null>(run?.id ?? null);
  const runRef = useRef<ExtractionRun | null>(run);
  const curationCartRef = useRef<CurationCartState | null>(curationCart);
  const pendingEntryRef = useRef<PendingProposalEntry | null>(pendingEntry);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  activeRunIdRef.current = run?.id ?? null;
  runRef.current = run;
  curationCartRef.current = curationCart;
  pendingEntryRef.current = pendingEntry;

  if (!nlpRef.current) {
    nlpRef.current = new BrowserLocalNlpEngine();
  }
  if (!matcherRef.current) {
    matcherRef.current = new RevisionCachedRegisteredMatcher();
  }
  if (!reconcilerRef.current) {
    reconcilerRef.current = new RevisionReconciliationController();
  }

  const loadSnapshot = useCallback(async (): Promise<LibrarySnapshot | null> => {
    const loadSeq = ++snapshotLoadSeqRef.current;
    setLoadingLibrary(true);
    setStorageError(null);
    try {
      const repo = getBrowserLibraryRepository();
      const loaded = await listLibrary(repo);
      if (!shouldApplySnapshotLoad({ mounted: mountedRef.current, capturedLoadSeq: loadSeq, currentLoadSeq: snapshotLoadSeqRef.current })) {
        return null;
      }
      setSnapshot(loaded);
      return loaded;
    } catch (error) {
      if (!shouldApplySnapshotLoad({ mounted: mountedRef.current, capturedLoadSeq: loadSeq, currentLoadSeq: snapshotLoadSeqRef.current })) {
        return null;
      }
      setStorageError(
        error instanceof Error ? error.message : 'Unable to open browser IndexedDB library.',
      );
      setSnapshot(null);
      return null;
    } finally {
      if (shouldApplySnapshotLoad({ mounted: mountedRef.current, capturedLoadSeq: loadSeq, currentLoadSeq: snapshotLoadSeqRef.current })) {
        setLoadingLibrary(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadSnapshot();
    const repo = getBrowserLibraryRepository();
    const unsub = repo.subscribeRevision((revision) => {
      if (!mountedRef.current) return;
      const decision = reconcilerRef.current!.observeRevisionNotification(revision);
      if (decision.action === 'defer') {
        return;
      }
      matcherRef.current?.invalidate();
      abortRef.current?.abort();
      abortRef.current = null;
      cancelFileRead();
      requestSeqRef.current += 1;
      proposalSeqRef.current += 1;
      setAnalyzing(false);
      if (pendingEntryRef.current?.canonicalQueue) setLastCancelledCanonicalSeq(s => s + 1);
      setPendingEntry(null);
      setBulkSequence((prev) =>
        stopBulkApprovalSequenceOnFailureOrStale({
          state: prev,
          reason: 'Library revision changed concurrently.',
        }),
      );
      setStatusNotice('Library revision changed; active extraction and pending proposals were invalidated.');
      void loadSnapshot();
    });
    return () => {
      mountedRef.current = false;
      pendingFile.current?.abort();
      unsub();
      abortRef.current?.abort();
      nlpRef.current?.terminate();
    };
  }, [loadSnapshot, cancelFileRead]);

  useEffect(() => {
    const result = readProcessingLimits();
    setProcessingLimits(result.limits);
    setProcessingLimitsNotice(
      result.status === 'invalid'
        ? 'limits.savedInvalid'
        : result.status === 'unavailable'
          ? 'limits.storageUnavailable'
          : null,
    );
    setProcessingLimitsReady(true);
  }, []);

  // Restore text if returning via SPA navigation within the same session
  useEffect(() => {
    if (run && sourceText === '') {
      setSourceText(run.text);
    }
  }, [run, sourceText]);

  const confirmDiscardStaged = () => {
    const count = curationCartRef.current?.items.length ?? 0;
    return count === 0 || window.confirm(tr
      ? `İnceleme listesindeki ${count} kaydedilmemiş işlem silinecek. Devam edilsin mi?`
      : `Discard ${count} unsaved change(s) in the review list and continue?`);
  };

  const handleSourceTextChange = (nextText: string) => {
    if (nextText === sourceText || !confirmDiscardStaged()) return;
    abortRef.current?.abort();
    abortRef.current = null;
    cancelFileRead();
    requestSeqRef.current += 1;
    setAnalyzing(false);
    setSourceText(nextText);
    setAnalysisError(null);
    setPendingEntry(null);
    setBulkSequence(createInitialBulkApprovalSequenceState());
    setRetainedRunLink(null);
    setRetentionConsent(false);
    setRetentionTitle('');

    if (run) {
      setRun(null);
      setBlockCoverage(null);
      setCurationCart(null);
      setIncludeRetainInCart(false);
      clearSessionExtractionRun();
      setSelectedOccurrenceId(null);
      setSelectedGroupKey(null);
      setSelectedGroupKeys(new Set());
      setLastRejection(null);
      setRejectedIds(new Set());
      setSessionResolvedMap(new Map());
      setStatusNotice('Source changed. Previous analysis and review state were cleared; analyze the updated text before acting.');
    }
  };

  const clearActiveRunForPolicyChange = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    cancelFileRead();
    requestSeqRef.current += 1;
    setAnalyzing(false);
    setRun(null);
    setBlockCoverage(null);
    setCurationCart(null);
    setIncludeRetainInCart(false);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
    setSelectedGroupKey(null);
    setSelectedGroupKeys(new Set());
    setBulkSequence(createInitialBulkApprovalSequenceState());
    setLastRejection(null);
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setPendingEntry(null);
    setRetainedRunLink(null);
    setRetentionConsent(false);
    setAnalysisError(null);
  };

  const handleSaveProcessingLimits = (nextLimits: ProcessingLimits) => {
    if (!confirmDiscardStaged()) return;
    setProcessingLimitsNotice(null);
    const saved = writeProcessingLimits(nextLimits);
    clearActiveRunForPolicyChange();
    setProcessingLimits(saved);
    setStatusNotice(null);
    setProcessingLimitsNotice('limits.saved');
  };

  const handleGrammarModeChange = (nextMode: CandidateGrammarMode) => {
    if (nextMode === grammarMode) return;
    if (!confirmDiscardStaged()) return;
    clearActiveRunForPolicyChange();
    setGrammarMode(nextMode);
    setStatusNotice(
      `Grammar mode switched to ${nextMode}. Previous run cleared; analyze again to compare outputs.`,
    );
  };

  const handleInputFormatChange = (nextFormat: Exclude<DocumentFormat, 'docx'>) => {
    if (nextFormat === inputFormat) return;
    if (!confirmDiscardStaged()) return;
    clearActiveRunForPolicyChange();
    setInputFormat(nextFormat);
    setStatusNotice(
      `Input format set to ${nextFormat === 'markdown' ? 'Structured Markdown (.md)' : 'Plain text (.txt)'}. Analyze again to re-parse source.`,
    );
  };

  const handleDictionaryPackUpload = async (file: File) => {
    const contextSeq = requestSeqRef.current;
    const uploadSeq = ++packUploadSeqRef.current;
    setPackError(null);
    try {
      const validated = await readDictionaryPackFile(file);
      if (!mountedRef.current || contextSeq !== requestSeqRef.current || uploadSeq !== packUploadSeqRef.current) {
        return;
      }
      if (!confirmDiscardStaged()) return;
      clearActiveRunForPolicyChange();
      setDictionaryPack(validated);
      setSessionDictionaryPack(validated);
      setStatusNotice(
        `Loaded session-only dictionary pack "${validated.name}" (${validated.entries.length} entries; read-only, never writes library).`,
      );
    } catch (error) {
      if (!mountedRef.current || contextSeq !== requestSeqRef.current || uploadSeq !== packUploadSeqRef.current) {
        return;
      }
      setPackError(error instanceof Error ? error.message : 'Unable to validate dictionary pack.');
    }
  };

  const handleClearDictionaryPack = () => {
    if (!confirmDiscardStaged()) return;
    packUploadSeqRef.current += 1;
    clearActiveRunForPolicyChange();
    setDictionaryPack(null);
    setUsePackAsHints(false);
    setPackError(null);
    clearSessionDictionaryPack();
    setStatusNotice('Cleared session dictionary pack.');
  };

  const handleUsePackAsHintsChange = (enabled: boolean) => {
    if (!confirmDiscardStaged()) return;
    clearActiveRunForPolicyChange();
    setUsePackAsHints(enabled);
  };

  const handleEnableEnglishAdvisoryMorphologyChange = (enabled: boolean) => {
    if (!confirmDiscardStaged()) return;
    clearActiveRunForPolicyChange();
    setEnableEnglishAdvisoryMorphology(enabled);
    setStatusNotice(
      enabled
        ? 'Opt-in English advisory morphology (en-morph-v1) enabled. Analyze again to surface regular plurals and sentence-initial capitalizations as possible-new-form.'
        : 'Opt-in English advisory morphology disabled (exact registered matching only).',
    );
  };

  const handleEnableAcademicMarkupExclusionChange = (enabled: boolean) => {
    if (!confirmDiscardStaged()) return;
    clearActiveRunForPolicyChange();
    setEnableAcademicMarkupExclusion(enabled);
    setStatusNotice(
      enabled
        ? 'Opt-in academic Markdown exclusion (md-academic-v1) enabled. Analyze again to exclude inline/display math, Pandoc citations, and bounded LaTeX commands.'
        : 'Opt-in academic Markdown exclusion disabled (standard md-conservative-v1).',
    );
  };

  const handleFileChange = async (files: readonly File[], dropped: boolean) => {
    if (applying || analyzing || !processingLimitsReady) return;
    // A newer selection supersedes even a pending read of a valid file.
    cancelFileRead();
    const file = files[0];
    if (!file || files.length !== 1) {
      setAnalysisError('Choose one file at a time.');
      return;
    }
    const reader = new AbortController();
    const contextSeq = requestSeqRef.current;
    const isCurrent = () => mountedRef.current && pendingFile.current === reader &&
      contextSeq === requestSeqRef.current;
    // File chooser accept is only a hint; enforce the admitted extensions before
    // invalidating the existing document, run or draft. DOCX remains unsupported.
    if (!/\.(txt|md|markdown)$/i.test(file.name)) {
      setAnalysisError('Unsupported source document format. Select UTF-8 TXT or Markdown (.md or .markdown).');
      return;
    }

    pendingFile.current = reader;
    setReadingFile(true);
    // Keep the active draft and review until decoding and validation succeed.
    setAnalysisError(null);
    try {
      const parsedDoc = await readDocument(file, processingLimits, reader.signal, {
        enableAcademicMarkupExclusion,
        allowChunkedDocumentCapacity: true,
      });
      if (!isCurrent()) return;
      const nextFormat: Exclude<DocumentFormat, 'docx'> =
        parsedDoc.format === 'markdown' ? 'markdown' : 'txt';
      // Dropping a file can be accidental. Never replace a draft without warning.
      if (dropped && sourceText.trim() && !curationCartRef.current?.items.length &&
          !window.confirm(tr ? 'Mevcut metin ve analiz sonuçları değiştirilsin mi?' :
            'Replace the current text and analysis results?')) return;
      if (!confirmDiscardStaged()) return;
      proposalSeqRef.current += 1;
      clearActiveRunForPolicyChange();
      setInputFormat(nextFormat);
      setSourceText(parsedDoc.text);
      setRetentionTitle(file.name.replace(/\.(?:txt|md|markdown)$/i, '') || 'Local source');
      setStatusNotice(
        `Loaded "${file.name}" (${parsedDoc.format}, ${parsedDoc.text.length.toLocaleString('en-US')} UTF-16 chars) into session memory only.`,
      );
    } catch (error) {
      if (!isCurrent()) return;
      setAnalysisError(error instanceof Error ? error.message : 'Unable to read local document file.');
    } finally {
      if (mountedRef.current && pendingFile.current === reader) cancelFileRead();
    }
  };

  const handleAnalyze = async () => {
    if (pendingFile.current || !snapshot || !processingLimitsReady || !confirmDiscardStaged()) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;

    setBlockProgress(null);
    setAnalyzing(true);
    setAnalysisError(null);
    setStatusNotice(null);
    setRun(null);
    setBlockCoverage(null);
    setCurationCart(null);
    setIncludeRetainInCart(false);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
    setSelectedGroupKey(null);
    setSelectedGroupKeys(new Set());
    setBulkSequence(createInitialBulkApprovalSequenceState());
    setLastRejection(null);
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setPendingEntry(null);
    setRetainedRunLink(null);

    try {
      const baseParsedDoc = parseDocumentText(sourceText, inputFormat, processingLimits, {
        enableAcademicMarkupExclusion,
        allowChunkedDocumentCapacity: true,
      });
      const scopedResult = applyDocumentScopePreset(baseParsedDoc, documentScope);
      const parsedDoc = scopedResult.parsedDocument;
      setExcludedSectionLabels(scopedResult.excludedSectionLabels);
      const { run: result, blockCoverage: coverage } = await analyzeTextInBoundedBlocks(
        parsedDoc.text,
        snapshot,
        {
          analyze: (text) => nlpRef.current!.analyze(text, controller.signal),
        },
        matcherRef.current!,
        {
          signal: controller.signal,
          onBlockProgress: progress => {
            if (mountedRef.current && seq === requestSeqRef.current && !controller.signal.aborted) {
              setBlockProgress(progress);
            }
          },
          limits: processingLimits,
          grammarMode,
          parsedDocument: parsedDoc,
          dictionaryPack,
          useDictionaryPackAsDiscoveryHints: Boolean(dictionaryPack && usePackAsHints),
          enableEnglishAdvisoryMorphology,
        },
      );

      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return;
      }

      const emptyCart = await createEmptyCurationCart(result);
      if (seq !== requestSeqRef.current || controller.signal.aborted) {
        return;
      }

      focusAfterAnalysis.current = result;
      setRun(result);
      setBucket('newTerms');
      setTermSearch('');
      setFilter('all');
      setQualityFilter('all');
      setSourceSetupCollapsed(true);
      setCenterViewMode('candidates');
      setBlockCoverage(coverage);
      setSessionExtractionRun(result);
      setCurationCart(emptyCart);
      setSessionCurationCart(emptyCart);
      setSelectedOccurrenceId(null);
      setSessionSelectedOccurrenceId(null);
      setSelectedGroupKey(null);
      setSessionSelectedGroupKey(null);
      setSelectedGroupKeys(new Set());
      setSessionSelectedGroupKeys([]);
      setBulkSequence(createInitialBulkApprovalSequenceState());
      setLastRejection(null);
      setRejectedIds(new Set());
      setSessionResolvedMap(new Map());
      setRetainedRunLink(null);
      const policyIdentity = `${result.algorithmVersion}|lang:${sourceLanguage}|field:${researchField}|scope:${documentScope}`;
      documentContext.bindDiscoverRun({
        runId: result.id,
        libraryGeneration: snapshot.libraryGeneration,
        libraryRevision: snapshot.libraryRevision,
        policyIdentity,
        sourceTitle: retentionTitle.trim() || 'Temporary manuscript session',
      });
      setStatusNotice(
        `Analyzed locally (${result.algorithmVersion}, ${parsedDoc.format}, ${coverage.totalBlocks} block${coverage.totalBlocks === 1 ? '' : 's'}) at library revision ${result.libraryRevision}: ${result.occurrences.length} occurrence spans identified (session-only; not persisted).`,
      );
    } catch (error) {
      if (seq !== requestSeqRef.current) return;
      if (error instanceof DOMException && error.name === 'AbortError') {
        setStatusNotice('In-flight analysis cancelled.');
      } else {
        setAnalysisError(error instanceof Error ? error.message : 'Local analysis failed.');
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setAnalyzing(false);
      }
    }
  };

  const handleCancelAnalysis = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    cancelFileRead();
    requestSeqRef.current += 1;
    setAnalyzing(false);
    setStatusNotice('In-flight analysis cancelled.');
  };

  const handleClearSession = () => {
    if (!confirmDiscardStaged()) return;
    handleCancelAnalysis();
    setSourceText('');
    setRun(null);
    setBlockCoverage(null);
    setCurationCart(null);
    setIncludeRetainInCart(false);
    clearSessionExtractionRun();
    setSelectedOccurrenceId(null);
    setSelectedGroupKey(null);
    setSelectedGroupKeys(new Set());
    setBulkSequence(createInitialBulkApprovalSequenceState());
    setExcludedSectionLabels([]);
    setLastRejection(null);
    setRejectedIds(new Set());
    setSessionResolvedMap(new Map());
    setRetentionTitle('');
    setRetentionConsent(false);
    setRetainedRunLink(null);
    setAnalysisError(null);
    setStatusNotice('Session source text and unpersisted review state cleared.');
  };

  // Sync layout mode and selection state with session store & shared DocumentContext
  useEffect(() => {
    setSessionSelectedOccurrenceId(selectedOccurrenceId);
    setSessionSelectedGroupKey(selectedGroupKey);
    setSessionSelectedGroupKeys(Array.from(selectedGroupKeys));
    documentContext.updateDiscoverLayoutAndSelection({
      layoutMode: discoverLayoutMode,
      selectedGroupKey,
      selectedOccurrenceId,
      selectedGroupKeys: Array.from(selectedGroupKeys),
      sourceTitle: retentionTitle.trim() || undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [discoverLayoutMode, selectedGroupKey, selectedOccurrenceId, selectedGroupKeys]);

  const handleChangeLayoutMode = (nextMode: DiscoverWorkspaceLayoutMode) => {
    if (nextMode === 'ai-assistance') {
      const nextAiOpen = !aiAssistanceOpen;
      setAiAssistanceOpen(nextAiOpen);
      setSessionDiscoverLayoutMode(nextAiOpen ? 'ai-assistance' : primaryLayout);
      return;
    }
    setPrimaryLayout(nextMode);
    setSessionDiscoverLayoutMode(aiAssistanceOpen ? 'ai-assistance' : nextMode);
  };

  const handleChangeTopN = (nextTopN: TopNRecommendationLimit) => {
    setTopN(nextTopN);
    setSessionTopN(nextTopN);
  };

  const visibleOccurrences = useMemo(() => {
    if (!run) return [];
    return selectCandidates(run, filter);
  }, [run, filter]);

  const rankingResult = useMemo(() => {
    if (!run || run.occurrences.length === 0) {
      return { groups: [], error: null as string | null };
    }
    try {
      return {
        groups: rankCandidates(run.occurrences, rankMode, run.tokens),
        error: null as string | null,
      };
    } catch (error) {
      return {
        groups: [],
        error:
          error instanceof Error
            ? error.message
            : 'Candidate ranking failed closed for this workload.',
      };
    }
  }, [run, rankMode]);

  const rankedGroups = rankingResult.groups;
  const rankingError = rankingResult.error;

  const allRunReviewGroups = useMemo(() => {
    if (!run || run.occurrences.length === 0) return [];
    return projectReviewGroups({
      scopeId: run.id,
      occurrences: run.occurrences,
      rankedGroups,
      rankMode,
    });
  }, [run, rankedGroups, rankMode]);

  // FC-B07: Share full-run projected ReviewGroups in RAM-only session store for Global Search
  useEffect(() => {
    setSessionReviewGroups(allRunReviewGroups);
  }, [allRunReviewGroups]);

  // Clear reversible hidden-group reveal if active run resets
  useEffect(() => {
    setRevealedHiddenGroupKey(null);
  }, [run?.id]);

  const rawVisibleReviewGroups = useMemo(() => {
    if (!run || visibleOccurrences.length === 0) return [];
    return projectReviewGroups({
      scopeId: run.id,
      occurrences: visibleOccurrences,
      rankedGroups,
      rankMode,
    });
  }, [run, visibleOccurrences, rankedGroups, rankMode]);

  // PR10 / OP02b: Compute reversible scientific quality assessments and Top-N recommendation slice
  const qualityByGroupKey = useMemo(() => {
    if (!run || allRunReviewGroups.length === 0) return new Map();
    return assessReviewGroupsScientificQuality(allRunReviewGroups, run.text, sourceLanguage);
  }, [run, allRunReviewGroups, sourceLanguage]);

  const shortlist = useMemo(() => projectDiscoveryShortlist(
    allRunReviewGroups, qualityByGroupKey, snapshot, rejectedIds,
  ), [allRunReviewGroups, qualityByGroupKey, snapshot, rejectedIds]);
  const discoveryKeys = useMemo(() => new Set(shortlist.newTerms.map(g => g.key)), [shortlist]);
  const rejectedGroupKeys = useMemo(() => new Set(allRunReviewGroups
    .filter(g => g.occurrences.some(o => rejectedIds.has(o.id))).map(g => g.key)), [allRunReviewGroups, rejectedIds]);
  useEffect(() => {
    if (![...selectedGroupKeys].some(key => rejectedGroupKeys.has(key))) return;
    setSelectedGroupKeys(previous => new Set([...previous].filter(key => !rejectedGroupKeys.has(key))));
  }, [selectedGroupKeys, rejectedGroupKeys]);

  const projectedKeys = useMemo(() => bucket === 'all' || bucket === 'selected' ? null :
    new Set(shortlist[bucket].map(group => group.key)), [bucket, shortlist]);
  // Keep an empty selection empty until the user explicitly chooses another list.
  const bucketKeys = bucket === 'selected' ? selectedGroupKeys : projectedKeys;

  const visibleReviewGroups = useMemo(() => {
    // Search is a display filter. Keep original labels, identities and offsets intact.
    const languages = sourceLanguage === 'mixed' ? ['en', 'tr'] : [sourceLanguage];
    const query = termSearch.trim().normalize('NFC');
    const needles = languages.map(lang => ({ lang, text: query.toLocaleLowerCase(lang) }));
    const filtered = rawVisibleReviewGroups.filter(g => {
      if (bucketKeys && !bucketKeys.has(g.key)) return false;
      if (query && !g.variants.some(v => {
        const surface = v.surface.normalize('NFC');
        return needles.some(({lang, text}) => surface.toLocaleLowerCase(lang).includes(text));
      })) return false;
      const assessment = qualityByGroupKey.get(g.key);
      return qualityFilter === 'all' || !!assessment && matchesScientificQualityFilter(assessment, qualityFilter);
    });
    const ordered = prioritizeScientificQuality
      ? sortReviewGroupsByScientificPriority(filtered, qualityByGroupKey)
      : filtered;
    // FC-B07: Reversibly reveal a Global Search focused group even if outside current filter/Top-N
    if (
      revealedHiddenGroupKey &&
      !ordered.some((g) => g.key === revealedHiddenGroupKey)
    ) {
      const hiddenGroup = allRunReviewGroups.find(
        (g) => g.key === revealedHiddenGroupKey,
      );
      if (hiddenGroup) {
        return [hiddenGroup, ...ordered];
      }
    }
    return ordered;
  }, [
    allRunReviewGroups,
    prioritizeScientificQuality,
    qualityByGroupKey,
    qualityFilter,
    rawVisibleReviewGroups, bucketKeys, termSearch, sourceLanguage,
    revealedHiddenGroupKey,
  ]);

  const selectedInList = useMemo(() => visibleReviewGroups
    .filter(group => selectedGroupKeys.has(group.key)).map(group => group.key),
    [visibleReviewGroups, selectedGroupKeys]);
  const hiddenSelectionCount = selectedGroupKeys.size - selectedInList.length;
  const totalReviewGroupsCount = allRunReviewGroups.length;

  const displayOccurrences = useMemo(() => {
    const ids = new Set(visibleReviewGroups.flatMap(group => group.occurrences.map(o => o.id)));
    return visibleOccurrences.filter(o => ids.has(o.id));
  }, [visibleReviewGroups, visibleOccurrences]);

  const topNRecommendationResult = useMemo(() => {
    const visible = new Set(visibleReviewGroups.map(g => g.key));
    const candidates = shortlist.newTerms.filter(g => visible.has(g.key));
    const result = selectTopNRecommendedReviewGroups(candidates, qualityByGroupKey, topN);
    if (!snapshot || !result.recommendedGroups.length) return result;
    const plan = planBulkCurationForGroups({
      selectedGroups: result.recommendedGroups, snapshot, includeRetainInFirstBatch: false,
    });
    const recommendedGroupKeys = new Set(plan.eligibleItems.map(item => item.groupKey));
    return { ...result, recommendedGroupKeys,
      recommendedGroups: result.recommendedGroups.filter(g => recommendedGroupKeys.has(g.key)) };
  }, [visibleReviewGroups, shortlist, qualityByGroupKey, topN, snapshot]);

  function showAllGroups() {
    setBucket('all');
    setTermSearch('');
    setQualityFilter('all');
    setRevealedHiddenGroupKey(null);
  }

  // FC-B07: Consume one-shot RAM-only Global Search focus intents for Discover groups, source session, and retained metadata
  const pendingFocusToken = globalSearch?.pendingFocusIntent?.token ?? null;
  useEffect(() => {
    if (!globalSearch || pendingFocusToken === null) return;
    const intent = globalSearch.consumeFocusIntent(
      (candidate) =>
        candidate.kind === 'discover-group' ||
        (candidate.kind === 'session-document' && candidate.route === '/extraction') ||
        candidate.kind === 'retained-document',
    );
    if (!intent) return;

    if (intent.kind === 'discover-group') {
      if (!run || run.id !== intent.expectedRunId) return;
      const targetGroup = allRunReviewGroups.find((g) => g.key === intent.groupKey);
      if (!targetGroup) return;
      setSelectedGroupKey(targetGroup.key);
      setRevealedHiddenGroupKey(targetGroup.key);
      const fallbackOccId = targetGroup.occurrences[0]?.id ?? null;
      if (intent.primaryOccurrenceId) {
        setSelectedOccurrenceId(intent.primaryOccurrenceId);
        setRevealOccurrenceSeq((seq) => seq + 1);
      } else if (fallbackOccId) {
        setSelectedOccurrenceId(fallbackOccId);
        setRevealOccurrenceSeq((seq) => seq + 1);
      }
      return;
    }

    if (intent.kind === 'retained-document') {
      if (
        !snapshot ||
        snapshot.libraryGeneration !== intent.expectedGeneration ||
        !snapshot.documents.some((d) => d.id === intent.documentId)
      ) {
        return;
      }
      setHighlightedRetainedDocumentId(intent.documentId);
      if (typeof document !== 'undefined') {
        const panel = document.querySelector('[data-testid="persisted-retained-sources-panel"]');
        if (panel && typeof panel.scrollIntoView === 'function') {
          panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
      return;
    }

    if (intent.kind === 'session-document') {
      if (typeof document !== 'undefined') {
        const inputEl = document.getElementById('extraction-source-text');
        if (inputEl && typeof inputEl.scrollIntoView === 'function') {
          inputEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    }
  }, [allRunReviewGroups, globalSearch, pendingFocusToken, run, snapshot]);

  // FC-B07: Register unsaved-state navigation guard for staged cart items or pending proposals
  useEffect(() => {
    if (!globalSearch) return;
    return globalSearch.registerUnsavedGuard({
      id: 'extraction-workspace',
      route: '/extraction',
      hasUnsavedChanges: () =>
        (curationCartRef.current?.items.length ?? 0) > 0 ||
        pendingEntryRef.current !== null,
      summary: () =>
        pendingEntryRef.current
          ? 'Discover has a pending Lexicon approval proposal open.'
          : `Discover has ${curationCartRef.current?.items.length ?? 0} staged item(s) in the curation cart not yet approved.`,
    });
  }, [globalSearch]);

  const selectedOccurrence = useMemo(() => {
    if (!run || !selectedOccurrenceId) return null;
    return run.occurrences.find((o) => o.id === selectedOccurrenceId) ?? null;
  }, [run, selectedOccurrenceId]);

  const selectedGroup = useMemo<ReviewGroup | null>(() => {
    if (selectedGroupKey) {
      const explicit = allRunReviewGroups.find((g) => g.key === selectedGroupKey);
      if (explicit) return explicit;
    }
    if (selectedOccurrenceId) {
      return (
        allRunReviewGroups.find((g) =>
          g.occurrences.some((o) => o.id === selectedOccurrenceId),
        ) ?? null
      );
    }
    return visibleReviewGroups[0] ?? null;
  }, [selectedGroupKey, selectedOccurrenceId, allRunReviewGroups, visibleReviewGroups]);

  const handleSelectOccurrenceFromSource = useCallback(
    (occurrenceId: string) => {
      if (!displayOccurrences.some((occ) => occ.id === occurrenceId)) {
        showAllGroups();
        setFilter('all');
      }
      setSelectedOccurrenceId(occurrenceId);
      setRevealOccurrenceSeq((seq) => seq + 1);
    },
    [displayOccurrences],
  );

  const counts = useMemo(() => {
    if (!run) {
      return { total: 0, uniqueConcepts: 0, uniqueExpressions: 0, known: 0, newCand: 0, ambiguous: 0 };
    }
    const conceptSet = new Set<string>();
    const exprSet = new Set<string>();
    let known = 0;
    let newCand = 0;
    let ambiguous = 0;

    for (const occ of run.occurrences) {
      for (const c of occ.conceptIds) conceptSet.add(c);
      for (const e of occ.expressionIds) exprSet.add(e);
      if (occ.state === 'known-form') known += 1;
      else if (occ.state === 'new-candidate') newCand += 1;
      else ambiguous += 1;
    }

    return {
      total: run.occurrences.length,
      uniqueConcepts: conceptSet.size,
      uniqueExpressions: exprSet.size,
      known,
      newCand,
      ambiguous,
    };
  }, [run]);

  const runIsStale = Boolean(
    run &&
      snapshot &&
      (run.libraryGeneration !== snapshot.libraryGeneration ||
        run.libraryRevision !== snapshot.libraryRevision),
  );

  const openProposal = async (
    payload: ChangePayload,
    options: Partial<Omit<PendingProposalEntry, 'proposal'>> & { basis?: LibrarySnapshot } = {},
  ) => {
    const { basis = snapshot, retainMeta = null, stagedItemIds, bulkGroupKeys, canonicalQueue } = options;
    if (!basis || reconcilerRef.current?.isCommitInFlight()) {
      if (canonicalQueue) setLastCancelledCanonicalSeq(s => s + 1);
      return;
    }
    if (reconcilerRef.current && !reconcilerRef.current.isFreshnessConfirmed()) {
      if (canonicalQueue) setLastCancelledCanonicalSeq(s => s + 1);
      setAnalysisError(
        `STALE: Authoritative revision freshness is not confirmed (pending revision high-water mark: Rev ${reconcilerRef.current.getPendingHighWaterRevision() ?? 'unknown'}). Reload latest snapshot before proposing changes.`,
      );
      return;
    }
    const contextSeq = requestSeqRef.current;
    const proposalSeq = ++proposalSeqRef.current;
    setAnalysisError(null);
    setStatusNotice(null);
    try {
      const proposal = await proposeChange(basis, payload);
      if (
        !shouldApplyProposalResult({
          mounted: mountedRef.current,
          capturedContextSeq: contextSeq,
          currentContextSeq: requestSeqRef.current,
          capturedProposalSeq: proposalSeq,
          currentProposalSeq: proposalSeqRef.current,
        })
      ) {
        return;
      }
      setPendingEntry({ proposal, retainMeta, stagedItemIds, bulkGroupKeys, canonicalQueue });
    } catch (error) {
      if (
        !shouldApplyProposalResult({
          mounted: mountedRef.current,
          capturedContextSeq: contextSeq,
          currentContextSeq: requestSeqRef.current,
          capturedProposalSeq: proposalSeq,
          currentProposalSeq: proposalSeqRef.current,
        })
      ) {
        return;
      }
      if (canonicalQueue) setLastCancelledCanonicalSeq(s => s + 1);
      setAnalysisError(error instanceof Error ? error.message : 'Unable to prepare change proposal.');
    }
  };

  const activeRetainedDocument = useMemo(() => {
    if (!run || !snapshot || !retainedRunLink || retainedRunLink.forRunId !== run.id) return null;
    const doc = snapshot.documents.find((d) => d.id === retainedRunLink.documentId);
    const runExists = snapshot.runs.some((r) => r.id === retainedRunLink.runId);
    if (!doc || !runExists) return null;
    return doc;
  }, [run, snapshot, retainedRunLink]);

  const activeRetainedSourceFor = (occ: Occurrence) => {
    if (!activeRetainedDocument || !retainedRunLink) return null;
    return {
      documentId: activeRetainedDocument.id,
      runId: retainedRunLink.runId,
      start: occ.start,
      end: occ.end,
    };
  };

  const stagedSurfacesSet = useMemo(() => {
    if (!curationCart) return new Set<string>();
    return new Set(curationCart.items.map((item) => item.surface));
  }, [curationCart]);

  const handleStageCreateConcept = async (occ: Occurrence, homonymOverrideReason?: string) => {
    if (!run || !snapshot) return;
    setAnalysisError(null);
    setStatusNotice(null);
    try {
      const baseCart =
        curationCart && curationCart.forRunId === run.id
          ? curationCart
          : await createEmptyCurationCart(run);
      const nextCart = addCartItem(
        baseCart,
        {
          kind: 'createConcept',
          occurrenceId: occ.id,
          start: occ.start,
          end: occ.end,
          surface: occ.surface,
          language: inferDiscoverExpressionLanguage(occ.surface, sourceLanguage),
          role: 'preferred',
          ...(homonymOverrideReason && homonymOverrideReason.trim().length >= 3
            ? { homonymOverrideReason: homonymOverrideReason.trim() }
            : {}),
        },
        includeRetainInCart,
      );
      setCurationCart(nextCart);
      setSessionCurationCart(nextCart);
      setStatusNotice(
        `Staged new concept "${occ.surface}" in session curation cart (${nextCart.items.length} staged item${nextCart.items.length === 1 ? '' : 's'}).`,
      );
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Unable to stage candidate in curation cart.');
    }
  };

  const handleStageLinkToConcept = async (occ: Occurrence, conceptId: string) => {
    if (!run || !snapshot) return;
    setAnalysisError(null);
    setStatusNotice(null);
    try {
      const baseCart =
        curationCart && curationCart.forRunId === run.id
          ? curationCart
          : await createEmptyCurationCart(run);
      const nextCart = addCartItem(
        baseCart,
        {
          kind: 'addExpression',
          occurrenceId: occ.id,
          start: occ.start,
          end: occ.end,
          surface: occ.surface,
          targetConceptId: conceptId,
          language: inferDiscoverExpressionLanguage(occ.surface, sourceLanguage),
          role: 'alternative',
        },
        includeRetainInCart,
      );
      setCurationCart(nextCart);
      setSessionCurationCart(nextCart);
      setStatusNotice(
        `Staged linked form "${occ.surface}" → concept ${conceptId.slice(0, 8)} in session curation cart (${nextCart.items.length} staged item${nextCart.items.length === 1 ? '' : 's'}).`,
      );
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Unable to stage linked form in curation cart.');
    }
  };

  const handleUpdateCartItem = (itemId: string, patch: CurationCartItemPatch) => {
    if (!curationCart) return;
    setAnalysisError(null);
    try {
      const nextCart = updateCartItem(curationCart, itemId, patch);
      setCurationCart(nextCart);
      setSessionCurationCart(nextCart);
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Unable to update staged cart item.');
    }
  };

  const handleRemoveCartItem = (itemId: string) => {
    if (!curationCart) return;
    setAnalysisError(null);
    const nextCart = removeCartItem(curationCart, itemId);
    setCurationCart(nextCart);
    setSessionCurationCart(nextCart);
  };

  const handleClearCurationCart = async () => {
    if (!run || !confirmDiscardStaged()) return;
    const previous = curationCartRef.current;
    const context = requestSeqRef.current;
    setAnalysisError(null);
    const emptyCart = await createEmptyCurationCart(run);
    if (!mountedRef.current || requestSeqRef.current !== context || previous !== curationCartRef.current) return;
    setCurationCart(emptyCart);
    setSessionCurationCart(emptyCart);
    setIncludeRetainInCart(false);
    setStatusNotice('Cleared staged curation cart.');
  };

  const handleProposeStagedCart = async () => {
    if (!snapshot || !run || !curationCart) return;
    setAnalysisError(null);
    setStatusNotice(null);
    try {
      const built = buildCurationCartProposalPayload({
        cart: curationCart,
        run,
        snapshot,
        existingRetainedRunLink: retainedRunLink,
        includeRetainDocument: includeRetainInCart,
        retentionTitle,
        retentionConsent,
      });
      await openProposal(built.payload, { retainMeta: built.retainMeta, stagedItemIds: built.stagedItemIds });
    } catch (error) {
      setAnalysisError(error instanceof Error ? error.message : 'Unable to build staged batch proposal.');
    }
  };

  const handleCreateConceptFromOcc = async (occ: Occurrence, homonymOverrideReason?: string) => {
    if (!snapshot) return;
    const langUse: LanguageUse = inferDiscoverExpressionLanguage(occ.surface, sourceLanguage);
    const trimmedReason = homonymOverrideReason?.trim() ?? '';
    const preflight = evaluateCandidateDuplicatePreflight({
      snapshot,
      mode: { kind: 'create-concept' },
      text: occ.surface,
      language: langUse,
      homonymOverride:
        trimmedReason.length >= 3
          ? {
              confirmed: true,
              reason: trimmedReason,
              libraryGeneration: snapshot.libraryGeneration,
              baseLibraryRevision: snapshot.libraryRevision,
              observedSurface: occ.surface,
              language: langUse,
            }
          : null,
    });
    const hasCollision =
      preflight.status === 'existing-active-collision' ||
      preflight.status === 'homonym-override-ready' ||
      preflight.status === 'existing-inactive-collision';

    if (preflight.status === 'existing-active-collision' && trimmedReason.length < 3) {
      setSelectedOccurrenceId(occ.id);
      setAnalysisError(
        `${preflight.message} Link "${occ.surface}" to the existing concept instead, or provide a homonym override reason in the Right Inspector.`,
      );
      return;
    }

    const now = new Date().toISOString();
    const conceptId = crypto.randomUUID();
    const expressionId = crypto.randomUUID();
    const ops: ChangeOp[] = [
      {
        kind: 'createConcept',
        opId: crypto.randomUUID(),
        concept: createConceptRecord({ id: conceptId, createdAt: now, updatedAt: now }),
        firstExpression: createExpressionRecord({
          id: expressionId,
          conceptId,
          text: occ.surface,
          language: langUse,
          role: 'preferred',
          createdAt: now,
          updatedAt: now,
        }),
        provenance: createProvenanceRecord({
          id: crypto.randomUUID(),
          expressionId,
          kind: 'reviewed-candidate',
          createdAt: now,
          source: activeRetainedSourceFor(occ),
        }),
      },
    ];

    if (hasCollision && trimmedReason.length >= 3) {
      ops.push(
        createHomonymOverrideDecisionOp({
          opId: crypto.randomUUID(),
          decisionId: crypto.randomUUID(),
          conceptId,
          observedSurface: occ.surface,
          language: langUse,
          reason: trimmedReason,
          nowIso: now,
        }),
      );
    }

    await openProposal({
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: crypto.randomUUID(),
      baseLibraryRevision: snapshot.libraryRevision,
      ops,
    });
  };

  const handleLinkToConcept = async (occ: Occurrence, conceptId: string) => {
    if (!snapshot) return;
    const targetConcept = snapshot.concepts.find((c) => c.id === conceptId);
    if (!targetConcept) return;
    const now = new Date().toISOString();
    const expressionId = crypto.randomUUID();
    await openProposal({
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: crypto.randomUUID(),
      baseLibraryRevision: snapshot.libraryRevision,
      ops: [
        {
          kind: 'addExpression',
          opId: crypto.randomUUID(),
          expectedConceptRevision: targetConcept.revision,
          expression: createExpressionRecord({
            id: expressionId,
            conceptId: targetConcept.id,
            text: occ.surface,
            language: inferDiscoverExpressionLanguage(occ.surface, sourceLanguage),
            role: 'alternative',
            createdAt: now,
            updatedAt: now,
          }),
          provenance: createProvenanceRecord({
            id: crypto.randomUUID(),
            expressionId,
            kind: 'reviewed-candidate',
            createdAt: now,
            source: activeRetainedSourceFor(occ),
          }),
        },
      ],
    });
  };

  const handleResolveAmbiguous = (occ: Occurrence, conceptId: string) => {
    setSessionResolvedMap((prev) => {
      const next = new Map(prev);
      next.set(occ.id, conceptId);
      return next;
    });
    if (run) {
      const updatedRun: ExtractionRun = {
        ...run,
        occurrences: run.occurrences.map((item) =>
          item.id === occ.id ? { ...item, resolvedConceptId: conceptId } : item,
        ),
      };
      setRun(updatedRun);
      setSessionExtractionRun(updatedRun);
    }
    setStatusNotice(
      `Resolved ambiguous occurrence "${occ.surface}" to concept ${conceptId.slice(0, 8)} in current session (not independent scientific verification).`,
    );
  };

  const handleRejectSession = (occ: Occurrence) => {
    setRejectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(occ.id)) next.delete(occ.id);
      else next.add(occ.id);
      return next;
    });
  };

  // PR04: Multi-selection & bulk curation handlers
  const handleToggleSelectGroup = (groupKey: string, range: readonly string[]) => {
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      const remove = prev.has(groupKey);
      for (const key of range) {
        if (remove) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  };

  const handleSelectVisibleGroups = (visibleGroupKeys: readonly string[]) => {
    setSelectedGroupKeys((prev) => {
      const next = new Set(prev);
      for (const k of visibleGroupKeys) next.add(k);
      return next;
    });
  };

  const handleSelectAllEligibleGroups = (allGroupKeys: readonly string[]) => {
    setSelectedGroupKeys(new Set(allGroupKeys));
  };

  const handleDeselectAllGroups = () => {
    setSelectedGroupKeys(new Set());
  };

  const handleSelectTopNRecommended = () => {
    if (!snapshot || !run) return;
    setAnalysisError(null);
    const plan = planBulkCurationForGroups({
      selectedGroups: topNRecommendationResult.recommendedGroups,
      snapshot,
      includeRetainInFirstBatch: false,
    });
    const eligibleGroupKeys = new Set(plan.eligibleItems.map((i) => i.groupKey));
    setSelectedGroupKeys(eligibleGroupKeys);
    setStatusNotice(
      `Selected ${eligibleGroupKeys.size} recommended scientific candidate group(s) from Top-${topN === 'all' ? 'All' : topN} shortlist (${plan.excludedItems.length} skipped due to existing Lexicon match, ambiguity, or homonym review).`,
    );
  };

  const getSelectedReviewGroups = (): ReviewGroup[] => {
    return allRunReviewGroups.filter(g => selectedGroupKeys.has(g.key) && !rejectedGroupKeys.has(g.key));
  };

  const proposeDraftBatchNow = async (
    drafts: readonly CurationCartItemDraft[],
    latestSnap: LibrarySnapshot,
    currentRun: ExtractionRun,
  ) => {
    const contextSeq = requestSeqRef.current;
    const preparation = ++proposalSeqRef.current;
    const built = await buildLiveBatchProposalPayload({
      batchDrafts: drafts,
      latestSnapshot: latestSnap,
      currentRun,
      existingRetainedRunLink: retainedRunLink,
    });
    if (!mountedRef.current || contextSeq !== requestSeqRef.current ||
        preparation !== proposalSeqRef.current || activeRunIdRef.current !== currentRun.id) return;
    const ids = new Set(drafts.map(draft => draft.occurrenceId));
    const bulkGroupKeys = currentRun.occurrences
      .filter(occ => ids.has(occ.id))
      .map(occ => makeReviewGroupKey(currentRun.id, occ.surface));
    await openProposal(built.payload, { retainMeta: built.retainMeta, basis: latestSnap, bulkGroupKeys });
  };

  const handleExecuteBulkDraftBatches = async (
    batches: readonly (readonly CurationCartItemDraft[])[],
    summaryPrefix: string,
    partialCoverageWarningText: string | null = null,
  ) => {
    if (!snapshot || !run || batches.length === 0) return;
    const { state: nextBulkState, firstBatch } = startBulkApprovalSequence({
      batches,
      libraryGeneration: snapshot.libraryGeneration,
      partialCoverageWarning: partialCoverageWarningText,
    });
    if (!firstBatch) return;
    setBulkSequence(nextBulkState);
    if (nextBulkState.pendingBatches.length > 0) {
      setStatusNotice(
        `${summaryPrefix}: Prepared ${batches.length} atomic batches (<= 250 ops each). Opening Batch 1 of ${batches.length} for review.`,
      );
    } else {
      setStatusNotice(`${summaryPrefix}: Prepared ${firstBatch.length} operation(s) for review.`);
    }
    await proposeDraftBatchNow(firstBatch, snapshot, run);
  };

  const handleBulkCreateSelected = async () => {
    if (!snapshot || !run) return;
    setAnalysisError(null);
    const groups = getSelectedReviewGroups();
    const overridesByGroupKey = Object.fromEntries(
      groups.map((g) => [
        g.key,
        {
          kind: 'create-concept' as const,
          language: inferDiscoverExpressionLanguage(g.displaySurface, sourceLanguage),
          role: 'preferred' as const,
        },
      ]),
    );
    const plan = planBulkCurationForGroups({
      selectedGroups: groups,
      snapshot,
      overridesByGroupKey,
      includeRetainInFirstBatch: false,
    });
    if (plan.eligibleItems.length === 0) {
      setAnalysisError(
        `No eligible unique candidates to create (${plan.excludedItems.length} skipped due to existing concept match, ambiguity, or duplicate surface).`,
      );
      return;
    }
    await handleExecuteBulkDraftBatches(
      plan.batches.map((b) => b.items.map((i) => i.draft)),
      `Bulk Create Concepts (${plan.eligibleItems.length} eligible, ${plan.excludedItems.length} skipped)`,
    );
  };

  const handleBulkLinkSelected = async (targetConceptId: string) => {
    if (!snapshot || !run) return;
    setAnalysisError(null);
    const groups = getSelectedReviewGroups();
    const overridesByGroupKey = Object.fromEntries(
      groups.map((g) => [
        g.key,
        {
          kind: 'link-existing' as const,
          targetConceptId,
          language: inferDiscoverExpressionLanguage(g.displaySurface, sourceLanguage),
          role: 'alternative' as const,
        },
      ]),
    );
    const plan = planBulkCurationForGroups({
      selectedGroups: groups,
      snapshot,
      overridesByGroupKey,
      includeRetainInFirstBatch: false,
    });
    if (plan.eligibleItems.length === 0) {
      setAnalysisError(
        `No eligible unique forms to link (${plan.excludedItems.length} skipped due to existing match or collision).`,
      );
      return;
    }
    await handleExecuteBulkDraftBatches(
      plan.batches.map((b) => b.items.map((i) => i.draft)),
      `Bulk Link Forms (${plan.eligibleItems.length} eligible, ${plan.excludedItems.length} skipped)`,
    );
  };

  const handleBulkStageDrafts = async (drafts: readonly CurationCartItemDraft[]) => {
    if (!run || !snapshot) return;
    setAnalysisError(null);
    let workingCart =
      curationCart && curationCart.forRunId === run.id
        ? curationCart
        : await createEmptyCurationCart(run);
    let added = 0;
    const skippedReasons: string[] = [];
    for (const draft of drafts) {
      try {
        workingCart = addCartItem(workingCart, draft, includeRetainInCart);
        added += 1;
      } catch (err) {
        skippedReasons.push(err instanceof Error ? err.message : 'Skipped item');
      }
    }
    setCurationCart(workingCart);
    setSessionCurationCart(workingCart);
    setSelectedGroupKeys(new Set());
    if (added > 0) {
      setStatusNotice(
        `Staged ${added} unique candidate operation(s) into session curation cart (${workingCart.items.length} total)${
          skippedReasons.length > 0 ? `; ${skippedReasons.length} skipped.` : '.'
        }`,
      );
    } else if (skippedReasons.length > 0) {
      setAnalysisError(skippedReasons[0]);
    }
  };

  const handleBulkStageCreateSelected = async () => {
    if (!snapshot || !run) return;
    const groups = getSelectedReviewGroups();
    const overridesByGroupKey = Object.fromEntries(
      groups.map((g) => [
        g.key,
        {
          kind: 'create-concept' as const,
          language: inferDiscoverExpressionLanguage(g.displaySurface, sourceLanguage),
          role: 'preferred' as const,
        },
      ]),
    );
    const plan = planBulkCurationForGroups({
      selectedGroups: groups,
      snapshot,
      overridesByGroupKey,
      includeRetainInFirstBatch: includeRetainInCart,
    });
    if (plan.eligibleItems.length === 0) {
      setAnalysisError(
        `No eligible candidates to stage (${plan.excludedItems.length} skipped).`,
      );
      return;
    }
    await handleBulkStageDrafts(plan.eligibleItems.map((i) => i.draft));
  };

  const handleBulkStageLinkSelected = async (targetConceptId: string) => {
    if (!snapshot || !run) return;
    const groups = getSelectedReviewGroups();
    const overridesByGroupKey = Object.fromEntries(
      groups.map((g) => [
        g.key,
        {
          kind: 'link-existing' as const,
          targetConceptId,
          language: inferDiscoverExpressionLanguage(g.displaySurface, sourceLanguage),
          role: 'alternative' as const,
        },
      ]),
    );
    const plan = planBulkCurationForGroups({
      selectedGroups: groups,
      snapshot,
      overridesByGroupKey,
      includeRetainInFirstBatch: includeRetainInCart,
    });
    if (plan.eligibleItems.length === 0) {
      setAnalysisError(
        `No eligible forms to stage (${plan.excludedItems.length} skipped).`,
      );
      return;
    }
    await handleBulkStageDrafts(plan.eligibleItems.map((i) => i.draft));
  };

  const handleBulkRejectSelected = () => {
    const groups = getSelectedReviewGroups();
    if (groups.length === 0) return;
    const after = new Set(rejectedIds);
    for (const group of groups) {
      for (const occurrence of group.occurrences) after.add(occurrence.id);
    }
    setLastRejection({ before: rejectedIds, after, count: groups.length });
    setRejectedIds(after);
    setSelectedGroupKeys(new Set());
    setStatusNotice(null);
  };

  const handleRoutePhrasesToPhrasebank = async (
    phrases: readonly (string | { readonly surface: string; readonly rationale?: string })[],
    section: ImradSection = 'general',
  ) => {
    const cleaned = Array.from(
      new Set(
        phrases
          .map((p) => (typeof p === 'string' ? p.trim() : p.surface.trim()))
          .filter(Boolean),
      ),
    );
    if (cleaned.length === 0) return;
    setAnalysisError(null);
    try {
      const repo = getBrowserLibraryRepository();
      const existingRecord = await repo.readPhrasebankWorkspace();
      const baseWs = existingRecord ? existingRecord.snapshot : createEmptyPhraseEditorialWorkspace();
      const existingNormalized = new Set(
        baseWs.variants.map((v) => v.text.trim().toLowerCase()),
      );
      const now = new Date().toISOString();
      const newPhrases: PhraseRecord[] = [];
      const newVariants: PhraseVariantRecord[] = [];
      const rhetoricalBySection: Record<ImradSection, PhraseRecord['rhetoricalFunction']> = {
        abstract: 'introduction-aim',
        introduction: 'introduction-gap',
        methods: 'methods-procedure',
        results: 'results-finding',
        discussion: 'discussion-interpretation',
        conclusion: 'conclusion-implication',
        general: 'general-hedging',
      };

      for (const text of cleaned) {
        if (existingNormalized.has(text.toLowerCase())) continue;
        const phraseId = crypto.randomUUID();
        const variantId = crypto.randomUUID();
        const rawLang = inferDiscoverExpressionLanguage(text, sourceLanguage);
        const phraseLang: { kind: 'language'; tag: 'en' | 'tr' } =
          rawLang.kind === 'language' && rawLang.tag === 'tr'
            ? { kind: 'language', tag: 'tr' }
            : { kind: 'language', tag: 'en' };
        newPhrases.push({
          id: phraseId,
          revision: 1,
          kind: 'phrase',
          rhetoricalFunction: rhetoricalBySection[section] ?? 'general-hedging',
          section,
          register: 'formal-academic',
          equivalenceKind: 'unpaired',
          relatedCanonicalConceptIds: [],
          archived: false,
          sourceMarker: 'user-authored',
          createdAt: now,
          updatedAt: now,
        });
        newVariants.push({
          id: variantId,
          phraseId,
          revision: 1,
          text,
          language: phraseLang,
          role: 'preferred',
          usageNote: `Routed from Discover review workspace (${section}; separate from Lexicon concepts).`,
          createdAt: now,
          updatedAt: now,
        });
      }

      if (newPhrases.length === 0) {
        setStatusNotice('Selected phrase(s) already exist in the Academic Phrasebank.');
        return;
      }

      const nextWs = parsePhraseEditorialWorkspaceSnapshot({
        ...baseWs,
        workspaceRevision: existingRecord ? baseWs.workspaceRevision + 1 : 1,
        phrases: [...baseWs.phrases, ...newPhrases],
        variants: [...baseWs.variants, ...newVariants],
      });

      if (!existingRecord) {
        const res = await repo.createPhrasebankWorkspace(nextWs, now);
        if (res.status === 'created') {
          setSelectedGroupKeys(new Set());
          setStatusNotice(
            `Routed ${newPhrases.length} phrase(s) to Academic Phrasebank (${section}, Revision ${res.record.workspaceRevision}) without polluting Lexicon concepts.`,
          );
        } else {
          setAnalysisError('Phrasebank workspace already initialized concurrently; retry routing.');
        }
      } else {
        const res = await repo.compareAndSwapPhrasebankWorkspace(
          {
            workspaceId: existingRecord.workspaceId,
            workspaceGeneration: existingRecord.workspaceGeneration,
            workspaceRevision: existingRecord.workspaceRevision,
            snapshotDigest: existingRecord.snapshotDigest,
          },
          nextWs,
          now,
        );
        if (res.status === 'saved') {
          setSelectedGroupKeys(new Set());
          setStatusNotice(
            `Routed ${newPhrases.length} phrase(s) to Academic Phrasebank (${section}, Revision ${res.record.workspaceRevision}) without polluting Lexicon concepts.`,
          );
        } else {
          setAnalysisError('Phrasebank workspace update encountered a concurrent revision conflict.');
        }
      }
    } catch (err) {
      setAnalysisError(
        err instanceof Error ? err.message : 'Unable to save phrases to Academic Phrasebank.',
      );
    }
  };

  const handleBulkRoutePhrasebankSelected = async () => {
    const groups = getSelectedReviewGroups();
    await handleRoutePhrasesToPhrasebank(groups.map((g) => g.displaySurface));
  };


  const handleProposeRetainSource = async () => {
    if (!snapshot || !run) return;
    if (!retentionConsent) {
      setAnalysisError('Explicit local retention consent is required before retaining source text.');
      return;
    }
    const title = retentionTitle.trim();
    if (title.length === 0) {
      setAnalysisError('Provide a non-empty title before retaining this source locally.');
      return;
    }

    const now = new Date().toISOString();
    const documentId = crypto.randomUUID();
    const retainedRunId = crypto.randomUUID();

    await openProposal(
      {
        schemaVersion: 2,
        libraryGeneration: snapshot.libraryGeneration,
        batchId: crypto.randomUUID(),
        baseLibraryRevision: snapshot.libraryRevision,
        ops: [
          {
            kind: 'retainDocument',
            opId: crypto.randomUUID(),
            document: {
              id: documentId,
              title,
              text: run.text,
              createdAt: now,
            },
            run: {
              id: retainedRunId,
              documentId,
              algorithmVersion: run.algorithmVersion,
              libraryRevision: run.libraryRevision,
              createdAt: now,
              occurrences: run.occurrences,
            },
          },
        ],
      },
      { retainMeta: { documentId, runId: retainedRunId, forRunId: run.id } },
    );
  };

  const handleProposeDeleteRetained = async (documentId: string) => {
    if (!snapshot) return;
    await openProposal({
      schemaVersion: 2,
      libraryGeneration: snapshot.libraryGeneration,
      batchId: crypto.randomUUID(),
      baseLibraryRevision: snapshot.libraryRevision,
      ops: [
        {
          kind: 'deleteRetainedDocument',
          opId: crypto.randomUUID(),
          id: documentId,
        },
      ],
    });
  };

  const handleApproveAndSave = async () => {
    const entry = pendingEntryRef.current;
    const reconciler = reconcilerRef.current;
    if (!entry || !reconciler || reconciler.isCommitInFlight()) return;
    const commitContextSeq = requestSeqRef.current;
    const capturedRunId = activeRunIdRef.current;
    let prepareNext: (() => Promise<void>) | undefined;

    await reconciler.runCommit({
      proposal: entry.proposal,
      retainMeta: entry.retainMeta,
      capturedContextSeq: commitContextSeq,
      getCurrentContextSeq: () => requestSeqRef.current,
      getActiveRunId: () => activeRunIdRef.current,
      getActivePendingEntry: () => pendingEntryRef.current,
      isMounted: () => mountedRef.current,
      applyProposal: async () => {
        const repo = getBrowserLibraryRepository();
        const approval = approveChange(entry.proposal);
        return applyChange(repo, entry.proposal, approval);
      },
      loadSnapshot,
      invalidateMatcher: () => {
        matcherRef.current?.invalidate();
      },
      abortActiveAnalysis: () => {
        abortRef.current?.abort();
        abortRef.current = null;
        cancelFileRead();
        requestSeqRef.current += 1;
        if (mountedRef.current) {
          setAnalyzing(false);
        }
      },
      setApplying: (busy) => {
        if (busy) cancelFileRead();
        setApplying(busy);
      },
      clearPendingIfBatchMatches: (batchId) => {
        setPendingEntry((cur) => (cur?.proposal.payload.batchId === batchId ? null : cur));
      },
      invalidateStalePendingProposal: (reason) => {
        proposalSeqRef.current += 1;
        setPendingEntry(null);
        const remainingCount = queuedBatchDrafts.length;
        setBulkSequence((prev) =>
          stopBulkApprovalSequenceOnFailureOrStale({
            state: prev,
            reason,
          }),
        );
        setStatusNotice(
          remainingCount > 0
            ? `${reason} Multi-batch sequence stopped after ${committedBulkBatchesCount} committed batch(es); re-preview the remaining ${remainingCount} uncommitted batch(es) against the latest Lexicon revision.`
            : reason,
        );
      },
      attachRetainedRunLink: (meta) => setRetainedRunLink(meta),
      onOwnCommitReconciled: async (latestSnapshot) => {
        const currentRun = runRef.current;
        if (
          !mountedRef.current ||
          !currentRun ||
          !matcherRef.current ||
          currentRun.id !== capturedRunId ||
          commitContextSeq !== requestSeqRef.current
        ) {
          return;
        }
        try {
          const reconciledRun = await reconcileExtractionRunAfterOwnCommit({
            run: currentRun,
            nextSnapshot: latestSnapshot,
            matcher: matcherRef.current,
            limits: processingLimits,
            wholeRunOccurrenceLimit: blockCoverage?.wholeRunOccurrenceLimit,
            sessionResolvedMap,
          });
          if (
            !mountedRef.current ||
            runRef.current?.id !== currentRun.id ||
            commitContextSeq !== requestSeqRef.current
          ) {
            return;
          }
          setRun(reconciledRun);
          setSessionExtractionRun(reconciledRun);
          if (sessionResolvedMap.size) {
            const surviving = new Map<string, string>();
            for (const occ of reconciledRun.occurrences) {
              const choice = sessionResolvedMap.get(occ.id);
              if (choice && occ.state === 'ambiguous' && occ.conceptIds.includes(choice)) {
                surviving.set(occ.id, choice);
              }
            }
            setSessionResolvedMap(surviving);
          }
          const committedKeys = entry.bulkGroupKeys ?? entry.canonicalQueue?.activeBatchTargetIds;
          if (committedKeys) {
            setSelectedGroupKeys(previous => {
              const remaining = new Set(previous);
              for (const key of committedKeys) remaining.delete(key);
              return remaining;
            });
          }

          const currentCart = curationCartRef.current;
          if (currentCart && currentCart.forRunId === currentRun.id) {
            const reconciledCart = reconcileCurationCartAfterOwnCommit(
              currentCart,
              latestSnapshot,
              entry.stagedItemIds ?? [],
            );
            setCurationCart(reconciledCart);
            setSessionCurationCart(reconciledCart);
            if (entry.retainMeta) {
              setIncludeRetainInCart(false);
            }
          }

          // G01-F04: Emit truthful post-commit canonical receipt and advance multi-batch canonical payload queue
          const activeCanonicalQueue = entry.canonicalQueue;
          if (activeCanonicalQueue) {
            if (activeCanonicalQueue.activeBatchTargetIds.length > 0) {
              setLastCommittedCanonicalReceipt({
                seq: ++canonicalReceiptSeqRef.current,
                targetIds: activeCanonicalQueue.activeBatchTargetIds,
                committedRevision: latestSnapshot.libraryRevision,
              });
            }
            if (activeCanonicalQueue.remainingBatches.length > 0) {
              const nextItem = activeCanonicalQueue.remainingBatches[0]!;
              const restItems = activeCanonicalQueue.remainingBatches.slice(1);
              if (
                nextItem.payload.libraryGeneration !== latestSnapshot.libraryGeneration
              ) {
                setLastCancelledCanonicalSeq(s => s + 1);
                setAnalysisError(
                  'Library generation changed between canonical batches; remaining uncommitted batches stopped.',
                );
              } else {
                const reconciled = reconcileSharedReviewBatchAgainstSnapshot(
                  nextItem.payload,
                  latestSnapshot,
                );
                if (!reconciled.ok) {
                  setLastCancelledCanonicalSeq((s) => s + 1);
                  setAnalysisError(reconciled.reason);
                } else {
                  prepareNext = () => openProposal(reconciled.payload, {
                    basis: latestSnapshot,
                    canonicalQueue: {
                      activeBatchTargetIds: nextItem.targetIds,
                      remainingBatches: restItems,
                      totalBatches: activeCanonicalQueue.totalBatches,
                      committedBatches: activeCanonicalQueue.committedBatches + 1,
                    },
                  });
                  return;
                }
              }
            }
          }

          // PR04 / OP03 / R4: Advance multi-batch sequence safely against latestSnapshot
          if (!entry.bulkGroupKeys) return;
          const step = advanceBulkApprovalSequenceAfterCommit({
            state: bulkSequence,
            latestSnapshot,
          });
          setBulkSequence(step.nextState);
          if (step.action === 'advance-to-next') {
            prepareNext = () => proposeDraftBatchNow(step.nextBatchDrafts, latestSnapshot, reconciledRun);
          } else if (step.action === 'aborted-generation-switch') {
            setAnalysisError(step.reason);
          }
        } catch {
          // If post-commit working-view matching exceeds bounds, fail closed by leaving run at old revision
          if (entry.canonicalQueue) setLastCancelledCanonicalSeq(s => s + 1);
          setBulkSequence((prev) =>
            stopBulkApprovalSequenceOnFailureOrStale({
              state: prev,
              reason: 'Post-commit working-view reconciliation exceeded bounds.',
            }),
          );
        }
      },
      setStatusNotice: (msg) => setStatusNotice(msg),
      setAnalysisError: (msg) => {
        if (msg) {
          setLastCancelledCanonicalSeq((s) => s + 1);
          setBulkSequence((prev) =>
            stopBulkApprovalSequenceOnFailureOrStale({
              state: prev,
              reason: msg,
            }),
          );
        }
        setAnalysisError(msg);
      },
    });
    // Opening a preview during reconciliation is blocked by the in-flight guard.
    // Only prepare the next review after release, against the just-confirmed snapshot.
    if (prepareNext && mountedRef.current && requestSeqRef.current === commitContextSeq &&
        activeRunIdRef.current === capturedRunId && reconciler.isFreshnessConfirmed()) {
      try {
        await prepareNext();
      } catch (error) {
        setBulkSequence(previous => stopBulkApprovalSequenceOnFailureOrStale({
          state: previous, reason: 'Unable to prepare the next review.',
        }));
        setAnalysisError(error instanceof Error ? error.message : 'Unable to prepare the next review.');
      }
    }
  };

  const handleFilterTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % CANDIDATE_FILTER_ORDER.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + CANDIDATE_FILTER_ORDER.length) % CANDIDATE_FILTER_ORDER.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = CANDIDATE_FILTER_ORDER.length - 1;
    }
    if (nextIndex !== null) {
      event.preventDefault();
      showAllGroups();
      setFilter(CANDIDATE_FILTER_ORDER[nextIndex]);
      tabButtonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <>
      <AppHeader revision={snapshot?.libraryRevision ?? null} />
      <main className="workspace-container-wide stack-md discover-workspace">
        <div className="workspace-header" style={{ marginBottom: 0 }}>
          <div>
            <p className="eyebrow">{t('discover.b03.localScientificTerminologyDiscovery')}</p>
            <h1>{t('nav.discover')}</h1>
            <p className="muted small">
              {t('discover.b03.analyzeLocallyInspectOccurrencesInContext')}
            </p>
          </div>
        </div>

        {storageError && (
          <div className="banner banner-error" role="alert">
            <strong>{t('closure.storageUnavailable')}</strong> {presentStorageNotice(locale, storageError)}
          </div>
        )}

        {analysisError && (
          <div className="banner banner-error" role="alert">
            {presentScientificWorkflowError(locale, analysisError)}
          </div>
        )}

        {statusNotice && (
          <div className="banner banner-success" role="status">
            {presentScientificWorkflowNotice(locale, statusNotice)}
          </div>
        )}

        {runIsStale && (
          <div className="banner banner-warning" role="alert">
            <strong>{t('closure.discover.revision')}</strong> {t('closure.discover.revisionBody').replace('{run}', String(run?.libraryRevision ?? '—')).replace('{current}', String(snapshot?.libraryRevision ?? '—'))}
          </div>
        )}

        {run && <div className="banner banner-warning small" role="note" data-testid="discover-invalidation-warning">{t('discover.b03.editingTheSourceOrAnalysisPolicy')}</div>}


        {run && <div className="row-inline" style={{justifyContent:'space-between'}}>
          <button type="button" className="btn btn-sm" data-testid="discover-toggle-source-setup" aria-expanded={!sourceSetupCollapsed} aria-controls="discover-source-setup" onClick={() => setSourceSetupCollapsed(value => !value)}>{sourceSetupCollapsed ? (t('discover.b03.showSourceSetup')) : (t('discover.b03.collapseSourceSetup'))}</button>
          <span className="small muted">{tr ? 'Yerel analiz' : 'Local analysis'}</span>
        </div>}
        <div id="discover-source-setup" hidden={Boolean(run && sourceSetupCollapsed)}>
        {activeForms !== null && !loadingLibrary && !storageError && (
          <div className="d-session-strip" data-testid="discovery-dictionary">
            <span>{activeForms
              ? (tr ? `Sözlüğünüzdeki ${activeForms.toLocaleString('tr-TR')} etkin ifadeyle karşılaştırılacak.`
                : `Matching against ${activeForms.toLocaleString('en-US')} active Lexicon ${activeForms === 1 ? 'expression' : 'expressions'}.`)
              : (tr ? 'Sözlüğünüzde etkin ifade yok. Liste olmadan da başlayabilirsiniz.'
                : 'Your Lexicon is empty or has no active expressions. You can start without a list.')}</span>
            {!sourceText && !run && globalSearch && (
              <div className="row-inline">
                <span className="small muted">{tr ? 'CSV/TSV için yalnızca onaylı test listeleri' : 'CSV/TSV approved test lists only'}</span>
                <button className="btn btn-sm" type="button" disabled={applying || analyzing || readingFile}
                  onClick={event => globalSearch.navigateFromShell({
                    kind: 'workspace-route', route: '/exchange', label: importLabel,
                  }, event.currentTarget)}>{importLabel}</button>
              </div>
            )}
          </div>
        )}
        <DiscoverDocumentSetup
          processingLimits={processingLimits}
          inputFormat={inputFormat}
          onInputFormatChange={handleInputFormatChange}
          sourceLanguage={sourceLanguage}
          researchField={researchField}
          documentScope={documentScope}
          topN={topN}
          sourceText={sourceText}
          applying={applying}
          analyzing={analyzing}
          readingFile={readingFile}
          blockProgress={blockProgress}
          onCancelRead={cancelFileRead}
          loadingLibrary={loadingLibrary}
          processingLimitsReady={processingLimitsReady}
          hasSnapshot={Boolean(snapshot)}
          onLanguageChange={(e) => {
          const nextLang = e.target.value as 'en' | 'tr' | 'mixed';
          if (nextLang !== sourceLanguage) {
            if (!confirmDiscardStaged()) return;
            clearActiveRunForPolicyChange();
            setSourceLanguage(nextLang);
            setStatusNotice(
              `Source language changed to ${
                nextLang === 'en' ? 'English' : nextLang === 'tr' ? 'Turkish' : 'Mixed (EN / TR)'
              }. Previous run cleared; analyze again under the updated language policy.`,
            );
          }
        }}
          onResearchFieldChange={(e) => {
          const nextField = e.target.value;
          if (nextField !== researchField) {
            if (!confirmDiscardStaged()) return;
            clearActiveRunForPolicyChange();
            setResearchField(nextField);
            setStatusNotice(
              `Research field changed to "${nextField}". Previous run cleared; analyze again under the updated domain policy.`,
            );
          }
        }}
          onDocumentScopeChange={(e) => {
          const nextScope = e.target.value as DocumentScopePreset;
          if (nextScope !== documentScope) {
            if (!confirmDiscardStaged()) return;
            clearActiveRunForPolicyChange();
            setDocumentScope(nextScope);
            setStatusNotice(
              `Document scope changed to "${nextScope}". Previous run cleared; analyze again to recompute excluded sections.`,
            );
          }
        }}
          onChangeTopN={handleChangeTopN}
          onSourceTextChange={handleSourceTextChange}
          onFileChange={handleFileChange}
          onAnalyze={handleAnalyze}
          onCancelAnalysis={handleCancelAnalysis}
          onClearSession={handleClearSession}
        />
        </div>
        <div className="row-inline" style={{flexWrap:'wrap'}}>
          <button type="button" className="btn btn-sm" data-testid="toggle-advanced-settings-btn"
            aria-expanded={showAdvancedSettings} onClick={()=>setShowAdvancedSettings(v=>!v)}>
            {showAdvancedSettings ? (t('discover.b03.hideAdvancedAnalysisSettings')) : (t('discover.b03.advancedAnalysisSettings'))}
          </button>
          <span className="small muted">{t('discover.b03.termSuggestionsRequireScientificReviewAccuracy')}</span>
        </div>
        {showAdvancedSettings && (
          <>
            <ProcessingLimitsPanel
              limits={processingLimits}
              disabled={!processingLimitsReady || analyzing || applying}
              notice={processingLimitsNotice}
              onSave={handleSaveProcessingLimits}
            />

            <RankingControls
              grammarMode={grammarMode}
              inputFormat={inputFormat}
              rankMode={rankMode}
              groupedView={groupedView}
              enableEnglishAdvisoryMorphology={enableEnglishAdvisoryMorphology}
              enableAcademicMarkupExclusion={enableAcademicMarkupExclusion}
              dictionaryPack={dictionaryPack}
              usePackAsHints={usePackAsHints}
              packError={packError}
              disabled={!processingLimitsReady || analyzing || applying}
              onGrammarModeChange={handleGrammarModeChange}
              onRankModeChange={(nextRank) => setRankMode(nextRank)}
              onGroupedViewChange={(grouped) => setGroupedView(grouped)}
              onEnableEnglishAdvisoryMorphologyChange={handleEnableEnglishAdvisoryMorphologyChange}
              onEnableAcademicMarkupExclusionChange={handleEnableAcademicMarkupExclusionChange}
              onDictionaryPackUpload={(file) => void handleDictionaryPackUpload(file)}
              onClearDictionaryPack={handleClearDictionaryPack}
              onUsePackAsHintsChange={handleUsePackAsHintsChange}
            />
          </>
        )}

        {/* Results full-width 3-pane scientific workspace */}
        {run && snapshot && (
          <>
            <details className="discovery-options" data-testid="discovery-options">
              <summary>{tr ? 'Analiz ayrıntıları ve filtreler' : 'Analysis details and filters'}</summary>
            <DiscoverSessionStrip
              sourceLanguage={sourceLanguage} researchField={researchField}
              documentScope={documentScope} excludedSectionLabels={excludedSectionLabels}
              topN={topN} topNRecommendationResult={topNRecommendationResult}
              blockCoverage={blockCoverage} sourceRetained={Boolean(activeRetainedDocument)}
              primaryLayout={primaryLayout} aiAssistanceOpen={aiAssistanceOpen}
              onChangeLayoutMode={handleChangeLayoutMode}
              visibleGroupsCount={visibleReviewGroups.length}
              selectedCount={selectedGroupKeys.size}
              onOpenAnalysisSettings={() => setShowAdvancedSettings(value => !value)}
              analysisSettingsOpen={showAdvancedSettings}
            />

            <DiscoverRunMetrics counts={counts}
              totalReviewGroupsCount={totalReviewGroupsCount}
              queuedBatchCount={queuedBatchDrafts.length} />

            {/* PR10 & PR11 Controls Bar */}
            <DiscoverScientificControlsView
              qualityFilter={qualityFilter}
              onQualityFilterChange={setQualityFilter}
              prioritizeScientificQuality={prioritizeScientificQuality}
              onPrioritizeScientificQualityChange={setPrioritizeScientificQuality}
              hasSemanticIndex={Boolean(semanticIdx)}
              lexiconConceptsIndexed={semanticIdx?.state.collections.lexiconConcepts.indexed ?? 0}
              lexiconConceptsEligible={semanticIdx?.state.collections.lexiconConcepts.eligible ?? 0}
              discoverGroupsIndexed={semanticIdx?.state.collections.discoverGroups.indexed ?? 0}
              allRunReviewGroupsCount={allRunReviewGroups.length}
              localRuntimeReady={localRuntimeReady}
              onIndexRun={() => {
                if (!semanticIdx) return;
                void semanticIdx.indexDiscoverGroups(allRunReviewGroups, {
                  sessionRunId: run.id,
                  sessionEpoch: Math.max(
                    documentContext.source?.epoch ?? 0,
                    documentContext.discoverSession.epoch,
                  ),
                  sessionDocumentId: documentContext.source?.documentId ?? run.id,
                  sessionPolicyIdentity:
                    documentContext.discoverSession.policyIdentity ||
                    documentContext.source?.policyIdentity ||
                    sourceLanguage,
                  language:
                    sourceLanguage === 'en' ||
                    sourceLanguage === 'tr' ||
                    sourceLanguage === 'mixed'
                      ? sourceLanguage
                      : 'undetermined',
                });
              }}
              t={t}
            />

            </details>
            <div className="discover-three-pane-grid"  data-layout={primaryLayout} data-testid="discover-review-workbench">
              <details className="term-context" data-testid="term-context" open={primaryLayout === 'reading'}>
                <summary>{tr ? 'Kaynak metin' : 'Source text'}</summary>
              <SourceContext
                text={run.text}
                occurrences={run.occurrences}
                selectedOccurrenceId={selectedOccurrenceId}
                parsedDocument={run.parsedDocument}
                evidenceBySpan={run.evidenceBySpan}
                packSuggestionsBySpan={run.packSuggestionsBySpan}
                onSelectOccurrence={handleSelectOccurrenceFromSource}
                readingMode={primaryLayout === 'reading'}
              />
              </details>

              <section
                className="panel stack-md"
                aria-labelledby="candidate-review-heading"
                style={aiAssistanceOpen ? { gridColumn: '1 / -1', order: -1 } : undefined}
              >
                <div className="shortlist-heading">
                  <h2 id="candidate-review-heading" ref={resultsHeading} tabIndex={-1}>{tr ? 'Terimler' : 'Terms'}</h2>
                  {(termSearch || qualityFilter !== 'all' || filter !== 'all') && (
                    <button type="button" className="btn btn-sm" data-testid="clear-shortlist-filters"
                      onClick={() => {
                        setTermSearch('');
                        setFilter('all');
                        setQualityFilter('all');
                        setRevealedHiddenGroupKey(null);
                        shortlistSearch.current?.focus();
                      }}>{tr ? 'Filtreleri temizle' : 'Clear filters'}</button>
                  )}
                  <input ref={shortlistSearch} type="search" value={termSearch} className="input"
                    aria-label={tr ? 'Listede ara' : 'Search this list'} placeholder={tr ? 'Listede ara' : 'Search this list'}
                    onChange={e => { setRevealedHiddenGroupKey(null); setTermSearch(e.target.value); }} />
                </div>
                <div className="shortlist-filters" role="group" aria-label={tr ? 'Terim grupları' : 'Term groups'}>
                  {([
                    ['newTerms', tr ? 'Yeni terimler' : 'New terms'],
                    ['needsReview', tr ? 'İnceleme gerekiyor' : 'Needs review'],
                    ['known', tr ? 'Sözlüğümde' : 'Already saved'],
                    ['excluded', tr ? 'Elenenler' : 'Excluded'],
                    ['all', tr ? 'Tümü' : 'All groups'],
                    ['selected', tr ? 'Seçilenler' : 'Selected'],
                  ] as const).map(([id, label]) => id === 'selected' && !selectedGroupKeys.size && bucket !== id ? null : (
                    <button key={id} type="button" data-testid={'shortlist-' + id}
                      aria-pressed={bucket === id} onClick={() => {
                        showAllGroups(); setBucket(id); setFilter('all'); setGroupedView(true);
                      }}>{label} <span>{id === 'selected' ? selectedGroupKeys.size : id === 'all' ? allRunReviewGroups.length : shortlist[id].length}</span></button>
                  ))}
                </div>
                {/* A later rejection edit or a new run replaces the set and invalidates undo. */}
                {lastRejection?.after === rejectedIds && (
                  <div className="row-inline small">
                    <span role="status">{tr
                      ? `${lastRejection.count} terim bu oturumda elendi.`
                      : `${lastRejection.count} rejected in this session.`}</span>
                    <button type="button" className="btn btn-sm" data-testid="undo-bulk-rejection"
                      disabled={applying || runIsStale} onClick={() => {
                        setRejectedIds(lastRejection.before);
                        setLastRejection(null);
                      }}>{tr ? 'Son elemeyi geri al' : 'Undo last rejection'}</button>
                  </div>
                )}
                {hiddenSelectionCount > 0 && (
                  <div className="row-inline banner banner-warning small" data-testid="outside-filter">
                    <span role="status">{tr
                      ? `Seçilen ${selectedGroupKeys.size} terimden ${hiddenSelectionCount} tanesi bu listenin dışında. İşleme onlar da dahil.`
                      : `${selectedGroupKeys.size} selected, ${hiddenSelectionCount} outside this list. Actions include those terms too.`}</span>
                    <button type="button" className="btn btn-sm" data-testid="keep-visible-selection"
                      disabled={applying} onClick={() => setSelectedGroupKeys(new Set(selectedInList))}>
                      {tr ? 'Liste dışındakilerin seçimini kaldır' : 'Deselect terms outside this list'}
                    </button>
                  </div>
                )}
                <DiscoverCandidateReviewHeaderView
                  primaryLayout={primaryLayout}
                  groupedView={groupedView}
                  aiAssistanceOpen={aiAssistanceOpen}
                  algorithmVersion={run.algorithmVersion}
                  showShareButtons={Boolean(run.parsedDocument && !runIsStale)}
                  onSelectCandidatesMode={() => setCenterViewMode('candidates')}
                  onToggleAiReviewMode={() =>
                    setCenterViewMode(aiAssistanceOpen ? 'candidates' : 'ai-review')
                  }
                  onShareSource={() =>
                    documentContext.share(
                      run.parsedDocument!,
                      'source',
                      snapshot,
                      run.algorithmVersion,
                      sourceLanguage === 'tr' ? 'tr' : 'en',
                    )
                  }
                  onShareTarget={() =>
                    documentContext.share(
                      run.parsedDocument!,
                      'target',
                      snapshot,
                      run.algorithmVersion,
                      sourceLanguage === 'tr' ? 'tr' : 'en',
                    )
                  }
                  t={t}
                />

                <div
                  className="collapsible-drawer stack-sm"
                  data-testid="discover-optional-ai-drawer"
                  hidden={!aiAssistanceOpen}
                  style={{ display: aiAssistanceOpen ? undefined : 'none' }}
                >
                  <AiReviewPanel
                    run={run}
                    groups={runIsStale ? [] : allRunReviewGroups}
                    discoveryKeys={discoveryKeys}
                    panelVisible={aiAssistanceOpen}
                    pageKeys={pageKeys}
                    visibleGroups={visibleReviewGroups}
                    visibleGroupsCount={visibleReviewGroups.length}
                    explicitSelectedGroupKeys={selectedGroupKeys}
                    rejectedOccurrenceIds={rejectedIds}
                    sourceLanguage={sourceLanguage}
                    researchField={researchField}
                    snapshot={snapshot}
                    qualityByGroupKey={qualityByGroupKey}
                    onReturnToCandidates={() => setCenterViewMode('candidates')}
                    onSelectGroupAndOccurrence={(groupKey, occurrenceId) => {
                      setSelectedGroupKey(groupKey);
                      setSelectedOccurrenceId(occurrenceId);
                      setRevealOccurrenceSeq((s) => s + 1);
                    }}
                    onStageOrProposeDrafts={async (drafts, mode, partialCoverageNotice) => {
                      if (mode === 'stage-cart') {
                        await handleBulkStageDrafts(drafts);
                      } else {
                        const slices = partitionDraftsIntoAtomicBatches(drafts).map(
                          (b) => b.drafts,
                        );
                        await handleExecuteBulkDraftBatches(
                          slices,
                          'AI Recommendation Bulk Approval',
                          partialCoverageNotice ?? null,
                        );
                      }
                    }}
                    onProposeCanonicalPayload={async (payload, summaryNotice) => {
                      if (summaryNotice) {
                        setStatusNotice(summaryNotice);
                      }
                      await openProposal(payload);
                    }}
                    onProposeCanonicalBatches={async (
                      batches,
                      targetIdsByBatch,
                      summaryNotice,
                    ) => {
                      if (batches.length === 0) return;
                      if (summaryNotice) {
                        setStatusNotice(summaryNotice);
                      }
                      const firstPayload = batches[0]!;
                      const firstTargetIds = targetIdsByBatch[0] ?? [];
                      const remaining = batches.slice(1).map((payload, idx) => ({
                        payload,
                        targetIds: targetIdsByBatch[idx + 1] ?? [],
                      }));
                      await openProposal(firstPayload, {
                        canonicalQueue: {
                          activeBatchTargetIds: firstTargetIds,
                          remainingBatches: remaining,
                          totalBatches: batches.length,
                          committedBatches: 0,
                        },
                      });
                    }}
                    lastCommittedCanonicalReceipt={lastCommittedCanonicalReceipt}
                    lastCancelledCanonicalSeq={lastCancelledCanonicalSeq}
                    onRejectTargetGroups={(targetGroupKeys) => {
                      const keySet = new Set(targetGroupKeys);
                      const matchedGroups = allRunReviewGroups.filter((g) => keySet.has(g.key));
                      if (matchedGroups.length === 0) return;
                      setRejectedIds((prev) => {
                        const next = new Set(prev);
                        for (const g of matchedGroups) {
                          for (const occ of g.occurrences) {
                            next.add(occ.id);
                          }
                        }
                        return next;
                      });
                    }}
                    onRouteToPhrasebank={handleRoutePhrasesToPhrasebank}
                  />
                </div>

                <details className="occurrence-filters">
                <summary>{tr ? 'Metindeki eşleşmeleri filtrele' : 'Filter source occurrences'}</summary>
                <div className="tabs" role="tablist"  aria-label={t('discover.stateFilter')}>
                  {(
                    [
                      ['all', `${t('discover.topAll')} (${run.occurrences.length})`],
                      ['new-candidate', `${t('discover.b03.newCandidates')} (${counts.newCand})`],
                      ['known-form', `${t('discover.b03.knownForms')} (${counts.known})`],
                      ['ambiguous', t('discover.ambiguousTab')],
                      ['possible-new-form', t('discover.possibleNewTab')],
                    ] as const
                  ).map(([value, label], index) => (
                    <button
                      key={value}
                      ref={(el) => {
                        tabButtonRefs.current[index] = el;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={filter === value}
                      tabIndex={filter === value ? 0 : -1}
                      className="tab-btn"
                      onClick={() => { showAllGroups(); setFilter(value); }}
                      onKeyDown={(event) => handleFilterTabKeyDown(event, index)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                </details>
                {!rankingError && visibleReviewGroups.length === 0 && (
                  <p role="status" className="small">
                    {termSearch || qualityFilter !== 'all' || filter !== 'all'
                      ? (tr ? 'Bu filtreyle eşleşen terim yok.' : 'No terms match these filters.')
                      : bucket === 'selected' ? (tr ? 'Seçili terim kalmadı. Başka bir gruptan terim seçebilirsiniz.' : 'No terms selected. Choose another group to select terms.')
                      : bucket === 'newTerms' ? (tr ? 'Yeni terim bulunamadı. Diğer grupları kontrol edebilirsiniz.' : 'No new terms found. You can inspect the other groups.')
                      : (tr ? 'Bu grupta terim yok.' : 'This group is empty.')}
                  </p>
                )}
                {rankingError ? (
                  <div className="banner banner-error stack-sm" role="alert">
                    <div>
                      <strong>{t('discover.rankingBound')}</strong> {presentScientificWorkflowError(locale, rankingError)}
                    </div>
                    <div className="row-inline">
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setRankMode('source-order')}
                      >
                        {t('discover.switchSourceOrder')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setRankMode('frequency')}
                      >
                        {t('discover.switchFrequency')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <CandidateTable
                    onPageKeysChange={setPageKeys}
                    occurrences={displayOccurrences}
                    snapshot={snapshot}
                    scopeId={run.id}
                    filter={filter}
                    sourceText={run.text}
                    selectedOccurrenceId={selectedOccurrenceId}
                    revealOccurrenceSeq={revealOccurrenceSeq}
                    rejectedIds={rejectedIds}
                    rejectedGroupKeys={rejectedGroupKeys}
                    sessionResolvedMap={sessionResolvedMap}
                    stagedSurfaces={stagedSurfacesSet}
                    staleWarning={runIsStale}
                    evidenceBySpan={run.evidenceBySpan}
                    packSuggestionsBySpan={run.packSuggestionsBySpan}
                    rankMode={rankMode}
                    groupedView={groupedView}
                    rankedGroups={rankedGroups}
                    reviewGroups={visibleReviewGroups}
                    onGroupedViewChange={(grouped) => setGroupedView(grouped)}
                    onSelectOccurrence={(id) => setSelectedOccurrenceId(id)}
                    onCreateConcept={(occ) => void handleCreateConceptFromOcc(occ)}
                    onLinkToConcept={(occ, cid) => void handleLinkToConcept(occ, cid)}
                    onStageCreateConcept={(occ) => void handleStageCreateConcept(occ)}
                    onStageLinkToConcept={(occ, cid) => void handleStageLinkToConcept(occ, cid)}
                    onResolveAmbiguous={handleResolveAmbiguous}
                    onRejectSession={handleRejectSession}
                    selectedGroupKeys={selectedGroupKeys}
                    onToggleSelectGroup={handleToggleSelectGroup}
                    onSelectVisibleGroups={handleSelectVisibleGroups}
                    onSelectAllEligibleGroups={handleSelectAllEligibleGroups}
                    onDeselectAllGroups={handleDeselectAllGroups}
                    onSelectTopNRecommended={handleSelectTopNRecommended}
                    topNRecommendedCount={topNRecommendationResult.recommendedGroups.length}
                    onBulkCreateSelected={() => void handleBulkCreateSelected()}
                    onBulkLinkSelected={(cid) => void handleBulkLinkSelected(cid)}
                    onBulkStageCreateSelected={() => void handleBulkStageCreateSelected()}
                    onBulkStageLinkSelected={(cid) => void handleBulkStageLinkSelected(cid)}
                    onBulkRejectSelected={handleBulkRejectSelected}
                    onBulkRoutePhrasebankSelected={() =>
                      void handleBulkRoutePhrasebankSelected()
                    }
                    selectedGroupKey={selectedGroup?.key ?? null}
                    onSelectGroup={(group) => {
                      setSelectedGroupKey(group.key);
                      if (group.occurrences[0]) {
                        setSelectedOccurrenceId(group.occurrences[0].id);
                      }
                    }}
                    qualityByGroupKey={qualityByGroupKey}
                  />
                )}
              </section>

              <details className="discover-inspector-col term-context" data-testid="term-inspector">
                <summary>{tr ? 'Terim ayrıntıları' : 'Term details'}{selectedGroup ? ' · ' + selectedGroup.displaySurface : ''}</summary>
                <DiscoverInspector
                  runId={run.id}
                  researchField={researchField}
                  selectedGroup={selectedGroup}
                  selectedOccurrence={selectedOccurrence}
                  selectedRanked={selectedGroup?.primaryRankedCandidate ?? null}
                  sourceText={run.text}
                  sourceLanguage={sourceLanguage}
                  snapshot={snapshot}
                  cartItems={curationCart?.items ?? []}
                  rejectedOccurrenceIds={rejectedIds}
                  qualityAssessment={
                    selectedGroup ? qualityByGroupKey.get(selectedGroup.key) : undefined
                  }
                  embeddingIndex={semanticIndex ?? undefined}
                  indexVersion={semanticIdx?.indexVersion ?? 0}
                  activeDocumentScope={semanticIdx?.state.activeDocumentScope ?? null}
                  runtimeReady={localRuntimeReady}
                  onEmbedFocusedQuery={semanticIdx?.embedFocusedQuery}
                  onSelectOccurrence={(occId) => {
                    setSelectedOccurrenceId(occId);
                    setRevealOccurrenceSeq((s) => s + 1);
                  }}
                  onCreateConcept={(occ, homonymReason) =>
                    void handleCreateConceptFromOcc(occ, homonymReason)
                  }
                  onLinkToExistingConcept={(occ, cid) => {
                    const fallbackConceptId =
                      cid ?? snapshot.concepts.find((c) => c.lifecycleStatus === 'active')?.id;
                    if (fallbackConceptId) {
                      void handleLinkToConcept(occ, fallbackConceptId);
                    }
                  }}
                  onStageCandidate={(occ, homonymReason) =>
                    void handleStageCreateConcept(occ, homonymReason)
                  }
                  onRejectOccurrence={(occId) => {
                    const target = run.occurrences.find((o) => o.id === occId);
                    if (target) handleRejectSession(target);
                  }}
                  onOpenFullSource={() => handleChangeLayoutMode('reading')}
                  onRouteToPhrasebank={(surface, sec) =>
                    void handleRoutePhrasesToPhrasebank([surface], sec)
                  }
                />
              </details>
            </div>

            <DiscoverSelectionBar selectedCount={selectedGroupKeys.size}
              runIsStale={runIsStale} applying={applying}
              onShowSelected={() => {
                showAllGroups();
                setFilter('all');
                setBucket('selected');
                setGroupedView(true);
                setCenterViewMode('candidates');
                requestAnimationFrame(() => {
                  resultsHeading.current?.focus({ preventScroll: true });
                  resultsHeading.current?.scrollIntoView({ block: 'start' });
                });
              }}
              onClearSelection={handleDeselectAllGroups}
              onPreviewChanges={() => void handleBulkCreateSelected()} />

            {(!!curationCart?.items.length || retainedRunLink?.forRunId === run.id) && (
              <StagedCurationCartPanel
                curationCart={curationCart}
                run={run}
                retainedRunLink={retainedRunLink}
                includeRetainInCart={includeRetainInCart}
                retentionConsent={retentionConsent}
                retentionTitle={retentionTitle}
                runIsStale={runIsStale}
                applying={applying}
                onUpdateCartItem={handleUpdateCartItem}
                onRemoveCartItem={handleRemoveCartItem}
                onIncludeRetainInCartChange={setIncludeRetainInCart}
                onProposeStagedCart={() => void handleProposeStagedCart()}
                onClearCurationCart={() => void handleClearCurationCart()}
              />
            )}

            <details key={run.id} className="panel" data-testid="source-storage-options">
              <summary>
                {tr ? 'Kaynak metni bu cihazda sakla (isteğe bağlı)' : 'Keep source text on this device (optional)'}
                {retentionConsent && (tr ? ' · Saklama izni verildi' : ' · Retention consent given')}
              </summary>
              <SourceRetentionOptInPanel
                retentionTitle={retentionTitle}
                retentionConsent={retentionConsent}
                runIsStale={runIsStale}
                onRetentionTitleChange={setRetentionTitle}
                onRetentionConsentChange={setRetentionConsent}
                onProposeRetainSource={() => void handleProposeRetainSource()}
              />
            </details>
          </>
        )}

        {snapshot && (
          <PersistedRetainedSourcesPanel
            snapshot={snapshot}
            highlightedDocumentId={highlightedRetainedDocumentId}
            onProposeDeleteRetained={(docId) => void handleProposeDeleteRetained(docId)}
          />
        )}
      </main>

      <ChangeApprovalDialog
        proposal={pendingEntry?.proposal ?? null}
        busy={applying}
        partialCoverageWarning={partialCoverageApprovalWarning}
        batchProgress={
          pendingCanonicalPayloadQueue && pendingCanonicalPayloadQueue.totalBatches > 1
            ? ({
                currentBatch: pendingCanonicalPayloadQueue.committedBatches + 1,
                totalBatches: pendingCanonicalPayloadQueue.totalBatches,
                committedBatches: pendingCanonicalPayloadQueue.committedBatches,
                remainingBatches: pendingCanonicalPayloadQueue.remainingBatches.length,
              } satisfies BatchApprovalProgressSummary)
            : totalBulkBatchesPlanned > 1
              ? ({
                  currentBatch: committedBulkBatchesCount + 1,
                  totalBatches: totalBulkBatchesPlanned,
                  committedBatches: committedBulkBatchesCount,
                  remainingBatches: queuedBatchDrafts.length,
                } satisfies BatchApprovalProgressSummary)
              : null
        }
        onApprove={() => void handleApproveAndSave()}
        onCancel={() => {
          proposalSeqRef.current += 1;
          setPendingEntry(null);
          setLastCancelledCanonicalSeq((s) => s + 1);
          setBulkSequence((prev) =>
            stopBulkApprovalSequenceOnFailureOrStale({
              state: prev,
              reason: 'User cancelled batch approval.',
            }),
          );
        }}
      />
    </>
  );
}

